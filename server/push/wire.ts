// Liga o escritório às notificações push: registra os tipos e escuta o Hub (avisos e snapshots) e o relógio do
// resumo do dia. Separado de server/index.ts para o caminho inteiro (pedido de permissão -> aviso -> push) ser
// testável, inclusive para os agentes das máquinas espelhadas.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Notice, OfficeSnapshot } from '../../shared/types';
import type { RoomDayStats } from '../../shared/daystats';
import { tr } from '../../shared/i18n';
import { errMsg } from '../log';
import { DAILY_SUMMARY, DIGEST_TZ, digestDue, digestNotice, digestRows, LONG_WORK_DONE, LongWorkAlerts, USAGE_LIMIT, UsageAlerts } from './alerts';
import { NEEDS_YOU, noticePush } from './notices';
import type { NotifyInput, PushService } from './service';

/** Arquivo com o último dia em que o resumo saiu (sobrevive a reinício: um resumo por dia, mesmo reiniciando às 19h). */
export const DIGEST_FILE = 'push-digest.json';
/** O relógio do resumo confere a hora uma vez por minuto. */
export const DIGEST_TICK_MS = 60_000;

export interface PushWiring {
  push: Pick<PushService, 'registerType' | 'notify'>;
  onNotice(cb: (notice: Notice) => void): () => void;
  onSnapshot(cb: (snap: OfficeSnapshot) => void): () => void;
  /** Estado atual (para o resumo: quem está esperando agora). */
  snapshot(): Pick<OfficeSnapshot, 'agents' | 'rooms'>;
  agentName(id: string): string | undefined;
  /** Salas do dia `day` no fuso `tz` (history/daystats.ts); undefined = sem dados. */
  roomsOfDay(day: string, tz: string): readonly RoomDayStats[] | undefined;
  /** Pasta de dados (o arquivo do resumo); ausente = só em memória. */
  dataDir?: string;
  now?: () => number;
  log?: (msg: string) => void;
  tickMs?: number;
}

export interface PushWired {
  /** Confere se é hora do resumo do dia e manda (o relógio chama; exposto para teste). */
  tick(): Promise<void>;
  stop(): void;
}

export function registerPushTypes(push: Pick<PushService, 'registerType'>): void {
  push.registerType({ id: NEEDS_YOU, label: tr('Alguém precisa de você'), enabled: true, ttlS: 600, urgency: 'high' });
  push.registerType({ id: LONG_WORK_DONE, label: tr('Terminou um trabalho longo'), enabled: true, ttlS: 3600, urgency: 'normal' });
  push.registerType({ id: USAGE_LIMIT, label: tr('Uso perto do limite'), enabled: true, ttlS: 3600, urgency: 'normal' });
  push.registerType({ id: DAILY_SUMMARY, label: tr('Resumo do dia às 18h'), enabled: true, ttlS: 4 * 3600, urgency: 'normal' });
}

export function wirePush(w: PushWiring): PushWired {
  const now = w.now ?? Date.now;
  const send = (type: string, input: NotifyInput): void => {
    // `.catch()` obrigatório: em Node 22 uma promessa rejeitada sem tratamento mata o processo.
    w.push.notify(type, input).catch((err) => w.log?.(tr('Falha ao enviar notificação: {0}', [(err as Error).message])));
  };
  registerPushTypes(w.push);

  // Alguém precisa de você: os avisos só saem do escritório pelo commit() que o Hub drena (http/sse.ts). O texto do
  // aviso NÃO atravessa: push/notices.ts monta a notificação a partir do nome do agente e de mais nada.
  const offNotice = w.onNotice((n) => {
    const text = noticePush(n, w.agentName);
    if (text) send(NEEDS_YOU, text);
  });

  // Uso e trabalho longo: a cada snapshot transmitido. Os rastreadores andam mesmo sem ninguém inscrito, para quem
  // ligar depois não receber de uma vez o que já tinha passado.
  const usage = new UsageAlerts();
  const work = new LongWorkAlerts();
  const offSnap = w.onSnapshot((snap) => {
    const t = now();
    for (const n of usage.check(snap.accounts, t)) send(USAGE_LIMIT, n);
    for (const n of work.check(snap, t)) send(LONG_WORK_DONE, n);
  });

  const file = w.dataDir ? join(w.dataDir, DIGEST_FILE) : undefined;
  let lastDay = readLastDay(file);
  // Nunca rejeita: uma exceção aqui (snapshot, dados do dia, texto) vira linha de log. Em Node 22 uma promessa
  // rejeitada sem tratamento derrubaria o servidor às 18h.
  const tick = async (): Promise<void> => {
    try {
      const day = digestDue(now(), lastDay);
      if (!day) return;
      lastDay = day;
      writeLastDay(file, day, w.log);
      const notice = digestNotice(digestRows(w.roomsOfDay(day, DIGEST_TZ) ?? [], w.snapshot()));
      if (notice) await w.push.notify(DAILY_SUMMARY, notice);
    } catch (err) {
      w.log?.(tr('Resumo do dia falhou: {0}', [errMsg(err)]));
    }
  };
  const timer = setInterval(() => void tick(), w.tickMs ?? DIGEST_TICK_MS);
  timer.unref?.();

  return {
    tick,
    stop: () => {
      clearInterval(timer);
      offNotice();
      offSnap();
    },
  };
}

function readLastDay(file: string | undefined): string | undefined {
  if (!file) return undefined;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { lastDay?: unknown };
    return typeof raw.lastDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.lastDay) ? raw.lastDay : undefined;
  } catch {
    return undefined;
  }
}

/** Escrita atômica; falha de disco só vira linha de log (o resumo segue valendo na memória). */
function writeLastDay(file: string | undefined, day: string, log?: (msg: string) => void): void {
  if (!file) return;
  try {
    mkdirSync(join(file, '..'), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ lastDay: day })}\n`, 'utf8');
    renameSync(tmp, file);
  } catch (err) {
    log?.(tr('Resumo do dia: não foi possível gravar {0} ({1})', [file, (err as Error).message]));
  }
}
