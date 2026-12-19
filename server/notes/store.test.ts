// Quadro de recados: limpeza do texto, tetos, feito/apagar, aviso de mudança e gravação atômica em disco.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanNoteText, notesOf, NOTE_AUTHOR_RE, NOTE_ROOMS_MAX, NOTE_TEXT_MAX, NOTES_PER_ROOM_MAX, type NotesBoard } from '../../shared/notes';
import { parseAllow, REMOTE_USER_RE } from '../http/remote';
import { NotesStore } from './store';

function memory(): NotesStore {
  let n = 0;
  return new NotesStore(null, () => 1_000, () => `n${n++}`);
}

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'habblaud-notes-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('cleanNoteText', () => {
  it('troca controles e caracteres invisíveis por espaço e junta espaços', () => {
    expect(cleanNoteText('  a\n\tb\u0000c‮d​e  ')).toBe('a b c d e');
    expect(cleanNoteText('<script>x</script>')).toBe('<script>x</script>');
    // o "junta-emoji" (ZWJ) fica, para não quebrar 👨‍💻
    expect(cleanNoteText('👨‍💻')).toBe('👨‍💻');
  });
});

describe('NotesStore', () => {
  it('adiciona com autor válido e ignora autor torto; recusa vazio e longo demais', () => {
    const s = memory();
    expect(s.add('sala', '  Subir   o pixel ', 'rafael')).toEqual({ note: { id: 'n0', text: 'Subir o pixel', by: 'rafael', at: 1_000 } });
    expect(s.add('sala', 'x', 'nome com espaço')).toEqual({ note: { id: 'n1', text: 'x', at: 1_000 } });
    expect(s.add('sala', '   ')).toMatchObject({ error: 'invalid' });
    expect(s.add('sala', 42)).toMatchObject({ error: 'invalid' });
    expect(s.add('', 'x')).toMatchObject({ error: 'invalid' });
    expect(s.add('sala', 'a'.repeat(NOTE_TEXT_MAX))).toHaveProperty('note');
    expect(s.add('sala', 'a'.repeat(NOTE_TEXT_MAX + 1))).toMatchObject({ error: 'too-long' });
    expect(s.all().sala).toHaveLength(3);
  });

  it(`no máximo ${NOTES_PER_ROOM_MAX} por sala e ${NOTE_ROOMS_MAX} salas`, () => {
    const s = memory();
    for (let i = 0; i < NOTES_PER_ROOM_MAX; i++) s.add('cheia', `item ${i}`);
    expect(s.add('cheia', 'mais um')).toMatchObject({ error: 'full' });
    for (let i = 1; i < NOTE_ROOMS_MAX; i++) expect(s.add(`sala${i}`, 'x')).toHaveProperty('note');
    expect(s.add('sala-nova', 'x')).toMatchObject({ error: 'full' });
    expect(s.add('sala1', 'na sala que já existe ainda cabe')).toHaveProperty('note');
  });

  it('no teto de salas, sala fechada só com recados feitos abre vaga; pendente nunca some sozinho', () => {
    const s = memory();
    for (let i = 0; i < NOTE_ROOMS_MAX; i++) s.add(`sala${i}`, 'x');
    const closed = (r: string) => r === 'sala0' || r === 'sala1';
    // sala0 e sala1 fecharam, mas os recados delas ainda estão pendentes: continua cheio.
    expect(s.add('sala-nova', 'x', undefined, closed)).toMatchObject({ error: 'full' });
    s.setDone('sala0', s.all().sala0[0].id, true);
    // sala0 fechada e toda feita: sai e dá lugar à nova; sala1 (pendente) e as abertas ficam.
    expect(s.add('sala-nova', 'x', undefined, closed)).toHaveProperty('note');
    expect(Object.keys(s.all())).not.toContain('sala0');
    expect(Object.keys(s.all())).toContain('sala1');
    expect(Object.keys(s.all())).toHaveLength(NOTE_ROOMS_MAX);
    // Sem o teto batido, nada é descartado.
    const t = memory();
    t.add('a', 'x');
    t.setDone('a', t.all().a[0].id, true);
    t.add('b', 'x', undefined, () => true);
    expect(Object.keys(t.all()).sort()).toEqual(['a', 'b']);
  });

  it('ids de sala como __proto__ e constructor são chaves comuns, nunca herdadas', () => {
    const s = memory();
    s.add('__proto__', 'a');
    const board = s.all();
    expect(Object.keys(board)).toEqual(['__proto__']);
    expect(JSON.parse(JSON.stringify(board))).toHaveProperty(['__proto__']);
    expect(notesOf(board, '__proto__')).toHaveLength(1);
    expect(notesOf(board, 'constructor')).toEqual([]);
    expect(notesOf(board, 'toString')).toEqual([]);
    const again = memory();
    (again as unknown as { model: { replace(r: unknown): void } }).model.replace(JSON.parse('{"__proto__":[{"id":"n","text":"t","at":1}]}'));
    expect(notesOf(again.all(), '__proto__')[0].text).toBe('t');
  });

  it('marca feito (idempotente), desmarca, apaga; sala vazia some do quadro', () => {
    const s = memory();
    const seen: NotesBoard[] = [];
    s.onChange((b) => seen.push(b));
    s.add('sala', 'a', 'gabriel');
    expect(s.setDone('sala', 'n0', true, 'rafael')).toEqual({ note: { id: 'n0', text: 'a', by: 'gabriel', at: 1_000, done: { by: 'rafael', at: 1_000 } } });
    s.setDone('sala', 'n0', true, 'gabriel');
    expect(s.all().sala[0].done?.by).toBe('rafael');
    expect(seen).toHaveLength(2);
    s.setDone('sala', 'n0', false);
    expect(s.all().sala[0].done).toBeUndefined();
    expect(s.setDone('sala', 'zzz', true)).toMatchObject({ error: 'not-found' });
    expect(s.remove('sala', 'n0')).toHaveProperty('note');
    expect(s.all()).toEqual({});
    expect(s.remove('sala', 'n0')).toMatchObject({ error: 'not-found' });
    expect(seen.at(-1)).toEqual({});
    expect(seen).toHaveLength(4);
  });

  it('quem recebe o quadro não mexe no guardado; um ouvinte quebrado não atrapalha', () => {
    const s = memory();
    s.onChange(() => {
      throw new Error('x');
    });
    s.add('sala', 'a');
    s.all().sala[0].text = 'mexido';
    expect(s.all().sala[0].text).toBe('a');
  });

  it('grava em disco com modo 600, por cima de um temporário velho, e relê igual', () => {
    const file = join(tmp(), 'dados', 'notes.json');
    const s = new NotesStore(file, () => 5, () => 'id1');
    s.add('projeto:Loja', 'Conferir pedidos', 'rafael');
    writeFileSync(`${file}.tmp`, 'lixo', { mode: 0o644 });
    s.setDone('projeto:Loja', 'id1', true, 'gabriel');
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ version: 1 });
    const again = new NotesStore(file);
    again.load();
    expect(again.all()).toEqual(s.all());
  });

  it('disco recusou: devolve erro, desfaz na memória e não avisa ninguém', () => {
    const blocker = join(tmp(), 'bloqueio');
    writeFileSync(blocker, 'um arquivo onde devia ser pasta');
    const s = new NotesStore(join(blocker, 'notes.json'), () => 5, () => 'id1');
    const seen: NotesBoard[] = [];
    s.onChange((b) => seen.push(b));
    const r = s.add('projeto:Loja', 'Conferir pedidos', 'rafael');
    expect(r).toMatchObject({ error: 'storage' });
    expect(s.all()).toEqual({});
    expect(seen).toEqual([]);
  });

  it('disco recusou ao marcar feito ou apagar: o recado volta como estava', () => {
    const dir = tmp();
    const file = join(dir, 'dados', 'notes.json');
    const s = new NotesStore(file, () => 5, () => 'id1');
    s.add('projeto:Loja', 'Conferir pedidos');
    const before = s.all();
    // Uma pasta no lugar do temporário faz a gravação falhar.
    mkdirSync(`${file}.tmp`);
    expect(s.setDone('projeto:Loja', 'id1', true)).toMatchObject({ error: 'storage' });
    expect(s.remove('projeto:Loja', 'id1')).toMatchObject({ error: 'storage' });
    expect(s.all()).toEqual(before);
  });

  it('ao ler, descarta o torto e limpa o resto; arquivo ilegível ou ausente = quadro vazio', () => {
    const file = join(tmp(), 'notes.json');
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        rooms: {
          sala: [
            { id: 'a', text: ' ok\n', at: 1, by: 'rafael', done: { at: 2, by: '<b>' } },
            { id: 'b', text: 'x'.repeat(500), at: 1, by: 'nome torto!' },
            { id: '', text: 'sem id', at: 1 },
            { id: 'c', text: 3, at: 1 },
            { id: 'd', text: '   ', at: 1 },
            'lixo',
          ],
          vazia: [],
          naoLista: 'x',
        },
      }),
    );
    const s = new NotesStore(file);
    s.load();
    const b = s.all();
    expect(Object.keys(b)).toEqual(['sala']);
    expect(b.sala[0]).toEqual({ id: 'a', text: 'ok', at: 1, by: 'rafael', done: { at: 2 } });
    expect(b.sala[1].text).toHaveLength(NOTE_TEXT_MAX);
    expect(b.sala[1].by).toBeUndefined();
    expect(b.sala).toHaveLength(2);

    writeFileSync(file, '{ torto');
    const torto = new NotesStore(file);
    torto.load();
    expect(torto.all()).toEqual({});
    const ausente = new NotesStore(join(tmp(), 'nada.json'));
    ausente.load();
    expect(ausente.all()).toEqual({});
  });

  it('o autor aceito é o mesmo formato do usuário do painel', () => {
    expect(NOTE_AUTHOR_RE.source).toBe(REMOTE_USER_RE.source);
  });

  it('HABBLAUD_REMOTE_ALLOW aceita "notes"', () => {
    expect([...parseAllow('permissions,messages,notes')]).toEqual(['permissions', 'messages', 'notes']);
  });
});
