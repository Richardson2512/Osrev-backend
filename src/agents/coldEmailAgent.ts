import { BaseAgent } from './BaseAgent';
import { prisma } from '../db/client';
import { Query, QueryResult } from './types';

/**
 * Cold-email agent (agents-detail.md §D2) - individual worker under the Outreach
 * Admin. Promoted from the v0 dispatcher: the send pipeline (mailbox rotation,
 * suppression, threading) runs in the monitor process; here it answers
 * pending-step / sequence-state reads and subscribes to outreach.enroll. This is
 * also where the Flow-B step rewrite (Kimi) will generate the not-yet-sent step.
 */
export class ColdEmailAgent extends BaseAgent {
  id = 'cold-email-agent';
  domain = 'outreach' as const;
  tier = 'individual' as const;
  mode = 'enforce' as const;

  capabilities = ['outreach.email.pendingSteps'];
  subscriptions = ['outreach.enroll'];

  specs = {
    'outreach.email.pendingSteps': {
      description: 'Enrollments with a step due to send now or soon (status ACTIVE, nextActionAt).',
      parameters: { type: 'object', properties: { withinHours: { type: 'number' } } },
    },
  };

  async handleQuery(q: Query): Promise<QueryResult> {
    const { orgId } = q.ctx;
    const asOf = new Date().toISOString();
    if (q.capability === 'outreach.email.pendingSteps') {
      const until = new Date(Date.now() + Number(q.params.withinHours ?? 24) * 3600 * 1000);
      const data = await prisma.campaignEnrollment.findMany({
        where: { orgId, status: 'ACTIVE', nextActionAt: { lte: until } },
        orderBy: { nextActionAt: 'asc' },
        take: 100,
      });
      return { data, asOf };
    }
    return super.handleQuery(q);
  }
}
