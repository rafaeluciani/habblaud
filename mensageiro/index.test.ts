// mensageiro/index.test.ts
import { mkdirSync, writeFileSync, appendFileSync, rmSync, utimesSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir } from '../server/test/fixtures';
import { caminhosPadrao, criarMensageiro, lerConfig } from './index.mjs';

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

/** Servidor falso: guarda os arquivos em memória e exige o Bearer certo. */
function fakeServer(token = 'rafael:segredo') {
  const files = new Map<string, Buffer>();
  const calls: string[] = [];
  let failNext = 0;
  /** Caminhos que o servidor recusa com 400 (como um nome com acento no servidor de verdade). */
  const recusados = new Set<string>();
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      calls.push(`${req.method} ${req.url}`);
      const send = (status: number, obj: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.headers.authorization !== `Bearer ${token}`) return send(401, { error: 'token de máquina inválido' });
      if (failNext > 0) { failNext--; return send(500, { error: 'erro interno' }); }
      if (req.method === 'GET' && req.url === '/api/mirror/state') {
        const out: Record<string, number> = {};
        // como o servidor de verdade (MirrorStore.state): só lista o que está em .claude/, nunca usage/
        for (const [k, v] of files) if (k.startsWith('.claude/')) out[k] = v.length;
        return send(200, { machine: 'rafael', files: out, now: Date.now() });
      }
      if (req.method === 'POST' && (req.url === '/api/mirror/append' || req.url === '/api/mirror/delete') && recusados.has(JSON.parse(body).path)) {
        return send(400, { error: 'caminho inválido' });
      }
      if (req.method === 'POST' && req.url === '/api/mirror/append') {
        const { path, offset, bytes } = JSON.parse(body);
        const cur = files.get(path) ?? Buffer.alloc(0);
        if (offset === 0) { const b = Buffer.from(bytes, 'base64'); files.set(path, b); return send(200, { ok: true, size: b.length }); }
        if (offset !== cur.length) return send(409, { error: 'offset diferente', size: cur.length });
        const b = Buffer.concat([cur, Buffer.from(bytes, 'base64')]);
        files.set(path, b);
        return send(200, { ok: true, size: b.length });
      }
      if (req.method === 'POST' && req.url === '/api/mirror/delete') {
        files.delete(JSON.parse(body).path);
        return send(200, { ok: true });
      }
      send(404, { error: 'rota não encontrada' });
    });
  });
  return {
    files,
    calls,
    failNext: (n: number) => { failNext = n; },
    recusar: (path: string) => { recusados.add(path); },
    async start() {
      await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
      cleanups.push(() => server.close());
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
  };
}

function setup(servidor: string, extra: { fetchImpl?: typeof fetch; tempoLimiteMs?: number; pastas?: string[] } = {}) {
  const tmp = tempDir('mensageiro-');
  cleanups.push(tmp.cleanup);
  const raizClaude = join(tmp.dir, '.claude');
  const raizUsage = join(tmp.dir, '.habblaud', 'usage');
  mkdirSync(join(raizClaude, 'projects', '-Users-x-app'), { recursive: true });
  mkdirSync(join(raizClaude, 'sessions'), { recursive: true });
  mkdirSync(join(raizUsage, 'context'), { recursive: true });
  const logs: string[] = [];
  const m = criarMensageiro({
    config: { servidor, maquina: 'rafael', token: 'segredo', proxy: false, porta: 4747, ...(extra.pastas ? { pastas: extra.pastas } : {}) },
    raizClaude,
    raizUsage,
    arquivoEstado: join(tmp.dir, '.habblaud', 'mensageiro-estado.json'),
    fetchImpl: extra.fetchImpl ?? fetch,
    log: (msg: string) => logs.push(msg),
    now: () => Date.now(),
    home: '/Users/x',
    ...(extra.tempoLimiteMs ? { tempoLimiteMs: extra.tempoLimiteMs } : {}),
  });
  return { dir: tmp.dir, raizClaude, raizUsage, m, logs };
}

describe('Mensageiro', () => {
  it('MSG-01 primeiro ciclo manda transcripts, sessões e uso; o segundo manda só o que cresceu', async () => {
    const srv = fakeServer();
    const base = await srv.start();
    const { raizClaude, raizUsage, m } = setup(base);
    const transcript = join(raizClaude, 'projects', '-Users-x-app', 'aaaa.jsonl');
    writeFileSync(transcript, 'linha1\n');
    writeFileSync(join(raizClaude, 'sessions', '123.json'), '{"pid":123}');
    writeFileSync(join(raizUsage, '.claude.json'), '{"configDir":"/Users/x/.claude"}');
    writeFileSync(join(raizUsage, 'context', 'aaaa.json'), '{"used":10}');
    writeFileSync(join(raizClaude, 'settings.json'), '{}'); // fora do escopo: não sobe

    await m.ciclo();
    expect([...srv.files.keys()].sort()).toEqual(['.claude/projects/-Users-x-app/aaaa.jsonl', '.claude/sessions/123.json', 'usage/.claude.json', 'usage/context/aaaa.json']);
    expect(srv.files.get('.claude/projects/-Users-x-app/aaaa.jsonl')?.toString()).toBe('linha1\n');

    appendFileSync(transcript, 'linha2\n');
    srv.calls.length = 0;
    await m.ciclo();
    expect(srv.files.get('.claude/projects/-Users-x-app/aaaa.jsonl')?.toString()).toBe('linha1\nlinha2\n');
    const appends = srv.calls.filter((c) => c.includes('/append'));
    expect(appends).toHaveLength(1); // só o transcript que cresceu
  });

  it('MSG-02 409 (servidor com tamanho diferente) faz recomeçar do tamanho que o servidor tem; arquivo apagado some do servidor', async () => {
    const srv = fakeServer();
    const base = await srv.start();
    const { raizClaude, m } = setup(base);
    const transcript = join(raizClaude, 'projects', '-Users-x-app', 'bbbb.jsonl');
    writeFileSync(transcript, '0123456789');
    await m.ciclo();
    // alguém mexeu no servidor: ele só tem 4 bytes
    srv.files.set('.claude/projects/-Users-x-app/bbbb.jsonl', Buffer.from('0123'));
    appendFileSync(transcript, 'AB');
    await m.ciclo();
    expect(srv.files.get('.claude/projects/-Users-x-app/bbbb.jsonl')?.toString()).toBe('0123456789AB');
    const sess = join(raizClaude, 'sessions', '9.json');
    writeFileSync(sess, '{}');
    await m.ciclo();
    expect(srv.files.has('.claude/sessions/9.json')).toBe(true);
    rmSync(sess);
    await m.ciclo();
    expect(srv.files.has('.claude/sessions/9.json')).toBe(false);
  });

  it('MSG-03 servidor fora do ar: o ciclo não derruba o programa, registra no log e tenta de novo depois', async () => {
    const srv = fakeServer();
    const base = await srv.start();
    const { raizClaude, m, logs } = setup(base);
    writeFileSync(join(raizClaude, 'sessions', '1.json'), '{}');
    srv.failNext(1); // um ciclo que falha consome só 1 resposta (o GET /state); com 5 o 2º ciclo também cairia
    await m.ciclo();
    expect(srv.files.size).toBe(0);
    expect(logs.some((l) => /500|erro/i.test(l))).toBe(true);
    await m.ciclo();
    expect(srv.files.has('.claude/sessions/1.json')).toBe(true);
  });

  it('MSG-04 token errado: log claro e nada enviado', async () => {
    const srv = fakeServer('rafael:outro');
    const base = await srv.start();
    const { raizClaude, m, logs } = setup(base);
    writeFileSync(join(raizClaude, 'sessions', '1.json'), '{}');
    await m.ciclo();
    expect(srv.files.size).toBe(0);
    expect(logs.some((l) => /token/i.test(l))).toBe(true);
  });

  it('MSG-05 lerConfig e caminhosPadrao', () => {
    const tmp = tempDir('mensageiro-');
    cleanups.push(tmp.cleanup);
    const file = join(tmp.dir, 'mensageiro.json');
    expect(() => lerConfig(file)).toThrow(/não encontrei/);
    writeFileSync(file, '{ "servidor": "x" }');
    expect(() => lerConfig(file)).toThrow(/servidor/);
    writeFileSync(file, JSON.stringify({ servidor: 'https://e.com', maquina: 'rafael', token: 't' }));
    expect(lerConfig(file).maquina).toBe('rafael');
    const p = caminhosPadrao('/Users/x', {});
    expect(p).toEqual({
      configFile: '/Users/x/.habblaud/mensageiro.json',
      raizClaude: '/Users/x/.claude',
      raizUsage: '/Users/x/.habblaud/usage',
      arquivoEstado: '/Users/x/.habblaud/mensageiro-estado.json',
      arquivoLog: '/Users/x/.habblaud/mensageiro.log',
    });
    expect(caminhosPadrao('/Users/x', { CLAUDE_CONFIG_DIR: '/outra/.claude', HABBLAUD_USAGE_DIR: '/u' })).toMatchObject({ raizClaude: '/outra/.claude', raizUsage: '/u' });
  });

  it('MSG-06 arquivo inteiro reescrito com o MESMO tamanho volta a subir quando o mtime muda', async () => {
    const srv = fakeServer();
    const base = await srv.start();
    const { raizClaude, m } = setup(base);
    const sess = join(raizClaude, 'sessions', '7.json');
    writeFileSync(sess, '{"status":"idle"}');
    await m.ciclo();
    expect(srv.files.get('.claude/sessions/7.json')?.toString()).toBe('{"status":"idle"}');

    writeFileSync(sess, '{"status":"busy"}'); // mesmo comprimento
    const depois = new Date(Date.now() + 5000);
    utimesSync(sess, depois, depois);
    srv.calls.length = 0;
    await m.ciclo();
    expect(srv.files.get('.claude/sessions/7.json')?.toString()).toBe('{"status":"busy"}');
    expect(srv.calls.filter((c) => c.includes('/append'))).toHaveLength(1);

    srv.calls.length = 0;
    await m.ciclo(); // nada mudou: nada sobe
    expect(srv.calls.filter((c) => c.includes('/append'))).toHaveLength(0);
  });

  it('MSG-07 400 num arquivo: pula só ele, sem backoff, e os próximos ciclos não insistem', async () => {
    const srv = fakeServer();
    srv.recusar('.claude/sessions/2.json');
    const base = await srv.start();
    const { raizClaude, m, logs } = setup(base);
    writeFileSync(join(raizClaude, 'sessions', '1.json'), '{"a":1}');
    writeFileSync(join(raizClaude, 'sessions', '2.json'), '{"b":2}');
    writeFileSync(join(raizClaude, 'projects', '-Users-x-app', 'cccc.jsonl'), 'x\n');
    await m.ciclo();
    expect([...srv.files.keys()].sort()).toEqual(['.claude/projects/-Users-x-app/cccc.jsonl', '.claude/sessions/1.json']);
    expect(logs.filter((l) => l.includes('.claude/sessions/2.json'))).toHaveLength(1);
    expect(logs.some((l) => /falha/i.test(l))).toBe(false); // não entrou em backoff
    expect(m.ignorados.has('.claude/sessions/2.json')).toBe(true);

    writeFileSync(join(raizClaude, 'sessions', '2.json'), '{"b":22}');
    srv.calls.length = 0;
    await m.ciclo();
    expect(srv.calls.filter((c) => c.includes('/append'))).toHaveLength(0);
    expect(logs.filter((l) => l.includes('.claude/sessions/2.json'))).toHaveLength(1);
  });

  it('MSG-08 a janela de 7 dias vale em TODO ciclo: histórico velho nunca sobe, nem o que o servidor já podou', async () => {
    const srv = fakeServer();
    const base = await srv.start();
    const { raizClaude, m } = setup(base);
    const velho = join(raizClaude, 'projects', '-Users-x-app', 'velho.jsonl');
    writeFileSync(velho, 'antigo\n');
    const oitoDias = new Date(Date.now() - 8 * 24 * 60 * 60_000);
    utimesSync(velho, oitoDias, oitoDias);
    const ativo = join(raizClaude, 'projects', '-Users-x-app', 'ativo.jsonl');
    writeFileSync(ativo, 'novo\n');
    await m.ciclo();
    await m.ciclo();
    await m.ciclo();
    expect([...srv.files.keys()]).toEqual(['.claude/projects/-Users-x-app/ativo.jsonl']);

    // o servidor apagou o arquivo (limpeza de 30 dias) e ele ficou parado no Mac: não volta a subir
    const quarentaDias = new Date(Date.now() - 40 * 24 * 60 * 60_000);
    utimesSync(ativo, quarentaDias, quarentaDias);
    srv.files.delete('.claude/projects/-Users-x-app/ativo.jsonl');
    srv.calls.length = 0;
    await m.ciclo();
    await m.ciclo();
    expect(srv.files.size).toBe(0);
    expect(srv.calls.filter((c) => c.includes('/append'))).toHaveLength(0);
  });

  it('MSG-09 uso: não sobe de novo a cada ciclo (o /state não lista usage/) e apagar no Mac apaga no servidor', async () => {
    const srv = fakeServer();
    const base = await srv.start();
    const { raizUsage, m } = setup(base);
    const ctx = join(raizUsage, 'context', 'dddd.json');
    writeFileSync(ctx, '{"used":1}');
    writeFileSync(join(raizUsage, '.claude.json'), '{"x":1}');
    await m.ciclo();
    expect(srv.files.has('usage/context/dddd.json')).toBe(true);
    srv.calls.length = 0;
    await m.ciclo();
    await m.ciclo();
    expect(srv.calls.filter((c) => c.includes('/append'))).toHaveLength(0);

    rmSync(ctx);
    await m.ciclo();
    expect(srv.files.has('usage/context/dddd.json')).toBe(false);
    expect(srv.files.has('usage/.claude.json')).toBe(true);
  });

  it('MSG-10 conexão pendurada: o pedido desiste sozinho (tempo limite) e entra em backoff, sem travar', async () => {
    const pendurado = ((_url: string, init: RequestInit) =>
      new Promise((_ok, falha) => init.signal?.addEventListener('abort', () => falha(init.signal?.reason)))) as unknown as typeof fetch;
    const { m, logs } = setup('http://127.0.0.1:9', { fetchImpl: pendurado, tempoLimiteMs: 50 });
    await m.ciclo();
    expect(logs.some((l) => /falha ao sincronizar/.test(l))).toBe(true);
  });
});

describe('Mensageiro: filtro de pastas', () => {
  it('MSG-PASTAS-01 só sobem conversas e sessões das pastas escolhidas; uso sobe sempre', async () => {
    const srv = fakeServer();
    const base = await srv.start();
    const { raizClaude, raizUsage, m } = setup(base, { pastas: ['ecom-bodysculpt'] });
    const sim = join(raizClaude, 'projects', '-Users-x-ecom-bodysculpt');
    const sub = join(raizClaude, 'projects', '-Users-x-ecom-bodysculpt-loja');
    const nao = join(raizClaude, 'projects', '-Users-x-gabriel-brain');
    for (const d of [sim, sub, nao, join(sim, 's1', 'subagents')]) mkdirSync(d, { recursive: true });
    writeFileSync(join(sim, 's1.jsonl'), '{"type":"summary"}\n{"cwd":"/Users/x/ecom-bodysculpt","text":"oi"}\n');
    writeFileSync(join(sim, 's1', 'subagents', 'agent-a.jsonl'), '{"text":"sem cwd"}\n');
    writeFileSync(join(sub, 's2.jsonl'), '{"cwd":"/Users/x/ecom-bodysculpt/loja"}\n');
    writeFileSync(join(nao, 's3.jsonl'), '{"cwd":"/Users/x/gabriel-brain","text":"segredo"}\n');
    writeFileSync(join(raizClaude, 'projects', '-Users-x-app', 's4.jsonl'), '{"text":"ainda sem cwd"}\n');
    writeFileSync(join(raizClaude, 'sessions', '1.json'), '{"pid":1,"cwd":"/Users/x/ecom-bodysculpt"}');
    writeFileSync(join(raizClaude, 'sessions', '2.json'), '{"pid":2,"cwd":"/Users/x/gabriel-brain"}');
    writeFileSync(join(raizUsage, '.claude.json'), '{"x":1}');

    await m.ciclo();
    expect([...srv.files.keys()].sort()).toEqual([
      '.claude/projects/-Users-x-ecom-bodysculpt-loja/s2.jsonl',
      '.claude/projects/-Users-x-ecom-bodysculpt/s1.jsonl',
      '.claude/projects/-Users-x-ecom-bodysculpt/s1/subagents/agent-a.jsonl',
      '.claude/sessions/1.json',
      'usage/.claude.json',
    ]);
  });

  it('MSG-PASTAS-02 o que subiu antes do filtro e ficou de fora sai do servidor', async () => {
    const srv = fakeServer();
    const base = await srv.start();
    const { raizClaude, m } = setup(base, { pastas: ['~/ecom-bodysculpt'] });
    const nao = join(raizClaude, 'projects', '-Users-x-gabriel-brain');
    mkdirSync(nao, { recursive: true });
    writeFileSync(join(nao, 's3.jsonl'), '{"cwd":"/Users/x/gabriel-brain"}\n');
    srv.files.set('.claude/projects/-Users-x-gabriel-brain/s3.jsonl', Buffer.from('velho'));
    await m.ciclo();
    expect(srv.files.has('.claude/projects/-Users-x-gabriel-brain/s3.jsonl')).toBe(false);
  });
});
