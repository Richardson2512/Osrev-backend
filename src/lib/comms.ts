import { prisma } from '../db/client';

// Find-or-create a channel by name within an org.
export async function ensureChannel(orgId: string, name: string, kind = 'CHANNEL') {
  const existing = await prisma.channel.findFirst({ where: { orgId, name } });
  if (existing) return existing;
  return prisma.channel.create({ data: { orgId, name, kind } });
}

// Find-or-create a contextual room for an account/deal (keyed by kind + refId).
export async function ensureRoom(orgId: string, kind: 'ACCOUNT' | 'DEAL', refId: string, name: string) {
  const existing = await prisma.channel.findFirst({ where: { orgId, kind, refId } });
  if (existing) return existing;
  return prisma.channel.create({ data: { orgId, name, kind, refId } });
}

// Post a message authored by the agent/system into the #activity channel.
// This is how enrichment, outreach, and trash events surface in the communication layer.
export async function postSystemMessage(
  orgId: string,
  body: string,
  opts: { contactId?: string | null; authorType?: 'AGENT' | 'SYSTEM' } = {},
) {
  const ch = await ensureChannel(orgId, 'activity', 'SYSTEM');
  return prisma.message.create({
    data: {
      orgId, channelId: ch.id,
      authorType: opts.authorType ?? 'AGENT',
      body, contactId: opts.contactId ?? null,
    },
  });
}
