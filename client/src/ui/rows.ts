// Linha de agente (avatar, nome, conta, papel, status e atividade), usada na barra lateral e na gaveta.
// Com o turno terminado e uma pergunta de fim de turno esperando (AgentInfo.reply), a linha de atividade mostra a
// pergunta: é por ela que se vê, da barra lateral, quem está esperando uma resposta (responder é na gaveta ou no
// terminal, ui/reply.ts).
import type { AccountInfo, AgentInfo } from '../../../shared/types';
import { createAvatar, updateAvatar, type AvatarSize } from './avatar';
import { h, setAttr, setHidden, setStyleVar, setText, setTitle, setVariant } from './dom';
import { formatDuration, relativeTime } from './format';
import { activityFallback, agentNameTip, lastChangeAt, presence, presenceLabel, settledActivity, shellLine, shellWaitIn, statusLabel } from './model';
import { replyActivity } from './reply';
import {
  createAccountChip,
  createActivityLine,
  createRoleBadge,
  updateAccountChip,
  updateActivityLine,
  updateRoleBadge,
  updateShellActivityLine,
} from './widgets';
import { tr } from '../../../shared/i18n';

interface RowRefs {
  avatar: HTMLElement;
  name: HTMLElement;
  chip: HTMLElement;
  role: HTMLElement;
  /** Selo com a situação em palavras (Trabalhando, Precisa de você, Terminou, Offline). */
  pill: HTMLElement;
  activity: HTMLElement;
  /** Título da sessão (do que se trata), como no hover do personagem. */
  task: HTMLElement;
  /** Última novidade do principal ("há 3 min"), no lugar do antigo "Principal". */
  since: HTMLElement;
  size: AvatarSize;
}

const refs = new WeakMap<HTMLElement, RowRefs>();

export function createAgentRow(agent: AgentInfo, onPick: (id: string) => void, size: AvatarSize = 'md'): HTMLButtonElement {
  const avatar = createAvatar(agent, size);
  const name = h('span', { class: 'ui-agent__name' });
  const chip = createAccountChip('sm');
  const role = createRoleBadge();
  const pill = h('span', { class: 'ui-presence' });
  const activity = createActivityLine();
  const task = h('span', { class: 'ui-agent__task', hidden: true });
  const since = h('span', { class: 'ui-agent__since', hidden: true });
  const row = h(
    'button',
    { class: 'ui-agent', type: 'button' },
    avatar,
    h('span', { class: 'ui-agent__main' }, h('span', { class: 'ui-agent__top' }, name, chip, since, role, pill), task, activity),
  );
  row.dataset.id = agent.id;
  row.addEventListener('click', () => onPick(row.dataset.id!));
  refs.set(row, { avatar, name, chip, role, pill, activity, task, since, size });
  return row;
}

/**
 * `now` = relógio do servidor (cronômetro do shell e limiar dos comandos longos em primeiro plano);
 * `agents` = agentes do escritório (shells que um subagente deixou rodando contam para o principal).
 */
export function updateAgentRow(
  row: HTMLElement,
  agent: AgentInfo,
  account: AccountInfo | undefined,
  selected: boolean,
  now: number,
  agents: readonly AgentInfo[] = [],
): void {
  const r = refs.get(row);
  if (!r) return;
  row.dataset.id = agent.id;
  updateAvatar(r.avatar, agent, r.size);
  setStyleVar(row, '--acc', account?.color ?? '#8b98b3');
  const name = agent.codexProfileName ?? agent.name;
  setText(r.name, name);
  setTitle(r.name, agentNameTip(agent));
  r.name.classList.toggle('ui-agent__name--profile', !!agent.codexProfileName);
  updateAccountChip(r.chip, account, agent.account, agent.provider);
  updateRoleBadge(r.role, agent);
  const title = agent.title?.trim() ?? '';
  setText(r.task, title);
  setTitle(r.task, title);
  setHidden(r.task, !title);
  // Principal: quando foi a última novidade ("há 3 min") no lugar do "Principal"; subagente mantém o papel (ajudante).
  const main = agent.kind === 'main';
  const changed = main ? lastChangeAt(agent) : 0;
  const ago = changed > 0 ? (now - changed < 60_000 ? tr('agora') : relativeTime(changed, now)) : '';
  setText(r.since, ago);
  setTitle(r.since, ago ? tr('Última novidade: {0}', [ago]) : '');
  setHidden(r.since, !ago);
  setHidden(r.role, main || (!!agent.codexProfileName && !agent.background));
  // Esperando um shell (ou parado num comando longo): o cronômetro na linha de atividade.
  const wait = shellWaitIn(agent, agents, now);
  const status = wait ? 'shell' : agent.status;
  const p = presence(agent);
  setText(r.pill, presenceLabel(p));
  setVariant(r.pill, 'ui-presence--', p);
  setVariant(row, 'is-p-', p);
  // Turno terminado com uma pergunta esperando resposta: a linha mostra a pergunta, não o último passo dele.
  const asking = wait ? undefined : replyActivity(agent);
  if (wait) updateShellActivityLine(r.activity, wait, now);
  else updateActivityLine(r.activity, asking ?? settledActivity(agent), activityFallback(agent));
  setVariant(row, 'is-', status);
  row.classList.toggle('is-selected', selected);
  setAttr(row, 'aria-current', selected ? 'true' : null);
  // Para leitores de tela, o tempo em minutos (o cronômetro mudaria o rótulo a cada segundo).
  const doing = wait ? tr('{0}, há {1}', [shellLine(wait, now).label, formatDuration(now - wait.since)]) : (asking ?? settledActivity(agent))?.text;
  setAttr(
    row,
    'aria-label',
    `${agentNameTip(agent)}, ${agent.kind === 'main' ? tr('agente principal') : agent.codexProfileName ? tr('Subagente') : tr('subagente {0}', [agent.role])}, ${account?.name ?? agent.account}${agent.provider === 'codex' ? ' (Codex)' : ''}${agent.provider === 'grok' ? ' (Grok Build)' : ''}, ${statusLabel(status)}${doing ? `: ${doing}` : ''}`,
  );
}
