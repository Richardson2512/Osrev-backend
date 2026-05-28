import { Router } from 'express';
import { prisma } from '../db/client';
import { ActivityType, ActorType, AuditAction } from '@prisma/client';
import { logActivity, writeAudit } from '../lib/audit';

export const contacts = Router();

// LIST (active only; trash is excluded everywhere by default)
contacts.get('/', async (req, res) => {
  const { search, stage, accountId } = req.query as Record<string, string>;
  const where: any = { orgId: req.orgId, trashedAt: null };
  if (stage) where.lifecycleStage = stage;
  if (accountId) where.accountId = accountId;
  if (search) {
    where.OR = [
      { email: { contains: search, mode: 'insensitive' } },
      { firstName: { contains: search, mode: 'insensitive' } },
      { lastName: { contains: search, mode: 'insensitive' } },
      { title: { contains: search, mode: 'insensitive' } },
    ];
  }
  const items = await prisma.contact.findMany({
    where,
    orderBy: { updatedAt: 'desc' },
    take: 200,
    include: { account: { select: { id: true, name: true } } },
  });
  res.json({ items });
});

// GET one, with the activity timeline + campaign memberships (the record room)
contacts.get('/:id', async (req, res) => {
  const contact = await prisma.contact.findFirst({
    where: { id: req.params.id, orgId: req.orgId },
    include: {
      account: true,
      activities: { orderBy: { occurredAt: 'desc' }, take: 100 },
      enrollments: { include: { campaign: { select: { id: true, name: true, channel: true } } } },
      deals: { where: { trashedAt: null } },
    },
  });
  if (!contact) return res.status(404).json({ error: 'Not found' });
  res.json(contact);
});

// CREATE (manual)
contacts.post('/', async (req, res) => {
  const b = req.body ?? {};
  const email = b.email ? String(b.email).toLowerCase() : null;
  if (email) {
    const dupe = await prisma.contact.findUnique({
      where: { orgId_email: { orgId: req.orgId, email } },
    });
    if (dupe) return res.status(409).json({ error: 'A contact with this email already exists' });
  }
  const contact = await prisma.contact.create({
    data: {
      orgId: req.orgId,
      email,
      firstName: b.firstName ?? null,
      lastName: b.lastName ?? null,
      title: b.title ?? null,
      phone: b.phone ?? null,
      linkedinUrl: b.linkedinUrl ?? null,
      accountId: b.accountId ?? null,
      lifecycleStage: b.lifecycleStage ?? undefined,
      source: 'MANUAL',
    },
  });
  await writeAudit({
    orgId: req.orgId, entityType: 'Contact', entityId: contact.id,
    action: AuditAction.CREATE, actorType: ActorType.USER, actorId: req.userId, after: contact as any,
  });
  res.status(201).json(contact);
});

// UPDATE (manual edit -> first-class, audited, and surfaced on the timeline)
contacts.patch('/:id', async (req, res) => {
  const before = await prisma.contact.findFirst({ where: { id: req.params.id, orgId: req.orgId } });
  if (!before) return res.status(404).json({ error: 'Not found' });
  const b = req.body ?? {};
  const editable = ['firstName', 'lastName', 'title', 'phone', 'linkedinUrl', 'accountId', 'lifecycleStage', 'leadScore'];
  const data: Record<string, any> = {};
  for (const k of editable) if (k in b) data[k] = b[k];
  if ('email' in b && b.email) data.email = String(b.email).toLowerCase();

  const updated = await prisma.contact.update({ where: { id: before.id }, data });
  const changed = Object.keys(data).filter((k) => (before as any)[k] !== (updated as any)[k]);
  await writeAudit({
    orgId: req.orgId, entityType: 'Contact', entityId: updated.id,
    action: AuditAction.UPDATE, actorType: ActorType.USER, actorId: req.userId,
    before: before as any, after: updated as any, reason: `Manual edit: ${changed.join(', ')}`,
  });
  if (changed.length) {
    await logActivity({
      orgId: req.orgId, contactId: updated.id,
      type: changed.includes('lifecycleStage') ? ActivityType.STAGE_CHANGE : ActivityType.MANUAL_EDIT,
      source: 'user', subject: `Edited ${changed.join(', ')}`,
      metadata: { changed, by: req.userId },
    });
  }
  res.json(updated);
});

// SOFT DELETE -> goes to trash (leaves the UI immediately, kept 30 days by the agent)
contacts.delete('/:id', async (req, res) => {
  const before = await prisma.contact.findFirst({
    where: { id: req.params.id, orgId: req.orgId, trashedAt: null },
  });
  if (!before) return res.status(404).json({ error: 'Not found' });
  await prisma.contact.update({
    where: { id: before.id },
    data: { trashedAt: new Date(), trashedById: req.userId },
  });
  await writeAudit({
    orgId: req.orgId, entityType: 'Contact', entityId: before.id,
    action: AuditAction.SOFT_DELETE, actorType: ActorType.USER, actorId: req.userId,
    reason: 'Moved to trash',
  });
  await logActivity({
    orgId: req.orgId, contactId: before.id, type: ActivityType.TRASHED,
    source: 'user', subject: 'Moved to trash',
  });
  res.json({ ok: true, trashedAt: new Date() });
});
