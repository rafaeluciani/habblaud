// Celular como controle remoto: o que a página mostra primeiro numa tela estreita e o aviso de "adicionar à tela
// inicial". Puro (testado em ui/mobile.test.ts); quem lê matchMedia, navigator e a URL é ui/index.ts e ui/sidebar.ts.
import { tr } from '../../../shared/i18n';

/** Painéis laterais ao abrir a página. */
export interface InitialPanels {
  sidebar: boolean;
  feed: boolean;
}

/**
 * Na tela estreita (celular) a lista de agentes abre direto: é ela que diz quem trabalha e quem precisa de você; o
 * escritório em pixel fica a um toque ("Ver o escritório"). A exceção é o link que já aponta um agente ou uma entrega
 * (toque na notificação): aí a ficha abre sem a lista por cima. O feed nunca abre sozinho no celular. Na tela larga
 * valem as preferências guardadas.
 */
export function initialPanels(o: { narrow: boolean; sidebarPref: boolean; feedPref: boolean; deepLink: boolean }): InitialPanels {
  if (!o.narrow) return { sidebar: o.sidebarPref, feed: o.feedPref };
  return { sidebar: !o.deepLink, feed: false };
}

/** O endereço abre um agente ou uma entrega (`?agent=` / `?delivery=`). */
export function hasDeepLink(search: string): boolean {
  const p = new URLSearchParams(search);
  return !!(p.get('agent') || p.get('delivery'));
}

/** iPhone ou iPad (o iPad novo se diz Mac, mas tem toque). */
export function isIos(userAgent: string, maxTouchPoints = 0): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

/**
 * O aviso "adicione à tela inicial" aparece só no celular, aberto no navegador (não no app já instalado), e até ser
 * fechado: fechado uma vez, não volta (prefs.installHintDismissed).
 */
export function showInstallHint(o: { narrow: boolean; standalone: boolean; dismissed: boolean }): boolean {
  return o.narrow && !o.standalone && !o.dismissed;
}

/** O passo a passo do aviso, no jeito do aparelho. */
export function installHintText(ios: boolean): string {
  return ios
    ? tr('Abra o RAFAGA como app: toque em Compartilhar e depois em “Adicionar à Tela de Início”.')
    : tr('Abra o RAFAGA como app: no menu do navegador, toque em “Instalar app” ou “Adicionar à tela inicial”.');
}

/**
 * O que o cartão "Ativar avisos neste celular" mostra:
 * - `install-first`: iPhone no navegador. O iOS só dá avisos ao app da tela de início, então o cartão explica isso;
 * - `offer`: dá para ligar aqui (botão);
 * - `on`: acabou de ligar nesta visita (confirma e oferece o aviso de teste);
 * - `denied`: o aparelho recusou a permissão (o caminho é nos ajustes do aparelho);
 * - `hidden`: computador, cartão fechado, servidor sem avisos, já ligado antes ou navegador sem como ligar (as
 *   Configurações dizem o motivo).
 */
export type PushCardMode = 'hidden' | 'install-first' | 'offer' | 'on' | 'denied';

export function pushCardMode(o: {
  narrow: boolean;
  dismissed: boolean;
  /** O servidor tem os avisos ligados (chave pública em /api/push/status). */
  available: boolean;
  /** Este navegador tem service worker, PushManager e Notification. */
  supported: boolean;
  standalone: boolean;
  ios: boolean;
  state: 'unsupported' | 'off' | 'denied' | 'on';
  /** Ligou agora, por este cartão. */
  justEnabled: boolean;
}): PushCardMode {
  if (!o.narrow || o.dismissed || !o.available) return 'hidden';
  if (o.state === 'on') return o.justEnabled ? 'on' : 'hidden';
  if (o.ios && !o.standalone) return 'install-first';
  if (o.state === 'denied') return 'denied';
  if (!o.supported || o.state === 'unsupported') return 'hidden';
  return 'offer';
}

export function pushCardText(mode: PushCardMode): string {
  switch (mode) {
    case 'install-first':
      return tr('No iPhone, os avisos só funcionam depois de adicionar o RAFAGA à Tela de Início. Abra pelo ícone e ative aqui.');
    case 'offer':
      return tr('Receba um aviso quando alguém precisar de você, mesmo com o RAFAGA fechado.');
    case 'on':
      return tr('Avisos ligados neste celular.');
    case 'denied':
      return tr('Os avisos estão bloqueados: libere as notificações do RAFAGA nos ajustes do celular.');
    default:
      return '';
  }
}

/**
 * Roda uma ação do cartão de avisos (ligar, testar) sem deixar promessa rejeitada solta: devolve o valor e, quando a
 * ação falhou (lançou erro, ex.: service worker que não registra, ou `ok` disse que não), o erro curto para o cartão.
 */
export async function pushCardAction<T>(action: () => Promise<T>, ok: (v: T) => boolean, error: string): Promise<{ value?: T; error?: string }> {
  try {
    const value = await action();
    return ok(value) ? { value } : { value, error };
  } catch {
    return { error };
  }
}
