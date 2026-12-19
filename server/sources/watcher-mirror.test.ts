// server/sources/watcher-mirror.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountsService } from '../accounts/service';
import { setQuiet } from '../log';
import { NameStore } from '../model/names';
import { Office } from '../model/office';
import { tempDir, writeLines } from '../test/fixtures';
import { ClaudeWatcher, encodeCwd } from './watcher';

setQuiet(true);

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

function claudeDir(base: string) {
  mkdirSync(join(base, 'sessions'), { recursive: true });
  mkdirSync(join(base, 'projects'), { recursive: true });
  return base;
}

function session(dir: string, pid: number, sessionId: string, cwd: string, clock: number) {
  writeFileSync(join(dir, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId, cwd, startedAt: clock - 60_000, kind: 'interactive', status: 'busy' }));
  writeLines(join(dir, 'projects', encodeCwd(cwd), `${sessionId}.jsonl`), [
    JSON.stringify({ type: 'user', timestamp: new Date(clock - 30_000).toISOString(), message: { role: 'user', content: 'oi' } }),
  ]);
}

function setup() {
  const tmp = tempDir();
  cleanups.push(tmp.cleanup);
  const home = tmp.dir;
  const localDir = claudeDir(join(home, '.claude'));
  const mirrorDir = claudeDir(join(home, 'maquinas', 'gabriel', '.claude'));
  let clock = Date.now();
  const now = () => clock;
  const late: { office?: Office } = {};
  const accounts = new AccountsService({ dirs: [localDir, mirrorDir], home, env: {}, now, onChange: () => late.office?.markDirty() });
  const office = new Office({ names: new NameStore(null), version: 'teste', startedAt: clock, accounts: (s) => accounts.list(s), sources: () => [], accountName: () => undefined, now });
  late.office = office;
  let online = true;
  const watcher = new ClaudeWatcher({
    accounts,
    office,
    inDocker: false,
    now,
    watch: false,
    isAlive: () => false, // nenhum PID local está vivo
    mirror: { is: (dir) => dir === mirrorDir, online: () => online },
  });
  return { localDir, mirrorDir, watcher, office, now, setOnline: (v: boolean) => { online = v; }, advance: (ms: number) => { clock += ms; } };
}

describe('watcher com pastas espelho', () => {
  it('WMR-01 sessão da pasta espelho aparece mesmo sem PID vivo; da pasta local, não', () => {
    const { localDir, mirrorDir, watcher, office, now } = setup();
    session(localDir, 111, 'aaaaaaaa-0000-4000-8000-000000000001', '/Users/rafael/resulta', now());
    session(mirrorDir, 222, 'bbbbbbbb-0000-4000-8000-000000000002', '/Users/gabriel/ultrafit', now());
    watcher.poll(true);
    const snap = office.commit().snapshot;
    const agents = snap.agents.filter((a) => a.kind === 'main');
    expect(agents.map((a) => snap.rooms.find((r) => r.id === a.roomId)?.path)).toEqual(['/Users/gabriel/ultrafit']);
    const mirrorSource = watcher.sources().find((s) => s.path.includes('maquinas'));
    expect(mirrorSource?.ok).toBe(true);
    expect(mirrorSource?.sessions).toBe(1);
    expect(mirrorSource?.error).toBeUndefined();
  });

  it('WMR-02 máquina sem contato há mais de 10 min: fonte com erro e sem sessões', () => {
    const { mirrorDir, watcher, office, now, setOnline } = setup();
    session(mirrorDir, 222, 'bbbbbbbb-0000-4000-8000-000000000002', '/Users/gabriel/ultrafit', now());
    watcher.poll(true);
    expect(office.commit().snapshot.agents.filter((a) => a.kind === 'main')).toHaveLength(1);
    setOnline(false);
    watcher.poll();
    const mirrorSource = watcher.sources().find((s) => s.path.includes('maquinas'));
    expect(mirrorSource?.sessions).toBe(0);
    expect(mirrorSource?.error).toMatch(/10 min/);
    setOnline(true);
    watcher.poll();
    expect(watcher.sources().find((s) => s.path.includes('maquinas'))?.sessions).toBe(1);
  });
});
