// Rota dos recados: o erro de gravação do servidor chega à página como erro (500 com mensagem), nunca como sucesso.
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { setQuiet } from '../log';
import { handleNotesRoute } from './http';
import { NotesStore } from './store';

setQuiet(true);

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function call(store: NotesStore, body: unknown): Promise<{ status: number; body: { error?: string } }> {
  return new Promise((ok) => {
    const req = { method: 'POST', resume: () => {} } as unknown as IncomingMessage;
    const res = { headersSent: false, setHeader: () => {} } as unknown as ServerResponse;
    handleNotesRoute(
      req,
      res,
      '/api/notes',
      { store, roomExists: () => true, readJson: async () => body, sendJson: (_res, status, b) => ok({ status, body: b as { error?: string } }) },
      { canWrite: true, deniedMessage: 'não' },
    );
  });
}

describe('handleNotesRoute', () => {
  it('falha ao gravar notes.json responde 500 com mensagem e o recado não fica', async () => {
    const d = mkdtempSync(join(tmpdir(), 'habblaud-notes-http-'));
    dirs.push(d);
    writeFileSync(join(d, 'bloqueio'), 'x');
    const store = new NotesStore(join(d, 'bloqueio', 'notes.json'));
    const r = await call(store, { room: 'sala', text: 'oi' });
    expect(r.status).toBe(500);
    expect(r.body.error).toMatch(/guardar o recado/);
    expect(store.all()).toEqual({});
  });

  it('gravou: 201', async () => {
    const r = await call(new NotesStore(null), { room: 'sala', text: 'oi' });
    expect(r.status).toBe(201);
  });
});
