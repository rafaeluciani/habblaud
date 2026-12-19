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

// HABBLAUD_PROJECT_TITLES="Ultrafit=ultrafit,bodysculpt;Resulta=resulta;Waters Edge=waters edge"
// → a conversa aberta numa pasta que nenhum projeto reconhece (ex.: a pasta de usuário) vai para a sala do projeto
// citado no título dela, se for um só. As salas de projeto juntam as conversas de todas as máquinas.

/** Prefixo do id (e caminho) das salas de projeto criadas pelo título; o nome mostrado é o do projeto. */
export const PROJECT_ROOM_PREFIX = 'projeto:';

export interface TitleRule {
  name: string;
  words: string[];
}

/** Minúsculas e sem acento, para comparar títulos e palavras-chave. */
function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export function parseProjectTitles(raw: string | undefined): TitleRule[] {
  const rules: TitleRule[] = [];
  for (const part of (raw ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    const words = part
      .slice(i + 1)
      .split(',')
      .map((w) => fold(w.trim()))
      .filter(Boolean);
    if (!name || !words.length) continue;
    rules.push({ name, words });
  }
  return rules;
}

/** Projetos citados no título (palavra-chave como palavra inteira, sem diferenciar maiúsculas e acentos). */
export function titleProjects(rules: readonly TitleRule[], title: string): string[] {
  const t = fold(title);
  const found: string[] = [];
  for (const rule of rules) {
    const hit = rule.words.some((w) => {
      const re = new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`);
      return re.test(t);
    });
    if (hit) found.push(rule.name);
  }
  return found;
}

/**
 * Sala de projeto ("projeto:Nome") para a conversa aberta em `cwdRoom`, pelo título; undefined quando a pasta já tem
 * projeto (HABBLAUD_PROJECT_MAP), quando o título não cita nenhum projeto ou cita mais de um.
 */
export function titleRoom(
  folderRules: readonly ProjectRule[],
  titleRules: readonly TitleRule[],
  cwdRoom: string,
  title: string | undefined,
): string | undefined {
  if (!title || !titleRules.length || matchProject(folderRules, cwdRoom)) return undefined;
  const found = titleProjects(titleRules, title);
  return found.length === 1 ? `${PROJECT_ROOM_PREFIX}${found[0]}` : undefined;
}
