// server/mirror/store.ts
// Onde os arquivos espelhados dos Macs ficam no servidor:
//   <root>/<máquina>/.claude/projects/**/*.jsonl   (conversas)
//   <root>/<máquina>/.claude/sessions/*.json       (registro de sessões vivas)
//   <root>/<máquina>/contato.json                  (último contato do Mensageiro)
//   <usageDir>/<máquina>__<conta>.json             (uso do plano, com configDir reescrito)
//   <usageDir>/context/<sessão>.json               (janela de contexto, como veio)
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { tr } from '../../shared/i18n';
import { CONTEXT_SUBDIR } from '../accounts/context-window';
import { HttpError } from '../http/app';
import { log } from '../log';
import { MACHINE_RE } from './tokens';

export const MAX_CHUNK = 4 * 1024 * 1024;
export const DEFAULT_MAX_MACHINE_BYTES = 2 * 1024 * 1024 * 1024;
export const OFFLINE_MS = 10 * 60_000;
export const RETENTION_MS = 30 * 24 * 60 * 60_000;
export const CONTACT_FILE = 'contato.json';
const SEGMENT_RE = /^[A-Za-z0-9._~@+ -]+$/;
const KEEP_DIRS = new Set(['projects', 'sessions']);

export interface MirrorStoreOptions {
  root: string;
  usageDir: string;
  now?: () => number;
  maxMachineBytes?: number;
}

export type MirrorKind = 'claude' | 'usage' | 'context';

export interface MirrorTarget {
  kind: MirrorKind;
  rel: string;
  abs: string;
}

export interface MirrorState {
  files: Record<string, number>;
  lastSeenAt?: number;
}

export class MirrorConflict extends HttpError {
  constructor(readonly size: number) {
    super(409, tr('offset diferente do tamanho atual do arquivo ({0} bytes)', [size]));
  }
}

/** Divide um caminho relativo em trechos, recusando tudo que poderia sair da pasta. */
export function splitRel(rel: unknown): string[] {
  if (typeof rel !== 'string' || !rel) throw new HttpError(400, tr('path precisa ser um caminho relativo'));
  if (rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) {
    throw new HttpError(400, tr('path precisa ser relativo, com barras normais'));
  }
  const parts = rel.split('/');
  for (const p of parts) {
    if (!p || p === '.' || p === '..' || !SEGMENT_RE.test(p)) {
      throw new HttpError(400, tr('path com trecho inválido: {0}', [p]));
    }
  }
  return parts;
}

export class MirrorStore {
  private readonly now: () => number;
  private readonly maxBytes: number;
  private readonly known = new Set<string>();
  private readonly used = new Map<string, number>();
  private readonly lastSeen = new Map<string, number>();

  constructor(private readonly opts: MirrorStoreOptions) {
    this.now = opts.now ?? Date.now;
    this.maxBytes = opts.maxMachineBytes ?? DEFAULT_MAX_MACHINE_BYTES;
  }

  claudeDir(machine: string): string {
    return join(this.opts.root, machine, '.claude');
  }

  machines(): string[] {
    return [...this.known];
  }

  claudeDirs(): string[] {
    return this.machines().map((m) => this.claudeDir(m));
  }

  /** Cria as pastas das máquinas conhecidas, mede o espaço usado e relê o último contato. */
  ensure(machines: Iterable<string>): void {
    mkdirSync(join(this.opts.usageDir, CONTEXT_SUBDIR), { recursive: true });
    for (const m of machines) {
      if (!MACHINE_RE.test(m)) throw new Error(tr('nome de máquina inválido: {0}', [m]));
      this.known.add(m);
      mkdirSync(join(this.claudeDir(m), 'projects'), { recursive: true });
      mkdirSync(join(this.claudeDir(m), 'sessions'), { recursive: true });
      this.used.set(m, this.measure(join(this.opts.root, m)));
      const seen = this.readContact(m);
      if (seen !== undefined) this.lastSeen.set(m, seen);
    }
  }

  machineOf(dir: string): string | undefined {
    const rel = relative(resolve(this.opts.root), resolve(dir));
    if (!rel || rel.startsWith('..')) return undefined;
    const parts = rel.split(sep);
    if (parts.length !== 2 || parts[1] !== '.claude') return undefined;
    return this.known.has(parts[0]) ? parts[0] : undefined;
  }

  isMirrorDir(dir: string): boolean {
    return this.machineOf(dir) !== undefined;
  }

  touch(machine: string): void {
    const now = this.now();
    this.lastSeen.set(machine, now);
    try {
      mkdirSync(join(this.opts.root, machine), { recursive: true });
      writeFileSync(join(this.opts.root, machine, CONTACT_FILE), JSON.stringify({ lastSeenAt: now }));
    } catch (err) {
      log.warnOnce(`mirror-contact-${machine}`, tr('não consegui gravar o contato da máquina {0}: {1}', [machine, String(err)]));
    }
  }

  lastSeenAt(machine: string): number | undefined {
    return this.lastSeen.get(machine);
  }

  online(machine: string): boolean {
    const seen = this.lastSeen.get(machine);
    return seen !== undefined && this.now() - seen < OFFLINE_MS;
  }

  target(machine: string, rel: unknown): MirrorTarget {
    if (!MACHINE_RE.test(machine)) throw new HttpError(400, tr('nome de máquina inválido: {0}', [machine]));
    const parts = splitRel(rel);
    const [a, b] = parts;
    const last = parts[parts.length - 1];
    if (a === '.claude' && b === 'projects' && parts.length >= 4 && last.endsWith('.jsonl')) {
      return { kind: 'claude', rel: rel as string, abs: join(this.claudeDir(machine), ...parts.slice(1)) };
    }
    if (a === '.claude' && b === 'sessions' && parts.length === 3 && last.endsWith('.json')) {
      return { kind: 'claude', rel: rel as string, abs: join(this.claudeDir(machine), 'sessions', last) };
    }
    if (a === 'usage' && parts.length === 2 && last.endsWith('.json')) {
      return { kind: 'usage', rel: rel as string, abs: join(this.opts.usageDir, `${machine}__${last}`) };
    }
    if (a === 'usage' && b === CONTEXT_SUBDIR && parts.length === 3 && last.endsWith('.json')) {
      return { kind: 'context', rel: rel as string, abs: join(this.opts.usageDir, CONTEXT_SUBDIR, last) };
    }
    throw new HttpError(400, tr('path fora das pastas aceitas (.claude/projects, .claude/sessions, usage)'));
  }

  /** Grava um pedaço. Devolve o tamanho final do arquivo. */
  append(machine: string, rel: unknown, offset: number, bytes: Buffer): number {
    if (bytes.length > MAX_CHUNK) throw new HttpError(413, tr('pedaço maior que {0} MB', [MAX_CHUNK / 1024 / 1024]));
    const t = this.target(machine, rel);
    if (t.kind !== 'claude') {
      if (offset !== 0) throw new HttpError(400, tr('arquivos de uso vão sempre inteiros (offset 0)'));
      const data = t.kind === 'usage' ? this.rewriteUsage(machine, bytes) : bytes;
      mkdirSync(dirname(t.abs), { recursive: true });
      writeFileSync(t.abs, data);
      this.touch(machine);
      return data.length;
    }
    const current = existsSync(t.abs) ? statSync(t.abs).size : 0;
    if (offset !== 0 && offset !== current) throw new MirrorConflict(current);
    const growth = offset === 0 ? bytes.length - current : bytes.length;
    if ((this.used.get(machine) ?? 0) + growth > this.maxBytes) this.evict(machine, t.abs, growth);
    const used = this.used.get(machine) ?? 0;
    if (used + growth > this.maxBytes) {
      throw new HttpError(413, tr('a máquina {0} passou do limite de espaço no servidor', [machine]));
    }
    mkdirSync(dirname(t.abs), { recursive: true });
    if (offset === 0) writeFileSync(t.abs, bytes);
    else appendFileSync(t.abs, bytes);
    this.used.set(machine, used + growth);
    this.touch(machine);
    return offset + bytes.length;
  }

  remove(machine: string, rel: unknown): void {
    const t = this.target(machine, rel);
    if (!existsSync(t.abs)) return;
    const size = statSync(t.abs).size;
    rmSync(t.abs, { force: true });
    if (t.kind === 'claude') this.used.set(machine, Math.max(0, (this.used.get(machine) ?? 0) - size));
    this.touch(machine);
  }

  state(machine: string): MirrorState {
    const files: Record<string, number> = {};
    const base = this.claudeDir(machine);
    const walk = (dir: string) => {
      if (!existsSync(dir)) return;
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.isFile()) files[`.claude/${relative(base, p).split(sep).join('/')}`] = statSync(p).size;
      }
    };
    walk(base);
    const out: MirrorState = { files };
    const seen = this.lastSeen.get(machine);
    if (seen !== undefined) out.lastSeenAt = seen;
    return out;
  }

  /** Apaga arquivos de conversa parados há mais de 30 dias e pastas que ficaram vazias. */
  cleanup(): void {
    const cutoff = this.now() - RETENTION_MS;
    for (const m of this.known) {
      for (const sub of KEEP_DIRS) this.prune(join(this.claudeDir(m), sub), cutoff, true);
      this.used.set(m, this.measure(join(this.opts.root, m)));
    }
  }

  /** Passou da cota: apaga as conversas mais antigas de projects/ (nunca `keepAbs`) até caber `growth`. */
  private evict(machine: string, keepAbs: string, growth: number): void {
    const files: Array<{ path: string; size: number; mtime: number }> = [];
    const walk = (dir: string) => {
      if (!existsSync(dir)) return;
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.isFile() && e.name.endsWith('.jsonl') && p !== keepAbs) {
          const st = statSync(p);
          files.push({ path: p, size: st.size, mtime: st.mtimeMs });
        }
      }
    };
    walk(join(this.claudeDir(machine), 'projects'));
    let used = this.used.get(machine) ?? 0;
    // se nem apagando tudo cabe, não apaga nada (o pedido vai dar 413 de qualquer jeito)
    if (used - files.reduce((n, f) => n + f.size, 0) + growth > this.maxBytes) return;
    files.sort((x, y) => x.mtime - y.mtime);
    let count = 0;
    let freed = 0;
    for (const f of files) {
      if (used + growth <= this.maxBytes) break;
      rmSync(f.path, { force: true });
      used = Math.max(0, used - f.size);
      freed += f.size;
      count++;
    }
    this.used.set(machine, used);
    if (count > 0) {
      log.warn(tr('a máquina {0} passou do limite de espaço: apaguei {1} conversa(s) mais antiga(s) ({2} bytes)', [machine, count, freed]));
    }
  }

  private prune(dir: string, cutoff: number, keep: boolean): void {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        this.prune(p, cutoff, false);
      } else if (e.isFile() && statSync(p).mtimeMs < cutoff) {
        rmSync(p, { force: true });
      }
    }
    if (!keep && readdirSync(dir).length === 0) rmSync(dir, { recursive: true, force: true });
  }

  private measure(dir: string): number {
    if (!existsSync(dir)) return 0;
    let total = 0;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) total += this.measure(p);
      else if (e.isFile()) total += statSync(p).size;
    }
    return total;
  }

  private readContact(machine: string): number | undefined {
    try {
      const raw = JSON.parse(readFileSync(join(this.opts.root, machine, CONTACT_FILE), 'utf8')) as { lastSeenAt?: unknown };
      return typeof raw.lastSeenAt === 'number' ? raw.lastSeenAt : undefined;
    } catch {
      return undefined;
    }
  }

  /** O arquivo de uso vem com o configDir do Mac; aqui ele precisa apontar para a pasta espelho. */
  private rewriteUsage(machine: string, bytes: Buffer): Buffer {
    try {
      const obj = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return bytes;
      obj.configDir = this.claudeDir(machine);
      return Buffer.from(JSON.stringify(obj));
    } catch {
      return bytes;
    }
  }
}
