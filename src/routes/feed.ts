import { Router } from 'express';
import { prisma } from '../db/client';

// The live operational feed: the home surface. A stream of what the system + agents are
// doing, newest first, each item deep-linkable to its contact.
export const feed = Router();

feed.get('/', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const acts = await prisma.activity.findMany({
    where: { orgId: req.orgId },
    orderBy: { occurredAt: 'desc' },
    take: limit,
    include: {
      contact: {
        select: {
          id: true, firstName: true, lastName: true, email: true, lifecycleStage: true,
          account: { select: { name: true } },
        },
      },
    },
  });
  res.json({
    items: acts.map((a) => ({
      id: a.id,
      type: a.type,
      source: a.source,
      subject: a.subject,
      body: a.body,
      occurredAt: a.occurredAt,
      contact: a.contact
        ? {
            id: a.contact.id,
            name: [a.contact.firstName, a.contact.lastName].filter(Boolean).join(' ') || a.contact.email || 'Contact',
            stage: a.contact.lifecycleStage,
            account: a.contact.account?.name ?? null,
          }
        : null,
    })),
  });
});
