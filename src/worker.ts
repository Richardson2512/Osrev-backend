import 'dotenv/config';
import crypto from 'crypto';
import { prisma } from './db/client';
import { syncRecordToContact } from './services/enrichment';
import { logActivity, writeAudit } from './lib/audit';
import { postSystemMessage } from './lib/comms';
import { pickMailbox, bumpMailbox, sendViaMailbox, buildTrackedHtml, genMessageId, withinWindow, isSuppressed } from './services/email';
import { recordCleanSend, healingTick } from './services/healing';
import { sweepSlaBreaches } from './services/inbound';
import { ActivityType, ActorType, AuditAction } from '@prisma/client';

/**
 * Osrev Enrichment Monitor Agent.
 *
 * A dedicated process that watches the platform's data store in near-real-time and keeps
 * the CRM in sync:
 *   1. NEW DATA  - new/changed EnrichmentRecords (from CSV, Clay, data providers, internal DB)
 *                  are reflected into the CRM as created/updated Contacts.
 *   2. DELETIONS - when a source row is marked deleted, the linked Contact is moved to TRASH
 *                  (soft delete), not hard-deleted.
 *   3. TRASH SWEEP - items sit in trash for TRASH_RETENTION_DAYS (default 30), then this agent
 *                    permanently deletes them.
 *
 * v1 uses interval polling over Postgres (no extra infra). It is structured to move to an
 * event queue (BullMQ/Redis) later without changing the sync/trash logic.
 */

const POLL_MS = Number(process.env.AGENT_POLL_MS ?? 4000);
const SWEEP_MS = Number(process.env.TRASH_SWEEP_MS ?? 3600000);
const RETENTION_DAYS = Number(process.env.TRASH_RETENTION_DAYS ?? 30);

let running = false;

async function processPendingBatches() {
  const batches = await prisma.importBatch.findMany({ where: { status: 'PENDING' }, take: 10 });
  for (const batch of batches) {
    await prisma.importBatch.update({ where: { id: batch.id }, data: { status: 'PROCESSING' } });
    const records = await prisma.enrichmentRecord.findMany({ where: { batchId: batch.id, syncedAt: null, deletedAt: null } });
    let created = 0, updated = 0, errors = 0;
    for (const r of records) {
      try {
        const result = await syncRecordToContact(r.id);
        if (result === 'created') created++;
        else if (result === 'updated') updated++;
      } catch (e) {
        errors++;
        console.error(`[agent] sync error for record ${r.id}:`, (e as Error).message);
      }
    }
    await prisma.importBatch.update({
      where: { id: batch.id },
      data: { status: errors && !created && !updated ? 'FAILED' : 'DONE', created, updated, errors, finishedAt: new Date() },
    });
    console.log(`[agent] batch ${batch.id} (${batch.source}): +${created} created, ${updated} updated, ${errors} errors`);
    const n = created + updated;
    if (n > 0) {
      const detail = created && updated ? `${created} new, ${updated} updated` : created ? `${created} new` : `${updated} updated`;
      await postSystemMessage(batch.orgId, `Enriched ${n} contact${n === 1 ? '' : 's'} from ${batch.source} (${detail}).`, { authorType: 'AGENT' });
    }
  }
}

// Any unsynced, non-deleted record not caught by a batch (defensive).
async function processStrayNewRecords() {
  const records = await prisma.enrichmentRecord.findMany({
    where: { syncedAt: null, deletedAt: null, batchId: null },
    take: 50,
  });
  for (const r of records) {
    try { await syncRecordToContact(r.id); } catch (e) { console.error('[agent] stray sync error', (e as Error).message); }
  }
}

// Source-side deletions -> move the linked Contact to trash.
async function processDeletions() {
  const deleted = await prisma.enrichmentRecord.findMany({
    where: { deletedAt: { not: null }, syncedAt: null },
    take: 100,
  });
  for (const r of deleted) {
    const contact = await prisma.contact.findFirst({
      where: {
        orgId: r.orgId,
        trashedAt: null,
        OR: [{ enrichmentRecordId: r.id }, ...(r.email ? [{ email: r.email }] : [])],
      },
    });
    if (contact) {
      await prisma.contact.update({ where: { id: contact.id }, data: { trashedAt: new Date(), trashedById: null } });
      await writeAudit({
        orgId: r.orgId, entityType: 'Contact', entityId: contact.id, action: AuditAction.SOFT_DELETE,
        actorType: ActorType.AGENT, actorId: 'enrichment-monitor', reason: `Source row deleted (${r.source}); moved to trash`,
      });
      await logActivity({ orgId: r.orgId, contactId: contact.id, type: ActivityType.TRASHED, source: 'agent:enrichment', subject: `Removed at source (${r.source}); moved to trash` });
      const nm = [contact.firstName, contact.lastName].filter(Boolean).join(' ') || contact.email || 'A contact';
      await postSystemMessage(r.orgId, `${nm} moved to trash - source row deleted in ${r.source}. 30 days to restore.`, { contactId: contact.id, authorType: 'AGENT' });
      console.log(`[agent] contact ${contact.id} moved to trash (source deletion)`);
    }
    await prisma.enrichmentRecord.update({ where: { id: r.id }, data: { syncedAt: new Date() } });
  }
}

async function stopEnrollment(id: string, status: string) {
  await prisma.campaignEnrollment.update({ where: { id }, data: { status, nextActionAt: null } });
}
async function advanceEnrollment(e: any, steps: any[], now: Date, extra: Record<string, any> = {}) {
  const next = e.currentStep + 1;
  if (next >= steps.length) {
    await prisma.campaignEnrollment.update({ where: { id: e.id }, data: { currentStep: next, status: 'COMPLETED', lastStepAt: now, nextActionAt: null, ...extra } });
  } else {
    const nextAt = new Date(now.getTime() + (steps[next].delayDays || 0) * 86400000);
    await prisma.campaignEnrollment.update({ where: { id: e.id }, data: { currentStep: next, lastStepAt: now, nextActionAt: nextAt, ...extra } });
  }
}

// Outreach sequence dispatcher: real send pipeline. Honors suppression, send window,
// mailbox rotation + daily caps + pacing, RFC 5322 threading for follow-ups, and writes
// an EmailMessage + a CRM timeline activity per send.
async function dispatchSequences() {
  const now = new Date();
  const due = await prisma.campaignEnrollment.findMany({
    where: { status: 'ACTIVE', nextActionAt: { lte: now }, campaign: { status: 'ACTIVE' } },
    include: { campaign: { include: { steps: { orderBy: { stepOrder: 'asc' } } } }, contact: true },
    orderBy: { nextActionAt: 'asc' },
    take: 25,
  });
  for (const e of due) {
    if (!e.contact || e.contact.trashedAt) { await stopEnrollment(e.id, 'STOPPED'); continue; }
    const steps = e.campaign.steps;
    if (e.currentStep >= steps.length) { await stopEnrollment(e.id, 'COMPLETED'); continue; }
    const step = steps[e.currentStep];
    const first = e.contact.firstName || 'there';
    const fill = (t: string | null) => (t || '').replace(/\{\{\s*firstName\s*\}\}/gi, first);
    const name = [e.contact.firstName, e.contact.lastName].filter(Boolean).join(' ') || e.contact.email || 'contact';

    // LinkedIn steps: provider integration is a later layer; log the touch + advance.
    if (step.channel === 'LINKEDIN') {
      await logActivity({ orgId: e.orgId, contactId: e.contactId, type: ActivityType.LINKEDIN_SENT, source: 'outreach:linkedin', subject: `${e.campaign.name} · ${fill(step.subject) || 'LinkedIn touch'}`, body: fill(step.body), metadata: { campaignId: e.campaignId, step: step.stepOrder } });
      await advanceEnrollment(e, steps, now);
      console.log(`[agent] outreach: LinkedIn step ${step.stepOrder + 1}/${steps.length} for ${name}`);
      continue;
    }

    // EMAIL
    if (!e.contact.email) { await stopEnrollment(e.id, 'STOPPED'); continue; }
    if (await isSuppressed(e.orgId, e.contact.email)) {
      await stopEnrollment(e.id, 'SUPPRESSED');
      await logActivity({ orgId: e.orgId, contactId: e.contactId, type: ActivityType.NOTE, source: 'outreach', subject: 'Sequence stopped: contact suppressed/unsubscribed' });
      continue;
    }
    if (!withinWindow(e.campaign.sendWindowStart, e.campaign.sendWindowEnd)) {
      await prisma.campaignEnrollment.update({ where: { id: e.id }, data: { nextActionAt: new Date(now.getTime() + 30 * 60000) } });
      continue;
    }
    const mailbox = await pickMailbox(e.orgId);
    if (!mailbox) { // no capacity / gap not elapsed -> retry soon
      await prisma.campaignEnrollment.update({ where: { id: e.id }, data: { nextActionAt: new Date(now.getTime() + 15 * 60000) } });
      continue;
    }

    const isFollowup = !!e.lastMessageId && e.currentStep > 0;
    const subjBase = fill(step.subject) || 'Quick note';
    const subject = isFollowup ? (subjBase.toLowerCase().startsWith('re:') ? subjBase : `Re: ${subjBase}`) : subjBase;
    const trackToken = crypto.randomUUID();
    const messageId = genMessageId(mailbox.fromEmail);
    const html = buildTrackedHtml(fill(step.body), trackToken);
    const refs = isFollowup ? e.lastMessageId! : undefined;

    const res = await sendViaMailbox(mailbox, { toEmail: e.contact.email, subject, html, messageId, inReplyTo: refs, references: refs });

    await prisma.emailMessage.create({ data: {
      orgId: e.orgId, campaignId: e.campaignId, enrollmentId: e.id, contactId: e.contactId, mailboxId: mailbox.id,
      stepOrder: step.stepOrder, toEmail: e.contact.email, fromEmail: mailbox.fromEmail, subject, bodyHtml: html,
      messageId, threadId: e.threadId || messageId, inReplyTo: refs || null, trackToken,
      status: res.ok ? 'SENT' : 'FAILED', dryRun: res.dryRun, error: res.error, sentAt: res.ok ? now : null,
    } });

    if (res.ok) { await bumpMailbox(mailbox.id); await recordCleanSend(mailbox.id); }

    await logActivity({
      orgId: e.orgId, contactId: e.contactId, type: ActivityType.EMAIL_SENT, source: 'outreach:email',
      subject: `${e.campaign.name} · ${subject}`, body: fill(step.body),
      metadata: { campaignId: e.campaignId, step: step.stepOrder, mailbox: mailbox.fromEmail, messageId, dryRun: res.dryRun, ...(res.error ? { error: res.error } : {}) },
    });

    await advanceEnrollment(e, steps, now, { threadId: e.threadId || messageId, lastMessageId: messageId });
    console.log(`[agent] outreach: email step ${step.stepOrder + 1}/${steps.length} to ${name} via ${mailbox.fromEmail}${res.dryRun ? ' (dry-run)' : ''}${res.ok ? '' : ' FAILED'}`);
  }
}

async function enrichmentCycle() {
  if (running) return;
  running = true;
  try {
    await processPendingBatches();
    await processStrayNewRecords();
    await processDeletions();
    await dispatchSequences();
    await healingTick();
    await sweepSlaBreaches();
  } catch (e) {
    console.error('[agent] enrichment cycle error', e);
  } finally {
    running = false;
  }
}

// Permanently delete anything that has been in trash longer than the retention window.
async function trashSweep() {
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 86400000);
  for (const [type, model] of [
    ['Contact', prisma.contact],
    ['Account', prisma.account],
    ['Deal', prisma.deal],
  ] as const) {
    const stale = await (model as any).findMany({ where: { trashedAt: { lt: cutoff } }, take: 500 });
    for (const item of stale) {
      await (model as any).delete({ where: { id: item.id } });
      await writeAudit({
        orgId: item.orgId, entityType: type, entityId: item.id, action: AuditAction.HARD_DELETE,
        actorType: ActorType.AGENT, actorId: 'trash-cleanup', before: item,
        reason: `Auto-purged after ${RETENTION_DAYS} days in trash`,
      });
      console.log(`[agent] purged ${type} ${item.id} (>${RETENTION_DAYS}d in trash)`);
    }
  }
}

async function main() {
  console.log(`[agent] Enrichment Monitor Agent online. poll=${POLL_MS}ms sweep=${SWEEP_MS}ms retention=${RETENTION_DAYS}d`);
  // ensure DB reachable
  await prisma.$queryRaw`SELECT 1`;
  setInterval(enrichmentCycle, POLL_MS);
  setInterval(trashSweep, SWEEP_MS);
  // run once immediately
  await enrichmentCycle();
  await trashSweep();
}

main().catch((e) => {
  console.error('[agent] fatal (is Postgres running + migrated?)', e);
  process.exit(1);
});
