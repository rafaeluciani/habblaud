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
