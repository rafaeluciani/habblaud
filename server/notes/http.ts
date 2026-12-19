// Rotas do quadro de recados por sala (/api/notes; server/notes/store.ts). A trava de escrita é conferida em
// http/app.ts antes de chegar aqui (Host local na porta local; na remota, `notes` em HABBLAUD_REMOTE_ALLOW).
//   GET  /api/notes          → { notes: NotesBoard }
//   POST /api/notes          { room, text }          → 201 { note }
//   POST /api/notes/done     { room, id, done }      → 200 { note }
//   POST /api/notes/delete   { room, id }            → 200 { ok: true }
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tr } from '../../shared/i18n';
import type { NotesStore, NoteResult } from './store';

/** O que a rota precisa saber do resto do servidor. */
export interface NoteRouteDeps {
  store: NotesStore;
  /** A sala existe agora (e não é do demo)? Só vale para criar recado: apagar e marcar valem mesmo com a sala fechada. */
  roomExists: (id: string) => boolean;
  readJson: (req: IncomingMessage, max?: number) => Promise<unknown>;
  sendJson: (res: ServerResponse, status: number, body: unknown) => void;
}

/** Corpo pequeno: um recado tem no máximo 200 caracteres. */
const BODY_MAX = 8 * 1024;

const STATUS: Record<Extract<NoteResult, { error: string }>['error'], number> = { invalid: 400, 'too-long': 400, full: 409, 'not-found': 404, storage: 500 };

export function isNotesPath(path: string): boolean {
  return path === '/api/notes' || path === '/api/notes/done' || path === '/api/notes/delete';
}

/**
 * Atende /api/notes*. `canWrite` = a trava de escrita desta requisição; `by` = usuário do painel que pediu (ausente pelo
 * próprio computador). Leitura vale para quem já chegou à API (como o snapshot).
 */
export function handleNotesRoute(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  deps: NoteRouteDeps,
  access: { canWrite: boolean; deniedMessage: string; by?: string },
): void {
  const method = req.method ?? 'GET';
  const { store, sendJson } = deps;
  if (path === '/api/notes' && (method === 'GET' || method === 'HEAD')) {
    sendJson(res, 200, { notes: store.all() });
    return;
  }
  if (method !== 'POST') {
    req.resume();
    res.setHeader('Allow', path === '/api/notes' ? 'GET, POST' : 'POST');
    sendJson(res, 405, { error: tr('método não permitido') });
    return;
  }
  if (!access.canWrite) {
    req.resume();
    sendJson(res, 403, { error: access.deniedMessage });
    return;
  }
  const reply = (r: NoteResult, ok: number, body?: unknown) =>
    'error' in r ? sendJson(res, STATUS[r.error], { error: r.reason }) : sendJson(res, ok, body ?? { note: r.note });
  deps
    .readJson(req, BODY_MAX)
    .then((raw) => {
      const b = (raw ?? {}) as { room?: unknown; text?: unknown; id?: unknown; done?: unknown };
      if (typeof b.room !== 'string' || !b.room) return sendJson(res, 400, { error: tr('esperado {room, text}') });
      if (path === '/api/notes') {
        if (!deps.roomExists(b.room)) return sendJson(res, 404, { error: tr('sala não encontrada') });
        return reply(store.add(b.room, b.text, access.by, (id) => !deps.roomExists(id)), 201);
      }
      if (typeof b.id !== 'string' || !b.id) return sendJson(res, 400, { error: tr('esperado {room, id}') });
      if (path === '/api/notes/done') {
        if (typeof b.done !== 'boolean') return sendJson(res, 400, { error: tr('esperado {room, id, done: boolean}') });
        return reply(store.setDone(b.room, b.id, b.done, access.by), 200);
      }
      return reply(store.remove(b.room, b.id), 200, { ok: true });
    })
    .catch((err: unknown) => {
      if (res.headersSent) return void res.destroy();
      const e = err as { status?: number; message?: string };
      sendJson(res, typeof e.status === 'number' ? e.status : 500, { error: typeof e.status === 'number' ? e.message : tr('erro interno') });
    });
}
