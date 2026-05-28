import { Router } from 'express';
import { prisma } from '../db/client';
import { ActorType, AuditAction } from '@prisma/client';
import { writeAudit } from '../lib/audit';

export const deals = Router();

// Default startup pipeline stages (configurable later).
export const DEAL_STAGES = ['New', 'Qualified', 'Demo', 'Proposal', 'Won', 'Lost'];

deals.get('/', async (req, res) => {
  const items = await prisma.deal.findMany({
    where: { orgId: req.orgId, trashedAt: null },
    orderBy: { updatedAt: 'desc' },
    include: { account: { select: { id: true, name: true } }, contact: { select: { id: true, firstName: true, lastName: true, email: true } } },
  });
  res.json({ items, stages: DEAL_STAGES });
});

deals.post('/', async (req, res) => {
  const b = req.body ?? {};
  if (!b.name) return res.status(400).json({ error: 'name is required' });
  const deal = await prisma.deal.create({
    data: {
      orgId: req.orgId, name: b.name,
      amount: b.amount != null ? String(b.amount) : null,
      stage: b.stage ?? 'New', accountId: b.accountId ?? null, contactId: b.contactId ?? null,
      closeDate: b.closeDate ? new Date(b.closeDate) : null,
    },
  });
  await writeAudit({ orgId: req.orgId, entityType: 'Deal', entityId: deal.id, action: AuditAction.CREATE, actorType: ActorType.USER, actorId: req.userId, after: deal as any });
  res.status(201).json(deal);
});

deals.patch('/:id', async (req, res) => {
  const before = await prisma.deal.findFirst({ where: { id: req.params.id, orgId: req.orgId } });
  if (!before) return res.status(404).json({ error: 'Not found' });
  const b = req.body ?? {};
  const data: Record<string, any> = {};
  for (const k of ['name', 'stage', 'accountId', 'contactId']) if (k in b) data[k] = b[k];
  if ('amount' in b) data.amount = b.amount != null ? String(b.amount) : null;
  if ('closeDate' in b) data.closeDate = b.closeDate ? new Date(b.closeDate) : null;
  const updated = await prisma.deal.update({ where: { id: before.id }, data });
  await writeAudit({ orgId: req.orgId, entityType: 'Deal', entityId: updated.id, action: AuditAction.UPDATE, actorType: ActorType.USER, actorId: req.userId, before: before as any, after: updated as any });
  res.json(updated);
});

deals.delete('/:id', async (req, res) => {
  const before = await prisma.deal.findFirst({ where: { id: req.params.id, orgId: req.orgId, trashedAt: null } });
  if (!before) return res.status(404).json({ error: 'Not found' });
  await prisma.deal.update({ where: { id: before.id }, data: { trashedAt: new Date(), trashedById: req.userId } });
  await writeAudit({ orgId: req.orgId, entityType: 'Deal', entityId: before.id, action: AuditAction.SOFT_DELETE, actorType: ActorType.USER, actorId: req.userId, reason: 'Moved to trash' });
  res.json({ ok: true });
});
