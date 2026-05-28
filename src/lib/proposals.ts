import { prisma } from '../db/client';
import { registry } from '../agents';
import { ActorContext } from '../agents/types';

/**
 * Proposal lifecycle (agent-hierarchy.md §5-6, Flow D). Agents in SUGGEST mode
 * create proposals (BaseAgent.propose); Buddy surfaces the pending ones (the
 * proactive inbox); the user approves and the stored command is dispatched back
 * to the proposing agent, which executes. Decline closes it with no action.
 */

export function listPending(orgId: string) {
  return prisma.proposal.findMany({ where: { orgId, status: 'PENDING' }, orderBy: { createdAt: 'desc' } });
}

export async function approve(orgId: string, id: string, ctx: ActorContext) {
  const p = await prisma.proposal.findFirst({ where: { id, orgId } });
  if (!p) return { ok: false, error: 'proposal not found' };
  if (p.status !== 'PENDING') return { ok: false, error: `proposal already ${p.status}` };

  // dispatch as the proposing agent (via = agentId so it acts with agent authority)
  const result = await registry.routeCommand({
    action: p.action,
    params: (p.params as any) ?? {},
    ctx: { orgId, userId: ctx.userId, via: p.agentId },
  });

  await prisma.proposal.update({
    where: { id },
    data: {
      status: result.ok ? 'EXECUTED' : 'FAILED',
      result: result as any,
      decidedAt: new Date(),
      decidedBy: ctx.userId,
    },
  });
  return result;
}

export async function decline(orgId: string, id: string, ctx: ActorContext) {
  const r = await prisma.proposal.updateMany({
    where: { id, orgId, status: 'PENDING' },
    data: { status: 'DECLINED', decidedAt: new Date(), decidedBy: ctx.userId },
  });
  return { ok: r.count > 0 };
}
