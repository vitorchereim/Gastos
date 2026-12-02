// Nuvem: login com conta Microsoft pessoal (MSAL.js, fluxo SPA com PKCE) e arquivos na pasta do app no OneDrive (Microsoft Graph).
import { CONFIG } from '../config.js';

const ESCOPOS = ['Files.ReadWrite.AppFolder', 'offline_access'];
const RAIZ = 'https://graph.microsoft.com/v1.0/me/drive/special/approot';
let pca = null, conta = null;

const erro = (code, msg) => { const e = new Error(msg || code); e.code = code; return e; };

// O app só tenta sincronizar se o clientId foi preenchido no config.js.
export const configurado = () => !!window.msal && !!CONFIG.clientId && !/COLE_AQUI/.test(CONFIG.clientId);
export const contaAtual = () => conta;

// Deve ser chamado uma vez ao abrir: conclui o login quando a página volta do redirecionamento da Microsoft.
export async function iniciar() {
  if (!configurado()) return null;
  pca = new msal.PublicClientApplication({
    auth: { clientId: CONFIG.clientId, authority: 'https://login.microsoftonline.com/consumers', redirectUri: CONFIG.redirectUri, navigateToLoginRequestUrl: false },
    cache: { cacheLocation: 'localStorage', storeAuthStateInCookie: false }
  });
  let r = null;
  try { r = await pca.handleRedirectPromise(); } catch (e) { console.warn('Falha ao concluir o login', e); }
  conta = (r && r.account) || pca.getActiveAccount() || pca.getAllAccounts()[0] || null;
  if (conta) pca.setActiveAccount(conta);
  return conta;
}

// Redirecionamento (e não pop-up) porque é o que funciona no app instalado no iPhone.
export function entrar() {
  if (!pca) throw erro('CONFIG', 'Preencha o clientId no config.js');
  return pca.loginRedirect({ scopes: ESCOPOS, prompt: 'select_account' });
}
// Renova o login quando a sessão expira (apps de página única têm sessão de ~24 h na Microsoft).
// 1) tenta em silêncio com a sessão da Microsoft no navegador; 2) se não der, redireciona sem pedir para escolher a conta.
export async function renovar(interativo) {
  if (!pca || !conta) throw erro('LOGIN');
  try {
    const r = await pca.ssoSilent({ scopes: ESCOPOS, loginHint: conta.username });
    if (r && r.account) { conta = r.account; pca.setActiveAccount(conta); }
    return true;
  } catch (e) { /* segue para o redirecionamento */ }
  if (!interativo) return false;
  await pca.acquireTokenRedirect({ scopes: ESCOPOS, account: conta, loginHint: conta.username });
  return false;
}
export function sair() {
  const c = conta; conta = null;
  return pca.logoutRedirect({ account: c, postLogoutRedirectUri: CONFIG.redirectUri });
}

// Token de acesso renovado em silêncio. Se a Microsoft exigir novo login, lança erro com code = 'LOGIN'.
async function token() {
  if (!pca || !conta) throw erro('LOGIN');
  try {
    return (await pca.acquireTokenSilent({ scopes: ESCOPOS, account: conta })).accessToken;
  } catch (e) {
    const txt = `${e.errorCode || ''} ${e.message || ''}`;
    if (e instanceof msal.InteractionRequiredAuthError || /interaction_required|login_required|consent_required|invalid_grant|no_tokens_found|token_refresh_required/.test(txt)) throw erro('LOGIN');
    throw e;
  }
}
async function graph(url, opt = {}) {
  const t = await token();
  return fetch(url, { ...opt, headers: { Authorization: 'Bearer ' + t, ...(opt.headers || {}) } });
}
async function falha(r) {
  let d = ''; try { d = (await r.json()).error.message; } catch (e) { /* sem corpo */ }
  return erro('HTTP', `OneDrive respondeu ${r.status}${d ? ': ' + d : ''}`);
}

// Metadados de um arquivo da pasta do app (null se não existir).
// Usa a listagem da pasta em vez de pedir o arquivo direto: assim um arquivo que ainda não existe
// (como o entrada.txt antes da primeira frase da Siri) não gera erro 404 no console.
export async function meta(nome) {
  const r = await graph(`${RAIZ}/children?$select=name,eTag,size&$top=200`);
  if (!r.ok) throw await falha(r);
  const item = ((await r.json()).value || []).find(x => x.name === nome);
  return item ? { nome, eTag: item.eTag, size: item.size } : null;
}

// Baixa o conteúdo: pede o link de download já autenticado e busca por ele
// (sem cabeçalho Authorization, como a Microsoft recomenda para apps no navegador).
export async function baixar(m) {
  const r = await graph(`${RAIZ}:/${encodeURIComponent(m.nome)}`);
  if (!r.ok) throw await falha(r);
  const url = (await r.json())['@microsoft.graph.downloadUrl'];
  const d = await fetch(url);
  if (!d.ok) throw await falha(d);
  return d.text();
}

// Envia o conteúdo. Com eTag, só grava se o arquivo não mudou desde a leitura; senão lança code = 'CONFLITO'.
export async function enviar(nome, corpo, eTag) {
  const h = { 'Content-Type': 'text/plain' };
  if (eTag) h['If-Match'] = eTag;
  const r = await graph(`${RAIZ}:/${encodeURIComponent(nome)}:/content`, { method: 'PUT', headers: h, body: corpo });
  if (r.status === 412 || r.status === 409) throw erro('CONFLITO');
  if (!r.ok) throw await falha(r);
  return { eTag: (await r.json()).eTag };
}
