#!/usr/bin/env node
// mensageiro/instalar.mjs
// Deixa o Mensageiro sempre ligado no Mac (launchd): sobe no login e volta sozinho se cair.
// Uso: node mensageiro/instalar.mjs install | status | uninstall   (ou npm run mensageiro:install)
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { caminhosPadrao, lerConfig } from './index.mjs';

export const LABEL = 'com.agencia.mensageiro';

export function plistPath(home) {
  return join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`);
}

function xml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function gerarPlist({ nodePath, scriptPath, home }) {
  const logDir = join(home, '.habblaud');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(nodePath)}</string>
    <string>${xml(scriptPath)}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>${xml(home)}</string>
    <key>PATH</key>
    <string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${xml(join(logDir, 'mensageiro.out.log'))}</string>
  <key>StandardErrorPath</key>
  <string>${xml(join(logDir, 'mensageiro.err.log'))}</string>
</dict>
</plist>
`;
}

function execPadrao(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return { status: r.status ?? 1, stdout: r.stdout ?? '' };
}

/**
 * ctx: { home, platform, nodePath, scriptPath, uid, exec(cmd, args) → {status, stdout}, log(msg), sleep?(ms) }.
 * Devolve o código de saída (0 ok, 1 erro de uso/plataforma, 2 config inválida).
 */
export function run(cmd, ctx) {
  const { home, platform, nodePath, scriptPath, uid, exec, log } = ctx;
  const sleep = ctx.sleep ?? (() => {});
  if (platform !== 'darwin') {
    log('o instalador automático é só para macOS (launchd). Em outro sistema, deixe "node mensageiro/index.mjs" rodando num serviço seu.');
    return 1;
  }
  const plist = plistPath(home);
  const dominio = `gui/${uid}`;
  if (cmd === 'install') {
    const { configFile } = caminhosPadrao(home, {});
    try {
      lerConfig(configFile);
    } catch (err) {
      log(err instanceof Error ? err.message : String(err));
      return 2;
    }
    mkdirSync(dirname(plist), { recursive: true });
    mkdirSync(join(home, '.habblaud'), { recursive: true });
    writeFileSync(plist, gerarPlist({ nodePath, scriptPath, home }));
    chmodSync(plist, 0o600);
    exec('launchctl', ['bootout', `${dominio}/${LABEL}`]); // ignora erro: pode não estar carregado
    // O bootout termina em segundo plano: reinstalando, o bootstrap logo depois pode falhar (código 5) enquanto o
    // serviço antigo ainda está saindo. Tenta de novo algumas vezes, com 1 s entre as tentativas.
    let r = exec('launchctl', ['bootstrap', dominio, plist]);
    for (let i = 0; r.status !== 0 && i < 5; i++) {
      sleep(1000);
      r = exec('launchctl', ['bootstrap', dominio, plist]);
    }
    if (r.status !== 0) {
      log(`launchctl bootstrap falhou (código ${r.status}). Tente: launchctl bootstrap ${dominio} ${plist}`);
      return 1;
    }
    log(`Mensageiro instalado e ligado (${plist}). Logs em ~/.habblaud/mensageiro*.log`);
    return 0;
  }
  if (cmd === 'status') {
    if (!existsSync(plist)) {
      log('Mensageiro: não instalado (rode: npm run mensageiro:install)');
      return 0;
    }
    const r = exec('launchctl', ['print', `${dominio}/${LABEL}`]);
    log(r.status === 0 ? `Mensageiro: instalado e carregado (${plist})` : `Mensageiro: instalado, mas não carregado (${plist}); rode npm run mensageiro:install de novo`);
    return 0;
  }
  if (cmd === 'uninstall') {
    exec('launchctl', ['bootout', `${dominio}/${LABEL}`]);
    if (existsSync(plist)) rmSync(plist);
    log('Mensageiro desligado e removido do launchd.');
    return 0;
  }
  log('uso: node mensageiro/instalar.mjs install | status | uninstall');
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const code = run(process.argv[2] ?? '', {
    home: homedir(),
    platform: process.platform,
    nodePath: process.execPath,
    scriptPath: resolve(dirname(fileURLToPath(import.meta.url)), 'index.mjs'),
    uid: typeof process.getuid === 'function' ? process.getuid() : 501,
    sleep: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
    exec: execPadrao,
    log: console.log,
  });
  process.exit(code);
}
