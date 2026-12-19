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

describe('parseRemoteConfig: nomes que a sessão não aceitaria', () => {
  it('USR-07 usuário legado fora do padrão desliga o acesso com aviso', () => {
    for (const name of ['joão', 'rafael@casa', 'a+b', 'x'.repeat(33)]) {
      const r = parseRemoteConfig({ ...ENV_BASE, HABBLAUD_REMOTE_USER: name, HABBLAUD_REMOTE_PASSWORD_HASH: HASH_L }, false, () => false);
      expect(r.config, name).toBeUndefined();
      expect(r.warning, name).toMatch(/HABBLAUD_REMOTE_USER inválido/);
      expect(r.warning, name).toContain(name);
      expect(r.warning, name).not.toContain(HASH_L);
    }
    // nomes no padrão continuam valendo, e o token emitido para eles verifica
    const ok = parseRemoteConfig({ ...ENV_BASE, HABBLAUD_REMOTE_USER: 'ana.b-c_1', HABBLAUD_REMOTE_PASSWORD_HASH: HASH_L }, false, () => false);
    const s = new RemoteSessions(SECRET, ok.config!);
    expect(s.verify(s.issue().token)).toBe(true);
  });

  it('USR-08 nome repetido entre HABBLAUD_REMOTE_USER e HABBLAUD_REMOTE_USERS desliga o acesso com aviso', () => {
    const r = parseRemoteConfig(
      { ...ENV_BASE, HABBLAUD_REMOTE_USER: 'rafael', HABBLAUD_REMOTE_PASSWORD_HASH: HASH_L, HABBLAUD_REMOTE_USERS: `gabriel:${HASH_G},rafael:${HASH_R}` },
      false,
      () => false,
    );
    expect(r.config).toBeUndefined();
    expect(r.warning).toMatch(/nome repetido entre HABBLAUD_REMOTE_USER e HABBLAUD_REMOTE_USERS \(rafael\)/);
    expect(r.warning).not.toContain(HASH_R);
    expect(r.warning).not.toContain(HASH_L);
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
