// server/mirror/config.test.ts
import { describe, expect, it } from 'vitest';
import { hashPassword } from '../remote/password';
import { parseMirrorConfig } from './config';

const HASH = await hashPassword('segredo-muito-longo', 10);

describe('parseMirrorConfig', () => {
  it('MCF-01 sem HABBLAUD_MIRROR_TOKENS: desligado, sem aviso', () => {
    expect(parseMirrorConfig({}, '/dados')).toEqual({});
  });

  it('MCF-02 com tokens: liga, raiz padrão <dataDir>/maquinas ou HABBLAUD_MIRROR_ROOT', () => {
    const r = parseMirrorConfig({ HABBLAUD_MIRROR_TOKENS: `rafael:${HASH},gabriel:${HASH}` }, '/dados');
    expect(r.warning).toBeUndefined();
    expect(r.config?.root).toBe('/dados/maquinas');
    expect([...r.config!.machines.keys()]).toEqual(['rafael', 'gabriel']);
    expect(parseMirrorConfig({ HABBLAUD_MIRROR_TOKENS: `rafael:${HASH}`, HABBLAUD_MIRROR_ROOT: '/srv/x/' }, '/dados').config?.root).toBe('/srv/x');
  });

  it('MCF-03 entrada inválida: desligado com aviso que cita o gerador', () => {
    const r = parseMirrorConfig({ HABBLAUD_MIRROR_TOKENS: `Rafael:${HASH}` }, '/dados');
    expect(r.config).toBeUndefined();
    expect(r.warning).toMatch(/escritorio:hash/);
    expect(r.warning).toMatch(/Rafael/);
  });
});
