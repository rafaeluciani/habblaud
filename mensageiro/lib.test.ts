// mensageiro/lib.test.ts
import { describe, expect, it } from 'vitest';
import {
  BACKOFF_MAX_MS,
  BACKOFF_MIN_MS,
  CHUNK,
  INITIAL_WINDOW_MS,
  appendBody,
  cwdDoTexto,
  pastaPermitida,
  chunks,
  nextBackoff,
  planUpload,
  relPathOf,
  validateConfig,
  wantedInitially,
  wholeFile,
} from './lib.mjs';

const ROOTS = { claude: '/Users/x/.claude', usage: '/Users/x/.habblaud/usage' };

describe('relPathOf', () => {
  it('LIB-01 traduz caminhos locais para o caminho relativo que o servidor aceita', () => {
    expect(relPathOf('/Users/x/.claude/projects/-Users-x-app/abc.jsonl', ROOTS)).toBe('.claude/projects/-Users-x-app/abc.jsonl');
    expect(relPathOf('/Users/x/.claude/sessions/123.json', ROOTS)).toBe('.claude/sessions/123.json');
    expect(relPathOf('/Users/x/.habblaud/usage/.claude.json', ROOTS)).toBe('usage/.claude.json');
    expect(relPathOf('/Users/x/.habblaud/usage/context/sess.json', ROOTS)).toBe('usage/context/sess.json');
    // fora das pastas aceitas, ou tipo errado: ignora
    expect(relPathOf('/Users/x/.claude/settings.json', ROOTS)).toBeUndefined();
    expect(relPathOf('/Users/x/.claude/projects/-Users-x-app/abc.jsonl.tmp', ROOTS)).toBeUndefined();
    expect(relPathOf('/Users/x/.claude/sessions/123.json.lock', ROOTS)).toBeUndefined();
    expect(relPathOf('/Users/x/outra/coisa.jsonl', ROOTS)).toBeUndefined();
    // subpasta mais funda em projects (subagentes gravam em <sessão>/subagents/*.jsonl)
    expect(relPathOf('/Users/x/.claude/projects/-Users-x-app/abc/subagents/agent-1.jsonl', ROOTS)).toBe('.claude/projects/-Users-x-app/abc/subagents/agent-1.jsonl');
  });

  it('LIB-02 wholeFile: usage e sessions vão inteiros; transcripts vão por acréscimo', () => {
    expect(wholeFile('usage/.claude.json')).toBe(true);
    expect(wholeFile('usage/context/s.json')).toBe(true);
    expect(wholeFile('.claude/sessions/1.json')).toBe(true);
    expect(wholeFile('.claude/projects/a/b.jsonl')).toBe(false);
  });
});

describe('planUpload', () => {
  it('LIB-03 decide de onde mandar: só o que falta, tudo de novo se encolheu, nada se igual', () => {
    expect(planUpload('.claude/projects/a/b.jsonl', 1000, 400)).toEqual({ from: 400 });
    expect(planUpload('.claude/projects/a/b.jsonl', 1000, 1000)).toBeUndefined();
    expect(planUpload('.claude/projects/a/b.jsonl', 300, 1000)).toEqual({ from: 0 }); // arquivo local encolheu: recomeça
    expect(planUpload('.claude/projects/a/b.jsonl', 1000, undefined)).toEqual({ from: 0 });
    expect(planUpload('.claude/sessions/1.json', 50, 50)).toBeUndefined();
    expect(planUpload('.claude/sessions/1.json', 50, 49)).toEqual({ from: 0 }); // inteiro: sempre do zero
    expect(planUpload('usage/.claude.json', 0, undefined)).toBeUndefined(); // vazio: não manda
  });

  it('LIB-04 chunks corta em pedaços de no máximo CHUNK', () => {
    expect(chunks(0, 10, 4)).toEqual([{ offset: 0, length: 4 }, { offset: 4, length: 4 }, { offset: 8, length: 2 }]);
    expect(chunks(6, 10, 4)).toEqual([{ offset: 6, length: 4 }]);
    expect(chunks(10, 10, 4)).toEqual([]);
    expect(CHUNK).toBe(2 * 1024 * 1024);
  });
});

describe('ritmo', () => {
  it('LIB-05 nextBackoff dobra até o teto e volta ao mínimo no sucesso', () => {
    expect(nextBackoff(0)).toBe(BACKOFF_MIN_MS);
    expect(nextBackoff(BACKOFF_MIN_MS)).toBe(BACKOFF_MIN_MS * 2);
    expect(nextBackoff(BACKOFF_MAX_MS)).toBe(BACKOFF_MAX_MS);
    expect(nextBackoff(BACKOFF_MAX_MS - 1)).toBe(BACKOFF_MAX_MS);
    expect(BACKOFF_MIN_MS).toBe(1000);
    expect(BACKOFF_MAX_MS).toBe(60_000);
  });

  it('LIB-06 wantedInitially: na primeira varredura só arquivos recentes ou já conhecidos pelo servidor', () => {
    const now = 1_800_000_000_000;
    expect(wantedInitially(now - 1000, now, false)).toBe(true);
    expect(wantedInitially(now - INITIAL_WINDOW_MS - 1, now, false)).toBe(false);
    expect(wantedInitially(now - INITIAL_WINDOW_MS - 1, now, true)).toBe(true);
    expect(INITIAL_WINDOW_MS).toBe(7 * 24 * 60 * 60_000);
  });
});

describe('appendBody', () => {
  it('LIB-07 monta o JSON do POST /api/mirror/append com bytes em base64', () => {
    const body = JSON.parse(appendBody('.claude/projects/a/b.jsonl', 12, Buffer.from('oi')));
    expect(body).toEqual({ path: '.claude/projects/a/b.jsonl', offset: 12, bytes: Buffer.from('oi').toString('base64') });
  });
});

describe('validateConfig', () => {
  it('LIB-08 aceita servidor https + maquina + token; aponta cada erro', () => {
    const ok = validateConfig({ servidor: 'https://escritorio.exemplo.com/', maquina: 'rafael', token: 'segredo-muito-longo' });
    expect(ok).toEqual({ config: { servidor: 'https://escritorio.exemplo.com', maquina: 'rafael', token: 'segredo-muito-longo', proxy: true, porta: 4747, recados: true, aprovacoes: true } });
    const bad = validateConfig({ servidor: 'ftp://x', maquina: 'Rafael', token: '', proxy: 'sim', porta: 99999 });
    expect('errors' in bad && bad.errors).toEqual([
      'servidor precisa começar com https:// (ou http://127.0.0.1 em testes)',
      'maquina: só letras minúsculas, números e hífen (até 32)',
      'token: obrigatório',
      'proxy: true ou false',
      'porta: número entre 1 e 65535',
    ]);
    expect(validateConfig(null)).toEqual({ errors: ['arquivo precisa ser um objeto JSON'] });
    expect(validateConfig({ servidor: 'http://127.0.0.1:4791', maquina: 'a', token: 't', proxy: false, porta: 4749 })).toEqual({
      config: { servidor: 'http://127.0.0.1:4791', maquina: 'a', token: 't', proxy: false, porta: 4749, recados: true, aprovacoes: true },
    });
  });
});

describe('filtro de pastas', () => {
  it('LIB-PASTAS-01 pastaPermitida: nome, caminho completo e ~/', () => {
    expect(pastaPermitida('/Users/g/qualquer', undefined, '/Users/g')).toBe(true);
    expect(pastaPermitida('/Users/g/ecom-bodysculpt', ['ecom-bodysculpt'], '/Users/g')).toBe(true);
    expect(pastaPermitida('/Users/g/ecom-bodysculpt/loja', ['ecom-bodysculpt'], '/Users/g')).toBe(true);
    expect(pastaPermitida('/Users/g/ecom-bodysculpt-velho', ['ecom-bodysculpt'], '/Users/g')).toBe(false);
    expect(pastaPermitida('/Users/g/gabriel-brain', ['ecom-bodysculpt'], '/Users/g')).toBe(false);
    expect(pastaPermitida('/Users/g/a/b', ['~/a'], '/Users/g')).toBe(true);
    expect(pastaPermitida('/Users/g/ab', ['/Users/g/a'], '/Users/g')).toBe(false);
    expect(pastaPermitida(undefined, ['a'], '/Users/g')).toBe(false);
  });
  it('LIB-PASTAS-02 cwdDoTexto e validateConfig com pastas/recados', () => {
    expect(cwdDoTexto('{"a":1}\n{"cwd":"/Users/g/x \\"y\\""}')).toBe('/Users/g/x "y"');
    expect(cwdDoTexto('{"a":1}')).toBeUndefined();
    const base = { servidor: 'https://x.com', maquina: 'g', token: 't' };
    expect(validateConfig(base)).toEqual({ config: { ...base, proxy: true, porta: 4747, recados: true, aprovacoes: true } });
    expect(validateConfig({ ...base, pastas: ['ecom-bodysculpt'], recados: false })).toEqual({ config: { ...base, proxy: true, porta: 4747, recados: false, aprovacoes: true, pastas: ['ecom-bodysculpt'] } });
    expect('errors' in validateConfig({ ...base, pastas: [] })).toBe(true);
    expect('errors' in validateConfig({ ...base, pastas: ['a/b'] })).toBe(true);
    expect('errors' in validateConfig({ ...base, recados: 'nao' })).toBe(true);
  });
});
