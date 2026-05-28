import { BaseAgent } from './BaseAgent';
import { OsrevEvent, Query, QueryResult } from './types';

/**
 * Ads Admin (agents-detail.md §C) - spend -> revenue closed loop. Campaign
 * monitor / attribution / budget-optimization individual agents sit beneath it.
 * The ad-platform providers (Google/Meta/LinkedIn) are BYOK and wired at the end
 * with the other env vars; until then these capabilities answer with a clear
 * "not connected" shape rather than fabricated numbers.
 */
export class AdsAdminAgent extends BaseAgent {
  id = 'ads-admin';
  domain = 'ads' as const;
  tier = 'admin' as const;
  mode = 'observe' as const;

  capabilities = ['ads.spend.summary', 'ads.attribution.roasByChannel', 'ads.campaigns.performance'];
  subscriptions = ['deal.closed', 'lead.captured'];

  specs = {
    'ads.spend.summary': {
      description: 'Ad spend by channel for a window (requires a connected ad platform).',
      parameters: { type: 'object', properties: { window: { type: 'string' } } },
    },
    'ads.attribution.roasByChannel': {
      description: 'Revenue-attributed ROAS by channel (requires connected platforms + closed deals).',
      parameters: { type: 'object', properties: { window: { type: 'string' } } },
    },
    'ads.campaigns.performance': {
      description: 'Per-campaign ad performance (impressions/clicks/conversions/spend).',
      parameters: { type: 'object', properties: {} },
    },
  };

  private notConnected() {
    return { connected: false, note: 'No ad platform connected yet. Connect Google/Meta/LinkedIn Ads (BYOK) to populate.', rows: [] };
  }

  async handleQuery(q: Query): Promise<QueryResult> {
    const asOf = new Date().toISOString();
    // All three are provider-backed; uniform not-connected response until BYOK keys exist.
    if (this.capabilities.includes(q.capability)) {
      return { data: this.notConnected(), asOf };
    }
    return super.handleQuery(q);
  }

  async onEvent(e: OsrevEvent): Promise<void> {
    if (e.type === 'deal.closed') {
      console.log('[ads-admin] deal.closed -> upload offline conversion (when platform connected)');
    }
  }
}
