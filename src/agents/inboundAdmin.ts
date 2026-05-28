import { BaseAgent } from './BaseAgent';
import { prisma } from '../db/client';
import { filterReadable } from '../lib/access';
import { qualifyLead } from '../services/inbound';
import { OsrevEvent, Query, QueryResult } from './types';

/**
 * Inbound Admin (agents-detail.md §B) - owns inbound pipeline state (new /
 * qualified / unrouted leads, the live/identified visitor feed, speed-to-lead
 * SLA) as the swarm-facing voice for the domain. The capture/qualify/route
 * engine (services/inbound.ts) and visitor de-anon (services/visitors.ts) feed
 * this cached view; the Admin reacts to enrichment landing by re-qualifying.
 */
export class InboundAdminAgent extends BaseAgent {
  id = 'inbound-admin';
  domain = 'inbound' as const;
  tier = 'admin' as const;
  mode = 'enforce' as const;

  capabilities = ['inbound.leads.new', 'inbound.leads.hot', 'inbound.routing.unrouted', 'inbound.visitors.live', 'inbound.visitors.identified', 'inbound.routing.slaStatus'];
  subscriptions = ['lead.captured', 'visitor.identified', 'enrichment.contact.changed'];

  specs = {
    'inbound.leads.new': {
      description: 'Newly created inbound leads (contacts) in the last N hours.',
      parameters: { type: 'object', properties: { sinceHours: { type: 'number' } } },
    },
    'inbound.leads.hot': {
      description: 'Hot inbound leads: highest lead-score contacts not yet customers.',
      parameters: { type: 'object', properties: { minScore: { type: 'number' } } },
    },
    'inbound.routing.unrouted': {
      description: 'Qualified leads with no owner assigned yet (awaiting routing).',
      parameters: { type: 'object', properties: {} },
    },
    'inbound.visitors.live': {
      description: 'Web visitors active in the last N minutes (companies on-site now).',
      parameters: { type: 'object', properties: { windowMinutes: { type: 'number' } } },
    },
    'inbound.visitors.identified': {
      description: 'Identified visitors by resolution tier (first_party / ip_company / contact_person).',
      parameters: { type: 'object', properties: { windowMinutes: { type: 'number' }, tier: { type: 'string' } } },
    },
    'inbound.routing.slaStatus': {
      description: 'Speed-to-lead SLA: routed leads still open vs breached.',
      parameters: { type: 'object', properties: {} },
    },
  };

  async handleQuery(q: Query): Promise<QueryResult> {
    const { orgId } = q.ctx;
    const asOf = new Date().toISOString();

    switch (q.capability) {
      case 'inbound.leads.new': {
        const since = new Date(Date.now() - Number(q.params.sinceHours ?? 168) * 3600 * 1000);
        const rows = await prisma.contact.findMany({
          where: { orgId, trashedAt: null, createdAt: { gte: since } },
          orderBy: { createdAt: 'desc' },
          take: 100,
        });
        return { data: await filterReadable(q.ctx, 'Contact', rows), asOf };
      }
      case 'inbound.leads.hot': {
        const minScore = Number(q.params.minScore ?? 1);
        const rows = await prisma.contact.findMany({
          where: { orgId, trashedAt: null, leadScore: { gte: minScore }, lifecycleStage: { not: 'CUSTOMER' } },
          orderBy: { leadScore: 'desc' },
          take: 50,
        });
        return { data: await filterReadable(q.ctx, 'Contact', rows), asOf };
      }
      case 'inbound.routing.unrouted': {
        const rows = await prisma.contact.findMany({
          where: { orgId, trashedAt: null, ownerId: null, lifecycleStage: { in: ['MQL', 'SQL'] } },
          orderBy: { updatedAt: 'desc' },
          take: 100,
        });
        return { data: await filterReadable(q.ctx, 'Contact', rows), asOf };
      }
      case 'inbound.visitors.live': {
        const windowMin = Number(q.params.windowMinutes ?? 60);
        const data = await prisma.visitor.findMany({
          where: { orgId, lastSeenAt: { gte: new Date(Date.now() - windowMin * 60 * 1000) } },
          orderBy: { lastSeenAt: 'desc' }, take: 200,
        });
        return { data, asOf };
      }
      case 'inbound.visitors.identified': {
        const windowMin = Number(q.params.windowMinutes ?? 24 * 60);
        const where: any = { orgId, tier: { not: null }, lastSeenAt: { gte: new Date(Date.now() - windowMin * 60 * 1000) } };
        if (q.params.tier) where.tier = String(q.params.tier).toUpperCase();
        const data = await prisma.visitor.findMany({ where, orderBy: { lastSeenAt: 'desc' }, take: 200 });
        return { data, asOf };
      }
      case 'inbound.routing.slaStatus': {
        const [open, breached] = await Promise.all([
          prisma.routingDecision.count({ where: { orgId, chosenRepId: { not: null }, actedAt: null, slaBreached: false } }),
          prisma.routingDecision.count({ where: { orgId, slaBreached: true } }),
        ]);
        return { data: { open, breached }, asOf };
      }
      default:
        return super.handleQuery(q);
    }
  }

  /** B2 re-qualification: when enrichment lands new data on a contact, re-score it. */
  async onEvent(e: OsrevEvent): Promise<void> {
    if (e.type === 'enrichment.contact.changed' && e.payload?.contactId) {
      const c = await prisma.contact.findUnique({ where: { id: e.payload.contactId } });
      if (c && !c.trashedAt) await qualifyLead(c.orgId, c.id);
      return;
    }
    if (e.type === 'lead.captured' || e.type === 'visitor.identified') {
      console.log(`[inbound-admin] ${e.type} -> qualify + route`);
    }
  }
}
