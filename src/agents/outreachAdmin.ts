import { BaseAgent } from './BaseAgent';
import { prisma } from '../db/client';
import { OsrevEvent, Query, QueryResult } from './types';

/**
 * Outreach Admin (agents-detail.md §D) - owns sequence/enrollment/deliverability
 * state across channels and is the swarm's voice for the outreach domain (the
 * capabilities Buddy can call). Subscribes to crm.record.updated to drive Flow B
 * (signal -> rewrite the not-yet-sent step); v1 logs the hook, the rewrite lands
 * with the cold-email agent's generation step.
 */
export class OutreachAdminAgent extends BaseAgent {
  id = 'outreach-admin';
  domain = 'outreach' as const;
  tier = 'admin' as const;
  mode = 'enforce' as const;

  capabilities = [
    'outreach.campaigns.list',
    'outreach.sequence.state',
    'outreach.deliverability',
    'outreach.recentSends',
  ];
  subscriptions = ['crm.record.updated'];

  specs = {
    'outreach.campaigns.list': {
      description: 'List outreach campaigns with status, channel, and step/enrollment counts.',
      parameters: { type: 'object', properties: {} },
    },
    'outreach.sequence.state': {
      description: 'Enrollment state for a campaign or a contact (current step, status, next action).',
      parameters: {
        type: 'object',
        properties: { campaignId: { type: 'string' }, contactId: { type: 'string' } },
      },
    },
    'outreach.deliverability': {
      description: 'Mailbox sending health: per-mailbox status, sent-today vs daily limit, last send.',
      parameters: { type: 'object', properties: {} },
    },
    'outreach.recentSends': {
      description: 'Recently sent emails (subject, to, status, opened/replied), newest first.',
      parameters: { type: 'object', properties: { sinceHours: { type: 'number' } } },
    },
  };

  async handleQuery(q: Query): Promise<QueryResult> {
    const { orgId } = q.ctx;
    const asOf = new Date().toISOString();

    switch (q.capability) {
      case 'outreach.campaigns.list': {
        const data = await prisma.campaign.findMany({
          where: { orgId },
          include: { _count: { select: { enrollments: true, steps: true } } },
          orderBy: { createdAt: 'desc' },
        });
        return { data, asOf };
      }
      case 'outreach.sequence.state': {
        const { campaignId, contactId } = q.params;
        const data = await prisma.campaignEnrollment.findMany({
          where: { orgId, ...(campaignId ? { campaignId } : {}), ...(contactId ? { contactId } : {}) },
          orderBy: { enrolledAt: 'desc' },
          take: 100,
        });
        return { data, asOf };
      }
      case 'outreach.deliverability': {
        const data = await prisma.mailbox.findMany({
          where: { orgId },
          select: {
            id: true, fromEmail: true, fromName: true, provider: true, status: true,
            sentToday: true, dailyLimit: true, lastSentAt: true,
            recovery_phase: true, resilience_score: true,
          },
          orderBy: { createdAt: 'asc' },
        });
        return { data, asOf };
      }
      case 'outreach.recentSends': {
        const since = new Date(Date.now() - Number(q.params.sinceHours ?? 168) * 3600 * 1000);
        const data = await prisma.emailMessage.findMany({
          where: { orgId, createdAt: { gte: since } },
          select: {
            id: true, toEmail: true, subject: true, status: true, dryRun: true,
            openedAt: true, repliedAt: true, sentAt: true, campaignId: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 100,
        });
        return { data, asOf };
      }
      default:
        return super.handleQuery(q);
    }
  }

  /** Flow B hook: a CRM record (often signal-driven) changed - the not-yet-sent
   *  step for affected enrollments should be reconsidered by the cold-email agent. */
  async onEvent(e: OsrevEvent): Promise<void> {
    if (e.type === 'crm.record.updated') {
      console.log(`[outreach-admin] Flow B: crm.record.updated ${JSON.stringify(e.payload)} -> reconsider pending steps`);
    }
  }
}
