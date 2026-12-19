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
