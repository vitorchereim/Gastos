// Interpretação de texto: transforma uma frase em um ou mais gastos. Tudo local, sem IA externa.
// Função pura: recebe o texto e um contexto (hoje, formas de pagamento, origens, categorias, aprendizado).
import { norm, pad, toDate, addDays, addMonths, mesDe, diaNoMes } from './util.js';

const NUM = { zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, catorze: 14, quatorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90, cem: 100, cento: 100, duzentos: 200, trezentos: 300, quatrocentos: 400, quinhentos: 500, seiscentos: 600, setecentos: 700, oitocentos: 800, novecentos: 900 };
const SEMANA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const CONECTIVOS = '(?:n[oa]s?|em|de|d[oa]s?|com|para|pra|uma?|e|o|a)';
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Versão "plana" do texto: minúsculas e sem acentos, com o MESMO comprimento do original.
// Assim as expressões regulares rodam no texto plano e os cortes valem para o original (que mantém os acentos).
const plano1 = c => { const d = c.normalize('NFD')[0] || c; return d.toLowerCase()[0] || d; };
export const plano = s => { let o = ''; for (let i = 0; i < s.length; i++) o += plano1(s[i]); return o; };
const palavra = w => plano(w || '').replace(/[^a-z]/g, '');

// Troca números por extenso por algarismos: "quarenta e cinco" -> "45", "mil e duzentos" -> "1200".
// "um"/"uma" sozinhos não contam (quase sempre são artigo: "uma pizza").
export function extenso(txt) {
  const t = txt.split(/\s+/), out = [];
  let i = 0;
  while (i < t.length) {
    const w = palavra(t[i]);
    if ((w in NUM && w !== 'um' && w !== 'uma') || w === 'mil') {
      let total = 0, parte = 0, j = i;
      while (j < t.length) {
        const x = palavra(t[j]);
        if (x === 'mil') { total += (parte || 1) * 1000; parte = 0; j++; }
        else if (x in NUM) { parte += NUM[x]; j++; }
        else if (x === 'e' && j + 1 < t.length && (palavra(t[j + 1]) in NUM || palavra(t[j + 1]) === 'mil')) j++;
        else break;
      }
      const fim = /[,;]$/.test(t[j - 1]) ? t[j - 1].slice(-1) : ''; // preserva vírgula/ponto e vírgula que separa gastos
      out.push(String(total + parte) + fim); i = j;
    } else { out.push(t[i]); i++; }
  }
  return out.join(' ');
}

// Um trecho "tem valor" se sobra algum número depois de tirar "dia 20" e "3x".
const temValor = s => /\d/.test(plano(s).replace(/\bdia\s+\d+/g, '').replace(/\d+\s*(x|vezes)\b/g, ''));

// Separa vários gastos por " e ", vírgula ou ";", desde que cada parte tenha um valor.
// "45 e 90" (número sozinho seguido de 1 ou 2 dígitos, sem descrição no meio) é lido como R$ 45,90.
export function separar(txt) {
  const partes = txt.split(/\s*;\s*|,\s+|\s+e\s+/i).map(s => s.trim()).filter(Boolean), out = [];
  for (const s of partes) {
    const p = out[out.length - 1];
    if (p !== undefined && /^\d+$/.test(p) && /^\d{1,2}(\s|$)/.test(s)) out[out.length - 1] = p + ',' + s;
    else if (p !== undefined && (!temValor(p) || !temValor(s))) out[out.length - 1] = p + ' e ' + s;
    else out.push(s);
  }
  return out;
}

// Categoria pela descrição: primeiro o que você já corrigiu (aprendizado), depois nome e palavras-chave.
export function adivinharCat(desc, ctx) {
  const n = norm(desc);
  if (!n) return null;
  const a = ctx.aprendizado && ctx.aprendizado[n];
  if (a && ctx.categorias.some(c => c.id === a.c)) return a.c;
  for (const c of ctx.categorias) {
    const chaves = [norm(c.nome), ...(c.palavrasChave || []).map(norm)].filter(Boolean);
    if (chaves.some(k => new RegExp('(^|[^a-z0-9])' + escRe(k) + '($|[^a-z0-9])').test(n))) return c.id;
  }
  return null;
}

// Descobre a forma de pagamento citada no trecho (e a recorta do texto).
function acharForma(acha, ctx) {
  const PRE = '(?:(?:no|na|com o|com a|pelo|pela|via|por|em)\\s+)?';
  const padrao = ctx.formas.find(f => f.id === ctx.formaPadraoId) || ctx.formas[0];
  const reNome = f => new RegExp('\\b' + PRE + escRe(plano(f.nome)).replace(/\s+/g, '\\s+') + '(?![a-z0-9])');
  const porTamanho = [...ctx.formas].sort((a, b) => b.nome.length - a.nome.length);
  // 1) nome completo de uma forma com mais de uma palavra ("cartão do pai")
  for (const f of porTamanho) if (/\s/.test(f.nome.trim()) && acha(reNome(f))) return f.id;
  // 2) origem: "do pai", "cartão da mãe", "no crédito do pai"
  for (const o of ctx.origens) {
    const nome = plano(o.nome);
    if (/^(minha|meu)\b/.test(nome)) continue;
    const m = acha(new RegExp('\\b(?:(?:no|com o|pelo)\\s+)?(?:cartao\\s+)?(?:de\\s+)?(?:(credito|debito)\\s+)?d[aoe]\\s+' + escRe(nome).replace(/\s+/g, '\\s+') + '(?![a-z0-9])'));
    if (m) {
      const dela = ctx.formas.filter(f => f.origemId === o.id);
      const f = (m[1] && dela.find(x => x.tipo === m[1])) || dela.find(x => x.tipo === 'credito') || dela[0];
      if (f) return f.id;
    }
  }
  // 3) nome de forma com uma palavra só ("pix", "nubank")
  for (const f of porTamanho) if (!/\s/.test(f.nome.trim()) && acha(reNome(f))) return f.id;
  // 4) tipo genérico: fica na origem padrão quando existir
  const m = acha(/\b(?:(?:no|na|em|por|via|com)\s+)?(?:cartao\s+de\s+)?(pix|debito|credito|dinheiro)\b/);
  if (m) {
    const f = ctx.formas.find(x => x.tipo === m[1] && padrao && x.origemId === padrao.origemId) || ctx.formas.find(x => x.tipo === m[1]);
    if (f) return f.id;
  }
  return null;
}

function parseUm(trecho, ctx, base) {
  let orig = ' ' + trecho.normalize('NFC') + ' ', pl = plano(orig);
  // procura no texto plano e apaga o trecho encontrado (com espaços) nas duas versões
  const acha = re => {
    const m = re.exec(pl);
    if (m) { const i = m.index, br = ' '.repeat(m[0].length); orig = orig.slice(0, i) + br + orig.slice(i + m[0].length); pl = pl.slice(0, i) + br + pl.slice(i + m[0].length); }
    return m;
  };
  const r = { data: null, parcelas: 1 };
  let m, nota = '';
  // Observação: tudo o que for dito DEPOIS da data ("... ontem com a Isabella" -> "com a Isabella").
  // Sem data falada, a observação fica em branco.
  for (const re of [/\b(?:no\s+)?dia\s+\d{1,2}\b/, /\b(?:anteontem|ontem|hoje)\b/, /\b(?:n[oa]\s+)?(?:domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:-feira)?\b/]) {
    const d = re.exec(pl);
    if (d) {
      const fimData = d.index + d[0].length;
      nota = orig.slice(fimData).replace(/\s+/g, ' ').trim().replace(/^[,;:.\-–]+\s*/, '');
      orig = orig.slice(0, fimData) + ' '; pl = pl.slice(0, fimData) + ' ';
      break;
    }
  }
  if ((m = acha(/\b(?:em\s+)?(\d{1,2})\s*(?:x|vezes)\b/))) r.parcelas = Math.max(1, +m[1]);
  if ((m = acha(/\b(?:no\s+)?dia\s+(\d{1,2})\b/))) {
    let dt = diaNoMes(mesDe(base), +m[1]);
    if (dt > base) dt = diaNoMes(addMonths(mesDe(base), -1), +m[1]); // "dia 28" dito no dia 5 é o mês passado
    r.data = dt;
  } else if ((m = acha(/\b(anteontem|ontem|hoje)\b/))) {
    r.data = addDays(base, { hoje: 0, ontem: -1, anteontem: -2 }[m[1]]);
  } else if ((m = acha(/\b(?:n[oa]\s+)?(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:-feira)?\b/))) {
    const alvo = SEMANA.indexOf(m[1]);
    let dt = base;
    for (let i = 0; i < 7 && toDate(dt).getDay() !== alvo; i++) dt = addDays(dt, -1); // a ocorrência mais recente
    r.data = dt;
  }
  const formaId = acharForma(acha, ctx);
  m = acha(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?(?:\s*(?:reais|real|contos?|pila)\b)?/);
  if (!m) return null;
  const valor = +m[1].replace(/\./g, '') * 100 + (m[2] ? +m[2].padEnd(2, '0') : 0);
  // a descrição é o que sobrou, sem conectivos soltos nas pontas
  let d = orig.replace(/\s+/g, ' ').trim(), antes;
  const ini = new RegExp('^' + CONECTIVOS + '\\s+', 'i'), fim = new RegExp('\\s+' + CONECTIVOS + '$', 'i'), so = new RegExp('^' + CONECTIVOS + '$', 'i');
  do { antes = d; d = d.replace(ini, '').replace(fim, ''); } while (d !== antes);
  if (so.test(d)) d = '';
  const categoriaId = adivinharCat(d, ctx);
  const cat = ctx.categorias.find(c => c.id === categoriaId);
  return { valor, descricao: d ? d[0].toUpperCase() + d.slice(1) : (cat ? cat.nome : 'Gasto'), categoriaId, formaPagamentoId: formaId, data: r.data, parcelas: r.parcelas, nota };
}

// Frase -> lista de gastos. Cada item: { valor (centavos), descricao, categoriaId (ou null), formaPagamentoId, data, parcelas }.
// Quando há parcelas ("em 3x"), o valor informado é o total da compra.
export function parseFrase(txt, ctx) {
  const base = ctx.hoje;
  const itens = separar(extenso(String(txt || ''))).map(p => parseUm(p, ctx, base)).filter(p => p && p.valor > 0);
  if (!itens.length) return itens;
  // Forma de pagamento ou data ditas só no último gasto valem para todos ("45 no almoço e 12 no uber no cartão do pai").
  const ult = itens[itens.length - 1];
  for (const k of ['formaPagamentoId', 'data', 'nota']) if (ult[k] && itens.slice(0, -1).every(p => !p[k])) itens.forEach(p => { p[k] = ult[k]; });
  const padrao = ctx.formas.find(f => f.id === ctx.formaPadraoId) || ctx.formas[0];
  itens.forEach(p => { p.formaPagamentoId = p.formaPagamentoId || (padrao ? padrao.id : ''); p.data = p.data || base; });
  return itens;
}

// Linha da caixa de entrada da Siri: "2026-11-25T17:30:00-03:00|30 na farmácia no cartão da mãe".
// A data da linha vira a data padrão do gasto. Linha sem data usa "hoje".
export function parseLinhaSiri(linha, hoje) {
  const m = /^\s*(\d{4}-\d{2}-\d{2})(?:T[^|]*)?\|(.*)$/.exec(linha);
  return m ? { data: m[1], texto: m[2].trim() } : { data: hoje, texto: linha.trim() };
}
