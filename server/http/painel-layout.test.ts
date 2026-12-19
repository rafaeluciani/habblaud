// Ajustes de layout do painel que só existem no CSS (client/src/ui/styles.css). Fica deste lado porque o vitest não
// entrega o texto do CSS aos testes do client; o teste garante que as regras não somem numa limpeza do arquivo.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(import.meta.dirname, '..', '..', 'client', 'src', 'ui', 'styles.css'), 'utf8').replace(/\s+/g, ' ');

describe('layout do painel (styles.css)', () => {
  it('selo do subagente desce de linha em vez de cortar', () => {
    expect(css).toContain('.ui-agent__top:has(> .ui-role:not([hidden])) { flex-wrap: wrap;');
    expect(css).toContain('.ui-agent__top:has(> .ui-role:not([hidden])) > .ui-role { flex: none; max-width: 100%; }');
  });

  it('celular com 4+ contas: cartões compactos, sem a barrinha, e borda esmaecida com 5+', () => {
    expect(css).toContain('.ui-topbar:has(.ui-usage-card:nth-child(4)) .ui-meter__bar { display: none; }');
    expect(css).toMatch(/\.ui-topbar:has\(\.ui-usage-card:nth-child\(5\)\) \.ui-usage \{[^}]*mask-image/);
  });
});
