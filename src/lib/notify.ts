import { prisma } from '../db/client';

export async function createNotification(params: {
  orgId: string;
  type: string;
  title: string;
  body?: string;
  contactId?: string | null;
}) {
  return prisma.notification.create({
    data: {
      orgId: params.orgId,
      type: params.type,
      title: params.title,
      body: params.body,
      contactId: params.contactId ?? null,
    },
  });
}
