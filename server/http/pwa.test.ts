// App na tela inicial (PWA) do painel remoto: o manifesto, os ícones e as metas do iPhone, na página de login e na do
// escritório, e o que a porta remota deixa passar sem login para o celular montar o ícone.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPublicStatic, loginPage } from './remote';

const ROOT = join(import.meta.dirname, '..', '..');
const PUBLIC = join(ROOT, 'client', 'public');

interface Manifest {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  background_color: string;
  theme_color: string;
  icons: Array<{ src: string; sizes: string; type: string }>;
}

const manifest = JSON.parse(readFileSync(join(PUBLIC, 'manifest.webmanifest'), 'utf8')) as Manifest;
const indexHtml = readFileSync(join(ROOT, 'client', 'index.html'), 'utf8');

/** Largura x altura de um PNG (cabeçalho IHDR). */
function pngSize(file: string): string {
  const buf = readFileSync(file);
  expect(buf.subarray(1, 4).toString('latin1'), file).toBe('PNG');
  return `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`;
}

/** As metas que o celular lê para o ícone e o app em tela cheia. */
function expectAppMetas(html: string): void {
  expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest"');
  expect(html).toContain('<link rel="apple-touch-icon" href="/assets/brand/apple-touch-icon.png"');
  expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes"');
  expect(html).toContain('<meta name="mobile-web-app-capable" content="yes"');
  expect(html).toContain('<meta name="apple-mobile-web-app-title" content="RAFAGA"');
  expect(html).toContain(`<meta name="theme-color" content="${manifest.theme_color}"`);
  expect(html).toContain('viewport-fit=cover');
}

describe('PWA do painel remoto', () => {
  it('manifesto: nome RAFAGA, tela cheia, cores do painel e abre na raiz', () => {
    expect(manifest.name).toBe('RAFAGA');
    expect(manifest.short_name).toBe('RAFAGA');
    expect(manifest.display).toBe('standalone');
    expect(manifest.scope).toBe('/');
    expect(manifest.start_url.startsWith('/')).toBe(true);
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toBe(manifest.theme_color);
  });

  it('ícones do manifesto existem, têm o tamanho declarado e passam pela porta remota sem login', () => {
    const sizes = manifest.icons.map((i) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
    for (const icon of manifest.icons) {
      const file = join(PUBLIC, icon.src);
      expect(existsSync(file), icon.src).toBe(true);
      expect(pngSize(file), icon.src).toBe(icon.sizes);
      expect(icon.type).toBe('image/png');
      expect(isPublicStatic(icon.src), icon.src).toBe(true);
    }
    expect(pngSize(join(PUBLIC, 'assets/brand/apple-touch-icon.png'))).toBe('180x180');
    expect(isPublicStatic('/manifest.webmanifest')).toBe(true);
    expect(isPublicStatic('/assets/brand/favicon-32.png')).toBe(true);
    // Nada além disso: nem o service worker nem o código do painel.
    for (const p of ['/sw.js', '/', '/index.html', '/assets/app.js', '/assets/brand/../index.html', '/api/snapshot']) {
      expect(isPublicStatic(p), p).toBe(false);
    }
  });

  it('página de login: linka o manifesto e tem as metas do iPhone (dá para instalar antes de entrar)', () => {
    const html = loginPage({ caDownload: false });
    expectAppMetas(html);
    expect(html).toContain('<link rel="icon" href="/assets/brand/favicon-32.png"');
    expect(html).toContain('<title>RAFAGA');
    // O fundo da página é o mesmo do ícone aberto (sem piscar outra cor ao abrir o app).
    expect(html).toContain(`background: ${manifest.background_color}`);
  });

  it('página do escritório: as mesmas metas, com a cor do manifesto', () => {
    expectAppMetas(indexHtml);
    expect(indexHtml).toContain('<title>RAFAGA</title>');
  });
});
