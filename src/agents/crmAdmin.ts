import { BaseAgent } from './BaseAgent';
import { prisma } from '../db/client';
import { writeAudit, logActivity } from '../lib/audit';
import { effectivePermission, filterReadable } from '../lib/access';
import { AuditAction, ActorType, ActivityType } from '@prisma/client';
import { Command, CommandResult, OsrevEvent, Query, QueryResult } from './types';

/**
 * CRM Admin agent - the system of record's single writer (agents-detail.md §E).
 * Every other domain requests reads/changes through here; this is where
 * effectivePermission will be resolved (access-control.md). Reads are typed,
 * permission-scoped queries - never free text-to-SQL. Writes are audited and
 * emit `crm.record.updated` so interested Admins (Outreach Flow B, Sales-Intel,
 * Ads) can react.
 *
 * NOTE (access seam): ctx.{orgId,userId,via} is threaded through every call.
 * Today the dev org is single-user, so reads are org-scoped only; the
 * effectivePermission filter (seniority + DomainRole + gates + sensitive
 * categories) plugs in here next, against the same ctx - no signature change.
 */
export class CrmAdminAgent extends BaseAgent {
  id = 'crm-admin';
  domain = 'crm' as const;
  tier = 'admin' as const;
  mode = 'enforce' as const;

  capabilities = [
    'crm.contact.get',
    'crm.contact.search',
    'crm.account.get',
    'crm.account.contacts',
    'crm.account.deals',
    'crm.deal.get',
    'crm.pipeline.view',
    'crm.activity.timeline',
  ];
  actions = ['crm.contact.update', 'crm.activity.append'];
  subscriptions = ['enrichment.contact.changed'];

  specs = {
    'crm.contact.get': {
      description: 'Get one contact by its id.',
      parameters: {
        type: 'object',
        properties: { contactId: { type: 'string' } },
        required: ['contactId'],
      },
    },
    'crm.contact.search': {
      description: 'Search contacts by name or email fragment; returns matching contacts.',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string', description: 'name or email fragment' },
          limit: { type: 'number', description: 'max results (default 25)' },
        },
      },
    },
    'crm.account.get': {
      description: 'Get one account (company) by its id.',
      parameters: {
        type: 'object',
        properties: { accountId: { type: 'string' } },
        required: ['accountId'],
      },
    },
    'crm.account.contacts': {
      description: 'List the contacts (people) at an account.',
      parameters: { type: 'object', properties: { accountId: { type: 'string' } }, required: ['accountId'] },
    },
    'crm.account.deals': {
      description: 'List the deals for an account.',
      parameters: { type: 'object', properties: { accountId: { type: 'string' } }, required: ['accountId'] },
    },
    'crm.deal.get': {
      description: 'Get one deal by its id.',
      parameters: { type: 'object', properties: { dealId: { type: 'string' } }, required: ['dealId'] },
    },
    'crm.pipeline.view': {
      description: 'Get all open deals grouped by stage (the pipeline).',
      parameters: { type: 'object', properties: {} },
    },
    'crm.activity.timeline': {
      description: 'Get recent activity (timeline) for a contact, account, or deal.',
      parameters: {
        type: 'object',
        properties: {
          contactId: { type: 'string' },
          accountId: { type: 'string' },
          dealId: { type: 'string' },
        },
      },
    },
  };

  async handleQuery(q: Query): Promise<QueryResult> {
    const { orgId } = q.ctx;
    const asOf = new Date().toISOString();

    switch (q.capability) {
      case 'crm.contact.get': {
        const c = await prisma.contact.findFirst({
          where: { id: q.params.contactId, orgId, trashedAt: null },
        });
        if (!c) return { data: null, asOf };
        const perm = await effectivePermission(q.ctx, { type: 'Contact', id: c.id, ownerId: c.ownerId }, 'read');
        return { data: perm.allow ? c : null, asOf };
      }
      case 'crm.contact.search': {
        const term = String(q.params.q ?? '').trim();
        const rows = await prisma.contact.findMany({
          where: {
            orgId,
            trashedAt: null,
            ...(term
              ? {
                  OR: [
                    { firstName: { contains: term, mode: 'insensitive' } },
                    { lastName: { contains: term, mode: 'insensitive' } },
                    { email: { contains: term, mode: 'insensitive' } },
                  ],
                }
              : {}),
          },
          take: Math.min(Number(q.params.limit ?? 25), 100),
          orderBy: { updatedAt: 'desc' },
        });
        const data = await filterReadable(q.ctx, 'Contact', rows);
        return { data, asOf };
      }
      case 'crm.account.get': {
        const a = await prisma.account.findFirst({
          where: { id: q.params.accountId, orgId, trashedAt: null },
        });
        if (!a) return { data: null, asOf };
        const perm = await effectivePermission(q.ctx, { type: 'Account', id: a.id, ownerId: a.ownerId }, 'read');
        return { data: perm.allow ? a : null, asOf };
      }
      case 'crm.account.contacts': {
        const rows = await prisma.contact.findMany({
          where: { orgId, accountId: q.params.accountId, trashedAt: null },
          orderBy: { leadScore: 'desc' },
          take: 200,
        });
        return { data: await filterReadable(q.ctx, 'Contact', rows), asOf };
      }
      case 'crm.account.deals': {
        const rows = await prisma.deal.findMany({
          where: { orgId, accountId: q.params.accountId, trashedAt: null },
          orderBy: { updatedAt: 'desc' },
        });
        return { data: await filterReadable(q.ctx, 'Deal', rows), asOf };
      }
      case 'crm.deal.get': {
        const d = await prisma.deal.findFirst({ where: { id: q.params.dealId, orgId, trashedAt: null } });
        if (!d) return { data: null, asOf };
        const perm = await effectivePermission(q.ctx, { type: 'Deal', id: d.id, ownerId: d.ownerId }, 'read');
        return { data: perm.allow ? d : null, asOf };
      }
      case 'crm.pipeline.view': {
        const deals = await filterReadable(
          q.ctx,
          'Deal',
          await prisma.deal.findMany({ where: { orgId, trashedAt: null }, orderBy: { updatedAt: 'desc' } }),
        );
        const byStage: Record<string, any[]> = {};
        for (const d of deals) (byStage[d.stage] ??= []).push(d);
        return { data: byStage, asOf };
      }
      case 'crm.activity.timeline': {
        const { contactId, accountId, dealId } = q.params;
        const data = await prisma.activity.findMany({
          where: {
            orgId,
            ...(contactId ? { contactId } : {}),
            ...(accountId ? { accountId } : {}),
            ...(dealId ? { dealId } : {}),
          },
          orderBy: { occurredAt: 'desc' },
          take: 100,
        });
        return { data, asOf };
      }
      default:
        return super.handleQuery(q);
    }
  }

  async handleCommand(c: Command): Promise<CommandResult> {
    const { orgId, userId, via } = c.ctx;
    const actorType = via && via !== 'user' ? ActorType.AGENT : ActorType.USER;
    const actorId = via && via !== 'user' ? via : userId;

    switch (c.action) {
      case 'crm.contact.update': {
        const { id, fields } = c.params;
        const before = await prisma.contact.findFirst({ where: { id, orgId } });
        if (!before) return { ok: false, error: 'contact not found' };
        const perm = await effectivePermission(c.ctx, { type: 'Contact', id, ownerId: before.ownerId, domain: 'crm' }, 'update');
        if (!perm.allow) return { ok: false, error: `permission denied: ${perm.reason}` };
        const after = await prisma.contact.update({ where: { id }, data: fields });
        await writeAudit({
          orgId,
          entityType: 'Contact',
          entityId: id,
          action: AuditAction.UPDATE,
          actorType,
          actorId,
          before: before as any,
          after: after as any,
        });
        await this.emit('crm.record.updated', { entityType: 'Contact', id });
        return { ok: true, effect: { id } };
      }
      case 'crm.activity.append': {
        const { contactId, accountId, dealId, type, source, subject, body, metadata } = c.params;
        await logActivity({
          orgId,
          contactId,
          accountId,
          dealId,
          type: (type as ActivityType) ?? ActivityType.NOTE,
          source,
          subject,
          body,
          metadata,
        });
        await this.emit('activity.appended', { contactId, accountId, dealId, type });
        return { ok: true };
      }
      default:
        return super.handleCommand(c);
    }
  }

  /** Flow A: an enrichment change is reflected as the canonical record-updated event. */
  async onEvent(e: OsrevEvent): Promise<void> {
    if (e.type === 'enrichment.contact.changed') {
      await this.emit('crm.record.updated', { entityType: 'Contact', id: e.payload?.contactId });
    }
  }
}
