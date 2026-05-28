import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { prisma } from '../db/client';
import { canSend, effectiveDailyLimit } from './healing';

export const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 4000}`;

const today = () => new Date().toISOString().slice(0, 10);

export function genMessageId(fromEmail: string) {
  const domain = fromEmail.split('@')[1] || 'osrev.local';
  return `<${crypto.randomUUID()}@${domain}>`;
}

export function withinWindow(start: number, end: number) {
  const h = new Date().getHours();
  return h >= start && h < end;
}

export async function isSuppressed(orgId: string, email: string) {
  if (!email) return false;
  const s = await prisma.suppression.findUnique({ where: { orgId_email: { orgId, email: email.toLowerCase() } } });
  return !!s;
}

// Pick an ACTIVE mailbox with remaining daily capacity and whose min-gap has elapsed.
// Rotates by least-recently-used so sending spreads across mailboxes. The healing
// pipeline gates this: a mailbox must be in a sendable phase and under its phase-adjusted
// daily limit (paused/quarantine mailboxes return 0 capacity and are skipped).
export async function pickMailbox(orgId: string) {
  const boxes = await prisma.mailbox.findMany({ where: { orgId, status: 'ACTIVE' }, orderBy: { lastSentAt: 'asc' } });
  const now = Date.now();
  for (const b of boxes) {
    if (!canSend(b)) continue;
    const sentToday = b.sentDate === today() ? b.sentToday : 0;
    if (sentToday >= effectiveDailyLimit(b)) continue;
    if (b.lastSentAt && now - new Date(b.lastSentAt).getTime() < b.minGapSeconds * 1000) continue;
    return b;
  }
  return null;
}

export async function bumpMailbox(mailboxId: string) {
  const b = await prisma.mailbox.findUnique({ where: { id: mailboxId } });
  if (!b) return;
  const reset = b.sentDate !== today();
  await prisma.mailbox.update({
    where: { id: mailboxId },
    data: { sentToday: (reset ? 0 : b.sentToday) + 1, sentDate: today(), lastSentAt: new Date() },
  });
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
const b64url = (s: string) => Buffer.from(s).toString('base64url');

// Turn a plain-text body into tracked HTML: links rewritten for click tracking,
// an open pixel, and an unsubscribe footer. trackToken resolves to the EmailMessage.
export function buildTrackedHtml(body: string, trackToken: string) {
  const linkified = escapeHtml(body).replace(/\n/g, '<br/>').replace(
    /(https?:\/\/[^\s<]+)/g,
    (url) => `<a href="${PUBLIC_URL}/t/c/${trackToken}?u=${b64url(url)}">${url}</a>`,
  );
  const pixel = `<img src="${PUBLIC_URL}/t/o/${trackToken}" width="1" height="1" style="display:none" alt=""/>`;
  const unsub = `<div style="margin-top:24px;font-size:11px;color:#9aa2af">If this isn't relevant, <a href="${PUBLIC_URL}/u/${trackToken}" style="color:#9aa2af">unsubscribe</a>.</div>`;
  return `<div style="font-family:Inter,Arial,sans-serif;font-size:14px;color:#1a1e27;line-height:1.55">${linkified}${unsub}${pixel}</div>`;
}

type Mailbox = NonNullable<Awaited<ReturnType<typeof pickMailbox>>>;

// Send through a mailbox. Real SMTP if configured; otherwise a dry run (no network),
// so the engine runs end-to-end locally without credentials.
export async function sendViaMailbox(
  mailbox: Mailbox,
  msg: { toEmail: string; subject: string; html: string; messageId: string; inReplyTo?: string | null; references?: string | null },
): Promise<{ ok: boolean; dryRun: boolean; error?: string }> {
  const from = mailbox.fromName ? `"${mailbox.fromName}" <${mailbox.fromEmail}>` : mailbox.fromEmail;

  if (mailbox.provider === 'DRYRUN' || !mailbox.smtpHost) {
    return { ok: true, dryRun: true };
  }
  try {
    const transport = nodemailer.createTransport({
      host: mailbox.smtpHost!,
      port: mailbox.smtpPort || 587,
      secure: mailbox.smtpSecure,
      auth: mailbox.smtpUser ? { user: mailbox.smtpUser, pass: mailbox.smtpPass || '' } : undefined,
    });
    await transport.sendMail({
      from, to: msg.toEmail, subject: msg.subject, html: msg.html,
      messageId: msg.messageId,
      inReplyTo: msg.inReplyTo || undefined,
      references: msg.references || undefined,
    });
    return { ok: true, dryRun: false };
  } catch (e: any) {
    return { ok: false, dryRun: false, error: (e?.message || String(e)).slice(0, 300) };
  }
}
