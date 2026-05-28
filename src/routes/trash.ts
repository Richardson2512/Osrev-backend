import { Router } from 'express';
import { prisma } from '../db/client';
import { ActivityType, ActorType, AuditAction } from '@prisma/client';
import { logActivity, writeAudit } from '../lib/audit';

export const trash = Router();

const RETENTION_DAYS = Number(process.env.TRASH_RETENTION_DAYS ?? 30);
const TYPES = ['contact', 'account', 'deal'] as const;
type TrashType = (typeof TYPES)[number];

function daysRemaining(trashedAt: Date): number {
  const purgeAt = new Date(trashedAt.getTime() + RETENTION_DAYS * 86400000);
  return Math.max(0, Math.ceil((purgeAt.getTime() - Date.now()) / 86400000));
}

// Unified trash view across contacts, accounts, deals.
trash.get('/', async (req, res) => {
  const orgId = req.orgId;
  const [contacts, accounts, deals] = await Promise.all([
    prisma.contact.findMany({ where: { orgId, trashedAt: { not: null } }, orderBy: { trashedAt: 'desc' } }),
    prisma.account.findMany({ where: { orgId, trashedAt: { not: null } }, orderBy: { trashedAt: 'desc' } }),
    prisma.deal.findMany({ where: { orgId, trashedAt: { not: null } }, orderBy: { trashedAt: 'desc' } }),
  ]);
  const items = [
    ...contacts.map((c) => ({ type: 'contact' as TrashType, id: c.id, label: [c.firstName, c.lastName].filter(Boolean).join(' ') || c.email || 'Contact', sub: c.email, trashedAt: c.trashedAt!, daysRemaining: daysRemaining(c.trashedAt!) })),
    ...accounts.map((a) => ({ type: 'account' as TrashType, id: a.id, label: a.name, sub: a.domain, trashedAt: a.trashedAt!, daysRemaining: daysRemaining(a.trashedAt!) })),
    ...deals.map((d) => ({ type: 'deal' as TrashType, id: d.id, label: d.name, sub: d.stage, trashedAt: d.trashedAt!, daysRemaining: daysRemaining(d.trashedAt!) })),
  ].sort((a, b) => b.trashedAt.getTime() - a.trashedAt.getTime());
  res.json({ items, retentionDays: RETENTION_DAYS });
});

function model(type: string) {
  if (type === 'contact') return prisma.contact;
  if (type === 'account') return prisma.account;
  if (type === 'deal') return prisma.deal;
  return null;
}

// Restore from trash
trash.post('/:type/:id/restore', async (req, res) => {
  const { type, id } = req.params;
  const m = model(type) as any;
  if (!m) return res.status(400).json({ error: 'bad type' });
  const item = await m.findFirst({ where: { id, orgId: req.orgId, trashedAt: { not: null } } });
  if (!item) return res.status(404).json({ error: 'Not found in trash' });
  await m.update({ where: { id }, data: { trashedAt: null, trashedById: null } });
  await writeAudit({ orgId: req.orgId, entityType: capitalize(type), entityId: id, action: AuditAction.RESTORE, actorType: ActorType.USER, actorId: req.userId, reason: 'Restored from trash' });
  if (type === 'contact') await logActivity({ orgId: req.orgId, contactId: id, type: ActivityType.RESTORED, source: 'user', subject: 'Restored from trash' });
  res.json({ ok: true });
});

// Delete forever (manual hard delete from trash, before the 30-day auto-purge)
trash.delete('/:type/:id', async (req, res) => {
  const { type, id } = req.params;
  const m = model(type) as any;
  if (!m) return res.status(400).json({ error: 'bad type' });
  const item = await m.findFirst({ where: { id, orgId: req.orgId, trashedAt: { not: null } } });
  if (!item) return res.status(404).json({ error: 'Not found in trash' });
  await m.delete({ where: { id } });
  await writeAudit({ orgId: req.orgId, entityType: capitalize(type), entityId: id, action: AuditAction.HARD_DELETE, actorType: ActorType.USER, actorId: req.userId, before: item, reason: 'Deleted forever from trash' });
  res.json({ ok: true });
});

function capitalize(s: string) { return s.charAt(0).toUpperCase() + s.slice(1); }
