import { Router } from 'express';
import { prisma } from '../db/client';
import { ActivityType } from '@prisma/client';
import { logActivity } from '../lib/audit';
import { postSystemMessage, ensureRoom } from '../lib/comms';
import { recordBounce } from '../services/healing';

// The cold-outreach engine's API. Campaigns hold a multi-step sequence; contacts are enrolled
// and the dispatcher (in the agent) fires steps over time, writing each touch to the CRM
// timeline. Replies stop the sequence and notify the user.
export const outreach = Router();

// Per-campaign engagement metrics, derived from EmailMessage + enrollments.
async function campaignMetrics(orgId: string, campaignId: string) {
  const [total_sent, open_count, click_count, reply_count, total_bounced, unsubscribed_count] = await Promise.all([
    prisma.emailMessage.count({ where: { orgId, campaignId, status: 'SENT' } }),
    prisma.emailMessage.count({ where: { orgId, campaignId, openedAt: { not: null } } }),
    prisma.emailMessage.count({ where: { orgId, campaignId, firstClickAt: { not: null } } }),
    prisma.emailMessage.count({ where: { orgId, campaignId, repliedAt: { not: null } } }),
    prisma.emailMessage.count({ where: { orgId, campaignId, status: 'BOUNCED' } }),
    prisma.campaignEnrollment.count({ where: { orgId, campaignId, status: 'SUPPRESSED' } }),
  ]);
  const rate = (n: number) => (total_sent ? (n / total_sent) * 100 : 0);
  return {
    total_sent, open_count, click_count, reply_count, total_bounced, unsubscribed_count,
    open_rate: rate(open_count), click_rate: rate(click_count), reply_rate: rate(reply_count), bounce_rate: rate(total_bounced),
  };
}

// Campaign list: search + status filter + sort + sent/open-rate ranges + pagination,
// each row enriched with engagement metrics. Returns { data, meta }.
outreach.get('/campaigns', async (req, res) => {
  const orgId = req.orgId;
  const q = req.query;
  const page = Math.max(1, Number(q.page ?? 1));
  const limit = Math.min(100, Math.max(1, Number(q.limit ?? 20)));
  const search = String(q.search ?? '').trim();
  const statusKeys = String(q.status ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  const sortBy = String(q.sortBy ?? 'created_desc');
  const num = (v: any) => (v === undefined || v === '' ? null : Number(v));
  const minSent = num(q.minSent), maxSent = num(q.maxSent), minOpenRate = num(q.minOpenRate), maxOpenRate = num(q.maxOpenRate);

  const where: any = { orgId };
  if (search) where.name = { contains: search, mode: 'insensitive' };
  if (statusKeys.length) where.status = { in: statusKeys };

  // Compute metrics for all matching campaigns, then range-filter + sort + paginate
  // (correct at this scale; push to SQL aggregates if campaign counts grow large).
  const rows = await prisma.campaign.findMany({ where, include: { _count: { select: { enrollments: true, steps: true } } } });
  let enriched = await Promise.all(rows.map(async (c) => ({ ...c, ...(await campaignMetrics(orgId, c.id)) })));

  enriched = enriched.filter((c) =>
    (minSent === null || c.total_sent >= minSent) &&
    (maxSent === null || c.total_sent <= maxSent) &&
    (minOpenRate === null || c.open_rate >= minOpenRate) &&
    (maxOpenRate === null || c.open_rate <= maxOpenRate));

  enriched.sort((a, b) => {
    switch (sortBy) {
      case 'name_asc': return a.name.localeCompare(b.name);
      case 'name_desc': return b.name.localeCompare(a.name);
      case 'sent_desc': return b.total_sent - a.total_sent;
      case 'openrate_desc': return b.open_rate - a.open_rate;
      default: return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    }
  });

  const total = enriched.length;
  const data = enriched.slice((page - 1) * limit, page * limit);
  res.json({ data, meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) } });
});

// Entity stats for the interactive filter pills.
outreach.get('/campaign-stats', async (req, res) => {
  const orgId = req.orgId;
  const [total, active, paused, completed] = await Promise.all([
    prisma.campaign.count({ where: { orgId } }),
    prisma.campaign.count({ where: { orgId, status: 'ACTIVE' } }),
    prisma.campaign.count({ where: { orgId, status: 'PAUSED' } }),
    prisma.campaign.count({ where: { orgId, status: 'COMPLETED' } }),
  ]);
  res.json({ total, active, paused, completed });
});

outreach.get('/campaigns/:id', async (req, res) => {
  const c = await prisma.campaign.findFirst({
    where: { id: req.params.id, orgId: req.orgId },
    include: {
      steps: { orderBy: { stepOrder: 'asc' } },
      enrollments: { include: { contact: { select: { id: true, firstName: true, lastName: true, email: true } } } },
    },
  });
  if (!c) return res.status(404).json({ error: 'not found' });
  res.json({ ...c, ...(await campaignMetrics(req.orgId, c.id)) });
});

// Per-campaign lead/enrollment stats (the detail "Top Stats" cards).
outreach.get('/campaigns/:id/lead-stats', async (req, res) => {
  const orgId = req.orgId, campaignId = req.params.id;
  const [total, active, paused] = await Promise.all([
    prisma.campaignEnrollment.count({ where: { orgId, campaignId } }),
    prisma.campaignEnrollment.count({ where: { orgId, campaignId, status: 'ACTIVE' } }),
    prisma.campaignEnrollment.count({ where: { orgId, campaignId, status: 'PAUSED' } }),
  ]);
  res.json({ total, active, paused });
});

// Top performing leads in a campaign, scored by engagement.
outreach.get('/campaigns/:id/top-leads', async (req, res) => {
  const orgId = req.orgId, campaignId = req.params.id;
  const limit = Math.min(50, Math.max(1, Number(req.query.limit ?? 10)));
  const msgs = await prisma.emailMessage.findMany({
    where: { orgId, campaignId },
    select: { toEmail: true, openedAt: true, firstClickAt: true, repliedAt: true },
  });
  const byEmail = new Map<string, { email: string; opened: boolean; clicked: boolean; replied: boolean }>();
  for (const m of msgs) {
    const cur = byEmail.get(m.toEmail) ?? { email: m.toEmail, opened: false, clicked: false, replied: false };
    if (m.openedAt) cur.opened = true;
    if (m.firstClickAt) cur.clicked = true;
    if (m.repliedAt) cur.replied = true;
    byEmail.set(m.toEmail, cur);
  }
  const scored = [...byEmail.values()]
    .map((l) => ({ email: l.email, score: l.replied ? 100 : l.clicked ? 70 : l.opened ? 40 : 10 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  res.json(scored);
});

outreach.post('/campaigns', async (req, res) => {
  const b = req.body ?? {};
  if (!b.name) return res.status(400).json({ error: 'name required' });
  const campaign = await prisma.campaign.create({
    data: { orgId: req.orgId, name: b.name, channel: b.channel ?? 'EMAIL', status: b.status ?? 'DRAFT' },
  });
  res.status(201).json(campaign);
});

// Define / replace the sequence steps for a campaign.
outreach.put('/campaigns/:id/steps', async (req, res) => {
  const campaign = await prisma.campaign.findFirst({ where: { id: req.params.id, orgId: req.orgId } });
  if (!campaign) return res.status(404).json({ error: 'not found' });
  const steps: any[] = Array.isArray(req.body?.steps) ? req.body.steps : [];
  await prisma.sequenceStep.deleteMany({ where: { campaignId: campaign.id } });
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    await prisma.sequenceStep.create({
      data: {
        orgId: req.orgId, campaignId: campaign.id, stepOrder: i,
        channel: s.channel ?? campaign.channel, delayDays: Number(s.delayDays ?? 0),
        subject: s.subject ?? null, body: s.body ?? null,
      },
    });
  }
  const out = await prisma.sequenceStep.findMany({ where: { campaignId: campaign.id }, orderBy: { stepOrder: 'asc' } });
  res.json({ steps: out });
});

outreach.post('/campaigns/:id/activate', async (req, res) => {
  const campaign = await prisma.campaign.findFirst({ where: { id: req.params.id, orgId: req.orgId } });
  if (!campaign) return res.status(404).json({ error: 'not found' });
  const stepCount = await prisma.sequenceStep.count({ where: { campaignId: campaign.id } });
  if (!stepCount) return res.status(400).json({ error: 'add at least one sequence step before activating' });
  const updated = await prisma.campaign.update({ where: { id: campaign.id }, data: { status: req.body?.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE' } });
  res.json(updated);
});

// Campaign settings (name, send window).
outreach.patch('/campaigns/:id', async (req, res) => {
  const c = await prisma.campaign.findFirst({ where: { id: req.params.id, orgId: req.orgId } });
  if (!c) return res.status(404).json({ error: 'not found' });
  const b = req.body ?? {};
  const data: Record<string, any> = {};
  if ('name' in b) data.name = b.name;
  if ('sendWindowStart' in b) data.sendWindowStart = Math.max(0, Math.min(24, Number(b.sendWindowStart)));
  if ('sendWindowEnd' in b) data.sendWindowEnd = Math.max(0, Math.min(24, Number(b.sendWindowEnd)));
  const updated = await prisma.campaign.update({ where: { id: c.id }, data });
  res.json(updated);
});

// Bounce intake (provider webhook / manual). Marks message bounced, suppresses, stops sequence.
outreach.post('/bounce', async (req, res) => {
  const email = String(req.body?.email ?? '').toLowerCase().trim();
  if (!email) return res.status(400).json({ error: 'email required' });
  const last = await prisma.emailMessage.findFirst({ where: { orgId: req.orgId, toEmail: email }, orderBy: { createdAt: 'desc' } });
  if (last) {
    await prisma.emailMessage.update({ where: { id: last.id }, data: { status: 'BOUNCED' } });
    // Feed the mailbox healing pipeline: record the bounce and re-diagnose sending health.
    if (last.mailboxId) await recordBounce(last.mailboxId);
  }
  await prisma.suppression.upsert({ where: { orgId_email: { orgId: req.orgId, email } }, create: { orgId: req.orgId, email, reason: 'BOUNCE' }, update: { reason: 'BOUNCE' } });
  const contact = await prisma.contact.findUnique({ where: { orgId_email: { orgId: req.orgId, email } } });
  if (contact) {
    await prisma.campaignEnrollment.updateMany({ where: { orgId: req.orgId, contactId: contact.id, status: 'ACTIVE' }, data: { status: 'BOUNCED', nextActionAt: null } });
    await logActivity({ orgId: req.orgId, contactId: contact.id, type: ActivityType.EMAIL_BOUNCED, source: 'outreach:email', subject: `Email bounced (${email}); suppressed` });
    await postSystemMessage(req.orgId, `${email} bounced - suppressed and removed from sequences.`, { contactId: contact.id, authorType: 'AGENT' });
  }
  res.json({ ok: true });
});

// Enroll contacts (CRM -> outreach). Starts the sequence: step 0 is due now.
outreach.post('/campaigns/:id/enroll', async (req, res) => {
  const campaign = await prisma.campaign.findFirst({ where: { id: req.params.id, orgId: req.orgId } });
  if (!campaign) return res.status(404).json({ error: 'campaign not found' });
  const contactIds: string[] = Array.isArray(req.body?.contactIds) ? req.body.contactIds : [];
  let enrolled = 0;
  for (const contactId of contactIds) {
    const contact = await prisma.contact.findFirst({ where: { id: contactId, orgId: req.orgId, trashedAt: null } });
    if (!contact) continue;
    await prisma.campaignEnrollment.upsert({
      where: { campaignId_contactId: { campaignId: campaign.id, contactId } },
      create: { orgId: req.orgId, campaignId: campaign.id, contactId, status: 'ACTIVE', currentStep: 0, nextActionAt: new Date() },
      update: { status: 'ACTIVE', currentStep: 0, nextActionAt: new Date() },
    });
    await logActivity({
      orgId: req.orgId, contactId, type: ActivityType.CAMPAIGN_ENROLLED,
      source: 'outreach', subject: `Enrolled in “${campaign.name}”`, metadata: { campaignId: campaign.id, channel: campaign.channel },
    });
    enrolled++;
  }
  res.json({ enrolled });
});

// Outreach events ingest (engine / simulated). Maps to a contact and writes to the timeline.
const EVENT_TO_ACTIVITY: Record<string, ActivityType> = {
  email_sent: ActivityType.EMAIL_SENT,
  email_opened: ActivityType.EMAIL_OPENED,
  email_replied: ActivityType.EMAIL_REPLIED,
  linkedin_sent: ActivityType.LINKEDIN_SENT,
  linkedin_replied: ActivityType.LINKEDIN_REPLIED,
};

outreach.post('/events', async (req, res) => {
  const b = req.body ?? {};
  const type = EVENT_TO_ACTIVITY[String(b.event)];
  if (!type) return res.status(400).json({ error: `unknown event: ${b.event}` });

  let contactId = b.contactId as string | undefined;
  let contact = contactId
    ? await prisma.contact.findFirst({ where: { id: contactId, orgId: req.orgId } })
    : b.email
      ? await prisma.contact.findUnique({ where: { orgId_email: { orgId: req.orgId, email: String(b.email).toLowerCase() } } })
      : null;
  if (!contact) return res.status(404).json({ error: 'contact not found (provide contactId or email)' });
  contactId = contact.id;

  await logActivity({
    orgId: req.orgId, contactId, type,
    source: `outreach:${b.channel ?? 'email'}`, subject: b.subject, body: b.body,
    metadata: { campaignId: b.campaignId, ...b.metadata },
  });

  // a reply stops the sequence, advances the contact, and notifies the user
  if (type === ActivityType.EMAIL_REPLIED || type === ActivityType.LINKEDIN_REPLIED) {
    const lastMsg = await prisma.emailMessage.findFirst({ where: { orgId: req.orgId, contactId, repliedAt: null }, orderBy: { createdAt: 'desc' } });
    if (lastMsg) await prisma.emailMessage.update({ where: { id: lastMsg.id }, data: { repliedAt: new Date() } });
    await prisma.contact.update({ where: { id: contactId }, data: { lifecycleStage: 'SQL' } });
    await prisma.campaignEnrollment.updateMany({
      where: { orgId: req.orgId, contactId, status: 'ACTIVE' },
      data: { status: 'REPLIED', nextActionAt: null },
    });
    const name = [contact.firstName, contact.lastName].filter(Boolean).join(' ') || contact.email || 'A contact';
    await postSystemMessage(req.orgId, `${name} replied - moved to SQL and paused their sequence.`, { contactId, authorType: 'AGENT' });
    // also drop it into the account's room so the room carries real context
    if (contact.accountId) {
      const account = await prisma.account.findFirst({ where: { id: contact.accountId, orgId: req.orgId } });
      if (account) {
        const room = await ensureRoom(req.orgId, 'ACCOUNT', account.id, account.name);
        await prisma.message.create({ data: { orgId: req.orgId, channelId: room.id, authorType: 'AGENT', body: `${name} replied to outreach.`, contactId } });
      }
    }
  }
  res.json({ ok: true });
});
