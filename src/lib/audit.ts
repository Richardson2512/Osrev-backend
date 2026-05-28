import { prisma } from '../db/client';
import { ActivityType, ActorType, AuditAction, Prisma } from '@prisma/client';

export async function writeAudit(params: {
  orgId: string;
  entityType: string;
  entityId: string;
  action: AuditAction;
  actorType?: ActorType;
  actorId?: string | null;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  reason?: string;
}) {
  await prisma.auditLog.create({
    data: {
      orgId: params.orgId,
      entityType: params.entityType,
      entityId: params.entityId,
      action: params.action,
      actorType: params.actorType ?? ActorType.USER,
      actorId: params.actorId ?? null,
      before: params.before,
      after: params.after,
      reason: params.reason,
    },
  });
}

export async function logActivity(params: {
  orgId: string;
  contactId?: string | null;
  accountId?: string | null;
  dealId?: string | null;
  type: ActivityType;
  source?: string;
  subject?: string;
  body?: string;
  metadata?: Prisma.InputJsonValue;
  occurredAt?: Date;
}) {
  await prisma.activity.create({
    data: {
      orgId: params.orgId,
      contactId: params.contactId ?? null,
      accountId: params.accountId ?? null,
      dealId: params.dealId ?? null,
      type: params.type,
      source: params.source,
      subject: params.subject,
      body: params.body,
      metadata: params.metadata ?? {},
      occurredAt: params.occurredAt ?? new Date(),
    },
  });
}
