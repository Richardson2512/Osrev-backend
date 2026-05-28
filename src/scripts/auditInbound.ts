import 'dotenv/config';
import { prisma } from '../db/client';
import { getDevContext } from '../config/context';
import { intakeLead, captureLead, qualifyLead, routeLead, sweepSlaBreaches } from '../services/inbound';
import { ingestVisitorHit, setPersonProvider, PersonProvider } from '../services/visitors';
import { InboundSource, ActivityType } from '@prisma/client';

/**
 * End-to-end audit of the inbound domain (B1 capture, B2 qualify, B3 route, B4
 * visitor de-anon, SLA sweep). Creates throwaway data under the dev org and
 * cleans it all up. No network. Tier-3 uses the env stub IP map; Tier-2 uses an
 * in-memory fake PersonProvider to exercise the gate without a real vendor key.
 */

let failures = 0;
function check(label: string, cond: boolean, detail?: string) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
  if (!cond) failures++;
}

async function main() {
  process.env.VISITOR_STUB_IP_MAP = '9.9.9.9=acme.com';
  const { orgId } = await getDevContext();
  const made = { contacts: [] as string[], accounts: [] as string[], visitors: [] as string[] };
  const tag = `audit-${Date.now()}`;

  try {
    console.log('\n== B1. capture: new business lead ==');
    const r1 = await intakeLead(orgId, { email: `cto.${tag}@northwind.io`, fullName: 'Dana Cole', company: 'Northwind', title: 'VP Engineering', source: InboundSource.DEMO_REQUEST });
    check('captured + created contact', r1.captured.action === 'created' && !!r1.captured.contactId, r1.captured.action);
    if (r1.captured.contactId) made.contacts.push(r1.captured.contactId);
    if (r1.captured.accountId) made.accounts.push(r1.captured.accountId);
    check('qualified with reasons', !!r1.qualification && r1.qualification.reasons.length > 0, `score ${r1.qualification?.leadScore}`);
    check('business email + title -> high ICP', (r1.qualification?.icpFit ?? 0) >= 70, `icp ${r1.qualification?.icpFit}`);
    check('demo request -> MQL/SQL', ['MQL', 'SQL'].includes(r1.qualification?.lifecycleStage as string), r1.qualification?.lifecycleStage);
    check('routed (decision produced)', !!r1.routing, r1.routing?.rationale);
    check('SLA deadline set', !!r1.routing?.slaDueAt);

    console.log('\n== B2. low-fit lead stays a LEAD, not routed ==');
    const r2 = await intakeLead(orgId, { email: `someone.${tag}@gmail.com`, fullName: 'Pat Lee', source: InboundSource.CONTENT });
    if (r2.captured.contactId) made.contacts.push(r2.captured.contactId);
    check('free email + content -> not MQL', !['MQL', 'SQL'].includes(r2.qualification?.lifecycleStage as string), r2.qualification?.lifecycleStage);
    check('not routed', r2.routing === null);
    check('disqualify proposed (weak)', r2.qualification?.disqualifyProposed === true);

    console.log('\n== B1. merge conflict (non-destructive) ==');
    const conflictEmail = `cto.${tag}@northwind.io`;
    const r3 = await captureLead(orgId, { email: conflictEmail, fullName: 'Dana Cole', title: 'CEO', phone: '+1-555-0000', source: InboundSource.FORM });
    check('re-capture flags conflict', r3.action === 'merge_conflict', r3.action);
    const cl = await prisma.capturedLead.findUnique({ where: { id: r3.capturedLeadId } });
    check('conflictFields recorded (title)', !!(cl?.conflictFields as any)?.title, JSON.stringify(cl?.conflictFields));
    const c1 = await prisma.contact.findFirst({ where: { id: r1.captured.contactId! } });
    check('original title NOT overwritten', c1?.title === 'VP Engineering', c1?.title || 'null');
    check('empty field (phone) WAS filled', c1?.phone === '+1-555-0000', c1?.phone || 'null');

    console.log('\n== B4. visitor waterfall: Tier 3 IP->company ==');
    const vid = `vis-${tag}`;
    await ingestVisitorHit(orgId, { visitorId: vid, path: '/blog/post', ip: '9.9.9.9' });
    let v = await ingestVisitorHit(orgId, { visitorId: vid, path: '/pricing', ip: '9.9.9.9', dwellSec: 120 });
    made.visitors.push(v.id);
    check('Tier 3 resolved company', v.tier === 'IP_COMPANY' && v.companyDomain === 'acme.com', `${v.tier}/${v.companyDomain}`);
    check('intent scored (pricing + dwell)', v.intentScore >= 50, `intent ${v.intentScore}`);
    check('Tier-3 created an Account', !!v.resolvedAccountId);
    if (v.resolvedAccountId) made.accounts.push(v.resolvedAccountId);

    console.log('\n== B4. Tier 2 gate: BYOK person provider behind fit+intent gate ==');
    const fake: PersonProvider = { name: 'fake', async resolve() { return { workEmail: `buyer.${tag}@acme.com`, fullName: 'Sam Buyer', company: 'Acme', domain: 'acme.com', confidence: 0.8, provider: 'fake' }; } };
    setPersonProvider(fake);
    v = await ingestVisitorHit(orgId, { visitorId: vid, path: '/demo', ip: '9.9.9.9', dwellSec: 90, region: 'US' });
    check('Tier 2 fired (gate passed) -> person', v.tier === 'CONTACT_PERSON' && !!v.resolvedContactId, `${v.tier}`);
    if (v.resolvedContactId) made.contacts.push(v.resolvedContactId);
    setPersonProvider(null);

    console.log('\n== B4. Tier 2 EU skip ==');
    const vidEu = `vis-eu-${tag}`;
    setPersonProvider(fake);
    let ve = await ingestVisitorHit(orgId, { visitorId: vidEu, path: '/pricing', ip: '9.9.9.9', dwellSec: 120, region: 'DE' });
    made.visitors.push(ve.id);
    check('EU visitor: company only, no person de-anon', ve.tier === 'IP_COMPANY', ve.tier || 'null');
    setPersonProvider(null);

    console.log('\n== B4. Tier 1 email-click stitch ==');
    const stitchContact = await prisma.contact.create({ data: { orgId, email: `stitch.${tag}@northwind.io`, firstName: 'Click', lastName: 'Through' } });
    made.contacts.push(stitchContact.id);
    const token = `tok-${tag}`;
    await prisma.emailMessage.create({ data: { orgId, contactId: stitchContact.id, toEmail: stitchContact.email!, fromEmail: 'rep@osrev.test', subject: 's', bodyHtml: 'b', messageId: `<${tag}@x>`, trackToken: token, status: 'SENT' } });
    const vidStitch = `vis-stitch-${tag}`;
    const vs = await ingestVisitorHit(orgId, { visitorId: vidStitch, path: '/welcome', contactBindToken: token });
    made.visitors.push(vs.id);
    check('Tier 1 stitched visitor<->contact', vs.tier === 'FIRST_PARTY' && vs.resolvedContactId === stitchContact.id, vs.tier || 'null');

    console.log('\n== B3. SLA breach sweep ==');
    // backdate the first routed decision past its deadline, no owner activity
    const dec = await prisma.routingDecision.findFirst({ where: { orgId, contactId: r1.captured.contactId!, chosenRepId: { not: null } }, orderBy: { createdAt: 'desc' } });
    if (dec) await prisma.routingDecision.update({ where: { id: dec.id }, data: { slaDueAt: new Date(Date.now() - 60000) } });
    const breached = await sweepSlaBreaches();
    check('SLA sweep flagged the overdue lead', breached >= 1, `breached ${breached}`);
    const dec2 = dec ? await prisma.routingDecision.findUnique({ where: { id: dec.id } }) : null;
    check('decision marked slaBreached', dec2?.slaBreached === true);

    console.log('\n== B3. SLA met when owner acts ==');
    const r4 = await intakeLead(orgId, { email: `buyer2.${tag}@globex.com`, fullName: 'Lee Ops', company: 'Globex', title: 'Director of Ops', source: InboundSource.DEMO_REQUEST });
    if (r4.captured.contactId) made.contacts.push(r4.captured.contactId);
    if (r4.captured.accountId) made.accounts.push(r4.captured.accountId);
    const dec3 = await prisma.routingDecision.findFirst({ where: { orgId, contactId: r4.captured.contactId!, chosenRepId: { not: null } }, orderBy: { createdAt: 'desc' } });
    await prisma.activity.create({ data: { orgId, contactId: r4.captured.contactId!, type: ActivityType.CALL, source: 'rep', subject: 'Called the lead' } });
    if (dec3) await prisma.routingDecision.update({ where: { id: dec3.id }, data: { slaDueAt: new Date(Date.now() - 60000) } });
    await sweepSlaBreaches();
    const dec3b = dec3 ? await prisma.routingDecision.findUnique({ where: { id: dec3.id } }) : null;
    check('owner action -> SLA met (not breached)', dec3b?.slaBreached === false && !!dec3b?.actedAt);

    console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}\n`);
  } finally {
    // cleanup
    for (const id of made.visitors) await prisma.visitorEvent.deleteMany({ where: { visitorRef: id } });
    await prisma.visitor.deleteMany({ where: { orgId, visitorId: { contains: tag } } });
    await prisma.routingDecision.deleteMany({ where: { orgId, contactId: { in: made.contacts } } });
    await prisma.activity.deleteMany({ where: { orgId, contactId: { in: made.contacts } } });
    await prisma.emailMessage.deleteMany({ where: { orgId, contactId: { in: made.contacts } } });
    await prisma.proposal.deleteMany({ where: { orgId, agentId: 'inbound-routing' } });
    await prisma.capturedLead.deleteMany({ where: { orgId, OR: [{ resolvedContactId: { in: made.contacts } }, { resolvedAccountId: { in: made.accounts } }] } });
    await prisma.auditLog.deleteMany({ where: { orgId, entityId: { in: made.contacts } } });
    await prisma.contact.deleteMany({ where: { id: { in: made.contacts } } });
    await prisma.account.deleteMany({ where: { id: { in: made.accounts } } });
    console.log('cleaned up audit data');
  }
  process.exit(failures === 0 ? 0 : 1);
}
main();
