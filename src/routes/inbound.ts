import { Router } from 'express';
import { prisma } from '../db/client';
import { InboundSource, LifecycleStage } from '@prisma/client';
import { intakeLead, captureLead, qualifyLead, routeLead, LeadInput } from '../services/inbound';
import { ingestVisitorHit } from '../services/visitors';

// Inbound domain API (agents-detail.md §B): capture -> qualify -> route, the
// review queue for merge conflicts, the live/identified visitor feed, and the
// speed-to-lead SLA board. The capture/qualify/route engine lives in
// services/inbound.ts; visitor ingest in services/visitors.ts.
export const inbound = Router();

// --- capture / qualify / route ------------------------------------------------

// Run the full pipeline for one inbound lead (form/ad/chat/demo/email/visitor).
inbound.post('/capture', async (req, res) => {
  const b = req.body || {};
  const source = String(b.source || 'FORM').toUpperCase();
  const input: LeadInput = {
    email: b.email, fullName: b.fullName, firstName: b.firstName, lastName: b.lastName,
    company: b.company, domain: b.domain, phone: b.phone, title: b.title,
    source: (InboundSource as any)[source] ?? InboundSource.FORM,
    utm: b.utm, campaignId: b.campaignId, consent: b.consent, region: b.region,
    visitorId: b.visitorId, rawPayload: b,
  };
  if (!input.email && !input.company && !input.domain) return res.status(400).json({ error: 'need at least an email, company, or domain' });
  const result = await intakeLead(req.orgId, input);
  res.json(result);
});

inbound.post('/qualify/:contactId', async (req, res) => {
  const q = await qualifyLead(req.orgId, req.params.contactId);
  if (!q) return res.status(404).json({ error: 'contact not found' });
  res.json(q);
});

inbound.post('/route/:contactId', async (req, res) => {
  const r = await routeLead(req.orgId, req.params.contactId);
  if (!r) return res.status(404).json({ error: 'contact not found' });
  res.json(r);
});

// --- lead lists ---------------------------------------------------------------

// Inbound leads: filter by lifecycle stage / score / routed-state, search, paginate.
inbound.get('/leads', async (req, res) => {
  const orgId = req.orgId;
  const q = req.query;
  const page = Math.max(1, Number(q.page ?? 1));
  const limit = Math.min(100, Math.max(1, Number(q.limit ?? 20)));
  const search = String(q.search ?? '').trim();
  const stages = String(q.stage ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  const minScore = q.minScore === undefined ? null : Number(q.minScore);
  const routed = q.routed === undefined ? null : String(q.routed) === 'true';
  const sortBy = String(q.sortBy ?? 'score_desc');

  const where: any = { orgId, trashedAt: null };
  if (stages.length) where.lifecycleStage = { in: stages };
  if (minScore !== null) where.leadScore = { gte: minScore };
  if (routed === true) where.ownerId = { not: null };
  if (routed === false) where.ownerId = null;
  if (search) where.OR = [{ email: { contains: search, mode: 'insensitive' } }, { firstName: { contains: search, mode: 'insensitive' } }, { lastName: { contains: search, mode: 'insensitive' } }];

  const orderBy = sortBy === 'recent' ? { createdAt: 'desc' as const } : sortBy === 'updated' ? { updatedAt: 'desc' as const } : { leadScore: 'desc' as const };
  const [total, data] = await Promise.all([
    prisma.contact.count({ where }),
    prisma.contact.findMany({ where, orderBy, skip: (page - 1) * limit, take: limit, include: { account: { select: { name: true, domain: true } } } }),
  ]);
  res.json({ data, meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) } });
});

// Inbound funnel counts for the stat pills.
inbound.get('/stats', async (req, res) => {
  const orgId = req.orgId;
  const since = new Date(Date.now() - Number(req.query.sinceHours ?? 168) * 3600 * 1000);
  const [captured, mql, sql, unrouted, mergeConflicts, identifiedVisitors, slaBreached] = await Promise.all([
    prisma.capturedLead.count({ where: { orgId, createdAt: { gte: since } } }),
    prisma.contact.count({ where: { orgId, trashedAt: null, lifecycleStage: LifecycleStage.MQL } }),
    prisma.contact.count({ where: { orgId, trashedAt: null, lifecycleStage: LifecycleStage.SQL } }),
    prisma.contact.count({ where: { orgId, trashedAt: null, ownerId: null, lifecycleStage: { in: [LifecycleStage.MQL, LifecycleStage.SQL] } } }),
    prisma.capturedLead.count({ where: { orgId, status: 'MERGE_CONFLICT' } }),
    prisma.visitor.count({ where: { orgId, tier: { not: null } } }),
    prisma.routingDecision.count({ where: { orgId, slaBreached: true } }),
  ]);
  res.json({ captured, mql, sql, unrouted, mergeConflicts, identifiedVisitors, slaBreached });
});

// Merge-conflict review queue (B1: never auto-overwrite).
inbound.get('/review-queue', async (req, res) => {
  const rows = await prisma.capturedLead.findMany({ where: { orgId: req.orgId, status: 'MERGE_CONFLICT' }, orderBy: { createdAt: 'desc' }, take: 100 });
  res.json({ data: rows });
});

// --- routing / SLA ------------------------------------------------------------

inbound.get('/routing/unrouted', async (req, res) => {
  const olderThanMin = Number(req.query.olderThanMinutes ?? 0);
  const cutoff = new Date(Date.now() - olderThanMin * 60 * 1000);
  const rows = await prisma.contact.findMany({
    where: { orgId: req.orgId, trashedAt: null, ownerId: null, lifecycleStage: { in: [LifecycleStage.MQL, LifecycleStage.SQL] }, ...(olderThanMin ? { updatedAt: { lt: cutoff } } : {}) },
    orderBy: { leadScore: 'desc' }, take: 100,
  });
  res.json({ data: rows });
});

inbound.get('/routing/sla', async (req, res) => {
  const orgId = req.orgId;
  const [open, breached] = await Promise.all([
    prisma.routingDecision.findMany({ where: { orgId, chosenRepId: { not: null }, actedAt: null, slaBreached: false }, orderBy: { slaDueAt: 'asc' }, take: 100 }),
    prisma.routingDecision.findMany({ where: { orgId, slaBreached: true }, orderBy: { slaDueAt: 'desc' }, take: 100 }),
  ]);
  res.json({ open, breached });
});

inbound.get('/routing/:contactId', async (req, res) => {
  const rows = await prisma.routingDecision.findMany({ where: { orgId: req.orgId, contactId: req.params.contactId }, orderBy: { createdAt: 'desc' } });
  res.json({ data: rows });
});

// --- visitors -----------------------------------------------------------------

// Live + identified visitor feed.
inbound.get('/visitors', async (req, res) => {
  const orgId = req.orgId;
  const windowMin = Number(req.query.windowMinutes ?? 24 * 60);
  const tier = req.query.tier ? String(req.query.tier).toUpperCase() : null;
  const where: any = { orgId, lastSeenAt: { gte: new Date(Date.now() - windowMin * 60 * 1000) } };
  if (tier) where.tier = tier;
  const data = await prisma.visitor.findMany({ where, orderBy: { lastSeenAt: 'desc' }, take: 200 });
  res.json({ data });
});

inbound.get('/visitors/:id', async (req, res) => {
  const v = await prisma.visitor.findFirst({ where: { id: req.params.id, orgId: req.orgId }, include: { events: { orderBy: { createdAt: 'desc' }, take: 100 } } });
  if (!v) return res.status(404).json({ error: 'visitor not found' });
  res.json(v);
});

// Authenticated visitor ingest (e.g. server-side forwarding). The public pixel
// endpoint is /track/visitor (see routes/track.ts).
inbound.post('/visitor-event', async (req, res) => {
  const b = req.body || {};
  if (!b.visitorId || !b.path) return res.status(400).json({ error: 'visitorId and path required' });
  const v = await ingestVisitorHit(req.orgId, { visitorId: b.visitorId, path: b.path, referrer: b.referrer, utm: b.utm, dwellSec: Number(b.dwellSec ?? 0), ip: b.ip || req.ip, region: b.region, contactBindToken: b.bindToken });
  res.json(v);
});
