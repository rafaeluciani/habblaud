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
import { createMessageRoutes } from '../messages/http';
import { MessageRegistry } from '../messages/registry';
import { tempDir } from '../test/fixtures';
import { createMirrorRoutes, isMachinePath, isMirrorPath } from './http';
import { MirrorStore } from './store';
import { MachineAuth, parseMirrorTokens } from './tokens';

setQuiet(true);

const SECRET = Buffer.alloc(32, 7);
const HASH_TEXT = await hashPassword('senha-do-painel', 10);
const CFG = { user: 'ana', passwordHash: parsePasswordHash(HASH_TEXT)!, passwordHashText: HASH_TEXT };
const MACHINE_HASH = await hashPassword('segredo-rafael-1', 10);
const MACHINE_HASH_GABRIEL = await hashPassword('segredo-gabriel-1', 10);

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
  // null = sem Authorization (undefined cairia no valor padrão e mandaria o token válido).
  const post = (path: string, body: unknown, auth: string | null = AUTH) =>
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
    expect((await post('/api/mirror/append', { path: SESS, offset: 0, bytes: 'YQ==' }, null)).status).toBe(401);
    expect((await post('/api/mirror/append', { path: SESS, offset: 0, bytes: 'YQ==' }, 'Bearer rafael:nope')).status).toBe(401);
    // /api/access não está em isMirrorPath: o Bearer é ignorado e a rota exige o login do painel
    expect((await fetch(`${base}/api/access`, { headers: { Authorization: AUTH } })).status).toBe(401);
  });

  it('APP-03 com o espelho desligado, /api/mirror/* responde 404 explicando', async () => {
    const { base, AUTH } = await start(false);
    const r = await fetch(`${base}/api/mirror/state`, { headers: { Authorization: AUTH } });
    expect(r.status).toBe(404);
    expect(((await r.json()) as { error: string }).error).toMatch(/HABBLAUD_MIRROR_TOKENS/);
  });

  it('APP-04 sessão do painel (cookie) sem Bearer recebe 401 em /api/mirror/state', async () => {
    const { base, store } = await start();
    const login = await fetch(`${base}/api/remote/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: 'ana', password: 'senha-do-painel' }),
    });
    expect(login.status).toBe(200);
    const cookie = (login.headers.getSetCookie()[0] ?? '').split(';')[0];
    expect(cookie).toMatch(/^habblaud_remote=/);
    // O cookie vale para o resto do painel...
    expect((await fetch(`${base}/api/access`, { headers: { Cookie: cookie } })).status).toBe(200);
    // ...mas não abre o espelho: lá só entra máquina com token.
    const r = await fetch(`${base}/api/mirror/state`, { headers: { Cookie: cookie } });
    expect(r.status).toBe(401);
    expect(((await r.json()) as { error: string }).error).toMatch(/Bearer/);
    const w = await fetch(`${base}/api/mirror/append`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ path: SESS, offset: 0, bytes: 'YQ==' }),
    });
    expect(w.status).toBe(401);
    expect(store.state('rafael').files[SESS]).toBeUndefined();
  });
});

describe('hooks de duas máquinas espelho', () => {
  /** Duas máquinas (rafael e gabriel), um agente principal em cada, mensagens ligadas. */
  async function startTwo() {
    const t = tempDir();
    cleanups.push(t.cleanup);
    const store = new MirrorStore({ root: join(t.dir, 'maquinas'), usageDir: join(t.dir, 'usage') });
    store.ensure(['rafael', 'gabriel']);
    // Como no index.ts: as pastas espelho entram como contas; todas têm o nome ".claude", então a 2ª vira ".claude~2".
    const accounts = new AccountsService({ dirs: store.claudeDirs(), home: t.dir, env: {}, onChange: () => {} });
    const office = new Office({
      names: new NameStore(null),
      version: '0.0.0-test',
      startedAt: Date.now(),
      accounts: (s) => accounts.list(s),
      sources: () => [],
      accountName: () => undefined,
    });
    const accountOf = (m: string) => accounts.idForDir(store.claudeDir(m))!;
    office.addMain({ id: 'ag-rafael', account: accountOf('rafael'), sessionId: 'sess-rafael', cwd: '/Users/rafael/loja', role: 'Agente principal', startedAt: 0, status: 'idle' });
    office.addMain({ id: 'ag-gabriel', account: accountOf('gabriel'), sessionId: 'sess-gabriel', cwd: '/Users/gabriel/api', role: 'Agente principal', startedAt: 0, status: 'idle' });
    const registry = new MessageRegistry({ office });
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
      messages: createMessageRoutes(registry),
      mirror: createMirrorRoutes(store),
      mirrorDir: (m) => store.claudeDir(m),
      remote: { is: isRemoteRequest, allows: () => false, machine: machineOf },
    });
    const machineAuth = new MachineAuth(parseMirrorTokens(`rafael:${MACHINE_HASH},gabriel:${MACHINE_HASH_GABRIEL}`).machines);
    const notFound = (req: http.IncomingMessage, res: http.ServerResponse) => {
      req.resume();
      sendJson(res, 404, { error: 'nada' });
    };
    const gate = createRemoteGate({
      config: CFG,
      sessions: new RemoteSessions(SECRET, CFG),
      secure: false,
      throttle: new LoginThrottle(),
      machines: {
        identify: (h) => machineAuth.identify(h),
        allows: isMachinePath,
        handle: (req, res, url) => void (api(req, res, url) || notFound(req, res)),
      },
    });
    const guard = createRequestGuard();
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (guard(req, res)) return;
      if (gate(req, res, url)) return;
      if (!api(req, res, url)) notFound(req, res);
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    cleanups.push(() => server.close());
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const AUTH = { rafael: 'Bearer rafael:segredo-rafael-1', gabriel: 'Bearer gabriel:segredo-gabriel-1' };
    const post = async (machine: keyof typeof AUTH, path: string, body: unknown) => {
      const r = await fetch(base + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: AUTH[machine] },
        body: JSON.stringify(body),
      });
      expect(r.status, `${machine} ${path}`).toBe(200);
      return (await r.json()) as { messages: Array<{ id: string; text: string }> };
    };
    return { base, post, registry, accountOf, AUTH };
  }

  it('APP-05 cada Mac manda account ".claude" e recebe só os recados da própria sessão', async () => {
    const { post, registry, accountOf } = await startTwo();
    // A premissa do bug: o id da 2ª máquina não é o ".claude" que o plugin dela manda.
    expect(accountOf('rafael')).toBe('.claude');
    expect(accountOf('gabriel')).toBe('.claude~2');

    // 1ª rodada de cada plugin: marca a presença (sem ela o painel não consegue mandar recado).
    expect((await post('rafael', '/api/mod/inbox', { session: 'sess-rafael', account: '.claude' })).messages).toEqual([]);
    expect((await post('gabriel', '/api/mod/inbox', { session: 'sess-gabriel', account: '.claude' })).messages).toEqual([]);
    expect(registry.canMessage('ag-rafael')).toBe(true);
    expect(registry.canMessage('ag-gabriel')).toBe(true);

    const toRafael = registry.send({ agentId: 'ag-rafael', text: 'oi rafael' });
    const toGabriel = registry.send({ agentId: 'ag-gabriel', text: 'oi gabriel' });
    expect('message' in toRafael && 'message' in toGabriel).toBe(true);

    // Uma máquina não lê a caixa da outra, nem mandando o id de sessão alheio.
    expect((await post('gabriel', '/api/mod/inbox', { session: 'sess-rafael', account: '.claude' })).messages).toEqual([]);
    const r = await post('rafael', '/api/mod/inbox', { session: 'sess-rafael', account: '.claude' });
    const g = await post('gabriel', '/api/mod/inbox', { session: 'sess-gabriel', account: '.claude' });
    expect(r.messages.map((m) => m.text)).toEqual(['oi rafael']);
    expect(g.messages.map((m) => m.text)).toEqual(['oi gabriel']);

    // A confirmação também passa pela conta da máquina e fecha a entrega.
    await post('gabriel', '/api/mod/inbox/ack', { session: 'sess-gabriel', account: '.claude', results: [{ id: g.messages[0].id, ok: true }] });
    expect(registry.get(g.messages[0].id)?.status).toBe('delivered');
  });

  it('APP-06 /api/mod/summary de uma máquina tira a própria sessão mesmo com o id de conta do plugin', async () => {
    const { base, AUTH } = await startTwo();
    const summary = async (machine: keyof typeof AUTH, session: string) => {
      const r = await fetch(`${base}/api/mod/summary?account=.claude&session=${session}`, { headers: { Authorization: AUTH[machine] } });
      expect(r.status).toBe(200);
      return ((await r.json()) as { agents: number }).agents;
    };
    // Dois agentes no escritório: cada máquina vê só o da outra.
    expect(await summary('rafael', 'sess-rafael')).toBe(1);
    expect(await summary('gabriel', 'sess-gabriel')).toBe(1);
  });
});
