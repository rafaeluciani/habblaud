// server/mirror/http.ts
// Rotas que o Mensageiro de cada Mac chama (autenticado por token de máquina; ver http/remote.ts):
//   GET  /api/mirror/state                     o que o servidor já tem desta máquina (para reconciliar)
//   POST /api/mirror/append {path, offset, bytes(base64)}  grava um pedaço; 409 {size} se o offset não bate
//   POST /api/mirror/delete {path}             apaga um arquivo espelhado
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tr } from '../../shared/i18n';
import { HttpError, readJson, sendJson } from '../http/app';
import { errMsg, log } from '../log';
import { MAX_CHUNK, MirrorConflict, type MirrorStore } from './store';

/** base64 cresce 4/3 mais o resto do JSON: folga de 40% sobre o pedaço. */
export const MAX_MIRROR_BODY = Math.ceil(MAX_CHUNK * 1.4);

const MIRROR_PATHS = new Set(['/api/mirror/state', '/api/mirror/append', '/api/mirror/delete']);

export function isMirrorPath(path: string): boolean {
  return MIRROR_PATHS.has(path);
}

/**
 * Rotas que uma máquina autenticada (Bearer nome:segredo) pode usar pela porta remota: o espelho e as rotas que os
 * hooks/plugins do Claude Code chamam em http://127.0.0.1:4747 (o Mensageiro as repassa de cada Mac, Fase 2).
 */
export function isMachinePath(path: string): boolean {
  return (
    isMirrorPath(path) ||
    path === '/api/permissions' ||
    /^\/api\/permissions\/[^/]+\/wait$/.test(path) ||
    path === '/api/mod/inbox' ||
    path === '/api/mod/inbox/ack' ||
    path === '/api/mod/summary'
  );
}

export type MirrorRoutes = (req: IncomingMessage, res: ServerResponse, path: string, machine: string) => void;

function rec(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, tr('esperado um objeto JSON'));
  return v as Record<string, unknown>;
}

export function createMirrorRoutes(store: MirrorStore): MirrorRoutes {
  return (req, res, path, machine) => {
    const method = req.method ?? 'GET';
    const fail = (err: unknown) => {
      if (res.headersSent) return;
      if (err instanceof MirrorConflict) sendJson(res, 409, { error: err.message, size: err.size });
      else if (err instanceof HttpError) sendJson(res, err.status, { error: err.message });
      else {
        log.warn(tr('Erro no espelho ({0} {1}): {2}', [machine, path, errMsg(err)]));
        sendJson(res, 500, { error: tr('erro interno') });
      }
    };

    if (path === '/api/mirror/state') {
      req.resume();
      if (method !== 'GET') return sendJson(res, 405, { error: tr('método não permitido') });
      store.touch(machine);
      return sendJson(res, 200, { machine, ...store.state(machine), now: Date.now() });
    }

    if (path === '/api/mirror/append' || path === '/api/mirror/delete') {
      if (method !== 'POST') {
        req.resume();
        return sendJson(res, 405, { error: tr('método não permitido') });
      }
      readJson(req, MAX_MIRROR_BODY)
        .then((raw) => {
          const body = rec(raw);
          if (path === '/api/mirror/delete') {
            store.remove(machine, body.path);
            return sendJson(res, 200, { ok: true });
          }
          const offset = body.offset;
          if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0) {
            throw new HttpError(400, tr('offset precisa ser um inteiro ≥ 0'));
          }
          if (typeof body.bytes !== 'string') throw new HttpError(400, tr('bytes precisa ser texto em base64'));
          const size = store.append(machine, body.path, offset, Buffer.from(body.bytes, 'base64'));
          sendJson(res, 200, { ok: true, size });
        })
        .catch(fail);
      return;
    }

    req.resume();
    sendJson(res, 404, { error: tr('rota não encontrada') });
  };
}
