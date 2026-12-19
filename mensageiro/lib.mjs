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
  let pastas;
  if (raw.pastas !== undefined) {
    if (!Array.isArray(raw.pastas) || !raw.pastas.length || raw.pastas.some((x) => typeof x !== 'string' || !x.trim())) {
      errors.push('pastas: lista de nomes de pasta, ex.: ["ecom-bodysculpt"] (ou tire a linha para mandar todas)');
    } else {
      pastas = raw.pastas.map((x) => x.trim().replace(/\/+$/, ''));
      for (const x of pastas) {
        if (x.includes('/') && !x.startsWith('/') && !x.startsWith('~/')) errors.push(`pastas: "${x}" precisa ser só o nome da pasta ou o caminho completo (/Users/... ou ~/...)`);
      }
    }
  }
  const recados = raw.recados === undefined ? true : raw.recados;
  if (typeof recados !== 'boolean') errors.push('recados: true ou false');
  const aprovacoes = raw.aprovacoes === undefined ? true : raw.aprovacoes;
  if (typeof aprovacoes !== 'boolean') errors.push('aprovacoes: true ou false');
  if (errors.length) return { errors };
  return { config: { servidor, maquina, token, proxy, porta, recados, aprovacoes, ...(pastas ? { pastas } : {}) } };
}

/**
 * A pasta de trabalho (cwd) de uma conversa está na lista `pastas`? Item com caminho (/... ou ~/...) vale para a pasta
 * e tudo dentro dela; item só com nome vale para qualquer pasta com esse nome no caminho (ex.: "ecom-bodysculpt" pega
 * /Users/g/ecom-bodysculpt e /Users/g/ecom-bodysculpt/loja). Sem lista = tudo passa.
 */
export function pastaPermitida(cwd, pastas, home) {
  if (!pastas) return true;
  if (typeof cwd !== 'string' || !cwd) return false;
  const limpo = cwd.replace(/\/+$/, '');
  const partes = limpo.split('/');
  for (const item of pastas) {
    if (item.startsWith('/') || item.startsWith('~/')) {
      const abs = item.startsWith('~/') ? `${home.replace(/\/+$/, '')}/${item.slice(2)}` : item;
      if (limpo === abs || limpo.startsWith(`${abs}/`)) return true;
    } else if (partes.includes(item)) return true;
  }
  return false;
}

/** Acha o primeiro "cwd" num pedaço de transcript (.jsonl) ou registro de sessão. undefined = ainda não tem. */
export function cwdDoTexto(texto) {
  const m = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(texto);
  if (!m) return undefined;
  try {
    return JSON.parse(`"${m[1]}"`);
  } catch {
    return undefined;
  }
}
