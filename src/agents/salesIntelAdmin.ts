import { BaseAgent } from './BaseAgent';
import { prisma } from '../db/client';
import { effectivePermission } from '../lib/access';
import { OsrevEvent, Query, QueryResult } from './types';

/**
 * Sales Intelligence Admin (agents-detail.md §A) - the "brain": aggregates deal
 * risk, forecast, and commission into the swarm-facing view. The deal-risk /
 * forecasting / commission / conversation-intel / coaching individual agents
 * report into this cached view; v1 surfaces the core analytic reads here.
 *
 * Commission is a SENSITIVE category: gated to self + upward chain + Owner
 * (effectivePermission with sensitive=true).
 */
export class SalesIntelAdminAgent extends BaseAgent {
  id = 'salesintel-admin';
  domain = 'sales-intel' as const;
  tier = 'admin' as const;
  mode = 'suggest' as const;

  capabilities = ['salesintel.deals.atRisk', 'salesintel.forecast.period', 'salesintel.commission.myEarnings'];
  subscriptions = ['deal.updated', 'deal.closed', 'call.analyzed', 'crm.record.updated'];

  // default win commission rate when no comp plan is configured (RevOps sets the plan later)
  private static DEFAULT_RATE = 0.1;

  specs = {
    'salesintel.deals.atRisk': {
      description: 'Open deals at risk: stalled (no update in N days). Returns deal + days stale.',
      parameters: { type: 'object', properties: { staleDays: { type: 'number' } } },
    },
    'salesintel.forecast.period': {
      description: 'Pipeline forecast: total open-deal amount grouped by stage (the period view).',
      parameters: { type: 'object', properties: {} },
    },
    'salesintel.commission.myEarnings': {
      description: 'The requesting user\'s own commission from won deals (sensitive: self only).',
      parameters: { type: 'object', properties: {} },
    },
  };

  async handleQuery(q: Query): Promise<QueryResult> {
    const { orgId, userId } = q.ctx;
    const asOf = new Date().toISOString();

    switch (q.capability) {
      case 'salesintel.deals.atRisk': {
        const staleDays = Number(q.params.staleDays ?? 14);
        const cutoff = new Date(Date.now() - staleDays * 86400000);
        const deals = await prisma.deal.findMany({
          where: { orgId, trashedAt: null, updatedAt: { lt: cutoff }, NOT: { stage: { contains: 'won', mode: 'insensitive' } } },
          orderBy: { updatedAt: 'asc' },
          take: 50,
        });
        const data = deals.map((d) => ({
          id: d.id, name: d.name, stage: d.stage, amount: d.amount,
          daysStale: Math.floor((Date.now() - d.updatedAt.getTime()) / 86400000),
        }));
        return { data, asOf };
      }
      case 'salesintel.forecast.period': {
        const deals = await prisma.deal.findMany({
          where: { orgId, trashedAt: null },
          select: { stage: true, amount: true },
        });
        const byStage: Record<string, { count: number; amount: number }> = {};
        for (const d of deals) {
          const s = (byStage[d.stage] ??= { count: 0, amount: 0 });
          s.count += 1;
          s.amount += d.amount ? Number(d.amount) : 0;
        }
        return { data: byStage, asOf };
      }
      case 'salesintel.commission.myEarnings': {
        // SENSITIVE category: only the subject (+ chain + Owner) may read.
        const perm = await effectivePermission(q.ctx, { type: 'commission', ownerId: userId, sensitive: true }, 'read');
        if (!perm.allow) return { data: { error: `permission denied: ${perm.reason}` }, asOf };
        const wonDeals = await prisma.deal.findMany({
          where: {
            orgId, trashedAt: null, stage: { contains: 'won', mode: 'insensitive' },
            OR: [{ ownerId: userId }, { ownerId: null }], // dev: unowned attributed to the asker
          },
          select: { id: true, name: true, amount: true },
        });
        const lines = wonDeals.map((d) => ({
          dealId: d.id, name: d.name, closedAmount: d.amount ? Number(d.amount) : 0,
          rate: SalesIntelAdminAgent.DEFAULT_RATE,
          amount: (d.amount ? Number(d.amount) : 0) * SalesIntelAdminAgent.DEFAULT_RATE,
        }));
        const total = lines.reduce((s, l) => s + l.amount, 0);
        return { data: { lines, total, note: 'default 10% rate; RevOps comp plan not yet configured' }, asOf };
      }
      default:
        return super.handleQuery(q);
    }
  }

  async onEvent(e: OsrevEvent): Promise<void> {
    if (e.type === 'deal.closed') {
      console.log(`[salesintel-admin] deal.closed -> recompute forecast + commission`);
    }
  }
}
