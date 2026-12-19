// Cartão "Ativar avisos neste celular", no topo da lista de agentes (só no celular). Atalho visível para o mesmo
// botão das Configurações › Notificações no aparelho: liga os avisos com um toque, explica a regra do iPhone (só o app
// da tela de início recebe avisos) e, depois de ligar, oferece "Mandar um aviso de teste". Fechado, não volta
// (prefs.pushHintDismissed); as Configurações continuam com tudo.
import { announcePushChanged, PUSH_CHANGED, PushClient, pushSupported, type PushState } from '../push';
import type { UiContext } from './context';
import { h, iconButton, setHidden, setText } from './dom';
import { ICONS } from './icons';
import { pushCardAction, pushCardMode, pushCardText } from './mobile';
import { tr } from '../../../shared/i18n';

export class PushCard {
  readonly el: HTMLElement;
  private readonly push = new PushClient();
  private readonly text: HTMLElement;
  private readonly enableBtn: HTMLButtonElement;
  private readonly testBtn: HTMLButtonElement;
  private readonly errorEl: HTMLElement;
  /** Erro curto da última tentativa de ligar ou testar (some na próxima tentativa). */
  private error: string | undefined;
  private available = false;
  private state: PushState = 'unsupported';
  private justEnabled = false;
  private busy = false;

  constructor(
    private ctx: UiContext,
    private device: { ios: boolean; standalone: boolean },
  ) {
    this.text = h('span', { class: 'ui-pushcard__text' });
    this.errorEl = h('span', { class: 'ui-pushcard__error', role: 'alert', hidden: true });
    this.enableBtn = h('button', { class: 'ui-btn ui-btn--primary ui-btn--sm', type: 'button', text: tr('Ativar avisos neste celular'), hidden: true, on: { click: () => void this.enable() } }) as HTMLButtonElement;
    this.testBtn = h('button', { class: 'ui-btn ui-btn--sm', type: 'button', text: tr('Mandar um aviso de teste'), hidden: true, on: { click: () => void this.test() } }) as HTMLButtonElement;
    this.el = h(
      'div',
      { class: 'ui-install ui-pushcard', hidden: true, role: 'note', attrs: { 'aria-label': tr('Avisos neste celular') } },
      h('div', { class: 'ui-install__text' }, h('strong', { class: 'ui-pushcard__title', text: tr('Avisos neste celular') }), this.text, this.errorEl, h('div', { class: 'ui-pushcard__actions' }, this.enableBtn, this.testBtn)),
      iconButton(ICONS.close, tr('Fechar este aviso (os avisos continuam em Configurações)'), () => this.ctx.updatePrefs({ pushHintDismissed: true }), 'ui-icon-btn--sm ui-install__x'),
    );
    if (typeof window !== 'undefined') window.addEventListener(PUSH_CHANGED, () => void this.load());
    void this.load();
  }

  /** Pergunta ao servidor (há avisos?) e ao navegador (já ligado neste aparelho?). */
  async load(): Promise<void> {
    try {
      const status = await this.push.load();
      this.available = !!status?.publicKey;
      this.state = await this.push.state();
    } catch {
      // Sem como perguntar (rede, navegador): o cartão some; as Configurações dizem o motivo.
      this.available = false;
    }
    this.render();
  }

  render(): void {
    const mode = pushCardMode({
      narrow: this.ctx.isNarrow(),
      dismissed: this.ctx.prefs.pushHintDismissed,
      available: this.available,
      supported: pushSupported(),
      standalone: this.device.standalone,
      ios: this.device.ios,
      state: this.state,
      justEnabled: this.justEnabled,
    });
    setHidden(this.el, mode === 'hidden');
    if (mode === 'hidden') return;
    setText(this.text, pushCardText(mode));
    // Bloqueado já tem o próprio texto; nos outros casos o erro curto aparece embaixo.
    const error = mode === 'denied' ? undefined : this.error;
    setText(this.errorEl, error ?? '');
    setHidden(this.errorEl, !error);
    setHidden(this.enableBtn, mode !== 'offer');
    setHidden(this.testBtn, mode !== 'on');
    this.enableBtn.disabled = this.busy;
    this.testBtn.disabled = this.busy;
  }

  /** Pede a permissão (tem de sair do toque) e inscreve este aparelho. */
  private async enable(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.error = undefined;
    this.render();
    try {
      const r = await pushCardAction(() => this.push.enable(), (s) => s === 'on', tr('Não foi possível ligar as notificações neste aparelho.'));
      this.state = r.value ?? 'off';
      this.error = r.error;
      if (this.state === 'on') {
        this.justEnabled = true;
        await this.push.refreshState().catch(() => undefined);
      }
      this.ctx.announce(r.error ?? tr('Notificações ligadas neste aparelho.'));
    } finally {
      this.busy = false;
      this.render();
      announcePushChanged();
    }
  }

  private async test(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.error = undefined;
    this.render();
    try {
      const r = await pushCardAction(() => this.push.test(), (ok) => ok, tr('Não foi possível enviar o teste.'));
      this.error = r.error;
      this.ctx.announce(r.error ?? tr('Teste enviado.'));
    } finally {
      this.busy = false;
      this.render();
    }
  }
}
