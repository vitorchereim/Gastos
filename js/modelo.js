// Modelo de dados: valores padrão, mesclagem entre aparelhos e lançamento automático das contas fixas.
// Todo registro tem id, updatedAt e deleted. Excluir é marcar deleted: true, para a exclusão também sincronizar.
import { agora, uid, mesDe, addMonths, diaNoMes } from './util.js';

const T0 = '2000-01-01T00:00:00.000Z'; // data dos padrões: qualquer edição feita por você é mais recente e vence
export const VERSAO = 1;
export const CORES = ['#2F6BEB', '#D9468F', '#12B5A0', '#f47230', '#008a17', '#6a4ce2', '#f2a600', '#ec4647', '#1aa3c4', '#b06ad8', '#5f6b76', '#c77b30'];
export const TIPOS = [['pix', 'Pix'], ['debito', 'Débito'], ['credito', 'Crédito'], ['dinheiro', 'Dinheiro'], ['outro', 'Outro']];

const reg = o => ({ ...o, updatedAt: T0, deleted: false });
const categoria = (id, nome, emoji, cor, palavrasChave) => reg({ id: 'cat-' + id, nome, emoji, cor, limiteMensal: null, palavrasChave });

export function dadosIniciais() {
  return {
    versao: VERSAO,
    config: { moeda: 'BRL', formaPadraoId: 'f-pix', updatedAt: T0 },
    origens: [
      reg({ id: 'o-pai', nome: 'Pai', cor: '#2F6BEB', orcamentoMensal: null }),
      reg({ id: 'o-mae', nome: 'Mãe', cor: '#D9468F', orcamentoMensal: null }),
      reg({ id: 'o-minha', nome: 'Minha conta', cor: '#12B5A0', orcamentoMensal: null })
    ],
    formasPagamento: [
      reg({ id: 'f-pai', nome: 'Cartão do pai', tipo: 'credito', origemId: 'o-pai', cartaoId: 'c-pai' }),
      reg({ id: 'f-mae', nome: 'Cartão da mãe', tipo: 'credito', origemId: 'o-mae', cartaoId: 'c-mae' }),
      reg({ id: 'f-pix', nome: 'Pix', tipo: 'pix', origemId: 'o-minha', cartaoId: null }),
      reg({ id: 'f-deb', nome: 'Débito', tipo: 'debito', origemId: 'o-minha', cartaoId: null }),
      reg({ id: 'f-cre', nome: 'Crédito', tipo: 'credito', origemId: 'o-minha', cartaoId: 'c-meu' }),
      reg({ id: 'f-din', nome: 'Dinheiro', tipo: 'dinheiro', origemId: 'o-minha', cartaoId: null })
    ],
    // Dias de fechamento e vencimento são só um ponto de partida: ajuste em Configurações > Cartões.
    cartoes: [
      reg({ id: 'c-pai', nome: 'Cartão do pai', origemId: 'o-pai', diaFechamento: 25, diaVencimento: 5 }),
      reg({ id: 'c-mae', nome: 'Cartão da mãe', origemId: 'o-mae', diaFechamento: 25, diaVencimento: 5 }),
      reg({ id: 'c-meu', nome: 'Meu crédito', origemId: 'o-minha', diaFechamento: 25, diaVencimento: 5 })
    ],
    categorias: [
      categoria('ali', 'Alimentação', '🍽️', '#f47230', ['almoco', 'jantar', 'janta', 'lanche', 'ifood', 'padaria', 'restaurante', 'cafe', 'pizza', 'hamburguer']),
      categoria('mer', 'Mercado', '🛒', '#008a17', ['mercado', 'supermercado', 'feira', 'hortifruti', 'atacadao']),
      categoria('tra', 'Transporte', '🚗', '#257de0', ['uber', '99', 'gasolina', 'combustivel', 'onibus', 'metro', 'estacionamento', 'pedagio', 'taxi']),
      categoria('mor', 'Moradia', '🏠', '#6a4ce2', ['aluguel', 'condominio', 'luz', 'agua', 'internet', 'gas']),
      categoria('laz', 'Lazer', '🎬', '#ee7fac', ['cinema', 'show', 'bar', 'festa', 'balada']),
      categoria('com', 'Compras', '🛍️', '#f2a600', ['roupa', 'roupas', 'tenis', 'sapato', 'shopping', 'amazon']),
      categoria('sau', 'Saúde', '💊', '#00b894', ['farmacia', 'remedio', 'medico', 'consulta', 'academia', 'dentista']),
      categoria('edu', 'Educação', '📚', '#ec4647', ['curso', 'livro', 'faculdade', 'mensalidade', 'apostila']),
      categoria('ass', 'Assinaturas', '📺', '#7b8794', ['netflix', 'spotify', 'assinatura', 'icloud', 'prime', 'celular']),
      categoria('nam', 'Namorada', '💕', '#e24d8b', ['namorada', 'namoro', 'flores', 'encontro']),
      categoria('des', 'Comidas desnecessárias', '🍩', '#c77b30', ['doce', 'doces', 'chocolate', 'sorvete', 'salgadinho', 'besteira', 'acai', 'refrigerante', 'bala']),
      categoria('bel', 'Beleza', '💇', '#b06ad8', ['barbeiro', 'barbearia', 'cabelo', 'corte', 'perfume', 'salao', 'manicure']),
      categoria('alc', 'Álcool', '🍺', '#d99a00', ['cerveja', 'chopp', 'vinho', 'bebida', 'drink', 'whisky', 'vodka', 'gin']),
      categoria('jog', 'Jogos', '🎮', '#5b6ee1', ['jogo', 'jogos', 'steam', 'playstation', 'xbox', 'psn', 'nintendo']),
      categoria('via', 'Viagens', '✈️', '#1aa3c4', ['viagem', 'passagem', 'hotel', 'airbnb', 'hospedagem', 'mala']),
      categoria('ele', 'Eletrônicos', '🔌', '#5f6b76', ['fone', 'carregador', 'notebook', 'mouse', 'teclado', 'monitor', 'cabo']),
      categoria('out', 'Outros', '📦', '#a3a8ad', [])
    ],
    gastos: [], fixos: [], parcelamentos: [],
    aprendizado: {},   // descrição normalizada -> { c: categoriaId, t: data da correção }
    importadas: []     // identificadores das linhas da Siri já importadas
  };
}

const LISTAS = ['origens', 'formasPagamento', 'cartoes', 'categorias', 'gastos', 'fixos', 'parcelamentos'];

// Garante que todos os campos existem (dados antigos ou incompletos).
export function normalizar(d) {
  const base = dadosIniciais();
  d = d && typeof d === 'object' ? d : {};
  for (const k of LISTAS) if (!Array.isArray(d[k])) d[k] = k === 'gastos' || k === 'fixos' || k === 'parcelamentos' ? [] : base[k];
  d.config = { ...base.config, ...(d.config || {}) };
  d.aprendizado = d.aprendizado || {};
  d.importadas = Array.isArray(d.importadas) ? d.importadas : [];
  d.versao = VERSAO;
  return d;
}

// Mescla por id: para cada registro, vence o que tem updatedAt mais recente (em empate, fica o local).
function mesclaLista(a, b) {
  const m = new Map(a.map(x => [x.id, x]));
  for (const y of b) { const x = m.get(y.id); if (!x || (y.updatedAt || '') > (x.updatedAt || '')) m.set(y.id, y); }
  return [...m.values()];
}
export function mesclar(local, remoto) {
  const a = normalizar(local), b = normalizar(remoto), r = { versao: VERSAO };
  for (const k of LISTAS) r[k] = mesclaLista(a[k], b[k]);
  r.config = (b.config.updatedAt || '') > (a.config.updatedAt || '') ? b.config : a.config;
  r.aprendizado = { ...a.aprendizado };
  for (const [k, v] of Object.entries(b.aprendizado)) if (!r.aprendizado[k] || (v.t || '') > (r.aprendizado[k].t || '')) r.aprendizado[k] = v;
  r.importadas = [...new Set([...a.importadas, ...b.importadas])].slice(-1000);
  return r;
}

export function novoGasto(p) {
  const t = agora();
  return { valor: 0, descricao: '', categoriaId: 'cat-out', formaPagamentoId: '', origemId: '', data: '', parcelaDe: null, fixoId: null, createdAt: t, updatedAt: t, deleted: false, ...p, id: p.id || uid() };
}

// Lança as contas fixas cujo dia já chegou (mês atual e até 2 meses atrás, caso o app tenha ficado fechado).
// O id do gasto é fixo por conta e mês: dois aparelhos lançando ao mesmo tempo não geram duplicata,
// e um lançamento excluído por você não é recriado.
export function lancarFixos(D, hoje) {
  let n = 0;
  const atual = mesDe(hoje);
  for (const f of D.fixos) {
    if (f.deleted || !f.ativo) continue;
    const inicio = mesDe((f.createdAt || hoje).slice(0, 10));
    const forma = D.formasPagamento.find(x => x.id === f.formaPagamentoId);
    for (let k = addMonths(atual, -2); k <= atual; k = addMonths(k, 1)) {
      if (k < inicio) continue;
      const data = diaNoMes(k, f.diaVencimento);
      if (data > hoje) continue;
      const id = `fx-${f.id}-${k}`;
      if (D.gastos.some(g => g.id === id || (g.fixoId === f.id && mesDe(g.data) === k))) continue;
      D.gastos.push(novoGasto({ id, valor: f.valor, descricao: f.descricao, categoriaId: f.categoriaId, formaPagamentoId: f.formaPagamentoId, origemId: forma ? forma.origemId : '', data, fixoId: f.id }));
      n++;
    }
  }
  return n;
}
