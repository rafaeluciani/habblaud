// Quadro de recados por sala (lista compartilhada de pendências): tipos, limites e as regras do quadro em memória, comuns
// ao servidor (server/notes/, que grava em disco) e à página (client/src/ui/notes.ts; o ?mock=1 usa o mesmo quadro).
// Os recados chegam pelo SSE no evento `notes` (o quadro inteiro, a cada mudança).
import { tr } from './i18n';

/** Tamanho máximo de um recado, em caracteres (depois de limpo). */
export const NOTE_TEXT_MAX = 200;
/** Recados por sala (feitos contam: apague os velhos para abrir espaço). */
export const NOTES_PER_ROOM_MAX = 50;
/** Salas com recados guardados (teto do arquivo: uma sala que sumiu não deixa o arquivo crescer sem fim). */
export const NOTE_ROOMS_MAX = 100;

export interface Note {
  id: string;
  /** Texto já limpo (sem caracteres de controle, espaços juntados). Na tela, sempre como texto (nunca HTML). */
  text: string;
  /** Usuário do painel que criou (login da porta remota, ex.: "rafael"); ausente = pelo próprio computador. */
  by?: string;
  at: number;
  /** Marcado como feito: por quem e quando. */
  done?: { by?: string; at: number };
}

/**
 * O quadro todo: id da sala → recados (do mais antigo para o mais novo). Sala sem recados não aparece. Montado sem
 * protótipo (Object.create(null)); leia sempre por `notesOf`, para um id como `constructor` não achar nada herdado.
 */
export type NotesBoard = Record<string, Note[]>;

/** Os recados de uma sala (só chaves próprias do quadro; sala sem recados = lista vazia). */
export function notesOf(board: NotesBoard, room: string): Note[] {
  return Object.hasOwn(board, room) ? board[room] : [];
}

/**
 * Limpa o texto de um recado: tira caracteres de controle e de direção do texto (que embaralham a leitura; o \u200d fica, ele monta emojis), junta
 * espaços e quebras de linha num espaço só e apara as pontas. Devolve '' quando não sobra nada.
 */
export function cleanNoteText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Id de sala aceito (o caminho do projeto ou `projeto:Nome`): o bastante para qualquer pasta real. */
export const NOTE_ROOM_ID_MAX = 512;
/** Autor aceito: o mesmo formato do usuário do painel (server/http/remote.ts REMOTE_USER_RE). */
export const NOTE_AUTHOR_RE = /^[A-Za-z0-9_.-]{1,32}$/;

/** `storage` = o servidor não conseguiu gravar (disco cheio, sem permissão): nada mudou. */
export type NoteResult = { note: Note } | { error: 'invalid' | 'too-long' | 'full' | 'not-found' | 'storage'; reason: string };

function cleanBy(v: unknown): string | undefined {
  return typeof v === 'string' && NOTE_AUTHOR_RE.test(v) ? v : undefined;
}

/** Um recado vindo de fora (arquivo), conferido campo a campo; torto = undefined (descartado). */
export function saneNote(raw: unknown): Note | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== 'string' || !o.id || o.id.length > 64 || typeof o.text !== 'string' || typeof o.at !== 'number') return undefined;
  const text = cleanNoteText(o.text).slice(0, NOTE_TEXT_MAX);
  if (!text) return undefined;
  const note: Note = { id: o.id, text, at: o.at };
  const by = cleanBy(o.by);
  if (by) note.by = by;
  const d = o.done as Record<string, unknown> | undefined;
  if (d && typeof d === 'object' && typeof d.at === 'number') {
    note.done = { at: d.at };
    const doneBy = cleanBy(d.by);
    if (doneBy) note.done.by = doneBy;
  }
  return note;
}

function copy(n: Note): Note {
  return { ...n, ...(n.done ? { done: { ...n.done } } : {}) };
}

/** O quadro em memória, com as regras (limpeza, tetos, feito/apagar). Quem grava ou transmite fica por fora. */
export class NotesBoardModel {
  private board = new Map<string, Note[]>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly newId: () => string = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
  ) {}

  /** Troca o quadro pelo que veio de fora, descartando o torto e respeitando os tetos. */
  replace(rooms: unknown): void {
    this.board.clear();
    if (!rooms || typeof rooms !== 'object') return;
    for (const [room, list] of Object.entries(rooms as Record<string, unknown>)) {
      if (this.board.size >= NOTE_ROOMS_MAX) break;
      if (!room || room.length > NOTE_ROOM_ID_MAX || !Array.isArray(list)) continue;
      const notes = list.map(saneNote).filter((n): n is Note => !!n).slice(0, NOTES_PER_ROOM_MAX);
      if (notes.length) this.board.set(room, notes);
    }
  }

  /** O quadro todo (cópia: quem recebe não mexe no guardado). */
  all(): NotesBoard {
    // Sem protótipo: uma sala com id `__proto__` vira chave comum (e sai no JSON), não troca o protótipo.
    const out: NotesBoard = Object.create(null) as NotesBoard;
    for (const [room, list] of this.board) out[room] = list.map(copy);
    return out;
  }

  /**
   * `closed(sala)` diz se a sala deixou de existir. Só é consultado com o quadro no teto de salas: as salas fechadas em
   * que todos os recados já estão feitos são descartadas para abrir vaga (recado pendente nunca some sozinho).
   */
  add(room: string, rawText: unknown, by?: string, closed?: (room: string) => boolean): NoteResult {
    if (typeof rawText !== 'string' || !room || room.length > NOTE_ROOM_ID_MAX) return { error: 'invalid', reason: tr('esperado {room, text}') };
    const text = cleanNoteText(rawText);
    if (!text) return { error: 'invalid', reason: tr('o recado está vazio') };
    if (text.length > NOTE_TEXT_MAX) return { error: 'too-long', reason: tr('recado longo demais (máximo de {0} caracteres)', [NOTE_TEXT_MAX]) };
    const list = this.board.get(room) ?? [];
    if (list.length >= NOTES_PER_ROOM_MAX) return { error: 'full', reason: tr('esta sala já tem {0} recados: apague os que já foram feitos', [NOTES_PER_ROOM_MAX]) };
    if (!this.board.has(room) && this.board.size >= NOTE_ROOMS_MAX && closed) {
      for (const [r, notes] of [...this.board]) if (r !== room && notes.every((n) => n.done) && closed(r)) this.board.delete(r);
    }
    if (!this.board.has(room) && this.board.size >= NOTE_ROOMS_MAX) return { error: 'full', reason: tr('recados demais guardados: apague os de salas antigas') };
    const note: Note = { id: this.newId(), text, at: this.now() };
    const who = cleanBy(by);
    if (who) note.by = who;
    this.board.set(room, [...list, note]);
    return { note: copy(note) };
  }

  /** Marca (ou desmarca) como feito. `changed` diz se mudou algo (repetir não muda). */
  setDone(room: string, id: string, done: boolean, by?: string): NoteResult & { changed?: boolean } {
    const note = this.board.get(room)?.find((n) => n.id === id);
    if (!note) return { error: 'not-found', reason: tr('recado não encontrado (talvez alguém já tenha apagado)') };
    let changed = false;
    if (done && !note.done) {
      note.done = { at: this.now() };
      const who = cleanBy(by);
      if (who) note.done.by = who;
      changed = true;
    } else if (!done && note.done) {
      delete note.done;
      changed = true;
    }
    return { note: copy(note), changed };
  }

  remove(room: string, id: string): NoteResult {
    const list = this.board.get(room);
    const note = list?.find((n) => n.id === id);
    if (!list || !note) return { error: 'not-found', reason: tr('recado não encontrado (talvez alguém já tenha apagado)') };
    const rest = list.filter((n) => n.id !== id);
    if (rest.length) this.board.set(room, rest);
    else this.board.delete(room);
    return { note: copy(note) };
  }
}
