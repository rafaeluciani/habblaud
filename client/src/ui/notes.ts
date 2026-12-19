// Recados da sala: a listinha de pendências compartilhada (quadro no servidor, shared/notes.ts) que fica dentro de cada
// sala da barra lateral, entre o cabeçalho e os agentes. Fechada, é uma linha "Recados · 2 pendentes"; tocada, abre a
// lista (marcar feito, apagar) e a caixa de adicionar. Pensada para o dedo: alvos grandes, Enter adiciona.
// O texto vai sempre por textContent (nunca HTML). Quem não pode escrever (acesso sem `notes`) só lê.
import type { Note } from '../../../shared/notes';
import { NOTE_TEXT_MAX } from '../../../shared/notes';
import { tr } from '../../../shared/i18n';
import type { UiContext } from './context';
import { h, iconButton, KeyedList, setAttr, setHidden, setStyleVar, setText, setTitle } from './dom';
import { relativeTime } from './format';
import { ICONS } from './icons';
import { noteAuthor, notesToggleLabel, orderNotes } from './notes-model';

interface ItemRefs {
  check: HTMLButtonElement;
  text: HTMLElement;
  chip: HTMLElement;
  meta: HTMLElement;
  del: HTMLButtonElement;
}

export class RoomNotes {
  readonly el: HTMLElement;
  private toggle: HTMLButtonElement;
  private toggleText: HTMLElement;
  private panel: HTMLElement;
  private items: KeyedList<Note, HTMLLIElement>;
  private refs = new WeakMap<HTMLElement, ItemRefs>();
  private form: HTMLFormElement;
  private input: HTMLInputElement;
  private error: HTMLElement;
  private readonlyHint: HTMLElement;
  private room = '';
  private notes: Note[] = [];
  private canWrite = false;
  private busy = false;

  constructor(
    private ctx: UiContext,
    /** Salas com a lista aberta (guardado na barra lateral: a sala recriada continua aberta). */
    private openRooms: Set<string>,
  ) {
    this.toggleText = h('span', { class: 'ui-notes__label' });
    const chevron = h('span', { class: 'ui-notes__chev', attrs: { 'aria-hidden': 'true' } });
    chevron.innerHTML = ICONS.chevronDown;
    this.toggle = h('button', { class: 'ui-notes__toggle', type: 'button', attrs: { 'aria-expanded': 'false' } }, this.toggleText, chevron);
    this.toggle.addEventListener('click', () => {
      if (this.openRooms.has(this.room)) this.openRooms.delete(this.room);
      else this.openRooms.add(this.room);
      this.ctx.invalidate();
    });

    const list = h('ul', { class: 'ui-notes__list' });
    this.items = new KeyedList<Note, HTMLLIElement>(list, {
      key: (n) => n.id,
      create: (n) => this.createItem(n),
      update: (li, n) => this.updateItem(li, n),
    });

    this.input = h('input', {
      class: 'ui-notes__input',
      type: 'text',
      attrs: { maxlength: String(NOTE_TEXT_MAX), placeholder: tr('Novo recado para a sala'), 'aria-label': tr('Novo recado para a sala'), autocomplete: 'off', enterkeyhint: 'done' },
    });
    const add = h('button', { class: 'ui-btn ui-notes__add', type: 'submit', text: tr('Adicionar') });
    this.form = h('form', { class: 'ui-notes__form' }, this.input, add);
    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.submit();
    });
    this.input.addEventListener('keydown', (e) => e.stopPropagation());
    this.error = h('p', { class: 'ui-notes__error', role: 'alert', hidden: true });
    this.readonlyHint = h('p', { class: 'ui-notes__hint', hidden: true, text: tr('Só leitura neste acesso.') });
    this.panel = h('div', { class: 'ui-notes__panel', hidden: true }, list, this.form, this.error, this.readonlyHint);
    this.el = h('div', { class: 'ui-notes' }, this.toggle, this.panel);
  }

  /** `canWrite` = este acesso pode escrever (AccessInfo.notes). */
  update(room: string, notes: readonly Note[], canWrite: boolean): void {
    if (room !== this.room) this.error.hidden = true;
    this.room = room;
    this.notes = orderNotes(notes);
    this.canWrite = canWrite;
    const open = this.openRooms.has(room);
    const label = notesToggleLabel(notes);
    setText(this.toggleText, label.text);
    this.el.classList.toggle('has-pending', label.pending > 0);
    this.el.classList.toggle('is-open', open);
    setAttr(this.toggle, 'aria-expanded', String(open));
    setTitle(this.toggle, open ? tr('Fechar os recados da sala') : tr('Abrir os recados da sala'));
    // Sem recados e sem poder escrever: nada a mostrar.
    setHidden(this.el, notes.length === 0 && !canWrite);
    setHidden(this.panel, !open);
    setHidden(this.form, !canWrite);
    setHidden(this.readonlyHint, canWrite);
    this.items.sync(open ? this.notes : []);
  }

  private createItem(n: Note): HTMLLIElement {
    const check = h('button', { class: 'ui-notes__check', type: 'button', role: 'checkbox' });
    check.innerHTML = ICONS.check;
    check.addEventListener('click', () => {
      const note = this.notes.find((x) => x.id === n.id);
      if (note) void this.run(() => this.ctx.store.setNoteDone(this.room, n.id, !note.done));
    });
    const text = h('p', { class: 'ui-notes__text' });
    const chip = h('span', { class: 'ui-acc-chip ui-acc-chip--sm' });
    const meta = h('span', { class: 'ui-notes__meta-text' });
    const del = iconButton(ICONS.close, tr('Apagar recado'), () => {
      const note = this.notes.find((x) => x.id === n.id);
      if (!note) return;
      // Pendente some de vez para os dois: confirma. Feito já cumpriu o papel: apaga direto.
      if (!note.done && typeof confirm === 'function' && !confirm(tr('Apagar o recado "{0}"?', [note.text]))) return;
      void this.run(() => this.ctx.store.removeNote(this.room, n.id));
    }, 'ui-icon-btn--sm ui-notes__del');
    const li = h('li', { class: 'ui-notes__item' }, check, h('div', { class: 'ui-notes__body' }, text, h('span', { class: 'ui-notes__meta' }, chip, meta)), del);
    this.refs.set(li, { check, text, chip, meta, del });
    return li;
  }

  private updateItem(li: HTMLLIElement, n: Note): void {
    const r = this.refs.get(li)!;
    const accounts = this.ctx.store.snapshot?.accounts ?? [];
    const now = this.ctx.now();
    const done = !!n.done;
    li.classList.toggle('is-done', done);
    setText(r.text, n.text);
    const who = noteAuthor(done ? n.done!.by : n.by, accounts);
    setText(r.chip, who.short);
    setStyleVar(r.chip, '--acc', who.color ?? '#8b98b3');
    setAttr(r.chip, 'aria-hidden', 'true');
    setText(r.meta, done ? tr('feito por {0} · {1}', [who.name, relativeTime(n.done!.at, now)]) : tr('{0} · {1}', [who.name, relativeTime(n.at, now)]));
    setAttr(r.check, 'aria-checked', String(done));
    setAttr(r.check, 'aria-label', done ? tr('Desmarcar: "{0}" ainda não foi feito', [n.text]) : tr('Marcar como feito: "{0}"', [n.text]));
    r.check.disabled = !this.canWrite;
    setHidden(r.del, !this.canWrite);
  }

  private async submit(): Promise<void> {
    const text = this.input.value;
    if (!text.trim()) {
      this.input.focus();
      return;
    }
    const ok = await this.run(() => this.ctx.store.addNote(this.room, text));
    if (ok) {
      this.input.value = '';
      this.input.focus();
    }
  }

  /** Faz o pedido; mostra o motivo da recusa embaixo da lista. Devolve se deu certo. */
  private async run(action: () => Promise<string | undefined>): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    this.el.classList.add('is-busy');
    try {
      const err = await action();
      setText(this.error, err ?? '');
      setHidden(this.error, !err);
      return !err;
    } finally {
      this.busy = false;
      this.el.classList.remove('is-busy');
    }
  }
}
