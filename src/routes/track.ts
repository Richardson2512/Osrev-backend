import { Router } from 'express';
import { prisma } from '../db/client';
import { logActivity } from '../lib/audit';
import { postSystemMessage } from '../lib/comms';
import { ActivityType } from '@prisma/client';
import { ingestVisitorHit } from '../services/visitors';
import { getDevContext } from '../config/context';

// Public (unauthenticated) tracking endpoints. Org/contact are resolved from the
// EmailMessage that the opaque trackToken points to. Mounted at the app root, not /api.
export const track = Router();

const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

// open pixel
track.get('/t/o/:token', async (req, res) => {
  const m = await prisma.emailMessage.findUnique({ where: { trackToken: req.params.token } });
  if (m && !m.openedAt) {
    await prisma.emailMessage.update({ where: { id: m.id }, data: { openedAt: new Date() } });
    await logActivity({ orgId: m.orgId, contactId: m.contactId, type: ActivityType.EMAIL_OPENED, source: 'outreach:email', subject: `Opened: ${m.subject}`, metadata: { messageId: m.messageId, campaignId: m.campaignId } });
  }
  res.set('Content-Type', 'image/gif').set('Cache-Control', 'no-store').send(PIXEL);
});

// click redirect
track.get('/t/c/:token', async (req, res) => {
  const m = await prisma.emailMessage.findUnique({ where: { trackToken: req.params.token } });
  let url = 'https://';
  try { url = Buffer.from(String(req.query.u || ''), 'base64url').toString('utf8') || url; } catch {}
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url.replace(/^\/+/, '');
  if (m) {
    if (!m.firstClickAt) await prisma.emailMessage.update({ where: { id: m.id }, data: { firstClickAt: new Date() } });
    await logActivity({ orgId: m.orgId, contactId: m.contactId, type: ActivityType.EMAIL_CLICKED, source: 'outreach:email', subject: `Clicked a link in: ${m.subject}`, body: url, metadata: { messageId: m.messageId, campaignId: m.campaignId, url } });
  }
  res.redirect(url);
});

// unsubscribe
track.get('/u/:token', async (req, res) => {
  const m = await prisma.emailMessage.findUnique({ where: { trackToken: req.params.token } });
  if (m) {
    const email = m.toEmail.toLowerCase();
    await prisma.suppression.upsert({
      where: { orgId_email: { orgId: m.orgId, email } },
      create: { orgId: m.orgId, email, reason: 'UNSUBSCRIBE' },
      update: { reason: 'UNSUBSCRIBE' },
    });
    await prisma.campaignEnrollment.updateMany({ where: { orgId: m.orgId, contactId: m.contactId ?? undefined, status: 'ACTIVE' }, data: { status: 'SUPPRESSED', nextActionAt: null } });
    await logActivity({ orgId: m.orgId, contactId: m.contactId, type: ActivityType.UNSUBSCRIBED, source: 'outreach:email', subject: `Unsubscribed (${email})` });
    await postSystemMessage(m.orgId, `${email} unsubscribed - removed from active sequences.`, { contactId: m.contactId, authorType: 'AGENT' });
  }
  res.set('Content-Type', 'text/html').send(`<!doctype html><html><body style="font-family:Inter,Arial,sans-serif;background:#f5f6f8;color:#1a1e27;display:flex;height:100vh;align-items:center;justify-content:center;margin:0"><div style="text-align:center"><h2>You're unsubscribed.</h2><p style="color:#5b6472">You won't receive further emails from this sender.</p></div></body></html>`);
});

// B4 first-party visitor pixel ingest. The site's pixel POSTs page activity here
// (visitorId from localStorage/cookie, path, referrer, UTM, dwell; IP read
// server-side). Workspace is resolved from the public `site` token; v1 maps
// site -> orgId directly and falls back to the dev org. Runs the de-anon
// waterfall and always 204s fast (never blocks the page).
track.post('/track/visitor', async (req, res) => {
  res.status(204).end(); // ack immediately; resolve in the background
  try {
    const b = req.body || {};
    if (!b.visitorId || !b.path) return;
    const orgId = b.site || (await getDevContext()).orgId;
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip;
    await ingestVisitorHit(orgId, { visitorId: String(b.visitorId), path: String(b.path), referrer: b.referrer, utm: b.utm, dwellSec: Number(b.dwellSec ?? 0), ip, region: b.region, contactBindToken: b.bindToken });
  } catch (e) {
    console.error('[track] visitor ingest failed', e);
  }
});
