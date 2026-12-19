// server/mirror/config.ts
// HABBLAUD_MIRROR_TOKENS="maquina:hash,maquina:hash" liga o espelho de máquinas; HABBLAUD_MIRROR_ROOT muda a pasta.
import { join, resolve } from 'node:path';
import { tr } from '../../shared/i18n';
import type { PasswordHash } from '../remote/password';
import { parseMirrorTokens } from './tokens';

export interface MirrorConfig {
  /** Onde ficam as pastas <máquina>/.claude (padrão <dataDir>/maquinas). */
  root: string;
  machines: ReadonlyMap<string, PasswordHash>;
}

export function parseMirrorConfig(env: NodeJS.ProcessEnv, dataDir: string): { config?: MirrorConfig; warning?: string } {
  const raw = env.HABBLAUD_MIRROR_TOKENS?.trim();
  if (!raw) return {};
  const parsed = parseMirrorTokens(raw);
  if (parsed.invalid.length) {
    return {
      warning: tr('espelho de máquinas desligado: HABBLAUD_MIRROR_TOKENS com entrada inválida ({0}); formato maquina:hash,maquina:hash (npm run escritorio:hash)', [parsed.invalid.join(', ')]),
    };
  }
  if (!parsed.machines.size) return {};
  const root = resolve(env.HABBLAUD_MIRROR_ROOT?.trim() || join(dataDir, 'maquinas'));
  return { config: { root, machines: parsed.machines } };
}
