import { Router } from 'express';
import { prisma } from '../db/client';
import { EnrichmentSource } from '@prisma/client';
import { ingestRows } from '../services/enrichment';

export const imports = Router();

// Generic CSV import. Frontend parses the CSV into row objects and posts them here.
// Body: { rows: [{ email, firstName, ... }] }
imports.post('/csv', async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (!rows.length) return res.status(400).json({ error: 'rows[] required' });
  const batch = await ingestRows(req.orgId, EnrichmentSource.CSV, rows);
  res.status(202).json({ batchId: batch.id, accepted: rows.length, note: 'Queued for the enrichment monitor agent' });
});

// Clay (or any webhook source) ingest. Accepts a single object or an array.
imports.post('/clay', async (req, res) => {
  const body = req.body;
  const rows = Array.isArray(body) ? body : Array.isArray(body?.rows) ? body.rows : body ? [body] : [];
  if (!rows.length) return res.status(400).json({ error: 'payload required' });
  const batch = await ingestRows(req.orgId, EnrichmentSource.CLAY, rows);
  res.status(202).json({ batchId: batch.id, accepted: rows.length });
});

// Data provider sync (simulates a 3rd-party provider / our internal DB feed).
imports.post('/provider', async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const source = (req.body?.source as string) === 'INTERNAL_DB' ? EnrichmentSource.INTERNAL_DB : EnrichmentSource.PROVIDER;
  if (!rows.length) return res.status(400).json({ error: 'rows[] required' });
  const batch = await ingestRows(req.orgId, source, rows);
  res.status(202).json({ batchId: batch.id, accepted: rows.length });
});

// Simulate a SOURCE-side deletion: marks enrichment records deleted so the agent
// trashes the linked contacts (demonstrates "data deleted in the platform -> trash").
imports.post('/source-delete', async (req, res) => {
  const emails = (Array.isArray(req.body?.emails) ? req.body.emails : []).map((e: string) => e.toLowerCase());
  if (!emails.length) return res.status(400).json({ error: 'emails[] required' });
  const { count } = await prisma.enrichmentRecord.updateMany({
    where: { orgId: req.orgId, email: { in: emails }, deletedAt: null },
    data: { deletedAt: new Date(), syncedAt: null },
  });
  res.json({ markedDeleted: count, note: 'Agent will move linked contacts to trash' });
});

imports.get('/', async (req, res) => {
  const items = await prisma.importBatch.findMany({
    where: { orgId: req.orgId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  res.json({ items });
});
