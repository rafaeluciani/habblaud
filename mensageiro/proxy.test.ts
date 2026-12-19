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
