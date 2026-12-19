import { describe, expect, it } from 'vitest';
import { nameKey } from '../../shared/appearance';
import { NAME_POOL, OFFICE_POOL, nameFromType } from '../../shared/names';
import { setQuiet } from '../log';
import { subagentTypeOf } from '../sources/subagents';
import { NameStore } from './names';
import { Office } from './office';
import { parseProjectMap, parseProjectTitles, titleRoom } from './project-map';

setQuiet(true);

function makeOffice() {
  let clock = 1_000_000;
  const office = new Office({
    names: new NameStore(null),
    version: 't',
    startedAt: clock,
    accounts: (s) => [{ id: 'acc', short: 'C', name: 'Conta C', color: '#f08a3c', configDir: '/x', sessions: s.get('acc') ?? 0, usageStatus: 'disabled' }],
    sources: () => [],
    accountName: () => 'Conta C',
    now: () => clock,
  });
  const now = () => clock;
  office.addMain({ id: 'acc:1', account: 'acc', sessionId: 's1', cwd: '/p/a', role: 'x', startedAt: now(), status: 'working' });
  const addSub = (id: string, subagentType?: string) =>
    office.addSub({ id, parentId: 'acc:1', sessionId: 's1', role: subagentType ?? 'Subagente', subagentType, background: false, startedAt: now() });
  const nameOf = (id: string) => office.get(id)!.name;
  return { office, addSub, nameOf, advance: (ms: number) => (clock += ms) };
}

const inPool = (name: string) => NAME_POOL.some((p) => nameKey(p.name) === nameKey(name));

describe('sala de quem lançou (launchedBy)', () => {
  function launchOffice() {
    const office = new Office({
      names: new NameStore(null),
      version: 't',
      startedAt: 1_000_000,
      accounts: () => [],
      sources: () => [],
      accountName: () => undefined,
      now: () => 1_000_000,
    });
    const add = (n: number, cwd: string, launchedBy?: string) =>
      office.addMain({ id: `acc:${n}`, account: 'acc', sessionId: `s${n}`, cwd, role: 'x', startedAt: 1_000_000, status: 'working', ...(launchedBy ? { launchedBy } : {}) });
    const rooms = () => office.commit().snapshot.rooms.map((r) => r.id).sort();
    return { office, add, rooms };
  }

  it('entra na sala da sessão que o lançou; com quem lançou fora do escritório, na sala da própria pasta', () => {
    const { office, add, rooms } = launchOffice();
    add(1, '/p/a');
    add(2, '/tmp/copia', 's1');
    add(3, '/tmp/outra', 's9');
    expect(office.get('acc:2')!.roomId).toBe('/p/a');
    expect(office.get('acc:3')!.roomId).toBe('/tmp/outra');
    expect(rooms()).toEqual(['/p/a', '/tmp/outra']);
  });

  it('joinLauncher: quem já está no escritório vai para a sala de quem o lançou, e a sala vazia some', () => {
    const { office, add, rooms } = launchOffice();
    add(1, '/p/a');
    add(2, '/tmp/copia');
    office.joinLauncher('acc:2', 's1');
    expect(office.get('acc:2')!.roomId).toBe('/p/a');
    expect(rooms()).toEqual(['/p/a']);
    office.joinLauncher('acc:2', 'nao-esta-aqui');
    expect(office.get('acc:2')!.roomId).toBe('/p/a');
  });
});

describe('sala de projeto pelo título (HABBLAUD_PROJECT_TITLES)', () => {
  const FOLDERS = parseProjectMap('Resulta=resulta*');
  const TITLES = parseProjectTitles('Ultrafit=ultrafit;Resulta=resulta;Waters Edge=waters edge');
  function titleOffice() {
    const office = new Office({
      names: new NameStore(null),
      version: 't',
      startedAt: 1_000_000,
      accounts: () => [],
      sources: () => [],
      accountName: () => undefined,
      now: () => 1_000_000,
      titleRoom: (cwdRoom, title) => titleRoom(FOLDERS, TITLES, cwdRoom, title),
    });
    const add = (n: number, cwd: string, launchedBy?: string) =>
      office.addMain({ id: `acc:${n}`, account: 'acc', sessionId: `s${n}`, cwd, role: 'x', startedAt: 1_000_000, status: 'working', ...(launchedBy ? { launchedBy } : {}) });
    const title = (n: number, t: string | undefined) =>
      office.applyTranscript(`acc:${n}`, { title: t, tasks: [], stats: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, toolCalls: 0 } as never });
    const rooms = () => office.commit().snapshot.rooms.map((r) => `${r.id}=${r.name}`).sort();
    return { office, add, title, rooms };
  }

  it('PTR-01 conversa da pasta de usuário vai para a sala do projeto do título, com os subagentes, e as máquinas se juntam', () => {
    const { office, add, title, rooms } = titleOffice();
    add(1, '/Users/rafinhadj');
    office.addSub({ id: 'acc:1:sub', parentId: 'acc:1', sessionId: 's1', role: 'Subagente', background: false, startedAt: 1_000_000 });
    add(2, '/Users/gabriel');
    title(1, 'Campanha Waters Edge');
    title(2, 'Anúncios do Waters Edge');
    expect(office.get('acc:1')!.roomId).toBe('projeto:Waters Edge');
    expect(office.get('acc:1:sub')!.roomId).toBe('projeto:Waters Edge');
    expect(office.get('acc:2')!.roomId).toBe('projeto:Waters Edge');
    expect(rooms()).toEqual(['projeto:Waters Edge=Waters Edge']);
  });

  it('PTR-02 título sem projeto ou com vários fica na pasta; pasta de projeto não muda; título novo troca de sala', () => {
    const { office, add, title } = titleOffice();
    add(1, '/Users/rafinhadj');
    add(2, '/Users/rafinhadj/resulta-app');
    title(1, 'Ultrafit e Resulta');
    title(2, 'Ultrafit');
    expect(office.get('acc:1')!.roomId).toBe('/Users/rafinhadj');
    expect(office.get('acc:2')!.roomId).toBe('/Users/rafinhadj/resulta-app');
    title(1, 'Estoque Ultrafit');
    expect(office.get('acc:1')!.roomId).toBe('projeto:Ultrafit');
    title(1, 'Viagem');
    expect(office.get('acc:1')!.roomId).toBe('/Users/rafinhadj');
  });

  it('PTR-03 quem entrou pela sala de quem o lançou não muda pelo título; moveMain respeita o título', () => {
    const { office, add, title } = titleOffice();
    add(1, '/p/a');
    add(2, '/tmp/copia', 's1');
    title(2, 'Ultrafit');
    expect(office.get('acc:2')!.roomId).toBe('/p/a');
    add(3, '/Users/rafinhadj');
    title(3, 'Ultrafit');
    office.moveMain('acc:3', '/Users/rafinhadj/outra');
    expect(office.get('acc:3')!.roomId).toBe('projeto:Ultrafit');
  });
});

describe('nome do subagente a partir do tipo', () => {
  it('o tipo vira o nome do personagem', () => {
    const { addSub, nameOf } = makeOffice();
    addSub('s1:a', 'code-reviewer');
    addSub('s1:b', 'revisor');
    expect(nameOf('s1:a')).toBe('Code Reviewer');
    expect(nameOf('s1:b')).toBe('Revisor');
  });

  it('dois do mesmo tipo ao mesmo tempo: sufixo numérico, como no sorteio', () => {
    const { addSub, nameOf } = makeOffice();
    addSub('s1:a', 'revisor');
    addSub('s1:b', 'revisor');
    addSub('s1:c', 'revisor');
    expect([nameOf('s1:a'), nameOf('s1:b'), nameOf('s1:c')]).toEqual(['Revisor', 'Revisor 2', 'Revisor 3']);
  });

  it('o nome do tipo não rouba um nome já em uso no escritório', () => {
    const { office, addSub, nameOf } = makeOffice();
    const taken = nameOf('acc:1');
    expect(inPool(taken)).toBe(true);
    addSub('s1:a', taken.toLowerCase());
    expect(nameOf('s1:a')).toBe(`${taken} 2`);
    expect(office.get('acc:1')!.name).toBe(taken);
  });

  it('sem tipo, continua o sorteio de sempre', () => {
    const { addSub, nameOf } = makeOffice();
    addSub('s1:a');
    expect(inPool(nameOf('s1:a'))).toBe(true);
  });

  it('tipo que não dá nome válido cai no sorteio', () => {
    const { addSub, nameOf } = makeOffice();
    addSub('s1:a', '---');
    addSub('s1:b', 'um-tipo-com-nome-exageradamente-comprido');
    expect(inPool(nameOf('s1:a'))).toBe(true);
    expect(inPool(nameOf('s1:b'))).toBe(true);
  });
});

describe('nameFromType', () => {
  it('separa por pontuação e capitaliza cada palavra', () => {
    expect(nameFromType('code-reviewer')?.name).toBe('Code Reviewer');
    expect(nameFromType('code_reviewer')?.name).toBe('Code Reviewer');
    expect(nameFromType('  revisor  ')?.name).toBe('Revisor');
  });

  it('a dica visual do pool vale quando o nome é um dos de lá, e é estável', () => {
    const pooled = NAME_POOL[0];
    expect(nameFromType(pooled.name.toLowerCase())).toEqual({ name: pooled.name, look: pooled.look });
    expect(nameFromType('code-reviewer')).toEqual(nameFromType('code-reviewer'));
  });

  it('null quando não serve como nome de personagem', () => {
    expect(nameFromType('')).toBeNull();
    expect(nameFromType('---')).toBeNull();
    // Acima de NAME_MAX (24).
    expect(nameFromType('um-tipo-com-nome-exageradamente-comprido')).toBeNull();
  });
});

describe('subagentTypeOf', () => {
  it('o tipo do meta vence o da chamada; sem tipo e workflow ficam de fora', () => {
    expect(subagentTypeOf({ agentType: 'code-reviewer' }, 'explore')).toBe('code-reviewer');
    expect(subagentTypeOf(undefined, 'explore')).toBe('explore');
    expect(subagentTypeOf(undefined, undefined)).toBeUndefined();
    expect(subagentTypeOf({ agentType: 'workflow-subagent' }, undefined)).toBeUndefined();
  });
});

describe('nomes de The Office para subagentes (HABBLAUD_SUB_NAMES=office)', () => {
  function officeWithPool() {
    const names = new NameStore(null);
    const office = new Office({
      names,
      subNamePool: OFFICE_POOL,
      version: 't',
      startedAt: 1_000_000,
      accounts: () => [],
      sources: () => [],
      accountName: () => 'Conta C',
      now: () => 1_000_000,
    });
    office.addMain({ id: 'acc:1', account: 'acc', sessionId: 's1', cwd: '/p/a', role: 'x', startedAt: 1_000_000, status: 'working' });
    const addSub = (id: string, subagentType?: string) =>
      office.addSub({ id, parentId: 'acc:1', sessionId: 's1', role: 'Subagente', subagentType, background: false, startedAt: 1_000_000 });
    return { office, names, addSub };
  }
  const inOffice = (name: string) => OFFICE_POOL.some((p) => p.name === name);

  it('OFN-01: subagente com e sem tipo recebe nome da turma; o principal continua do pool normal', () => {
    const { office, addSub } = officeWithPool();
    addSub('s1:a', 'code-reviewer');
    addSub('s1:b');
    expect(inOffice(office.get('s1:a')!.name)).toBe(true);
    expect(inOffice(office.get('s1:b')!.name)).toBe(true);
    expect(office.get('s1:a')!.name).not.toBe(office.get('s1:b')!.name);
    expect(inPool(office.get('acc:1')!.name)).toBe(true);
  });

  it('OFN-02: nome antigo guardado fora da turma é trocado por um da turma', () => {
    const { office, names, addSub } = officeWithPool();
    names.remember('s1:c', { name: 'Ana', look: 'f' });
    addSub('s1:c');
    expect(inOffice(office.get('s1:c')!.name)).toBe(true);
  });

  it('OFN-03: com mainNamePool, o principal também vira da turma (inclusive quem já tinha nome brasileiro guardado)', () => {
    const names = new NameStore(null);
    names.remember('s9', { name: 'Ana', look: 'f' });
    const office = new Office({
      names,
      subNamePool: OFFICE_POOL,
      mainNamePool: OFFICE_POOL,
      version: 't',
      startedAt: 1_000_000,
      accounts: () => [],
      sources: () => [],
      accountName: () => 'Conta C',
      now: () => 1_000_000,
    });
    office.addMain({ id: 'acc:9', account: 'acc', sessionId: 's9', cwd: '/p/a', role: 'x', startedAt: 1_000_000, status: 'working' });
    office.addMain({ id: 'acc:8', account: 'acc', sessionId: 's8', cwd: '/p/b', role: 'x', startedAt: 1_000_000, status: 'working' });
    expect(inOffice(office.get('acc:9')!.name)).toBe(true);
    expect(inOffice(office.get('acc:8')!.name)).toBe(true);
    expect(office.get('acc:9')!.name).not.toBe(office.get('acc:8')!.name);
  });
});

describe('salas fixas dos projetos (fixedRooms)', () => {
  it('aparecem mesmo sem ninguém e não somem quando a sala esvazia', () => {
    const office = new Office({
      names: new NameStore(null),
      version: 't',
      startedAt: 1_000_000,
      accounts: () => [],
      sources: () => [],
      accountName: () => undefined,
      now: () => 1_000_000,
      fixedRooms: ['projeto:Resulta', 'projeto:Ultrafit'],
    });
    const rooms = () => office.commit().snapshot.rooms.map((r) => `${r.id}=${r.name}`).sort();
    expect(rooms()).toEqual(['projeto:Resulta=Resulta', 'projeto:Ultrafit=Ultrafit']);
    const add = (n: number, cwd: string) =>
      office.addMain({ id: `acc:${n}`, account: 'acc', sessionId: `s${n}`, cwd, role: 'x', startedAt: 1_000_000, status: 'working' });
    add(1, '/p/b');
    add(2, '/p/a');
    office.joinLauncher('acc:2', 's1');
    expect(rooms()).toEqual(['/p/b=b', 'projeto:Resulta=Resulta', 'projeto:Ultrafit=Ultrafit']);
  });
});
