// mensageiro/instalar.test.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir } from '../server/test/fixtures';
import { LABEL, gerarPlist, plistPath, run } from './instalar.mjs';

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

function ctx() {
  const tmp = tempDir('mens-inst-');
  cleanups.push(tmp.cleanup);
  mkdirSync(join(tmp.dir, '.habblaud'), { recursive: true });
  const execs: string[][] = [];
  const out: string[] = [];
  return {
    home: tmp.dir,
    execs,
    out,
    c: {
      home: tmp.dir,
      platform: 'darwin',
      nodePath: '/usr/local/bin/node',
      scriptPath: '/opt/habblaud/mensageiro/index.mjs',
      uid: 501,
      exec: (cmd: string, args: string[]) => { execs.push([cmd, ...args]); return { status: 0, stdout: '' }; },
      log: (s: string) => out.push(s),
    },
  };
}

describe('instalar.mjs', () => {
  it('INS-01 gera um plist válido com KeepAlive e logs em ~/.habblaud', () => {
    const xml = gerarPlist({ nodePath: '/usr/local/bin/node', scriptPath: '/opt/h/mensageiro/index.mjs', home: '/Users/x' });
    expect(xml).toContain(`<string>${LABEL}</string>`);
    expect(xml).toContain('<string>/usr/local/bin/node</string>');
    expect(xml).toContain('<string>/opt/h/mensageiro/index.mjs</string>');
    expect(xml).toContain('<key>KeepAlive</key>');
    expect(xml).toContain('<key>RunAtLoad</key>');
    expect(xml).toContain('/Users/x/.habblaud/mensageiro.out.log');
    expect(xml).toContain('<key>HOME</key>');
    expect(plistPath('/Users/x')).toBe(`/Users/x/Library/LaunchAgents/${LABEL}.plist`);
    expect(LABEL).toBe('com.agencia.mensageiro');
  });

  it('INS-02 install exige config válida, grava o plist com 600 e chama launchctl bootout + bootstrap', () => {
    const { home, execs, c, out } = ctx();
    expect(run('install', c)).toBe(2);
    expect(out.join('\n')).toMatch(/mensageiro\.json/);
    writeFileSync(join(home, '.habblaud', 'mensageiro.json'), JSON.stringify({ servidor: 'https://e.com', maquina: 'rafael', token: 't' }));
    expect(run('install', c)).toBe(0);
    const plist = plistPath(home);
    expect(existsSync(plist)).toBe(true);
    expect(readFileSync(plist, 'utf8')).toContain(LABEL);
    expect(execs).toEqual([
      ['launchctl', 'bootout', `gui/501/${LABEL}`],
      ['launchctl', 'bootstrap', 'gui/501', plist],
    ]);
  });

  it('INS-04 install tenta o bootstrap de novo enquanto o serviço antigo ainda está saindo (código 5)', () => {
    const { home, execs, c } = ctx();
    writeFileSync(join(home, '.habblaud', 'mensageiro.json'), JSON.stringify({ servidor: 'https://e.com', maquina: 'rafael', token: 't' }));
    let falhas = 2;
    const esperas: number[] = [];
    const c2 = {
      ...c,
      exec: (cmd: string, args: string[]) => {
        execs.push([cmd, ...args]);
        if (args[0] === 'bootstrap' && falhas > 0) { falhas--; return { status: 5, stdout: '' }; }
        return { status: 0, stdout: '' };
      },
      sleep: (ms: number) => { esperas.push(ms); },
    };
    expect(run('install', c2)).toBe(0);
    expect(execs.filter((e) => e[1] === 'bootstrap')).toHaveLength(3);
    expect(esperas).toEqual([1000, 1000]);
  });

  it('INS-03 status e uninstall', () => {
    const { home, execs, c, out } = ctx();
    expect(run('status', c)).toBe(0);
    expect(out.join('\n')).toMatch(/não instalado/);
    writeFileSync(join(home, '.habblaud', 'mensageiro.json'), JSON.stringify({ servidor: 'https://e.com', maquina: 'rafael', token: 't' }));
    run('install', c);
    out.length = 0;
    expect(run('status', c)).toBe(0);
    expect(out.join('\n')).toMatch(/instalado/);
    execs.length = 0;
    expect(run('uninstall', c)).toBe(0);
    expect(existsSync(plistPath(home))).toBe(false);
    expect(execs).toEqual([['launchctl', 'bootout', `gui/501/${LABEL}`]]);
    expect(run('xyz', c)).toBe(1);
  });

  it('INS-04 fora do macOS explica e sai com 1', () => {
    const { c, out } = ctx();
    expect(run('install', { ...c, platform: 'linux' })).toBe(1);
    expect(out.join('\n')).toMatch(/macOS/);
  });
});
