// Funções utilitárias: DOM, datas (sempre no fuso local, formato AAAA-MM-DD), dinheiro e texto.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export const pad = n => String(n).padStart(2, '0');
export const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const dISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hojeISO = () => dISO(new Date());
export const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return dISO(d); };
export const addMonths = (key, n) => {
  let [y, m] = key.split('-').map(Number); m += n;
  while (m < 1) { m += 12; y--; }
  while (m > 12) { m -= 12; y++; }
  return `${y}-${pad(m)}`;
};
export const mesDe = s => s.slice(0, 7);
export const diasNoMes = key => { const [y, m] = key.split('-').map(Number); return new Date(y, m, 0).getDate(); };
// Dia dentro do mês, limitado ao último dia (ex.: dia 31 em fevereiro vira 28/29).
export const diaNoMes = (key, dia) => `${key}-${pad(Math.max(1, Math.min(dia, diasNoMes(key))))}`;

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const MESC = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const nomeMes = key => { const [y, m] = key.split('-').map(Number); const n = MESES[m - 1]; return n[0].toUpperCase() + n.slice(1) + ' de ' + y; };
export const mesCurto = key => MESC[+key.slice(5) - 1];
export const dm = s => `${s.slice(8)}/${s.slice(5, 7)}`;

// Dinheiro: os valores são guardados em centavos (inteiros).
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const fmt = c => brl.format(c / 100);
export const fmtNum = c => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Converte texto digitado ("45", "45,9", "1.234,56", "45.90") em centavos.
export const centavos = v => {
  const m = String(v ?? '').replace(/[^\d.,]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = parseFloat(m);
  return isFinite(n) ? Math.round(n * 100) : 0;
};
export const soma = a => a.reduce((s, g) => s + (g.valor || 0), 0);

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Minúsculas e sem acentos, para comparar textos.
export const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
export const agora = () => new Date().toISOString();
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
