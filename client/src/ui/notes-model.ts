// Quadro de recados da sala (ui/notes.ts): regras puras de exibição, sem DOM. Testadas em notes-model.test.ts.
import type { AccountInfo } from '../../../shared/types';
import type { Note } from '../../../shared/notes';
import { tr } from '../../../shared/i18n';

/** Quem escreveu (ou marcou feito), como aparece na tela. */
export interface NoteAuthor {
  /** Sigla do selinho (ex.: "R"). */
  short: string;
  /** Cor do selinho; ausente = cinza padrão. */
  color?: string;
  /** Nome por extenso (dica e leitor de tela). */
  name: string;
}

function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

/**
 * Usuário do painel → selinho. Se uma conta tem o mesmo nome (ou o mesmo primeiro nome) do usuário, usa a sigla e a
 * cor dela ("rafael" → conta "Rafael", sigla R); senão, o nome com inicial maiúscula. Sem usuário = o próprio computador.
 */
export function noteAuthor(by: string | undefined, accounts: readonly AccountInfo[]): NoteAuthor {
  if (!by) return { short: '·', name: tr('este computador') };
  const user = fold(by);
  const acc = accounts.find((a) => fold(a.name) === user) ?? accounts.find((a) => fold(a.name).split(/\s+/)[0] === user);
  if (acc) return { short: acc.short, color: acc.color, name: acc.name };
  const name = by.charAt(0).toUpperCase() + by.slice(1);
  return { short: name.charAt(0), name };
}

/** Ordem na tela: os pendentes primeiro (do mais antigo ao mais novo), depois os feitos (o feito mais recente primeiro). */
export function orderNotes(list: readonly Note[]): Note[] {
  const pending = list.filter((n) => !n.done).sort((a, b) => a.at - b.at);
  const done = list.filter((n) => n.done).sort((a, b) => b.done!.at - a.done!.at);
  return [...pending, ...done];
}

/** Rótulo do botão que abre a lista: "Recados", "Recados · 2 pendentes", "Recados · tudo feito". */
export function notesToggleLabel(list: readonly Note[]): { text: string; pending: number } {
  const pending = list.filter((n) => !n.done).length;
  if (!list.length) return { text: tr('Recados'), pending };
  if (!pending) return { text: tr('Recados · tudo feito'), pending };
  return { text: pending === 1 ? tr('Recados · 1 pendente') : tr('Recados · {0} pendentes', [pending]), pending };
}
