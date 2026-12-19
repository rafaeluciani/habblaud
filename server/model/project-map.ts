// HABBLAUD_PROJECT_MAP="Ultrafit=ecom-bodysculpt,ultrafit*;Resulta=resulta*;Waters Edge=waters-edge*"
// → o nome da sala de uma pasta vira "Projeto · pasta" (quando o usuário não renomeou a sala).
import { basename } from 'node:path';
import { ROOM_NAME_MAX } from './room-aliases';

export interface ProjectRule {
  name: string;
  patterns: RegExp[];
}

export function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .trim()
    .split('')
    .map((ch) => (ch === '*' ? '.*' : ch === '?' ? '.' : ch.replace(/[.+^${}()|[\]\\/-]/g, '\\$&')))
    .join('');
  return new RegExp(`^${escaped}$`, 'i');
}

export function parseProjectMap(raw: string | undefined): ProjectRule[] {
  const rules: ProjectRule[] = [];
  for (const part of (raw ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    const patterns = part
      .slice(i + 1)
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean)
      .map(globToRegExp);
    if (!name || !patterns.length) continue;
    rules.push({ name, patterns });
  }
  return rules;
}

export function matchProject(rules: readonly ProjectRule[], path: string): string | undefined {
  const folder = basename(path.replace(/\\/g, '/').replace(/\/+$/, ''));
  for (const rule of rules) if (rule.patterns.some((p) => p.test(folder))) return rule.name;
  return undefined;
}

/** "Projeto · pasta", cortado em ROOM_NAME_MAX com reticências; undefined quando nenhum projeto casa. */
export function projectRoomName(rules: readonly ProjectRule[], path: string): string | undefined {
  const project = matchProject(rules, path);
  if (!project) return undefined;
  const folder = basename(path.replace(/\\/g, '/').replace(/\/+$/, ''));
  const full = `${project} · ${folder}`;
  return full.length <= ROOM_NAME_MAX ? full : `${full.slice(0, ROOM_NAME_MAX - 1)}…`;
}
