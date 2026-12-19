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
