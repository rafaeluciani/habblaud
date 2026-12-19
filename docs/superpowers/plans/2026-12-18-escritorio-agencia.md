# Escritório da Agência (Habblaud multi-máquina) — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Um Habblaud rodando num servidor (Hostinger KVM 2) que mostra, com login, as sessões do Claude Code dos Macs do Rafael e do Gabriel em salas por projeto (Ultrafit, Resulta, Waters Edge), e que na Fase 2 deixa aprovar permissões e mandar recados de longe.

**Architecture:** Cada Mac roda um "Mensageiro" (processo Node pequeno, zero dependências) que espelha `~/.claude/projects/**/*.jsonl`, `~/.claude/sessions/*.json` e os arquivos de uso em `~/.habblaud/usage/` para o servidor via `POST /api/mirror/append` (autenticado por token de máquina `Bearer nome:segredo`). No servidor, cada máquina vira uma pasta `<HABBLAUD_MIRROR_ROOT>/<máquina>/.claude` que o Habblaud trata como mais uma conta Claude (sem checar PID, porque o processo está em outra máquina). O painel usa a porta remota já existente (4748) atrás do Caddy, com login multiusuário (`HABBLAUD_REMOTE_USERS`). Na Fase 2, o Mensageiro também sobe um proxy local na porta 4747 que repassa os hooks de permissão e mensagens do Claude Code para o servidor, de modo que aprovar no painel chegue de volta ao Mac.

**Tech Stack:** Node ≥ 22.12 (servidor usa Node 22 LTS), TypeScript ESM no `server/` (sem dependências de runtime), vitest para testes, `.mjs` puro no Mensageiro (roda em qualquer Mac só com o Node), Caddy como HTTPS reverso, systemd no Ubuntu 24.04, launchd no macOS.

**Spec:** `docs/superpowers/specs/2026-12-18-escritorio-agencia-design.md`.

**Como executar este plano:** um ajudante (subagente) em **Opus 5.5** por tarefa, **um de cada vez** (o Mac tem 8 GB). Entre tarefas, rodar `npm test`, `npm run typecheck` e `npm run i18n:check` na raiz do repositório. Toda tarefa termina com um commit no ramo `escritorio`. Nunca mexer em `shared/world/` nem `server/world/`.

**Convenções do repositório que o ajudante precisa saber:**
- Texto visível ao usuário sempre em `tr('texto em português', [args])` (`import { tr } from '../../shared/i18n'` conforme a profundidade). As traduções vivem em `shared/locales/en.ts` (`EN`), `es.ts` (`ES`), `fr.ts` (`FR`); a chave é o próprio texto em PT. Rodar `npm run i18n:check` para ver quais chaves faltam e adicionar **só** as faltantes (chave duplicada quebra o `typecheck`).
- Testes: `import { describe, expect, it, afterEach } from 'vitest'`; `setQuiet(true)` de `server/log` para silenciar logs; fixtures em `server/test/fixtures.ts` (`tempDir`, `L`, etc.). Arquivos de teste ficam ao lado do código (`server/**/*.test.ts`) ou em `server/test/` para scripts.
- `server/tsconfig.json` lista os scripts incluídos no typecheck um a um; script novo em `scripts/` precisa entrar nessa lista.
- Rodar um teste só: `npx vitest run server/mirror/tokens.test.ts`.
- Commit: `git add <arquivos> && git commit -m "<mensagem>" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"`.
- Toda mudança visível entra na seção `## [Não lançado]` do `CHANGELOG.md` (Tarefa 15 e Tarefa 18 cuidam disso de uma vez).

---

## Mapa de arquivos

### Fase 1 (ver)

| Arquivo | Responsabilidade |
|---|---|
| `server/mirror/tokens.ts` (+ `tokens.test.ts`) | Ler `HABBLAUD_MIRROR_TOKENS`, entender `Authorization: Bearer nome:segredo`, identificar a máquina (scrypt com cache). |
| `scripts/escritorio-hash.ts` (+ `server/test/escritorio-hash.test.ts`) | `npm run escritorio:hash`: gera a linha `nome:scrypt:...` para colar no `.env` do servidor. |
| `server/mirror/store.ts` (+ `store.test.ts`) | Guardar os arquivos espelhados em `<root>/<máquina>/.claude/...` e `<usageDir>/...`, com validação de caminho, cota, `contato.json`, limpeza de 30 dias. |
| `server/mirror/http.ts` (+ `http.test.ts`) | Rotas `/api/mirror/state`, `/api/mirror/append`, `/api/mirror/delete`; `isMirrorPath`. |
| `server/http/remote.ts` (modificar) | Portão de máquinas (`machines`) e login multiusuário (`users`, token `v2`). |
| `server/http/app.ts` (modificar) | Reconhecer requisições de máquina (`remote.machine`), rota `/api/mirror*`. |
| `server/sources/watcher.ts` (modificar) | Para pastas espelho: não checar PID e marcar "sem contato" após 10 min. |
| `server/model/project-map.ts` (+ test) | `HABBLAUD_PROJECT_MAP`: nome da sala = "Projeto · pasta". |
| `server/mirror/config.ts` (+ test) | `parseMirrorConfig(env, dataDir)`. |
| `server/config.ts`, `server/index.ts` (modificar) | Ligar tudo: store, contas espelho, gate, rotas, mapa de projetos. |
| `mensageiro/lib.mjs` (+ `lib.test.ts`) | Funções puras do Mensageiro (caminhos, planejamento de upload, backoff, config). |
| `mensageiro/index.mjs` (+ `index.test.ts`) | O Mensageiro: observa pastas, envia pedaços, reconcilia, heartbeat. |
| `mensageiro/instalar.mjs` (+ `instalar.test.ts`) | Instala/desinstala o Mensageiro no launchd do macOS. |
| `deploy/escritorio/instalar.sh`, `Caddyfile`, `escritorio.env.exemplo` | Instalação do servidor Ubuntu em um comando. |
| `docs/escritorio/INSTALACAO.md`, `docs/escritorio/GABRIEL.md`, `mensageiro/README.md` | Passo a passo para o Rafael e prompt colável para o Gabriel. |

### Fase 2 (agir)

| Arquivo | Responsabilidade |
|---|---|
| `server/mirror/http.ts` (modificar) | `isMachinePath`: rotas que uma máquina pode chamar (mirror + permissões + inbox do mod de mensagens). |
| `server/http/app.ts`, `server/index.ts` (modificar) | Máquina autenticada conta como "confiável" nas rotas locais. |
| `mensageiro/proxy.mjs` (+ `proxy.test.ts`) | Proxy local 4747 → servidor, só para as rotas dos hooks. |
| `mensageiro/index.mjs` (modificar) | Subir o proxy junto com o Mensageiro. |

---

## Desvios da spec (decididos ao ler o código; valem sobre a spec)

1. **Sem `HABBLAUD_TERMINAL=0` no servidor.** Esse flag desligaria também permissões e mensagens (o `index.ts` só cria `permissions`/`messages` quando `config.terminal` é verdadeiro). No servidor usamos `HABBLAUD_HOST=127.0.0.1`; fora do Docker o terminal já exige host loopback, então ele fica ligado mas inacessível de fora (a porta 4747 não sai do servidor; só a 4748 passa pelo Caddy).
2. **Cor por projeto não é implementada.** O cliente (`client/`) fica intocado nesta rodada. A sala recebe o nome "Projeto · pasta" via `roomAlias`, o que já agrupa visualmente.
3. **Tokens de login `v1` deixam de valer.** O token de sessão passa a `v2.<usuário>.<expira>.<assinatura>` porque precisa carregar o usuário. Quem estiver logado faz login de novo uma vez.
4. **`HABBLAUD_ALLOWED_HOSTS=<domínio>` é obrigatório.** O `guard` recusa Host que não seja loopback/IP/listado (403).
5. **Arquivos de uso (`usage/*.json`) têm `configDir` reescrito** pelo servidor para `<root>/<máquina>/.claude`, senão `fileMatches` não casa com a conta espelho.
6. **A unit do systemd é gerada por `deploy/escritorio/instalar.sh`**, não por `scripts/service-install.ts` (que é `--user` e pensado para o próprio computador). Não modificar `service-install.ts`.
7. **Pastas espelho entram automaticamente nas contas** no `index.ts` (acrescentadas a `config.claudeDirs`); não é preciso `HABBLAUD_CLAUDE_DIRS`. O `HABBLAUD_ACCOUNTS` do exemplo só dá nome/cor/sigla casando por `configDir`.

---

# FASE 1 — VER

### Tarefa 1: Tokens de máquina (`server/mirror/tokens.ts`)

**Files:**
- Create: `server/mirror/tokens.ts`
- Test: `server/mirror/tokens.test.ts`

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// server/mirror/tokens.test.ts
import { describe, expect, it } from 'vitest';
import { hashPassword } from '../remote/password';
import { MachineAuth, parseBearer, parseMirrorTokens } from './tokens';

const HASH_A = await hashPassword('segredo-do-rafael', 10);
const HASH_B = await hashPassword('segredo-do-gabriel', 10);

describe('parseMirrorTokens', () => {
  it('MIR-01 separa nome e hash pelo primeiro ":" e aceita várias máquinas', () => {
    const r = parseMirrorTokens(`rafael:${HASH_A}, gabriel:${HASH_B}`);
    expect([...r.machines.keys()]).toEqual(['rafael', 'gabriel']);
    expect(r.machines.get('rafael')?.logN).toBe(10);
    expect(r.invalid).toEqual([]);
  });

  it('MIR-01b rejeita nome inválido, hash inválido e duplicata', () => {
    const r = parseMirrorTokens(`Rafael:${HASH_A},gabriel:lixo,gabriel:${HASH_B},ok:${HASH_B}`);
    expect([...r.machines.keys()]).toEqual(['ok']);
    expect(r.invalid).toEqual(['Rafael', 'gabriel', 'gabriel']);
  });

  it('MIR-01c vazio ou indefinido dá mapa vazio', () => {
    expect(parseMirrorTokens(undefined).machines.size).toBe(0);
    expect(parseMirrorTokens('  ').machines.size).toBe(0);
  });
});

describe('parseBearer', () => {
  it('MIR-02 lê "Bearer nome:segredo" (case-insensitive no Bearer)', () => {
    expect(parseBearer('Bearer rafael:abc:def')).toEqual({ machine: 'rafael', secret: 'abc:def' });
    expect(parseBearer('bearer   gabriel:x')).toEqual({ machine: 'gabriel', secret: 'x' });
  });
  it('MIR-02b recusa formatos estranhos', () => {
    expect(parseBearer(undefined)).toBeUndefined();
    expect(parseBearer('Basic abc')).toBeUndefined();
    expect(parseBearer('Bearer semdoispontos')).toBeUndefined();
    expect(parseBearer('Bearer Nome-Maiusculo:x')).toBeUndefined();
  });
});

describe('MachineAuth', () => {
  it('MIR-03 identifica a máquina, cacheia e recusa segredo errado ou máquina desconhecida', async () => {
    let calls = 0;
    const { machines } = parseMirrorTokens(`rafael:${HASH_A},gabriel:${HASH_B}`);
    const auth = new MachineAuth(machines, async (pw, h) => {
      calls++;
      const { verifyPassword } = await import('../remote/password');
      return verifyPassword(pw, h);
    });
    expect(await auth.identify('Bearer rafael:segredo-do-rafael')).toBe('rafael');
    expect(await auth.identify('Bearer rafael:segredo-do-rafael')).toBe('rafael');
    expect(calls).toBe(1); // segunda vez veio do cache
    expect(await auth.identify('Bearer gabriel:errado')).toBeUndefined();
    expect(await auth.identify('Bearer ninguem:segredo-do-rafael')).toBeUndefined();
    expect(await auth.identify(undefined)).toBeUndefined();
    expect(auth.names).toEqual(['rafael', 'gabriel']);
  });
});
```

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run server/mirror/tokens.test.ts`
Expected: FAIL (`Cannot find module './tokens'`).

- [ ] **Passo 3: Implementar**

```ts
// server/mirror/tokens.ts
// Tokens de máquina: HABBLAUD_MIRROR_TOKENS="maquina:scrypt:...,maquina2:scrypt:..."
// e cabeçalho "Authorization: Bearer maquina:segredo".
import { createHash } from 'node:crypto';
import { parsePasswordHash, verifyPassword, type PasswordHash } from '../remote/password';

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
  for (const part of (raw ?? '').split(',')) {
    const entry = part.trim();
    if (!entry) continue;
    const i = entry.indexOf(':');
    const name = i < 0 ? entry : entry.slice(0, i).trim();
    const hash = i < 0 ? undefined : parsePasswordHash(entry.slice(i + 1).trim());
    if (!MACHINE_RE.test(name) || !hash || machines.has(name)) {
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

  constructor(
    private readonly machines: ReadonlyMap<string, PasswordHash>,
    private readonly verify: Verify = verifyPassword,
  ) {}

  get names(): string[] {
    return [...this.machines.keys()];
  }

  async identify(header: string | undefined): Promise<string | undefined> {
    const parsed = parseBearer(header);
    if (!parsed) return undefined;
    const stored = this.machines.get(parsed.machine);
    if (!stored) return undefined;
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
```

- [ ] **Passo 4: Rodar e ver passar**

Run: `npx vitest run server/mirror/tokens.test.ts`
Expected: PASS (7 testes).

- [ ] **Passo 5: Typecheck e commit**

```bash
npm run typecheck
git add server/mirror/tokens.ts server/mirror/tokens.test.ts
git commit -m "feat(mirror): tokens de máquina (HABBLAUD_MIRROR_TOKENS e Bearer nome:segredo)" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Tarefa 2: Gerador de hash (`npm run escritorio:hash`)

Gera a linha `nome:scrypt:...` que vai em `HABBLAUD_MIRROR_TOKENS` (máquinas) e em `HABBLAUD_REMOTE_USERS` (logins do painel). A senha nunca vai para o `.env`, só o hash.

**Files:**
- Create: `scripts/escritorio-hash.ts`
- Test: `server/test/escritorio-hash.test.ts`
- Modify: `server/tsconfig.json` (lista `include`), `package.json` (scripts)

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// server/test/escritorio-hash.test.ts
import { describe, expect, it } from 'vitest';
import { formatEntry, generate, MIN_SECRET, NAME_RE, parseArgs } from '../../scripts/escritorio-hash';
import { parsePasswordHash, verifyPassword } from '../remote/password';

describe('escritorio-hash', () => {
  it('HSH-01 parseArgs lê --name e --password e --help', () => {
    expect(parseArgs(['--name', 'rafael', '--password', 'abcdefghijkl'])).toEqual({
      name: 'rafael',
      password: 'abcdefghijkl',
      help: false,
    });
    expect(parseArgs(['--help']).help).toBe(true);
    expect(parseArgs([])).toEqual({ name: undefined, password: undefined, help: false });
  });

  it('HSH-02 formatEntry junta nome e hash com ":"', () => {
    expect(formatEntry('rafael', 'scrypt:15:8:1:a:b')).toBe('rafael:scrypt:15:8:1:a:b');
  });

  it('HSH-03 generate devolve uma entrada válida que o verificador aceita', async () => {
    const entry = await generate('gabriel', 'segredo-muito-longo', 10);
    const i = entry.indexOf(':');
    expect(entry.slice(0, i)).toBe('gabriel');
    const hash = parsePasswordHash(entry.slice(i + 1));
    expect(hash).toBeDefined();
    expect(await verifyPassword('segredo-muito-longo', hash!)).toBe(true);
  });

  it('HSH-04 generate recusa nome inválido e segredo curto', async () => {
    await expect(generate('Gabriel', 'segredo-muito-longo', 10)).rejects.toThrow(/nome/);
    await expect(generate('gabriel', 'curto', 10)).rejects.toThrow(String(MIN_SECRET));
    expect(NAME_RE.test('maquina-1')).toBe(true);
    expect(NAME_RE.test('-x')).toBe(false);
  });
});
```

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run server/test/escritorio-hash.test.ts`
Expected: FAIL (`Cannot find module '../../scripts/escritorio-hash'`).

- [ ] **Passo 3: Implementar o script**

```ts
// scripts/escritorio-hash.ts
// npm run escritorio:hash — gera "nome:scrypt:..." para colar em HABBLAUD_MIRROR_TOKENS (máquinas) ou
// HABBLAUD_REMOTE_USERS (logins do painel) no .env do servidor. A senha nunca é gravada, só o hash.
//
//   npm run escritorio:hash                      pergunta nome e segredo (escondido)
//   npm run escritorio:hash -- --name rafael     pergunta só o segredo
//   npm run escritorio:hash -- --name x --password y   (automação; cuidado com o histórico do shell)
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_LOG_N, hashPassword } from '../server/remote/password';
import { tr } from '../shared/i18n';

export const MIN_SECRET = 12;
/** Minúsculas para servir tanto para máquinas (MACHINE_RE) quanto para usuários do painel. */
export const NAME_RE = /^[a-z0-9][a-z0-9_.-]{0,31}$/;

export interface HashArgs {
  name?: string;
  password?: string;
  help: boolean;
}

export function parseArgs(argv: string[]): HashArgs {
  const out: HashArgs = { name: undefined, password: undefined, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--name') out.name = argv[++i];
    else if (a === '--password') out.password = argv[++i];
  }
  return out;
}

export function formatEntry(name: string, hash: string): string {
  return `${name}:${hash}`;
}

export async function generate(name: string, password: string, logN = DEFAULT_LOG_N): Promise<string> {
  if (!NAME_RE.test(name)) {
    throw new Error(tr('nome inválido: use só letras minúsculas, números, ponto, hífen ou sublinhado (até 32)'));
  }
  if (password.length < MIN_SECRET) {
    throw new Error(tr('o segredo precisa ter pelo menos {0} caracteres', [MIN_SECRET]));
  }
  return formatEntry(name, await hashPassword(password, logN));
}

function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((ok) => rl.question(`${question}: `, (a) => { rl.close(); ok(a.trim()); }));
}

/** Pergunta sem ecoar o que é digitado (só no terminal de verdade). Mesmo padrão de scripts/remote-setup.ts. */
function askHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) throw new Error(tr('sem terminal para perguntar o segredo: use --password'));
  return new Promise((ok) => {
    process.stdout.write(`${question}: `);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let buf = '';
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          ok(buf);
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          process.stdout.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') buf = buf.slice(0, -1);
        else if (ch >= ' ') buf += ch;
      }
    };
    stdin.on('data', onData);
  });
}

const USAGE = tr(`Uso: npm run escritorio:hash [-- --name <nome>] [--password <segredo>]

Gera "nome:hash" para HABBLAUD_MIRROR_TOKENS (máquinas) ou HABBLAUD_REMOTE_USERS (logins do painel).
O segredo não é gravado em lugar nenhum: guarde-o você mesmo (vai no mensageiro.json do Mac ou é a senha do painel).`);

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }
  const name = args.name ?? (await ask(tr('Nome (ex.: rafael)')));
  let password = args.password;
  if (password === undefined) {
    password = await askHidden(tr('Segredo ({0}+ caracteres; não aparece enquanto você digita)', [MIN_SECRET]));
    const again = await askHidden(tr('Repita o segredo'));
    if (again !== password) throw new Error(tr('os segredos não conferem'));
  }
  const entry = await generate(name, password);
  console.log('');
  console.log(tr('Cole esta linha (ou acrescente, separando por vírgula) no .env do servidor:'));
  console.log(entry);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
```

- [ ] **Passo 4: Registrar o script no typecheck e no npm**

Em `server/tsconfig.json`, dentro de `"include": [...]`, acrescentar depois de `"../scripts/release.ts"`:

```json
    "../scripts/escritorio-hash.ts"
```

Em `package.json`, dentro de `"scripts"`, acrescentar (ao lado de `"remote:setup"`):

```json
    "escritorio:hash": "tsx scripts/escritorio-hash.ts",
```

- [ ] **Passo 5: Rodar e ver passar**

Run: `npx vitest run server/test/escritorio-hash.test.ts && npm run typecheck`
Expected: PASS (4 testes); typecheck sem erros.

- [ ] **Passo 6: Commit**

```bash
git add scripts/escritorio-hash.ts server/test/escritorio-hash.test.ts server/tsconfig.json package.json
git commit -m "feat(escritorio): npm run escritorio:hash gera nome:hash para máquinas e logins" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Tarefa 3: Armazém dos arquivos espelhados (`server/mirror/store.ts`)

Guarda o que o Mensageiro manda em `<root>/<máquina>/.claude/...` e `<usageDir>/...`, com validação de caminho, cota, registro de último contato e limpeza de 30 dias.

**Files:**
- Create: `server/mirror/store.ts`
- Test: `server/mirror/store.test.ts`

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// server/mirror/store.test.ts
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpError } from '../http/app';
import { setQuiet } from '../log';
import { tempDir } from '../test/fixtures';
import { CONTACT_FILE, MAX_CHUNK, MirrorConflict, MirrorStore, OFFLINE_MS, RETENTION_MS, splitRel } from './store';

setQuiet(true);

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

function setup(extra: { maxMachineBytes?: number } = {}) {
  const t = tempDir();
  cleanups.push(t.cleanup);
  let clock = 1_700_000_000_000;
  const store = new MirrorStore({
    root: join(t.dir, 'maquinas'),
    usageDir: join(t.dir, 'usage'),
    now: () => clock,
    ...extra,
  });
  store.ensure(['rafael', 'gabriel']);
  return { dir: t.dir, store, tick: (ms: number) => { clock += ms; }, clockNow: () => clock };
}

const SESS = '.claude/projects/-Users-rafinhadj-resulta/11111111-aaaa-4bbb-8ccc-222222222222.jsonl';

describe('splitRel', () => {
  it('STO-01 aceita caminhos relativos simples e recusa os perigosos', () => {
    expect(splitRel('.claude/projects/-Users-x/abc.jsonl')).toEqual(['.claude', 'projects', '-Users-x', 'abc.jsonl']);
    for (const bad of ['/abs/x', '../x', 'a/../b', 'a\\b', '', 'a//b', 'a/\0b']) {
      expect(() => splitRel(bad), bad).toThrow(HttpError);
    }
  });
});

describe('MirrorStore', () => {
  it('STO-02 ensure cria as pastas e target mapeia cada tipo', () => {
    const { dir, store } = setup();
    expect(existsSync(join(dir, 'maquinas', 'rafael', '.claude', 'projects'))).toBe(true);
    expect(existsSync(join(dir, 'maquinas', 'rafael', '.claude', 'sessions'))).toBe(true);
    expect(existsSync(join(dir, 'usage', 'context'))).toBe(true);
    expect(store.target('rafael', SESS)).toEqual({
      kind: 'claude', rel: SESS, abs: join(dir, 'maquinas', 'rafael', '.claude', 'projects', '-Users-rafinhadj-resulta', '11111111-aaaa-4bbb-8ccc-222222222222.jsonl'),
    });
    expect(store.target('rafael', '.claude/projects/-Users-x/s1/subagents/agent-1.jsonl').kind).toBe('claude');
    expect(store.target('rafael', '.claude/sessions/12345.json').abs).toBe(join(dir, 'maquinas', 'rafael', '.claude', 'sessions', '12345.json'));
    expect(store.target('rafael', 'usage/.claude.json').abs).toBe(join(dir, 'usage', 'rafael__.claude.json'));
    expect(store.target('rafael', 'usage/context/s1.json').abs).toBe(join(dir, 'usage', 'context', 's1.json'));
    for (const bad of ['.claude/settings.json', '.claude/projects/x.jsonl', '.claude/projects/-x/notas.txt', 'usage/x.txt', 'outra/coisa.jsonl', '.claude/sessions/a/b.json']) {
      expect(() => store.target('rafael', bad), bad).toThrow(HttpError);
    }
    expect(() => store.target('Rafael', SESS)).toThrow(HttpError);
  });

  it('STO-03 append cria, continua, substitui no offset 0 e dá 409 com o tamanho atual no offset errado', () => {
    const { store } = setup();
    expect(store.append('rafael', SESS, 0, Buffer.from('linha1\n'))).toBe(7);
    expect(store.append('rafael', SESS, 7, Buffer.from('linha2\n'))).toBe(14);
    expect(readFileSync(store.target('rafael', SESS).abs, 'utf8')).toBe('linha1\nlinha2\n');
    try {
      store.append('rafael', SESS, 3, Buffer.from('x'));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(MirrorConflict);
      expect((e as MirrorConflict).status).toBe(409);
      expect((e as MirrorConflict).size).toBe(14);
    }
    expect(store.append('rafael', SESS, 0, Buffer.from('novo\n'))).toBe(5);
    expect(readFileSync(store.target('rafael', SESS).abs, 'utf8')).toBe('novo\n');
  });

  it('STO-04 recusa pedaço grande demais e respeita a cota por máquina', () => {
    const { store } = setup({ maxMachineBytes: 20 });
    expect(() => store.append('rafael', SESS, 0, Buffer.alloc(MAX_CHUNK + 1))).toThrow(/MB/);
    store.append('rafael', SESS, 0, Buffer.alloc(15));
    let err: unknown;
    try { store.append('rafael', SESS, 15, Buffer.alloc(10)); } catch (e) { err = e; }
    expect((err as HttpError).status).toBe(413);
    // outra máquina não é afetada
    expect(store.append('gabriel', SESS, 0, Buffer.alloc(15))).toBe(15);
  });

  it('STO-05 arquivos de uso vão inteiros, com configDir reescrito; contexto vai como está', () => {
    const { dir, store } = setup();
    const usage = JSON.stringify({ accountId: '.claude', configDir: '/Users/rafinhadj/.claude', five_hour: { used: 1 } });
    store.append('rafael', 'usage/.claude.json', 0, Buffer.from(usage));
    const saved = JSON.parse(readFileSync(join(dir, 'usage', 'rafael__.claude.json'), 'utf8'));
    expect(saved.configDir).toBe(join(dir, 'maquinas', 'rafael', '.claude'));
    expect(saved.five_hour).toEqual({ used: 1 });
    store.append('rafael', 'usage/context/s1.json', 0, Buffer.from('{"a":1}'));
    expect(readFileSync(join(dir, 'usage', 'context', 's1.json'), 'utf8')).toBe('{"a":1}');
    expect(() => store.append('rafael', 'usage/.claude.json', 5, Buffer.from('x'))).toThrow(/offset 0/);
    // JSON quebrado é gravado como veio (o leitor de uso ignora)
    store.append('rafael', 'usage/quebrado.json', 0, Buffer.from('{nao json'));
    expect(readFileSync(join(dir, 'usage', 'rafael__quebrado.json'), 'utf8')).toBe('{nao json');
  });

  it('STO-06 touch/online/lastSeenAt usam o relógio e o contato sobrevive a um reinício', () => {
    const { dir, store, tick, clockNow } = setup();
    expect(store.online('rafael')).toBe(false);
    expect(store.lastSeenAt('rafael')).toBeUndefined();
    store.touch('rafael');
    expect(store.lastSeenAt('rafael')).toBe(clockNow());
    expect(store.online('rafael')).toBe(true);
    tick(OFFLINE_MS - 1);
    expect(store.online('rafael')).toBe(true);
    tick(2);
    expect(store.online('rafael')).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, 'maquinas', 'rafael', CONTACT_FILE), 'utf8')).lastSeenAt).toBe(store.lastSeenAt('rafael'));
    const again = new MirrorStore({ root: join(dir, 'maquinas'), usageDir: join(dir, 'usage'), now: clockNow });
    again.ensure(['rafael']);
    expect(again.lastSeenAt('rafael')).toBe(store.lastSeenAt('rafael'));
    expect(store.online('gabriel')).toBe(false);
    expect(store.online('ninguem')).toBe(false);
  });

  it('STO-07 state lista só os arquivos de .claude com tamanho', () => {
    const { store } = setup();
    store.append('rafael', SESS, 0, Buffer.from('abc'));
    store.append('rafael', '.claude/sessions/1.json', 0, Buffer.from('{}'));
    store.append('rafael', 'usage/.claude.json', 0, Buffer.from('{}'));
    const st = store.state('rafael');
    expect(st.files).toEqual({ [SESS]: 3, '.claude/sessions/1.json': 2 });
    expect(st.lastSeenAt).toBeDefined();
    expect(store.state('gabriel').files).toEqual({});
  });

  it('STO-08 remove apaga, cleanup tira o que tem mais de 30 dias e mantém projects/ e sessions/', () => {
    const { dir, store, clockNow } = setup();
    store.append('rafael', SESS, 0, Buffer.from('velho'));
    const velho = store.target('rafael', SESS).abs;
    const novoRel = '.claude/projects/-Users-x/novo.jsonl';
    store.append('rafael', novoRel, 0, Buffer.from('novo'));
    const old = (clockNow() - RETENTION_MS - 1000) / 1000;
    utimesSync(velho, old, old);
    store.cleanup();
    expect(existsSync(velho)).toBe(false);
    expect(existsSync(join(velho, '..'))).toBe(false); // pasta do projeto vazia sai
    expect(existsSync(store.target('rafael', novoRel).abs)).toBe(true);
    expect(existsSync(join(dir, 'maquinas', 'rafael', '.claude', 'projects'))).toBe(true);
    expect(existsSync(join(dir, 'maquinas', 'rafael', '.claude', 'sessions'))).toBe(true);
    store.remove('rafael', novoRel);
    expect(existsSync(store.target('rafael', novoRel).abs)).toBe(false);
    store.remove('rafael', novoRel); // idempotente
    expect(() => store.remove('rafael', 'usage/.claude.json')).not.toThrow();
  });

  it('STO-09 isMirrorDir/machineOf reconhecem só as pastas .claude das máquinas conhecidas', () => {
    const { dir, store } = setup();
    expect(store.machineOf(join(dir, 'maquinas', 'rafael', '.claude'))).toBe('rafael');
    expect(store.isMirrorDir(join(dir, 'maquinas', 'gabriel', '.claude'))).toBe(true);
    expect(store.isMirrorDir(join(dir, 'maquinas', 'outra', '.claude'))).toBe(false);
    expect(store.isMirrorDir(join(dir, 'maquinas', 'rafael'))).toBe(false);
    expect(store.isMirrorDir('/Users/rafinhadj/.claude')).toBe(false);
    expect(store.machines()).toEqual(['rafael', 'gabriel']);
    expect(store.claudeDirs()).toEqual([join(dir, 'maquinas', 'rafael', '.claude'), join(dir, 'maquinas', 'gabriel', '.claude')]);
  });
});
```

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run server/mirror/store.test.ts`
Expected: FAIL (`Cannot find module './store'`).

- [ ] **Passo 3: Implementar**

```ts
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
    const used = this.used.get(machine) ?? 0;
    const growth = offset === 0 ? bytes.length - current : bytes.length;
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
```

Observação: `log.warnOnce(key, msg)` já existe em `server/log.ts` (é usado no `watcher.ts`). Se a assinatura for diferente, olhar `server/log.ts` e ajustar a chamada, sem mudar o `log.ts`.

- [ ] **Passo 4: Rodar e ver passar**

Run: `npx vitest run server/mirror/store.test.ts && npm run typecheck`
Expected: PASS (9 testes).

- [ ] **Passo 5: Commit**

```bash
git add server/mirror/store.ts server/mirror/store.test.ts
git commit -m "feat(mirror): armazém dos arquivos espelhados (append por offset, cota, contato, limpeza 30d)" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Tarefa 4: Rotas HTTP do espelho (`server/mirror/http.ts`)

Três rotas que só máquinas autenticadas chamam: `GET /api/mirror/state`, `POST /api/mirror/append`, `POST /api/mirror/delete`. A autenticação é da Tarefa 5; aqui o `machine` já chega resolvido.

**Files:**
- Create: `server/mirror/http.ts`
- Test: `server/mirror/http.test.ts`

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// server/mirror/http.test.ts
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setQuiet } from '../log';
import { tempDir } from '../test/fixtures';
import { createMirrorRoutes, isMirrorPath, MAX_MIRROR_BODY } from './http';
import { MAX_CHUNK, MirrorStore } from './store';

setQuiet(true);

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

async function start() {
  const t = tempDir();
  cleanups.push(t.cleanup);
  const store = new MirrorStore({ root: join(t.dir, 'maquinas'), usageDir: join(t.dir, 'usage') });
  store.ensure(['rafael']);
  const routes = createMirrorRoutes(store);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    routes(req, res, url.pathname, 'rafael');
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  cleanups.push(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown) =>
    fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { base, post, store };
}

const SESS = '.claude/projects/-Users-x/s1.jsonl';

describe('rotas do espelho', () => {
  it('MHT-00 isMirrorPath e MAX_MIRROR_BODY', () => {
    expect(isMirrorPath('/api/mirror/state')).toBe(true);
    expect(isMirrorPath('/api/mirror/append')).toBe(true);
    expect(isMirrorPath('/api/mirror/delete')).toBe(true);
    expect(isMirrorPath('/api/mirror/outra')).toBe(false);
    expect(isMirrorPath('/api/state')).toBe(false);
    expect(MAX_MIRROR_BODY).toBeGreaterThan(MAX_CHUNK * 4 / 3);
  });

  it('MHT-01 state começa vazio e registra contato', async () => {
    const { base, store } = await start();
    const r = await fetch(`${base}/api/mirror/state`);
    expect(r.status).toBe(200);
    const body = (await r.json()) as { machine: string; files: Record<string, number>; lastSeenAt?: number; now: number };
    expect(body.machine).toBe('rafael');
    expect(body.files).toEqual({});
    expect(typeof body.now).toBe('number');
    expect(store.online('rafael')).toBe(true);
    expect((await fetch(`${base}/api/mirror/state`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(405);
  });

  it('MHT-02 append grava por offset e devolve o tamanho; offset errado dá 409 com size', async () => {
    const { base, post } = await start();
    let r = await post('/api/mirror/append', { path: SESS, offset: 0, bytes: Buffer.from('abc').toString('base64') });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, size: 3 });
    r = await post('/api/mirror/append', { path: SESS, offset: 3, bytes: Buffer.from('de').toString('base64') });
    expect(await r.json()).toEqual({ ok: true, size: 5 });
    r = await post('/api/mirror/append', { path: SESS, offset: 99, bytes: Buffer.from('x').toString('base64') });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ size: 5 });
    const st = (await (await fetch(`${base}/api/mirror/state`)).json()) as { files: Record<string, number> };
    expect(st.files).toEqual({ [SESS]: 5 });
  });

  it('MHT-03 valida o corpo: path, offset, bytes, JSON, tamanho', async () => {
    const { base, post } = await start();
    expect((await post('/api/mirror/append', { path: '../x', offset: 0, bytes: 'YQ==' })).status).toBe(400);
    expect((await post('/api/mirror/append', { path: SESS, offset: -1, bytes: 'YQ==' })).status).toBe(400);
    expect((await post('/api/mirror/append', { path: SESS, offset: 1.5, bytes: 'YQ==' })).status).toBe(400);
    expect((await post('/api/mirror/append', { path: SESS, offset: 0, bytes: 7 })).status).toBe(400);
    expect((await post('/api/mirror/append', [1, 2])).status).toBe(400);
    expect((await fetch(`${base}/api/mirror/append`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nao' })).status).toBe(400);
    expect((await fetch(`${base}/api/mirror/append`, { method: 'POST', body: '{}' })).status).toBe(415);
    const big = await post('/api/mirror/append', { path: SESS, offset: 0, bytes: Buffer.alloc(MAX_CHUNK + 1).toString('base64') });
    expect(big.status).toBe(413);
  });

  it('MHT-04 delete apaga (idempotente) e rota desconhecida dá 404', async () => {
    const { base, post, store } = await start();
    await post('/api/mirror/append', { path: SESS, offset: 0, bytes: 'YQ==' });
    expect(store.state('rafael').files[SESS]).toBe(1);
    expect((await post('/api/mirror/delete', { path: SESS })).status).toBe(200);
    expect(store.state('rafael').files).toEqual({});
    expect((await post('/api/mirror/delete', { path: SESS })).status).toBe(200);
    expect((await post('/api/mirror/delete', { path: '/etc/passwd' })).status).toBe(400);
    expect((await fetch(`${base}/api/mirror/delete`)).status).toBe(405);
    expect((await fetch(`${base}/api/mirror/outra`)).status).toBe(404);
  });
});
```

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run server/mirror/http.test.ts`
Expected: FAIL (`Cannot find module './http'`).

- [ ] **Passo 3: Implementar**

```ts
// server/mirror/http.ts
// Rotas que o Mensageiro de cada Mac chama (autenticado por token de máquina; ver http/remote.ts):
//   GET  /api/mirror/state                     o que o servidor já tem desta máquina (para reconciliar)
//   POST /api/mirror/append {path, offset, bytes(base64)}  grava um pedaço; 409 {size} se o offset não bate
//   POST /api/mirror/delete {path}             apaga um arquivo espelhado
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tr } from '../../shared/i18n';
import { HttpError, readJson, sendJson } from '../http/app';
import { errMsg, log } from '../log';
import { MAX_CHUNK, MirrorConflict, type MirrorStore } from './store';

/** base64 cresce 4/3 mais o resto do JSON: folga de 40% sobre o pedaço. */
export const MAX_MIRROR_BODY = Math.ceil(MAX_CHUNK * 1.4);

const MIRROR_PATHS = new Set(['/api/mirror/state', '/api/mirror/append', '/api/mirror/delete']);

export function isMirrorPath(path: string): boolean {
  return MIRROR_PATHS.has(path);
}

export type MirrorRoutes = (req: IncomingMessage, res: ServerResponse, path: string, machine: string) => void;

function rec(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, tr('esperado um objeto JSON'));
  return v as Record<string, unknown>;
}

export function createMirrorRoutes(store: MirrorStore): MirrorRoutes {
  return (req, res, path, machine) => {
    const method = req.method ?? 'GET';
    const fail = (err: unknown) => {
      if (res.headersSent) return;
      if (err instanceof MirrorConflict) sendJson(res, 409, { error: err.message, size: err.size });
      else if (err instanceof HttpError) sendJson(res, err.status, { error: err.message });
      else {
        log.warn(tr('Erro no espelho ({0} {1}): {2}', [machine, path, errMsg(err)]));
        sendJson(res, 500, { error: tr('erro interno') });
      }
    };

    if (path === '/api/mirror/state') {
      req.resume();
      if (method !== 'GET') return sendJson(res, 405, { error: tr('método não permitido') });
      store.touch(machine);
      return sendJson(res, 200, { machine, ...store.state(machine), now: Date.now() });
    }

    if (path === '/api/mirror/append' || path === '/api/mirror/delete') {
      if (method !== 'POST') {
        req.resume();
        return sendJson(res, 405, { error: tr('método não permitido') });
      }
      readJson(req, MAX_MIRROR_BODY)
        .then((raw) => {
          const body = rec(raw);
          if (path === '/api/mirror/delete') {
            store.remove(machine, body.path);
            return sendJson(res, 200, { ok: true });
          }
          const offset = body.offset;
          if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0) {
            throw new HttpError(400, tr('offset precisa ser um inteiro ≥ 0'));
          }
          if (typeof body.bytes !== 'string') throw new HttpError(400, tr('bytes precisa ser texto em base64'));
          const size = store.append(machine, body.path, offset, Buffer.from(body.bytes, 'base64'));
          sendJson(res, 200, { ok: true, size });
        })
        .catch(fail);
      return;
    }

    req.resume();
    sendJson(res, 404, { error: tr('rota não encontrada') });
  };
}
```

Se `errMsg` não for exportado de `server/log.ts` com esse nome, olhar o arquivo (`grep -n "export" server/log.ts`) e usar o helper equivalente; não criar um novo.

- [ ] **Passo 4: Rodar e ver passar**

Run: `npx vitest run server/mirror/http.test.ts && npm run typecheck`
Expected: PASS (5 testes).

- [ ] **Passo 5: Commit**

```bash
git add server/mirror/http.ts server/mirror/http.test.ts
git commit -m "feat(mirror): rotas /api/mirror/state, append e delete" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Tarefa 5: Portão de máquinas na porta remota (`server/http/remote.ts`)

Hoje o `createRemoteGate` só conhece o cookie de login. Passa a aceitar também `Authorization: Bearer máquina:segredo` em rotas permitidas (`machines.allows(path)`), identificar a máquina (com o freio anti-chute já existente) e entregar a requisição para `machines.handle`.

**Files:**
- Modify: `server/http/remote.ts` (interface `RemoteGateDeps`, `createRemoteGate`, novos exports `MachineGate`, `machineOf`)
- Test: `server/mirror/gate.test.ts`

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// server/mirror/gate.test.ts
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { sendJson } from '../http/app';
import { createRemoteGate, isRemoteRequest, LoginThrottle, machineOf, RemoteSessions, type MachineGate } from '../http/remote';
import { hashPassword, parsePasswordHash } from '../remote/password';
import { setQuiet } from '../log';

setQuiet(true);

const SECRET = Buffer.alloc(32, 7);
const HASH_TEXT = await hashPassword('senha-do-painel', 10);
const CFG = { user: 'ana', passwordHash: parsePasswordHash(HASH_TEXT)!, passwordHashText: HASH_TEXT };

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

async function start() {
  const seen: string[] = [];
  const machines: MachineGate = {
    identify: async (h) => (h === 'Bearer rafael:segredo-certo' ? 'rafael' : undefined),
    allows: (path) => path.startsWith('/api/mirror/'),
    handle: (req, res) => {
      seen.push(`${isRemoteRequest(req)}:${machineOf(req)}`);
      req.resume();
      sendJson(res, 200, { machine: machineOf(req) });
    },
  };
  const gate = createRemoteGate({
    config: CFG,
    sessions: new RemoteSessions(SECRET, CFG),
    secure: false,
    throttle: new LoginThrottle(),
    machines,
  });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (gate(req, res, url)) return;
    req.resume();
    sendJson(res, 200, { passed: true });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  cleanups.push(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (path: string, auth?: string) => fetch(base + path, { headers: auth ? { Authorization: auth } : {}, redirect: 'manual' });
  return { get, seen };
}

describe('portão de máquinas', () => {
  it('GAT-01 token válido em rota permitida entra como remota e com a máquina marcada', async () => {
    const { get, seen } = await start();
    const r = await get('/api/mirror/state', 'Bearer rafael:segredo-certo');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ machine: 'rafael' });
    expect(seen).toEqual(['true:rafael']);
  });

  it('GAT-02 token inválido dá 401 e sem token a rota cai no login normal', async () => {
    const { get, seen } = await start();
    const bad = await get('/api/mirror/state', 'Bearer rafael:errado');
    expect(bad.status).toBe(401);
    expect(((await bad.json()) as { error: string }).error).toMatch(/máquina/);
    const none = await get('/api/mirror/state');
    expect(none.status).toBe(401);
    expect(((await none.json()) as { error: string }).error).toMatch(/login/);
    expect(seen).toEqual([]);
  });

  it('GAT-03 token em rota não permitida é ignorado (cai no login) e muitas falhas dão 429', async () => {
    const { get } = await start();
    const other = await get('/api/state', 'Bearer rafael:segredo-certo');
    expect(other.status).toBe(401);
    let last = 0;
    for (let i = 0; i < 8; i++) last = (await get('/api/mirror/state', 'Bearer rafael:errado')).status;
    expect(last).toBe(429);
  });
});
```

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run server/mirror/gate.test.ts`
Expected: FAIL (`machineOf` não exportado / `machines` não existe em `RemoteGateDeps`).

- [ ] **Passo 3: Implementar em `server/http/remote.ts`**

(a) Logo depois de `const remoteRequests = new WeakSet<IncomingMessage>();` (perto da linha 416) e da função `isRemoteRequest`, acrescentar:

```ts
/** Requisições autenticadas por token de máquina (Mensageiro de um Mac) → nome da máquina. */
const machineRequests = new WeakMap<IncomingMessage, string>();

/** Nome da máquina que fez a requisição (só para requisições que entraram por token de máquina). */
export function machineOf(req: IncomingMessage): string | undefined {
  return machineRequests.get(req);
}

/** Como a porta remota trata máquinas (Mensageiros): quem identifica, em que rotas e quem atende. */
export interface MachineGate {
  /** Cabeçalho Authorization → nome da máquina, ou undefined se inválido. */
  identify(authorization: string | undefined): Promise<string | undefined>;
  /** Rotas em que um token de máquina vale (fora delas o cabeçalho é ignorado). */
  allows(path: string): boolean;
  /** Atende a requisição já identificada (normalmente guard → api → fallback). */
  handle(req: IncomingMessage, res: ServerResponse, url: URL): void;
}
```

(b) Em `RemoteGateDeps`, acrescentar o campo:

```ts
  /** Tokens de máquina (HABBLAUD_MIRROR_TOKENS): ausente = nenhum Bearer é aceito. */
  machines?: MachineGate;
```

(c) Dentro de `createRemoteGate`, logo depois da linha `const authed = deps.sessions.verify(readCookie(req.headers.cookie, COOKIE));` e ANTES de `if (path === '/api/remote/login')`, inserir:

```ts
    // Máquinas (Mensageiro de cada Mac): token no Authorization, só nas rotas que `allows` liberar. Passa pelo mesmo
    // freio do login para que um token chutado não possa ser testado à vontade.
    const authorization = req.headers.authorization;
    if (deps.machines && authorization && deps.machines.allows(path)) {
      const machines = deps.machines;
      const source = clientSource(req.socket.remoteAddress, req.headers['x-forwarded-for'], trusted);
      if (throttle.retryAfter(source) > 0 || !throttle.begin(source)) {
        req.resume();
        const wait = Math.max(1, throttle.retryAfter(source));
        sendJson(res, 429, { error: tr('Muitas tentativas. Tente de novo em {0} s.', [wait]) }, { 'Retry-After': String(wait) });
        return true;
      }
      machines
        .identify(authorization)
        .then((name) => {
          throttle.end(source, !!name);
          if (!name) {
            req.resume();
            sendJson(res, 401, { error: tr('token de máquina inválido') });
            return;
          }
          remoteRequests.add(req);
          machineRequests.set(req, name);
          machines.handle(req, res, url);
        })
        .catch((err: unknown) => {
          throttle.end(source, false);
          log.warn(tr('Erro ao identificar máquina: {0}', [String(err)]));
          if (!res.headersSent) sendJson(res, 500, { error: tr('erro interno') });
        });
      return true;
    }
```

- [ ] **Passo 4: Rodar e ver passar**

Run: `npx vitest run server/mirror/gate.test.ts server/http/remote.test.ts && npm run typecheck`
Expected: PASS em todos (o `remote.test.ts` existente continua verde: sem `machines`, nada muda).

- [ ] **Passo 5: Commit**

```bash
git add server/http/remote.ts server/mirror/gate.test.ts
git commit -m "feat(remote): portão de máquinas (Authorization: Bearer maquina:segredo) na porta remota" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Tarefa 6: O app reconhece máquinas e expõe `/api/mirror*` (`server/http/app.ts`)

**Files:**
- Modify: `server/http/app.ts` (`ApiDeps.remote`, novo `ApiDeps.mirror`, bloco das rotas locais, nova rota `/api/mirror*`)
- Test: `server/mirror/app.test.ts` (integração guard → gate → api)

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// server/mirror/app.test.ts
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountsService } from '../accounts/service';
import { createApiHandler, sendJson } from '../http/app';
import { createRequestGuard } from '../http/guard';
import { createRemoteGate, isRemoteRequest, LoginThrottle, machineOf, RemoteSessions } from '../http/remote';
import { setQuiet } from '../log';
import { NameStore } from '../model/names';
import { Office } from '../model/office';
import { hashPassword, parsePasswordHash } from '../remote/password';
import { Hub } from '../http/sse';
import { tempDir } from '../test/fixtures';
import { createMirrorRoutes, isMirrorPath } from './http';
import { MirrorStore } from './store';
import { MachineAuth, parseMirrorTokens } from './tokens';

setQuiet(true);

const SECRET = Buffer.alloc(32, 7);
const HASH_TEXT = await hashPassword('senha-do-painel', 10);
const CFG = { user: 'ana', passwordHash: parsePasswordHash(HASH_TEXT)!, passwordHashText: HASH_TEXT };
const MACHINE_HASH = await hashPassword('segredo-rafael-1', 10);

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

async function start(withMirror = true) {
  const t = tempDir();
  cleanups.push(t.cleanup);
  const store = new MirrorStore({ root: join(t.dir, 'maquinas'), usageDir: join(t.dir, 'usage') });
  store.ensure(['rafael']);
  const accounts = new AccountsService({ dirs: [t.dir], home: t.dir, env: {}, onChange: () => {} });
  const office = new Office({
    names: new NameStore(null),
    version: '0.0.0-test',
    startedAt: Date.now(),
    accounts: (s) => accounts.list(s),
    sources: () => [],
    accountName: () => undefined,
  });
  const hub = new Hub(office, { throttleMs: 10 });
  hub.start();
  cleanups.push(() => hub.stop());
  const api = createApiHandler({
    office,
    hub,
    accounts,
    sources: () => [],
    version: '0.0.0-test',
    inDocker: true,
    mirror: withMirror ? createMirrorRoutes(store) : undefined,
    remote: { is: isRemoteRequest, allows: () => false, machine: machineOf },
  });
  const guard = createRequestGuard();
  const machineAuth = new MachineAuth(parseMirrorTokens(`rafael:${MACHINE_HASH}`).machines);
  const gate = createRemoteGate({
    config: CFG,
    sessions: new RemoteSessions(SECRET, CFG),
    secure: false,
    throttle: new LoginThrottle(),
    machines: {
      identify: (h) => machineAuth.identify(h),
      allows: isMirrorPath,
      handle: (req, res, url) => {
        if (!api(req, res, url)) {
          req.resume();
          sendJson(res, 404, { error: 'nada' });
        }
      },
    },
  });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (guard(req, res)) return;
    if (gate(req, res, url)) return;
    if (!api(req, res, url)) {
      req.resume();
      sendJson(res, 404, { error: 'nada' });
    }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  cleanups.push(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const AUTH = 'Bearer rafael:segredo-rafael-1';
  const post = (path: string, body: unknown, auth: string | undefined = AUTH) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) },
      body: JSON.stringify(body),
    });
  return { base, post, store, AUTH };
}

const SESS = '.claude/projects/-Users-x/s1.jsonl';

describe('espelho de ponta a ponta', () => {
  it('APP-01 Mensageiro autenticado grava e lê o estado; o arquivo cai na pasta da máquina', async () => {
    const { base, post, store, AUTH } = await start();
    const r = await post('/api/mirror/append', { path: SESS, offset: 0, bytes: Buffer.from('oi\n').toString('base64') });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, size: 3 });
    const st = await fetch(`${base}/api/mirror/state`, { headers: { Authorization: AUTH } });
    expect(((await st.json()) as { files: Record<string, number> }).files).toEqual({ [SESS]: 3 });
    expect(store.state('rafael').files[SESS]).toBe(3);
  });

  it('APP-02 sem token: 401; token errado: 401; token de máquina NÃO abre o resto da API', async () => {
    const { base, post, AUTH } = await start();
    expect((await post('/api/mirror/append', { path: SESS, offset: 0, bytes: 'YQ==' }, undefined)).status).toBe(401);
    expect((await post('/api/mirror/append', { path: SESS, offset: 0, bytes: 'YQ==' }, 'Bearer rafael:nope')).status).toBe(401);
    // /api/state não está em isMirrorPath: o Bearer é ignorado e a rota exige o login do painel
    expect((await fetch(`${base}/api/state`, { headers: { Authorization: AUTH } })).status).toBe(401);
  });

  it('APP-03 com o espelho desligado, /api/mirror/* responde 404 explicando', async () => {
    const { base, AUTH } = await start(false);
    const r = await fetch(`${base}/api/mirror/state`, { headers: { Authorization: AUTH } });
    expect(r.status).toBe(404);
    expect(((await r.json()) as { error: string }).error).toMatch(/HABBLAUD_MIRROR_TOKENS/);
  });
});
```

Se `Hub` não tiver `stop()`, olhar `server/stream/hub.ts` e usar o método de encerrar que existir (ou omitir o cleanup se o hub não segurar timers). Se o construtor de `Office` exigir mais campos do que os listados, copiar a montagem de `server/http/remote.test.ts` (função `start`), que já cria `AccountsService`, `Office` e `Hub` de forma válida.

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run server/mirror/app.test.ts`
Expected: FAIL (erro de tipo em `mirror`/`machine` ou APP-01 recebendo 404).

- [ ] **Passo 3: Implementar em `server/http/app.ts`**

(a) Na interface `ApiDeps`, trocar o campo `remote?` por:

```ts
  remote?: {
    is(req: IncomingMessage): boolean;
    allows(feature: RemoteFeature): boolean;
    /** Nome da máquina quando a requisição entrou por token de máquina (Mensageiro); ausente nas demais. */
    machine?(req: IncomingMessage): string | undefined;
  };
  /**
   * Rotas do espelho de máquinas (/api/mirror/*, server/mirror/http.ts). Ausente = HABBLAUD_MIRROR_TOKENS vazio: 404.
   * Só requisições identificadas como máquina chegam nelas.
   */
  mirror?: (req: IncomingMessage, res: ServerResponse, path: string, machine: string) => void;
```

(b) Em `createApiHandler`, logo depois de `const isRemote = ...`, acrescentar:

```ts
  const machineName = (req: IncomingMessage): string | undefined => deps.remote?.machine?.(req);
```

(c) Trocar o bloco das rotas locais por (máquina identificada não é barrada aqui; a Fase 2 usa isso para os hooks):

```ts
    if (isRemote(req) && isLocalOnlyPath(path) && !machineName(req)) {
      req.resume();
      sendJson(res, 403, { error: tr('rota só do próprio computador (hooks, plugins e o auxiliar do host)') });
      return true;
    }
    if (path === '/api/mirror' || path.startsWith('/api/mirror/')) {
      if (!deps.mirror) {
        req.resume();
        sendJson(res, 404, { error: tr('espelho de máquinas desligado (HABBLAUD_MIRROR_TOKENS)') });
        return true;
      }
      const machine = machineName(req);
      if (!machine) {
        req.resume();
        sendJson(res, 401, { error: tr('só máquinas com token (Authorization: Bearer nome:segredo)') });
        return true;
      }
      deps.mirror(req, res, path, machine);
      return true;
    }
```

Atenção: na Fase 1 `isLocalOnlyPath` continua barrando `/api/permissions` etc. para máquinas que NÃO passaram pelo portão (o portão só libera `isMirrorPath`), então nada muda de comportamento para quem já usa a porta remota.

- [ ] **Passo 4: Rodar e ver passar**

Run: `npx vitest run server/mirror/ && npm run typecheck && npm test`
Expected: PASS em tudo.

- [ ] **Passo 5: Commit**

```bash
git add server/http/app.ts server/mirror/app.test.ts
git commit -m "feat(app): rotas /api/mirror/* só para máquinas identificadas pelo portão remoto" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Tarefa 7: Login multiusuário no painel (`HABBLAUD_REMOTE_USERS`)

Hoje a porta remota tem um único usuário (`HABBLAUD_REMOTE_USER` + `HABBLAUD_REMOTE_PASSWORD_HASH`). Passa a aceitar `HABBLAUD_REMOTE_USERS=rafael:hash,gabriel:hash`, mantendo o legado. O token de sessão vira `v2.<usuário>.<expira>.<assinatura>` (Desvio 3).

**Files:**
- Modify: `server/http/remote.ts` (`RemoteConfig`, `parseRemoteConfig`, `RemoteSessions`, login no `createRemoteGate`)
- Modify: `server/http/remote.test.ts` linha 86 (token `v2`)
- Test: `server/http/remote-users.test.ts`

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// server/http/remote-users.test.ts
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { setQuiet } from '../log';
import { hashPassword, parsePasswordHash } from '../remote/password';
import { sendJson } from './app';
import { createRemoteGate, LoginThrottle, parseRemoteConfig, parseRemoteUsers, RemoteSessions, SESSION_MS } from './remote';

setQuiet(true);

const SECRET = Buffer.alloc(32, 7);
const HASH_R = await hashPassword('senha-do-rafael', 10);
const HASH_G = await hashPassword('senha-do-gabriel', 10);
const HASH_L = await hashPassword('senha-legada', 10);
const ENV_BASE = { HABBLAUD_REMOTE_INSECURE_HTTP: '1' };

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

describe('parseRemoteUsers', () => {
  it('USR-01 lê usuario:hash,usuario:hash e aponta entradas inválidas', () => {
    const ok = parseRemoteUsers(`rafael:${HASH_R}, gabriel:${HASH_G}`);
    expect([...ok.users.keys()]).toEqual(['rafael', 'gabriel']);
    expect(ok.users.get('rafael')?.passwordHashText).toBe(HASH_R);
    expect(ok.invalid).toEqual([]);
    const bad = parseRemoteUsers(`rafael:${HASH_R},rafael:${HASH_G},x y:${HASH_G},semhash,ok:lixo`);
    expect([...bad.users.keys()]).toEqual(['rafael']);
    expect(bad.invalid).toEqual(['rafael', 'x y', 'semhash', 'ok']);
  });
});

describe('parseRemoteConfig com vários usuários', () => {
  it('USR-02 só HABBLAUD_REMOTE_USERS liga o acesso; o primeiro vira o "user" legado', () => {
    const r = parseRemoteConfig({ ...ENV_BASE, HABBLAUD_REMOTE_USERS: `rafael:${HASH_R},gabriel:${HASH_G}` }, false, () => false);
    expect(r.warning).toBeUndefined();
    expect(r.config?.user).toBe('rafael');
    expect(r.config?.passwordHashText).toBe(HASH_R);
    expect([...r.config!.users.keys()]).toEqual(['rafael', 'gabriel']);
  });

  it('USR-03 legado + USERS se somam (legado primeiro); entrada inválida desliga com aviso', () => {
    const r = parseRemoteConfig(
      { ...ENV_BASE, HABBLAUD_REMOTE_USER: 'ana', HABBLAUD_REMOTE_PASSWORD_HASH: HASH_L, HABBLAUD_REMOTE_USERS: `gabriel:${HASH_G}` },
      false,
      () => false,
    );
    expect([...r.config!.users.keys()]).toEqual(['ana', 'gabriel']);
    expect(r.config?.user).toBe('ana');
    const bad = parseRemoteConfig({ ...ENV_BASE, HABBLAUD_REMOTE_USERS: 'Rafael Lu:x' }, false, () => false);
    expect(bad.config).toBeUndefined();
    expect(bad.warning).toMatch(/HABBLAUD_REMOTE_USERS/);
    const legacyOnly = parseRemoteConfig({ ...ENV_BASE, HABBLAUD_REMOTE_USER: 'ana', HABBLAUD_REMOTE_PASSWORD_HASH: HASH_L }, false, () => false);
    expect([...legacyOnly.config!.users.keys()]).toEqual(['ana']);
  });
});

describe('RemoteSessions v2', () => {
  const users = new Map([
    ['rafael', { passwordHash: parsePasswordHash(HASH_R)!, passwordHashText: HASH_R }],
    ['gabriel', { passwordHash: parsePasswordHash(HASH_G)!, passwordHashText: HASH_G }],
  ]);
  const cfg = { user: 'rafael', passwordHashText: HASH_R, users };

  it('USR-04 emite por usuário, verifica e diz de quem é o token', () => {
    let now = 1_800_000_000_000;
    const s = new RemoteSessions(SECRET, cfg, () => now);
    const { token } = s.issue('gabriel');
    expect(token.startsWith('v2.gabriel.')).toBe(true);
    expect(s.verify(token)).toBe(true);
    expect(s.user(token)).toBe('gabriel');
    expect(s.user(s.issue().token)).toBe('rafael'); // padrão = cfg.user
    // trocar o nome no token invalida a assinatura
    expect(s.verify(token.replace('v2.gabriel.', 'v2.rafael.'))).toBe(false);
    // mudar o hash de um usuário derruba só as sessões dele
    const users2 = new Map(users);
    users2.set('gabriel', { passwordHash: parsePasswordHash(HASH_L)!, passwordHashText: HASH_L });
    const s2 = new RemoteSessions(SECRET, { ...cfg, users: users2 }, () => now);
    expect(s2.verify(token)).toBe(false);
    expect(s2.verify(s.issue('rafael').token)).toBe(true);
    expect(() => s.issue('ninguem')).toThrow();
    expect(s.verify('v1.1900000000000.' + 'A'.repeat(43))).toBe(false);
    now += SESSION_MS + 1;
    expect(s.verify(token)).toBe(false);
  });

  it('USR-05 sem `users` funciona como antes (um usuário, token v2 com o nome dele)', () => {
    const s = new RemoteSessions(SECRET, { user: 'ana', passwordHashText: HASH_L });
    const { token } = s.issue();
    expect(token.startsWith('v2.ana.')).toBe(true);
    expect(s.verify(token)).toBe(true);
    s.revoke(token);
    expect(s.verify(token)).toBe(false);
  });
});

describe('login com vários usuários', () => {
  async function start() {
    const users = new Map([
      ['rafael', { passwordHash: parsePasswordHash(HASH_R)!, passwordHashText: HASH_R }],
      ['gabriel', { passwordHash: parsePasswordHash(HASH_G)!, passwordHashText: HASH_G }],
    ]);
    const cfg = { user: 'rafael', passwordHash: users.get('rafael')!.passwordHash, passwordHashText: HASH_R, users };
    const gate = createRemoteGate({ config: cfg, sessions: new RemoteSessions(SECRET, cfg), secure: false, throttle: new LoginThrottle() });
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (gate(req, res, url)) return;
      req.resume();
      sendJson(res, 200, { passed: true });
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    cleanups.push(() => server.close());
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const login = (user: string, password: string) =>
      fetch(`${base}/api/remote/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user, password }) });
    return { base, login };
  }

  it('USR-06 cada usuário entra com a própria senha; senha trocada ou usuário desconhecido dá 401', async () => {
    const { base, login } = await start();
    const g = await login('gabriel', 'senha-do-gabriel');
    expect(g.status).toBe(200);
    const cookie = g.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/habblaud_remote=v2\.gabriel\./);
    const authed = await fetch(`${base}/api/state`, { headers: { Cookie: cookie.split(';')[0] } });
    expect(authed.status).toBe(200);
    expect((await login('rafael', 'senha-do-rafael')).status).toBe(200);
    expect((await login('gabriel', 'senha-do-rafael')).status).toBe(401);
    expect((await login('ninguem', 'senha-do-rafael')).status).toBe(401);
    expect((await login(' rafael ', 'senha-do-rafael')).status).toBe(200); // espaços em volta são ignorados
  });
});
```

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run server/http/remote-users.test.ts`
Expected: FAIL (`parseRemoteUsers` não exportado).

- [ ] **Passo 3: Implementar em `server/http/remote.ts`**

(a) Em `RemoteConfig`, acrescentar depois de `passwordHashText: string;`:

```ts
  /** Todos os logins do painel (HABBLAUD_REMOTE_USERS mais o legado HABBLAUD_REMOTE_USER). `user` é o primeiro deles. */
  users: ReadonlyMap<string, RemoteUser>;
```

e antes da interface `RemoteConfig`:

```ts
export interface RemoteUser {
  passwordHash: PasswordHash;
  /** Texto do hash como veio do ambiente (entra na chave das sessões desse usuário). */
  passwordHashText: string;
}

const USER_RE = /^[A-Za-z0-9_.-]{1,32}$/;

/** HABBLAUD_REMOTE_USERS="usuario:hash,usuario:hash". O nome vai até o PRIMEIRO ":" (o hash também tem ":"). */
export function parseRemoteUsers(raw: string | undefined): { users: Map<string, RemoteUser>; invalid: string[] } {
  const users = new Map<string, RemoteUser>();
  const invalid: string[] = [];
  for (const part of (raw ?? '').split(',')) {
    const entry = part.trim();
    if (!entry) continue;
    const i = entry.indexOf(':');
    const name = i < 0 ? entry : entry.slice(0, i).trim();
    const text = i < 0 ? '' : entry.slice(i + 1).trim();
    const passwordHash = parsePasswordHash(text);
    if (!USER_RE.test(name) || !passwordHash || users.has(name)) {
      invalid.push(name);
      continue;
    }
    users.set(name, { passwordHash, passwordHashText: text });
  }
  return { users, invalid };
}
```

(b) Reescrever `parseRemoteConfig` assim (o miolo de TLS/porta/host/proxy não muda):

```ts
export function parseRemoteConfig(
  env: NodeJS.ProcessEnv,
  inDocker: boolean,
  exists: (path: string) => boolean = existsSync,
): { config?: RemoteConfig; warning?: string } {
  const user = env.HABBLAUD_REMOTE_USER?.trim() ?? '';
  const hashText = env.HABBLAUD_REMOTE_PASSWORD_HASH?.trim() ?? '';
  const plain = env.HABBLAUD_REMOTE_PASSWORD ?? '';
  const usersRaw = env.HABBLAUD_REMOTE_USERS?.trim() ?? '';
  if (!user && !hashText && !plain && !usersRaw) return {};
  if (plain && !hashText && !usersRaw) return { warning: tr('acesso remoto desligado: senha em texto puro (HABBLAUD_REMOTE_PASSWORD) não é aceita; rode npm run remote:setup') };
  const users = new Map<string, RemoteUser>();
  if (user || hashText) {
    if (!user || !hashText) return { warning: tr('acesso remoto desligado: faltam HABBLAUD_REMOTE_USER e HABBLAUD_REMOTE_PASSWORD_HASH; rode npm run remote:setup') };
    const passwordHash = parsePasswordHash(hashText);
    if (!passwordHash) return { warning: tr('acesso remoto desligado: HABBLAUD_REMOTE_PASSWORD_HASH inválido; rode npm run remote:setup') };
    users.set(user, { passwordHash, passwordHashText: hashText });
  }
  if (usersRaw) {
    const parsed = parseRemoteUsers(usersRaw);
    if (parsed.invalid.length) {
      return { warning: tr('acesso remoto desligado: HABBLAUD_REMOTE_USERS com entrada inválida ({0}); formato usuario:hash,usuario:hash', [parsed.invalid.join(', ')]) };
    }
    for (const [name, u] of parsed.users) if (!users.has(name)) users.set(name, u);
  }
  const first = users.entries().next().value;
  if (!first) return { warning: tr('acesso remoto desligado: nenhum usuário válido; rode npm run remote:setup') };
  const dir = defaultTlsDir(env, inDocker);
  const tls: RemoteTls = { dir, keyFile: join(dir, 'server.key'), certFile: join(dir, 'server.crt'), caFile: join(dir, 'ca.crt') };
  const hasTls = exists(tls.keyFile) && exists(tls.certFile);
  const insecure = truthy(env.HABBLAUD_REMOTE_INSECURE_HTTP);
  if (!hasTls && !insecure) return { warning: tr('acesso remoto desligado: sem certificado em {0} (HTTPS é obrigatório); rode npm run remote:setup', [dir]) };
  const rawPort = Number.parseInt(env.HABBLAUD_REMOTE_PORT ?? '', 10);
  const port = inDocker ? DEFAULT_REMOTE_PORT : Number.isInteger(rawPort) && rawPort > 0 && rawPort < 65536 ? rawPort : DEFAULT_REMOTE_PORT;
  const host = inDocker ? '0.0.0.0' : env.HABBLAUD_REMOTE_HOST?.trim() || '0.0.0.0';
  const trust = parseTrustProxy(env.HABBLAUD_REMOTE_TRUST_PROXY);
  return {
    config: {
      port,
      host,
      user: first[0],
      passwordHash: first[1].passwordHash,
      passwordHashText: first[1].passwordHashText,
      users,
      allow: parseAllow(env.HABBLAUD_REMOTE_ALLOW),
      trustProxy: trust.ips,
      trustProxyInvalid: trust.invalid,
      tls: hasTls ? tls : undefined,
    },
  };
}
```

(c) `RemoteSessions`: uma chave por usuário e token `v2`. Substituir a classe inteira por:

```ts
export class RemoteSessions {
  /** usuário -> chave HMAC (muda quando o hash da senha dele muda: as sessões dele caem, as dos outros não). */
  private readonly keys = new Map<string, Buffer>();
  private readonly defaultUser: string;
  /** Assinatura -> validade dos tokens encerrados por "Sair" antes de vencer (o cookie apagado não basta: uma cópia valeria até expirar). */
  private readonly revoked = new Map<string, number>();
  /** Tokens emitidos antes disto não valem (a lista de encerrados estava ilegível ao subir). */
  private notBefore = 0;

  constructor(
    secret: Buffer,
    cfg: Pick<RemoteConfig, 'user' | 'passwordHashText'> & { users?: ReadonlyMap<string, { passwordHashText: string }> },
    private readonly now: () => number = Date.now,
    /** Onde a lista de tokens encerrados sobrevive a reinícios (ausente = só em memória). */
    private readonly revokedFile?: string,
  ) {
    const users: Array<[string, string]> = cfg.users
      ? [...cfg.users].map(([name, u]) => [name, u.passwordHashText])
      : [[cfg.user, cfg.passwordHashText]];
    for (const [name, hashText] of users) {
      this.keys.set(name, createHmac('sha256', secret).update(`${name}\0${hashText}`, 'utf8').digest());
    }
    this.defaultUser = cfg.user;
    this.loadRevoked();
  }

  private sign(user: string, payload: string): string | undefined {
    const key = this.keys.get(user);
    if (!key) return undefined;
    return createHmac('sha256', key).update(payload, 'utf8').digest('base64url');
  }

  issue(user: string = this.defaultUser): { token: string; maxAgeS: number } {
    const exp = this.now() + SESSION_MS;
    const payload = `v2.${user}.${exp}`;
    const sig = this.sign(user, payload);
    if (!sig) throw new Error(tr('usuário desconhecido: {0}', [user]));
    return { token: `${payload}.${sig}`, maxAgeS: Math.floor(SESSION_MS / 1000) };
  }

  /** De quem é este token (undefined = inválido, vencido ou encerrado). */
  user(token: string | undefined): string | undefined {
    const parsed = this.parse(token);
    if (!parsed || parsed.exp - SESSION_MS < this.notBefore || this.revoked.has(parsed.sig)) return undefined;
    return parsed.user;
  }

  verify(token: string | undefined): boolean {
    return this.user(token) !== undefined;
  }

  /** Encerra este token (botão "Sair"); token inválido ou vencido não muda nada. */
  revoke(token: string | undefined): void {
    const parsed = this.parse(token);
    if (!parsed) return;
    const now = this.now();
    for (const [sig, exp] of this.revoked) if (exp <= now) this.revoked.delete(sig);
    this.revoked.set(parsed.sig, parsed.exp);
    this.saveRevoked();
  }

  private parse(token: string | undefined): { user: string; exp: number; sig: string } | undefined {
    if (!token) return undefined;
    const m = /^v2\.([A-Za-z0-9_.-]{1,32})\.(\d{10,16})\.([A-Za-z0-9_-]{43})$/.exec(token);
    if (!m) return undefined;
    const exp = Number(m[2]);
    if (exp <= this.now()) return undefined;
    const sig = this.sign(m[1], `v2.${m[1]}.${m[2]}`);
    if (!sig) return undefined;
    const expected = Buffer.from(sig);
    const got = Buffer.from(m[3]);
    return expected.length === got.length && timingSafeEqual(expected, got) ? { user: m[1], exp, sig: m[3] } : undefined;
  }

  // loadRevoked() e saveRevoked() ficam exatamente como estão hoje.
}
```

(d) Login no `createRemoteGate`. `RemoteGateDeps.config` passa a:

```ts
  config: Pick<RemoteConfig, 'user' | 'passwordHash'> & { users?: ReadonlyMap<string, { passwordHash: PasswordHash }> };
```

Logo depois de `const caAvailable = ...`, acrescentar:

```ts
  const users: ReadonlyMap<string, { passwordHash: PasswordHash }> =
    deps.config.users ?? new Map([[deps.config.user, { passwordHash: deps.config.passwordHash }]]);
  // Hash de mentira para usuário desconhecido: o scrypt roda do mesmo jeito (sem atalho que denuncie o nome).
  const DUMMY_HASH: PasswordHash = { logN: 15, r: 8, p: 1, salt: Buffer.alloc(16, 1), hash: Buffer.alloc(32, 2) };
```

E no trecho da senha (dentro do `.then(async (raw) => {...})`), trocar as três linhas de `okPassword`/`okUser`/`issue()` por:

```ts
          const name = user.trim();
          const entry = users.get(name);
          const okPassword = await verify(password, entry?.passwordHash ?? DUMMY_HASH);
          if (!entry || !okPassword) return sendJson(res, 401, { error: tr('Usuário ou senha incorretos.') });
          ok = true;
          const { token, maxAgeS } = deps.sessions.issue(name);
```

Se `safeEqual` ficar sem uso dentro de `remote.ts`, mantê-lo exportado (outros testes podem usá-lo); se o lint reclamar de import não usado, só remover o uso, não a função.

(e) Em `server/http/remote.test.ts`, linha 86, trocar:

```ts
    expect(sessions.verify(token.replace(/^v1\.\d+/, `v1.${now + SESSION_MS * 2}`))).toBe(false);
```
por
```ts
    expect(sessions.verify(token.replace(/^v2\.ana\.\d+/, `v2.ana.${now + SESSION_MS * 2}`))).toBe(false);
```

Se outro teste de `remote.test.ts` quebrar por causa do prefixo `v1`, ajustar só a expectativa para `v2.ana.` (a linha 291 com `readCookie('a=1; habblaud_remote=v1.x.y; b=2', COOKIE)` NÃO muda: é só leitura de cookie).

- [ ] **Passo 4: Rodar e ver passar**

Run: `npx vitest run server/http/ server/mirror/ && npm run typecheck`
Expected: PASS em tudo. Se `server/config.test.ts` ou outro teste montar um `RemoteConfig` literal, acrescentar `users: new Map([[cfg.user, {passwordHash, passwordHashText}]])` nele.

- [ ] **Passo 5: Commit**

```bash
git add server/http/remote.ts server/http/remote.test.ts server/http/remote-users.test.ts
git commit -m "feat(remote): vários logins no painel (HABBLAUD_REMOTE_USERS) e token de sessão v2 por usuário" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Tarefa 8: O watcher entende pastas espelho (`server/sources/watcher.ts`)

Para uma pasta espelho, o PID do registro é de outra máquina: não dá para checar. E se o Mensageiro parou de dar sinal há mais de 10 min, a fonte aparece com erro e sem sessões (em vez de agentes fantasmas).

**Files:**
- Modify: `server/sources/watcher.ts` (`WatcherOptions.mirror`, `poll()`)
- Test: `server/sources/watcher-mirror.test.ts`

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// server/sources/watcher-mirror.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountsService } from '../accounts/service';
import { setQuiet } from '../log';
import { NameStore } from '../model/names';
import { Office } from '../model/office';
import { tempDir, writeLines } from '../test/fixtures';
import { ClaudeWatcher, encodeCwd } from './watcher';

setQuiet(true);

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

function claudeDir(base: string) {
  mkdirSync(join(base, 'sessions'), { recursive: true });
  mkdirSync(join(base, 'projects'), { recursive: true });
  return base;
}

function session(dir: string, pid: number, sessionId: string, cwd: string, clock: number) {
  writeFileSync(join(dir, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId, cwd, startedAt: clock - 60_000, kind: 'interactive', status: 'busy' }));
  writeLines(join(dir, 'projects', encodeCwd(cwd), `${sessionId}.jsonl`), [
    JSON.stringify({ type: 'user', timestamp: new Date(clock - 30_000).toISOString(), message: { role: 'user', content: 'oi' } }),
  ]);
}

function setup() {
  const tmp = tempDir();
  cleanups.push(tmp.cleanup);
  const home = tmp.dir;
  const localDir = claudeDir(join(home, '.claude'));
  const mirrorDir = claudeDir(join(home, 'maquinas', 'gabriel', '.claude'));
  let clock = Date.now();
  const now = () => clock;
  const late: { office?: Office } = {};
  const accounts = new AccountsService({ dirs: [localDir, mirrorDir], home, env: {}, now, onChange: () => late.office?.markDirty() });
  const office = new Office({ names: new NameStore(null), version: 'teste', startedAt: clock, accounts: (s) => accounts.list(s), sources: () => [], accountName: () => undefined, now });
  late.office = office;
  let online = true;
  const watcher = new ClaudeWatcher({
    accounts,
    office,
    inDocker: false,
    now,
    watch: false,
    isAlive: () => false, // nenhum PID local está vivo
    mirror: { is: (dir) => dir === mirrorDir, online: () => online },
  });
  return { localDir, mirrorDir, watcher, office, now, setOnline: (v: boolean) => { online = v; }, advance: (ms: number) => { clock += ms; } };
}

describe('watcher com pastas espelho', () => {
  it('WMR-01 sessão da pasta espelho aparece mesmo sem PID vivo; da pasta local, não', () => {
    const { localDir, mirrorDir, watcher, office, now } = setup();
    session(localDir, 111, 'aaaaaaaa-0000-4000-8000-000000000001', '/Users/rafael/resulta', now());
    session(mirrorDir, 222, 'bbbbbbbb-0000-4000-8000-000000000002', '/Users/gabriel/ultrafit', now());
    watcher.poll(true);
    const snap = office.commit().snapshot;
    const agents = snap.agents.filter((a) => a.kind === 'main');
    expect(agents.map((a) => snap.rooms.find((r) => r.id === a.roomId)?.path)).toEqual(['/Users/gabriel/ultrafit']);
    const mirrorSource = watcher.sources().find((s) => s.path.includes('maquinas'));
    expect(mirrorSource?.ok).toBe(true);
    expect(mirrorSource?.sessions).toBe(1);
    expect(mirrorSource?.error).toBeUndefined();
  });

  it('WMR-02 máquina sem contato há mais de 10 min: fonte com erro e sem sessões', () => {
    const { mirrorDir, watcher, office, now, setOnline } = setup();
    session(mirrorDir, 222, 'bbbbbbbb-0000-4000-8000-000000000002', '/Users/gabriel/ultrafit', now());
    watcher.poll(true);
    expect(office.commit().snapshot.agents.filter((a) => a.kind === 'main')).toHaveLength(1);
    setOnline(false);
    watcher.poll();
    const mirrorSource = watcher.sources().find((s) => s.path.includes('maquinas'));
    expect(mirrorSource?.sessions).toBe(0);
    expect(mirrorSource?.error).toMatch(/10 min/);
    setOnline(true);
    watcher.poll();
    expect(watcher.sources().find((s) => s.path.includes('maquinas'))?.sessions).toBe(1);
  });
});
```

Se o agente só some do snapshot depois de um tempo de graça (o `poll` tem uma janela antes de encerrar sessão sumida), chamar `advance(…)` com um valor maior que essa janela antes do segundo `commit()` em WMR-02 e checar `sessions` da fonte, que é imediato.

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run server/sources/watcher-mirror.test.ts`
Expected: FAIL (erro de tipo em `mirror` e WMR-01 com 0 agentes).

- [ ] **Passo 3: Implementar em `server/sources/watcher.ts`**

Em `WatcherOptions`, acrescentar:

```ts
  /**
   * Pastas espelho de outras máquinas (server/mirror/store.ts): `is` diz se o config dir é uma delas (o PID do registro
   * é de outro computador: não se checa), `online` se o Mensageiro dela deu sinal nos últimos minutos.
   */
  mirror?: { is(dir: string): boolean; online(dir: string): boolean };
```

Em `poll()`, trocar o começo do laço por:

```ts
    for (const acc of this.opts.accounts.entries()) {
      const mirrored = !!this.opts.mirror?.is(acc.dir);
      let reader = this.readers.get(acc.dir);
      if (!reader) {
        reader = new RegistryReader(acc.dir, { checkPid: !this.opts.inDocker && !mirrored, isAlive: this.opts.isAlive, isWindowsAlive: this.opts.isWindowsAlive, platform: this.opts.platform });
        this.readers.set(acc.dir, reader);
        this.watchDir(join(acc.dir, 'sessions'));
      }
      const res = reader.poll();
      if (mirrored && !this.opts.mirror!.online(acc.dir)) {
        res.entries = [];
        res.error = tr('máquina sem contato há mais de 10 min');
      }
      const info: SourceInfo = { label: acc.id, path: acc.detected.configDir, sessions: res.entries.length, ok: res.ok };
```

(o resto do laço fica igual). Se o tipo devolvido por `reader.poll()` for `readonly`, copiar para uma variável mutável: `const res = { ...reader.poll() }`.

- [ ] **Passo 4: Rodar e ver passar**

Run: `npx vitest run server/sources/ && npm run typecheck`
Expected: PASS (inclusive `watcher.test.ts` existente).

- [ ] **Passo 5: Commit**

```bash
git add server/sources/watcher.ts server/sources/watcher-mirror.test.ts
git commit -m "feat(watcher): pastas espelho sem checagem de PID e aviso de máquina sem contato" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Tarefa 9: Nome da sala por projeto (`server/model/project-map.ts`)

`HABBLAUD_PROJECT_MAP="Ultrafit=ecom-bodysculpt,ultrafit*;Resulta=resulta*,meu-assistente*;Waters Edge=waters-edge*"` → a sala da pasta `/Users/rafinhadj/resulta-landing` chama "Resulta · resulta-landing".

**Files:**
- Create: `server/model/project-map.ts`
- Test: `server/model/project-map.test.ts`

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// server/model/project-map.test.ts
import { describe, expect, it } from 'vitest';
import { globToRegExp, matchProject, parseProjectMap, projectRoomName } from './project-map';
import { ROOM_NAME_MAX } from './room-aliases';

const RULES = parseProjectMap('Ultrafit=ecom-bodysculpt,ultrafit*; Resulta=resulta*,meu-assistente*;Waters Edge=waters-edge*,alyssa*');

describe('project-map', () => {
  it('PMP-01 parse lê Nome=glob,glob;Nome2=... e ignora lixo', () => {
    expect(RULES.map((r) => r.name)).toEqual(['Ultrafit', 'Resulta', 'Waters Edge']);
    expect(RULES[0].patterns).toHaveLength(2);
    expect(parseProjectMap(undefined)).toEqual([]);
    expect(parseProjectMap('semigual;=x;Nome=')).toEqual([]);
  });

  it('PMP-02 globToRegExp: * vira .*, ? vira ., o resto é literal, sem diferenciar maiúsculas', () => {
    expect(globToRegExp('resulta*').test('resulta-landing')).toBe(true);
    expect(globToRegExp('resulta*').test('Resulta')).toBe(true);
    expect(globToRegExp('resulta*').test('meu-resulta')).toBe(false);
    expect(globToRegExp('a.b').test('axb')).toBe(false);
    expect(globToRegExp('v?').test('v2')).toBe(true);
  });

  it('PMP-03 matchProject olha o nome da pasta (basename) e devolve o primeiro projeto que casa', () => {
    expect(matchProject(RULES, '/Users/rafinhadj/resulta-landing')).toBe('Resulta');
    expect(matchProject(RULES, '/Users/rafinhadj/ecom-bodysculpt')).toBe('Ultrafit');
    expect(matchProject(RULES, '/Users/gabriel/dev/waters-edge-gabriel/')).toBe('Waters Edge');
    expect(matchProject(RULES, '/Users/rafinhadj/outra-coisa')).toBeUndefined();
    expect(matchProject([], '/x/resulta')).toBeUndefined();
  });

  it('PMP-04 projectRoomName monta "Projeto · pasta" e corta no limite da sala', () => {
    expect(projectRoomName(RULES, '/Users/rafinhadj/resulta-landing')).toBe('Resulta · resulta-landing');
    expect(projectRoomName(RULES, '/Users/rafinhadj/outra-coisa')).toBeUndefined();
    const longo = projectRoomName(RULES, `/x/${'resulta-'.repeat(10)}`)!;
    expect(longo.length).toBe(ROOM_NAME_MAX);
    expect(longo.endsWith('…')).toBe(true);
  });
});
```

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run server/model/project-map.test.ts`
Expected: FAIL (`Cannot find module './project-map'`).

- [ ] **Passo 3: Implementar**

```ts
// server/model/project-map.ts
// HABBLAUD_PROJECT_MAP="Ultrafit=ecom-bodysculpt,ultrafit*;Resulta=resulta*;Waters Edge=waters-edge*"
// → o nome da sala de uma pasta vira "Projeto · pasta" (quando o usuário não renomeou a sala).
import { basename } from 'node:path';
import { ROOM_NAME_MAX } from './room-aliases';

export interface ProjectRule {
  name: string;
  patterns: RegExp[];
}

export function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .trim()
    .split('')
    .map((ch) => (ch === '*' ? '.*' : ch === '?' ? '.' : ch.replace(/[.+^${}()|[\]\\/-]/g, '\\$&')))
    .join('');
  return new RegExp(`^${escaped}$`, 'i');
}

export function parseProjectMap(raw: string | undefined): ProjectRule[] {
  const rules: ProjectRule[] = [];
  for (const part of (raw ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    const patterns = part
      .slice(i + 1)
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean)
      .map(globToRegExp);
    if (!name || !patterns.length) continue;
    rules.push({ name, patterns });
  }
  return rules;
}

export function matchProject(rules: readonly ProjectRule[], path: string): string | undefined {
  const folder = basename(path.replace(/\\/g, '/').replace(/\/+$/, ''));
  for (const rule of rules) if (rule.patterns.some((p) => p.test(folder))) return rule.name;
  return undefined;
}

/** "Projeto · pasta", cortado em ROOM_NAME_MAX com reticências; undefined quando nenhum projeto casa. */
export function projectRoomName(rules: readonly ProjectRule[], path: string): string | undefined {
  const project = matchProject(rules, path);
  if (!project) return undefined;
  const folder = basename(path.replace(/\\/g, '/').replace(/\/+$/, ''));
  const full = `${project} · ${folder}`;
  return full.length <= ROOM_NAME_MAX ? full : `${full.slice(0, ROOM_NAME_MAX - 1)}…`;
}
```

- [ ] **Passo 4: Rodar e ver passar**

Run: `npx vitest run server/model/project-map.test.ts && npm run typecheck`
Expected: PASS (4 testes).

- [ ] **Passo 5: Commit**

```bash
git add server/model/project-map.ts server/model/project-map.test.ts
git commit -m "feat(rooms): HABBLAUD_PROJECT_MAP nomeia salas como \"Projeto · pasta\"" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Tarefa 10: Ligar tudo (`server/mirror/config.ts`, `server/config.ts`, `server/index.ts`)

**Files:**
- Create: `server/mirror/config.ts`
- Test: `server/mirror/config.test.ts`
- Modify: `server/config.ts` (`ServerConfig.mirror`, `mirrorWarning`, `projectMap`; `loadConfig`)
- Modify: `server/index.ts` (store, contas espelho, roomAlias, watcher, api, gate)

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// server/mirror/config.test.ts
import { describe, expect, it } from 'vitest';
import { hashPassword } from '../remote/password';
import { parseMirrorConfig } from './config';

const HASH = await hashPassword('segredo-muito-longo', 10);

describe('parseMirrorConfig', () => {
  it('MCF-01 sem HABBLAUD_MIRROR_TOKENS: desligado, sem aviso', () => {
    expect(parseMirrorConfig({}, '/dados')).toEqual({});
  });

  it('MCF-02 com tokens: liga, raiz padrão <dataDir>/maquinas ou HABBLAUD_MIRROR_ROOT', () => {
    const r = parseMirrorConfig({ HABBLAUD_MIRROR_TOKENS: `rafael:${HASH},gabriel:${HASH}` }, '/dados');
    expect(r.warning).toBeUndefined();
    expect(r.config?.root).toBe('/dados/maquinas');
    expect([...r.config!.machines.keys()]).toEqual(['rafael', 'gabriel']);
    expect(parseMirrorConfig({ HABBLAUD_MIRROR_TOKENS: `rafael:${HASH}`, HABBLAUD_MIRROR_ROOT: '/srv/x/' }, '/dados').config?.root).toBe('/srv/x');
  });

  it('MCF-03 entrada inválida: desligado com aviso que cita o gerador', () => {
    const r = parseMirrorConfig({ HABBLAUD_MIRROR_TOKENS: `Rafael:${HASH}` }, '/dados');
    expect(r.config).toBeUndefined();
    expect(r.warning).toMatch(/escritorio:hash/);
    expect(r.warning).toMatch(/Rafael/);
  });
});
```

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run server/mirror/config.test.ts`
Expected: FAIL (`Cannot find module './config'`).

- [ ] **Passo 3: Implementar `server/mirror/config.ts`**

```ts
// server/mirror/config.ts
// HABBLAUD_MIRROR_TOKENS="maquina:hash,maquina:hash" liga o espelho de máquinas; HABBLAUD_MIRROR_ROOT muda a pasta.
import { resolve } from 'node:path';
import { join } from 'node:path';
import { tr } from '../../shared/i18n';
import type { PasswordHash } from '../remote/password';
import { parseMirrorTokens } from './tokens';

export interface MirrorConfig {
  /** Onde ficam as pastas <máquina>/.claude (padrão <dataDir>/maquinas). */
  root: string;
  machines: ReadonlyMap<string, PasswordHash>;
}

export function parseMirrorConfig(env: NodeJS.ProcessEnv, dataDir: string): { config?: MirrorConfig; warning?: string } {
  const raw = env.HABBLAUD_MIRROR_TOKENS?.trim();
  if (!raw) return {};
  const parsed = parseMirrorTokens(raw);
  if (parsed.invalid.length) {
    return {
      warning: tr('espelho de máquinas desligado: HABBLAUD_MIRROR_TOKENS com entrada inválida ({0}); formato maquina:hash,maquina:hash (npm run escritorio:hash)', [parsed.invalid.join(', ')]),
    };
  }
  if (!parsed.machines.size) return {};
  const root = resolve(env.HABBLAUD_MIRROR_ROOT?.trim() || join(dataDir, 'maquinas'));
  return { config: { root, machines: parsed.machines } };
}
```

- [ ] **Passo 4: `server/config.ts`**

Imports (acrescentar):

```ts
import { parseMirrorConfig, type MirrorConfig } from './mirror/config';
import { parseProjectMap, type ProjectRule } from './model/project-map';
```

Em `ServerConfig`, depois de `remoteWarning?: string;`:

```ts
  /** Espelho de máquinas (server/mirror/): os Macs do time mandam suas sessões para cá; ausente = desligado. */
  mirror?: MirrorConfig;
  /** Por que o espelho ficou desligado com HABBLAUD_MIRROR_TOKENS malformado. */
  mirrorWarning?: string;
  /** HABBLAUD_PROJECT_MAP: salas nomeadas "Projeto · pasta" (server/model/project-map.ts). */
  projectMap: ProjectRule[];
```

Em `loadConfig`, depois de `const remote = parseRemoteConfig(env, inDocker);`:

```ts
  const dataDir = resolve(env.HABBLAUD_DATA_DIR?.trim() || (inDocker ? '/data' : join(home, '.habblaud')));
  const mirror = parseMirrorConfig(env, dataDir);
```

e no objeto devolvido: trocar a linha `dataDir: resolve(...)` por `dataDir,` e acrescentar, depois de `remoteWarning: remote.warning,`:

```ts
    mirror: mirror.config,
    mirrorWarning: mirror.warning,
    projectMap: parseProjectMap(env.HABBLAUD_PROJECT_MAP),
```

- [ ] **Passo 5: `server/index.ts`**

Imports (acrescentar):

(a config do espelho já vem pronta em `config.mirror`; não importar `parseMirrorConfig` aqui)

```ts
import { createMirrorRoutes, isMirrorPath } from './mirror/http';
import { MirrorStore } from './mirror/store';
import { MachineAuth } from './mirror/tokens';
import { projectRoomName } from './model/project-map';
```

e em `./http/remote` acrescentar `machineOf` à lista importada.

(a) Logo ANTES de `const accounts = new AccountsService({`:

```ts
// Espelho de máquinas (server/mirror/): cada Mac do time vira uma conta Claude a mais, lida da pasta <root>/<máquina>/.claude.
const mirrorStore = config.mirror ? new MirrorStore({ root: config.mirror.root, usageDir: config.usageDir }) : undefined;
if (mirrorStore && config.mirror) {
  mirrorStore.ensure(config.mirror.machines.keys());
  mirrorStore.cleanup();
  setInterval(() => mirrorStore.cleanup(), 6 * 60 * 60_000).unref();
}
if (config.mirrorWarning) log.warn(config.mirrorWarning);
const machineAuth = config.mirror ? new MachineAuth(config.mirror.machines) : undefined;
```

(b) Em `new AccountsService({ dirs: config.claudeDirs, ...` trocar por:

```ts
  dirs: [...config.claudeDirs, ...(mirrorStore?.claudeDirs() ?? [])],
```

(c) Em `new Office({ ... roomAlias: (path) => roomAliases.get(path), ...` trocar por:

```ts
  roomAlias: (path) => roomAliases.get(path) ?? projectRoomName(config.projectMap, path),
```

(d) Em `const claude = new ClaudeWatcher({ accounts, office, inDocker: config.inDocker, contextWindows: ... })` acrescentar:

```ts
  mirror: mirrorStore
    ? {
        is: (dir) => mirrorStore.isMirrorDir(dir),
        online: (dir) => {
          const m = mirrorStore.machineOf(dir);
          return !!m && mirrorStore.online(m);
        },
      }
    : undefined,
```

(e) Em `createApiHandler({ ... remote: config.remote ? { is: isRemoteRequest, allows: (f) => config.remote!.allow.has(f) } : undefined,` trocar por:

```ts
  remote: config.remote ? { is: isRemoteRequest, allows: (f) => config.remote!.allow.has(f), machine: machineOf } : undefined,
  mirror: mirrorStore ? createMirrorRoutes(mirrorStore) : undefined,
```

(f) No bloco `if (config.remote) {`, em `createRemoteGate({ ... caFile: remote.tls?.caFile, })` acrescentar:

```ts
    machines: machineAuth
      ? {
          identify: (h) => machineAuth.identify(h),
          allows: isMirrorPath,
          handle: (req, res, url) => {
            if (!api(req, res, url) && !brand(req, res, url.pathname)) fallback(req, res, url);
          },
        }
      : undefined,
```

`fallback` (declarado com `let` na linha ~527) e `brand` (linha ~544) já existem antes desse bloco: não mover nada.

(g) Se o espelho está ligado mas a porta remota não, avisar no log, logo depois do bloco `if (config.remote) {...}`:

```ts
if (config.mirror && !config.remote) {
  log.warn(tr('espelho de máquinas ligado, mas sem porta remota: configure HABBLAUD_REMOTE_USERS para os Mensageiros conseguirem chegar'));
}
```

- [ ] **Passo 6: Rodar tudo**

Run: `npx vitest run server/mirror/config.test.ts && npm run typecheck && npm test`
Expected: PASS. Se `server/config.test.ts` comparar o objeto inteiro de `loadConfig`, acrescentar `projectMap: []` (e `mirror: undefined`, `mirrorWarning: undefined` se ele usar `toEqual` estrito) na expectativa.

- [ ] **Passo 7: Subir o servidor de verdade por 5 segundos**

```bash
HABBLAUD_DATA_DIR=/tmp/hab-teste HABBLAUD_USAGE_DIR=/tmp/hab-teste/usage HABBLAUD_WORLD=0 HABBLAUD_UPDATE_CHECK=0 \
HABBLAUD_MIRROR_TOKENS="teste:$(npx tsx scripts/escritorio-hash.ts --name teste --password segredo-de-teste-123 | tail -1 | cut -d: -f2-)" \
HABBLAUD_REMOTE_USERS="ana:$(npx tsx scripts/escritorio-hash.ts --name ana --password senha-de-teste-123 | tail -1 | cut -d: -f2-)" \
HABBLAUD_REMOTE_INSECURE_HTTP=1 HABBLAUD_REMOTE_HOST=127.0.0.1 HABBLAUD_PORT=4790 HABBLAUD_REMOTE_PORT=4791 \
timeout 8 npx tsx server/index.ts; ls /tmp/hab-teste/maquinas/teste/.claude; rm -rf /tmp/hab-teste
```
Expected: o log mostra a porta remota ligada, nenhum aviso de espelho, e `ls` lista `projects` e `sessions`.

- [ ] **Passo 8: Commit**

```bash
git add server/mirror/config.ts server/mirror/config.test.ts server/config.ts server/index.ts
git commit -m "feat(escritorio): liga o espelho de máquinas, o mapa de projetos e o portão no servidor" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

## Fase 1, parte B: o Mensageiro (roda em cada Mac)

O Mensageiro é um programa pequeno em JavaScript puro (`mensageiro/*.mjs`, Node ≥ 22, zero dependências) que fica aberto no Mac de cada um e manda para o servidor, em tempo quase real, os arquivos que o Habblaud lê: `~/.claude/projects/**/*.jsonl` (transcrições), `~/.claude/sessions/*.json` (registro de sessões) e `~/.habblaud/usage/**` (uso do plano e janela de contexto). Ele só ACRESCENTA bytes novos (os transcripts só crescem), então o tráfego é pequeno. Testes em `mensageiro/*.test.ts` (vitest, mesma suíte).

Por que `.mjs` e não `.ts`: o Mensageiro roda no Mac do Gabriel com `node mensageiro/index.mjs`, sem compilar nem `tsx`. O `scripts/i18n-check.ts` só varre `.ts`, então as mensagens dele ficam em português direto (o Habblaud em si continua traduzido).

Arquivo de configuração `~/.habblaud/mensageiro.json`:

```json
{ "servidor": "https://escritorio.exemplo.com", "maquina": "rafael", "token": "segredo-da-maquina" }
```

(`proxy` e `porta` são da Fase 2 e opcionais.)

### Tarefa 11: Peças puras do Mensageiro (`mensageiro/lib.mjs`)

**Files:**
- Create: `mensageiro/lib.mjs`
- Test: `mensageiro/lib.test.ts`
- Modify: `vitest.config.ts` (include `mensageiro/**/*.test.ts`)
- Modify: `tsconfig.json` ou `server/tsconfig.json` só se `tsc` reclamar do `.test.ts` importar `.mjs` (ver Passo 4)

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// mensageiro/lib.test.ts
import { describe, expect, it } from 'vitest';
import {
  BACKOFF_MAX_MS,
  BACKOFF_MIN_MS,
  CHUNK,
  INITIAL_WINDOW_MS,
  appendBody,
  chunks,
  nextBackoff,
  planUpload,
  relPathOf,
  validateConfig,
  wantedInitially,
  wholeFile,
} from './lib.mjs';

const ROOTS = { claude: '/Users/x/.claude', usage: '/Users/x/.habblaud/usage' };

describe('relPathOf', () => {
  it('LIB-01 traduz caminhos locais para o caminho relativo que o servidor aceita', () => {
    expect(relPathOf('/Users/x/.claude/projects/-Users-x-app/abc.jsonl', ROOTS)).toBe('.claude/projects/-Users-x-app/abc.jsonl');
    expect(relPathOf('/Users/x/.claude/sessions/123.json', ROOTS)).toBe('.claude/sessions/123.json');
    expect(relPathOf('/Users/x/.habblaud/usage/.claude.json', ROOTS)).toBe('usage/.claude.json');
    expect(relPathOf('/Users/x/.habblaud/usage/context/sess.json', ROOTS)).toBe('usage/context/sess.json');
    // fora das pastas aceitas, ou tipo errado: ignora
    expect(relPathOf('/Users/x/.claude/settings.json', ROOTS)).toBeUndefined();
    expect(relPathOf('/Users/x/.claude/projects/-Users-x-app/abc.jsonl.tmp', ROOTS)).toBeUndefined();
    expect(relPathOf('/Users/x/.claude/sessions/123.json.lock', ROOTS)).toBeUndefined();
    expect(relPathOf('/Users/x/outra/coisa.jsonl', ROOTS)).toBeUndefined();
    // subpasta mais funda em projects (subagentes gravam em <sessão>/subagents/*.jsonl)
    expect(relPathOf('/Users/x/.claude/projects/-Users-x-app/abc/subagents/agent-1.jsonl', ROOTS)).toBe('.claude/projects/-Users-x-app/abc/subagents/agent-1.jsonl');
  });

  it('LIB-02 wholeFile: usage e sessions vão inteiros; transcripts vão por acréscimo', () => {
    expect(wholeFile('usage/.claude.json')).toBe(true);
    expect(wholeFile('usage/context/s.json')).toBe(true);
    expect(wholeFile('.claude/sessions/1.json')).toBe(true);
    expect(wholeFile('.claude/projects/a/b.jsonl')).toBe(false);
  });
});

describe('planUpload', () => {
  it('LIB-03 decide de onde mandar: só o que falta, tudo de novo se encolheu, nada se igual', () => {
    expect(planUpload('.claude/projects/a/b.jsonl', 1000, 400)).toEqual({ from: 400 });
    expect(planUpload('.claude/projects/a/b.jsonl', 1000, 1000)).toBeUndefined();
    expect(planUpload('.claude/projects/a/b.jsonl', 300, 1000)).toEqual({ from: 0 }); // arquivo local encolheu: recomeça
    expect(planUpload('.claude/projects/a/b.jsonl', 1000, undefined)).toEqual({ from: 0 });
    expect(planUpload('.claude/sessions/1.json', 50, 50)).toBeUndefined();
    expect(planUpload('.claude/sessions/1.json', 50, 49)).toEqual({ from: 0 }); // inteiro: sempre do zero
    expect(planUpload('usage/.claude.json', 0, undefined)).toBeUndefined(); // vazio: não manda
  });

  it('LIB-04 chunks corta em pedaços de no máximo CHUNK', () => {
    expect(chunks(0, 10, 4)).toEqual([{ offset: 0, length: 4 }, { offset: 4, length: 4 }, { offset: 8, length: 2 }]);
    expect(chunks(6, 10, 4)).toEqual([{ offset: 6, length: 4 }]);
    expect(chunks(10, 10, 4)).toEqual([]);
    expect(CHUNK).toBe(2 * 1024 * 1024);
  });
});

describe('ritmo', () => {
  it('LIB-05 nextBackoff dobra até o teto e volta ao mínimo no sucesso', () => {
    expect(nextBackoff(0)).toBe(BACKOFF_MIN_MS);
    expect(nextBackoff(BACKOFF_MIN_MS)).toBe(BACKOFF_MIN_MS * 2);
    expect(nextBackoff(BACKOFF_MAX_MS)).toBe(BACKOFF_MAX_MS);
    expect(nextBackoff(BACKOFF_MAX_MS - 1)).toBe(BACKOFF_MAX_MS);
    expect(BACKOFF_MIN_MS).toBe(1000);
    expect(BACKOFF_MAX_MS).toBe(60_000);
  });

  it('LIB-06 wantedInitially: na primeira varredura só arquivos recentes ou já conhecidos pelo servidor', () => {
    const now = 1_800_000_000_000;
    expect(wantedInitially(now - 1000, now, false)).toBe(true);
    expect(wantedInitially(now - INITIAL_WINDOW_MS - 1, now, false)).toBe(false);
    expect(wantedInitially(now - INITIAL_WINDOW_MS - 1, now, true)).toBe(true);
    expect(INITIAL_WINDOW_MS).toBe(7 * 24 * 60 * 60_000);
  });
});

describe('appendBody', () => {
  it('LIB-07 monta o JSON do POST /api/mirror/append com bytes em base64', () => {
    const body = JSON.parse(appendBody('.claude/projects/a/b.jsonl', 12, Buffer.from('oi')));
    expect(body).toEqual({ path: '.claude/projects/a/b.jsonl', offset: 12, bytes: Buffer.from('oi').toString('base64') });
  });
});

describe('validateConfig', () => {
  it('LIB-08 aceita servidor https + maquina + token; aponta cada erro', () => {
    const ok = validateConfig({ servidor: 'https://escritorio.exemplo.com/', maquina: 'rafael', token: 'segredo-muito-longo' });
    expect(ok).toEqual({ config: { servidor: 'https://escritorio.exemplo.com', maquina: 'rafael', token: 'segredo-muito-longo', proxy: true, porta: 4747 } });
    const bad = validateConfig({ servidor: 'ftp://x', maquina: 'Rafael', token: '', proxy: 'sim', porta: 99999 });
    expect('errors' in bad && bad.errors).toEqual([
      'servidor precisa começar com https:// (ou http://127.0.0.1 em testes)',
      'maquina: só letras minúsculas, números e hífen (até 32)',
      'token: obrigatório',
      'proxy: true ou false',
      'porta: número entre 1 e 65535',
    ]);
    expect(validateConfig(null)).toEqual({ errors: ['arquivo precisa ser um objeto JSON'] });
    expect(validateConfig({ servidor: 'http://127.0.0.1:4791', maquina: 'a', token: 't', proxy: false, porta: 4749 })).toEqual({
      config: { servidor: 'http://127.0.0.1:4791', maquina: 'a', token: 't', proxy: false, porta: 4749 },
    });
  });
});
```

- [ ] **Passo 2: Habilitar a pasta no vitest e ver falhar**

Em `vitest.config.ts`, trocar o `include` por:

```ts
    include: ['server/**/*.test.ts', 'shared/**/*.test.ts', 'client/src/**/*.test.ts', 'mensageiro/**/*.test.ts'],
```

Run: `npx vitest run mensageiro/lib.test.ts`
Expected: FAIL (`Cannot find module './lib.mjs'`).

- [ ] **Passo 3: Implementar `mensageiro/lib.mjs`**

```js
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
```

- [ ] **Passo 4: Rodar e ver passar; conferir o typecheck**

Run: `npx vitest run mensageiro/lib.test.ts && npm run typecheck`
Expected: PASS (8 testes). Se o `tsc` reclamar que não acha tipos para `./lib.mjs` (TS7016), criar `mensageiro/lib.d.mts` NÃO: em vez disso, confirmar que o `tsconfig.json` raiz não inclui `mensageiro/`; se incluir (`include` com `**`), acrescentar `"mensageiro"` ao `exclude` desse tsconfig. O vitest não usa o `tsc`, então o teste roda do mesmo jeito.

- [ ] **Passo 5: Commit**

```bash
git add mensageiro/lib.mjs mensageiro/lib.test.ts vitest.config.ts
git commit -m "feat(mensageiro): peças puras (caminhos, plano de envio, ritmo, config)" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Tarefa 12: O Mensageiro em si (`mensageiro/index.mjs`)

**Files:**
- Create: `mensageiro/index.mjs`
- Test: `mensageiro/index.test.ts`
- Modify: `package.json` (script `mensageiro`)

- [ ] **Passo 1: Escrever o teste que falha**

O teste sobe um servidor HTTP falso que imita `/api/mirror/state` e `/api/mirror/append` do servidor de verdade (Tarefa 4) guardando tudo em memória, e roda `ciclo()` do Mensageiro à mão (sem `fs.watch`, sem timers).

```ts
// mensageiro/index.test.ts
import { mkdirSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir } from '../server/test/fixtures';
import { caminhosPadrao, criarMensageiro, lerConfig } from './index.mjs';

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

/** Servidor falso: guarda os arquivos em memória e exige o Bearer certo. */
function fakeServer(token = 'rafael:segredo') {
  const files = new Map<string, Buffer>();
  const calls: string[] = [];
  let failNext = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      calls.push(`${req.method} ${req.url}`);
      const send = (status: number, obj: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.headers.authorization !== `Bearer ${token}`) return send(401, { error: 'token de máquina inválido' });
      if (failNext > 0) { failNext--; return send(500, { error: 'erro interno' }); }
      if (req.method === 'GET' && req.url === '/api/mirror/state') {
        const out: Record<string, number> = {};
        for (const [k, v] of files) out[k] = v.length;
        return send(200, { machine: 'rafael', files: out, now: Date.now() });
      }
      if (req.method === 'POST' && req.url === '/api/mirror/append') {
        const { path, offset, bytes } = JSON.parse(body);
        const cur = files.get(path) ?? Buffer.alloc(0);
        if (offset === 0) { const b = Buffer.from(bytes, 'base64'); files.set(path, b); return send(200, { ok: true, size: b.length }); }
        if (offset !== cur.length) return send(409, { error: 'offset diferente', size: cur.length });
        const b = Buffer.concat([cur, Buffer.from(bytes, 'base64')]);
        files.set(path, b);
        return send(200, { ok: true, size: b.length });
      }
      if (req.method === 'POST' && req.url === '/api/mirror/delete') {
        files.delete(JSON.parse(body).path);
        return send(200, { ok: true });
      }
      send(404, { error: 'rota não encontrada' });
    });
  });
  return {
    files,
    calls,
    failNext: (n: number) => { failNext = n; },
    async start() {
      await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
      cleanups.push(() => server.close());
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
  };
}

function setup(servidor: string) {
  const tmp = tempDir('mensageiro-');
  cleanups.push(tmp.cleanup);
  const raizClaude = join(tmp.dir, '.claude');
  const raizUsage = join(tmp.dir, '.habblaud', 'usage');
  mkdirSync(join(raizClaude, 'projects', '-Users-x-app'), { recursive: true });
  mkdirSync(join(raizClaude, 'sessions'), { recursive: true });
  mkdirSync(join(raizUsage, 'context'), { recursive: true });
  const logs: string[] = [];
  const m = criarMensageiro({
    config: { servidor, maquina: 'rafael', token: 'segredo', proxy: false, porta: 4747 },
    raizClaude,
    raizUsage,
    arquivoEstado: join(tmp.dir, '.habblaud', 'mensageiro-estado.json'),
    fetchImpl: fetch,
    log: (msg: string) => logs.push(msg),
    now: () => Date.now(),
  });
  return { dir: tmp.dir, raizClaude, raizUsage, m, logs };
}

describe('Mensageiro', () => {
  it('MSG-01 primeiro ciclo manda transcripts, sessões e uso; o segundo manda só o que cresceu', async () => {
    const srv = fakeServer();
    const base = await srv.start();
    const { raizClaude, raizUsage, m } = setup(base);
    const transcript = join(raizClaude, 'projects', '-Users-x-app', 'aaaa.jsonl');
    writeFileSync(transcript, 'linha1\n');
    writeFileSync(join(raizClaude, 'sessions', '123.json'), '{"pid":123}');
    writeFileSync(join(raizUsage, '.claude.json'), '{"configDir":"/Users/x/.claude"}');
    writeFileSync(join(raizUsage, 'context', 'aaaa.json'), '{"used":10}');
    writeFileSync(join(raizClaude, 'settings.json'), '{}'); // fora do escopo: não sobe

    await m.ciclo();
    expect([...srv.files.keys()].sort()).toEqual(['.claude/projects/-Users-x-app/aaaa.jsonl', '.claude/sessions/123.json', 'usage/.claude.json', 'usage/context/aaaa.json']);
    expect(srv.files.get('.claude/projects/-Users-x-app/aaaa.jsonl')?.toString()).toBe('linha1\n');

    appendFileSync(transcript, 'linha2\n');
    srv.calls.length = 0;
    await m.ciclo();
    expect(srv.files.get('.claude/projects/-Users-x-app/aaaa.jsonl')?.toString()).toBe('linha1\nlinha2\n');
    const appends = srv.calls.filter((c) => c.includes('/append'));
    expect(appends).toHaveLength(1); // só o transcript que cresceu
  });

  it('MSG-02 409 (servidor com tamanho diferente) faz recomeçar do tamanho que o servidor tem; arquivo apagado some do servidor', async () => {
    const srv = fakeServer();
    const base = await srv.start();
    const { raizClaude, m } = setup(base);
    const transcript = join(raizClaude, 'projects', '-Users-x-app', 'bbbb.jsonl');
    writeFileSync(transcript, '0123456789');
    await m.ciclo();
    // alguém mexeu no servidor: ele só tem 4 bytes
    srv.files.set('.claude/projects/-Users-x-app/bbbb.jsonl', Buffer.from('0123'));
    appendFileSync(transcript, 'AB');
    await m.ciclo();
    expect(srv.files.get('.claude/projects/-Users-x-app/bbbb.jsonl')?.toString()).toBe('0123456789AB');
    const sess = join(raizClaude, 'sessions', '9.json');
    writeFileSync(sess, '{}');
    await m.ciclo();
    expect(srv.files.has('.claude/sessions/9.json')).toBe(true);
    rmSync(sess);
    await m.ciclo();
    expect(srv.files.has('.claude/sessions/9.json')).toBe(false);
  });

  it('MSG-03 servidor fora do ar: o ciclo não derruba o programa, registra no log e tenta de novo depois', async () => {
    const srv = fakeServer();
    const base = await srv.start();
    const { raizClaude, m, logs } = setup(base);
    writeFileSync(join(raizClaude, 'sessions', '1.json'), '{}');
    srv.failNext(5);
    await m.ciclo();
    expect(srv.files.size).toBe(0);
    expect(logs.some((l) => /500|erro/i.test(l))).toBe(true);
    await m.ciclo();
    expect(srv.files.has('.claude/sessions/1.json')).toBe(true);
  });

  it('MSG-04 token errado: log claro e nada enviado', async () => {
    const srv = fakeServer('rafael:outro');
    const base = await srv.start();
    const { raizClaude, m, logs } = setup(base);
    writeFileSync(join(raizClaude, 'sessions', '1.json'), '{}');
    await m.ciclo();
    expect(srv.files.size).toBe(0);
    expect(logs.some((l) => /token/i.test(l))).toBe(true);
  });

  it('MSG-05 lerConfig e caminhosPadrao', () => {
    const tmp = tempDir('mensageiro-');
    cleanups.push(tmp.cleanup);
    const file = join(tmp.dir, 'mensageiro.json');
    expect(() => lerConfig(file)).toThrow(/não encontrei/);
    writeFileSync(file, '{ "servidor": "x" }');
    expect(() => lerConfig(file)).toThrow(/servidor/);
    writeFileSync(file, JSON.stringify({ servidor: 'https://e.com', maquina: 'rafael', token: 't' }));
    expect(lerConfig(file).maquina).toBe('rafael');
    const p = caminhosPadrao('/Users/x', {});
    expect(p).toEqual({
      configFile: '/Users/x/.habblaud/mensageiro.json',
      raizClaude: '/Users/x/.claude',
      raizUsage: '/Users/x/.habblaud/usage',
      arquivoEstado: '/Users/x/.habblaud/mensageiro-estado.json',
      arquivoLog: '/Users/x/.habblaud/mensageiro.log',
    });
    expect(caminhosPadrao('/Users/x', { CLAUDE_CONFIG_DIR: '/outra/.claude', HABBLAUD_USAGE_DIR: '/u' })).toMatchObject({ raizClaude: '/outra/.claude', raizUsage: '/u' });
  });
});
```

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run mensageiro/index.test.ts`
Expected: FAIL (`Cannot find module './index.mjs'`).

- [ ] **Passo 3: Implementar `mensageiro/index.mjs`**

```js
#!/usr/bin/env node
// mensageiro/index.mjs
// O Mensageiro: fica aberto no Mac e manda para o servidor do escritório os arquivos que o Habblaud lê
// (~/.claude/projects/**/*.jsonl, ~/.claude/sessions/*.json, ~/.habblaud/usage/**). Só acrescenta o que mudou.
// Uso: node mensageiro/index.mjs   (config em ~/.habblaud/mensageiro.json; ver mensageiro/README.md)
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, closeSync, readdirSync, statSync, watch, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BACKOFF_MIN_MS, CHUNK, appendBody, chunks, nextBackoff, planUpload, relPathOf, validateConfig, wantedInitially } from './lib.mjs';

export const HEARTBEAT_MS = 30_000;
export const DEBOUNCE_MS = 300;

export function caminhosPadrao(home = homedir(), env = process.env) {
  const habblaud = join(home, '.habblaud');
  return {
    configFile: join(habblaud, 'mensageiro.json'),
    raizClaude: env.CLAUDE_CONFIG_DIR?.trim() || join(home, '.claude'),
    raizUsage: env.HABBLAUD_USAGE_DIR?.trim() || join(habblaud, 'usage'),
    arquivoEstado: join(habblaud, 'mensageiro-estado.json'),
    arquivoLog: join(habblaud, 'mensageiro.log'),
  };
}

export function lerConfig(file) {
  if (!existsSync(file)) {
    throw new Error(`não encontrei ${file}. Crie com: {"servidor":"https://SEU-DOMINIO","maquina":"seu-nome","token":"segredo"}`);
  }
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${file} não é JSON válido: ${err instanceof Error ? err.message : String(err)}`);
  }
  const v = validateConfig(raw);
  if ('errors' in v) throw new Error(`${file} com problemas:\n  - ${v.errors.join('\n  - ')}`);
  return v.config;
}

/** Lista todos os arquivos (recursivo) de uma pasta; pasta ausente = []. */
function listar(dir) {
  const out = [];
  const pilha = [dir];
  while (pilha.length) {
    const atual = pilha.pop();
    let entradas;
    try {
      entradas = readdirSync(atual, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entradas) {
      const p = join(atual, e.name);
      if (e.isDirectory()) pilha.push(p);
      else if (e.isFile()) out.push(p);
    }
  }
  return out;
}

function lerTrecho(file, offset, length) {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    const n = readSync(fd, buf, 0, length, offset);
    return n === length ? buf : buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

/**
 * Monta o Mensageiro. Tudo injetável para teste: fetchImpl, log, now. `ciclo()` faz uma reconciliação completa;
 * `iniciar()` liga o fs.watch + heartbeat e `parar()` desliga.
 */
export function criarMensageiro({ config, raizClaude, raizUsage, arquivoEstado, fetchImpl = fetch, log = console.log, now = Date.now }) {
  const roots = { claude: raizClaude, usage: raizUsage };
  const headers = { Authorization: `Bearer ${config.maquina}:${config.token}`, 'Content-Type': 'application/json' };
  /** rel -> tamanho que o servidor confirmou ter. */
  const remoto = new Map();
  /** rel -> caminho local, do que já enviamos alguma vez (para detectar apagados). */
  const enviados = new Map(carregarEstado());
  const sujos = new Set();
  let primeiraVez = true;
  let backoff = 0;
  let timer;
  let heartbeat;
  let watchers = [];
  let rodando = false;
  let pedirOutro = false;

  function carregarEstado() {
    try {
      const j = JSON.parse(readFileSync(arquivoEstado, 'utf8'));
      return Array.isArray(j.enviados) ? j.enviados : [];
    } catch {
      return [];
    }
  }
  function salvarEstado() {
    try {
      mkdirSync(dirname(arquivoEstado), { recursive: true });
      writeFileSync(arquivoEstado, JSON.stringify({ enviados: [...enviados] }));
    } catch (err) {
      log(`não consegui salvar ${arquivoEstado}: ${err instanceof Error ? err.message : err}`);
    }
  }

  async function chamar(method, path, body) {
    const res = await fetchImpl(`${config.servidor}${path}`, { method, headers, body });
    let json = {};
    try {
      json = await res.json();
    } catch {
      /* corpo vazio */
    }
    if (res.status === 401) throw new Error(`o servidor recusou o token da máquina "${config.maquina}" (401): confira "token" em mensageiro.json e HABBLAUD_MIRROR_TOKENS no servidor`);
    return { status: res.status, json };
  }

  async function estadoRemoto() {
    const r = await chamar('GET', '/api/mirror/state');
    if (r.status !== 200) throw new Error(`GET /api/mirror/state devolveu ${r.status}: ${r.json?.error ?? ''}`);
    remoto.clear();
    for (const [rel, size] of Object.entries(r.json.files ?? {})) remoto.set(rel, size);
  }

  async function enviarArquivo(file, rel) {
    let size;
    try {
      size = statSync(file).size;
    } catch {
      return; // sumiu entre a listagem e o envio
    }
    let plan = planUpload(rel, size, remoto.get(rel));
    if (!plan) return;
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      let ok = true;
      for (const c of chunks(plan.from, size, CHUNK)) {
        const bytes = lerTrecho(file, c.offset, c.length);
        const r = await chamar('POST', '/api/mirror/append', appendBody(rel, c.offset, bytes));
        if (r.status === 200) {
          remoto.set(rel, r.json.size);
          continue;
        }
        if (r.status === 409 && typeof r.json.size === 'number') {
          remoto.set(rel, r.json.size);
          plan = planUpload(rel, size, r.json.size) ?? { from: 0 };
          ok = false;
          break;
        }
        throw new Error(`POST /api/mirror/append ${rel} devolveu ${r.status}: ${r.json?.error ?? ''}`);
      }
      if (ok) break;
    }
    enviados.set(rel, file);
  }

  async function apagar(rel) {
    const r = await chamar('POST', '/api/mirror/delete', JSON.stringify({ path: rel }));
    if (r.status !== 200) throw new Error(`POST /api/mirror/delete ${rel} devolveu ${r.status}`);
    remoto.delete(rel);
    enviados.delete(rel);
  }

  /** Reconciliação completa: compara o disco com o servidor e manda o que falta. */
  async function ciclo() {
    try {
      await estadoRemoto();
      const agora = now();
      const locais = new Map();
      for (const file of [...listar(raizClaude), ...listar(raizUsage)]) {
        const rel = relPathOf(file, roots);
        if (!rel) continue;
        if (primeiraVez && !enviados.has(rel)) {
          let mtime = 0;
          try {
            mtime = statSync(file).mtimeMs;
          } catch {
            continue;
          }
          if (!wantedInitially(mtime, agora, remoto.has(rel))) continue;
        }
        locais.set(rel, file);
      }
      for (const [rel, file] of locais) await enviarArquivo(file, rel);
      for (const rel of [...enviados.keys()]) if (!locais.has(rel) && remoto.has(rel)) await apagar(rel);
      for (const rel of [...enviados.keys()]) if (!locais.has(rel)) enviados.delete(rel);
      primeiraVez = false;
      backoff = 0;
      sujos.clear();
      salvarEstado();
    } catch (err) {
      backoff = nextBackoff(backoff);
      log(`falha ao sincronizar: ${err instanceof Error ? err.message : err}. Tento de novo em ${Math.round(backoff / 1000)}s`);
    }
  }

  /** Só os arquivos que o fs.watch marcou como mexidos. */
  async function drenar() {
    if (rodando) {
      pedirOutro = true;
      return;
    }
    rodando = true;
    try {
      if (primeiraVez || backoff) {
        await ciclo();
      } else {
        const lista = [...sujos];
        sujos.clear();
        for (const file of lista) {
          const rel = relPathOf(file, roots);
          if (!rel) continue;
          if (existsSync(file)) await enviarArquivo(file, rel);
          else if (remoto.has(rel)) await apagar(rel);
        }
        salvarEstado();
      }
    } catch (err) {
      backoff = nextBackoff(backoff);
      log(`falha ao enviar: ${err instanceof Error ? err.message : err}. Tento de novo em ${Math.round(backoff / 1000)}s`);
    } finally {
      rodando = false;
      if (pedirOutro || backoff) {
        pedirOutro = false;
        agendar(backoff || DEBOUNCE_MS);
      }
    }
  }

  function agendar(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => void drenar(), ms);
  }

  function marcar(dir, nome) {
    if (!nome) return;
    sujos.add(join(dir, nome));
    agendar(backoff || DEBOUNCE_MS);
  }

  function iniciar() {
    for (const dir of [raizClaude, raizUsage]) {
      try {
        mkdirSync(dir, { recursive: true });
        watchers.push(watch(dir, { recursive: true }, (_ev, nome) => marcar(dir, nome)));
      } catch (err) {
        log(`não consegui observar ${dir}: ${err instanceof Error ? err.message : err}`);
      }
    }
    heartbeat = setInterval(() => void ciclo(), HEARTBEAT_MS);
    agendar(0);
    log(`Mensageiro ligado: máquina "${config.maquina}" → ${config.servidor}`);
  }

  function parar() {
    clearTimeout(timer);
    clearInterval(heartbeat);
    for (const w of watchers) w.close();
    watchers = [];
  }

  return { ciclo, iniciar, parar, remoto };
}

async function main() {
  const p = caminhosPadrao();
  mkdirSync(dirname(p.arquivoLog), { recursive: true });
  const log = (msg) => {
    const linha = `${new Date().toISOString()} ${msg}`;
    console.log(linha);
    try {
      appendFileSync(p.arquivoLog, linha + '\n');
    } catch {
      /* sem log em disco */
    }
  };
  let config;
  try {
    config = lerConfig(p.configFile);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(2);
  }
  const m = criarMensageiro({ config, raizClaude: p.raizClaude, raizUsage: p.raizUsage, arquivoEstado: p.arquivoEstado, log });
  m.iniciar();
  const sair = () => {
    m.parar();
    process.exit(0);
  };
  process.on('SIGINT', sair);
  process.on('SIGTERM', sair);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) void main();
```

Observação para quem implementa: `BACKOFF_MIN_MS` fica importado sem uso se não for citado; remover do import se o lint reclamar. O heartbeat de 30 s também é o que mantém o `contato.json` do servidor fresco (o `GET /api/mirror/state` chama `touch`), então nunca aumentar acima de 10 min (`OFFLINE_MS`).

- [ ] **Passo 4: Script npm e rodar**

Em `package.json`, dentro de `"scripts"`, depois de `"escritorio:hash"`:

```json
    "mensageiro": "node mensageiro/index.mjs",
```

Run: `npx vitest run mensageiro/ && npm run typecheck`
Expected: PASS (5 testes novos).

- [ ] **Passo 5: Teste de fumaça contra o servidor de verdade (local)**

Em um terminal, subir o servidor como no Passo 7 da Tarefa 10 (mesmas variáveis, sem `timeout`), com `HABBLAUD_MIRROR_TOKENS` da máquina `teste`/segredo `segredo-de-teste-123`. Em outro:

```bash
mkdir -p /tmp/mens-teste/.claude/projects/-tmp-x /tmp/mens-teste/.claude/sessions /tmp/mens-teste/.habblaud/usage
echo '{"servidor":"http://127.0.0.1:4791","maquina":"teste","token":"segredo-de-teste-123"}' > /tmp/mens-teste/.habblaud/mensageiro.json
echo '{"type":"user","timestamp":"2026-12-18T12:00:00.000Z","message":{"role":"user","content":"oi"}}' > /tmp/mens-teste/.claude/projects/-tmp-x/11111111-0000-4000-8000-000000000001.jsonl
HOME=/tmp/mens-teste timeout 10 node mensageiro/index.mjs; ls -R /tmp/hab-teste/maquinas/teste/.claude/projects; rm -rf /tmp/mens-teste
```
Expected: o log diz "Mensageiro ligado" e o `ls` mostra o `.jsonl` copiado dentro de `/tmp/hab-teste/maquinas/teste/.claude/projects/-tmp-x/`. Depois matar o servidor (Ctrl+C) e `rm -rf /tmp/hab-teste`.

- [ ] **Passo 6: Commit**

```bash
git add mensageiro/index.mjs mensageiro/index.test.ts package.json
git commit -m "feat(mensageiro): envia transcripts, sessões e uso para o servidor do escritório" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Tarefa 13: Instalador do Mensageiro no Mac (`mensageiro/instalar.mjs`)

Deixa o Mensageiro ligado sempre (sobe com o Mac, volta se cair) via `launchd`, o "agendador" do macOS.

**Files:**
- Create: `mensageiro/instalar.mjs`
- Test: `mensageiro/instalar.test.ts`
- Modify: `package.json` (scripts `mensageiro:install|status|uninstall`)

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// mensageiro/instalar.test.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir } from '../server/test/fixtures';
import { LABEL, gerarPlist, plistPath, run } from './instalar.mjs';

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

function ctx() {
  const tmp = tempDir('mens-inst-');
  cleanups.push(tmp.cleanup);
  mkdirSync(join(tmp.dir, '.habblaud'), { recursive: true });
  const execs: string[][] = [];
  const out: string[] = [];
  return {
    home: tmp.dir,
    execs,
    out,
    c: {
      home: tmp.dir,
      platform: 'darwin',
      nodePath: '/usr/local/bin/node',
      scriptPath: '/opt/habblaud/mensageiro/index.mjs',
      uid: 501,
      exec: (cmd: string, args: string[]) => { execs.push([cmd, ...args]); return { status: 0, stdout: '' }; },
      log: (s: string) => out.push(s),
    },
  };
}

describe('instalar.mjs', () => {
  it('INS-01 gera um plist válido com KeepAlive e logs em ~/.habblaud', () => {
    const xml = gerarPlist({ nodePath: '/usr/local/bin/node', scriptPath: '/opt/h/mensageiro/index.mjs', home: '/Users/x' });
    expect(xml).toContain(`<string>${LABEL}</string>`);
    expect(xml).toContain('<string>/usr/local/bin/node</string>');
    expect(xml).toContain('<string>/opt/h/mensageiro/index.mjs</string>');
    expect(xml).toContain('<key>KeepAlive</key>');
    expect(xml).toContain('<key>RunAtLoad</key>');
    expect(xml).toContain('/Users/x/.habblaud/mensageiro.out.log');
    expect(xml).toContain('<key>HOME</key>');
    expect(plistPath('/Users/x')).toBe(`/Users/x/Library/LaunchAgents/${LABEL}.plist`);
    expect(LABEL).toBe('com.agencia.mensageiro');
  });

  it('INS-02 install exige config válida, grava o plist com 600 e chama launchctl bootout + bootstrap', () => {
    const { home, execs, c, out } = ctx();
    expect(run('install', c)).toBe(2);
    expect(out.join('\n')).toMatch(/mensageiro\.json/);
    writeFileSync(join(home, '.habblaud', 'mensageiro.json'), JSON.stringify({ servidor: 'https://e.com', maquina: 'rafael', token: 't' }));
    expect(run('install', c)).toBe(0);
    const plist = plistPath(home);
    expect(existsSync(plist)).toBe(true);
    expect(readFileSync(plist, 'utf8')).toContain(LABEL);
    expect(execs).toEqual([
      ['launchctl', 'bootout', `gui/501/${LABEL}`],
      ['launchctl', 'bootstrap', 'gui/501', plist],
    ]);
  });

  it('INS-03 status e uninstall', () => {
    const { home, execs, c, out } = ctx();
    expect(run('status', c)).toBe(0);
    expect(out.join('\n')).toMatch(/não instalado/);
    writeFileSync(join(home, '.habblaud', 'mensageiro.json'), JSON.stringify({ servidor: 'https://e.com', maquina: 'rafael', token: 't' }));
    run('install', c);
    out.length = 0;
    expect(run('status', c)).toBe(0);
    expect(out.join('\n')).toMatch(/instalado/);
    execs.length = 0;
    expect(run('uninstall', c)).toBe(0);
    expect(existsSync(plistPath(home))).toBe(false);
    expect(execs).toEqual([['launchctl', 'bootout', `gui/501/${LABEL}`]]);
    expect(run('xyz', c)).toBe(1);
  });

  it('INS-04 fora do macOS explica e sai com 1', () => {
    const { c, out } = ctx();
    expect(run('install', { ...c, platform: 'linux' })).toBe(1);
    expect(out.join('\n')).toMatch(/macOS/);
  });
});
```

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run mensageiro/instalar.test.ts`
Expected: FAIL (`Cannot find module './instalar.mjs'`).

- [ ] **Passo 3: Implementar `mensageiro/instalar.mjs`**

```js
#!/usr/bin/env node
// mensageiro/instalar.mjs
// Deixa o Mensageiro sempre ligado no Mac (launchd): sobe no login e volta sozinho se cair.
// Uso: node mensageiro/instalar.mjs install | status | uninstall   (ou npm run mensageiro:install)
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { caminhosPadrao, lerConfig } from './index.mjs';

export const LABEL = 'com.agencia.mensageiro';

export function plistPath(home) {
  return join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`);
}

function xml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function gerarPlist({ nodePath, scriptPath, home }) {
  const logDir = join(home, '.habblaud');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(nodePath)}</string>
    <string>${xml(scriptPath)}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>${xml(home)}</string>
    <key>PATH</key>
    <string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${xml(join(logDir, 'mensageiro.out.log'))}</string>
  <key>StandardErrorPath</key>
  <string>${xml(join(logDir, 'mensageiro.err.log'))}</string>
</dict>
</plist>
`;
}

function execPadrao(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return { status: r.status ?? 1, stdout: r.stdout ?? '' };
}

/**
 * ctx: { home, platform, nodePath, scriptPath, uid, exec(cmd, args) → {status, stdout}, log(msg) }.
 * Devolve o código de saída (0 ok, 1 erro de uso/plataforma, 2 config inválida).
 */
export function run(cmd, ctx) {
  const { home, platform, nodePath, scriptPath, uid, exec, log } = ctx;
  if (platform !== 'darwin') {
    log('o instalador automático é só para macOS (launchd). Em outro sistema, deixe "node mensageiro/index.mjs" rodando num serviço seu.');
    return 1;
  }
  const plist = plistPath(home);
  const dominio = `gui/${uid}`;
  if (cmd === 'install') {
    const { configFile } = caminhosPadrao(home, {});
    try {
      lerConfig(configFile);
    } catch (err) {
      log(err instanceof Error ? err.message : String(err));
      return 2;
    }
    mkdirSync(dirname(plist), { recursive: true });
    mkdirSync(join(home, '.habblaud'), { recursive: true });
    writeFileSync(plist, gerarPlist({ nodePath, scriptPath, home }));
    chmodSync(plist, 0o600);
    exec('launchctl', ['bootout', `${dominio}/${LABEL}`]); // ignora erro: pode não estar carregado
    const r = exec('launchctl', ['bootstrap', dominio, plist]);
    if (r.status !== 0) {
      log(`launchctl bootstrap falhou (código ${r.status}). Tente: launchctl bootstrap ${dominio} ${plist}`);
      return 1;
    }
    log(`Mensageiro instalado e ligado (${plist}). Logs em ~/.habblaud/mensageiro*.log`);
    return 0;
  }
  if (cmd === 'status') {
    if (!existsSync(plist)) {
      log('Mensageiro: não instalado (rode: npm run mensageiro:install)');
      return 0;
    }
    const r = exec('launchctl', ['print', `${dominio}/${LABEL}`]);
    log(r.status === 0 ? `Mensageiro: instalado e carregado (${plist})` : `Mensageiro: instalado, mas não carregado (${plist}); rode npm run mensageiro:install de novo`);
    return 0;
  }
  if (cmd === 'uninstall') {
    exec('launchctl', ['bootout', `${dominio}/${LABEL}`]);
    if (existsSync(plist)) rmSync(plist);
    log('Mensageiro desligado e removido do launchd.');
    return 0;
  }
  log('uso: node mensageiro/instalar.mjs install | status | uninstall');
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const code = run(process.argv[2] ?? '', {
    home: homedir(),
    platform: process.platform,
    nodePath: process.execPath,
    scriptPath: resolve(dirname(fileURLToPath(import.meta.url)), 'index.mjs'),
    uid: typeof process.getuid === 'function' ? process.getuid() : 501,
    exec: execPadrao,
    log: console.log,
  });
  process.exit(code);
}
```

Atenção ao INS-03: no `status` o teste espera que `exec('launchctl', ['print', ...])` seja chamado, mas a expectativa de `execs` só é checada depois de zerar a lista antes do `uninstall`; está coerente.

- [ ] **Passo 4: Scripts npm e rodar**

Em `package.json`, depois de `"mensageiro"`:

```json
    "mensageiro:install": "node mensageiro/instalar.mjs install",
    "mensageiro:status": "node mensageiro/instalar.mjs status",
    "mensageiro:uninstall": "node mensageiro/instalar.mjs uninstall",
```

Run: `npx vitest run mensageiro/ && npm run typecheck`
Expected: PASS.

- [ ] **Passo 5: Commit**

```bash
git add mensageiro/instalar.mjs mensageiro/instalar.test.ts package.json
git commit -m "feat(mensageiro): instalador launchd (install/status/uninstall)" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

## Fase 1, parte C: servidor e documentação

### Tarefa 14: Arquivos de instalação do servidor (`deploy/escritorio/`)

Nada aqui roda nos testes: são arquivos que o Rafael (ou eu, por SSH) usa no Hostinger. Mesmo assim cada um é conferido por `bash -n` / `caddy validate` quando disponível.

**Files:**
- Create: `deploy/escritorio/Caddyfile`
- Create: `deploy/escritorio/escritorio.env.exemplo`
- Create: `deploy/escritorio/habblaud.service`
- Create: `deploy/escritorio/instalar.sh`
- Create: `docs/escritorio/INSTALACAO.md`
- Create: `docs/escritorio/GABRIEL.md`

- [ ] **Passo 1: `deploy/escritorio/Caddyfile`**

```
# Caddy na frente do Habblaud: HTTPS automático (Let's Encrypt) e repasse para a porta remota (4748).
# Troque DOMINIO_AQUI pelo domínio (ex.: escritorio.exemplo.com ou 187-1-2-3.sslip.io). O instalar.sh faz isso.
DOMINIO_AQUI {
	encode zstd gzip
	request_body {
		max_size 8MB
	}
	reverse_proxy 127.0.0.1:4748 {
		flush_interval -1
	}
}
```

- [ ] **Passo 2: `deploy/escritorio/escritorio.env.exemplo`**

```bash
# Variáveis do Habblaud no servidor do escritório. Copie para /etc/habblaud/escritorio.env (só root lê: chmod 600).
# Gere cada HASH_AQUI com: npm run escritorio:hash -- --name <nome>   (nunca cole a senha em si aqui)
NODE_ENV=production
HOME=/home/escritorio
HABBLAUD_HOST=127.0.0.1
HABBLAUD_PORT=4747
HABBLAUD_DATA_DIR=/srv/escritorio/dados
HABBLAUD_USAGE_DIR=/srv/escritorio/dados/usage

# Espelho das máquinas (um token por Mac; o Mensageiro de cada um usa o mesmo nome e segredo)
HABBLAUD_MIRROR_ROOT=/srv/escritorio/maquinas
HABBLAUD_MIRROR_TOKENS=rafael:HASH_AQUI,gabriel:HASH_AQUI

# Como cada máquina aparece no painel (sigla, nome, cor). Os caminhos são os das pastas espelho.
HABBLAUD_ACCOUNTS='[{"configDir":"/srv/escritorio/maquinas/rafael/.claude","short":"RAF","name":"Rafael","color":"#f08a3c"},{"configDir":"/srv/escritorio/maquinas/gabriel/.claude","short":"GAB","name":"Gabriel","color":"#4aa8e8"}]'

# Login do painel (um por pessoa)
HABBLAUD_REMOTE_USERS=rafael:HASH_AQUI,gabriel:HASH_AQUI
HABBLAUD_REMOTE_ALLOW=permissions,messages
HABBLAUD_REMOTE_HOST=127.0.0.1
HABBLAUD_REMOTE_PORT=4748
HABBLAUD_REMOTE_TRUST_PROXY=127.0.0.1
# O HTTPS é do Caddy; entre Caddy e Habblaud é HTTP dentro do próprio servidor.
HABBLAUD_REMOTE_INSECURE_HTTP=1
HABBLAUD_ALLOWED_HOSTS=DOMINIO_AQUI

# Salas com nome de projeto: "Projeto=pasta,pasta*;Projeto2=..."
HABBLAUD_PROJECT_MAP="Ultrafit=ecom-bodysculpt,ultrafit*;Resulta=resulta*,meu-assistente*;Waters Edge=waters-edge*,alyssa*,kristel*"

HABBLAUD_WORLD=0
HABBLAUD_UPDATE_CHECK=0
```

- [ ] **Passo 3: `deploy/escritorio/habblaud.service`**

```ini
[Unit]
Description=Habblaud (escritório da agência)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=escritorio
Group=escritorio
WorkingDirectory=/opt/habblaud
EnvironmentFile=/etc/habblaud/escritorio.env
ExecStart=/usr/bin/node /opt/habblaud/dist/server/index.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=/srv/escritorio /home/escritorio
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

- [ ] **Passo 4: `deploy/escritorio/instalar.sh`**

```bash
#!/usr/bin/env bash
# Instala o escritório da agência num Ubuntu 24.04 limpo (Hostinger KVM). Rodar como root:
#   DOMINIO=escritorio.exemplo.com bash instalar.sh
# Pode rodar de novo à vontade (atualiza o código e reinicia). Variáveis opcionais: REPO, RAMO.
set -euo pipefail

DOMINIO="${DOMINIO:-}"
REPO="${REPO:-https://github.com/rafagaecommerce/habblaud.git}"
RAMO="${RAMO:-escritorio}"
APP=/opt/habblaud
ENV_FILE=/etc/habblaud/escritorio.env

if [[ $EUID -ne 0 ]]; then echo "rode como root (sudo bash instalar.sh)"; exit 1; fi
if [[ -z "$DOMINIO" ]]; then
  IP=$(curl -fsS https://api.ipify.org || hostname -I | awk '{print $1}')
  DOMINIO="${IP//./-}.sslip.io"
  echo "DOMINIO não informado: usando $DOMINIO (aponta para este IP automaticamente)"
fi

echo "== pacotes"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl git ufw fail2ban debian-keyring debian-archive-keyring apt-transport-https ca-certificates gnupg

if ! command -v node >/dev/null || [[ "$(node -v | cut -c2-3)" -lt 22 ]]; then
  echo "== Node 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null; then
  echo "== Caddy"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

echo "== usuário e pastas"
id -u escritorio >/dev/null 2>&1 || useradd --system --create-home --home-dir /home/escritorio --shell /usr/sbin/nologin escritorio
mkdir -p /srv/escritorio/dados/usage /srv/escritorio/maquinas /etc/habblaud
chown -R escritorio:escritorio /srv/escritorio /home/escritorio
chmod 750 /srv/escritorio

echo "== código"
if [[ -d $APP/.git ]]; then
  git -C "$APP" fetch --depth 1 origin "$RAMO"
  git -C "$APP" checkout -q FETCH_HEAD
else
  git clone --depth 1 --branch "$RAMO" "$REPO" "$APP"
fi
cd "$APP"
npm ci --no-audit --no-fund
npm run build
chown -R escritorio:escritorio "$APP"

if [[ ! -f $ENV_FILE ]]; then
  echo "== configuração inicial"
  sed "s/DOMINIO_AQUI/$DOMINIO/g" deploy/escritorio/escritorio.env.exemplo > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
fi

echo "== systemd"
cp deploy/escritorio/habblaud.service /etc/systemd/system/habblaud.service
systemctl daemon-reload
systemctl enable habblaud >/dev/null

echo "== Caddy"
sed "s/DOMINIO_AQUI/$DOMINIO/g" deploy/escritorio/Caddyfile > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile
systemctl enable caddy >/dev/null
systemctl restart caddy

echo "== firewall"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
systemctl enable fail2ban >/dev/null
systemctl restart fail2ban

if grep -q HASH_AQUI "$ENV_FILE"; then
  echo
  echo "FALTA: edite $ENV_FILE e troque cada HASH_AQUI pelo hash gerado com 'npm run escritorio:hash -- --name <nome>'."
  echo "Depois: systemctl restart habblaud && journalctl -u habblaud -f"
else
  systemctl restart habblaud
  sleep 2
  systemctl --no-pager --lines=5 status habblaud || true
  echo
  echo "Pronto: https://$DOMINIO"
fi
```

Rodar `bash -n deploy/escritorio/instalar.sh` (só checa a sintaxe). Expected: sem saída. Dar `chmod +x deploy/escritorio/instalar.sh`.

- [ ] **Passo 5: `docs/escritorio/INSTALACAO.md`**

Escrever em português simples, para o Rafael, com estas seções e exatamente estes comandos:

```markdown
# Escritório da agência: instalação

O que é: um Habblaud rodando num servidor na nuvem (Hostinger) que mostra, num só painel com login, o que os agentes
do Claude Code estão fazendo no Mac do Rafael e no Mac do Gabriel. Cada Mac roda um programinha (o Mensageiro) que
manda para o servidor os arquivos que o Habblaud lê.

## 1. Servidor (uma vez)

1. Contrate o Hostinger KVM 2 com Ubuntu 24.04 (região São Paulo) e cole sua chave SSH pública.
2. (Opcional) Crie um registro A `escritorio.SEUDOMINIO` apontando para o IP do servidor. Sem domínio, o instalador
   usa `<ip-com-hifens>.sslip.io`, que já funciona com HTTPS.
3. Entre no servidor e rode:

    ```bash
    ssh root@IP_DO_SERVIDOR
    curl -fsSL https://raw.githubusercontent.com/rafagaecommerce/habblaud/escritorio/deploy/escritorio/instalar.sh -o instalar.sh
    DOMINIO=escritorio.SEUDOMINIO bash instalar.sh
    ```

4. Gere os hashes (um por pessoa para o painel, um por máquina para o Mensageiro). No próprio servidor:

    ```bash
    cd /opt/habblaud
    npm run escritorio:hash -- --name rafael     # senha do painel do Rafael
    npm run escritorio:hash -- --name gabriel    # senha do painel do Gabriel
    npm run escritorio:hash -- --name rafael     # segredo da MÁQUINA do Rafael (outro segredo, não a senha)
    npm run escritorio:hash -- --name gabriel    # segredo da MÁQUINA do Gabriel
    ```

   Cada comando imprime uma linha `nome:scrypt:...`. Cole as duas primeiras em `HABBLAUD_REMOTE_USERS` e as duas
   últimas em `HABBLAUD_MIRROR_TOKENS` dentro de `/etc/habblaud/escritorio.env` (`nano /etc/habblaud/escritorio.env`).
5. `systemctl restart habblaud` e abra `https://SEU-DOMINIO` no navegador: tela de login.

## 2. Cada Mac (Rafael e Gabriel)

```bash
git clone -b escritorio https://github.com/rafagaecommerce/habblaud.git ~/agencia-escritorio/habblaud
cd ~/agencia-escritorio/habblaud
mkdir -p ~/.habblaud
cat > ~/.habblaud/mensageiro.json <<'EOF'
{ "servidor": "https://SEU-DOMINIO", "maquina": "rafael", "token": "SEGREDO-DA-MAQUINA" }
EOF
chmod 600 ~/.habblaud/mensageiro.json
npm run mensageiro:install
npm run mensageiro:status
```

Para a barra de uso do plano (quanto da cota semanal já foi) aparecer no painel, rode também `npm run usage:install`
no Mac (grava `~/.habblaud/usage`, que o Mensageiro envia).

## 3. Atualizar

Servidor: `DOMINIO=... bash /opt/habblaud/deploy/escritorio/instalar.sh` de novo. Mac: `git pull` e
`npm run mensageiro:install` de novo.

## 4. Se algo der errado

- Painel não abre: `journalctl -u habblaud -n 50` e `journalctl -u caddy -n 50` no servidor.
- Máquina aparece "sem contato há mais de 10 min": o Mensageiro parou. No Mac: `npm run mensageiro:status` e
  `tail -50 ~/.habblaud/mensageiro.log`.
- Token recusado (401 no log do Mensageiro): o segredo em `mensageiro.json` não bate com o hash em
  `HABBLAUD_MIRROR_TOKENS`.
- Trocar uma senha: gere um hash novo, troque no `.env`, `systemctl restart habblaud`. As sessões daquela pessoa
  caem; as da outra ficam.
```

- [ ] **Passo 6: `docs/escritorio/GABRIEL.md`**

Um prompt pronto para o Gabriel colar no Claude Code dele (ele não lê artifacts do Rafael). Conteúdo:

```markdown
# Para o Gabriel: ligar o seu Mac ao escritório

Cole isto no Claude Code (na pasta inicial, `cd ~`), trocando SEU-DOMINIO e SEGREDO pelo que o Rafael mandar:

---

Preciso ligar meu Mac ao painel do escritório da agência (um Habblaud na nuvem). Faça, nesta ordem, e me explique
cada passo em português simples:

1. `git clone -b escritorio https://github.com/rafagaecommerce/habblaud.git ~/agencia-escritorio/habblaud` e
   `cd ~/agencia-escritorio/habblaud && npm ci`.
2. Crie `~/.habblaud/mensageiro.json` com `{ "servidor": "https://SEU-DOMINIO", "maquina": "gabriel", "token": "SEGREDO" }`
   e `chmod 600` nele.
3. Rode `npm run mensageiro:install` e depois `npm run mensageiro:status`; me mostre a saída.
4. Rode `npm run usage:install` (barra de uso do plano no painel).
5. Confira `tail -20 ~/.habblaud/mensageiro.log`: deve dizer "Mensageiro ligado". Se aparecer 401, o token está errado.

Requisito: Node 22 ou mais novo (`node -v`). Se for mais velho, instale pelo site nodejs.org antes.

---

Depois abra https://SEU-DOMINIO no navegador, entre com usuário `gabriel` e a senha que o Rafael te passou.
```

- [ ] **Passo 7: Commit**

```bash
chmod +x deploy/escritorio/instalar.sh && bash -n deploy/escritorio/instalar.sh
git add deploy/escritorio docs/escritorio
git commit -m "docs(escritorio): instalação no servidor (Caddy + systemd), env de exemplo e guia do Gabriel" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Tarefa 15: Fechamento da Fase 1 (i18n, CHANGELOG, README do Mensageiro, suíte inteira)

**Files:**
- Modify: `shared/locales/en.ts`, `shared/locales/es.ts`, `shared/locales/fr.ts`
- Modify: `CHANGELOG.md` (seção `## [Não lançado]`)
- Create: `mensageiro/README.md`

- [ ] **Passo 1: Descobrir as chaves que faltam**

Run: `npm run i18n:check`
Expected: lista de textos `tr('...')` sem tradução, por idioma. São os textos novos das Tarefas 1 a 10 (ex.: `'offset diferente do tamanho atual do arquivo ({0} bytes)'`, `'token de máquina inválido'`, `'máquina sem contato há mais de 10 min'`, `'espelho de máquinas desligado (HABBLAUD_MIRROR_TOKENS)'`, `'só máquinas com token (Authorization: Bearer nome:segredo)'`, `'acesso remoto desligado: HABBLAUD_REMOTE_USERS com entrada inválida ({0}); formato usuario:hash,usuario:hash'`, `'usuário desconhecido: {0}'`, `'nome inválido: ...'`, `'o segredo precisa ter pelo menos {0} caracteres'` etc.).

- [ ] **Passo 2: Traduzir**

Para CADA texto listado, acrescentar uma linha no final do objeto `EN` em `shared/locales/en.ts`, `ES` em `es.ts` e `FR` em `fr.ts`, no formato já usado no arquivo (chave = texto PT exato, valor = tradução, mantendo os `{0}`/`{1}`). Exemplo em `en.ts`:

```ts
  'token de máquina inválido': 'invalid machine token',
  'máquina sem contato há mais de 10 min': 'machine out of contact for more than 10 min',
  'offset diferente do tamanho atual do arquivo ({0} bytes)': 'offset differs from the current file size ({0} bytes)',
```

Nunca adicionar chave que já exista (vira erro de compilação). Rodar `npm run i18n:check` até sair limpo.

- [ ] **Passo 3: CHANGELOG**

Em `CHANGELOG.md`, logo abaixo de `## [Não lançado]`:

```markdown
### Adicionado

- **Escritório da agência (várias máquinas num painel).** Novo espelho de máquinas: cada Mac roda o **Mensageiro**
  (`npm run mensageiro:install`) que envia transcripts, registro de sessões e uso do plano para um Habblaud central;
  no servidor, `HABBLAUD_MIRROR_TOKENS=maquina:hash,...` liga as rotas `/api/mirror/*` (token por máquina, gerado
  com `npm run escritorio:hash`). Cada máquina vira uma conta a mais, sem checagem de PID, e aparece "sem contato"
  quando o Mensageiro para por mais de 10 min.
- **Vários logins no painel remoto.** `HABBLAUD_REMOTE_USERS=usuario:hash,usuario:hash` (o par
  `HABBLAUD_REMOTE_USER`/`_PASSWORD_HASH` continua valendo). O cookie de sessão passa a `v2.<usuário>...`: sessões
  antigas pedem login de novo uma vez; trocar a senha de alguém derruba só as sessões dessa pessoa.
- **Salas com nome de projeto.** `HABBLAUD_PROJECT_MAP="Ultrafit=ecom-*,ultrafit*;Resulta=resulta*"` nomeia a sala
  "Projeto · pasta" quando ninguém a renomeou.
- Pasta `deploy/escritorio/` (instalador para Ubuntu com Caddy + systemd) e `docs/escritorio/`.
```

- [ ] **Passo 4: `mensageiro/README.md`**

```markdown
# Mensageiro

Programa pequeno (Node ≥ 22, sem dependências) que fica aberto no Mac e envia para o Habblaud do escritório, em tempo
quase real, os arquivos que ele lê: `~/.claude/projects/**/*.jsonl`, `~/.claude/sessions/*.json` e
`~/.habblaud/usage/**`. Só manda o que mudou (transcripts por acréscimo, os outros inteiros).

- Config: `~/.habblaud/mensageiro.json` → `{ "servidor": "https://...", "maquina": "nome", "token": "segredo" }`
- Ligar sempre: `npm run mensageiro:install` (launchd); `npm run mensageiro:status`; `npm run mensageiro:uninstall`
- Rodar à mão: `npm run mensageiro`
- Logs: `~/.habblaud/mensageiro.log` (e `mensageiro.out.log`/`mensageiro.err.log` do launchd)
- Estado: `~/.habblaud/mensageiro-estado.json` (o que já foi enviado; pode apagar, ele refaz)

Na primeira vez sobem só arquivos mexidos nos últimos 7 dias. A cada 30 s ele confere tudo de novo (e esse contato é o
que mantém a máquina "online" no painel). Servidor fora do ar: tenta de novo com espera crescente (1 s → 60 s).

Arquivos: `lib.mjs` (peças puras), `index.mjs` (programa), `instalar.mjs` (launchd), `proxy.mjs` (Fase 2: repassa os
hooks locais do Claude Code para o servidor). Testes: `*.test.ts` (vitest).
```

- [ ] **Passo 5: Suíte inteira**

Run: `npm test && npm run typecheck && npm run i18n:check && npm run build`
Expected: tudo verde; `dist/server/index.js` gerado.

- [ ] **Passo 6: Commit**

```bash
git add shared/locales CHANGELOG.md mensageiro/README.md
git commit -m "chore(escritorio): traduções, CHANGELOG e README do Mensageiro (fecha a Fase 1)" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

## Fase 2: agir de longe (aprovar permissões e mandar recados)

Hoje os hooks do Claude Code em cada Mac falam com `http://127.0.0.1:4747` (o Habblaud local). Na Fase 2 o Mensageiro abre essa mesma porta no Mac e repassa só as rotas dos hooks para o servidor, com o token da máquina. No servidor, uma requisição autenticada por máquina passa a contar como "do próprio computador" para permissões e mensagens. Assim, o Rafael aprova no painel (pela internet) um pedido que nasceu no Mac do Gabriel, e o hook do Gabriel recebe a resposta.

### Tarefa 16: Rotas de hooks aceitam máquinas autenticadas (servidor)

**Files:**
- Modify: `server/mirror/http.ts` (`isMachinePath`)
- Modify: `server/http/app.ts` (`trusted`, bloco local-only)
- Modify: `server/index.ts` (gate `allows: isMachinePath`)
- Test: `server/mirror/machine-paths.test.ts`

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// server/mirror/machine-paths.test.ts
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountsService } from '../accounts/service';
import { createApiHandler, sendJson } from '../http/app';
import { createRequestGuard } from '../http/guard';
import { createRemoteGate, LoginThrottle, machineOf, RemoteSessions } from '../http/remote';
import { Hub } from '../http/sse';
import { setQuiet } from '../log';
import { NameStore } from '../model/names';
import { Office } from '../model/office';
import { hashPassword, parsePasswordHash } from '../remote/password';
import { tempDir } from '../test/fixtures';
import { isMachinePath } from './http';
import { MachineAuth, parseMirrorTokens } from './tokens';

setQuiet(true);
const HASH = await hashPassword('segredo-muito-longo', 10);
const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

describe('isMachinePath', () => {
  it('MPT-01 cobre o espelho e as rotas dos hooks, nada mais', () => {
    for (const p of ['/api/mirror/state', '/api/mirror/append', '/api/mirror/delete', '/api/permissions', '/api/permissions/abc/wait', '/api/mod/inbox', '/api/mod/inbox/ack', '/api/mod/summary']) {
      expect(isMachinePath(p), p).toBe(true);
    }
    for (const p of ['/api/state', '/api/pty', '/api/world', '/api/host/x', '/api/codex/y', '/api/permissions/abc', '/login']) {
      expect(isMachinePath(p), p).toBe(false);
    }
  });
});

describe('hooks pela porta remota com token de máquina', () => {
  async function start() {
    const tmp = tempDir();
    cleanups.push(tmp.cleanup);
    const accounts = new AccountsService({ dirs: [tmp.dir], home: tmp.dir, env: {}, onChange: () => {} });
    const office = new Office({ names: new NameStore(null), version: 't', startedAt: Date.now(), accounts: (s) => accounts.list(s), sources: () => [], accountName: () => undefined });
    const hub = new Hub(office, { throttleMs: 10 });
    hub.start();
    cleanups.push(() => hub.stop());
    const seen: string[] = [];
    const api = createApiHandler({
      office,
      hub,
      accounts,
      sources: () => [],
      version: 't',
      inDocker: true,
      permissions: (req, res, path) => { seen.push(path); req.resume(); sendJson(res, 200, { ok: true }); },
      remote: { is: () => true, allows: () => false, machine: machineOf },
    } as never);
    const machines = parseMirrorTokens(`rafael:${HASH}`).machines;
    const machineAuth = new MachineAuth(machines);
    const cfg = { user: 'ana', passwordHash: parsePasswordHash(HASH)!, passwordHashText: HASH };
    const gate = createRemoteGate({
      config: cfg,
      sessions: new RemoteSessions(Buffer.alloc(32, 1), cfg),
      secure: false,
      throttle: new LoginThrottle(),
      machines: { identify: (h) => machineAuth.identify(h), allows: isMachinePath, handle: (req, res, url) => { if (!api(req, res, url)) { req.resume(); sendJson(res, 404, { error: 'nada' }); } } },
    });
    const guard = createRequestGuard({ allowedHosts: new Set(['127.0.0.1']) });
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (guard(req, res)) return;
      if (gate(req, res, url)) return;
      if (!api(req, res, url)) { req.resume(); sendJson(res, 404, { error: 'nada' }); }
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    cleanups.push(() => server.close());
    return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
  }

  it('MPT-02 POST /api/permissions com Bearer de máquina chega ao handler; sem token, 401', async () => {
    const { base, seen } = await start();
    const ok = await fetch(`${base}/api/permissions`, {
      method: 'POST',
      headers: { Authorization: 'Bearer rafael:segredo-muito-longo', 'Content-Type': 'application/json' },
      body: '{"x":1}',
    });
    expect(ok.status).toBe(200);
    expect(seen).toEqual(['/api/permissions']);
    const sem = await fetch(`${base}/api/permissions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(sem.status).toBe(401);
    // /api/pty NUNCA, nem com token (não está em isMachinePath → cai no 401 do gate)
    const pty = await fetch(`${base}/api/pty`, { method: 'POST', headers: { Authorization: 'Bearer rafael:segredo-muito-longo', 'Content-Type': 'application/json' }, body: '{}' });
    expect(pty.status).toBe(401);
  });
});
```

Se `createApiHandler` exigir mais campos obrigatórios em `ApiDeps` do que o teste dá, copiar o jeito do harness em `server/mirror/app.test.ts` (Tarefa 6) e manter o `as never` só se for inevitável.

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run server/mirror/machine-paths.test.ts`
Expected: FAIL (`isMachinePath` não exportado).

- [ ] **Passo 3: Implementar**

Em `server/mirror/http.ts`, depois de `isMirrorPath`:

```ts
/**
 * Rotas que uma máquina autenticada (Bearer nome:segredo) pode usar pela porta remota: o espelho e as rotas que os
 * hooks/plugins do Claude Code chamam em http://127.0.0.1:4747 (o Mensageiro as repassa de cada Mac, Fase 2).
 */
export function isMachinePath(path: string): boolean {
  return (
    isMirrorPath(path) ||
    path === '/api/permissions' ||
    /^\/api\/permissions\/[^/]+\/wait$/.test(path) ||
    path === '/api/mod/inbox' ||
    path === '/api/mod/inbox/ack' ||
    path === '/api/mod/summary'
  );
}
```

Em `server/http/app.ts`, dentro de `createApiHandler`, trocar a definição de `trusted` por:

```ts
  // Uma máquina autenticada (Mensageiro com token) vale como "o próprio computador" para hooks: o pedido nasceu lá.
  const trusted = (req: IncomingMessage, feature?: RemoteFeature): boolean =>
    !!machineName(req) || (isRemote(req) ? !!feature && !!deps.remote?.allows(feature) : isLoopbackHost(req.headers.host));
```

(`machineName` já existe desde a Tarefa 6; o bloco `if (isRemote(req) && isLocalOnlyPath(path) && !machineName(req))` também.)

Em `server/index.ts`, no `createRemoteGate`, trocar `allows: isMirrorPath` por `allows: isMachinePath` e ajustar o import de `./mirror/http` (`createMirrorRoutes, isMachinePath`; remover `isMirrorPath` se ficar sem uso).

- [ ] **Passo 4: Rodar e ver passar**

Run: `npx vitest run server/mirror/ server/http/ && npm run typecheck`
Expected: PASS.

- [ ] **Passo 5: Commit**

```bash
git add server/mirror/http.ts server/http/app.ts server/index.ts server/mirror/machine-paths.test.ts
git commit -m "feat(mirror): máquinas autenticadas usam as rotas dos hooks (permissões, inbox, summary)" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Tarefa 17: Proxy local dos hooks (`mensageiro/proxy.mjs`)

Abre `http://127.0.0.1:4747` no Mac (a porta que os hooks já usam) e repassa para `<servidor>/api/...` com o token da máquina. Só as rotas da lista; o resto 404.

**Files:**
- Create: `mensageiro/proxy.mjs`
- Test: `mensageiro/proxy.test.ts`

- [ ] **Passo 1: Escrever o teste que falha**

```ts
// mensageiro/proxy.test.ts
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ROTAS, TIMEOUT_MS, criarProxy, rotaPermitida } from './proxy.mjs';

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

describe('rotaPermitida', () => {
  it('PRX-01 só as rotas dos hooks', () => {
    for (const p of ['/api/permissions', '/api/permissions/abc/wait', '/api/mod/inbox', '/api/mod/inbox/ack', '/api/mod/summary']) expect(rotaPermitida(p), p).toBe(true);
    for (const p of ['/api/state', '/api/pty', '/api/mirror/state', '/', '/api/permissions/abc']) expect(rotaPermitida(p), p).toBe(false);
    expect(ROTAS.length).toBeGreaterThan(0);
    expect(TIMEOUT_MS).toBe(60_000);
  });
});

describe('criarProxy', () => {
  async function fakeServer(handler: http.RequestListener) {
    const s = http.createServer(handler);
    await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
    cleanups.push(() => s.close());
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  }

  it('PRX-02 repassa método, caminho, query, corpo e resposta; acrescenta o Bearer', async () => {
    const vistos: Array<{ method?: string; url?: string; auth?: string; body: string }> = [];
    const servidor = await fakeServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        vistos.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
        res.writeHead(201, { 'Content-Type': 'application/json', 'X-Teste': 'sim' });
        res.end('{"id":"p1"}');
      });
    });
    const logs: string[] = [];
    const proxy = criarProxy({ config: { servidor, maquina: 'rafael', token: 'seg', proxy: true, porta: 0 }, porta: 0, log: (m: string) => logs.push(m) });
    const port = await proxy.iniciar();
    cleanups.push(() => proxy.parar());
    const r = await fetch(`http://127.0.0.1:${port}/api/mod/summary?account=.claude&session=s1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"a":1}' });
    expect(r.status).toBe(201);
    expect(r.headers.get('x-teste')).toBe('sim');
    expect(await r.json()).toEqual({ id: 'p1' });
    expect(vistos).toEqual([{ method: 'POST', url: '/api/mod/summary?account=.claude&session=s1', auth: 'Bearer rafael:seg', body: '{"a":1}' }]);
  });

  it('PRX-03 rota fora da lista: 404 local, sem tocar no servidor; servidor fora do ar: 502', async () => {
    let chamadas = 0;
    const servidor = await fakeServer((_req, res) => { chamadas++; res.end('{}'); });
    const proxy = criarProxy({ config: { servidor, maquina: 'rafael', token: 'seg', proxy: true, porta: 0 }, porta: 0, log: () => {} });
    const port = await proxy.iniciar();
    cleanups.push(() => proxy.parar());
    const r = await fetch(`http://127.0.0.1:${port}/api/state`);
    expect(r.status).toBe(404);
    expect(chamadas).toBe(0);
    const morto = criarProxy({ config: { servidor: 'http://127.0.0.1:9', maquina: 'rafael', token: 'seg', proxy: true, porta: 0 }, porta: 0, log: () => {} });
    const port2 = await morto.iniciar();
    cleanups.push(() => morto.parar());
    const r2 = await fetch(`http://127.0.0.1:${port2}/api/permissions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(r2.status).toBe(502);
  });
});
```

- [ ] **Passo 2: Rodar e ver falhar**

Run: `npx vitest run mensageiro/proxy.test.ts`
Expected: FAIL (`Cannot find module './proxy.mjs'`).

- [ ] **Passo 3: Implementar `mensageiro/proxy.mjs`**

```js
// mensageiro/proxy.mjs
// Abre no Mac a porta que os hooks do Claude Code já usam (127.0.0.1:4747) e repassa só as rotas deles para o servidor
// do escritório, com o token da máquina. Assim um pedido de permissão nascido aqui aparece no painel na nuvem.
import http from 'node:http';

export const ROTAS = [/^\/api\/permissions$/, /^\/api\/permissions\/[^/]+\/wait$/, /^\/api\/mod\/inbox$/, /^\/api\/mod\/inbox\/ack$/, /^\/api\/mod\/summary$/];
/** O /wait do hook de permissão fica pendurado esperando a resposta humana: precisa de folga. */
export const TIMEOUT_MS = 60_000;

export function rotaPermitida(pathname) {
  return ROTAS.some((re) => re.test(pathname));
}

function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => resolve(Buffer.concat(partes)));
    req.on('error', reject);
  });
}

/**
 * criarProxy({ config, porta = config.porta, fetchImpl = fetch, log }) → { iniciar(): Promise<porta>, parar() }.
 * porta 0 = qualquer livre (testes). Erros de porta ocupada (EADDRINUSE) rejeitam a promessa de iniciar().
 */
export function criarProxy({ config, porta = config.porta, fetchImpl = fetch, log = console.log }) {
  const auth = `Bearer ${config.maquina}:${config.token}`;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (!rotaPermitida(url.pathname)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'o Mensageiro só repassa as rotas dos hooks (permissões, inbox, summary)' }));
      return;
    }
    try {
      const corpo = await lerCorpo(req);
      const headers = { Authorization: auth };
      if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
      let resp;
      try {
        resp = await fetchImpl(`${config.servidor}${url.pathname}${url.search}`, {
          method: req.method,
          headers,
          body: req.method === 'GET' || req.method === 'HEAD' ? undefined : corpo,
          signal: ctrl.signal,
        });
      } finally {
        clearTimeout(t);
      }
      const out = {};
      for (const [k, v] of resp.headers) if (!['transfer-encoding', 'connection', 'content-encoding', 'content-length'].includes(k)) out[k] = v;
      const bytes = Buffer.from(await resp.arrayBuffer());
      res.writeHead(resp.status, out);
      res.end(bytes);
    } catch (err) {
      log(`proxy: não consegui falar com ${config.servidor} (${err instanceof Error ? err.message : err})`);
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'servidor do escritório fora de alcance' }));
      } else res.destroy();
    }
  });
  return {
    iniciar() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(porta, '127.0.0.1', () => {
          server.off('error', reject);
          resolve(server.address().port);
        });
      });
    },
    parar() {
      server.close();
    },
  };
}
```

- [ ] **Passo 4: Rodar e ver passar**

Run: `npx vitest run mensageiro/proxy.test.ts`
Expected: PASS (3 testes).

- [ ] **Passo 5: Commit**

```bash
git add mensageiro/proxy.mjs mensageiro/proxy.test.ts
git commit -m "feat(mensageiro): proxy local das rotas dos hooks para o servidor" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Tarefa 18: Ligar o proxy no Mensageiro e documentar a Fase 2

**Files:**
- Modify: `mensageiro/index.mjs` (`main()` sobe o proxy)
- Modify: `mensageiro/README.md`, `docs/escritorio/INSTALACAO.md`, `docs/escritorio/GABRIEL.md`, `CHANGELOG.md`

- [ ] **Passo 1: `main()` em `mensageiro/index.mjs`**

Acrescentar o import `import { criarProxy } from './proxy.mjs';` e, dentro de `main()`, logo depois de `m.iniciar();`:

```js
  let proxy;
  if (config.proxy !== false) {
    proxy = criarProxy({ config, porta: config.porta, log });
    try {
      const porta = await proxy.iniciar();
      log(`proxy dos hooks ligado em http://127.0.0.1:${porta} → ${config.servidor}`);
    } catch (err) {
      proxy = undefined;
      if (err && err.code === 'EADDRINUSE') {
        log(`a porta ${config.porta} já está em uso (um Habblaud local?). Ou feche-o, ou mude a porta dele com HABBLAUD_PORT=4749, ou ponha "proxy": false em mensageiro.json. Seguindo só com o envio de arquivos.`);
      } else {
        log(`proxy não subiu: ${err instanceof Error ? err.message : err}`);
      }
    }
  }
```

e em `sair()` acrescentar `proxy?.parar();` antes de `m.parar();`.

Não há teste novo aqui (o `main()` não roda nos testes); a lógica testável já está em `proxy.test.ts` e `lib.test.ts` (campo `proxy`/`porta` do `validateConfig`).

- [ ] **Passo 2: Documentação**

`mensageiro/README.md`: acrescentar a seção

```markdown
## Aprovar permissões e mandar recados pelo painel (Fase 2)

O Mensageiro também abre `http://127.0.0.1:4747` no Mac (a porta que os hooks do Claude Code já usam) e repassa só as
rotas dos hooks para o servidor. Para isso funcionar, os hooks precisam estar instalados no Mac:
`npm run hooks:install` (permissões) e o plugin `habblaud-mensagens` (recados). Se você também roda um Habblaud local
nesse Mac, mude a porta dele (`HABBLAUD_PORT=4749`) ou desligue o proxy com `"proxy": false` em `mensageiro.json`.
```

`docs/escritorio/INSTALACAO.md`, seção "2. Cada Mac": acrescentar ao bloco de comandos, depois de `npm run mensageiro:status`:

```bash
npm run hooks:install        # permissões pelo painel
npm run mensageiro:install   # de novo, para o Mensageiro recarregar com o proxy
```

e a frase: "Com isso, quando o Claude Code pedir uma permissão ('Do you want to…') em qualquer um dos Macs, o pedido aparece no painel e quem estiver logado pode aprovar ou recusar; o terminal continua mostrando o diálogo e vale quem responder primeiro."

`docs/escritorio/GABRIEL.md`: acrescentar o passo `6. Rode npm run hooks:install e depois npm run mensageiro:install de novo (isso deixa o Rafael aprovar permissões do seu Claude pelo painel).`

`CHANGELOG.md`, dentro de `### Adicionado` de "Não lançado":

```markdown
- **Agir de longe.** Pela porta remota, uma máquina com token (o Mensageiro) usa as rotas dos hooks (`/api/permissions`,
  `/api/mod/inbox`, `/api/mod/summary`); o Mensageiro abre `127.0.0.1:4747` no Mac e repassa só essas rotas. Quem está
  logado no painel aprova permissões e manda recados para qualquer máquina do time.
```

- [ ] **Passo 3: Suíte inteira e commit**

Run: `npm test && npm run typecheck && npm run i18n:check && npm run build`
Expected: tudo verde.

```bash
git add mensageiro/index.mjs mensageiro/README.md docs/escritorio CHANGELOG.md
git commit -m "feat(mensageiro): liga o proxy dos hooks e documenta a Fase 2" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

## Depois do plano: colocar no ar

Fora do escopo das tarefas (depende de conta do Rafael): contratar o Hostinger, rodar `instalar.sh`, gerar os 4 hashes, preencher o `.env`, instalar o Mensageiro nos dois Macs (GABRIEL.md). Checklist de aceite, no painel:

1. Login com `rafael` e com `gabriel` funciona; senha errada dá "Usuário ou senha incorretos".
2. Com o Claude Code aberto num Mac, o agente aparece na sala certa ("Resulta · resulta-landing") em até 30 s.
3. Fechar o Mensageiro de um Mac: em 10 min a fonte mostra "máquina sem contato" e os agentes dela somem.
4. (Fase 2) Um "Do you want to…" num Mac aparece no painel; aprovar pelo painel libera o terminal.

## Revisão do plano (feita ao escrever)

- **Cobertura da spec:** servidor central com login por pessoa (T7, T14); espelho por máquina com token (T1, T3, T4, T5, T6, T10); Mensageiro sempre ligado (T11–T13); máquina offline visível (T8); salas por projeto (T9); aprovar/recados de longe (T16–T18); instalação reproduzível e guia do Gabriel (T14); CHANGELOG/i18n (T15). Fora da spec e deixado fora de propósito: cor por projeto (Desvio 2) e painel de métricas de custo (não pedido).
- **Nomes que atravessam tarefas (conferidos):** `parseMirrorTokens`, `MachineAuth.identify`, `MACHINE_RE` (T1 → T3, T10, T16); `MirrorStore.{ensure, claudeDirs, isMirrorDir, machineOf, online, touch, target, append, remove, state, cleanup}` (T3 → T4, T8, T10); `createMirrorRoutes`, `isMirrorPath`, `isMachinePath` (T4/T16 → T6, T10); `machineOf`, `MachineGate`, `RemoteGateDeps.machines` (T5 → T6, T10, T16); `ApiDeps.mirror`, `ApiDeps.remote.machine`, `machineName` (T6 → T10, T16); `parseRemoteUsers`, `RemoteConfig.users`, `RemoteSessions.issue(user)`/`user(token)` (T7 → T10 via `config.remote`); `WatcherOptions.mirror` (T8 → T10); `projectRoomName` (T9 → T10); `parseMirrorConfig` (T10); `validateConfig`, `relPathOf`, `planUpload`, `chunks`, `appendBody`, `wantedInitially`, `nextBackoff` (T11 → T12); `caminhosPadrao`, `lerConfig`, `criarMensageiro` (T12 → T13, T18); `criarProxy`, `rotaPermitida` (T17 → T18).
- **Rotas e formatos:** `GET /api/mirror/state → {machine, files, lastSeenAt?, now}`, `POST /api/mirror/append {path, offset, bytes}` → `200 {ok, size}` / `409 {error, size}`, `POST /api/mirror/delete {path}`; o Mensageiro (T12) e o servidor falso do teste MSG usam exatamente isso. Caminhos aceitos (`store.target`) e os que o Mensageiro gera (`relPathOf`) batem: `.claude/projects/<pasta>/**/*.jsonl`, `.claude/sessions/<x>.json`, `usage/<x>.json`, `usage/context/<x>.json`.
