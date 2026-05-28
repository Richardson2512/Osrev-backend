import { Router } from 'express';
import { prisma } from '../db/client';
import { ensureChannel, ensureRoom } from '../lib/comms';
import { ask as buddyAsk } from '../agents/buddy';

// The communication layer: channels + threaded messages + unread tracking.
export const comms = Router();

async function unreadFor(orgId: string, userId: string, channelId: string) {
  const read = await prisma.channelRead.findUnique({ where: { channelId_userId: { channelId, userId } } });
  const since = read?.lastReadAt ?? new Date(0);
  return prisma.message.count({ where: { channelId, createdAt: { gt: since } } });
}

// Channel list with last-message preview + per-channel unread.
comms.get('/channels', async (req, res) => {
  const channels = await prisma.channel.findMany({ where: { orgId: req.orgId }, orderBy: { createdAt: 'asc' } });
  const items = await Promise.all(channels.map(async (c) => {
    const last = await prisma.message.findFirst({ where: { channelId: c.id }, orderBy: { createdAt: 'desc' } });
    const unread = await unreadFor(req.orgId, req.userId, c.id);
    return {
      id: c.id, name: c.name, kind: c.kind,
      lastMessage: last ? { body: last.body, authorType: last.authorType, createdAt: last.createdAt } : null,
      lastAt: last?.createdAt ?? c.createdAt,
      unread,
    };
  }));
  items.sort((a, b) => new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime());
  res.json({ items });
});

// Total unread across channels (drives the floater badge).
comms.get('/unread', async (req, res) => {
  const channels = await prisma.channel.findMany({ where: { orgId: req.orgId } });
  let unread = 0;
  for (const c of channels) unread += await unreadFor(req.orgId, req.userId, c.id);
  res.json({ unread });
});

// Find-or-create the contextual room for an account/deal, then return it to open.
comms.get('/room', async (req, res) => {
  const kind = String(req.query.kind ?? '').toUpperCase();
  const refId = String(req.query.refId ?? '');
  if (!['ACCOUNT', 'DEAL'].includes(kind) || !refId) return res.status(400).json({ error: 'kind (ACCOUNT|DEAL) and refId required' });
  let name = '';
  if (kind === 'ACCOUNT') {
    const a = await prisma.account.findFirst({ where: { id: refId, orgId: req.orgId } });
    if (!a) return res.status(404).json({ error: 'account not found' });
    name = a.name;
  } else {
    const d = await prisma.deal.findFirst({ where: { id: refId, orgId: req.orgId } });
    if (!d) return res.status(404).json({ error: 'deal not found' });
    name = d.name;
  }
  const ch = await ensureRoom(req.orgId, kind as 'ACCOUNT' | 'DEAL', refId, name);
  res.json({ id: ch.id, name: ch.name, kind: ch.kind });
});

comms.post('/channels', async (req, res) => {
  const name = String(req.body?.name ?? '').trim().replace(/^#/, '');
  if (!name) return res.status(400).json({ error: 'name required' });
  const ch = await ensureChannel(req.orgId, name, 'CHANNEL');
  res.status(201).json(ch);
});

// Messages in a channel (oldest -> newest). Fetching marks the channel read.
comms.get('/channels/:id/messages', async (req, res) => {
  const ch = await prisma.channel.findFirst({ where: { id: req.params.id, orgId: req.orgId } });
  if (!ch) return res.status(404).json({ error: 'channel not found' });
  const messages = await prisma.message.findMany({ where: { channelId: ch.id }, orderBy: { createdAt: 'asc' }, take: 200 });
  await prisma.channelRead.upsert({
    where: { channelId_userId: { channelId: ch.id, userId: req.userId } },
    create: { orgId: req.orgId, channelId: ch.id, userId: req.userId, lastReadAt: new Date() },
    update: { lastReadAt: new Date() },
  });
  res.json({
    channel: { id: ch.id, name: ch.name, kind: ch.kind },
    messages: messages.map((m) => ({
      id: m.id, authorType: m.authorType, authorId: m.authorId, body: m.body,
      contactId: m.contactId, createdAt: m.createdAt,
      mine: m.authorType === 'USER' && m.authorId === req.userId,
    })),
  });
});

// Send a message (as the current user).
comms.post('/channels/:id/messages', async (req, res) => {
  const ch = await prisma.channel.findFirst({ where: { id: req.params.id, orgId: req.orgId } });
  if (!ch) return res.status(404).json({ error: 'channel not found' });
  const body = String(req.body?.body ?? '').trim();
  if (!body) return res.status(400).json({ error: 'body required' });
  const msg = await prisma.message.create({
    data: { orgId: req.orgId, channelId: ch.id, authorType: 'USER', authorId: req.userId, body },
  });
  await prisma.channelRead.upsert({
    where: { channelId_userId: { channelId: ch.id, userId: req.userId } },
    create: { orgId: req.orgId, channelId: ch.id, userId: req.userId, lastReadAt: new Date() },
    update: { lastReadAt: new Date() },
  });

  // Knowledge-bot: "/knowledge-bot <question>" summons the in-room Q&A agent. It
  // answers via the swarm (Buddy orchestrator over the registry), scoped to what
  // the asker may see. NOTE (multi-user seam): the room-intersection of members'
  // permissions + the senior-consent escalation (communication-and-canvas-design
  // A3) activate once there are multiple members; today the sole dev user = Owner.
  const kb = body.match(/^\/knowledge-bot\b\s*([\s\S]*)$/i);
  if (kb) {
    const question = kb[1].trim() || 'What can you help this room with?';
    let answer: string;
    try {
      const reply = await buddyAsk(question, { orgId: req.orgId, userId: req.userId, via: 'user' });
      answer = reply.answer || '(no answer)';
    } catch {
      answer = 'Knowledge-bot here. I answer questions for this room within what everyone present is allowed to see. Set KIMI_API_KEY to switch on full grounded reasoning over your data.';
    }
    await prisma.message.create({
      data: { orgId: req.orgId, channelId: ch.id, authorType: 'AGENT', authorId: 'knowledge-bot', body: answer },
    });
  }

  res.status(201).json({ id: msg.id, authorType: 'USER', body: msg.body, createdAt: msg.createdAt, mine: true });
});
