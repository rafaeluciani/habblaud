// Quadro de recados por sala, em disco: `<dataDir>/notes.json`, modo 600, escrita atômica (temporário + rename).
//
// Uma lista curta de pendências por sala, compartilhada por quem usa o painel (ex.: Rafael e Gabriel). As regras
// (texto limpo, teto de tamanho e de quantidade) ficam em shared/notes.ts (NotesBoardModel); aqui só grava, lê e avisa.
// Arquivo ausente ou ilegível = quadro vazio (nada estoura no início do servidor); linhas tortas são descartadas.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { NotesBoardModel, type NoteResult, type NotesBoard } from '../../shared/notes';
import { errMsg, log } from '../log';
import { tr } from '../../shared/i18n';

export { NOTE_ROOM_ID_MAX, type NoteResult } from '../../shared/notes';
export const NOTES_FILE = 'notes.json';
const FILE_MODE = 0o600;

export class NotesStore {
  private model: NotesBoardModel;
  private listeners = new Set<(board: NotesBoard) => void>();

  /** `file` null = só em memória (testes). */
  constructor(
    private readonly file: string | null,
    now: () => number = Date.now,
    newId: () => string = () => randomUUID(),
  ) {
    this.model = new NotesBoardModel(now, newId);
  }

  load(): void {
    if (!this.file) return;
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as { rooms?: unknown } | null;
      this.model.replace(raw?.rooms);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn(tr('{0} ilegível ({1}); quadro de recados vazio.', [NOTES_FILE, errMsg(err)]));
    }
  }

  /** O quadro todo (cópia: quem recebe não mexe no guardado). */
  all(): NotesBoard {
    return this.model.all();
  }

  /** Avisado a cada mudança, com o quadro novo. Devolve a função que cancela. */
  onChange(cb: (board: NotesBoard) => void): () => void {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  }

  /** `closed`: a sala deixou de existir? (abre vaga no teto de salas; ver NotesBoardModel.add). */
  add(room: string, rawText: unknown, by?: string, closed?: (room: string) => boolean): NoteResult {
    const before = this.model.all();
    const r = this.model.add(room, rawText, by, closed);
    return 'note' in r ? this.commit(before, r) : r;
  }

  /** Marca (ou desmarca) como feito. */
  setDone(room: string, id: string, done: boolean, by?: string): NoteResult {
    const before = this.model.all();
    const { changed, ...r } = this.model.setDone(room, id, done, by);
    return changed ? this.commit(before, r as NoteResult) : (r as NoteResult);
  }

  remove(room: string, id: string): NoteResult {
    const before = this.model.all();
    const r = this.model.remove(room, id);
    return 'note' in r ? this.commit(before, r) : r;
  }

  /**
   * Grava a mudança já feita na memória e avisa quem escuta. Se o disco recusar, desfaz na memória (volta a `before`),
   * não avisa ninguém e devolve o erro: o recado não pode parecer guardado e sumir no próximo reinício.
   */
  private commit(before: NotesBoard, r: NoteResult): NoteResult {
    if (!this.save()) {
      this.model.replace(before);
      return { error: 'storage', reason: tr('não consegui guardar o recado no servidor; tente de novo') };
    }
    this.changed();
    return r;
  }

  private changed(): void {
    const board = this.all();
    for (const cb of this.listeners) {
      try {
        cb(board);
      } catch {
        // quem escuta não atrapalha a gravação
      }
    }
  }

  /** Devolve se gravou (sem arquivo, só memória, sempre "gravou"). */
  private save(): boolean {
    if (!this.file) return true;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify({ version: 1, rooms: this.model.all() }, null, 2)}\n`, { encoding: 'utf8', mode: FILE_MODE });
      // O `mode` só vale na criação: um temporário que já existia pode ter vindo frouxo.
      if (process.platform !== 'win32') chmodSync(tmp, FILE_MODE);
      renameSync(tmp, this.file);
      return true;
    } catch (err) {
      log.warn(tr('Não consegui gravar {0}: {1}', [this.file, errMsg(err)]));
      return false;
    }
  }
}
