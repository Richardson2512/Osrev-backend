import crypto from 'crypto';
import { prisma } from '../db/client';
import { ActivityType, ActorType, AuditAction, EnrichmentSource } from '@prisma/client';
import { logActivity, writeAudit } from '../lib/audit';

// Normalize an arbitrary inbound row (CSV/Clay/provider/internal DB) into our contact shape.
// Accepts common aliases so messy provider data maps cleanly.
const ALIAS: Record<string, string[]> = {
  email: ['email', 'email_address', 'work_email', 'Email'],
  firstName: ['firstName', 'first_name', 'first', 'fname', 'First Name'],
  lastName: ['lastName', 'last_name', 'last', 'lname', 'Last Name'],
  title: ['title', 'job_title', 'jobTitle', 'position', 'Title'],
  phone: ['phone', 'phone_number', 'mobile', 'Phone'],
  linkedinUrl: ['linkedinUrl', 'linkedin', 'linkedin_url', 'li_url', 'LinkedIn'],
  accountName: ['company', 'account', 'accountName', 'organization', 'company_name', 'Company'],
};

function pick(row: Record<string, any>, key: string): string | undefined {
  for (const alias of ALIAS[key] ?? [key]) {
    const v = row[alias];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
  }
  return undefined;
}

export interface NormalizedRow {
  email?: string;
  firstName?: string;
  lastName?: string;
  title?: string;
  phone?: string;
  linkedinUrl?: string;
  accountName?: string;
  custom: Record<string, any>;
}

export function normalizeRow(row: Record<string, any>): NormalizedRow {
  const known = new Set(Object.values(ALIAS).flat());
  const custom: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) {
    if (!known.has(k)) custom[k] = v;
  }
  const email = pick(row, 'email')?.toLowerCase();
  return {
    email,
    firstName: pick(row, 'firstName'),
    lastName: pick(row, 'lastName'),
    title: pick(row, 'title'),
    phone: pick(row, 'phone'),
    linkedinUrl: pick(row, 'linkedinUrl'),
    accountName: pick(row, 'accountName'),
    custom,
  };
}

export function hashPayload(payload: Record<string, any>): string {
  const stable = JSON.stringify(payload, Object.keys(payload).sort());
  return crypto.createHash('sha256').update(stable).digest('hex');
}

async function upsertAccount(orgId: string, name: string, source: EnrichmentSource) {
  const existing = await prisma.account.findFirst({ where: { orgId, name, trashedAt: null } });
  if (existing) return existing;
  return prisma.account.create({ data: { orgId, name, source } });
}

// Reflect one EnrichmentRecord into the CRM as a Contact (create or update by email).
// This is the core "data store -> CRM" sync the Enrichment Monitor Agent calls.
export async function syncRecordToContact(recordId: string): Promise<'created' | 'updated' | 'skipped'> {
  const record = await prisma.enrichmentRecord.findUnique({ where: { id: recordId } });
  if (!record || record.deletedAt) return 'skipped';

  const norm = normalizeRow(record.payload as Record<string, any>);
  if (!norm.email) {
    // no email = cannot identity-resolve in v1; mark synced so we don't loop on it.
    await prisma.enrichmentRecord.update({ where: { id: record.id }, data: { syncedAt: new Date() } });
    return 'skipped';
  }

  const accountId = norm.accountName
    ? (await upsertAccount(record.orgId, norm.accountName, record.source)).id
    : undefined;

  const existing = await prisma.contact.findUnique({
    where: { orgId_email: { orgId: record.orgId, email: norm.email } },
  });

  const data = {
    firstName: norm.firstName,
    lastName: norm.lastName,
    title: norm.title,
    phone: norm.phone,
    linkedinUrl: norm.linkedinUrl,
    accountId,
    source: record.source,
    enrichmentRecordId: record.id,
    customFields: norm.custom,
  };

  let result: 'created' | 'updated';
  let contactId: string;

  if (!existing) {
    const created = await prisma.contact.create({
      data: { orgId: record.orgId, email: norm.email, ...data },
    });
    contactId = created.id;
    result = 'created';
    await writeAudit({
      orgId: record.orgId, entityType: 'Contact', entityId: contactId,
      action: AuditAction.CREATE, actorType: ActorType.AGENT, actorId: 'enrichment-monitor',
      after: created as any, reason: `Created from ${record.source} enrichment record`,
    });
    await logActivity({
      orgId: record.orgId, contactId, type: record.source === 'CSV' ? ActivityType.IMPORTED : ActivityType.ENRICHED,
      source: `agent:enrichment:${record.source.toLowerCase()}`,
      subject: `Contact ${result} from ${record.source}`,
      metadata: { recordId: record.id },
    });
  } else {
    // do not resurrect a contact the user manually trashed; just record the inbound data.
    if (existing.trashedAt) {
      await prisma.enrichmentRecord.update({ where: { id: record.id }, data: { syncedAt: new Date() } });
      return 'skipped';
    }
    // only write fields that have a value (don't blank out manual edits with empty provider data)
    const patch: Record<string, any> = { enrichmentRecordId: record.id, source: record.source };
    for (const [k, v] of Object.entries(data)) {
      if (k === 'customFields') { patch.customFields = { ...(existing.customFields as object), ...norm.custom }; continue; }
      if (v !== undefined && v !== null) patch[k] = v;
    }
    const updated = await prisma.contact.update({ where: { id: existing.id }, data: patch });
    contactId = updated.id;
    result = 'updated';
    await writeAudit({
      orgId: record.orgId, entityType: 'Contact', entityId: contactId,
      action: AuditAction.UPDATE, actorType: ActorType.AGENT, actorId: 'enrichment-monitor',
      before: existing as any, after: updated as any,
      reason: `Updated from ${record.source} enrichment record`,
    });
    await logActivity({
      orgId: record.orgId, contactId, type: ActivityType.ENRICHED,
      source: `agent:enrichment:${record.source.toLowerCase()}`,
      subject: `Contact refreshed from ${record.source}`,
      metadata: { recordId: record.id },
    });
  }

  await prisma.enrichmentRecord.update({ where: { id: record.id }, data: { syncedAt: new Date() } });
  return result;
}

// Ingest a batch of raw rows: write EnrichmentRecords + an ImportBatch (PENDING).
// The agent picks the batch up and syncs them into the CRM.
export async function ingestRows(orgId: string, source: EnrichmentSource, rows: Record<string, any>[]) {
  const batch = await prisma.importBatch.create({
    data: { orgId, source, totalRows: rows.length, status: 'PENDING' },
  });
  for (const row of rows) {
    const norm = normalizeRow(row);
    const payload = row;
    await prisma.enrichmentRecord.create({
      data: {
        orgId, source, batchId: batch.id,
        email: norm.email, externalId: norm.email ?? undefined,
        payload, contentHash: hashPayload(payload),
      },
    });
  }
  return batch;
}
