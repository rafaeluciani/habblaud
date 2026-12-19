import { describe, expect, it } from 'vitest';
import type { AccountInfo } from '../../../shared/types';
import type { Note } from '../../../shared/notes';
import { noteAuthor, notesToggleLabel, orderNotes } from './notes-model';

const acc = (name: string, short: string, color: string): AccountInfo =>
  ({ id: `.${short}`, short, name, color, configDir: '', sessions: 0, usageStatus: 'disabled' }) as AccountInfo;

describe('noteAuthor', () => {
  const accounts = [acc('Rafael', 'R', '#f08a3c'), acc('Gabriel Henrique', 'G', '#4aa8e8')];
  it('usuário com conta de mesmo nome (ou primeiro nome): sigla e cor da conta', () => {
    expect(noteAuthor('rafael', accounts)).toEqual({ short: 'R', color: '#f08a3c', name: 'Rafael' });
    expect(noteAuthor('gabriel', accounts)).toEqual({ short: 'G', color: '#4aa8e8', name: 'Gabriel Henrique' });
  });
  it('sem conta correspondente: nome com inicial maiúscula, sem cor', () => {
    expect(noteAuthor('ana', accounts)).toEqual({ short: 'A', name: 'Ana' });
  });
  it('sem usuário: o próprio computador', () => {
    expect(noteAuthor(undefined, accounts).name).toBe('este computador');
  });
  it('acento não atrapalha a comparação', () => {
    expect(noteAuthor('joao', [acc('João', 'J', '#000')]).short).toBe('J');
  });
});

describe('orderNotes / notesToggleLabel', () => {
  const list: Note[] = [
    { id: 'a', text: 'a', at: 3 },
    { id: 'b', text: 'b', at: 1, done: { at: 10 } },
    { id: 'c', text: 'c', at: 2 },
    { id: 'd', text: 'd', at: 0, done: { at: 20 } },
  ];
  it('pendentes primeiro, do mais antigo; depois os feitos, o mais recente primeiro', () => {
    expect(orderNotes(list).map((n) => n.id)).toEqual(['c', 'a', 'd', 'b']);
  });
  it('rótulo diz quantos faltam', () => {
    expect(notesToggleLabel([])).toEqual({ text: 'Recados', pending: 0 });
    expect(notesToggleLabel(list)).toEqual({ text: 'Recados · 2 pendentes', pending: 2 });
    expect(notesToggleLabel([list[0]]).text).toBe('Recados · 1 pendente');
    expect(notesToggleLabel([list[1]]).text).toBe('Recados · tudo feito');
  });
});
