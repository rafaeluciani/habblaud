// server/mirror/tokens.ts
// Tokens de máquina: HABBLAUD_MIRROR_TOKENS="maquina:scrypt:...,maquina2:scrypt:..."
// e cabeçalho "Authorization: Bearer maquina:segredo".
import { createHash } from 'node:crypto';
import { DEFAULT_LOG_N, parsePasswordHash, verifyPassword, type PasswordHash } from '../remote/password';

export const MACHINE_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const BEARER_RE = /^Bearer\s+([a-z0-9-]{1,32}):(.+)$/i;
const CACHE_MAX = 64;

export interface MirrorTokens {
  machines: Map<string, PasswordHash>;
  invalid: string[];
}

/** Separa "nome:hash,nome:hash". O nome vai até o PRIMEIRO ":" (o hash também tem ":"). */
export function parseMirrorTokens(raw: string | undefined): MirrorTokens {
  const machines = new Map<string, PasswordHash>();
  const invalid: string[] = [];
  const seen = new Set<string>(); // nome repetido é ambíguo: recusa a repetição mesmo se a 1ª era inválida
  for (const part of (raw ?? '').split(',')) {
    const entry = part.trim();
    if (!entry) continue;
    const i = entry.indexOf(':');
    const name = i < 0 ? entry : entry.slice(0, i).trim();
    const hash = i < 0 ? undefined : parsePasswordHash(entry.slice(i + 1).trim());
    const duplicate = seen.has(name);
    seen.add(name);
    if (!MACHINE_RE.test(name) || !hash || duplicate) {
      invalid.push(name);
      continue;
    }
    machines.set(name, hash);
  }
  return { machines, invalid };
}

export function parseBearer(header: string | undefined): { machine: string; secret: string } | undefined {
  if (!header) return undefined;
  const m = BEARER_RE.exec(header.trim());
  if (!m) return undefined;
  const machine = m[1];
  if (!MACHINE_RE.test(machine)) return undefined;
  return { machine, secret: m[2] };
}

type Verify = (password: string, stored: PasswordHash) => Promise<boolean>;

/** Identifica a máquina de um cabeçalho Authorization. scrypt é lento de propósito, por isso o cache. */
export class MachineAuth {
  private readonly cache = new Map<string, string>();
  /**
   * Hash fictício, com o mesmo custo dos tokens de verdade, para o nome desconhecido: ele também passa pelo scrypt
   * (como o login do painel), então o tempo da resposta não revela quais nomes de máquina existem.
   */
  private readonly dummy: PasswordHash;

  constructor(
    private readonly machines: ReadonlyMap<string, PasswordHash>,
    private readonly verify: Verify = verifyPassword,
  ) {
    const cost = machines.values().next().value ?? { logN: DEFAULT_LOG_N, r: 8, p: 1 };
    this.dummy = { logN: cost.logN, r: cost.r, p: cost.p, salt: Buffer.alloc(16, 1), hash: Buffer.alloc(32, 2) };
  }

  get names(): string[] {
    return [...this.machines.keys()];
  }

  async identify(header: string | undefined): Promise<string | undefined> {
    const parsed = parseBearer(header);
    if (!parsed) return undefined;
    const stored = this.machines.get(parsed.machine);
    if (!stored) {
      await this.verify(parsed.secret, this.dummy);
      return undefined;
    }
    const key = createHash('sha256').update(`${parsed.machine}\0${parsed.secret}`).digest('base64url');
    const hit = this.cache.get(key);
    if (hit) return hit;
    const ok = await this.verify(parsed.secret, stored);
    if (!ok) return undefined;
    if (this.cache.size >= CACHE_MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, parsed.machine);
    return parsed.machine;
  }
}
