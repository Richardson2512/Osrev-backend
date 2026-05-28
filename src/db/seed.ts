import 'dotenv/config';
import { prisma } from './client';
import { getDevContext } from '../config/context';

// Minimal seed: ensures the dev org/user exist and adds a couple of sample contacts +
// a campaign so the UI is not empty on first run. (Import flows + the agent create the rest.)
async function main() {
  const { orgId } = await getDevContext();

  const acme = await prisma.account.upsert({
    where: { id: 'seed-acme' },
    update: {},
    create: { id: 'seed-acme', orgId, name: 'Acme Fintech', domain: 'acme.com', industry: 'Fintech', size: '50-200', source: 'MANUAL' },
  });

  const samples = [
    { email: 'jordan@acme.com', firstName: 'Jordan', lastName: 'Lee', title: 'VP Sales', accountId: acme.id, lifecycleStage: 'SQL' as const },
    { email: 'sam@beacon.io', firstName: 'Sam', lastName: 'Rivera', title: 'Founder', lifecycleStage: 'LEAD' as const },
  ];
  for (const s of samples) {
    await prisma.contact.upsert({
      where: { orgId_email: { orgId, email: s.email } },
      update: {},
      create: { orgId, ...s, source: 'MANUAL' },
    });
  }

  await prisma.campaign.upsert({
    where: { id: 'seed-campaign' },
    update: {},
    create: { id: 'seed-campaign', orgId, name: 'Q3 Fintech Outbound', channel: 'EMAIL', status: 'ACTIVE' },
  });

  // a 3-step email sequence so the dispatcher has something to run
  const stepCount = await prisma.sequenceStep.count({ where: { campaignId: 'seed-campaign' } });
  if (stepCount === 0) {
    await prisma.sequenceStep.createMany({
      data: [
        { orgId, campaignId: 'seed-campaign', stepOrder: 0, channel: 'EMAIL', delayDays: 0, subject: 'Quick question, {{firstName}}', body: 'Hi {{firstName}}, saw your team is scaling - worth a quick chat?' },
        { orgId, campaignId: 'seed-campaign', stepOrder: 1, channel: 'EMAIL', delayDays: 0, subject: 'Re: quick question', body: 'Bumping this up, {{firstName}}. Open to a 15 min call this week?' },
        { orgId, campaignId: 'seed-campaign', stepOrder: 2, channel: 'LINKEDIN', delayDays: 0, subject: 'LinkedIn touch', body: 'Connecting here too in case email is buried.' },
      ],
    });
  }

  // communication channels
  const ensureCh = async (name: string, kind: string) =>
    (await prisma.channel.findFirst({ where: { orgId, name } })) ||
    (await prisma.channel.create({ data: { orgId, name, kind } }));
  const general = await ensureCh('general', 'CHANNEL');
  await ensureCh('activity', 'SYSTEM');
  await ensureCh('wins', 'CHANNEL');
  if ((await prisma.message.count({ where: { channelId: general.id } })) === 0) {
    await prisma.message.create({
      data: { orgId, channelId: general.id, authorType: 'SYSTEM', body: 'Welcome to Osrev comms. Channels keep your team and the agents in one place - the #activity channel streams what the agents do.' },
    });
  }

  // a dry-run sending mailbox so the outreach engine runs locally without SMTP creds
  if ((await prisma.mailbox.count({ where: { orgId } })) === 0) {
    await prisma.mailbox.create({ data: { orgId, provider: 'DRYRUN', fromName: 'Demo Sender', fromEmail: 'sender@osrev.dev', dailyLimit: 500, minGapSeconds: 1 } });
  }

  console.log('[seed] done. Org:', orgId);
  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
