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

  it('STO-04 recusa pedaço grande demais e dá 413 quando nem apagando as conversas antigas cabe', () => {
    const { store } = setup({ maxMachineBytes: 20 });
    expect(() => store.append('rafael', SESS, 0, Buffer.alloc(MAX_CHUNK + 1))).toThrow(/MB/);
    const outra = '.claude/projects/-x/outra.jsonl';
    store.append('rafael', outra, 0, Buffer.alloc(5));
    let err: unknown;
    // um pedaço sozinho maior que a cota (mas <= MAX_CHUNK) nunca cabe, e aí nada é apagado à toa
    try { store.append('rafael', SESS, 0, Buffer.alloc(21)); } catch (e) { err = e; }
    expect((err as HttpError).status).toBe(413);
    expect(existsSync(store.target('rafael', outra).abs)).toBe(true);
    store.remove('rafael', outra);
    store.append('rafael', SESS, 0, Buffer.alloc(15));
    // o único arquivo é o próprio que está crescendo: não há o que apagar
    err = undefined;
    try { store.append('rafael', SESS, 15, Buffer.alloc(10)); } catch (e) { err = e; }
    expect((err as HttpError).status).toBe(413);
    expect(readFileSync(store.target('rafael', SESS).abs).length).toBe(15);
    // outra máquina não é afetada
    expect(store.append('gabriel', SESS, 0, Buffer.alloc(15))).toBe(15);
  });

  it('STO-10 passando da cota apaga as conversas mais antigas de projects/ e grava o pedaço', () => {
    const { store, clockNow } = setup({ maxMachineBytes: 30 });
    const a = '.claude/projects/-a/a.jsonl';
    const b = '.claude/projects/-b/b.jsonl';
    const c = '.claude/projects/-c/c.jsonl';
    store.append('rafael', a, 0, Buffer.from('aaaaaaaaa\n'));
    store.append('rafael', b, 0, Buffer.from('bbbbbbbbb\n'));
    store.append('rafael', '.claude/sessions/1.json', 0, Buffer.from('{"x":1}'));
    const t = (ago: number) => (clockNow() - ago) / 1000;
    utimesSync(store.target('rafael', a).abs, t(2_000_000), t(2_000_000));
    utimesSync(store.target('rafael', b).abs, t(1_000_000), t(1_000_000));
    // 27 usados + 10 > 30: apaga só a (a mais antiga)
    expect(store.append('rafael', c, 0, Buffer.from('ccccccccc\n'))).toBe(10);
    expect(existsSync(store.target('rafael', a).abs)).toBe(false);
    expect(readFileSync(store.target('rafael', b).abs, 'utf8')).toBe('bbbbbbbbb\n');
    expect(readFileSync(store.target('rafael', c).abs, 'utf8')).toBe('ccccccccc\n');
    expect(existsSync(store.target('rafael', '.claude/sessions/1.json').abs)).toBe(true);
    // continuar c passa de novo: apaga b, nunca o próprio c nem sessions/
    expect(store.append('rafael', c, 10, Buffer.from('ddddddddd\n'))).toBe(20);
    expect(existsSync(store.target('rafael', b).abs)).toBe(false);
    expect(readFileSync(store.target('rafael', c).abs, 'utf8')).toBe('ccccccccc\nddddddddd\n');
    expect(store.state('rafael').files).toEqual({ [c]: 20, '.claude/sessions/1.json': 7 });
    // agora só sobra c (o próprio) e sessions/: não cabe mais
    let err: unknown;
    try { store.append('rafael', c, 20, Buffer.alloc(10)); } catch (e) { err = e; }
    expect((err as HttpError).status).toBe(413);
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
