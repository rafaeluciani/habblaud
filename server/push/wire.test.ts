// O caminho inteiro do escritório ao celular, com dados sintéticos: pedido de permissão de um agente de máquina
// espelhada (sem ninguém com a página aberta) -> aviso -> Hub -> push "Fulano precisa de você", sem o texto do pedido;
// snapshots -> uso perto do limite e trabalho longo; relógio -> resumo do dia uma vez por dia, mesmo reiniciando.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { OfficeSnapshot } from '../../shared/types';
import type { RoomDayStats } from '../../shared/daystats';
import { Hub } from '../http/sse';
import { setQuiet } from '../log';
import { NameStore } from '../model/names';
import { Office } from '../model/office';
import { PermissionRegistry } from '../permissions/registry';
import { tempDir } from '../test/fixtures';
import { DAILY_SUMMARY, LONG_WORK_DONE, USAGE_LIMIT } from './alerts';
import { NEEDS_YOU } from './notices';
import type { NotifyInput, PushType } from './service';
import { DIGEST_FILE, wirePush, type PushWired } from './wire';

setQuiet(true);

function fakePush() {
  const types: PushType[] = [];
  const sent: { type: string; input: NotifyInput }[] = [];
  return {
    types,
    sent,
    registerType: (def: PushType) => void types.push(def),
    notify: async (type: string, input: NotifyInput) => {
      sent.push({ type, input });
    },
  };
}

const wired: PushWired[] = [];
const dirs: { cleanup: () => void }[] = [];
const newDir = (): string => {
  const t = tempDir();
  dirs.push(t);
  return t.dir;
};
afterEach(() => {
  for (const w of wired.splice(0)) w.stop();
  for (const d of dirs.splice(0)) d.cleanup();
});

describe('wirePush: alguém precisa de você', () => {
  it('pedido de permissão de um agente espelhado, sem página aberta, vira push com o nome e o link do agente', () => {
    const office = new Office({
      names: new NameStore(null),
      version: 't',
      startedAt: 0,
      accounts: () => [],
      sources: () => [],
      accountName: () => undefined,
    });
    // Agente que veio do espelho do Mac (a conta da máquina espelhada).
    const id = 'espelho-rafael:abc';
    office.addMain({ id, account: 'espelho-rafael', sessionId: 'sess-espelho', cwd: '/Users/x/resulta', role: 'Agente principal', startedAt: 0, status: 'working' });
    const registry = new PermissionRegistry({ office, viewers: () => 0, answerLater: () => true, transcriptPathOf: () => undefined });
    const hub = new Hub(office, { throttleMs: 10 });
    hub.flush();
    const push = fakePush();
    wired.push(
      wirePush({
        push,
        onNotice: (cb) => hub.onNotice(cb),
        onSnapshot: (cb) => hub.onSnapshot(cb),
        snapshot: () => hub.current(),
        agentName: (a) => office.get(a)?.name,
        roomsOfDay: () => undefined,
      }),
    );

    const r = registry.register({
      session_id: 'sess-espelho',
      cwd: '/Users/x/resulta',
      hook_event_name: 'PermissionRequest',
      tool_name: 'Bash',
      tool_input: { command: 'rm -rf segredo-do-cliente', description: 'Apagar a pasta segredo-do-cliente' },
      timeout_ms: 60_000,
    });
    expect('id' in r).toBe(true);
    hub.flush();

    const needs = push.sent.filter((s) => s.type === NEEDS_YOU);
    expect(needs.length).toBeGreaterThanOrEqual(1);
    const name = office.get(id)?.name ?? '';
    expect(name).not.toBe('');
    expect(needs[0].input).toEqual({ title: `${name} precisa de você`, url: `/?app=1&agent=${encodeURIComponent(id)}`, key: id });
    // Nada do pedido (comando, descrição, pasta) vai para o celular.
    expect(JSON.stringify(push.sent)).not.toMatch(/segredo|rm -rf|resulta/i);
  });

  it('registra os quatro tipos, todos ligados por padrão', () => {
    const push = fakePush();
    wired.push(wirePush({ push, onNotice: () => () => {}, onSnapshot: () => () => {}, snapshot: () => ({ agents: [], rooms: [] }), agentName: () => undefined, roomsOfDay: () => undefined }));
    expect(push.types.map((t) => [t.id, t.enabled])).toEqual([
      [NEEDS_YOU, true],
      [LONG_WORK_DONE, true],
      [USAGE_LIMIT, true],
      [DAILY_SUMMARY, true],
    ]);
  });
});

describe('wirePush: snapshots', () => {
  it('uso perto do limite e trabalho longo saem dos snapshots transmitidos', () => {
    const push = fakePush();
    let snapCb: ((s: OfficeSnapshot) => void) | undefined;
    let now = Date.UTC(2026, 11, 19, 12);
    wired.push(
      wirePush({
        push,
        onNotice: () => () => {},
        onSnapshot: (cb) => ((snapCb = cb), () => {}),
        snapshot: () => ({ agents: [], rooms: [] }),
        agentName: () => undefined,
        roomsOfDay: () => undefined,
        now: () => now,
      }),
    );
    const rooms = [{ id: 'projeto:r', name: 'Resulta' }];
    const snap = (util: number, status: string) =>
      ({
        accounts: [{ id: 'rafael', name: 'Rafael', short: 'R', usageStatus: 'ok', usage: { sevenDay: { utilization: util, resetsAt: now + 86_400_000 } } }],
        agents: [{ id: 'rafael:1', kind: 'main', roomId: 'projeto:r', name: 'Ana', status, statusSince: now }],
        rooms,
      }) as unknown as OfficeSnapshot;
    snapCb?.(snap(50, 'working'));
    now += 6 * 60_000;
    snapCb?.(snap(83, 'idle'));
    expect(push.sent.map((s) => [s.type, s.input.title])).toEqual([
      [USAGE_LIMIT, 'Rafael: 83% do limite da semana'],
      [LONG_WORK_DONE, 'Ana (Resulta) terminou'],
    ]);
  });
});

describe('wirePush: resumo do dia', () => {
  const rooms = [{ name: 'Resulta', sessions: 5, workedSessions: 2, ms: { working: 1000, waiting: 0, idle: 0, shell: 0 } }] as unknown as RoomDayStats[];
  // 19/12/2026 18:05 em São Paulo (UTC-3).
  const SIX_PM = Date.UTC(2026, 11, 19, 21, 5);

  function wire(dir: string, now: () => number, asked: string[] = []) {
    const push = fakePush();
    const w = wirePush({
      push,
      onNotice: () => () => {},
      onSnapshot: () => () => {},
      snapshot: () => ({ agents: [], rooms: [] }),
      agentName: () => undefined,
      roomsOfDay: (day, tz) => (asked.push(`${day} ${tz}`), rooms),
      dataDir: dir,
      now,
      tickMs: 3_600_000,
    });
    wired.push(w);
    return push;
  }

  it('às 18h manda um resumo só, e reiniciar o servidor não manda de novo no mesmo dia', async () => {
    const dir = newDir();
    let now = SIX_PM - 10 * 60_000;
    const asked: string[] = [];
    const push = wire(dir, () => now, asked);
    await wired[0].tick();
    expect(push.sent).toEqual([]);
    now = SIX_PM;
    await wired[0].tick();
    await wired[0].tick();
    expect(push.sent).toEqual([{ type: DAILY_SUMMARY, input: { title: 'Resumo do dia: 2 conversas trabalharam', body: 'Resulta 2', url: '/?app=1', key: 'dia' } }]);
    expect(asked).toEqual(['2026-12-19 America/Sao_Paulo']);
    expect(JSON.parse(readFileSync(join(dir, DIGEST_FILE), 'utf8'))).toEqual({ lastDay: '2026-12-19' });

    // "Reinício": outra fiação com a mesma pasta de dados.
    wired.splice(0).forEach((w) => w.stop());
    now = SIX_PM + 60 * 60_000;
    const again = wire(dir, () => now);
    await wired[0].tick();
    expect(again.sent).toEqual([]);

    // No dia seguinte sai de novo.
    now = SIX_PM + 24 * 3_600_000;
    await wired[0].tick();
    expect(again.sent).toHaveLength(1);
  });

  it('erro ao montar o resumo vira linha de log, sem promessa rejeitada (nem no relógio)', async () => {
    const logs: string[] = [];
    const boom = (): never => {
      throw new Error('disco torto');
    };
    const push = fakePush();
    const w = wirePush({ push, onNotice: () => () => {}, onSnapshot: () => () => {}, snapshot: boom, agentName: () => undefined, roomsOfDay: boom, now: () => SIX_PM, log: (m) => logs.push(m), tickMs: 5 });
    wired.push(w);
    await expect(w.tick()).resolves.toBeUndefined();
    expect(logs.some((l) => l.includes('disco torto'))).toBe(true);
    expect(push.sent).toEqual([]);
  });

  it('falha no envio do resumo também só vira log', async () => {
    const logs: string[] = [];
    const push = { ...fakePush(), notify: async () => Promise.reject(new Error('sem rede')) };
    const w = wirePush({ push, onNotice: () => () => {}, onSnapshot: () => () => {}, snapshot: () => ({ agents: [], rooms: [] }), agentName: () => undefined, roomsOfDay: () => rooms, now: () => SIX_PM, log: (m) => logs.push(m) });
    wired.push(w);
    await expect(w.tick()).resolves.toBeUndefined();
    expect(logs.some((l) => l.includes('sem rede'))).toBe(true);
  });

  it('sem pasta de dados funciona só na memória', async () => {
    const push = fakePush();
    const w = wirePush({ push, onNotice: () => () => {}, onSnapshot: () => () => {}, snapshot: () => ({ agents: [], rooms: [] }), agentName: () => undefined, roomsOfDay: () => rooms, now: () => SIX_PM });
    wired.push(w);
    await w.tick();
    await w.tick();
    expect(push.sent).toHaveLength(1);
    expect(existsSync(join(newDir(), DIGEST_FILE))).toBe(false);
  });
});
