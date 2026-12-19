// Avisos novos do celular, calculados a partir do estado do escritório (snapshot) e não do texto de nada:
//
// - "Uso perto do limite": a conta passou de 80% ou de 95% numa janela (5 horas ou semana);
// - "Terminou um trabalho longo": agente principal que trabalhou 5 min ou mais e ficou ocioso;
// - "Resumo do dia": às 18h (America/Sao_Paulo), por projeto, quantas conversas trabalharam hoje e quantas esperam.
//
// Puro: cada rastreador recebe o snapshot e o relógio e devolve os avisos a mandar (quem manda é push/wire.ts). Nada
// de conteúdo de conversa entra aqui: só nomes de agente, de projeto (sala) e de conta, e números.
import type { AccountInfo, AgentInfo, OfficeSnapshot } from '../../shared/types';
import { dayKeyOf, localHourOf, type RoomDayStats } from '../../shared/daystats';
import { tr } from '../../shared/i18n';
import type { NotifyInput } from './service';

/** Tipos novos (ids estáveis: ficam gravados nas preferências de cada aparelho). */
export const USAGE_LIMIT = 'usage-limit';
export const LONG_WORK_DONE = 'long-work-done';
export const DAILY_SUMMARY = 'daily-summary';

const isDemo = (id: string): boolean => id.startsWith('demo:');

// ---------------------------------------------------------------- uso perto do limite

/** Degraus que avisam, do menor para o maior. */
export const USAGE_LEVELS = [80, 95] as const;
/**
 * Queda que rearma o aviso numa janela sem data de reinício conhecida: o uso tem de cair este tanto abaixo do degrau
 * já avisado. Folga larga de propósito, para uma leitura que oscila 79/81 não virar aviso a cada volta.
 */
export const USAGE_REARM_DROP = 20;
/** Diferença de `resetsAt` que conta como janela nova (o mesmo reinício pode vir com segundos de diferença). */
export const USAGE_NEW_WINDOW_MS = 10 * 60_000;

type UsageWindowId = 'fiveHour' | 'sevenDay';

interface UsageMark {
  level: number;
  resetsAt?: number;
}

/**
 * Um aviso por degrau por janela. A janela é identificada pela data de reinício: quando ela anda (janela nova), o
 * degrau zera. Sem data, só uma queda grande rearma. Saltar de 70% para 96% manda um aviso só (o do 95).
 */
export class UsageAlerts {
  private marks = new Map<string, UsageMark>();

  check(accounts: readonly AccountInfo[], now: number): NotifyInput[] {
    const out: NotifyInput[] = [];
    const seen = new Set<string>();
    for (const acc of accounts) {
      if (isDemo(acc.id) || acc.usageStatus !== 'ok' || !acc.usage) continue;
      for (const win of ['fiveHour', 'sevenDay'] as const) {
        const w = acc.usage[win];
        if (!w || !Number.isFinite(w.utilization)) continue;
        // Janela que já reiniciou: o número é de antes do reinício, não serve para avisar.
        if (w.resetsAt !== undefined && w.resetsAt <= now) continue;
        const key = `${acc.id}|${win}`;
        seen.add(key);
        const n = this.step(key, w.utilization, w.resetsAt);
        if (n) out.push(usageNotice(acc, win, w.utilization, key));
      }
    }
    // A marca só vai embora quando a conta sumiu da lista ou a janela dela já virou (nada cresce sem fim num processo
    // que roda meses). Leitura velha ou fonte desligada por um momento NÃO apaga: senão, ao voltar a ler a mesma janela
    // acima do degrau, o aviso sairia de novo a cada pausa.
    const present = new Set(accounts.map((a) => a.id));
    for (const [k, mark] of [...this.marks]) {
      if (seen.has(k)) continue;
      const id = k.slice(0, k.lastIndexOf('|'));
      if (!present.has(id) || (mark.resetsAt !== undefined && mark.resetsAt <= now)) this.marks.delete(k);
    }
    return out;
  }

  /** Devolve o degrau novo cruzado agora, ou 0. */
  private step(key: string, util: number, resetsAt: number | undefined): number {
    const level = levelOf(util);
    let mark = this.marks.get(key);
    if (mark && resetsAt !== undefined && mark.resetsAt !== undefined && resetsAt - mark.resetsAt > USAGE_NEW_WINDOW_MS) mark = undefined;
    if (mark && mark.level > 0 && util < mark.level - USAGE_REARM_DROP) mark = { ...mark, level: 0 };
    const prev = mark?.level ?? 0;
    this.marks.set(key, { level: Math.max(prev, level), resetsAt: resetsAt ?? mark?.resetsAt });
    return level > prev ? level : 0;
  }
}

function levelOf(util: number): number {
  let level = 0;
  for (const l of USAGE_LEVELS) if (util >= l) level = l;
  return level;
}

function usageNotice(acc: AccountInfo, win: UsageWindowId, util: number, key: string): NotifyInput {
  const pct = Math.min(100, Math.floor(util));
  const name = acc.name.trim() || acc.short;
  return {
    title: win === 'sevenDay' ? tr('{0}: {1}% do limite da semana', [name, pct]) : tr('{0}: {1}% do limite das 5 horas', [name, pct]),
    url: '/?app=1',
    key,
  };
}

// ---------------------------------------------------------------- trabalho longo

/** Trabalho seguido que merece aviso quando termina. */
export const LONG_WORK_MS = 5 * 60_000;
/**
 * "Terminou" atrasado não sai: se o trabalho parou há mais que isto (ex.: o Mac saiu do ar no meio, o agente ficou
 * `offline` e só horas depois voltou como ocioso), o aviso já não diz nada de útil.
 */
export const LONG_WORK_LATE_MS = 10 * 60_000;

interface WorkMark {
  status: AgentInfo['status'];
  since: number;
  /** Tempo trabalhando (working + shell) desde a última vez que ficou ocioso. */
  activeMs: number;
  /** Quando o agente saiu de working/shell pela última vez (o fim de fato do trabalho). */
  activeEnd?: number;
}

const ACTIVE = new Set<AgentInfo['status']>(['working', 'shell']);
/** Status que encerram o trabalho ("ficou ocioso"). `waiting` não encerra nem soma: é pausa esperando você. */
const ENDS = new Set<AgentInfo['status']>(['idle', 'done']);

/**
 * Agente principal que trabalhou LONG_WORK_MS ou mais e parou: "Fulano (Projeto) terminou". O tempo vem de
 * `statusSince` (quando o servidor viu a mudança), não do ritmo dos snapshots. Um agente visto pela primeira vez já
 * ocioso não avisa (reinício do servidor não vira enxurrada de "terminou").
 */
export class LongWorkAlerts {
  private marks = new Map<string, WorkMark>();

  check(snap: Pick<OfficeSnapshot, 'agents' | 'rooms'>, now: number): NotifyInput[] {
    const out: NotifyInput[] = [];
    const seen = new Set<string>();
    for (const a of snap.agents) {
      if (a.kind !== 'main' || isDemo(a.id)) continue;
      seen.add(a.id);
      const mark = this.marks.get(a.id);
      if (!mark) {
        this.marks.set(a.id, { status: a.status, since: a.statusSince || now, activeMs: 0 });
        continue;
      }
      if (mark.status === a.status) continue;
      const at = Math.min(now, Math.max(mark.since, a.statusSince || now));
      if (ACTIVE.has(mark.status)) {
        mark.activeMs += at - mark.since;
        if (!ACTIVE.has(a.status)) mark.activeEnd = at;
      }
      if (ENDS.has(a.status)) {
        if (mark.activeMs >= LONG_WORK_MS && now - (mark.activeEnd ?? at) <= LONG_WORK_LATE_MS) {
          const room = snap.rooms.find((r) => r.id === a.roomId)?.name;
          out.push({
            title: room ? tr('{0} ({1}) terminou', [a.name, room]) : tr('{0} terminou', [a.name]),
            url: `/?app=1&agent=${encodeURIComponent(a.id)}`,
            key: a.id,
          });
        }
        mark.activeMs = 0;
        mark.activeEnd = undefined;
      }
      mark.status = a.status;
      mark.since = at;
    }
    for (const id of [...this.marks.keys()]) if (!seen.has(id)) this.marks.delete(id);
    return out;
  }
}

// ---------------------------------------------------------------- resumo do dia

export const DIGEST_TZ = 'America/Sao_Paulo';
export const DIGEST_HOUR = 18;
/** Depois disto o resumo do dia não sai mais (servidor que voltou de madrugada não acorda ninguém). */
export const DIGEST_LAST_HOUR = 22;

export interface DigestRow {
  name: string;
  worked: number;
  waiting: number;
}

/**
 * Linhas do resumo: por projeto (nome da sala), conversas principais que trabalharam de fato hoje (`workedSessions`:
 * só aberta não conta) e as que estão esperando você agora. Salas com o mesmo nome somam. Ordem: mais esperando, depois mais
 * trabalho.
 */
export function digestRows(rooms: readonly Pick<RoomDayStats, 'name' | 'workedSessions'>[], snap: Pick<OfficeSnapshot, 'agents' | 'rooms'>): DigestRow[] {
  const rows = new Map<string, DigestRow>();
  const row = (name: string): DigestRow => {
    let r = rows.get(name);
    if (!r) rows.set(name, (r = { name, worked: 0, waiting: 0 }));
    return r;
  };
  for (const r of rooms) if (r.workedSessions) row(r.name).worked += r.workedSessions;
  for (const a of snap.agents) {
    if (a.kind !== 'main' || isDemo(a.id) || a.status !== 'waiting') continue;
    const name = snap.rooms.find((r) => r.id === a.roomId)?.name;
    if (name) row(name).waiting++;
  }
  return [...rows.values()].filter((r) => r.worked || r.waiting).sort((a, b) => b.waiting - a.waiting || b.worked - a.worked || a.name.localeCompare(b.name));
}

/** O texto do resumo (título com os totais, corpo com os projetos), ou undefined quando o dia não teve nada. */
export function digestNotice(rows: readonly DigestRow[]): NotifyInput | undefined {
  if (!rows.length) return undefined;
  const worked = rows.reduce((s, r) => s + r.worked, 0);
  const waiting = rows.reduce((s, r) => s + r.waiting, 0);
  const title = waiting ? tr('Resumo do dia: {0} conversas, {1} esperando você', [worked, waiting]) : tr('Resumo do dia: {0} conversas trabalharam', [worked]);
  const body = rows.map((r) => (r.waiting ? tr('{0} {1} ({2} esperando)', [r.name, r.worked, r.waiting]) : `${r.name} ${r.worked}`)).join(' · ');
  return { title, body, url: '/?app=1', key: 'dia' };
}

/** Já é hora do resumo de hoje? Devolve o dia (AAAA-MM-DD no fuso do resumo) quando sim. */
export function digestDue(now: number, lastDay: string | undefined, tz = DIGEST_TZ): string | undefined {
  const day = dayKeyOf(now, tz);
  if (day === lastDay) return undefined;
  const hour = localHourOf(now, tz);
  return hour >= DIGEST_HOUR && hour < DIGEST_LAST_HOUR ? day : undefined;
}
