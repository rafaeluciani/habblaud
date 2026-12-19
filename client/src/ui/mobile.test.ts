import { describe, expect, it } from 'vitest';
import { hasDeepLink, initialPanels, installHintText, isIos, showInstallHint } from './mobile';

describe('initialPanels', () => {
  it('celular: a lista de agentes abre direto e o feed fica fechado, mesmo com a preferência fechada', () => {
    expect(initialPanels({ narrow: true, sidebarPref: false, feedPref: true, deepLink: false })).toEqual({ sidebar: true, feed: false });
    expect(initialPanels({ narrow: true, sidebarPref: true, feedPref: false, deepLink: false })).toEqual({ sidebar: true, feed: false });
  });

  it('celular com link para um agente (toque na notificação): a ficha abre sem a lista por cima', () => {
    expect(initialPanels({ narrow: true, sidebarPref: true, feedPref: true, deepLink: true })).toEqual({ sidebar: false, feed: false });
  });

  it('tela larga: valem as preferências guardadas', () => {
    expect(initialPanels({ narrow: false, sidebarPref: false, feedPref: true, deepLink: false })).toEqual({ sidebar: false, feed: true });
    expect(initialPanels({ narrow: false, sidebarPref: true, feedPref: false, deepLink: true })).toEqual({ sidebar: true, feed: false });
  });
});

describe('hasDeepLink', () => {
  it('reconhece ?agent= e ?delivery=, e ignora o resto', () => {
    expect(hasDeepLink('?agent=abc')).toBe(true);
    expect(hasDeepLink('?app=1&delivery=d1')).toBe(true);
    expect(hasDeepLink('?app=1')).toBe(false);
    expect(hasDeepLink('?agent=')).toBe(false);
    expect(hasDeepLink('')).toBe(false);
  });
});

describe('aviso de adicionar à tela inicial', () => {
  it('só no celular, fora do app instalado e até ser fechado', () => {
    expect(showInstallHint({ narrow: true, standalone: false, dismissed: false })).toBe(true);
    expect(showInstallHint({ narrow: true, standalone: true, dismissed: false })).toBe(false);
    expect(showInstallHint({ narrow: true, standalone: false, dismissed: true })).toBe(false);
    expect(showInstallHint({ narrow: false, standalone: false, dismissed: false })).toBe(false);
  });

  it('reconhece iPhone e iPad (inclusive o iPad que se diz Mac)', () => {
    expect(isIos('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe(true);
    expect(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe(true);
    expect(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe(false);
    expect(isIos('Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe(false);
  });

  it('texto do iPhone fala do botão Compartilhar; o dos outros, do menu do navegador', () => {
    expect(installHintText(true)).toMatch(/Compartilhar/);
    expect(installHintText(false)).toMatch(/menu do navegador/);
  });
});
