import { BaseAgent } from './BaseAgent';
import { prisma } from '../db/client';
import { Query, QueryResult } from './types';

/**
 * Enrichment agent (agents-detail.md §D1) - individual worker under the Outreach
 * Admin. Promoted from the v0 enrichment monitor: it owns "what is missing /
 * stale" reads here in the runtime; the continuous CDC poll + waterfall fill
 * keeps running in the monitor process and emits enrichment.contact.changed
 * (the CRM Admin reflects it). Read capabilities are callable by its Admin.
 */
export class EnrichmentAgent extends BaseAgent {
  id = 'enrichment-agent';
  domain = 'outreach' as const;
  tier = 'individual' as const;
  mode = 'enforce' as const;

  capabilities = ['outreach.enrich.gaps'];
  subscriptions = ['crm.contact.added'];

  specs = {
    'outreach.enrich.gaps': {
      description: 'Contacts missing key enrichment fields (email/title), candidates for the waterfall.',
      parameters: { type: 'object', properties: { limit: { type: 'number' } } },
    },
  };

  async handleQuery(q: Query): Promise<QueryResult> {
    const { orgId } = q.ctx;
    const asOf = new Date().toISOString();
    if (q.capability === 'outreach.enrich.gaps') {
      const data = await prisma.contact.findMany({
        where: { orgId, trashedAt: null, OR: [{ email: null }, { title: null }] },
        select: { id: true, firstName: true, lastName: true, email: true, title: true },
        take: Math.min(Number(q.params.limit ?? 50), 200),
        orderBy: { updatedAt: 'desc' },
      });
      return { data, asOf };
    }
    return super.handleQuery(q);
  }
}
