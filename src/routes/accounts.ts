import { Router } from 'express';
import { prisma } from '../db/client';
import { ActorType, AuditAction } from '@prisma/client';
import { writeAudit } from '../lib/audit';

export const accounts = Router();

accounts.get('/', async (req, res) => {
  const { search } = req.query as Record<string, string>;
  const where: any = { orgId: req.orgId, trashedAt: null };
  if (search) where.name = { contains: search, mode: 'insensitive' };
  const items = await prisma.account.findMany({
    where,
    orderBy: { updatedAt: 'desc' },
    take: 200,
    include: { _count: { select: { contacts: { where: { trashedAt: null } }, deals: { where: { trashedAt: null } } } } },
  });
  res.json({ items });
});

accounts.get('/:id', async (req, res) => {
  const account = await prisma.account.findFirst({
    where: { id: req.params.id, orgId: req.orgId },
    include: {
      contacts: { where: { trashedAt: null }, orderBy: { updatedAt: 'desc' } },
      deals: { where: { trashedAt: null } },
    },
  });
  if (!account) return res.status(404).json({ error: 'Not found' });
  res.json(account);
});

accounts.post('/', async (req, res) => {
  const b = req.body ?? {};
  if (!b.name) return res.status(400).json({ error: 'name is required' });
  const account = await prisma.account.create({
    data: { orgId: req.orgId, name: b.name, domain: b.domain ?? null, industry: b.industry ?? null, size: b.size ?? null, source: 'MANUAL' },
  });
  await writeAudit({ orgId: req.orgId, entityType: 'Account', entityId: account.id, action: AuditAction.CREATE, actorType: ActorType.USER, actorId: req.userId, after: account as any });
  res.status(201).json(account);
});

accounts.patch('/:id', async (req, res) => {
  const before = await prisma.account.findFirst({ where: { id: req.params.id, orgId: req.orgId } });
  if (!before) return res.status(404).json({ error: 'Not found' });
  const b = req.body ?? {};
  const data: Record<string, any> = {};
  for (const k of ['name', 'domain', 'industry', 'size']) if (k in b) data[k] = b[k];
  const updated = await prisma.account.update({ where: { id: before.id }, data });
  await writeAudit({ orgId: req.orgId, entityType: 'Account', entityId: updated.id, action: AuditAction.UPDATE, actorType: ActorType.USER, actorId: req.userId, before: before as any, after: updated as any });
  res.json(updated);
});

accounts.delete('/:id', async (req, res) => {
  const before = await prisma.account.findFirst({ where: { id: req.params.id, orgId: req.orgId, trashedAt: null } });
  if (!before) return res.status(404).json({ error: 'Not found' });
  await prisma.account.update({ where: { id: before.id }, data: { trashedAt: new Date(), trashedById: req.userId } });
  await writeAudit({ orgId: req.orgId, entityType: 'Account', entityId: before.id, action: AuditAction.SOFT_DELETE, actorType: ActorType.USER, actorId: req.userId, reason: 'Moved to trash' });
  res.json({ ok: true });
});
