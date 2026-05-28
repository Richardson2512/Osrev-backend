import { Router } from 'express';
import { prisma } from '../db/client';

// Feeds the chat floater: unread count for the badge + the notification stream.
export const notifications = Router();

notifications.get('/', async (req, res) => {
  const [items, unread] = await Promise.all([
    prisma.notification.findMany({ where: { orgId: req.orgId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.notification.count({ where: { orgId: req.orgId, read: false } }),
  ]);
  res.json({ items, unread });
});

notifications.post('/read-all', async (req, res) => {
  await prisma.notification.updateMany({ where: { orgId: req.orgId, read: false }, data: { read: true } });
  res.json({ ok: true });
});

notifications.post('/:id/read', async (req, res) => {
  await prisma.notification.updateMany({ where: { id: req.params.id, orgId: req.orgId }, data: { read: true } });
  res.json({ ok: true });
});
