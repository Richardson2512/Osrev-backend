import 'dotenv/config';
import { prisma } from '../db/client';
import { getDevContext } from '../config/context';
import { diagnose, recordCleanSend, recordBounce, healingTick, canSend, effectiveDailyLimit } from '../services/healing';

/**
 * End-to-end audit of the mailbox healing pipeline. Creates a throwaway mailbox,
 * drives it through degradation (bounces -> PAUSED) and graduated recovery
 * (PAUSED -> QUARANTINE -> RESTRICTED_SEND -> WARM_RECOVERY -> HEALTHY) by
 * fast-forwarding phase_entered_at, then cleans up. No network, no real sends.
 */

const HOUR = 3600 * 1000, DAY = 24 * HOUR;
let failures = 0;
function check(label: string, cond: boolean, detail?: string) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
  if (!cond) failures++;
}
const phase = async (id: string) => (await prisma.mailbox.findUnique({ where: { id } }))!;
// Make a SENT or BOUNCED message land in the rolling window for this mailbox.
async function msg(orgId: string, mailboxId: string, status: 'SENT' | 'BOUNCED') {
  await prisma.emailMessage.create({ data: {
    orgId, mailboxId, toEmail: `t${Math.random().toString(36).slice(2)}@x.test`,
    fromEmail: 'audit@osrev.test', subject: 's', bodyHtml: 'b',
    messageId: `<${Math.random()}@x>`, trackToken: Math.random().toString(36).slice(2),
    status, dryRun: true, sentAt: new Date(),
  } });
}
const backdate = (id: string, ms: number) => prisma.mailbox.update({ where: { id }, data: { phase_entered_at: new Date(Date.now() - ms) } });

async function main() {
  const { orgId } = await getDevContext();
  const mb = await prisma.mailbox.create({ data: {
    orgId, provider: 'DRYRUN', fromEmail: `audit-${Date.now()}@osrev.test`, fromName: 'Audit',
    status: 'ACTIVE', dailyLimit: 100,
  } });
  console.log(`\n== healing audit on ${mb.fromEmail} (daily 100) ==\n`);
  try {
    check('starts healthy', mb.recovery_phase === 'healthy', mb.recovery_phase);
    check('healthy canSend', canSend(mb));
    check('healthy full limit', effectiveDailyLimit(mb) === 100, String(effectiveDailyLimit(mb)));

    // --- Degradation: 5 bounces in the window -> PAUSED ---
    for (let i = 0; i < 5; i++) await msg(orgId, mb.id, 'BOUNCED');
    await diagnose(mb.id);
    let p = await phase(mb.id);
    check('5 bounces -> paused', p.recovery_phase === 'paused', p.recovery_phase);
    check('paused cannot send', !canSend(p));
    check('paused limit 0', effectiveDailyLimit(p) === 0, String(effectiveDailyLimit(p)));
    check('paused increments consecutive_pauses', p.consecutive_pauses === 1, String(p.consecutive_pauses));
    check('resilience dropped', p.resilience_score === 35, String(p.resilience_score));

    // --- Recovery step 1: pause cooldown (first pause = 24h) -> QUARANTINE ---
    await healingTick(); // not elapsed yet
    check('paused holds before cooldown', (await phase(mb.id)).recovery_phase === 'paused');
    await backdate(mb.id, 25 * HOUR);
    await healingTick();
    p = await phase(mb.id);
    check('cooldown elapsed -> quarantine', p.recovery_phase === 'quarantine', p.recovery_phase);
    check('quarantine cannot send', !canSend(p));

    // --- Recovery step 2: quarantine hold (1h) -> RESTRICTED_SEND ---
    await backdate(mb.id, 2 * HOUR);
    await healingTick();
    p = await phase(mb.id);
    check('quarantine hold -> restricted_send', p.recovery_phase === 'restricted_send', p.recovery_phase);
    check('restricted can send', canSend(p));
    check('restricted low limit (<=10)', effectiveDailyLimit(p) <= 10 && effectiveDailyLimit(p) > 0, String(effectiveDailyLimit(p)));

    // --- Recovery step 3: clean sends (15) + time (3d) -> WARM_RECOVERY ---
    for (let i = 0; i < 15; i++) await recordCleanSend(mb.id);
    await healingTick(); // time floor not met
    check('restricted holds before time floor', (await phase(mb.id)).recovery_phase === 'restricted_send');
    await backdate(mb.id, 4 * DAY);
    // backdate reset clean_sends? No - backdate only sets phase_entered_at. But clean_sends recorded after entering restricted. Re-add since transition zeroed nothing here.
    await healingTick();
    p = await phase(mb.id);
    check('clean sends + time -> warm_recovery', p.recovery_phase === 'warm_recovery', `${p.recovery_phase} clean=${p.clean_sends_since_phase}`);
    check('warm half limit', effectiveDailyLimit(p) === 50, String(effectiveDailyLimit(p)));

    // --- Recovery step 4: clean sends (>=50) + 7d + low window bounce-rate -> HEALTHY.
    // 100 SENT flush the 5 early bounces out of the rolling window so rate drops below 2%. ---
    for (let i = 0; i < 100; i++) { await recordCleanSend(mb.id); await msg(orgId, mb.id, 'SENT'); }
    await backdate(mb.id, 8 * DAY);
    await healingTick();
    p = await phase(mb.id);
    check('sustained recovery -> healthy', p.recovery_phase === 'healthy', `${p.recovery_phase} clean=${p.clean_sends_since_phase}`);
    check('resilience recovered', p.resilience_score > 35, String(p.resilience_score));

    console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}\n`);
  } finally {
    await prisma.emailMessage.deleteMany({ where: { mailboxId: mb.id } });
    await prisma.mailbox.delete({ where: { id: mb.id } });
    console.log('cleaned up audit mailbox');
  }
  process.exit(failures === 0 ? 0 : 1);
}
main();
