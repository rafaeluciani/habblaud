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
    });
    let apiCalls = 0;
    const handler = (req: http.IncomingMessage, res: http.ServerResponse, url: URL): boolean => {
      apiCalls++;
      return api(req, res, url);
    };
    const machines = parseMirrorTokens(`rafael:${HASH}`).machines;
    const machineAuth = new MachineAuth(machines);
    const cfg = { user: 'ana', passwordHash: parsePasswordHash(HASH)!, passwordHashText: HASH };
    const gate = createRemoteGate({
      config: cfg,
      sessions: new RemoteSessions(Buffer.alloc(32, 1), cfg),
      secure: false,
      throttle: new LoginThrottle(),
      machines: { identify: (h) => machineAuth.identify(h), allows: isMachinePath, handle: (req, res, url) => { if (!handler(req, res, url)) { req.resume(); sendJson(res, 404, { error: 'nada' }); } } },
    });
    const guard = createRequestGuard({ allowedHosts: new Set(['127.0.0.1']) });
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (guard(req, res)) return;
      if (gate(req, res, url)) return;
      if (!handler(req, res, url)) { req.resume(); sendJson(res, 404, { error: 'nada' }); }
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    cleanups.push(() => server.close());
    return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, apiCalls: () => apiCalls };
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

  it('MPT-03 com token de máquina válido, rotas só-locais fora de isMachinePath continuam recusadas pelo gate', async () => {
    const { base, seen, apiCalls } = await start();
    const auth = { Authorization: 'Bearer rafael:segredo-muito-longo', 'Content-Type': 'application/json' };
    // auxiliar do host, hook do Codex e plugins externos: isLocalOnlyPath cobre, isMachinePath não
    for (const p of ['/api/host/x', '/api/host/files/poll', '/api/codex/events', '/api/external/events']) {
      expect(isMachinePath(p), p).toBe(false);
      const r = await fetch(`${base}${p}`, { method: 'POST', headers: auth, body: '{}' });
      expect(r.status, p).toBe(401);
    }
    expect(apiCalls()).toBe(0);
    expect(seen).toEqual([]);
  });
});
