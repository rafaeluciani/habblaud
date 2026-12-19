// mensageiro/lib.mjs
// Peças puras do Mensageiro (sem rede e sem disco): fáceis de testar. O programa em si está em index.mjs.
import { relative, sep } from 'node:path';

/** Tamanho máximo de cada pedaço enviado (o servidor aceita até 4 MiB; ficamos na metade). */
export const CHUNK = 2 * 1024 * 1024;
/** Na primeira varredura, só sobem arquivos mexidos nos últimos 7 dias (o resto é histórico que ninguém vai ver no painel). */
export const INITIAL_WINDOW_MS = 7 * 24 * 60 * 60_000;
export const BACKOFF_MIN_MS = 1000;
export const BACKOFF_MAX_MS = 60_000;

const MACHINE_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

function toPosix(p) {
  return sep === '\\' ? p.split('\\').join('/') : p;
}

/**
 * Caminho relativo que o servidor aceita (ver server/mirror/store.ts → target), ou undefined se o arquivo não interessa.
 * roots = { claude: '~/.claude', usage: '~/.habblaud/usage' } já resolvidos.
 */
export function relPathOf(file, roots) {
  const inClaude = toPosix(relative(roots.claude, file));
  if (inClaude && !inClaude.startsWith('..') && !inClaude.startsWith('/')) {
    if (/^projects\/[^/]+\/.+\.jsonl$/.test(inClaude)) return `.claude/${inClaude}`;
    if (/^sessions\/[^/]+\.json$/.test(inClaude)) return `.claude/${inClaude}`;
    return undefined;
  }
  const inUsage = toPosix(relative(roots.usage, file));
  if (inUsage && !inUsage.startsWith('..') && !inUsage.startsWith('/')) {
    if (/^[^/]+\.json$/.test(inUsage)) return `usage/${inUsage}`;
    if (/^context\/[^/]+\.json$/.test(inUsage)) return `usage/${inUsage}`;
  }
  return undefined;
}

/** Arquivos pequenos e reescritos inteiros (registro de sessão, uso): sempre vão do zero. Transcripts só crescem: vão por acréscimo. */
export function wholeFile(rel) {
  return rel.startsWith('usage/') || rel.startsWith('.claude/sessions/');
}

/** De que byte mandar, dado o tamanho local e o que o servidor já tem (undefined = nunca viu). undefined = nada a fazer. */
export function planUpload(rel, localSize, remoteSize) {
  if (localSize === 0) return undefined;
  if (remoteSize === localSize) return undefined;
  if (wholeFile(rel)) return { from: 0 };
  if (remoteSize === undefined || remoteSize > localSize) return { from: 0 };
  return { from: remoteSize };
}

export function chunks(from, total, size = CHUNK) {
  const out = [];
  for (let offset = from; offset < total; offset += size) out.push({ offset, length: Math.min(size, total - offset) });
  return out;
}

export function nextBackoff(current) {
  if (!current) return BACKOFF_MIN_MS;
  return Math.min(BACKOFF_MAX_MS, current * 2);
}

export function wantedInitially(mtimeMs, now, knownByServer) {
  return knownByServer || now - mtimeMs <= INITIAL_WINDOW_MS;
}

export function appendBody(rel, offset, bytes) {
  return JSON.stringify({ path: rel, offset, bytes: Buffer.from(bytes).toString('base64') });
}

/** Lê e confere ~/.habblaud/mensageiro.json. Devolve { config } ou { errors: [...] }. */
export function validateConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { errors: ['arquivo precisa ser um objeto JSON'] };
  const errors = [];
  const servidor = typeof raw.servidor === 'string' ? raw.servidor.trim().replace(/\/+$/, '') : '';
  if (!/^https:\/\/[^\s/]+/.test(servidor) && !/^http:\/\/127\.0\.0\.1(:\d+)?$/.test(servidor)) {
    errors.push('servidor precisa começar com https:// (ou http://127.0.0.1 em testes)');
  }
  const maquina = typeof raw.maquina === 'string' ? raw.maquina.trim() : '';
  if (!MACHINE_RE.test(maquina)) errors.push('maquina: só letras minúsculas, números e hífen (até 32)');
  const token = typeof raw.token === 'string' ? raw.token : '';
  if (!token) errors.push('token: obrigatório');
  const proxy = raw.proxy === undefined ? true : raw.proxy;
  if (typeof proxy !== 'boolean') errors.push('proxy: true ou false');
  const porta = raw.porta === undefined ? 4747 : raw.porta;
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) errors.push('porta: número entre 1 e 65535');
  if (errors.length) return { errors };
  return { config: { servidor, maquina, token, proxy, porta } };
}
