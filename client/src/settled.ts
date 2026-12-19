// Atividade "assentada" de um agente: o que mostrar quando ele já não está trabalhando. Fica fora de ui/ porque o mapa
// (world/render/overlay.ts) também usa, e a cena Visita não pode importar a interface do escritório (visit.test.ts).
// Funções puras, testadas em ui/model.test.ts e ui/format.test.ts.
import type { Activity, AgentInfo } from '../../shared/types';
import { tr } from '../../shared/i18n';

/**
 * Primeira linha útil de um texto em markdown, sem a marcação: pula linhas vazias, blocos de código, réguas e
 * divisórias de tabela; tira títulos (#), citações (>), marcadores de lista, negrito/itálico, código e links
 * ("[texto](url)" vira "texto"). '' quando não sobra nada.
 */
export function plainFirstLine(md: string | undefined, max = 160): string {
  if (!md) return '';
  let fenced = false;
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced || !line) continue;
    // Réguas (---, ***, ___) e divisórias de tabela (|---|:--:|).
    if (/^([-*_]\s*){3,}$/.test(line) || /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(line)) continue;
    const text = line
      .replace(/^(>\s*)+/, '')
      .replace(/^#{1,6}\s+/, '')
      .replace(/^([-*+]|\d{1,3}[.)])\s+/, '')
      .replace(/^\[[ xX]\]\s+/, '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`+([^`]*)`+/g, '$1')
      .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
      .replace(/(^|[^\w*])\*(?=\S)([^*]+?)(?<=\S)\*(?!\w)/g, '$1$2')
      .replace(/(^|[^\w])_(?=\S)([^_]+?)(?<=\S)_(?!\w)/g, '$1$2')
      .replace(/~~(.+?)~~/g, '$1')
      .replace(/^\|\s*|\s*\|$/g, '')
      .replace(/\s*\|\s*/g, ' · ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
  }
  return '';
}

/**
 * Atividade para mostrar de um agente. Quem já terminou o turno guarda como última atividade o "Escrevendo a resposta"
 * (kind 'respond'), que no presente mente: sem estar trabalhando, vira "✓ <primeira linha da resposta>" (sem
 * markdown), ou "✓ Respondeu" sem o texto. As outras atividades passam como vieram.
 */
export function settledActivity(agent: Pick<AgentInfo, 'status' | 'activity'>): Activity | undefined {
  const act = agent.activity;
  if (!act || act.kind !== 'respond' || agent.status === 'working') return act;
  const first = plainFirstLine(act.detail);
  return { ...act, icon: '✓', text: first || tr('Respondeu') };
}
