// Quadro de recados por sala, em disco: `<dataDir>/notes.json`, modo 600, escrita atômica (temporário + rename).
//
// Uma lista curta de pendências por sala, compartilhada por quem usa o painel (ex.: Rafael e Gabriel). O texto chega
// limpo (shared/notes.ts cleanNoteText) e com teto de tamanho e de quantidade; a página sempre o mostra como texto.
// Arquivo ausente ou ilegível = quadro vazio (nada estoura no início do servidor); linhas tortas são descartadas.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { cleanNoteText, NOTE_ROOMS_MAX, NOTE_TEXT_MAX, NOTES_PER_ROOM_MAX, type Note, type NotesBoard } from '../../shared/notes';
import { REMOTE_USER_RE } from '../http/remote';
import { errMsg, log } from '../log';
import { tr } from '../../shared/i18n';

export const NOTES_FILE = 'notes.json';
const FILE_MODE = 0o600;
/** Id de sala aceito (o caminho do projeto ou `projeto:Nome`): o bastante para qualquer pasta real. */
export const NOTE_ROOM_ID_MAX = 512;

export type NoteResult = { note: Note } | { error: 'invalid' | 'too-long' | 'full' | 'not-found'; reason: string };

function cleanBy(v: unknown): string | undefined {
  return typeof v === 'string' && REMOTE_USER_RE.test(v) ? v : undefined;
}

/** Um recado lido do arquivo, conferido campo a campo; torto = undefined (descartado). */
function sane(raw: unknown): Note | undefined {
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

export class NotesStore {
  private board = new Map<string, Note[]>();
  private listeners = new Set<(board: NotesBoard) => void>();

  /** `file` null = só em memória (testes). */
  constructor(
    private readonly file: string | null,
    private readonly now: () => number = Date.now,
    private readonly newId: () => string = () => randomUUID(),
  ) {}

  load(): void {
    if (!this.file) return;
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as { rooms?: unknown };
      const rooms = raw && typeof raw.rooms === 'object' && raw.rooms ? (raw.rooms as Record<string, unknown>) : {};
      this.board.clear();
      for (const [room, list] of Object.entries(rooms)) {
        if (this.board.size >= NOTE_ROOMS_MAX) break;
        if (!room || room.length > NOTE_ROOM_ID_MAX || !Array.isArray(list)) continue;
        const notes = list.map(sane).filter((n): n is Note => !!n).slice(0, NOTES_PER_ROOM_MAX);
        if (notes.length) this.board.set(room, notes);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn(tr('{0} ilegível ({1}); quadro de recados vazio.', [NOTES_FILE, errMsg(err)]));
    }
  }

  /** O quadro todo (cópia: quem recebe não mexe no guardado). */
  all(): NotesBoard {
    const out: NotesBoard = {};
    for (const [room, list] of this.board) out[room] = list.map((n) => ({ ...n, ...(n.done ? { done: { ...n.done } } : {}) }));
    return out;
  }

  /** Avisado a cada mudança, com o quadro novo. Devolve a função que cancela. */
  onChange(cb: (board: NotesBoard) => void): () => void {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  }

  add(room: string, rawText: unknown, by?: string): NoteResult {
    if (typeof rawText !== 'string' || !room || room.length > NOTE_ROOM_ID_MAX) return { error: 'invalid', reason: tr('esperado {room, text}') };
    const text = cleanNoteText(rawText);
    if (!text) return { error: 'invalid', reason: tr('o recado está vazio') };
    if (text.length > NOTE_TEXT_MAX) return { error: 'too-long', reason: tr('recado longo demais (máximo de {0} caracteres)', [NOTE_TEXT_MAX]) };
    const list = this.board.get(room) ?? [];
    if (list.length >= NOTES_PER_ROOM_MAX) return { error: 'full', reason: tr('esta sala já tem {0} recados: apague os que já foram feitos', [NOTES_PER_ROOM_MAX]) };
    if (!this.board.has(room) && this.board.size >= NOTE_ROOMS_MAX) return { error: 'full', reason: tr('recados demais guardados: apague os de salas antigas') };
    const note: Note = { id: this.newId(), text, at: this.now() };
    const who = cleanBy(by);
    if (who) note.by = who;
    this.board.set(room, [...list, note]);
    this.changed();
    return { note: { ...note } };
  }

  /** Marca (ou desmarca) como feito. */
  setDone(room: string, id: string, done: boolean, by?: string): NoteResult {
    const note = this.board.get(room)?.find((n) => n.id === id);
    if (!note) return { error: 'not-found', reason: tr('recado não encontrado (talvez alguém já tenha apagado)') };
    if (done && !note.done) {
      note.done = { at: this.now() };
      const who = cleanBy(by);
      if (who) note.done.by = who;
      this.changed();
    } else if (!done && note.done) {
      delete note.done;
      this.changed();
    }
    return { note: { ...note } };
  }

  remove(room: string, id: string): NoteResult {
    const list = this.board.get(room);
    const note = list?.find((n) => n.id === id);
    if (!list || !note) return { error: 'not-found', reason: tr('recado não encontrado (talvez alguém já tenha apagado)') };
    const rest = list.filter((n) => n.id !== id);
    if (rest.length) this.board.set(room, rest);
    else this.board.delete(room);
    this.changed();
    return { note };
  }

  private changed(): void {
    this.save();
    const board = this.all();
    for (const cb of this.listeners) {
      try {
        cb(board);
      } catch {
        // quem escuta não atrapalha a gravação
      }
    }
  }

  private save(): void {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify({ version: 1, rooms: Object.fromEntries(this.board) }, null, 2)}\n`, { encoding: 'utf8', mode: FILE_MODE });
      // O `mode` só vale na criação: um temporário que já existia pode ter vindo frouxo.
      if (process.platform !== 'win32') chmodSync(tmp, FILE_MODE);
      renameSync(tmp, this.file);
    } catch (err) {
      log.warn(tr('Não consegui gravar {0}: {1}', [this.file, errMsg(err)]));
    }
  }
}
