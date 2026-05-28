import { Router } from 'express';
import { prisma } from '../db/client';
import { ActivityType } from '@prisma/client';
import { logActivity } from '../lib/audit';

export const misc = Router();

// Add a manual note to a contact (writes to the timeline).
misc.post('/notes', async (req, res) => {
  const b = req.body ?? {};
  if (!b.contactId || !b.body) return res.status(400).json({ error: 'contactId and body required' });
  const contact = await prisma.contact.findFirst({ where: { id: b.contactId, orgId: req.orgId } });
  if (!contact) return res.status(404).json({ error: 'contact not found' });
  await logActivity({ orgId: req.orgId, contactId: b.contactId, type: ActivityType.NOTE, source: 'user', subject: 'Note', body: b.body });
  res.status(201).json({ ok: true });
});

// Current user + org (for the profile menu).
misc.get('/me', async (req, res) => {
  const [user, org] = await Promise.all([
    prisma.user.findUnique({ where: { id: req.userId }, select: { name: true, email: true } }),
    prisma.organization.findUnique({ where: { id: req.orgId }, select: { name: true } }),
  ]);
  res.json({ name: user?.name ?? 'You', email: user?.email ?? '', company: org?.name ?? '' });
});

// Lightweight counts for the dashboard / header.
misc.get('/stats', async (req, res) => {
  const orgId = req.orgId;
  const [contacts, accounts, deals, trashedContacts, pendingBatches] = await Promise.all([
    prisma.contact.count({ where: { orgId, trashedAt: null } }),
    prisma.account.count({ where: { orgId, trashedAt: null } }),
    prisma.deal.count({ where: { orgId, trashedAt: null } }),
    prisma.contact.count({ where: { orgId, trashedAt: { not: null } } }),
    prisma.importBatch.count({ where: { orgId, status: { in: ['PENDING', 'PROCESSING'] } } }),
  ]);
  res.json({ contacts, accounts, deals, trashedContacts, pendingBatches });
});
