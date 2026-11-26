// Criptografia de ponta a ponta com a Web Crypto API.
// Chave AES-GCM 256 derivada da senha mestra com PBKDF2 (SHA-256, 310.000 iterações).
// O arquivo cifrado é um JSON cujo cabeçalho traz salt e IV; a senha nunca é salva nem enviada.
const enc = new TextEncoder(), dec = new TextDecoder();
export const ITER = 310000;

const b64 = buf => {
  const b = new Uint8Array(buf); let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
};
const ub64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export const novoSalt = () => b64(crypto.getRandomValues(new Uint8Array(16)));

// Deriva a chave. Ela é "não exportável": pode ser guardada no IndexedDB, mas nunca lida como bytes.
export async function derivar(senha, salt, iter = ITER) {
  const material = await crypto.subtle.importKey('raw', enc.encode(senha), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: ub64(salt), iterations: iter },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

// Cifra um objeto e devolve o texto do arquivo (cabeçalho + dados). IV novo a cada gravação.
export async function cifrar(obj, chave, salt) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, enc.encode(JSON.stringify(obj)));
  return JSON.stringify({ formato: 'gastos-enc', v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, cifra: 'AES-256-GCM', salt, iv: b64(iv), dados: b64(ct) });
}

export function lerEnvelope(txt) {
  const e = JSON.parse(txt);
  if (e.formato !== 'gastos-enc' || !e.salt || !e.iv || !e.dados) throw new Error('Arquivo de dados em formato desconhecido');
  return e;
}

// Decifra; se a chave não servir (senha errada ou arquivo alterado), lança erro com code = 'SENHA'.
export async function decifrar(env, chave) {
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub64(env.iv) }, chave, ub64(env.dados));
    return JSON.parse(dec.decode(pt));
  } catch (e) {
    const er = new Error('Senha incorreta ou arquivo corrompido'); er.code = 'SENHA'; throw er;
  }
}

// Identificador curto de uma linha da caixa de entrada da Siri (para não importar duas vezes).
export async function hashLinha(s) {
  return b64(await crypto.subtle.digest('SHA-256', enc.encode(s))).slice(0, 16);
}
