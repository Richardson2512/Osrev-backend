import { BaseAgent } from './BaseAgent';
import { prisma } from '../db/client';
import { effectivePermission, filterReadable } from '../lib/access';
import { Command, CommandResult, Query, QueryResult } from './types';

/**
 * Contracts Admin (agents-detail.md §F) - contract lifecycle + e-sign tracking.
 * Contracts are a SENSITIVE category: reads gated to the deal team + Legal +
 * chain + Owner (effectivePermission sensitive=true). generate/send are SUGGEST
 * (human commitment) - executed directly until the approval flow wraps them;
 * the signed -> closed-won update is the mechanical ENFORCE step (emits
 * contract.signed for Sales-Intel forecast + Ads attribution + Outreach stop).
 */
export class ContractsAdminAgent extends BaseAgent {
  id = 'contracts-admin';
  domain = 'contracts' as const;
  tier = 'admin' as const;
  mode = 'suggest' as const;

  capabilities = ['contracts.list', 'contracts.status', 'contracts.awaitingSignature'];
  actions = ['contracts.generate', 'contracts.proposeSend', 'contracts.send', 'contracts.markSigned'];
  subscriptions = ['deal.updated'];

  specs = {
    'contracts.list': {
      description: 'List contracts (sensitive). Optional status filter.',
      parameters: { type: 'object', properties: { status: { type: 'string' } } },
    },
    'contracts.status': {
      description: 'Status of a contract by id, or contracts for a deal.',
      parameters: { type: 'object', properties: { contractId: { type: 'string' }, dealId: { type: 'string' } } },
    },
    'contracts.awaitingSignature': {
      description: 'Contracts that are SENT/VIEWED and awaiting signature.',
      parameters: { type: 'object', properties: {} },
    },
  };

  async handleQuery(q: Query): Promise<QueryResult> {
    const { orgId } = q.ctx;
    const asOf = new Date().toISOString();
    switch (q.capability) {
      case 'contracts.list': {
        const rows = await prisma.contract.findMany({
          where: { orgId, ...(q.params.status ? { status: q.params.status } : {}) },
          orderBy: { updatedAt: 'desc' }, take: 100,
        });
        return { data: await filterReadable(q.ctx, 'Contract', rows, { sensitive: true }), asOf };
      }
      case 'contracts.status': {
        const { contractId, dealId, accountId } = q.params;
        const rows = await prisma.contract.findMany({
          where: { orgId, ...(contractId ? { id: contractId } : {}), ...(dealId ? { dealId } : {}), ...(accountId ? { accountId } : {}) },
          orderBy: { updatedAt: 'desc' },
        });
        return { data: await filterReadable(q.ctx, 'Contract', rows, { sensitive: true }), asOf };
      }
      case 'contracts.awaitingSignature': {
        const rows = await prisma.contract.findMany({
          where: { orgId, status: { in: ['SENT', 'VIEWED'] } },
          orderBy: { sentAt: 'asc' }, take: 100,
        });
        return { data: await filterReadable(q.ctx, 'Contract', rows, { sensitive: true }), asOf };
      }
      default:
        return super.handleQuery(q);
    }
  }

  async handleCommand(c: Command): Promise<CommandResult> {
    const { orgId, userId } = c.ctx;
    switch (c.action) {
      case 'contracts.generate': {
        const { dealId, accountId, title, value } = c.params;
        const row = await prisma.contract.create({
          data: { orgId, dealId, accountId, ownerId: userId, title: title ?? 'Contract', value, status: 'DRAFT' },
        });
        await this.emit('contract.generated', { id: row.id, dealId });
        return { ok: true, effect: { id: row.id } };
      }
      case 'contracts.proposeSend': {
        // SUGGEST: sending a contract is a human commitment - propose, don't send.
        const { contractId } = c.params;
        const row = await prisma.contract.findFirst({ where: { id: contractId, orgId } });
        if (!row) return { ok: false, error: 'contract not found' };
        const pid = await this.propose('contracts.send', { contractId }, {
          orgId,
          rationale: `Deal at closing - send "${row.title}" for signature?`,
          preview: `Send contract ${row.title} (${row.status})`,
        });
        return { ok: true, effect: { proposalId: pid } };
      }
      case 'contracts.send': {
        const { contractId } = c.params;
        const row = await prisma.contract.findFirst({ where: { id: contractId, orgId } });
        if (!row) return { ok: false, error: 'contract not found' };
        await prisma.contract.update({ where: { id: contractId }, data: { status: 'SENT', sentAt: new Date() } });
        await this.emit('contract.sent', { id: contractId });
        return { ok: true, effect: { id: contractId, status: 'SENT' } };
      }
      case 'contracts.markSigned': {
        const { contractId } = c.params;
        const row = await prisma.contract.findFirst({ where: { id: contractId, orgId } });
        if (!row) return { ok: false, error: 'contract not found' };
        await prisma.contract.update({ where: { id: contractId }, data: { status: 'SIGNED', signedAt: new Date() } });
        // closed-won + downstream: forecast, attribution, stop sequence
        await this.emit('contract.signed', { id: contractId, dealId: row.dealId });
        return { ok: true, effect: { id: contractId, status: 'SIGNED' } };
      }
      default:
        return super.handleCommand(c);
    }
  }
}
