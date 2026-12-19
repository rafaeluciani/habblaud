// Avisos novos do celular (uso perto do limite, trabalho longo, resumo do dia): regras puras, relógio injetado e
// dados sintéticos. Nenhum texto de conversa entra nos avisos: os testes conferem título e corpo.
import { describe, expect, it } from 'vitest';
import type { AccountInfo, AgentInfo, OfficeSnapshot, RoomInfo } from '../../shared/types';
import type { RoomDayStats } from '../../shared/daystats';
import { digestDue, digestNotice, digestRows, LONG_WORK_MS, LongWorkAlerts, UsageAlerts } from './alerts';

const H = 3_600_000;
const T0 = Date.UTC(2026, 11, 19, 12, 0, 0);

function acc(util: { five?: number; week?: number }, over: Partial<AccountInfo> = {}, resets = { five: T0 + 3 * H, week: T0 + 72 * H }): AccountInfo {
  return {
    id: 'rafael',
    name: 'Rafael',
    short: 'R',
    usageStatus: 'ok',
    usage: {
      fiveHour: util.five === undefined ? undefined : { utilization: util.five, resetsAt: resets.five },
      sevenDay: util.week === undefined ? undefined : { utilization: util.week, resetsAt: resets.week },
    },
    ...over,
  } as AccountInfo;
}

describe('UsageAlerts', () => {
  it('avisa uma vez ao passar de 80% e outra ao passar de 95% na mesma janela', () => {
    const u = new UsageAlerts();
    expect(u.check([acc({ week: 70 })], T0)).toEqual([]);
    const a = u.check([acc({ week: 82 })], T0 + 1000);
    expect(a.map((n) => n.title)).toEqual(['Rafael: 82% do limite da semana']);
    expect(a[0]).toMatchObject({ url: '/?app=1', key: 'rafael|sevenDay' });
    expect(a[0].body).toBeUndefined();
    // Cada leitura acima de 80 não repete.
    expect(u.check([acc({ week: 85 })], T0 + 2000)).toEqual([]);
    expect(u.check([acc({ week: 79 })], T0 + 3000)).toEqual([]);
    expect(u.check([acc({ week: 81 })], T0 + 4000)).toEqual([]);
    expect(u.check([acc({ week: 96 })], T0 + 5000).map((n) => n.title)).toEqual(['Rafael: 96% do limite da semana']);
    expect(u.check([acc({ week: 99 })], T0 + 6000)).toEqual([]);
  });

  it('pular de 70% para 96% manda um aviso só, e cada janela é separada', () => {
    const u = new UsageAlerts();
    u.check([acc({ five: 10, week: 10 })], T0);
    const a = u.check([acc({ five: 96, week: 50 })], T0 + 1000);
    expect(a.map((n) => n.title)).toEqual(['Rafael: 96% do limite das 5 horas']);
    expect(u.check([acc({ five: 97, week: 81 })], T0 + 2000).map((n) => n.key)).toEqual(['rafael|sevenDay']);
  });

  it('janela nova (reinício andou) rearma o aviso', () => {
    const u = new UsageAlerts();
    expect(u.check([acc({ five: 85 })], T0)).toHaveLength(1);
    const next = { five: T0 + 8 * H, week: T0 + 72 * H };
    expect(u.check([acc({ five: 5 }, {}, next)], T0 + 4 * H)).toEqual([]);
    expect(u.check([acc({ five: 83 }, {}, next)], T0 + 5 * H)).toHaveLength(1);
  });

  it('o mesmo reinício com segundos de diferença não conta como janela nova', () => {
    const u = new UsageAlerts();
    expect(u.check([acc({ five: 85 })], T0)).toHaveLength(1);
    expect(u.check([acc({ five: 86 }, {}, { five: T0 + 3 * H + 30_000, week: T0 + 72 * H })], T0 + 1000)).toEqual([]);
  });

  it('sem data de reinício, só uma queda grande rearma', () => {
    const u = new UsageAlerts();
    const noReset = { five: undefined as unknown as number, week: undefined as unknown as number };
    expect(u.check([acc({ week: 81 }, {}, noReset)], T0)).toHaveLength(1);
    expect(u.check([acc({ week: 65 }, {}, noReset)], T0 + 1)).toEqual([]);
    expect(u.check([acc({ week: 81 }, {}, noReset)], T0 + 2)).toEqual([]);
    expect(u.check([acc({ week: 50 }, {}, noReset)], T0 + 3)).toEqual([]);
    expect(u.check([acc({ week: 81 }, {}, noReset)], T0 + 4)).toHaveLength(1);
  });

  it('leitura que fica velha (ou some por um momento) e volta na mesma janela não reavisa', () => {
    const u = new UsageAlerts();
    expect(u.check([acc({ week: 85 })], T0)).toHaveLength(1);
    expect(u.check([acc({ week: 85 }, { usageStatus: 'stale' })], T0 + H)).toEqual([]);
    expect(u.check([acc({ week: 86 })], T0 + 2 * H)).toEqual([]);
    expect(u.check([acc({ week: 86 }, { usageStatus: 'disabled' })], T0 + 3 * H)).toEqual([]);
    expect(u.check([acc({ week: 87 })], T0 + 4 * H)).toEqual([]);
    // Janela nova (o reinício andou enquanto a leitura estava velha): avisa de novo.
    const next = { five: T0 + 200 * H, week: T0 + 240 * H };
    expect(u.check([acc({ week: 87 }, { usageStatus: 'stale' }, next)], T0 + 100 * H)).toEqual([]);
    expect(u.check([acc({ week: 88 }, {}, next)], T0 + 101 * H).map((n) => n.title)).toEqual(['Rafael: 88% do limite da semana']);
  });

  it('conta que sumiu da lista leva a marca junto (volta = avisa de novo)', () => {
    const u = new UsageAlerts();
    expect(u.check([acc({ week: 85 })], T0)).toHaveLength(1);
    expect(u.check([], T0 + 1000)).toEqual([]);
    expect(u.check([acc({ week: 85 })], T0 + 2000)).toHaveLength(1);
  });

  it('ignora conta de demonstração, leitura velha e janela que já reiniciou', () => {
    const u = new UsageAlerts();
    expect(u.check([acc({ week: 90 }, { id: 'demo:x' })], T0)).toEqual([]);
    expect(u.check([acc({ week: 90 }, { usageStatus: 'stale' })], T0)).toEqual([]);
    expect(u.check([acc({ week: 90 }, {}, { five: T0 - 1, week: T0 - 1 })], T0)).toEqual([]);
  });
});

const ROOMS: RoomInfo[] = [{ id: 'projeto:resulta', name: 'Resulta' } as RoomInfo];

function agent(status: AgentInfo['status'], statusSince: number, over: Partial<AgentInfo> = {}): AgentInfo {
  return { id: 'rafael:1', kind: 'main', roomId: 'projeto:resulta', name: 'Ana', account: 'rafael', status, statusSince, ...over } as AgentInfo;
}

const snap = (...agents: AgentInfo[]): Pick<OfficeSnapshot, 'agents' | 'rooms'> => ({ agents, rooms: ROOMS });

describe('LongWorkAlerts', () => {
  it('trabalhou 5 min ou mais e ficou ocioso: "Ana (Resulta) terminou", com link para o agente', () => {
    const w = new LongWorkAlerts();
    expect(w.check(snap(agent('idle', T0)), T0)).toEqual([]);
    expect(w.check(snap(agent('working', T0 + 1000)), T0 + 1000)).toEqual([]);
    const end = T0 + 1000 + LONG_WORK_MS;
    const a = w.check(snap(agent('idle', end)), end);
    expect(a).toEqual([{ title: 'Ana (Resulta) terminou', url: '/?app=1&agent=rafael%3A1', key: 'rafael:1' }]);
  });

  it('trabalho que parou há mais de 10 min (passou por offline) não avisa atrasado', () => {
    const w = new LongWorkAlerts();
    w.check(snap(agent('working', T0)), T0);
    w.check(snap(agent('offline', T0 + 10 * 60_000)), T0 + 10 * 60_000);
    expect(w.check(snap(agent('idle', T0 + 3 * H)), T0 + 3 * H)).toEqual([]);
    // E o relógio zerou: um trabalho curto depois não herda os 10 min antigos.
    w.check(snap(agent('working', T0 + 4 * H)), T0 + 4 * H);
    expect(w.check(snap(agent('idle', T0 + 4 * H + 60_000)), T0 + 4 * H + 60_000)).toEqual([]);
  });

  it('offline rápido (menos de 10 min) e volta ocioso ainda avisa', () => {
    const w = new LongWorkAlerts();
    w.check(snap(agent('working', T0)), T0);
    w.check(snap(agent('offline', T0 + 10 * 60_000)), T0 + 10 * 60_000);
    expect(w.check(snap(agent('idle', T0 + 15 * 60_000)), T0 + 15 * 60_000)).toHaveLength(1);
  });

  it('menos de 5 min não avisa', () => {
    const w = new LongWorkAlerts();
    w.check(snap(agent('idle', T0)), T0);
    w.check(snap(agent('working', T0)), T0);
    expect(w.check(snap(agent('idle', T0 + LONG_WORK_MS - 1)), T0 + LONG_WORK_MS - 1)).toEqual([]);
  });

  it('esperar você pausa o relógio sem encerrar; terminal soma como trabalho', () => {
    const w = new LongWorkAlerts();
    w.check(snap(agent('idle', T0)), T0);
    w.check(snap(agent('working', T0)), T0);
    w.check(snap(agent('waiting', T0 + 3 * 60_000)), T0 + 3 * 60_000);
    w.check(snap(agent('shell', T0 + 30 * 60_000)), T0 + 30 * 60_000);
    // 3 min trabalhando + 1 min no terminal = 4 min: não avisa (a espera não conta).
    expect(w.check(snap(agent('idle', T0 + 31 * 60_000)), T0 + 31 * 60_000)).toEqual([]);
    w.check(snap(agent('working', T0 + 40 * 60_000)), T0 + 40 * 60_000);
    w.check(snap(agent('waiting', T0 + 43 * 60_000)), T0 + 43 * 60_000);
    w.check(snap(agent('working', T0 + 50 * 60_000)), T0 + 50 * 60_000);
    expect(w.check(snap(agent('idle', T0 + 52 * 60_000)), T0 + 52 * 60_000)).toHaveLength(1);
  });

  it('agente visto pela primeira vez, subagente e demonstração não avisam', () => {
    const w = new LongWorkAlerts();
    expect(w.check(snap(agent('idle', T0 - 60 * 60_000)), T0)).toEqual([]);
    const sub = agent('working', T0, { id: 's:1', kind: 'sub' });
    const demo = agent('working', T0, { id: 'demo:1' });
    w.check(snap(sub, demo), T0);
    expect(w.check(snap({ ...sub, status: 'idle', statusSince: T0 + H }, { ...demo, status: 'idle', statusSince: T0 + H }), T0 + H)).toEqual([]);
  });

  it('sem sala conhecida, só o nome', () => {
    const w = new LongWorkAlerts();
    w.check(snap(agent('working', T0, { roomId: 'x' })), T0);
    expect(w.check(snap(agent('idle', T0 + H, { roomId: 'x' })), T0 + H)[0].title).toBe('Ana terminou');
  });
});

const room = (name: string, workedSessions: number | undefined): Pick<RoomDayStats, 'name' | 'workedSessions'> => ({ name, workedSessions });

describe('resumo do dia', () => {
  it('por projeto: conversas que trabalharam hoje e quantas esperam você agora', () => {
    // "Parado": conversas só abertas (sessions > 0, workedSessions 0) não entram; dado antigo sem o campo também não.
    const rows = digestRows(
      [room('Resulta', 3), room('Waters Edge', 2), room('Parado', 0), room('Antigo', undefined)],
      snap(agent('waiting', T0), agent('working', T0, { id: 'rafael:2' }), agent('waiting', T0, { id: 'demo:3' })),
    );
    expect(rows).toEqual([
      { name: 'Resulta', worked: 3, waiting: 1 },
      { name: 'Waters Edge', worked: 2, waiting: 0 },
    ]);
    expect(digestNotice(rows)).toEqual({
      title: 'Resumo do dia: 5 conversas, 1 esperando você',
      body: 'Resulta 3 (1 esperando) · Waters Edge 2',
      url: '/?app=1',
      key: 'dia',
    });
  });

  it('sem ninguém esperando, título só com o total; dia vazio não manda nada', () => {
    expect(digestNotice([{ name: 'Resulta', worked: 2, waiting: 0 }])?.title).toBe('Resumo do dia: 2 conversas trabalharam');
    expect(digestNotice(digestRows([], snap()))).toBeUndefined();
  });

  it('sai às 18h de São Paulo, uma vez por dia, e não sai de madrugada', () => {
    // 19/12/2026: São Paulo está em UTC-3 (sem horário de verão).
    const at = (h: number, m = 0) => Date.UTC(2026, 11, 19, h + 3, m);
    expect(digestDue(at(17, 59), undefined)).toBeUndefined();
    expect(digestDue(at(18, 0), undefined)).toBe('2026-12-19');
    expect(digestDue(at(18, 1), '2026-12-19')).toBeUndefined();
    expect(digestDue(at(21, 59), '2026-12-18')).toBe('2026-12-19');
    expect(digestDue(at(22, 0), '2026-12-18')).toBeUndefined();
    expect(digestDue(Date.UTC(2026, 11, 20, 3 + 9), '2026-12-19')).toBeUndefined();
  });
});
