import { Router } from 'express';
import { prisma } from '../db/client';

// Sending mailboxes (SMTP or dry-run) used by the outreach dispatcher.
export const mailboxes = Router();

function safe(m: any) { const { smtpPass, ...rest } = m; return { ...rest, hasPassword: !!smtpPass }; }

mailboxes.get('/', async (req, res) => {
  const items = await prisma.mailbox.findMany({ where: { orgId: req.orgId }, orderBy: { createdAt: 'asc' } });
  res.json({ items: items.map(safe) });
});

mailboxes.post('/', async (req, res) => {
  const b = req.body ?? {};
  if (!b.fromEmail) return res.status(400).json({ error: 'fromEmail required' });
  const provider = ['SMTP', 'GMAIL', 'OUTLOOK', 'DRYRUN'].includes(b.provider) ? b.provider : (b.smtpHost ? 'SMTP' : 'DRYRUN');
  const m = await prisma.mailbox.create({
    data: {
      orgId: req.orgId, provider, fromName: b.fromName ?? null, fromEmail: String(b.fromEmail).toLowerCase(),
      smtpHost: b.smtpHost ?? null, smtpPort: b.smtpPort ? Number(b.smtpPort) : null,
      smtpUser: b.smtpUser ?? null, smtpPass: b.smtpPass ?? null, smtpSecure: !!b.smtpSecure,
      dailyLimit: b.dailyLimit ? Number(b.dailyLimit) : 50, minGapSeconds: b.minGapSeconds ? Number(b.minGapSeconds) : 90,
    },
  });
  res.status(201).json(safe(m));
});

mailboxes.patch('/:id', async (req, res) => {
  const m = await prisma.mailbox.findFirst({ where: { id: req.params.id, orgId: req.orgId } });
  if (!m) return res.status(404).json({ error: 'not found' });
  const b = req.body ?? {};
  const data: Record<string, any> = {};
  for (const k of ['fromName', 'fromEmail', 'smtpHost', 'smtpUser', 'smtpPass', 'status', 'provider']) if (k in b) data[k] = b[k];
  for (const k of ['smtpPort', 'dailyLimit', 'minGapSeconds']) if (k in b) data[k] = b[k] != null ? Number(b[k]) : null;
  if ('smtpSecure' in b) data.smtpSecure = !!b.smtpSecure;
  const updated = await prisma.mailbox.update({ where: { id: m.id }, data });
  res.json(safe(updated));
});

mailboxes.delete('/:id', async (req, res) => {
  await prisma.mailbox.deleteMany({ where: { id: req.params.id, orgId: req.orgId } });
  res.json({ ok: true });
});

// Suppression list (do-not-contact).
export const suppressions = Router();

suppressions.get('/', async (req, res) => {
  const items = await prisma.suppression.findMany({ where: { orgId: req.orgId }, orderBy: { createdAt: 'desc' }, take: 200 });
  res.json({ items });
});

suppressions.post('/', async (req, res) => {
  const email = String(req.body?.email ?? '').toLowerCase().trim();
  if (!email) return res.status(400).json({ error: 'email required' });
  const s = await prisma.suppression.upsert({
    where: { orgId_email: { orgId: req.orgId, email } },
    create: { orgId: req.orgId, email, reason: req.body?.reason || 'MANUAL' },
    update: {},
  });
  // stop any active sequences for this email
  const contact = await prisma.contact.findUnique({ where: { orgId_email: { orgId: req.orgId, email } } });
  if (contact) await prisma.campaignEnrollment.updateMany({ where: { orgId: req.orgId, contactId: contact.id, status: 'ACTIVE' }, data: { status: 'SUPPRESSED', nextActionAt: null } });
  res.status(201).json(s);
});

suppressions.delete('/:id', async (req, res) => {
  await prisma.suppression.deleteMany({ where: { id: req.params.id, orgId: req.orgId } });
  res.json({ ok: true });
});
