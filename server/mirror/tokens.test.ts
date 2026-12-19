// server/mirror/tokens.test.ts
import { describe, expect, it } from 'vitest';
import { hashPassword } from '../remote/password';
import { MachineAuth, parseBearer, parseMirrorTokens } from './tokens';

const HASH_A = await hashPassword('segredo-do-rafael', 10);
const HASH_B = await hashPassword('segredo-do-gabriel', 10);

describe('parseMirrorTokens', () => {
  it('MIR-01 separa nome e hash pelo primeiro ":" e aceita várias máquinas', () => {
    const r = parseMirrorTokens(`rafael:${HASH_A}, gabriel:${HASH_B}`);
    expect([...r.machines.keys()]).toEqual(['rafael', 'gabriel']);
    expect(r.machines.get('rafael')?.logN).toBe(10);
    expect(r.invalid).toEqual([]);
  });

  it('MIR-01b rejeita nome inválido, hash inválido e duplicata', () => {
    const r = parseMirrorTokens(`Rafael:${HASH_A},gabriel:lixo,gabriel:${HASH_B},ok:${HASH_B}`);
    expect([...r.machines.keys()]).toEqual(['ok']);
    expect(r.invalid).toEqual(['Rafael', 'gabriel', 'gabriel']);
  });

  it('MIR-01c vazio ou indefinido dá mapa vazio', () => {
    expect(parseMirrorTokens(undefined).machines.size).toBe(0);
    expect(parseMirrorTokens('  ').machines.size).toBe(0);
  });
});

describe('parseBearer', () => {
  it('MIR-02 lê "Bearer nome:segredo" (case-insensitive no Bearer)', () => {
    expect(parseBearer('Bearer rafael:abc:def')).toEqual({ machine: 'rafael', secret: 'abc:def' });
    expect(parseBearer('bearer   gabriel:x')).toEqual({ machine: 'gabriel', secret: 'x' });
  });
  it('MIR-02b recusa formatos estranhos', () => {
    expect(parseBearer(undefined)).toBeUndefined();
    expect(parseBearer('Basic abc')).toBeUndefined();
    expect(parseBearer('Bearer semdoispontos')).toBeUndefined();
    expect(parseBearer('Bearer Nome-Maiusculo:x')).toBeUndefined();
  });
});

describe('MachineAuth', () => {
  it('MIR-03 identifica a máquina, cacheia e recusa segredo errado ou máquina desconhecida', async () => {
    let calls = 0;
    const { machines } = parseMirrorTokens(`rafael:${HASH_A},gabriel:${HASH_B}`);
    const auth = new MachineAuth(machines, async (pw, h) => {
      calls++;
      const { verifyPassword } = await import('../remote/password');
      return verifyPassword(pw, h);
    });
    expect(await auth.identify('Bearer rafael:segredo-do-rafael')).toBe('rafael');
    expect(await auth.identify('Bearer rafael:segredo-do-rafael')).toBe('rafael');
    expect(calls).toBe(1); // segunda vez veio do cache
    expect(await auth.identify('Bearer gabriel:errado')).toBeUndefined();
    expect(await auth.identify('Bearer ninguem:segredo-do-rafael')).toBeUndefined();
    expect(await auth.identify(undefined)).toBeUndefined();
    expect(auth.names).toEqual(['rafael', 'gabriel']);
  });

  it('MIR-03b nome desconhecido também roda o scrypt (contra um hash fictício): o tempo não revela quais nomes existem', async () => {
    const { machines } = parseMirrorTokens(`rafael:${HASH_A}`);
    const seen: Array<{ pw: string; logN: number; known: boolean }> = [];
    const auth = new MachineAuth(machines, async (pw, h) => {
      seen.push({ pw, logN: h.logN, known: h === machines.get('rafael') });
      return true; // nem um "acerto" contra o fictício abre a porta
    });
    expect(await auth.identify('Bearer ninguem:segredo-do-rafael')).toBeUndefined();
    expect(await auth.identify('Bearer ninguem:segredo-do-rafael')).toBeUndefined(); // nunca entra no cache
    expect(seen).toEqual([
      { pw: 'segredo-do-rafael', logN: 10, known: false },
      { pw: 'segredo-do-rafael', logN: 10, known: false },
    ]);
  });
});
