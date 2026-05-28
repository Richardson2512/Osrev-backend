import { prisma } from '../db/client';
import { VisitorTier, InboundSource } from '@prisma/client';
import { publishEvent } from '../lib/events';
import { captureLead } from './inbound';

/**
 * B4. Visitor de-anonymization (agents-detail.md §B4). First-party pixel ingest
 * plus a COST-TIERED resolution waterfall, cheap-first, stop at first resolution,
 * dedup so a visitorId is never paid for twice:
 *
 *   Tier 1  first-party / deterministic  (BUILT, ~free)  - self-id + email-click stitch
 *   Tier 3  reverse-IP -> company        (BUILT, cheap)  - the everyday + EU default
 *   Tier 2  contact-level person de-anon (BYOK, opt-in)  - gated by ICP-fit + intent + budget
 *
 * Principle: build the pixel + ingest + resolution; BUY the identity graph behind
 * a swappable provider interface. Tier 2/3 vendors plug in here; no key = disabled,
 * so the engine runs end to end locally with the built-in Tier-3 stub.
 */

const E = (k: string, d: number) => Number(process.env[k] ?? d);
const VCFG = {
  intentPricingPts: E('VISITOR_INTENT_PRICING', 40),
  intentRepeatPts: E('VISITOR_INTENT_REPEAT', 25),
  intentDwellPts: E('VISITOR_INTENT_DWELL', 20), // awarded once dwell crosses the threshold
  intentDwellSec: E('VISITOR_INTENT_DWELL_SEC', 60),
  gateFit: E('VISITOR_GATE_FIT', 50), // Tier-2 fires only above this company-fit
  gateIntent: E('VISITOR_GATE_INTENT', 50),
  tier2DailyCap: E('VISITOR_TIER2_DAILY_CAP', 50),
};
const HIGH_INTENT_PATH = /pricing|demo|book|contact|trial|signup|sign-up|buy|checkout/i;

// ---- provider interfaces (BYOK, swappable) -----------------------------------

export interface CompanyResolution { name?: string; domain?: string; confidence: number; provider: string; region?: string }
export interface PersonResolution { fullName?: string; workEmail?: string; linkedinUrl?: string; company?: string; domain?: string; confidence: number; provider: string }

/** Tier 3: reverse-IP -> company. BUILD on a cheap provider (IPinfo-class). */
export interface IpCompanyProvider { name: string; resolve(ip: string): Promise<CompanyResolution | null> }
/** Tier 2: identity-graph person de-anon. BYOK (RB2B / Vector / Warmly / Clearbit-class). */
export interface PersonProvider { name: string; resolve(input: { ip?: string; visitorId: string; companyDomain?: string }): Promise<PersonResolution | null> }

// Built-in Tier-3 stub: deterministic, offline. Resolves a "company" from private/
// known IPs only so local + tests are reproducible; a real IpCompanyProvider
// (IPinfo etc.) swaps in by setting ipCompanyProvider below. Public-range IPs
// without a provider return null (unresolved), exactly like production would.
const stubIpCompany: IpCompanyProvider = {
  name: 'stub',
  async resolve(ip: string) {
    const seed = (process.env.VISITOR_STUB_IP_MAP || '').split(',').map((s) => s.trim()).filter(Boolean);
    const map = new Map(seed.map((pair) => pair.split('=') as [string, string])); // "ip=domain"
    const domain = map.get(ip);
    if (!domain) return null;
    return { domain, name: domain.split('.')[0].replace(/^\w/, (m) => m.toUpperCase()), confidence: 0.6, provider: 'stub' };
  },
};

// Swap points. Real providers (BYOK) are injected here at boot; null Tier-2 = opt-out.
export let ipCompanyProvider: IpCompanyProvider = stubIpCompany;
export let personProvider: PersonProvider | null = null;
export function setIpCompanyProvider(p: IpCompanyProvider) { ipCompanyProvider = p; }
export function setPersonProvider(p: PersonProvider | null) { personProvider = p; }
const EU_REGIONS = new Set((process.env.VISITOR_EU_REGIONS || 'EU,DE,FR,ES,IT,NL,IE,SE,PL,BE,AT,DK,FI,PT,GR,CZ,RO,HU').split(','));

// ---- ingest + waterfall -------------------------------------------------------

export interface VisitorHit {
  visitorId: string; path: string; referrer?: string; utm?: any; dwellSec?: number;
  ip?: string; region?: string; contactBindToken?: string; // email-click stitch token (EmailMessage.trackToken)
}

/** Recompute a visitor's intent rollup from its recent events. */
async function computeIntent(orgId: string, visitorRef: string): Promise<number> {
  const events = await prisma.visitorEvent.findMany({ where: { orgId, visitorRef }, orderBy: { createdAt: 'desc' }, take: 50 });
  let score = 0;
  if (events.some((e) => HIGH_INTENT_PATH.test(e.path))) score += VCFG.intentPricingPts;
  const days = new Set(events.map((e) => e.createdAt.toISOString().slice(0, 10)));
  if (days.size > 1) score += VCFG.intentRepeatPts;
  if (events.reduce((s, e) => s + e.dwellSec, 0) >= VCFG.intentDwellSec) score += VCFG.intentDwellPts;
  return Math.min(100, score);
}

/**
 * Ingest one pixel hit and run the waterfall. Returns the visitor row.
 * Tier 1 (email-click stitch / known cookie) binds visitor<->contact for free;
 * Tier 3 resolves the company; Tier 2 fires only behind the fit+intent+region+budget gate.
 */
export async function ingestVisitorHit(orgId: string, hit: VisitorHit) {
  const now = new Date();
  let v = await prisma.visitor.findUnique({ where: { orgId_visitorId: { orgId, visitorId: hit.visitorId } } });
  v = v
    ? await prisma.visitor.update({ where: { id: v.id }, data: { lastSeenAt: now, pageCount: { increment: 1 }, lastPath: hit.path, region: hit.region ?? v.region } })
    : await prisma.visitor.create({ data: { orgId, visitorId: hit.visitorId, pageCount: 1, lastPath: hit.path, region: hit.region } });
  await prisma.visitorEvent.create({ data: { orgId, visitorRef: v.id, path: hit.path, referrer: hit.referrer, utm: hit.utm ?? undefined, dwellSec: hit.dwellSec ?? 0, ip: hit.ip } });

  const intentScore = await computeIntent(orgId, v.id);
  v = await prisma.visitor.update({ where: { id: v.id }, data: { intentScore } });
  await publishEvent('visitor.seen', 'inbound', 'visitor-deanon', { visitorId: hit.visitorId, path: hit.path });

  // --- Tier 1: deterministic first-party (email-click stitch) ---
  if (hit.contactBindToken && !v.resolvedContactId) {
    const msg = await prisma.emailMessage.findUnique({ where: { trackToken: hit.contactBindToken } });
    if (msg?.contactId && msg.orgId === orgId) {
      const contact = await prisma.contact.findUnique({ where: { id: msg.contactId } });
      v = await prisma.visitor.update({
        where: { id: v.id },
        data: { tier: VisitorTier.FIRST_PARTY, confidence: 1.0, source: 'email_click', resolvedContactId: contact?.id ?? null, resolvedAccountId: contact?.accountId ?? null, identifiedAt: now },
      });
      await publishEvent('visitor.identified', 'inbound', 'visitor-deanon', { visitorId: hit.visitorId, tier: 'first_party', contactId: contact?.id });
      return v;
    }
  }

  // --- Tier 3: reverse-IP -> company (cheap; the everyday + EU default) ---
  if (!v.companyDomain && hit.ip) {
    const company = await ipCompanyProvider.resolve(hit.ip);
    if (company?.domain) {
      const acct = await captureLead(orgId, { company: company.name, domain: company.domain, source: InboundSource.WEB_VISITOR, region: hit.region });
      v = await prisma.visitor.update({
        where: { id: v.id },
        data: { tier: VisitorTier.IP_COMPANY, confidence: company.confidence, source: company.provider, companyName: company.name, companyDomain: company.domain, resolvedAccountId: acct.accountId, identifiedAt: now },
      });
      await publishEvent('visitor.identified', 'inbound', 'visitor-deanon', { visitorId: hit.visitorId, tier: 'ip_company', accountId: acct.accountId });
    }
  }

  // --- Tier 2: person-level (BYOK, opt-in, gated) ---
  const companyFit = v.companyDomain ? 60 : 0; // company resolved -> fit proxy; real ICP fit can refine
  const gated = companyFit >= VCFG.gateFit && intentScore >= VCFG.gateIntent;
  const euBlocked = !!hit.region && EU_REGIONS.has(hit.region);
  if (personProvider && gated && !euBlocked && !v.tier2Charged && !v.resolvedContactId) {
    const spentToday = await prisma.visitor.count({ where: { orgId, tier2Charged: true, identifiedAt: { gte: new Date(new Date().toDateString()) } } });
    if (spentToday >= VCFG.tier2DailyCap) {
      await publishEvent('visitor.budgetExhausted', 'inbound', 'visitor-deanon', { visitorId: hit.visitorId, cap: VCFG.tier2DailyCap });
    } else {
      const person = await personProvider.resolve({ ip: hit.ip, visitorId: hit.visitorId, companyDomain: v.companyDomain || undefined });
      if (person?.workEmail) {
        const res = await captureLead(orgId, { email: person.workEmail, fullName: person.fullName, company: person.company || v.companyName || undefined, domain: person.domain || v.companyDomain || undefined, source: InboundSource.WEB_VISITOR, visitorId: hit.visitorId, region: hit.region });
        v = await prisma.visitor.update({
          where: { id: v.id },
          data: { tier: VisitorTier.CONTACT_PERSON, confidence: person.confidence, source: person.provider, resolvedContactId: res.contactId, tier2Charged: true, identifiedAt: now },
        });
        await publishEvent('visitor.identified', 'inbound', 'visitor-deanon', { visitorId: hit.visitorId, tier: 'contact_person', contactId: res.contactId });
      } else {
        await prisma.visitor.update({ where: { id: v.id }, data: { tier2Charged: true } });
      }
    }
  }
  return v;
}
