import { Router } from 'express';
import { prisma } from '../db/client';
import { ActivityType } from '@prisma/client';
import { ask as kimiAsk } from '../agents/buddy';
import { isKimiConfigured } from '../services/kimiClient';

// The Buddy. When Kimi K2 is configured it runs the agent-swarm orchestrator
// (agents/buddy.ts): plan -> call Admin-agent capabilities via the registry ->
// consolidate. Without a model key it falls back to the v0 intent matcher over
// live CRM data, so the endpoint always answers. UI contract is unchanged:
// { message } -> { answer, items? }.
export const buddy = Router();

function contactItem(c: any) {
  return {
    id: c.id,
    name: [c.firstName, c.lastName].filter(Boolean).join(' ') || c.email || 'Contact',
    sub: c.title || c.email || '',
    stage: c.lifecycleStage,
  };
}

buddy.post('/ask', async (req, res) => {
  const message = String(req.body?.message ?? '').trim();
  if (!message) {
    return res.json({ answer: 'Ask me anything about your revenue. Try “what changed today”, “who replied”, “show cold contacts”, or “find Maria”.' });
  }

  // Kimi swarm orchestrator first; fall back to the v0 matcher on any failure.
  if (isKimiConfigured()) {
    try {
      const reply = await kimiAsk(message, { orgId: req.orgId, userId: req.userId, via: 'user' });
      return res.json({ answer: reply.answer, items: reply.items });
    } catch (e) {
      console.error('[buddy] kimi orchestrator failed, falling back:', e);
    }
  }

  return res.json(await fallbackAsk(message, req.orgId));
});

/** v0 intent matcher over live CRM data - the no-LLM fallback. */
async function fallbackAsk(message: string, orgId: string): Promise<{ answer: string; items?: any[] }> {
  const m = message.toLowerCase();
  const dayAgo = new Date(Date.now() - 24 * 3600 * 1000);

  if (/(new|chang|today|catch.?up|brief|summar|happening|going on)/.test(m)) {
    const acts = await prisma.activity.findMany({ where: { orgId, occurredAt: { gte: dayAgo } } });
    const by: Record<string, number> = {};
    for (const a of acts) by[a.type] = (by[a.type] || 0) + 1;
    const parts: string[] = [];
    const enr = (by['ENRICHED'] || 0) + (by['IMPORTED'] || 0);
    const rep = (by['EMAIL_REPLIED'] || 0) + (by['LINKEDIN_REPLIED'] || 0);
    const upd = (by['MANUAL_EDIT'] || 0) + (by['STAGE_CHANGE'] || 0);
    if (enr) parts.push(`${enr} contact${enr === 1 ? '' : 's'} enriched`);
    if (rep) parts.push(`${rep} repl${rep === 1 ? 'y' : 'ies'}`);
    if (by['CAMPAIGN_ENROLLED']) parts.push(`${by['CAMPAIGN_ENROLLED']} enrolled in outreach`);
    if (by['TRASHED']) parts.push(`${by['TRASHED']} moved to trash`);
    if (upd) parts.push(`${upd} manual update${upd === 1 ? '' : 's'}`);
    return {
      answer: parts.length
        ? `In the last 24 hours: ${parts.join(', ')}.`
        : 'Quiet over the last 24 hours. Import some contacts and the enrichment agent will get to work.',
    };
  }

  if (/repl/.test(m)) {
    const acts = await prisma.activity.findMany({
      where: { orgId, type: { in: [ActivityType.EMAIL_REPLIED, ActivityType.LINKEDIN_REPLIED] } },
      orderBy: { occurredAt: 'desc' }, take: 12, include: { contact: true },
    });
    const items = acts.filter((a) => a.contact && !a.contact.trashedAt).map((a) => contactItem(a.contact));
    return { answer: items.length ? `${items.length} recent repl${items.length === 1 ? 'y' : 'ies'} - here's who:` : 'No replies logged yet.', items };
  }

  if (/cold|stale|quiet|silent|gone dark|at risk/.test(m)) {
    const cutoff = new Date(Date.now() - 7 * 86400000);
    const items = await prisma.contact.findMany({
      where: { orgId, trashedAt: null, updatedAt: { lt: cutoff }, lifecycleStage: { not: 'CUSTOMER' } },
      take: 12, orderBy: { updatedAt: 'asc' },
    });
    return { answer: items.length ? `${items.length} contact${items.length === 1 ? ' has' : 's have'} gone quiet (no update in 7+ days):` : 'Nothing has gone cold - everything has recent activity.', items: items.map(contactItem) };
  }

  if (/how many|count|total|pipeline|overview/.test(m)) {
    const [contacts, accounts, deals] = await Promise.all([
      prisma.contact.count({ where: { orgId, trashedAt: null } }),
      prisma.account.count({ where: { orgId, trashedAt: null } }),
      prisma.deal.count({ where: { orgId, trashedAt: null } }),
    ]);
    return { answer: `You have ${contacts} contacts, ${accounts} accounts, and ${deals} deals.` };
  }

  const f = m.match(/(?:find|search|show me|show|look up|who is|where is)\s+(.+)/);
  const term = f ? f[1].replace(/[?.!]/g, '').trim() : null;
  if (term) {
    const items = await prisma.contact.findMany({
      where: {
        orgId, trashedAt: null,
        OR: [
          { firstName: { contains: term, mode: 'insensitive' } },
          { lastName: { contains: term, mode: 'insensitive' } },
          { email: { contains: term, mode: 'insensitive' } },
          { title: { contains: term, mode: 'insensitive' } },
        ],
      },
      take: 12,
    });
    return { answer: items.length ? `Found ${items.length} match${items.length === 1 ? '' : 'es'} for “${term}”:` : `No contacts match “${term}”.`, items: items.map(contactItem) };
  }

  return {
    answer: "I'm the Osrev buddy. Set KIMI_API_KEY to switch on full agent-swarm reasoning. For now I reason over your live CRM data - try “what changed today”, “who replied”, “show cold contacts”, “how many deals”, or “find <name>”.",
  };
}
