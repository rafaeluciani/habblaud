// mensageiro/proxy.test.ts
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ROTAS, TIMEOUT_MS, criarProxy, hostLocal, rotaPermitida } from './proxy.mjs';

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

  /** Requisição crua pelo http do Node, para poder mandar Host/Origin à vontade (o fetch não deixa trocar o Host). */
  function pedir(port: number, opts: { method?: string; path: string; headers?: Record<string, string>; body?: string }) {
    return new Promise<{ status: number; body: string }>((ok, falha) => {
      const req = http.request({ host: '127.0.0.1', port, method: opts.method ?? 'GET', path: opts.path, headers: opts.headers }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => ok({ status: res.statusCode ?? 0, body }));
      });
      req.on('error', falha);
      req.end(opts.body);
    });
  }

  it('PRX-04 porta ocupada: iniciar() rejeita com EADDRINUSE', async () => {
    const ocupante = http.createServer();
    await new Promise<void>((ok) => ocupante.listen(0, '127.0.0.1', ok));
    cleanups.push(() => ocupante.close());
    const porta = (ocupante.address() as AddressInfo).port;
    const proxy = criarProxy({ config: { servidor: 'http://127.0.0.1:9', maquina: 'rafael', token: 'seg', proxy: true, porta }, porta, log: () => {} });
    await expect(proxy.iniciar()).rejects.toMatchObject({ code: 'EADDRINUSE' });
  });

  it('PRX-05 alvo malformado: 400, sem derrubar o processo; o proxy segue atendendo', async () => {
    let chamadas = 0;
    const servidor = await fakeServer((_req, res) => { chamadas++; res.end('{}'); });
    const proxy = criarProxy({ config: { servidor, maquina: 'rafael', token: 'seg', proxy: true, porta: 0 }, porta: 0, log: () => {} });
    const port = await proxy.iniciar();
    cleanups.push(() => proxy.parar());
    const rejeicoes: unknown[] = [];
    const ouvir = (e: unknown) => rejeicoes.push(e);
    process.on('unhandledRejection', ouvir);
    cleanups.push(() => process.off('unhandledRejection', ouvir));
    const resposta = await new Promise<string>((ok, falha) => {
      const sock = net.connect(port, '127.0.0.1', () => sock.write('GET http://[ HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n'));
      let dados = '';
      sock.on('data', (c) => (dados += c));
      sock.on('end', () => ok(dados));
      sock.on('error', falha);
    });
    expect(resposta.startsWith('HTTP/1.1 400')).toBe(true);
    const r = await fetch(`http://127.0.0.1:${port}/api/mod/inbox`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(r.status).toBe(200);
    expect(chamadas).toBe(1);
    await new Promise((ok) => setTimeout(ok, 20));
    expect(rejeicoes).toEqual([]);
  });

  it('PRX-06 Host de fora, Origin presente ou POST sem JSON: recusa sem tocar no servidor', async () => {
    for (const h of ['127.0.0.1', '127.0.0.1:4747', 'localhost:4747', '[::1]:4747', 'algo.localhost']) expect(hostLocal(h), h).toBe(true);
    for (const h of ['evil.example', 'evil.example:4747', '192.168.0.10:4747', '[::1', 'localhost:99999']) expect(hostLocal(h), h).toBe(false);
    expect(hostLocal(undefined)).toBe(true);
    let chamadas = 0;
    const servidor = await fakeServer((_req, res) => { chamadas++; res.end('{}'); });
    const proxy = criarProxy({ config: { servidor, maquina: 'rafael', token: 'seg', proxy: true, porta: 0 }, porta: 0, log: () => {} });
    const port = await proxy.iniciar();
    cleanups.push(() => proxy.parar());
    expect((await pedir(port, { path: '/api/mod/inbox', headers: { Host: 'evil.example' } })).status).toBe(403);
    expect((await pedir(port, { path: '/api/mod/summary', headers: { Host: 'evil.example:4747' } })).status).toBe(403);
    expect((await pedir(port, { method: 'POST', path: '/api/permissions', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` }, body: '{}' })).status).toBe(403);
    expect((await pedir(port, { path: '/api/mod/inbox', headers: { Origin: 'http://evil.example' } })).status).toBe(403);
    expect((await pedir(port, { method: 'POST', path: '/api/permissions', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status).toBe(415);
    expect(chamadas).toBe(0);
    expect((await pedir(port, { method: 'POST', path: '/api/permissions', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: '{}' })).status).toBe(200);
    expect(chamadas).toBe(1);
  });

  it('PRX-07 hook desistiu do /wait: a chamada ao servidor é cancelada', async () => {
    let fechou!: () => void;
    const servidorViuFechar = new Promise<void>((ok) => (fechou = ok));
    let chegou!: () => void;
    const servidorRecebeu = new Promise<void>((ok) => (chegou = ok));
    const servidor = await fakeServer((req, res) => {
      res.on('close', () => fechou());
      chegou();
      void req;
    });
    const proxy = criarProxy({ config: { servidor, maquina: 'rafael', token: 'seg', proxy: true, porta: 0 }, porta: 0, log: () => {} });
    const port = await proxy.iniciar();
    cleanups.push(() => proxy.parar());
    const ctrl = new AbortController();
    const pendente = fetch(`http://127.0.0.1:${port}/api/permissions/abc/wait?timeout=25`, { signal: ctrl.signal }).catch(() => 'abortado');
    await servidorRecebeu;
    ctrl.abort();
    expect(await pendente).toBe('abortado');
    await servidorViuFechar;
  });

  it('PRX-RECADOS-01 recados desligados: caixa de recados vazia aqui mesmo; permissões seguem para o servidor', async () => {
    const vistos: string[] = [];
    const servidor = await fakeServer((req, res) => { vistos.push(req.url ?? ''); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"messages":[{"id":"m1","text":"oi"}]}'); });
    const proxy = criarProxy({ config: { servidor, maquina: 'g', token: 'seg', proxy: true, porta: 0, recados: false }, porta: 0, log: () => {} });
    const port = await proxy.iniciar();
    cleanups.push(() => proxy.parar());
    const post = (p: string) => fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"session":"s"}' });
    expect(await (await post('/api/mod/inbox')).json()).toEqual({ messages: [] });
    expect((await post('/api/mod/inbox/ack')).status).toBe(200);
    expect(vistos).toEqual([]);
    expect((await post('/api/permissions')).status).toBe(200);
    expect(vistos).toEqual(['/api/permissions']);
  });

  it('PRX-PASTAS-01 permissão fora das pastas: 404 local, nada vai ao servidor; dentro: repassa com o corpo inteiro', async () => {
    const vistos: string[] = [];
    const servidor = await fakeServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => { vistos.push(`${req.url} ${body}`); res.writeHead(201, { 'Content-Type': 'application/json' }); res.end('{"id":"p1"}'); });
    });
    const proxy = criarProxy({ config: { servidor, maquina: 'g', token: 'seg', proxy: true, porta: 0, pastas: ['ecom-bodysculpt'] }, porta: 0, log: () => {}, home: '/Users/g' });
    const port = await proxy.iniciar();
    cleanups.push(() => proxy.parar());
    const post = (body: string) => fetch(`http://127.0.0.1:${port}/api/permissions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    expect((await post('{"cwd":"/Users/g/gabriel-brain","tool_name":"Bash"}')).status).toBe(404);
    expect((await post('{"tool_name":"Bash"}')).status).toBe(404);
    expect((await post('não é json')).status).toBe(404);
    expect(vistos).toEqual([]);
    const ok = '{"cwd":"/Users/g/ecom-bodysculpt/loja","tool_name":"Bash"}';
    expect((await post(ok)).status).toBe(201);
    expect(vistos).toEqual([`/api/permissions ${ok}`]);
  });

  it('PRX-APROV-01 aprovacoes false: nenhuma rota de permissão sai do Mac', async () => {
    let chamadas = 0;
    const servidor = await fakeServer((_req, res) => { chamadas++; res.end('{}'); });
    const proxy = criarProxy({ config: { servidor, maquina: 'g', token: 'seg', proxy: true, porta: 0, aprovacoes: false }, porta: 0, log: () => {} });
    const port = await proxy.iniciar();
    cleanups.push(() => proxy.parar());
    expect((await fetch(`http://127.0.0.1:${port}/api/permissions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"cwd":"/x"}' })).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${port}/api/permissions/p1/wait`)).status).toBe(404);
    expect(chamadas).toBe(0);
  });
});
