import { prisma } from '../db/client';
import { ActivityType, ActorType, AuditAction, EnrichmentSource, LifecycleStage, InboundSource, CaptureStatus } from '@prisma/client';
import { logActivity, writeAudit } from '../lib/audit';
import { postSystemMessage } from '../lib/comms';
import { publishEvent } from '../lib/events';

/**
 * Inbound domain engine (agents-detail.md §B): capture -> qualify -> route.
 *   B1 captureLead  - normalize + identity-resolve every inbound entry point into
 *                     the CRM (create/merge; never overwrite on conflict).
 *   B2 qualifyLead  - explainable ICP + intent scoring -> leadScore + lifecycle + priority.
 *   B3 routeLead    - weighted, explainable allocation under a speed-to-lead SLA.
 * Contact stays the single source of truth (CRM single-writer); CapturedLead +
 * RoutingDecision are the audit/explainability records. No external keys.
 */

const E = (k: string, d: number) => Number(process.env[k] ?? d);
const FREE_EMAIL = new Set([
  'gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'aol.com',
  'proton.me', 'protonmail.com', 'gmx.com', 'live.com', 'msn.com', 'mail.com',
]);
// Seniority keywords -> ICP weight. Higher = closer to economic buyer.
const TITLE_WEIGHTS: [RegExp, number][] = [
  [/\b(founder|ceo|cto|coo|cfo|cmo|cro|owner|president|partner)\b/i, 100],
  [/\b(vp|vice president|head of|chief)\b/i, 85],
  [/\b(director|principal)\b/i, 70],
  [/\b(manager|lead)\b/i, 50],
  [/\b(senior|sr\.?)\b/i, 35],
];
// Source -> baseline intent weight (demo/ad = high purchase intent; subscribe = low).
const SOURCE_INTENT: Record<InboundSource, number> = {
  DEMO_REQUEST: 90, AD_CONVERSION: 70, CHAT: 60, INBOUND_EMAIL: 55,
  WEB_VISITOR: 45, CONTENT: 35, FORM: 40, OTHER: 25,
};

const CFG = {
  // qualification blend + stage thresholds (0-100)
  wIcp: E('INBOUND_W_ICP', 0.6), wIntent: E('INBOUND_W_INTENT', 0.4),
  sqlAt: E('INBOUND_SQL_AT', 70), mqlAt: E('INBOUND_MQL_AT', 45),
  p1At: E('INBOUND_P1_AT', 75), p2At: E('INBOUND_P2_AT', 50),
  // routing
  slaMinutes: E('INBOUND_SLA_MINUTES', 30),
  conflictEps: E('INBOUND_CONFLICT_EPS', 0.05), // top1-top2 within this -> conflict (SUGGEST)
  wTerritory: E('INBOUND_RW_TERRITORY', 0.2), wVertical: E('INBOUND_RW_VERTICAL', 0.2),
  wCapacity: E('INBOUND_RW_CAPACITY', 0.2), wCloseRate: E('INBOUND_RW_CLOSE_RATE', 0.15),
  wRelationship: E('INBOUND_RW_RELATIONSHIP', 0.15), wFairness: E('INBOUND_RW_FAIRNESS', 0.1),
};

// ---- normalization / identity resolution -------------------------------------

export interface LeadInput {
  email?: string; fullName?: string; firstName?: string; lastName?: string;
  company?: string; domain?: string; phone?: string; title?: string;
  source?: InboundSource; utm?: any; campaignId?: string; consent?: any;
  region?: string; visitorId?: string; rawPayload?: Record<string, any>;
}

function splitName(full?: string): { firstName?: string; lastName?: string } {
  if (!full) return {};
  const parts = full.trim().split(/\s+/);
  if (parts.length === 1) return { firstName: parts[0] };
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}
const domainOf = (email?: string) => (email && email.includes('@') ? email.split('@')[1].toLowerCase() : undefined);
const isFreeEmail = (email?: string) => { const d = domainOf(email); return !!d && FREE_EMAIL.has(d); };

async function upsertAccount(orgId: string, name?: string, domain?: string) {
  if (!name && !domain) return null;
  const existing = await prisma.account.findFirst({
    where: { orgId, trashedAt: null, OR: [domain ? { domain } : undefined, name ? { name } : undefined].filter(Boolean) as any },
  });
  if (existing) {
    if (domain && !existing.domain) await prisma.account.update({ where: { id: existing.id }, data: { domain } });
    return existing;
  }
  return prisma.account.create({ data: { orgId, name: name || domain!, domain: domain || null, source: EnrichmentSource.MANUAL } });
}

// ---- B1. capture --------------------------------------------------------------

export interface CaptureResult {
  capturedLeadId: string;
  contactId: string | null;
  accountId: string | null;
  action: 'created' | 'merged' | 'merge_conflict' | 'account_only';
}

/**
 * B1: ingest one inbound lead. Identity-resolves by email against existing
 * contacts (create or non-destructive merge), upserts the account, and records a
 * CapturedLead for audit. Emits lead.captured (or lead.mergeConflict). When there
 * is no email (e.g. an IP-company visitor) it resolves the Account only.
 */
export async function captureLead(orgId: string, input: LeadInput): Promise<CaptureResult> {
  const source = input.source ?? InboundSource.FORM;
  const email = input.email?.toLowerCase().trim() || undefined;
  const name = splitName(input.fullName);
  const firstName = input.firstName ?? name.firstName;
  const lastName = input.lastName ?? name.lastName;
  const domain = input.domain?.toLowerCase().trim() || domainOf(email) || undefined;
  const acct = await upsertAccount(orgId, input.company, !isFreeEmail(email) ? domain : input.domain?.toLowerCase());

  const captured = await prisma.capturedLead.create({
    data: {
      orgId, source, email, fullName: input.fullName, company: input.company, domain,
      phone: input.phone, utm: input.utm ?? undefined, campaignId: input.campaignId,
      consent: input.consent ?? undefined, rawPayload: input.rawPayload ?? (input as any),
      resolvedAccountId: acct?.id ?? null,
    },
  });

  // No email: cannot resolve a person. Keep the account link and stop here.
  if (!email) {
    await prisma.capturedLead.update({ where: { id: captured.id }, data: { status: CaptureStatus.RESOLVED, processedAt: new Date() } });
    await publishEvent('lead.captured', 'inbound', 'inbound-capture', { capturedLeadId: captured.id, accountId: acct?.id ?? null });
    return { capturedLeadId: captured.id, contactId: null, accountId: acct?.id ?? null, action: 'account_only' };
  }

  const existing = await prisma.contact.findUnique({ where: { orgId_email: { orgId, email } } });
  const incoming: Record<string, any> = {
    firstName, lastName, title: input.title, phone: input.phone,
    accountId: acct?.id, customFields: { inboundSource: source, ...(input.utm ? { utm: input.utm } : {}) },
  };

  if (!existing) {
    const created = await prisma.contact.create({
      data: {
        orgId, email, firstName, lastName, title: input.title, phone: input.phone,
        accountId: acct?.id ?? null, source: EnrichmentSource.MANUAL,
        customFields: { inboundSource: source, capturedLeadId: captured.id, ...(input.utm ? { utm: input.utm } : {}), ...(input.visitorId ? { visitorId: input.visitorId } : {}) },
      },
    });
    await writeAudit({ orgId, entityType: 'Contact', entityId: created.id, action: AuditAction.CREATE, actorType: ActorType.AGENT, actorId: 'inbound-capture', after: created as any, reason: `Captured from ${source}` });
    await logActivity({ orgId, contactId: created.id, type: ActivityType.LEAD_CAPTURED, source: `inbound:${source.toLowerCase()}`, subject: `Lead captured from ${source.toLowerCase().replace('_', ' ')}`, metadata: { capturedLeadId: captured.id, utm: input.utm } });
    await prisma.capturedLead.update({ where: { id: captured.id }, data: { status: CaptureStatus.RESOLVED, resolvedContactId: created.id, processedAt: new Date() } });
    await publishEvent('lead.captured', 'inbound', 'inbound-capture', { capturedLeadId: captured.id, contactId: created.id });
    return { capturedLeadId: captured.id, contactId: created.id, accountId: acct?.id ?? null, action: 'created' };
  }

  // Existing contact: non-destructive merge. Fill empty fields; flag conflicts.
  const conflicts: Record<string, { existing: any; incoming: any }> = {};
  const patch: Record<string, any> = {};
  for (const f of ['firstName', 'lastName', 'title', 'phone', 'accountId'] as const) {
    const inc = incoming[f];
    if (inc === undefined || inc === null || inc === '') continue;
    const cur = (existing as any)[f];
    if (cur === null || cur === undefined || cur === '') patch[f] = inc;
    else if (String(cur) !== String(inc)) conflicts[f] = { existing: cur, incoming: inc };
  }
  patch.customFields = { ...(existing.customFields as object), inboundSource: source, lastCapturedLeadId: captured.id, ...(input.utm ? { utm: input.utm } : {}), ...(input.visitorId ? { visitorId: input.visitorId } : {}) };

  const updated = await prisma.contact.update({ where: { id: existing.id }, data: patch });
  await writeAudit({ orgId, entityType: 'Contact', entityId: existing.id, action: AuditAction.UPDATE, actorType: ActorType.AGENT, actorId: 'inbound-capture', before: existing as any, after: updated as any, reason: `Re-captured from ${source}` });
  const hasConflict = Object.keys(conflicts).length > 0;
  await logActivity({ orgId, contactId: existing.id, type: ActivityType.LEAD_CAPTURED, source: `inbound:${source.toLowerCase()}`, subject: hasConflict ? `Re-captured from ${source.toLowerCase()} (fields flagged for review)` : `Re-captured from ${source.toLowerCase()}`, metadata: { capturedLeadId: captured.id, conflicts } });
  await prisma.capturedLead.update({ where: { id: captured.id }, data: { status: hasConflict ? CaptureStatus.MERGE_CONFLICT : CaptureStatus.RESOLVED, resolvedContactId: existing.id, conflictFields: hasConflict ? conflicts : undefined, processedAt: new Date() } });
  if (hasConflict) {
    await postSystemMessage(orgId, `Re-captured ${email}: conflicting ${Object.keys(conflicts).join(', ')} flagged for review (not overwritten).`, { contactId: existing.id, authorType: 'AGENT' });
    await publishEvent('lead.mergeConflict', 'inbound', 'inbound-capture', { capturedLeadId: captured.id, contactId: existing.id, conflicts });
  } else {
    await publishEvent('lead.captured', 'inbound', 'inbound-capture', { capturedLeadId: captured.id, contactId: existing.id, merged: true });
  }
  return { capturedLeadId: captured.id, contactId: existing.id, accountId: acct?.id ?? null, action: hasConflict ? 'merge_conflict' : 'merged' };
}

// ---- B2. qualify --------------------------------------------------------------

export interface Qualification {
  icpFit: number; intentScore: number; leadScore: number;
  lifecycleStage: LifecycleStage; priority: 'p1' | 'p2' | 'p3';
  reasons: string[]; disqualifyProposed: boolean;
}

function titleWeight(title?: string): number {
  if (!title) return 0;
  for (const [re, w] of TITLE_WEIGHTS) if (re.test(title)) return w;
  return 20;
}

/**
 * B2: score a contact on ICP fit + intent, set lifecycle + priority + reasons.
 * Intent blends the captured source, a linked web-visitor's intentScore, and
 * recent engagement (email opens/clicks). Explainable: every band records a reason.
 */
export async function qualifyLead(orgId: string, contactId: string): Promise<Qualification | null> {
  const c = await prisma.contact.findFirst({ where: { id: contactId, orgId } });
  if (!c) return null;
  const cf = (c.customFields as any) || {};
  const reasons: string[] = [];

  // ICP fit
  let icp = 0;
  const tw = titleWeight(c.title || undefined);
  if (tw) { icp += tw * 0.5; reasons.push(c.title ? `Title "${c.title}" -> seniority weight ${tw}` : ''); }
  if (c.accountId) { icp += 25; reasons.push('Linked to a company account'); }
  if (c.email && !isFreeEmail(c.email)) { icp += 25; reasons.push('Business email domain'); }
  else if (c.email) reasons.push('Free email domain (weak ICP)');
  icp = Math.min(100, Math.round(icp));

  // intent
  const source: InboundSource = (cf.inboundSource as InboundSource) || InboundSource.FORM;
  let intent = SOURCE_INTENT[source] ?? 30;
  reasons.push(`Source ${source.toLowerCase().replace('_', ' ')} -> base intent ${SOURCE_INTENT[source] ?? 30}`);
  if (cf.visitorId) {
    const v = await prisma.visitor.findFirst({ where: { orgId, visitorId: cf.visitorId } });
    if (v && v.intentScore > 0) { intent = Math.min(100, Math.round((intent + v.intentScore) / 2 + v.intentScore * 0.3)); reasons.push(`Web intent ${v.intentScore} (pages/dwell/repeat)`); }
  }
  const recentClicks = await prisma.emailMessage.count({ where: { orgId, contactId, OR: [{ openedAt: { not: null } }, { firstClickAt: { not: null } }] } });
  if (recentClicks > 0) { intent = Math.min(100, intent + 10); reasons.push(`${recentClicks} email engagement event(s)`); }
  intent = Math.min(100, Math.round(intent));

  const leadScore = Math.round(icp * CFG.wIcp + intent * CFG.wIntent);
  const disqualifyProposed = !!c.email && isFreeEmail(c.email) && !c.accountId && intent < 40;

  let lifecycleStage: LifecycleStage = LifecycleStage.LEAD;
  if (leadScore >= CFG.sqlAt) lifecycleStage = LifecycleStage.SQL;
  else if (leadScore >= CFG.mqlAt) lifecycleStage = LifecycleStage.MQL;
  else if (intent < 25 && icp < 25) lifecycleStage = LifecycleStage.SUBSCRIBER;
  // never auto-demote a contact that already advanced past inbound
  if (c.lifecycleStage === LifecycleStage.OPPORTUNITY || c.lifecycleStage === LifecycleStage.CUSTOMER) lifecycleStage = c.lifecycleStage;

  const priority = leadScore >= CFG.p1At ? 'p1' : leadScore >= CFG.p2At ? 'p2' : 'p3';
  const qual: Qualification = { icpFit: icp, intentScore: intent, leadScore, lifecycleStage, priority, reasons: reasons.filter(Boolean), disqualifyProposed };

  const before = c;
  const updated = await prisma.contact.update({
    where: { id: contactId },
    data: { leadScore, lifecycleStage, customFields: { ...cf, qualification: { ...qual, qualifiedAt: new Date().toISOString() } } },
  });
  await writeAudit({ orgId, entityType: 'Contact', entityId: contactId, action: AuditAction.UPDATE, actorType: ActorType.AGENT, actorId: 'inbound-qualify', before: before as any, after: updated as any, reason: `Qualified: score ${leadScore} (${lifecycleStage})` });
  await logActivity({ orgId, contactId, type: ActivityType.LEAD_QUALIFIED, source: 'inbound:qualify', subject: `Qualified ${leadScore}/100 -> ${lifecycleStage} (${priority})`, body: qual.reasons.join('; '), metadata: { icpFit: icp, intentScore: intent } });
  await publishEvent('lead.qualified', 'inbound', 'inbound-qualify', { contactId, leadScore, lifecycleStage });
  if (disqualifyProposed) await publishEvent('lead.disqualifyProposed', 'inbound', 'inbound-qualify', { contactId, reasons: qual.reasons });
  return qual;
}

// ---- B3. route ----------------------------------------------------------------

type Factor = { kind: string; contribution: number };
type Ranked = { repId: string; repName: string; score: number; factors: Factor[] };
export interface RoutingResult {
  decisionId: string; ranked: Ranked[]; chosenRepId: string | null;
  conflict: boolean; rationale: string; slaDueAt: string;
}

async function repCapacityMap(orgId: string, repIds: string[]) {
  const open = await prisma.contact.groupBy({
    by: ['ownerId'], where: { orgId, trashedAt: null, ownerId: { in: repIds }, lifecycleStage: { in: [LifecycleStage.MQL, LifecycleStage.SQL] } }, _count: { _all: true },
  });
  const m = new Map<string, number>(); open.forEach((o) => o.ownerId && m.set(o.ownerId, o._count._all)); return m;
}
async function repCloseRateMap(orgId: string, repIds: string[]) {
  const deals = await prisma.deal.findMany({ where: { orgId, ownerId: { in: repIds } }, select: { ownerId: true, stage: true } });
  const tot = new Map<string, number>(), won = new Map<string, number>();
  for (const d of deals) { if (!d.ownerId) continue; tot.set(d.ownerId, (tot.get(d.ownerId) || 0) + 1); if (/won|closed.?won/i.test(d.stage)) won.set(d.ownerId, (won.get(d.ownerId) || 0) + 1); }
  const m = new Map<string, number>(); repIds.forEach((r) => m.set(r, (tot.get(r) || 0) > 0 ? (won.get(r) || 0) / (tot.get(r) || 1) : 0)); return m;
}

/**
 * B3: weighted, explainable allocation. Ranks org reps by territory, vertical,
 * capacity (fewer open leads = better), historical close-rate, existing
 * relationship (already owns the lead's account), and round-robin fairness.
 * Clear winner -> assign + ENFORCE; near-tie -> SUGGEST (RoutingDecision conflict
 * + a Proposal for the manager). Sets a speed-to-lead SLA deadline either way.
 */
export async function routeLead(orgId: string, contactId: string): Promise<RoutingResult | null> {
  const c = await prisma.contact.findFirst({ where: { id: contactId, orgId } });
  if (!c) return null;
  const reps = await prisma.user.findMany({ where: { orgId } });
  const slaDueAt = new Date(Date.now() + CFG.slaMinutes * 60 * 1000);

  if (reps.length === 0) {
    const d = await prisma.routingDecision.create({ data: { orgId, contactId, ranked: [], chosenRepId: null, conflict: false, rationale: 'No reps available to route to.', slaDueAt } });
    return { decisionId: d.id, ranked: [], chosenRepId: null, conflict: false, rationale: 'No reps available.', slaDueAt: slaDueAt.toISOString() };
  }

  const repIds = reps.map((r) => r.id);
  const [capacity, closeRate, lastRouted] = await Promise.all([
    repCapacityMap(orgId, repIds), repCloseRateMap(orgId, repIds),
    prisma.routingDecision.findMany({ where: { orgId, chosenRepId: { in: repIds } }, orderBy: { createdAt: 'desc' }, take: 50, select: { chosenRepId: true, createdAt: true } }),
  ]);
  const maxCap = Math.max(1, ...Array.from(capacity.values()));
  const lastRoutedAt = new Map<string, number>();
  for (const r of lastRouted) if (r.chosenRepId && !lastRoutedAt.has(r.chosenRepId)) lastRoutedAt.set(r.chosenRepId, r.createdAt.getTime());
  const acct = c.accountId ? await prisma.account.findUnique({ where: { id: c.accountId } }) : null;
  const cf = (c.customFields as any) || {};
  const hint = cf.qualification?.routingHint || {};

  const ranked: Ranked[] = reps.map((rep) => {
    const factors: Factor[] = [];
    // territory / vertical: data-driven from rep.teamId vs lead hint (0 when absent)
    const territory = hint.territory && rep.teamId === hint.territory ? CFG.wTerritory : 0;
    const vertical = hint.vertical && (rep as any).vertical === hint.vertical ? CFG.wVertical : 0;
    // capacity: fewer open leads = higher (inverted, normalized)
    const cap = CFG.wCapacity * (1 - (capacity.get(rep.id) || 0) / maxCap);
    // close-rate: historical win rate
    const close = CFG.wCloseRate * (closeRate.get(rep.id) || 0);
    // relationship: rep already owns this lead's account
    const rel = acct && acct.ownerId === rep.id ? CFG.wRelationship : 0;
    // fairness: least-recently-routed gets the boost
    const lr = lastRoutedAt.get(rep.id);
    const fairness = CFG.wFairness * (lr ? Math.min(1, (Date.now() - lr) / (24 * 3600 * 1000)) : 1);
    if (territory) factors.push({ kind: 'territory', contribution: territory });
    if (vertical) factors.push({ kind: 'vertical', contribution: vertical });
    factors.push({ kind: 'capacity', contribution: cap });
    if (close) factors.push({ kind: 'close_rate', contribution: close });
    if (rel) factors.push({ kind: 'relationship', contribution: rel });
    factors.push({ kind: 'fairness', contribution: fairness });
    const score = factors.reduce((s, f) => s + f.contribution, 0);
    return { repId: rep.id, repName: rep.name, score: Math.round(score * 1000) / 1000, factors };
  }).sort((a, b) => b.score - a.score);

  const top = ranked[0], second = ranked[1];
  const conflict = !!second && top.score - second.score < CFG.conflictEps;
  let chosenRepId: string | null = null;
  let rationale: string;

  if (!conflict) {
    chosenRepId = top.repId;
    rationale = `${top.repName} (score ${top.score}): ${top.factors.filter((f) => f.contribution > 0).map((f) => f.kind).join(', ')}.`;
  } else {
    rationale = `Near-tie between ${top.repName} (${top.score}) and ${second.repName} (${second.score}); routing escalated for a decision.`;
  }

  const decision = await prisma.routingDecision.create({
    data: { orgId, contactId, ranked: ranked as any, chosenRepId, splitWithRepId: null, conflict, rationale, slaDueAt },
  });

  if (chosenRepId) {
    const before = c;
    const updated = await prisma.contact.update({ where: { id: contactId }, data: { ownerId: chosenRepId } });
    await writeAudit({ orgId, entityType: 'Contact', entityId: contactId, action: AuditAction.UPDATE, actorType: ActorType.AGENT, actorId: 'inbound-routing', before: before as any, after: updated as any, reason: `Routed to ${top.repName}` });
    await logActivity({ orgId, contactId, type: ActivityType.LEAD_ROUTED, source: 'inbound:routing', subject: `Routed to ${top.repName}`, body: rationale, metadata: { decisionId: decision.id, slaDueAt: slaDueAt.toISOString() } });
    await postSystemMessage(orgId, `New lead routed to ${top.repName}. Speed-to-lead clock: respond by ${slaDueAt.toLocaleTimeString()}.`, { contactId, authorType: 'AGENT' });
    await publishEvent('lead.routed', 'inbound', 'inbound-routing', { contactId, repId: chosenRepId, decisionId: decision.id, slaDueAt: slaDueAt.toISOString() });
  } else {
    // SUGGEST: surface a Proposal for the manager (top candidate pre-filled).
    const p = await prisma.proposal.create({
      data: { orgId, agentId: 'inbound-routing', action: 'crm.contact.update', params: { id: contactId, fields: { ownerId: top.repId } }, rationale, preview: `Assign to ${top.repName} (recommended) or ${second.repName}` },
    });
    await publishEvent('routing.conflict', 'inbound', 'inbound-routing', { contactId, decisionId: decision.id, proposalId: p.id, top: [top.repId, second.repId] });
  }

  return { decisionId: decision.id, ranked, chosenRepId, conflict, rationale, slaDueAt: slaDueAt.toISOString() };
}

// ---- the pipeline -------------------------------------------------------------

/** Full inbound pipeline: capture -> qualify -> route (route only if MQL/SQL). */
export async function intakeLead(orgId: string, input: LeadInput) {
  const captured = await captureLead(orgId, input);
  if (!captured.contactId) return { captured, qualification: null, routing: null };
  const qualification = await qualifyLead(orgId, captured.contactId);
  let routing: RoutingResult | null = null;
  if (qualification && (qualification.lifecycleStage === LifecycleStage.MQL || qualification.lifecycleStage === LifecycleStage.SQL)) {
    routing = await routeLead(orgId, captured.contactId);
  }
  return { captured, qualification, routing };
}

// ---- SLA sweep (called by the worker) ----------------------------------------

/**
 * Flip routed-but-unactioned decisions to slaBreached once the speed-to-lead
 * deadline passes with no owner activity, and notify. "Acted" = any owner-side
 * activity (call/meeting/email/note) on the contact after the decision.
 */
export async function sweepSlaBreaches(): Promise<number> {
  const due = await prisma.routingDecision.findMany({
    where: { slaBreached: false, chosenRepId: { not: null }, actedAt: null, slaDueAt: { lt: new Date() } },
    take: 200,
  });
  let breached = 0;
  for (const d of due) {
    const acted = await prisma.activity.findFirst({
      where: { orgId: d.orgId, contactId: d.contactId, createdAt: { gt: d.createdAt }, type: { in: [ActivityType.CALL, ActivityType.MEETING, ActivityType.EMAIL_SENT, ActivityType.LINKEDIN_SENT, ActivityType.NOTE] } },
    });
    if (acted) { await prisma.routingDecision.update({ where: { id: d.id }, data: { actedAt: acted.createdAt } }); continue; }
    await prisma.routingDecision.update({ where: { id: d.id }, data: { slaBreached: true } });
    await publishEvent('sla.breached', 'inbound', 'inbound-routing', { contactId: d.contactId, decisionId: d.id });
    await postSystemMessage(d.orgId, `Speed-to-lead SLA breached: a routed lead has had no response. Reassign or follow up now.`, { contactId: d.contactId, authorType: 'AGENT' });
    breached++;
  }
  return breached;
}
