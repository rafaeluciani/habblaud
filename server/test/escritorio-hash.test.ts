// server/test/escritorio-hash.test.ts
import { describe, expect, it } from 'vitest';
import { formatEntry, generate, machineNameWarning, MIN_SECRET, NAME_RE, parseArgs } from '../../scripts/escritorio-hash';
import { parsePasswordHash, verifyPassword } from '../remote/password';

describe('escritorio-hash', () => {
  it('HSH-01 parseArgs lê --name e --password e --help', () => {
    expect(parseArgs(['--name', 'rafael', '--password', 'abcdefghijkl'])).toEqual({
      name: 'rafael',
      password: 'abcdefghijkl',
      help: false,
    });
    expect(parseArgs(['--help']).help).toBe(true);
    expect(parseArgs([])).toEqual({ name: undefined, password: undefined, help: false });
  });

  it('HSH-02 formatEntry junta nome e hash com ":"', () => {
    expect(formatEntry('rafael', 'scrypt:15:8:1:a:b')).toBe('rafael:scrypt:15:8:1:a:b');
  });

  it('HSH-03 generate devolve uma entrada válida que o verificador aceita', async () => {
    const entry = await generate('gabriel', 'segredo-muito-longo', 10);
    const i = entry.indexOf(':');
    expect(entry.slice(0, i)).toBe('gabriel');
    const hash = parsePasswordHash(entry.slice(i + 1));
    expect(hash).toBeDefined();
    expect(await verifyPassword('segredo-muito-longo', hash!)).toBe(true);
  });

  it('HSH-04 generate recusa nome inválido e segredo curto', async () => {
    await expect(generate('Gabriel', 'segredo-muito-longo', 10)).rejects.toThrow(/nome/);
    await expect(generate('gabriel', 'curto', 10)).rejects.toThrow(String(MIN_SECRET));
    expect(NAME_RE.test('maquina-1')).toBe(true);
    expect(NAME_RE.test('-x')).toBe(false);
  });

  it('HSH-05 machineNameWarning avisa só quando o nome serve ao painel mas não a MACHINE_RE', () => {
    expect(machineNameWarning('maquina-1')).toBeUndefined();
    expect(machineNameWarning('Gabriel')).toBeUndefined();
    const w = machineNameWarning('rafael.luciani');
    expect(w).toMatch(/HABBLAUD_REMOTE_USERS/);
    expect(w).toMatch(/HABBLAUD_MIRROR_TOKENS/);
    expect(machineNameWarning('rafa_1')).toBeDefined();
  });
});
