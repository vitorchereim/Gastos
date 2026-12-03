// Gastos — interface, senha mestra e sincronização.
// Organização deste arquivo: estado → cálculos → gravação e sincronização → telas → gráficos →
// lançamento de gastos → editores de configuração → exportação → entrada (login/senha) → eventos.
import { $, $$, pad, toDate, hojeISO, addDays, addMonths, mesDe, diasNoMes, diaNoMes, MESC, DIAS, nomeMes, mesCurto, dm, fmt, fmtNum, centavos, esc, norm, agora, uid, soma } from './js/util.js';
import { parseFrase, parseLinhaSiri, adivinharCat } from './js/parser.js';
import { derivar, cifrar, decifrar, lerEnvelope, novoSalt, hashLinha } from './js/cripto.js';
import * as banco from './js/banco.js';
import { dadosIniciais, mesclar, normalizar, lancarFixos, novoGasto, CORES, TIPOS } from './js/modelo.js';
import * as nuvem from './js/nuvem.js';

/* =====================================================================
   Estado
   ===================================================================== */
let D = null;            // dados em memória (descriptografados)
let chave = null;        // chave AES derivada da senha mestra (não exportável)
let salt = null;         // salt da chave atual
let HOJE = hojeISO();
let etagRemoto = null;   // versão do dados.enc vista na última sincronização
let sujo = false;        // há mudanças locais ainda não enviadas
let rev = 0;             // contador de mudanças (para saber se algo mudou durante um envio)
let senhaTrocada = false; // a senha foi trocada aqui e ainda não chegou à nuvem
let sobrescrever = false; // o usuário esqueceu a senha e decidiu recomeçar: a nuvem será substituída
const S = { tela: 'inicio', origem: 'todas', mes: mesDe(HOJE), cat: '', busca: '', tema: localStorage.getItem('gastos-tema') || 'auto', sync: 'local' };
const reduce = matchMedia('(prefers-reduced-motion:reduce)').matches;
const mqDesk = matchMedia('(min-width:900px)');
const isDesk = () => document.body.classList.contains('desk');
const cssv = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

/* ---------- consultas ---------- */
const ativos = a => a.filter(x => !x.deleted);
const origens = () => ativos(D.origens);
const formas = () => ativos(D.formasPagamento);
const categorias = () => ativos(D.categorias);
const orig = id => D.origens.find(o => o.id === id) || { id: '', nome: '—', cor: '#8A9196', orcamentoMensal: null };
const forma = id => D.formasPagamento.find(f => f.id === id) || { id: '', nome: '—', tipo: 'outro', origemId: '', cartaoId: null };
const cat = id => D.categorias.find(c => c.id === id) || D.categorias.find(c => c.id === 'cat-out') || { id: '', nome: 'Outros', emoji: '📦', cor: '#a3a8ad', palavrasChave: [] };
const gasto = id => D.gastos.find(g => g.id === id);
const toca = o => { o.updatedAt = agora(); return o; };
const semParcela = s => s.replace(/\s*\(\d+\/\d+\)$/, '');
// contexto que o interpretador de texto precisa
const ctx = (base = HOJE) => ({ hoje: base, formas: formas(), origens: origens(), categorias: categorias(), aprendizado: D.aprendizado, formaPadraoId: D.config.formaPadraoId });

/* =====================================================================
   Cálculos
   ===================================================================== */
const vivos = () => D.gastos.filter(g => !g.deleted);
// Gastos em "Outros" que ainda não foram revisados (nem marcados como "manter em Outros")
const chaveDesc = g => norm(semParcela(g.descricao || ''));
const aCategorizar = () => vivos().filter(g => g.categoriaId === 'cat-out' && !g.revisado && !(D.aprendizado[chaveDesc(g)] && D.aprendizado[chaveDesc(g)].c === 'cat-out'))
  .sort((a, b) => (b.data || '').localeCompare(a.data || ''));
const doMes = (key, o = S.origem) => vivos().filter(g => mesDe(g.data) === key && (o === 'todas' || g.origemId === o));
// "feitos" = já aconteceram (data até hoje). Gastos com data futura (parcelas) contam como previstos.
const feitos = (key, o = S.origem) => doMes(key, o).filter(g => g.data <= HOJE);
// Contas fixas do mês atual que ainda não viraram gasto.
function fixosPendentes(key, o) {
  if (key !== mesDe(HOJE)) return [];
  return ativos(D.fixos).filter(f => f.ativo && (o === 'todas' || forma(f.formaPagamentoId).origemId === o) && !D.gastos.some(g => g.fixoId === f.id && mesDe(g.data) === key));
}
function resumoDe(o) {
  const key = mesDe(HOJE);
  return { fe: soma(feitos(key, o)), prev: soma(doMes(key, o).filter(g => g.data > HOJE)) + soma(fixosPendentes(key, o)), orc: orig(o).orcamentoMensal || 0 };
}
// Disponível no mês = orçamento − gastos feitos − previstos. Na visão "Todas", soma só as origens com orçamento.
function resumo(o) {
  const key = mesDe(HOJE), dia = +HOJE.slice(8);
  let fe, prev, orc, disp, comp;
  if (o === 'todas') {
    const rs = origens().map(x => resumoDe(x.id)), com = rs.filter(r => r.orc);
    fe = soma(doMes(key, 'todas').filter(g => g.data <= HOJE));
    prev = soma(doMes(key, 'todas').filter(g => g.data > HOJE)) + soma(fixosPendentes(key, 'todas'));
    orc = com.reduce((s, r) => s + r.orc, 0);
    comp = com.reduce((s, r) => s + r.fe + r.prev, 0);
    disp = orc - comp;
  } else {
    ({ fe, prev, orc } = resumoDe(o)); comp = fe + prev; disp = orc - comp;
  }
  return { fe, prev, orc, disp, proj: Math.round(fe / dia * diasNoMes(key)) + prev, pct: orc ? Math.round(comp / orc * 100) : 0 };
}
const delta = (a, b) => b ? Math.round((a - b) / b * 100) : null;
const deltaHTML = (a, b, rot) => {
  const d = delta(a, b);
  if (d === null) return `<span class="delta flat">— ${rot}</span>`;
  return `<span class="delta ${d > 0 ? 'up' : d < 0 ? 'down' : 'flat'}">${d > 0 ? '↑' : d < 0 ? '↓' : '='} ${Math.abs(d)}% ${rot}</span>`;
};
// Fatura do cartão: cada compra entra na fatura que fecha no primeiro fechamento a partir da data da compra.
function fechamentoApos(dt, dia) { let f = diaNoMes(mesDe(dt), dia); if (dt > f) f = diaNoMes(addMonths(mesDe(dt), 1), dia); return f; }
function fatura(c) {
  const fA = fechamentoApos(HOJE, c.diaFechamento), fP = diaNoMes(addMonths(mesDe(fA), 1), c.diaFechamento);
  const gs = vivos().filter(g => forma(g.formaPagamentoId).cartaoId === c.id);
  const de = f => gs.filter(g => fechamentoApos(g.data, c.diaFechamento) === f);
  const venc = f => c.diaVencimento > c.diaFechamento ? diaNoMes(mesDe(f), c.diaVencimento) : diaNoMes(addMonths(mesDe(f), 1), c.diaVencimento);
  return { fA, fP, atual: de(fA), prox: de(fP), vA: venc(fA), vP: venc(fP) };
}

/* =====================================================================
   Gravação local e sincronização com o OneDrive
   ===================================================================== */
let fila = Promise.resolve(), tLocal, tSync;
// Grava a cópia criptografada no IndexedDB (uma gravação por vez).
function gravarLocal() {
  fila = fila.then(async () => {
    if (!D || !chave) return;
    await banco.set('cofre', await cifrar(D, chave, salt));
    await banco.set('meta', { etagRemoto, sujo, senhaTrocada, sobrescrever });
  }).catch(e => console.error('Falha ao gravar no aparelho', e));
  return fila;
}
// Toda alteração nos dados passa por aqui: grava no aparelho logo e agenda a sincronização (com debounce).
function mudou() {
  rev++; sujo = true;
  clearTimeout(tLocal); tLocal = setTimeout(gravarLocal, 250);
  clearTimeout(tSync); tSync = setTimeout(sincronizar, 2500);
}

const SYNC = { ok: 'Sincronizado', sync: 'Sincronizando', off: 'Offline', err: 'Erro ao sincronizar', login: 'Entrar para sincronizar', local: 'Só neste aparelho' };
const syncHTML = () => `<button class="sync s-${S.sync}" data-act="sync" aria-label="${SYNC[S.sync]}"><i></i><span>${SYNC[S.sync]}</span></button>`;
function setSync(s) { S.sync = s; const el = $('.sync'); if (el) el.outerHTML = syncHTML(); }

let sincronizando = false, deNovo = false;
// Sincroniza: baixa e mescla o que mudou na nuvem, importa a caixa de entrada da Siri e envia as mudanças locais.
async function sincronizar() {
  if (!D || !chave) return;
  if (!nuvem.contaAtual()) { setSync(nuvem.configurado() ? 'login' : 'local'); return; }
  if (!navigator.onLine) { setSync('off'); return; }
  if (sincronizando) { deNovo = true; return; }
  sincronizando = true; setSync('sync');
  let mudouTela = false, siri = null;
  try {
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      // 1) baixar e mesclar, se o arquivo da nuvem mudou desde a última vez
      const m = await nuvem.meta('dados.enc');
      if (m && m.eTag !== etagRemoto) {
        const env = lerEnvelope(await nuvem.baixar(m));
        if (env.salt !== salt && sobrescrever) {
          // senha esquecida: os dados antigos da nuvem são ilegíveis e serão substituídos
        } else {
          let remoto, k = chave;
          if (env.salt === salt) remoto = await decifrar(env, chave);
          else {
            // a nuvem usa outra senha mestra (trocada em outro aparelho, ou este aparelho começou sem conta)
            const r = await pedirChaveRemota(env);
            if (!r) { setSync('err'); return; }
            remoto = r.d; k = r.k;
          }
          D = mesclar(D, remoto); mudouTela = true;
          if (env.salt !== salt && !senhaTrocada) { chave = k; salt = env.salt; if (await banco.get('chave')) await banco.set('chave', { chave, salt }); }
          else if (env.salt !== salt) sujo = true; // a senha nova (trocada aqui) ainda precisa subir
        }
        etagRemoto = m.eTag;
      }
      // 2) contas fixas do dia e caixa de entrada da Siri
      if (lancarFixos(D, HOJE)) { rev++; sujo = true; mudouTela = true; }
      const imp = await importarSiri();
      if (imp) { siri = siri || { gastos: [], falhas: [] }; siri.gastos.push(...imp.gastos); siri.falhas.push(...imp.falhas); if (imp.gastos.length) mudouTela = true; }
      // 3) enviar, se há mudanças locais (ou se o arquivo ainda não existe)
      if (sujo || !m) {
        const revEnvio = rev;
        try {
          const r = await nuvem.enviar('dados.enc', await cifrar(D, chave, salt), m ? m.eTag : null);
          etagRemoto = r.eTag; sujo = rev !== revEnvio; senhaTrocada = false; sobrescrever = false;
        } catch (e) {
          if (e.code === 'CONFLITO') continue; // outro aparelho gravou no meio do caminho: baixa, mescla e tenta de novo
          throw e;
        }
      }
      // 4) só depois de salvar na nuvem, esvaziar a caixa de entrada
      if (imp) await limparEntrada(imp);
      break;
    }
    await gravarLocal();
    setSync('ok');
    if (mudouTela && !$('#sheet').classList.contains('on')) render({ quiet: true });
    if (siri) avisarSiri(siri);
    if (sujo) deNovo = true;
  } catch (e) {
    console.warn('Sincronização falhou', e);
    if (e.code === 'LOGIN') { renovarLogin(); return; }
    setSync(navigator.onLine ? 'err' : 'off');
  } finally {
    sincronizando = false;
    if (deNovo) { deNovo = false; clearTimeout(tSync); tSync = setTimeout(sincronizar, 800); }
  }
}

// Sessão da Microsoft expirada: renova sozinho. Primeiro em silêncio; se não der, vai ao login da Microsoft
// uma vez por abertura do app (a conta já vem escolhida; normalmente volta sozinho em 1–2 s).
let renovando = false;
async function renovarLogin(forcar) {
  if (renovando) return;
  renovando = true;
  try {
    if (await nuvem.renovar(false)) { renovando = false; setTimeout(sincronizar, 300); return; }
    let ja = false; try { ja = sessionStorage.getItem('gastos-renovou') === '1'; } catch (e) { /* sem storage */ }
    if (!navigator.onLine || (ja && !forcar)) { setSync('login'); renovando = false; return; }
    try { sessionStorage.setItem('gastos-renovou', '1'); if (PENDENTE) sessionStorage.setItem('gasto-pendente', PENDENTE); } catch (e) { /* sem storage */ }
    await gravarLocal();
    await nuvem.renovar(true);
  } catch (e) { console.warn('Falha ao renovar o login', e); setSync('login'); renovando = false; }
}

// Pede a senha mestra usada na nuvem e devolve { k: chave, d: dados } (ou null se cancelar).
function pedirChaveRemota(env) {
  return dialogo({
    titulo: 'Senha mestra da nuvem',
    texto: 'Os dados no OneDrive estão protegidos por outra senha mestra (ela pode ter sido trocada em outro aparelho). Digite-a para continuar sincronizando.',
    ok: 'Desbloquear',
    senha: async v => { try { const k = await derivar(v, env.salt, env.iter); return { k, d: await decifrar(env, k) }; } catch (e) { return null; } }
  });
}

/* ---------- caixa de entrada da Siri (entrada.txt na pasta do app) ---------- */
async function importarSiri() {
  // Lê a caixa de entrada. Aceita "entrada.txt" e também "entrada" (sem extensão),
  // porque alguns atalhos do iPhone gravam o arquivo sem o ".txt".
  let res = null;
  for (const nome of ['entrada.txt', 'entrada']) {
    const r = await importarArquivo(nome);
    if (!r) continue;
    if (!res) res = { ms: [], gastos: [], falhas: [] };
    res.ms.push({ nome, m: r.m }); res.gastos.push(...r.gastos); res.falhas.push(...r.falhas);
  }
  return res;
}
async function importarArquivo(nome) {
  const m = await nuvem.meta(nome);
  if (!m || !m.size) return null;
  const linhas = (await nuvem.baixar(m)).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!linhas.length) return null;
  const ja = new Set(D.importadas), gastos = [], falhas = [];
  for (const l of linhas) {
    const h = await hashLinha(l);
    if (ja.has(h)) continue;           // já importada (o processamento anterior foi interrompido antes de esvaziar)
    ja.add(h); D.importadas.push(h);
    const { data, texto } = parseLinhaSiri(l, HOJE);
    const itens = parseFrase(texto, ctx(data));
    if (!itens.length) { falhas.push(texto); continue; }
    itens.forEach(p => gastos.push(...criar(p).gastos));
  }
  D.importadas = D.importadas.slice(-1000);
  if (gastos.length || falhas.length) { rev++; sujo = true; }
  return { m, gastos, falhas };
}
// Esvazia os arquivos. Se a Siri acrescentou linhas enquanto importávamos, deixa como está:
// na próxima sincronização as linhas antigas são reconhecidas e só as novas entram.
async function limparEntrada(imp) {
  for (const { nome, m } of imp.ms) {
    try { await nuvem.enviar(nome, '\n', m.eTag); }
    catch (e) { if (e.code !== 'CONFLITO') throw e; }
  }
}
function avisarSiri({ gastos, falhas }) {
  if (gastos.length) {
    toast(`${gastos.length} gasto${gastos.length === 1 ? '' : 's'} importado${gastos.length === 1 ? '' : 's'} da Siri`,
      () => { gastos.forEach(g => { toca(g).deleted = true; }); mudou(); render({ quiet: true }); },
      { rot: 'Ver', fn: () => { S.tela = 'lista'; S.mes = mesDe(HOJE); S.origem = 'todas'; S.cat = ''; S.busca = ''; render(); } });
  } else if (falhas.length) toast(`A Siri enviou ${falhas.length} frase${falhas.length === 1 ? '' : 's'} sem valor: "${falhas[0]}"`);
}

/* =====================================================================
   Peças de interface
   ===================================================================== */
const ic = p => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const I = {
  inicio: ic('<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>'),
  lista: ic('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>'),
  rel: ic('<path d="M12 3a9 9 0 1 0 9 9h-9z"/><path d="M15.5 3.6A9 9 0 0 1 20.4 8.5H15.5z"/>'),
  cons: ic('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>'),
  mais: ic('<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>'),
  fixos: ic('<path d="M4 11V9a3 3 0 0 1 3-3h11l-3-3M20 13v2a3 3 0 0 1-3 3H6l3 3"/>'),
  cartoes: ic('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18"/>'),
  config: ic('<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.5"/><circle cx="8" cy="17" r="2.5"/>'),
  plus: ic('<path d="M12 5v14M5 12h14"/>'), mic: ic('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  x: ic('<path d="M6 6l12 12M18 6L6 18"/>'), edit: ic('<path d="M4 20h4L19 9l-4-4L4 16z"/>'), trash: ic('<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>'),
  left: ic('<path d="M15 5l-7 7 7 7"/>'), right: ic('<path d="M9 5l7 7-7 7"/>')
};
const escuro = c => `color-mix(in srgb,${c} 70%,#000)`;
// variáveis CSS com a cor da origem (--oc) e a versão escura para fundos com texto branco (--od)
const ocss = id => id === 'todas' ? '--oc:var(--ink-3);--od:var(--h-todas)' : `--oc:${orig(id).cor};--od:${escuro(orig(id).cor)}`;
const otag = id => `<span class="otag" style="${ocss(id)}">${esc(orig(id).nome)}</span>`;

function chipsOrigem() {
  const its = [...origens().map(o => [o.id, o.nome]), ['todas', 'Todas']];
  return `<div class="ochips" role="group" aria-label="Origem">${its.map(([id, n]) => `<button class="ochip${S.origem === id ? ' on' : ''}" style="${ocss(id)}" data-act="origem" data-v="${id}" aria-pressed="${S.origem === id}"><i class="dot"></i>${esc(n)}</button>`).join('')}</div>`;
}
const MIN_MES = '2015-01', maxMes = () => addMonths(mesDe(HOJE), 36);
function mesNav() {
  return `<div class="mesnav"><button data-act="mes" data-v="-1" aria-label="Mês anterior"${S.mes <= MIN_MES ? ' disabled' : ''}>${I.left}</button><b>${nomeMes(S.mes)}</b><button data-act="mes" data-v="1" aria-label="Próximo mês"${S.mes >= maxMes() ? ' disabled' : ''}>${I.right}</button></div>`;
}
function gRow(g) {
  const c = cat(g.categoriaId), f = forma(g.formaPagamentoId), fut = g.data > HOJE, d = esc(g.descricao);
  return `<div class="g-row${fut ? ' fut' : ''}" data-id="${g.id}">
  <div class="g-acts"><button class="a-edit" data-act="editar" data-id="${g.id}" aria-label="Editar ${d}">${I.edit}</button><button class="a-del" data-act="excluir" data-id="${g.id}" aria-label="Excluir ${d}">${I.trash}</button></div>
  <div class="g-in" data-act="editar" data-id="${g.id}" role="button" tabindex="0" aria-label="${d}, ${fmt(g.valor)}. Editar">
   <span class="g-emo" style="--cc:${c.cor}">${c.emoji}</span>
   <span class="g-txt"><b>${d}</b><small>${esc(c.nome)} · ${esc(f.nome)}${fut ? ' · previsto' : ''}</small>${g.nota ? `<small class="g-nota">“${esc(g.nota)}”</small>` : ''}</span>
   <span class="g-val"><b>${fmt(g.valor)}</b>${otag(g.origemId)}</span>
  </div></div>`;
}
const vazio = (e, t, d) => `<div class="vazio"><span class="e">${e}</span><b>${t}</b>${d}</div>`;
const ordena = a => a.sort((x, y) => y.data.localeCompare(x.data) || (y.createdAt || '').localeCompare(x.createdAt || ''));
// Top N categorias + "Outras" (mais que isso vira um arco-íris ilegível no gráfico).
function porCategoria(gs, n = 7) {
  const todas = D.categorias.map(c => ({ nome: c.nome, emoji: c.emoji, cor: c.cor, id: c.id, t: soma(gs.filter(g => g.categoriaId === c.id)) })).filter(x => x.t).sort((a, b) => b.t - a.t);
  if (todas.length <= n + 1) return todas;
  const resto = todas.slice(n);
  return [...todas.slice(0, n), { nome: `Outras (${resto.length})`, emoji: '➕', cor: '#a3a8ad', ids: resto.map(x => x.id), t: resto.reduce((s, x) => s + x.t, 0) }];
}

/* =====================================================================
   Telas
   ===================================================================== */
const TIT = { inicio: 'Início', lista: 'Lista do mês', fixos: 'Fixos e parcelas', cartoes: 'Cartões', rel: 'Relatórios', cons: 'Consolidado', config: 'Configurações', mais: 'Mais' };
const TELAS = {
  inicio() {
    const o = S.origem, r = resumo(o), key = mesDe(HOJE), est = r.pct >= 90 ? 'bad' : r.pct >= 70 ? 'warn' : 'good';
    const restam = diasNoMes(key) - (+HOJE.slice(8)), dif = r.orc - r.proj;
    const alertas = categorias().filter(c => c.limiteMensal).map(c => ({ c, t: soma(feitos(key, 'todas').filter(g => g.categoriaId === c.id)) }))
      .map(a => ({ ...a, p: Math.round(a.t / a.c.limiteMensal * 100) })).filter(a => a.p >= 80).sort((a, b) => b.p - a.p);
    const ult = ordena(feitos(key, o)).slice(0, 5);
    return `${chipsOrigem()}
 <div class="cols"><div class="col">
  <section class="hero" style="--hc:${o === 'todas' ? 'var(--h-todas)' : escuro(orig(o).cor)}" aria-label="Resumo do mês">
   <div class="hero-top"><span>${r.orc ? 'Disponível no mês' : 'Gasto no mês'}</span><span>${o === 'todas' ? 'Todas as origens' : esc(orig(o).nome)}</span></div>
   <div class="hero-num" data-count="${r.orc ? r.disp : r.fe}">${fmt(r.orc ? r.disp : r.fe)}</div>
   ${r.orc ? `<div class="bar ${est}" role="img" aria-label="${r.pct}% do orçamento comprometido"><i data-w="${Math.min(100, r.pct)}"></i></div>
   <div class="hero-sub"><span>${r.pct}% comprometido</span><span>orçamento ${fmt(r.orc)}</span></div>` : ''}
   <div class="hero-stats"><div><small>Gasto</small><b>${fmt(r.fe)}</b></div><div><small>Previsto</small><b>${fmt(r.prev)}</b></div><div><small>${restam} dia${restam === 1 ? '' : 's'} restante${restam === 1 ? '' : 's'}</small><b>${r.orc && restam ? fmt(Math.max(0, Math.round(r.disp / restam))) + '/dia' : '—'}</b></div></div>
  </section>
  <section class="card proj"><span class="muted">Projeção de fechamento no ritmo atual</span>
   <b class="big">${fmt(r.proj)}</b>
   ${r.orc ? `<span class="pill ${dif < 0 ? 'bad' : 'good'}">${dif < 0 ? '▲ ' + fmt(-dif) + ' acima do orçamento' : '✓ sobram ' + fmt(dif)}</span>` : `<button class="pill neu" data-act="nav" data-v="config">Definir orçamento em Configurações</button>`}
  </section>
 </div><div class="col">
  ${alertas.length ? `<div class="sec"><span>Categorias em alerta</span><span>todas as origens</span></div><section class="group stag">${alertas.map(a => `<div class="alerta"><div class="alerta-l"><span>${a.c.emoji} ${esc(a.c.nome)}</span><span class="pill ${a.p >= 100 ? 'bad' : 'warn'}">${a.p >= 100 ? (a.p > 100 ? 'Estourou ' + (a.p - 100) + '%' : 'No limite') : a.p + '% do limite'}</span></div><div class="bar ${a.p >= 100 ? 'bad' : 'warn'}"><i data-w="${Math.min(100, a.p)}"></i></div><span class="muted num">${fmt(a.t)} de ${fmt(a.c.limiteMensal)}</span></div>`).join('')}</section>` : ''}
  ${(() => { const pend = aCategorizar(); return pend.length ? `<div class="sec"><span>A categorizar (${pend.length})</span><span>foram para Outros</span></div><section class="group stag">${pend.slice(0, 8).map(g => `<div class="acat"><div class="acat-t"><span><b>${esc(g.descricao)}</b><small>${dm(g.data)} · ${esc(forma(g.formaPagamentoId).nome)}</small></span><b class="num">${fmt(g.valor)}</b></div><div class="chips">${categorias().filter(c => c.id !== 'cat-out').map(c => `<button type="button" class="chip" style="--cc:${c.cor}" data-act="cfix" data-id="${g.id}" data-v="${c.id}">${c.emoji} ${esc(c.nome)}</button>`).join('')}<button type="button" class="chip manter" data-act="cmanter" data-id="${g.id}">Manter em Outros</button></div></div>`).join('')}</section>` : ''; })()}
  <div class="sec"><span>Últimos gastos</span>${ult.length ? '<button data-act="nav" data-v="lista" style="color:var(--ink);font-weight:700;min-height:28px">Ver todos</button>' : ''}</div>
  ${ult.length ? `<section class="group stag">${ult.map(gRow).join('')}</section>` : vazio('🧾', 'Nenhum gasto neste mês', 'Toque em + e escreva algo como "45 no almoço".')}
 </div></div>`;
  },
  lista() {
    return `${mesNav()}${chipsOrigem()}
 <div class="filtros"><input class="inp" id="busca" type="search" placeholder="Buscar descrição" aria-label="Buscar por descrição" value="${esc(S.busca)}">
 <select class="inp" id="fCat" aria-label="Filtrar por categoria"><option value="">Categorias</option>${categorias().map(c => `<option value="${c.id}"${S.cat === c.id ? ' selected' : ''}>${c.emoji} ${esc(c.nome)}</option>`).join('')}</select></div>
 <div id="listaCorpo" class="col">${listaCorpo()}</div>`;
  },
  fixos() {
    const key = mesDe(HOJE);
    const fx = ativos(D.fixos).sort((a, b) => a.diaVencimento - b.diaVencimento), pars = ativos(D.parcelamentos);
    return `<div class="cols"><div class="col">
 <div class="sec"><span>Contas fixas</span><b>${fmt(soma(fx.filter(f => f.ativo)))}/mês</b></div>
 <section class="group stag">${fx.map(f => {
      const pago = D.gastos.some(g => g.fixoId === f.id && mesDe(g.data) === key), c = cat(f.categoriaId), fp = forma(f.formaPagamentoId);
      return `<div class="lin" data-act="ed" data-t="fixo" data-id="${f.id}" role="button" tabindex="0" style="cursor:pointer${f.ativo ? '' : ';opacity:.55'}"><span class="g-emo" style="--cc:${c.cor}">${c.emoji}</span><span class="g-txt"><b>${esc(f.descricao)}</b><small>Todo dia ${f.diaVencimento} · ${esc(fp.nome)}${f.ativo ? '' : ' · pausada'}</small></span>
  <span class="g-val"><b>${fmt(f.valor)}</b>${!f.ativo ? '' : pago ? '<span class="pill good">✓ Lançado</span>' : `<button class="btn-s" data-act="pago" data-id="${f.id}">Marcar como pago</button>`}</span></div>`;
    }).join('')}<button class="cfg tap add" data-act="ed" data-t="fixo"><span class="g-txt"><b>+ Nova conta fixa</b></span></button></section>
 <p class="muted" style="padding:0 4px">As contas fixas entram sozinhas no dia do vencimento. Até lá, contam como previsto no orçamento.</p>
 </div><div class="col">
 <div class="sec"><span>Parcelamentos</span><b>${fmt(pars.reduce((s, p) => s + (vivos().some(g => g.parcelaDe && g.parcelaDe.id === p.id && g.data > HOJE) ? p.valorParcela : 0), 0))}/mês</b></div>
 ${pars.length ? `<section class="group stag">${pars.map(p => {
      const gs = vivos().filter(g => g.parcelaDe && g.parcelaDe.id === p.id), pg = gs.filter(g => g.data <= HOJE).length, c = cat(p.categoriaId), oid = forma(p.formaPagamentoId).origemId, fim = addMonths(mesDe(p.primeiraData), p.totalParcelas - 1);
      return `<div class="parc" data-act="edparc" data-id="${p.id}" role="button" tabindex="0" style="cursor:pointer"><div class="parc-t"><span class="g-txt"><b>${c.emoji} ${esc(p.descricao)}</b><small>${fmt(p.valorParcela)}/mês · ${esc(forma(p.formaPagamentoId).nome)}</small></span>${otag(oid)}</div>
  <div class="bar" role="img" aria-label="${pg} de ${p.totalParcelas} parcelas"><i data-w="${Math.round(pg / p.totalParcelas * 100)}" style="background:${orig(oid).cor}"></i></div>
  <div class="parc-t muted num"><span><b style="color:var(--ink)">${pg}/${p.totalParcelas}</b> parcelas</span><span>restam ${fmt(soma(gs.filter(g => g.data > HOJE)))} · até ${mesCurto(fim)}/${fim.slice(2, 4)}</span></div></div>`;
    }).join('')}</section>` : vazio('🧩', 'Nenhuma compra parcelada', 'Ao lançar um gasto, ative "Parcelado" ou diga "em 3x".')}
 </div></div>`;
  },
  cartoes() {
    const cs = ativos(D.cartoes);
    if (!cs.length) return vazio('💳', 'Nenhum cartão', 'Cadastre um cartão em Configurações para acompanhar as faturas.');
    return `<div class="cartoes stag">${cs.map(c => {
      const f = fatura(c);
      return `<section class="card"><div class="cc-face" style="${ocss(c.origemId)};cursor:pointer" data-act="ed" data-t="cartao" data-id="${c.id}" role="button" tabindex="0" aria-label="Editar ${esc(c.nome)}"><small>${esc(orig(c.origemId).nome)}</small><b>${esc(c.nome)}</b><small>Fecha dia ${c.diaFechamento} · vence dia ${c.diaVencimento}</small></div>
  <div class="cc-fat"><div><small>Fatura atual</small><b>${fmt(soma(f.atual))}</b><em>fecha ${dm(f.fA)} · vence ${dm(f.vA)}</em><em>${f.atual.length} lançamento${f.atual.length === 1 ? '' : 's'}</em></div>
  <div><small>Próxima fatura</small><b>${fmt(soma(f.prox))}</b><em>fecha ${dm(f.fP)} · vence ${dm(f.vP)}</em><em>${f.prox.length} lançamento${f.prox.length === 1 ? '' : 's'}</em></div></div></section>`;
    }).join('')}</div>
 <p class="muted" style="padding:0 4px">A fatura é calculada pela data da compra e pelo dia de fechamento. No orçamento, cada gasto conta no mês da compra. Toque no cartão para ajustar os dias.</p>`;
  },
  rel() {
    const key = S.mes, o = S.origem, gs = feitos(key, o), total = soma(gs);
    if (!gs.length) return `${mesNav()}${chipsOrigem()}${vazio('📊', 'Sem gastos neste mês', 'Escolha outro mês ou outra origem.')}`;
    const ant = soma(feitos(addMonths(key, -1), o)), m3 = Math.round([1, 2, 3].reduce((s, i) => s + soma(feitos(addMonths(key, -i), o)), 0) / 3);
    const dias = key === mesDe(HOJE) ? +HOJE.slice(8) : diasNoMes(key);
    const cats = porCategoria(gs);
    const tops = {}; gs.forEach(g => { const k = semParcela(g.descricao); (tops[k] = tops[k] || { t: 0, n: 0 }).t += g.valor; tops[k].n++; });
    const top5 = Object.entries(tops).sort((a, b) => b[1].t - a[1].t).slice(0, 5);
    const maior = gs.reduce((a, b) => b.valor > a.valor ? b : a);
    return `${mesNav()}${chipsOrigem()}
 <div class="kpis stag">
  <div class="kpi"><small>Total do mês</small><b>${fmt(total)}</b>${deltaHTML(total, ant, 'vs. mês anterior')}</div>
  <div class="kpi"><small>Média de 3 meses</small><b>${fmt(m3)}</b>${deltaHTML(total, m3, 'vs. média')}</div>
  <div class="kpi"><small>Média diária</small><b>${fmt(Math.round(total / dias))}</b><span class="delta flat">${dias} dias</span></div>
  <div class="kpi"><small>Maior gasto</small><b>${fmt(maior.valor)}</b><span class="delta flat">${esc(semParcela(maior.descricao))}</span></div>
 </div>
 <div class="cols"><div class="col">
  <section class="card"><h2>Por categoria</h2><div class="rosca"><div class="rosca-c"><canvas id="chCat" role="img" aria-label="Rosca de gastos por categoria"></canvas><div class="rosca-m"><small>Total</small><b>${fmt(total)}</b></div></div>
  <ul class="leg">${cats.map(x => `<li><i style="--c:${x.cor}"></i><span>${x.emoji} ${esc(x.nome)}</span><b>${fmt(x.t)}</b><em>${Math.round(x.t / total * 100)}%</em></li>`).join('')}</ul></div></section>
 </div><div class="col">
  <section class="card"><h2>Por forma de pagamento</h2><div class="ch" id="boxFp"><canvas id="chFp" role="img" aria-label="Barras de gastos por forma de pagamento"></canvas></div></section>
  <section class="card"><h2>Top 5 descrições</h2><ol class="top5">${top5.map(([k, v], i) => `<li><i>${i + 1}</i><span>${esc(k)} <small>· ${v.n}×</small></span><b>${fmt(v.t)}</b></li>`).join('')}</ol></section>
 </div></div>`;
  },
  cons() {
    const key = S.mes, tot = origens().map(o => ({ o, t: soma(feitos(key, o.id)) })), total = tot.reduce((s, x) => s + x.t, 0);
    if (!total) return `${mesNav()}${vazio('🧮', 'Sem gastos neste mês', 'Escolha outro mês para ver o consolidado.')}`;
    const ant = soma(tot.map(x => ({ valor: soma(feitos(addMonths(key, -1), x.o.id)) })));
    const m3 = Math.round([1, 2, 3].reduce((s, i) => s + tot.reduce((q, x) => q + soma(feitos(addMonths(key, -i), x.o.id)), 0), 0) / 3);
    const legO = `<div class="legh">${origens().map(o => `<span style="${ocss(o.id)}"><i class="dot"></i>${esc(o.nome)}</span>`).join('')}</div>`;
    return `${mesNav()}
 <div class="cols"><div class="col">
  <section class="card"><span class="muted">Total de todas as origens</span><div class="total-g" data-count="${total}">${fmt(total)}</div>
   <div style="display:flex;gap:12px;flex-wrap:wrap">${deltaHTML(total, ant, 'vs. mês anterior')}${deltaHTML(total, m3, 'vs. média de 3 meses')}</div>
   <div class="share" role="img" aria-label="Participação de cada origem">${tot.map(x => `<i style="${ocss(x.o.id)}" data-w="${(x.t / total * 100).toFixed(1)}"></i>`).join('')}</div>
   <div class="share-l">${tot.map(x => `<div><small style="${ocss(x.o.id)}"><i class="dot"></i>${esc(x.o.nome)}</small><b>${Math.round(x.t / total * 100)}%</b><em>${fmt(x.t)}</em>${deltaHTML(x.t, soma(feitos(addMonths(key, -1), x.o.id)), '')}</div>`).join('')}</div>
  </section>
  <section class="card"><h2>Evolução mensal por origem</h2>${legO}<div class="ch" style="height:230px"><canvas id="chEvo" role="img" aria-label="Linha da evolução mensal de cada origem nos últimos 6 meses"></canvas></div></section>
 </div><div class="col">
  <section class="card"><h2>Categorias por origem</h2>${legO}<div class="ch" id="boxEmp"><canvas id="chEmp" role="img" aria-label="Barras de categorias empilhadas por origem"></canvas></div></section>
 </div></div>`;
  },
  config() {
    const conta = nuvem.contaAtual();
    const lin = (t, id, corpo, dir = '') => `<button class="cfg tap" data-act="ed" data-t="${t}" data-id="${id}">${corpo}${dir}<span class="chev">${I.right}</span></button>`;
    const add = (t, r) => `<button class="cfg tap add" data-act="ed" data-t="${t}"><span class="g-txt"><b>+ ${r}</b></span></button>`;
    const acao = (a, t, s, cls = '') => `<button class="cfg tap ${cls}" data-act="${a}"><span class="g-txt"><b>${t}</b>${s ? `<small>${s}</small>` : ''}</span><span class="chev">${I.right}</span></button>`;
    return `<div class="cols"><div class="col">
 <div class="sec"><span>Conta e sincronização</span></div>
 <section class="group">${conta
        ? `<div class="cfg"><span class="g-txt"><b>${esc(conta.username || conta.name || 'Conta Microsoft')}</b><small>Dados criptografados na pasta do app no OneDrive</small></span></div>${acao('sync', 'Sincronizar agora', SYNC[S.sync])}${acao('sair', 'Sair da conta Microsoft', 'Os dados continuam neste aparelho', 'danger')}`
        : nuvem.configurado() ? acao('entrar', 'Entrar com a Microsoft', 'Para sincronizar entre o iPhone e o PC')
          : `<div class="cfg"><span class="g-txt"><b>Sincronização desativada</b><small>Preencha o clientId no arquivo config.js (veja o README). Por enquanto os dados ficam só neste aparelho.</small></span></div>`}</section>
 <div class="sec"><span>Aparência</span></div>
 <section class="card"><div class="seg" role="group" aria-label="Tema">${[['auto', 'Automático'], ['claro', 'Claro'], ['escuro', 'Escuro']].map(([v, n]) => `<button class="${S.tema === v ? 'on' : ''}" data-act="tema" data-v="${v}" aria-pressed="${S.tema === v}">${n}</button>`).join('')}</div></section>
 <div class="sec"><span>Origens</span><span>orçamento mensal</span></div>
 <section class="group">${origens().map(o => lin('origem', o.id, `<i class="dot" style="--oc:${o.cor};width:14px;height:14px"></i><span class="g-txt"><b>${esc(o.nome)}</b></span>`, `<span class="muted num">${o.orcamentoMensal ? fmt(o.orcamentoMensal) : 'sem orçamento'}</span>`)).join('')}${add('origem', 'Nova origem')}</section>
 <div class="sec"><span>Formas de pagamento</span></div>
 <section class="group">${formas().map(f => lin('forma', f.id, `<span class="g-txt"><b>${esc(f.nome)}${f.id === D.config.formaPadraoId ? ' <span class="pill neu">Padrão</span>' : ''}</b><small>${(TIPOS.find(t => t[0] === f.tipo) || ['', 'Outro'])[1]}</small></span>`, otag(f.origemId))).join('')}${add('forma', 'Nova forma de pagamento')}</section>
 <div class="sec"><span>Cartões</span></div>
 <section class="group">${ativos(D.cartoes).map(c => lin('cartao', c.id, `<span class="g-txt"><b>${esc(c.nome)}</b><small>Fecha dia ${c.diaFechamento} · vence dia ${c.diaVencimento}</small></span>`, otag(c.origemId))).join('')}${add('cartao', 'Novo cartão')}</section>
 </div><div class="col">
 <div class="sec"><span>Categorias</span><span>limite mensal</span></div>
 <section class="group">${categorias().map(c => lin('categoria', c.id, `<span class="g-emo" style="--cc:${c.cor}">${c.emoji}</span><span class="g-txt"><b>${esc(c.nome)}</b><small>${esc((c.palavrasChave || []).slice(0, 4).join(', ') || 'sem palavras-chave')}</small></span>`, `<span class="muted num">${c.limiteMensal ? fmt(c.limiteMensal) : ''}</span>`)).join('')}${add('categoria', 'Nova categoria')}</section>
 <div class="sec"><span>Dados e segurança</span></div>
 <section class="group">${acao('senha', 'Trocar senha mestra', 'Recriptografa todos os dados')}${acao('bloquear', 'Bloquear este aparelho', 'Volta a pedir a senha mestra ao abrir')}${acao('csv', 'Exportar CSV', 'Por origem ou tudo')}${acao('backup', 'Backup JSON', 'Arquivo sem criptografia')}${acao('apagar', 'Apagar dados deste aparelho', conta ? 'A cópia no OneDrive continua lá' : 'Sem conta conectada, os dados serão perdidos', 'danger')}</section>
 <p class="muted" style="padding:0 4px">Gastos · os dados são criptografados neste aparelho antes de irem para o OneDrive. Sem a senha mestra, ninguém consegue lê-los, nem você.</p>
 </div></div>`;
  },
  mais() {
    const it = (v, s) => `<button class="cfg tap" data-act="nav" data-v="${v}"><span class="g-emo" style="--cc:var(--ink-3)">${I[v]}</span><span class="g-txt"><b>${TIT[v]}</b><small>${s}</small></span><span class="chev">${I.right}</span></button>`;
    return `<section class="group stag">${it('fixos', 'Contas do mês e compras parceladas')}${it('cartoes', 'Fechamento, vencimento e faturas')}${it('config', 'Conta, origens, categorias, tema e dados')}</section>`;
  }
};
function listaCorpo() {
  const b = norm(S.busca), all = ordena(doMes(S.mes).filter(g => (!S.cat || g.categoriaId === S.cat) && (!b || norm(g.descricao + ' ' + (g.nota || '')).includes(b))));
  if (!all.length) return vazio('🧾', 'Nada por aqui', S.busca || S.cat ? 'Nenhum gasto com esse filtro.' : 'Toque em + para lançar o primeiro gasto do mês.');
  const dias = {}; all.forEach(g => (dias[g.data] = dias[g.data] || []).push(g));
  return `<div class="sec"><span>${all.length} gasto${all.length === 1 ? '' : 's'}</span><b>${fmt(soma(all))}</b></div>` + Object.entries(dias).map(([d, gs]) => {
    const dt = toDate(d), rot = d === HOJE ? 'Hoje' : d === addDays(HOJE, -1) ? 'Ontem' : `${DIAS[dt.getDay()]}, ${dt.getDate()} de ${MESC[dt.getMonth()]}`;
    return `<div class="dia"><span>${rot}</span><span class="num">${fmt(soma(gs))}</span></div><section class="group">${gs.map(gRow).join('')}</section>`;
  }).join('');
}

/* =====================================================================
   Gráficos (Chart.js)
   ===================================================================== */
let charts = [];
function mk(id, cfg) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!window.Chart) { el.parentElement.innerHTML = '<p class="muted">Gráfico indisponível.</p>'; return; }
  charts.push(new Chart(el, cfg));
}
const opts = extra => ({
  responsive: true, maintainAspectRatio: false, animation: reduce ? false : { duration: 800, easing: 'easeOutQuart' },
  plugins: { legend: { display: false }, tooltip: { padding: 10, cornerRadius: 10, callbacks: { label: c => ` ${c.dataset.label ? c.dataset.label + ': ' : ''}${fmt(c.raw)}` } } }, ...extra
});
const eixos = () => {
  const i3 = cssv('--ink-3'), i2 = cssv('--ink-2'), l = cssv('--line');
  return {
    v: { ticks: { color: i3, maxTicksLimit: 5, callback: v => 'R$ ' + Math.round(v / 100).toLocaleString('pt-BR') }, grid: { color: l }, border: { display: false } },
    c: { ticks: { color: i2 }, grid: { display: false }, border: { display: false } }
  };
};
const POS = {
  rel() {
    const gs = feitos(S.mes, S.origem), surf = cssv('--surface'), e = eixos(), cats = porCategoria(gs);
    mk('chCat', { type: 'doughnut', data: { labels: cats.map(x => x.nome), datasets: [{ data: cats.map(x => x.t), backgroundColor: cats.map(x => x.cor), borderColor: surf, borderWidth: 2, hoverOffset: 4 }] }, options: opts({ cutout: '68%' }) });
    const fps = D.formasPagamento.map(f => ({ f, t: soma(gs.filter(g => g.formaPagamentoId === f.id)) })).filter(x => x.t).sort((a, b) => b.t - a.t);
    const box = $('#boxFp'); if (box) box.style.height = (fps.length * 38 + 34) + 'px';
    mk('chFp', { type: 'bar', data: { labels: fps.map(x => x.f.nome), datasets: [{ data: fps.map(x => x.t), backgroundColor: fps.map(x => orig(x.f.origemId).cor), borderRadius: 4, maxBarThickness: 18 }] }, options: opts({ indexAxis: 'y', scales: { x: e.v, y: e.c } }) });
  },
  cons() {
    const key = S.mes, gs = feitos(key, 'todas'), surf = cssv('--surface'), e = eixos(), os = origens(), cats = porCategoria(gs, 9);
    const daCat = (g, x) => x.ids ? x.ids.includes(g.categoriaId) : g.categoriaId === x.id;
    const box = $('#boxEmp'); if (box) box.style.height = (cats.length * 36 + 34) + 'px';
    mk('chEmp', {
      type: 'bar', data: { labels: cats.map(x => x.nome), datasets: os.map(o => ({ label: o.nome, data: cats.map(x => soma(gs.filter(g => g.origemId === o.id && daCat(g, x)))), backgroundColor: o.cor, borderColor: surf, borderWidth: { left: 0, right: 2, top: 0, bottom: 0 }, borderRadius: 3, maxBarThickness: 18 })) },
      options: opts({ indexAxis: 'y', scales: { x: { ...e.v, stacked: true }, y: { ...e.c, stacked: true } } })
    });
    const meses = [5, 4, 3, 2, 1, 0].map(i => addMonths(key, -i));
    mk('chEvo', {
      type: 'line', data: { labels: meses.map(mesCurto), datasets: os.map(o => ({ label: o.nome, data: meses.map(m => soma(feitos(m, o.id))), borderColor: o.cor, backgroundColor: o.cor, borderWidth: 2, tension: .35, pointRadius: meses.map((_, i) => i === 5 ? 5 : 0), pointHoverRadius: 6, pointBorderColor: surf, pointBorderWidth: 2 })) },
      options: opts({ interaction: { mode: 'index', intersect: false }, scales: { x: e.c, y: { ...e.v, beginAtZero: true } } })
    });
  }
};

/* =====================================================================
   Render
   ===================================================================== */
const NAV = [['inicio', 'Início'], ['lista', 'Lista'], ['rel', 'Relatórios'], ['cons', 'Consolidado'], ['mais', 'Mais']];
const NAVD = [['inicio', 'Início'], ['lista', 'Lista do mês'], ['fixos', 'Fixos e parcelas'], ['cartoes', 'Cartões'], ['rel', 'Relatórios'], ['cons', 'Consolidado'], ['config', 'Configurações']];
function montarNavegacao() {
  $('#tabbar').innerHTML = NAV.map(([v, n]) => `<button class="nv" data-act="nav" data-v="${v}">${I[v]}<span>${n}</span></button>`).join('');
  $('#side').innerHTML = `<div class="brand"><img src="icons/icon-192.png" alt="">Gastos</div>` + NAVD.map(([v, n]) => `<button class="nv" data-act="nav" data-v="${v}">${I[v]}<span>${n}</span></button>`).join('') + `<button class="novo" data-act="novo">${I.plus}Lançar gasto</button>`;
  $('#fab').innerHTML = I.plus;
}
function render(o = {}) {
  if (!D) return;
  charts.forEach(c => c.destroy()); charts = [];
  if (isDesk() && S.tela === 'mais') S.tela = 'fixos';
  if (S.origem !== 'todas' && !origens().some(x => x.id === S.origem)) S.origem = 'todas';
  const sub = ['fixos', 'cartoes', 'config'].includes(S.tela);
  $('#top').innerHTML = `<div class="top-l">${sub && !isDesk() ? `<button class="ib" data-act="nav" data-v="mais" aria-label="Voltar">${I.left}</button>` : ''}<h1>${TIT[S.tela]}</h1></div>${syncHTML()}`;
  const sc = $('#screen'), y = sc.scrollTop;
  sc.className = o.quiet ? '' : 'enter';
  sc.innerHTML = `<div class="wrap">${TELAS[S.tela]()}</div>`;
  sc.scrollTop = o.quiet ? y : 0;
  $$('.nv').forEach(b => { const on = b.dataset.v === S.tela || (b.closest('#tabbar') && b.dataset.v === 'mais' && sub); b.classList.toggle('on', !!on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  requestAnimationFrame(() => requestAnimationFrame(() => $$('[data-w]', sc).forEach(i => { i.style.width = i.dataset.w + '%'; })));
  $$('[data-count]', sc).forEach(conta);
  if (POS[S.tela]) POS[S.tela]();
}
// número contando até o valor
function conta(el) {
  const alvo = +el.dataset.count;
  if (reduce) { el.textContent = fmt(alvo); return; }
  const t0 = performance.now(), dur = 750;
  (function passo(t) { const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3); el.textContent = fmt(Math.round(alvo * e)); if (p < 1 && el.isConnected) requestAnimationFrame(passo); })(t0);
}
function esqueleto() {
  $('#screen').innerHTML = `<div class="wrap" aria-busy="true"><div class="sk" style="height:44px;width:70%"></div><div class="sk" style="height:210px;border-radius:26px"></div><div class="sk" style="height:92px"></div><div class="sk" style="height:62px"></div><div class="sk" style="height:62px"></div><div class="sk" style="height:62px"></div></div>`;
}

/* ---------- toast (com Desfazer por 5 s) ---------- */
let tTimer;
function toast(msg, undo, extra) {
  clearTimeout(tTimer);
  const box = $('#toasts');
  box.innerHTML = `<div class="toast" role="status"><svg class="ck" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><p>${esc(msg)}</p>${extra ? `<button id="tExtra">${extra.rot}</button>` : ''}${undo ? '<button id="tUndo">Desfazer</button><i class="tm"></i>' : ''}</div>`;
  const el = box.firstElementChild, some = () => { el.classList.add('out'); setTimeout(() => el.isConnected && el.remove(), 260); };
  if (undo) $('#tUndo').onclick = () => { clearTimeout(tTimer); undo(); some(); };
  if (extra) $('#tExtra').onclick = () => { clearTimeout(tTimer); extra.fn(); some(); };
  tTimer = setTimeout(some, undo ? 5000 : 3200);
}

/* ---------- diálogo de confirmação / senha ---------- */
// Sem "senha": resolve true/false. Com "senha" (função validadora): resolve o que ela devolver, ou null se cancelar.
function dialogo({ titulo, texto, ok = 'Confirmar', perigo = false, senha = null }) {
  return new Promise(res => {
    const d = $('#dlg');
    d.innerHTML = `<div class="dlg-box" role="alertdialog" aria-modal="true" aria-label="${esc(titulo)}"><h2>${esc(titulo)}</h2><p>${esc(texto)}</p>${senha ? '<input class="inp" id="dlgSenha" type="password" autocomplete="current-password" placeholder="Senha mestra" aria-label="Senha mestra"><p class="erro" id="dlgErro" role="alert"></p>' : ''}<div class="dlg-b"><button class="btn-s" id="dlgNao">Cancelar</button><button class="btn-s ${perigo ? 'perigo' : 'forte'}" id="dlgSim">${ok}</button></div></div>`;
    d.classList.add('on');
    const fim = v => { d.classList.remove('on'); d.innerHTML = ''; res(v); };
    const sim = $('#dlgSim');
    $('#dlgNao').onclick = () => fim(senha ? null : false);
    sim.onclick = async () => {
      if (!senha) return fim(true);
      const v = $('#dlgSenha').value; if (!v) return;
      sim.disabled = true; sim.textContent = 'Verificando…';
      const r = await senha(v);
      if (r) fim(r); else { sim.disabled = false; sim.textContent = ok; $('#dlgErro').textContent = 'Senha incorreta.'; }
    };
    if (senha) { const i = $('#dlgSenha'); i.onkeydown = e => { if (e.key === 'Enter') sim.click(); }; i.focus(); } else sim.focus();
  });
}
const confirma = (titulo, texto, ok, perigo) => dialogo({ titulo, texto, ok, perigo });

/* =====================================================================
   Lançar / editar gasto
   ===================================================================== */
let F = null;   // estado do formulário de gasto
let ED = null;  // editor genérico aberto (configurações)
const sheet = $('#sheet'), scrim = $('#scrim');
const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const temVoz = !iOS && ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window); // no iPhone, use o ditado do teclado

function abrirFolha() { sheet.scrollTop = 0; sheet.classList.add('on'); scrim.classList.add('on'); }
function fecharFolha() { sheet.classList.remove('on'); scrim.classList.remove('on'); if (document.activeElement && sheet.contains(document.activeElement)) document.activeElement.blur(); ED = null; }

// Cria os registros de um gasto interpretado: gasto simples, parcelado (uma linha por parcela) ou fixo mensal.
function criar(p) {
  const f = forma(p.formaPagamentoId), c = p.categoriaId || 'cat-out', criado = { gastos: [], parc: null, fixo: null };
  const base = { categoriaId: c, formaPagamentoId: f.id, origemId: f.origemId }, n = p.parcelas > 1 ? p.parcelas : 1, t = agora();
  if (n > 1) {
    const vp = Math.round(p.valor / n);
    const par = { id: uid(), descricao: p.descricao, valorParcela: vp, totalParcelas: n, primeiraData: p.data, categoriaId: c, formaPagamentoId: f.id, createdAt: t, updatedAt: t, deleted: false };
    D.parcelamentos.push(par); criado.parc = par;
    for (let i = 0; i < n; i++) {
      const g = novoGasto({ ...base, id: `${par.id}-${i + 1}`, valor: vp, descricao: `${p.descricao} (${i + 1}/${n})`, data: diaNoMes(addMonths(mesDe(p.data), i), +p.data.slice(8)), parcelaDe: { id: par.id, n: i + 1 }, nota: p.nota || '' });
      D.gastos.push(g); criado.gastos.push(g);
    }
  } else {
    let fixoId = null, id;
    if (p.fixo) {
      const fx = { id: uid(), descricao: p.descricao, valor: p.valor, categoriaId: c, formaPagamentoId: f.id, diaVencimento: +p.data.slice(8), ativo: true, createdAt: t, updatedAt: t, deleted: false };
      D.fixos.push(fx); criado.fixo = fx; fixoId = fx.id; id = `fx-${fx.id}-${mesDe(p.data)}`;
    }
    const g = novoGasto({ ...base, id, valor: p.valor, descricao: p.descricao, data: p.data, fixoId, nota: p.nota || '' });
    D.gastos.push(g); criado.gastos.push(g);
  }
  return criado;
}
function desfazerCriados(cs) {
  for (const c of cs) { c.gastos.forEach(g => { toca(g).deleted = true; }); if (c.parc) toca(c.parc).deleted = true; if (c.fixo) toca(c.fixo).deleted = true; }
}

function extrasHTML() {
  const v = centavos($('#fValor') ? $('#fValor').value : F.valor);
  return `<div class="tog"><span>Parcelado<small>${F.parcelado ? (v ? `${F.n}x de ${fmt(Math.round(v / F.n))}` : 'Informe o valor total') : 'O valor informado é o total'}</small></span>
  <span style="display:flex;gap:8px;align-items:center">${F.parcelado ? `<span class="step"><button type="button" data-act="fn" data-v="-1" aria-label="Menos parcelas">−</button><b>${F.n}x</b><button type="button" data-act="fn" data-v="1" aria-label="Mais parcelas">+</button></span>` : ''}<button type="button" class="sw" role="switch" aria-checked="${F.parcelado}" aria-label="Parcelado" data-act="ftog" data-v="parcelado"></button></span></div>
 <div class="tog"><span>Gasto fixo mensal<small>Repete todo mês neste dia</small></span><button type="button" class="sw" role="switch" aria-checked="${F.fixo}" aria-label="Gasto fixo mensal" data-act="ftog" data-v="fixo"></button></div>`;
}
function sheetHTML() {
  const ed = !!F.editId;
  return `<div class="grab"></div>
 <div class="sh-h"><h2>${ed ? 'Editar gasto' : 'Lançar gasto'}</h2><button class="ib" style="margin:0 -8px 0 0" data-act="fechar" aria-label="Fechar">${I.x}</button></div>
 ${ed ? '' : `<div class="livre"><textarea id="fTexto" rows="2" placeholder="Ex.: 45 no almoço no cartão do pai ontem com a Isabella" aria-label="Descreva o gasto em uma frase" enterkeyhint="send"></textarea>${temVoz ? `<button class="mic" data-act="mic" aria-label="Ditar">${I.mic}</button>` : ''}</div>
 <div class="dica"><b>Fale assim:</b> valor · o quê · como pagou · data · observação<br><span>Ex.: <i>45 no almoço no cartão do pai ontem com a Isabella</i></span></div>
 <div id="fPrev" aria-live="polite"></div><div class="ou">ou preencha</div>`}
 <div class="manual" id="fManual">
  <div class="valor"><span>R$</span><input id="fValor" inputmode="decimal" placeholder="0,00" aria-label="Valor" value="${F.valor}" autocomplete="off"></div>
  <input class="inp" id="fDesc" placeholder="Descrição" aria-label="Descrição" value="${esc(F.descricao)}" autocomplete="off" style="background:var(--bg)">
  <textarea class="inp" id="fNota" rows="2" placeholder="Observação (opcional)" aria-label="Observação" style="background:var(--bg);resize:vertical">${esc(F.nota || '')}</textarea>
  <span class="lbl">Categoria</span>
  <div class="chips" id="fCats">${categorias().map(c => `<button type="button" class="chip${F.cat === c.id ? ' on' : ''}" style="--cc:${c.cor}" data-act="fcat" data-v="${c.id}" aria-pressed="${F.cat === c.id}">${c.emoji} ${esc(c.nome)}</button>`).join('')}</div>
  <span class="lbl">Forma de pagamento</span>
  <div id="fFps" style="display:flex;flex-direction:column;gap:7px">${origens().map(o => `<div class="fpg" style="${ocss(o.id)}"><span><i class="dot"></i>${esc(o.nome.split(' ')[0])}</span><div class="chips">${formas().filter(f => f.origemId === o.id).map(f => `<button type="button" class="chip fp${F.fp === f.id ? ' on' : ''}" data-act="ffp" data-v="${f.id}" aria-pressed="${F.fp === f.id}">${esc(f.nome)}</button>`).join('')}</div></div>`).join('')}</div>
  <span class="lbl">Data</span>
  <div class="chips" id="fDatas"><button type="button" class="chip${F.data === HOJE ? ' on' : ''}" data-act="fdata" data-v="0">Hoje</button><button type="button" class="chip${F.data === addDays(HOJE, -1) ? ' on' : ''}" data-act="fdata" data-v="-1">Ontem</button><input type="date" class="chip" id="fData" value="${F.data}" aria-label="Outra data"></div>
  ${ed ? '' : `<div id="fExtras">${extrasHTML()}</div>`}
 </div>
 <button class="prim" data-act="salvar">${ed ? 'Salvar alterações' : 'Lançar'}</button>
 ${ed ? `<button class="sec-b" data-act="excluir" data-id="${F.editId}">Excluir gasto</button>` : ''}`;
}
function abrirGasto(g) {
  ED = null;
  const padrao = formas().some(f => f.id === D.config.formaPadraoId) ? D.config.formaPadraoId : (formas()[0] || {}).id;
  F = g ? { editId: g.id, valor: fmtNum(g.valor), descricao: g.descricao, nota: g.nota || '', cat: g.categoriaId, catManual: true, fp: g.formaPagamentoId, data: g.data, parcelado: false, n: 2, fixo: false }
    : { editId: null, valor: '', descricao: '', cat: null, catManual: false, fp: padrao, data: HOJE, parcelado: false, n: 2, fixo: false };
  sheet.innerHTML = sheetHTML(); abrirFolha();
  const alvo = $(g ? '#fValor' : '#fTexto'); try { alvo.focus({ preventScroll: true }); } catch (e) { /* sem foco */ }
}
function marca(sel, v) { $$(sel + ' .chip[data-v]').forEach(b => { const on = b.dataset.v === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); }
// mostra, enquanto você digita, como a frase foi entendida
function previa() {
  const t = $('#fTexto').value.trim(), ps = t ? parseFrase(t, ctx()) : [];
  $('#fManual').classList.toggle('off', !!t);
  $('#fPrev').innerHTML = ps.map(p => {
    const f = forma(p.formaPagamentoId), c = cat(p.categoriaId);
    return `<div class="pv"><b>${p.parcelas > 1 ? p.parcelas + 'x ' + fmt(Math.round(p.valor / p.parcelas)) : fmt(p.valor)}</b><span><strong>${c.emoji} ${esc(p.descricao)}</strong> · ${esc(f.nome)} · ${p.data === HOJE ? 'hoje' : dm(p.data)}</span>${otag(f.origemId)}</div>`;
  }).join('') || (t ? '<div class="pv"><span>Inclua um valor, por exemplo "45 no almoço".</span></div>' : '');
}
function treme(el) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }
function salvarGasto() {
  const txtEl = $('#fTexto'), txt = txtEl ? txtEl.value.trim() : '';
  let criados = [];
  if (!F.editId && txt) {
    const ps = parseFrase(txt, ctx()); if (!ps.length) { treme(txtEl); return; }
    criados = ps.map(criar);
  } else {
    const v = centavos($('#fValor').value); if (!v) { treme($('.valor')); $('#fValor').focus(); return; }
    const desc = $('#fDesc').value.trim(), c = F.cat || adivinharCat(desc, ctx()) || 'cat-out';
    if (F.editId) {
      const g = gasto(F.editId), antes = { ...g };
      // você corrigiu a categoria: o app aprende para as próximas vezes
      if (c !== g.categoriaId && desc) D.aprendizado[norm(semParcela(desc))] = { c, t: agora() };
      Object.assign(toca(g), { valor: v, descricao: desc || cat(c).nome, nota: $('#fNota').value.trim(), categoriaId: c, formaPagamentoId: F.fp, origemId: forma(F.fp).origemId, data: F.data });
      fecharFolha(); mudou(); render({ quiet: true });
      toast('Gasto atualizado', () => { Object.assign(g, antes); toca(g); mudou(); render({ quiet: true }); }); return;
    }
    criados = [criar({ valor: v, descricao: desc || cat(c).nome, nota: $('#fNota').value.trim(), categoriaId: c, formaPagamentoId: F.fp, data: F.data, parcelas: F.parcelado ? F.n : 1, fixo: F.fixo })];
  }
  fecharFolha(); mudou(); render({ quiet: true });
  const gs = criados.flatMap(c => c.gastos), um = criados.length === 1 ? criados[0] : null;
  let msg;
  if (um) { const g = um.gastos[0], n = um.gastos.length; msg = `Lançado: ${n > 1 ? n + 'x de ' : ''}${fmt(g.valor)} · ${cat(g.categoriaId).nome} · ${orig(g.origemId).nome}`; }
  else msg = `${criados.length} gastos lançados · ${fmt(soma(gs))}`;
  toast(msg, () => { desfazerCriados(criados); mudou(); render({ quiet: true }); });
}
function excluirGasto(id, rowEl) {
  const g = gasto(id); if (!g) return;
  fecharFolha(); toca(g).deleted = true; mudou();
  const fim = () => render({ quiet: true });
  if (rowEl && !reduce) { rowEl.style.height = rowEl.offsetHeight + 'px'; void rowEl.offsetHeight; rowEl.classList.add('gone'); setTimeout(fim, 290); } else fim();
  toast(`Excluído: ${g.descricao} · ${fmt(g.valor)}`, () => { toca(g).deleted = false; mudou(); render({ quiet: true }); });
}

/* =====================================================================
   Editor genérico (usado pelas Configurações, contas fixas, senha e exportação)
   ===================================================================== */
function campoHTML(c) {
  const id = 'ed-' + c.k, v = c.v ?? '', env = h => `<label class="campo"><span>${c.r}</span>${h}</label>`;
  switch (c.t) {
    case 'select': return env(`<select class="inp" id="${id}">${c.op.map(([val, r]) => `<option value="${esc(val)}"${String(val) === String(v) ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select>`);
    case 'cor': { const lista = CORES.includes(v) || !v ? CORES : [v, ...CORES]; return `<div class="campo"><span>${c.r}</span><input type="hidden" id="${id}" value="${esc(v)}"><div class="cores">${lista.map(x => `<button type="button" class="cor-b${x === v ? ' on' : ''}" style="--c:${x}" data-act="edcor" data-k="${c.k}" data-v="${x}" aria-label="Cor ${x}" aria-pressed="${x === v}"></button>`).join('')}</div></div>`; }
    case 'check': return `<label class="chk"><input type="checkbox" id="${id}"${v ? ' checked' : ''}>${c.r}</label>`;
    case 'dinheiro': return env(`<input class="inp" id="${id}" inputmode="decimal" autocomplete="off" placeholder="${c.ph || '0,00'}" value="${v ? fmtNum(v) : ''}">`);
    case 'numero': return env(`<input class="inp" id="${id}" type="number" inputmode="numeric" min="${c.min}" max="${c.max}" value="${v}">`);
    case 'senha': return env(`<input class="inp" id="${id}" type="password" autocomplete="${c.ac || 'new-password'}">`);
    default: return env(`<input class="inp" id="${id}" autocomplete="off" maxlength="${c.max || 60}" placeholder="${esc(c.ph || '')}" value="${esc(v)}">`);
  }
}
function editor(cfg) {
  ED = cfg; F = null;
  sheet.innerHTML = `<div class="grab"></div><div class="sh-h"><h2>${esc(cfg.titulo)}</h2><button class="ib" style="margin:0 -8px 0 0" data-act="fechar" aria-label="Fechar">${I.x}</button></div>
 <div class="ed">${cfg.texto ? `<p class="muted">${esc(cfg.texto)}</p>` : ''}${cfg.campos.map(campoHTML).join('')}<p class="erro" id="edErro" role="alert"></p></div>
 <button class="prim" data-act="edsalvar">${cfg.ok || 'Salvar'}</button>${cfg.excluir ? `<button class="sec-b" data-act="edexcluir">${cfg.rotExcluir || 'Excluir'}</button>` : ''}`;
  abrirFolha();
}
function lerCampos() {
  const o = {};
  for (const c of ED.campos) { const el = $('#ed-' + c.k); o[c.k] = c.t === 'check' ? el.checked : c.t === 'dinheiro' ? centavos(el.value) : c.t === 'numero' ? Math.round(+el.value) : c.t === 'senha' ? el.value : el.value.trim(); }
  return o;
}
const depois = () => { mudou(); render({ quiet: true }); };
const opOrigens = () => origens().map(o => [o.id, o.nome]);
const diaOk = d => d >= 1 && d <= 31;

const EDITORES = {
  origem(id) {
    const o = id ? orig(id) : { nome: '', cor: CORES[origens().length % CORES.length], orcamentoMensal: null };
    editor({
      titulo: id ? 'Editar origem' : 'Nova origem',
      campos: [{ k: 'nome', r: 'Nome', v: o.nome }, { k: 'cor', r: 'Cor', t: 'cor', v: o.cor }, { k: 'orc', r: 'Orçamento mensal (opcional)', t: 'dinheiro', v: o.orcamentoMensal, ph: 'Sem orçamento' }],
      salvar(v) {
        if (!v.nome) return 'Informe o nome.';
        const novo = { nome: v.nome, cor: v.cor, orcamentoMensal: v.orc || null };
        if (id) Object.assign(toca(o), novo); else D.origens.push(toca({ id: uid(), ...novo, deleted: false }));
        depois();
      },
      excluir: id && origens().length > 1 ? async () => {
        if (!await confirma('Excluir origem?', `As formas de pagamento e os cartões de "${o.nome}" também serão excluídos. Os gastos já lançados continuam no histórico.`, 'Excluir', true)) return false;
        toca(o).deleted = true;
        D.formasPagamento.filter(f => f.origemId === id).forEach(f => { toca(f).deleted = true; });
        D.cartoes.filter(c => c.origemId === id).forEach(c => { toca(c).deleted = true; });
        if (!formas().some(f => f.id === D.config.formaPadraoId) && formas()[0]) Object.assign(toca(D.config), { formaPadraoId: formas()[0].id });
        depois();
      } : null
    });
  },
  forma(id) {
    const f = id ? forma(id) : { nome: '', tipo: 'credito', origemId: (origens()[0] || {}).id, cartaoId: '' };
    editor({
      titulo: id ? 'Editar forma de pagamento' : 'Nova forma de pagamento',
      campos: [{ k: 'nome', r: 'Nome (é como você vai falar ou digitar)', v: f.nome }, { k: 'tipo', r: 'Tipo', t: 'select', op: TIPOS, v: f.tipo }, { k: 'origem', r: 'Origem', t: 'select', op: opOrigens(), v: f.origemId },
      { k: 'cartao', r: 'Cartão (para calcular a fatura)', t: 'select', op: [['', 'Nenhum'], ...ativos(D.cartoes).map(c => [c.id, c.nome])], v: f.cartaoId || '' },
      { k: 'padrao', r: 'Usar como padrão quando a frase não disser a forma', t: 'check', v: id && id === D.config.formaPadraoId }],
      salvar(v) {
        if (!v.nome) return 'Informe o nome.';
        const novo = { nome: v.nome, tipo: v.tipo, origemId: v.origem, cartaoId: v.cartao || null };
        let alvo = f;
        if (id) Object.assign(toca(f), novo); else { alvo = toca({ id: uid(), ...novo, deleted: false }); D.formasPagamento.push(alvo); }
        if (v.padrao) Object.assign(toca(D.config), { formaPadraoId: alvo.id });
        depois();
      },
      excluir: id && id !== D.config.formaPadraoId && formas().length > 1 ? async () => {
        if (!await confirma('Excluir forma de pagamento?', 'Os gastos já lançados com ela continuam no histórico.', 'Excluir', true)) return false;
        toca(f).deleted = true; depois();
      } : null
    });
  },
  cartao(id) {
    const c = id ? D.cartoes.find(x => x.id === id) : { nome: '', origemId: (origens()[0] || {}).id, diaFechamento: 25, diaVencimento: 5 };
    editor({
      titulo: id ? 'Editar cartão' : 'Novo cartão',
      campos: [{ k: 'nome', r: 'Nome', v: c.nome }, { k: 'origem', r: 'Origem', t: 'select', op: opOrigens(), v: c.origemId }, { k: 'fech', r: 'Dia de fechamento da fatura', t: 'numero', min: 1, max: 31, v: c.diaFechamento }, { k: 'venc', r: 'Dia de vencimento', t: 'numero', min: 1, max: 31, v: c.diaVencimento }],
      salvar(v) {
        if (!v.nome) return 'Informe o nome.';
        if (!diaOk(v.fech) || !diaOk(v.venc)) return 'Os dias devem ficar entre 1 e 31.';
        const novo = { nome: v.nome, origemId: v.origem, diaFechamento: v.fech, diaVencimento: v.venc };
        if (id) Object.assign(toca(c), novo); else D.cartoes.push(toca({ id: uid(), ...novo, deleted: false }));
        depois();
      },
      excluir: id ? async () => {
        if (!await confirma('Excluir cartão?', 'As formas de pagamento ligadas a ele ficam sem cartão.', 'Excluir', true)) return false;
        toca(c).deleted = true; D.formasPagamento.filter(f => f.cartaoId === id).forEach(f => { toca(f).cartaoId = null; }); depois();
      } : null
    });
  },
  categoria(id) {
    const c = id ? cat(id) : { nome: '', emoji: '🏷️', cor: CORES[categorias().length % CORES.length], limiteMensal: null, palavrasChave: [] };
    editor({
      titulo: id ? 'Editar categoria' : 'Nova categoria',
      campos: [{ k: 'nome', r: 'Nome', v: c.nome }, { k: 'emoji', r: 'Emoji', v: c.emoji, max: 8 }, { k: 'cor', r: 'Cor', t: 'cor', v: c.cor }, { k: 'lim', r: 'Limite mensal (opcional)', t: 'dinheiro', v: c.limiteMensal, ph: 'Sem limite' },
      { k: 'pal', r: 'Palavras-chave, separadas por vírgula', v: (c.palavrasChave || []).join(', '), max: 400, ph: 'ex.: cerveja, vinho, chopp' }],
      salvar(v) {
        if (!v.nome) return 'Informe o nome.';
        const novo = { nome: v.nome, emoji: v.emoji || '🏷️', cor: v.cor, limiteMensal: v.lim || null, palavrasChave: [...new Set(v.pal.split(',').map(norm).filter(Boolean))] };
        if (id) Object.assign(toca(c), novo); else D.categorias.push(toca({ id: uid(), ...novo, deleted: false }));
        depois();
      },
      excluir: id && id !== 'cat-out' ? async () => {
        if (!await confirma('Excluir categoria?', 'Os gastos dela passam a aparecer como "Outros".', 'Excluir', true)) return false;
        toca(c).deleted = true; D.gastos.filter(g => g.categoriaId === id).forEach(g => { toca(g).categoriaId = 'cat-out'; }); depois();
      } : null
    });
  },
  fixo(id) {
    const padrao = formas().some(x => x.id === D.config.formaPadraoId) ? D.config.formaPadraoId : (formas()[0] || {}).id;
    const f = id ? D.fixos.find(x => x.id === id) : { descricao: '', valor: 0, categoriaId: 'cat-out', formaPagamentoId: padrao, diaVencimento: 10, ativo: true };
    editor({
      titulo: id ? 'Editar conta fixa' : 'Nova conta fixa',
      campos: [{ k: 'desc', r: 'Descrição', v: f.descricao }, { k: 'valor', r: 'Valor', t: 'dinheiro', v: f.valor }, { k: 'cat', r: 'Categoria', t: 'select', op: categorias().map(c => [c.id, `${c.emoji} ${c.nome}`]), v: f.categoriaId },
      { k: 'fp', r: 'Forma de pagamento', t: 'select', op: formas().map(x => [x.id, `${x.nome} · ${orig(x.origemId).nome}`]), v: f.formaPagamentoId }, { k: 'dia', r: 'Dia do vencimento', t: 'numero', min: 1, max: 31, v: f.diaVencimento }, { k: 'ativo', r: 'Ativa (lança todo mês)', t: 'check', v: f.ativo }],
      salvar(v) {
        if (!v.desc) return 'Informe a descrição.';
        if (!v.valor) return 'Informe o valor.';
        if (!diaOk(v.dia)) return 'O dia deve ficar entre 1 e 31.';
        const novo = { descricao: v.desc, valor: v.valor, categoriaId: v.cat, formaPagamentoId: v.fp, diaVencimento: v.dia, ativo: v.ativo };
        if (id) Object.assign(toca(f), novo); else D.fixos.push(toca({ id: uid(), ...novo, createdAt: agora(), deleted: false }));
        lancarFixos(D, HOJE); depois();
      },
      excluir: id ? async () => {
        if (!await confirma('Excluir conta fixa?', 'Ela deixa de ser lançada. Os gastos já lançados continuam.', 'Excluir', true)) return false;
        toca(f).deleted = true; depois();
      } : null
    });
  }
};

function trocarSenha() {
  editor({
    titulo: 'Trocar senha mestra', ok: 'Trocar senha',
    texto: 'Todos os dados são recriptografados com a nova senha. Nos outros aparelhos, o app vai pedir a senha nova na próxima sincronização.',
    campos: [{ k: 'atual', r: 'Senha atual', t: 'senha', ac: 'current-password' }, { k: 'nova', r: 'Nova senha (mínimo 8 caracteres)', t: 'senha' }, { k: 'conf', r: 'Repita a nova senha', t: 'senha' }],
    async salvar(v) {
      if (v.nova.length < 8) return 'A nova senha precisa de pelo menos 8 caracteres.';
      if (v.nova !== v.conf) return 'As senhas novas não são iguais.';
      const btn = $('[data-act="edsalvar"]'); btn.disabled = true; btn.textContent = 'Recriptografando…';
      try {
        await gravarLocal();
        await decifrar(lerEnvelope(await banco.get('cofre')), await derivar(v.atual, salt)); // confere a senha atual
      } catch (e) { btn.disabled = false; btn.textContent = 'Trocar senha'; return 'Senha atual incorreta.'; }
      salt = novoSalt(); chave = await derivar(v.nova, salt); senhaTrocada = true;
      if (await banco.get('chave')) await banco.set('chave', { chave, salt });
      rev++; sujo = true; await gravarLocal();
      toast('Senha mestra trocada'); sincronizar();
    }
  });
}

/* =====================================================================
   Exportação
   ===================================================================== */
function entregarArquivo(nome, texto, tipo) {
  const blob = new Blob([texto], { type: tipo });
  try {
    const arq = new File([blob], nome, { type: tipo });
    if (iOS && navigator.canShare && navigator.canShare({ files: [arq] })) { navigator.share({ files: [arq] }).catch(() => { }); return; } // no iPhone: folha de compartilhamento
  } catch (e) { /* segue para o download comum */ }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function gerarCSV(origemId) {
  const linhas = [['Data', 'Descrição', 'Categoria', 'Forma de pagamento', 'Origem', 'Valor', 'Situação', 'Observação']];
  ordena(vivos().filter(g => !origemId || g.origemId === origemId)).reverse().forEach(g => linhas.push([g.data.split('-').reverse().join('/'), g.descricao, cat(g.categoriaId).nome, forma(g.formaPagamentoId).nome, orig(g.origemId).nome, (g.valor / 100).toFixed(2).replace('.', ','), g.data > HOJE ? 'Previsto' : 'Lançado', g.nota || '']));
  return '﻿' + linhas.map(l => l.map(c => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n'); // ";" e vírgula decimal: abre direto no Excel em português
}
function exportarCSV() {
  editor({
    titulo: 'Exportar CSV', ok: 'Exportar', texto: 'O arquivo sai sem criptografia. Guarde-o em local seguro.',
    campos: [{ k: 'o', r: 'Quais gastos', t: 'select', op: [['', 'Todas as origens'], ...opOrigens()], v: '' }],
    salvar(v) { entregarArquivo(`gastos-${v.o ? norm(orig(v.o).nome).replace(/\s+/g, '-') : 'tudo'}-${HOJE}.csv`, gerarCSV(v.o), 'text/csv;charset=utf-8'); }
  });
}

/* =====================================================================
   Entrada: boas-vindas, login, criar/digitar senha mestra
   ===================================================================== */
const LOGO = '<img src="icons/icon-192.png" alt="">';
function gate(estado, d = {}) {
  const g = $('#gate'); g.classList.add('on'); $('#app').hidden = true;
  const lembrar = '<label class="chk"><input type="checkbox" id="gLembrar" checked>Lembrar neste dispositivo</label>';
  if (estado === 'boasvindas') {
    g.innerHTML = `<div class="gate-box">${LOGO}<h1>Gastos</h1><p>Seus gastos, criptografados com uma senha que só você conhece e sincronizados no seu OneDrive.</p>
   ${d.aviso ? `<p class="aviso">${esc(d.aviso)}</p>` : ''}
   ${nuvem.configurado() ? '<button class="prim" id="gEntrar">Entrar com a Microsoft</button><button class="link" id="gLocal">Usar só neste aparelho</button>'
        : '<p class="aviso">A sincronização ainda não foi configurada (falta o clientId no config.js). Você pode usar o app só neste aparelho e conectar depois.</p><button class="prim" id="gLocal">Começar neste aparelho</button>'}</div>`;
    if ($('#gEntrar')) $('#gEntrar').onclick = e => { e.target.disabled = true; e.target.textContent = 'Abrindo o login…'; nuvem.entrar().catch(er => { console.warn(er); gate('boasvindas', { aviso: 'Não foi possível abrir o login. Tente de novo.' }); }); };
    $('#gLocal').onclick = () => gate('criar');
  } else if (estado === 'criar') {
    g.innerHTML = `<form class="gate-box" id="gForm">${LOGO}<h1>Crie sua senha mestra</h1><p>Ela protege todos os seus dados. Nunca é salva nem enviada.</p>
   <label class="campo"><span>Senha mestra (mínimo 8 caracteres)</span><input class="inp" id="gSenha" type="password" autocomplete="new-password" required minlength="8"></label>
   <label class="campo"><span>Repita a senha</span><input class="inp" id="gConf" type="password" autocomplete="new-password" required></label>
   <p class="aviso"><b>Atenção:</b> se você esquecer esta senha, os dados não podem ser recuperados. Não existe "esqueci minha senha".</p>
   <label class="chk"><input type="checkbox" id="gEntendi" required>Entendi e guardei a senha em local seguro</label>${lembrar}
   <p class="erro" id="gErro" role="alert"></p><button class="prim" id="gOk">Criar e começar</button></form>`;
    $('#gForm').onsubmit = async e => {
      e.preventDefault();
      const s = $('#gSenha').value;
      if (s.length < 8) { $('#gErro').textContent = 'A senha precisa de pelo menos 8 caracteres.'; return; }
      if (s !== $('#gConf').value) { $('#gErro').textContent = 'As senhas não são iguais.'; return; }
      $('#gOk').disabled = true; $('#gOk').textContent = 'Preparando…';
      const sl = novoSalt(), k = await derivar(s, sl);
      if ($('#gLembrar').checked) await banco.set('chave', { chave: k, salt: sl });
      sujo = true; sobrescrever = !!d.recomecar;
      abrir(dadosIniciais(), k, sl);
    };
    $('#gSenha').focus();
  } else if (estado === 'desbloquear') {
    g.innerHTML = `<form class="gate-box" id="gForm">${LOGO}<h1>Digite sua senha mestra</h1><p>${d.etag ? 'Encontramos seus dados no OneDrive.' : 'Seus dados estão guardados e criptografados neste aparelho.'}</p>
   <label class="campo"><span>Senha mestra</span><input class="inp" id="gSenha" type="password" autocomplete="current-password" required></label>${lembrar}
   <p class="erro" id="gErro" role="alert"></p><button class="prim" id="gOk">Abrir</button><button type="button" class="link" id="gEsqueci">Esqueci a senha</button></form>`;
    $('#gForm').onsubmit = async e => {
      e.preventDefault();
      const b = $('#gOk'); b.disabled = true; b.textContent = 'Abrindo…';
      try {
        const k = await derivar($('#gSenha').value, d.env.salt, d.env.iter), dados = await decifrar(d.env, k);
        if ($('#gLembrar').checked) await banco.set('chave', { chave: k, salt: d.env.salt }); else await banco.del('chave');
        if (d.etag) etagRemoto = d.etag;
        abrir(dados, k, d.env.salt);
      } catch (er) { b.disabled = false; b.textContent = 'Abrir'; $('#gErro').textContent = 'Senha incorreta.'; $('#gSenha').select(); }
    };
    $('#gEsqueci').onclick = async () => {
      if (!await confirma('Recomeçar do zero?', 'Sem a senha mestra não há como recuperar os dados. Recomeçar apaga os dados deste aparelho e, na próxima sincronização, substitui os do OneDrive.', 'Apagar e recomeçar', true)) return;
      await banco.limpar(); etagRemoto = null; gate('criar', { recomecar: true });
    };
    $('#gSenha').focus();
  } else {
    g.innerHTML = `<div class="gate-box">${LOGO}<h1>Não foi possível abrir</h1><p>${esc(d.msg || 'Verifique a conexão e tente de novo.')}</p><button class="prim" id="gDeNovo">Tentar de novo</button></div>`;
    $('#gDeNovo').onclick = () => location.reload();
  }
}
function abrir(dados, k, s) {
  D = normalizar(dados); chave = k; salt = s;
  S.origem = forma(D.config.formaPadraoId).origemId || 'todas';
  $('#gate').classList.remove('on'); $('#gate').innerHTML = ''; $('#app').hidden = false;
  if (lancarFixos(D, HOJE)) { rev++; sujo = true; }
  gravarLocal(); render();
  if (PENDENTE) lancarPendente(); else sincronizar();
}
/* ---------- gasto vindo da Siri pela URL (?gasto=...) ---------- */
let PENDENTE = null;
function lerPendente() {
  const u = new URL(location.href), t = (u.searchParams.get('gasto') || '').trim();
  if (!u.searchParams.has('gasto')) return;
  u.searchParams.delete('gasto');
  history.replaceState(null, '', u.pathname + u.search + u.hash); // limpa a URL para não lançar de novo ao recarregar
  if (t) PENDENTE = t;
  if (!PENDENTE) { try { PENDENTE = sessionStorage.getItem('gasto-pendente') || null; sessionStorage.removeItem('gasto-pendente'); } catch (e) { /* sem storage */ } }
}
async function lancarPendente() {
  const t = PENDENTE; PENDENTE = null;
  const ps = parseFrase(t, ctx());
  if (!ps.length) { toast(`Não entendi o valor em: "${t}"`); sincronizar(); return; }
  const criados = ps.map(criar), gs = criados.flatMap(c => c.gastos);
  rev++; sujo = true; await gravarLocal(); render({ quiet: true });
  const g = gs[0];
  toast(criados.length === 1 ? `Lançado: ${fmt(g.valor)} · ${cat(g.categoriaId).nome} · ${orig(g.origemId).nome}` : `${criados.length} gastos lançados · ${fmt(soma(gs))}`,
    () => { desfazerCriados(criados); mudou(); render({ quiet: true }); });
  sincronizar();
}
async function boot() {
  lerPendente();
  aplicaTema(); aplicaModo(); montarNavegacao();
  if (window.Chart) { Chart.defaults.font.family = getComputedStyle(document.body).fontFamily; Chart.defaults.font.size = 12; }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) navigator.serviceWorker.register('service-worker.js').catch(e => console.warn('Service worker não registrado', e));
  let conta = null;
  try { conta = await nuvem.iniciar(); } catch (e) { console.warn(e); }
  const [envTxt, meta, lemb] = await Promise.all([banco.get('cofre'), banco.get('meta'), banco.get('chave')]);
  if (meta) { etagRemoto = meta.etagRemoto || null; sujo = !!meta.sujo; senhaTrocada = !!meta.senhaTrocada; sobrescrever = !!meta.sobrescrever; }
  // 1) já existe cópia neste aparelho: abre com a chave lembrada ou pede a senha
  if (envTxt) {
    const env = lerEnvelope(envTxt);
    if (lemb && lemb.salt === env.salt) { try { return abrir(await decifrar(env, lemb.chave), lemb.chave, env.salt); } catch (e) { /* pede a senha */ } }
    return gate('desbloquear', { env });
  }
  // 2) aparelho novo com conta conectada: procura os dados no OneDrive
  if (conta) {
    try {
      const m = await nuvem.meta('dados.enc');
      if (m) return gate('desbloquear', { env: lerEnvelope(await nuvem.baixar(m)), etag: m.eTag });
      return gate('criar');
    } catch (e) {
      if (e.code === 'LOGIN') return gate('boasvindas', { aviso: 'Sua sessão expirou. Entre de novo.' });
      return gate('erro', { msg: navigator.onLine ? e.message : 'Sem conexão. Na primeira vez neste aparelho é preciso estar online para buscar seus dados.' });
    }
  }
  gate('boasvindas');
}

/* =====================================================================
   Tema, modo e eventos
   ===================================================================== */
function aplicaTema() {
  const r = document.documentElement;
  if (S.tema === 'auto') r.removeAttribute('data-theme'); else r.setAttribute('data-theme', S.tema === 'escuro' ? 'dark' : 'light');
}
function aplicaModo() { document.body.classList.toggle('desk', mqDesk.matches); }

const ACT = {
  nav(b) { S.tela = b.dataset.v; render(); },
  origem(b) { S.origem = b.dataset.v; render({ quiet: true }); },
  mes(b) { const n = addMonths(S.mes, +b.dataset.v); if (n < MIN_MES || n > maxMes()) return; S.mes = n; render({ quiet: true }); },
  novo() { abrirGasto(); },
  fechar() { fecharFolha(); },
  editar(b) { const row = b.closest('.g-row'); if (row && row.dataset.swiped) return; if (row && row.classList.contains('open') && b.classList.contains('g-in')) { row.classList.remove('open'); return; } const g = gasto(b.dataset.id); if (g) abrirGasto(g); },
  excluir(b) { excluirGasto(b.dataset.id, b.closest('.g-row')); },
  salvar() { salvarGasto(); },
  pago(b) {
    const f = D.fixos.find(x => x.id === b.dataset.id); if (!f) return;
    const g = novoGasto({ id: `fx-${f.id}-${mesDe(HOJE)}`, valor: f.valor, descricao: f.descricao, categoriaId: f.categoriaId, formaPagamentoId: f.formaPagamentoId, origemId: forma(f.formaPagamentoId).origemId, data: HOJE, fixoId: f.id });
    const velho = gasto(g.id); if (velho) Object.assign(velho, g); else D.gastos.push(g);
    depois(); toast(`Lançado: ${fmt(f.valor)} · ${f.descricao}`, () => { toca(gasto(g.id)).deleted = true; depois(); });
  },
  ed(b) { EDITORES[b.dataset.t](b.dataset.id || null); },
  async edparc(b) {
    const p = D.parcelamentos.find(x => x.id === b.dataset.id); if (!p) return;
    if (!await confirma('Excluir parcelamento?', `As parcelas futuras de "${p.descricao}" serão removidas. As que já foram lançadas continuam no histórico.`, 'Excluir', true)) return;
    toca(p).deleted = true; D.gastos.filter(g => g.parcelaDe && g.parcelaDe.id === p.id && g.data > HOJE).forEach(g => { toca(g).deleted = true; }); depois();
  },
  async edsalvar() { if (!ED) return; const e = await ED.salvar(lerCampos()); if (e) { const el = $('#edErro'); if (el) el.textContent = e; return; } fecharFolha(); },
  async edexcluir() { if (!ED || !ED.excluir) return; if (await ED.excluir() !== false) fecharFolha(); },
  edcor(b) { $('#ed-' + b.dataset.k).value = b.dataset.v; $$('.cor-b').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); }); },
  tema(b) { S.tema = b.dataset.v; localStorage.setItem('gastos-tema', S.tema); aplicaTema(); render({ quiet: true }); },
  async sync() {
    if (S.sync === 'sync') return;
    if (!nuvem.contaAtual()) { if (nuvem.configurado()) ACT.entrar(); else toast('Sincronização desativada: preencha o config.js'); return; }
    if (S.sync === 'login') { renovarLogin(true); return; }
    esqueleto(); await sincronizar(); render();
  },
  entrar() { nuvem.entrar().catch(e => { console.warn(e); toast('Não foi possível abrir o login'); }); },
  async sair() { if (await confirma('Sair da conta Microsoft?', 'Os dados continuam neste aparelho, mas param de sincronizar até você entrar de novo.', 'Sair', true)) { await gravarLocal(); nuvem.sair(); } },
  senha() { trocarSenha(); },
  async bloquear() { if (await confirma('Bloquear este aparelho?', 'O app vai pedir a senha mestra na próxima vez que abrir.', 'Bloquear')) { await gravarLocal(); await banco.del('chave'); location.reload(); } },
  csv() { exportarCSV(); },
  async backup() { if (await confirma('Gerar backup sem criptografia?', 'O arquivo JSON contém todos os seus gastos em texto legível. Guarde-o em local seguro.', 'Gerar backup')) entregarArquivo(`gastos-backup-${HOJE}.json`, JSON.stringify(D, null, 2), 'application/json'); },
  async apagar() {
    const conta = nuvem.contaAtual();
    if (!await confirma('Apagar dados deste aparelho?', conta ? 'A cópia criptografada no OneDrive não é apagada. Mudanças ainda não sincronizadas serão perdidas.' : 'Não há conta conectada: os dados serão perdidos de vez.', 'Apagar', true)) return;
    clearTimeout(tLocal); clearTimeout(tSync); D = null; await fila; await banco.limpar(); location.reload();
  },
  cfix(b) {
    const g = gasto(b.dataset.id), c = b.dataset.v; if (!g) return;
    const k = chaveDesc(g), ant = D.aprendizado[k];
    D.aprendizado[k] = { c, t: agora() };   // aprende: próximas compras com esse nome já entram nessa categoria
    const mud = vivos().filter(x => x.categoriaId === 'cat-out' && !x.revisado && chaveDesc(x) === k);
    mud.forEach(x => { toca(x).categoriaId = c; });
    mudou(); render({ quiet: true });
    toast(`${mud.length > 1 ? mud.length + ' gastos' : esc(g.descricao)} → ${cat(c).emoji} ${cat(c).nome}. Próximas vezes entra sozinho.`, () => {
      mud.forEach(x => { toca(x).categoriaId = 'cat-out'; }); if (ant) D.aprendizado[k] = ant; else delete D.aprendizado[k]; mudou(); render({ quiet: true });
    });
  },
  cmanter(b) {
    const g = gasto(b.dataset.id); if (!g) return;
    const k = chaveDesc(g), ant = D.aprendizado[k];
    D.aprendizado[k] = { c: 'cat-out', t: agora() };   // não pergunta de novo para esse nome
    toca(g).revisado = true; mudou(); render({ quiet: true });
    toast(`${esc(g.descricao)} fica em Outros`, () => { toca(g).revisado = false; if (ant) D.aprendizado[k] = ant; else delete D.aprendizado[k]; mudou(); render({ quiet: true }); });
  },
  fcat(b) { F.cat = b.dataset.v; F.catManual = true; marca('#fCats', F.cat); },
  ffp(b) { F.fp = b.dataset.v; marca('#fFps', F.fp); },
  fdata(b) { F.data = addDays(HOJE, +b.dataset.v); $('#fData').value = F.data; marca('#fDatas', b.dataset.v); },
  fn(b) { F.n = Math.max(2, Math.min(48, F.n + (+b.dataset.v))); $('#fExtras').innerHTML = extrasHTML(); },
  ftog(b) { F[b.dataset.v] = !F[b.dataset.v]; if (b.dataset.v === 'parcelado' && F.parcelado) F.fixo = false; if (b.dataset.v === 'fixo' && F.fixo) F.parcelado = false; $('#fExtras').innerHTML = extrasHTML(); },
  mic(b) {
    const R = window.SpeechRecognition || window.webkitSpeechRecognition;
    try {
      const r = new R(); r.lang = 'pt-BR'; r.interimResults = false; b.classList.add('rec'); toast('Fale: valor · o quê · como pagou · data · observação');
      r.onresult = e => { $('#fTexto').value = e.results[0][0].transcript; previa(); };
      r.onerror = () => toast('Não foi possível usar o microfone');
      r.onend = () => b.classList.remove('rec'); r.start();
    } catch (e) { b.classList.remove('rec'); toast('Não foi possível usar o microfone'); }
  }
};
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (!b || b.disabled || !D) return; const f = ACT[b.dataset.act]; if (f) f(b, e); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && sheet.classList.contains('on') && !$('#dlg').classList.contains('on')) fecharFolha();
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"]')) { e.preventDefault(); e.target.click(); }
  if (e.key === 'Enter' && !e.shiftKey && sheet.classList.contains('on')) {
    if (e.target.matches('#fTexto,#fValor,#fDesc')) { e.preventDefault(); salvarGasto(); }
    else if (ED && e.target.matches('.ed input')) { e.preventDefault(); ACT.edsalvar(); }
  }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'busca') { S.busca = t.value; $('#listaCorpo').innerHTML = listaCorpo(); }
  else if (t.id === 'fTexto') previa();
  else if (t.id === 'fDesc' && F && !F.catManual) { F.cat = adivinharCat(t.value, ctx()); marca('#fCats', F.cat || ''); }
  else if (t.id === 'fValor' && $('#fExtras') && F.parcelado) $('#fExtras').innerHTML = extrasHTML();
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'fCat') { S.cat = t.value; $('#listaCorpo').innerHTML = listaCorpo(); }
  else if (t.id === 'fData' && t.value && F) { F.data = t.value; marca('#fDatas', t.value === HOJE ? '0' : t.value === addDays(HOJE, -1) ? '-1' : 'x'); }
});
/* deslizar a linha para editar/excluir (toque) */
let sw = null; const scr = $('#screen');
scr.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' || isDesk()) return; const inner = e.target.closest('.g-in'); if (!inner) return; const r = inner.parentElement; $$('.g-row.open', scr).forEach(x => x !== r && x.classList.remove('open')); sw = { r, inner, x: e.clientX, y: e.clientY, dx: 0, drag: false, base: r.classList.contains('open') ? -128 : 0 }; });
scr.addEventListener('pointermove', e => { if (!sw) return; const dx = e.clientX - sw.x; if (!sw.drag) { if (Math.abs(dx) < 8) return; if (Math.abs(e.clientY - sw.y) > Math.abs(dx)) { sw = null; return; } sw.drag = true; sw.inner.style.transition = 'none'; } sw.dx = dx; sw.inner.style.transform = `translateX(${Math.max(-128, Math.min(0, sw.base + dx))}px)`; });
const fimSw = () => { if (!sw) return; const s = sw; sw = null; if (!s.drag) return; s.inner.style.transition = ''; s.inner.style.transform = ''; s.r.classList.toggle('open', s.base + s.dx < -56); s.r.dataset.swiped = '1'; setTimeout(() => delete s.r.dataset.swiped, 80); };
scr.addEventListener('pointerup', fimSw); scr.addEventListener('pointercancel', fimSw);

mqDesk.addEventListener('change', () => { aplicaModo(); render({ quiet: true }); });
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', () => render({ quiet: true }));
addEventListener('online', () => sincronizar());
addEventListener('offline', () => { if (D) setSync(nuvem.contaAtual() ? 'off' : S.sync); });
// ao voltar para o app: atualiza "hoje", lança contas fixas do dia e sincroniza (é quando a Siri costuma ter deixado algo)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { if (D) { clearTimeout(tLocal); gravarLocal(); } return; }
  if (!D) return;
  const antes = HOJE; HOJE = hojeISO();
  if (lancarFixos(D, HOJE)) mudou();
  if (antes !== HOJE && !sheet.classList.contains('on')) { if (S.mes === mesDe(antes)) S.mes = mesDe(HOJE); render({ quiet: true }); }
  sincronizar();
});

boot().catch(e => { console.error(e); gate('erro', { msg: 'Erro inesperado ao abrir o app: ' + e.message }); });
