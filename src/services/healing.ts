import { prisma } from '../db/client';

/**
 * Mailbox healing pipeline (the Protect engine). Two halves:
 *   - DIAGNOSIS: after each send/bounce, degrade a mailbox HEALTHY -> WARNING -> PAUSED
 *     when bounce thresholds are breached (computed over a rolling EmailMessage window).
 *   - GRADUATED RECOVERY: healingTick() walks paused mailboxes back up through
 *     PAUSED -> QUARANTINE -> RESTRICTED_SEND -> WARM_RECOVERY -> HEALTHY against
 *     escalating cooldowns + clean-send + bounce-rate floors, adjusting resilience_score.
 * Sending volume is gated per phase (effectiveDailyLimit). No external deps.
 */

export type Phase = 'healthy' | 'warning' | 'paused' | 'quarantine' | 'restricted_send' | 'warm_recovery';
const SENDABLE: Phase[] = ['healthy', 'warning', 'restricted_send', 'warm_recovery'];

const E = (k: string, d: number) => Number(process.env[k] ?? d);
const HOUR = 3600 * 1000, DAY = 24 * HOUR;
const T = {
  window: E('HEALING_WINDOW', 100),
  warnBounces: E('HEALING_WARN_BOUNCES', 3), warnWindow: E('HEALING_WARN_WINDOW', 60),
  pauseBounces: E('HEALING_PAUSE_BOUNCES', 5), pauseRate: E('HEALING_PAUSE_RATE', 0.03), pauseMinSent: E('HEALING_PAUSE_MIN_SENT', 60),
  qFirstMs: E('HEALING_Q_FIRST_MS', 24 * HOUR), qRepeatMs: E('HEALING_Q_REPEAT_MS', 72 * HOUR), qThirdMs: E('HEALING_Q_THIRD_MS', 7 * DAY),
  qHoldMs: E('HEALING_Q_HOLD_MS', 1 * HOUR),
  rsCleanSends: E('HEALING_RS_CLEAN', 15), rsMinMs: E('HEALING_RS_MIN_MS', 3 * DAY),
  warmSends: E('HEALING_WARM_SENDS', 50), warmMinMs: E('HEALING_WARM_MIN_MS', 7 * DAY), warmMaxBounce: E('HEALING_WARM_MAX_BOUNCE', 0.02),
};

type Box = { id: string; orgId: string; fromEmail: string; dailyLimit: number; recovery_phase: string; resilience_score: number; consecutive_pauses: number; phase_entered_at: Date | null; clean_sends_since_phase: number };

export function phaseDailyLimit(phase: Phase, dailyLimit: number): number {
  switch (phase) {
    case 'healthy': case 'warning': return dailyLimit;
    case 'warm_recovery': return Math.max(1, Math.floor(dailyLimit * 0.5));
    case 'restricted_send': return Math.max(1, Math.min(10, Math.floor(dailyLimit * 0.1) || 10));
    default: return 0; // paused, quarantine
  }
}
export const canSend = (mb: { recovery_phase: string }) => SENDABLE.includes(mb.recovery_phase as Phase);
export const effectiveDailyLimit = (mb: { recovery_phase: string; dailyLimit: number }) => phaseDailyLimit(mb.recovery_phase as Phase, mb.dailyLimit);

async function recentStats(orgId: string, mailboxId: string, window: number) {
  const msgs = await prisma.emailMessage.findMany({
    where: { orgId, mailboxId, status: { in: ['SENT', 'BOUNCED'] } },
    orderBy: { createdAt: 'desc' }, take: window, select: { status: true },
  });
  const sent = msgs.length;
  const bounced = msgs.filter((m) => m.status === 'BOUNCED').length;
  return { sent, bounced, rate: sent ? bounced / sent : 0 };
}

async function transition(mb: Box, to: Phase, reason: string) {
  const data: any = { recovery_phase: to, phase_entered_at: new Date(), clean_sends_since_phase: 0 };
  if (to === 'paused') {
    data.paused_at = new Date();
    data.paused_reason = reason;
    data.consecutive_pauses = (mb.consecutive_pauses || 0) + 1;
    data.resilience_score = Math.max(0, (mb.resilience_score ?? 50) - 15);
  } else if (to === 'healthy') {
    data.resilience_score = Math.min(100, (mb.resilience_score ?? 50) + 20);
    data.paused_reason = null;
  } else if (to === 'restricted_send' || to === 'warm_recovery') {
    data.resilience_score = Math.min(100, (mb.resilience_score ?? 50) + 8);
  }
  await prisma.mailbox.update({ where: { id: mb.id }, data });
  console.log(`[healing] ${mb.fromEmail}: ${mb.recovery_phase} -> ${to} (${reason})`);
}

/** Degrade-only diagnosis, run after a send/bounce. */
export async function diagnose(mailboxId: string) {
  const mb = await prisma.mailbox.findUnique({ where: { id: mailboxId } });
  if (!mb) return;
  const phase = mb.recovery_phase as Phase;
  if (phase === 'paused' || phase === 'quarantine') return;
  const wide = await recentStats(mb.orgId, mailboxId, T.window);
  if (wide.bounced >= T.pauseBounces || (wide.sent >= T.pauseMinSent && wide.rate >= T.pauseRate)) {
    return transition(mb as Box, 'paused', `Bounce threshold: ${wide.bounced}/${wide.sent} (${(wide.rate * 100).toFixed(1)}%)`);
  }
  if (phase === 'healthy') {
    const warn = await recentStats(mb.orgId, mailboxId, T.warnWindow);
    if (warn.bounced >= T.warnBounces) return transition(mb as Box, 'warning', `Elevated bounces: ${warn.bounced} in ${warn.sent}`);
  }
}

export async function recordCleanSend(mailboxId: string) {
  await prisma.mailbox.update({ where: { id: mailboxId }, data: { clean_sends_since_phase: { increment: 1 } } });
}
export async function recordBounce(mailboxId: string) {
  await prisma.mailbox.update({ where: { id: mailboxId }, data: { last_bounce_at: new Date(), clean_sends_since_phase: 0 } });
  await diagnose(mailboxId);
}

/** Graduated recovery: walk down mailboxes back up to healthy. */
export async function healingTick() {
  const boxes = await prisma.mailbox.findMany({ where: { recovery_phase: { in: ['paused', 'quarantine', 'restricted_send', 'warm_recovery'] } } });
  const now = Date.now();
  for (const mb of boxes as any as Box[]) {
    const phase = mb.recovery_phase as Phase;
    const elapsed = now - (mb.phase_entered_at ? new Date(mb.phase_entered_at).getTime() : now);
    if (phase === 'paused') {
      const cd = mb.consecutive_pauses >= 3 ? T.qThirdMs : mb.consecutive_pauses >= 2 ? T.qRepeatMs : T.qFirstMs;
      if (elapsed >= cd) await transition(mb, 'quarantine', 'Pause cooldown elapsed');
    } else if (phase === 'quarantine') {
      if (elapsed >= T.qHoldMs) await transition(mb, 'restricted_send', 'Quarantine hold elapsed; resuming at low volume');
    } else if (phase === 'restricted_send') {
      if (mb.clean_sends_since_phase >= T.rsCleanSends && elapsed >= T.rsMinMs) await transition(mb, 'warm_recovery', 'Clean sends + time floor met');
    } else if (phase === 'warm_recovery') {
      const stats = await recentStats(mb.orgId, mb.id, T.window);
      if (mb.clean_sends_since_phase >= T.warmSends && elapsed >= T.warmMinMs && stats.rate < T.warmMaxBounce) {
        await transition(mb, 'healthy', 'Sustained recovery');
      }
    }
  }
}
