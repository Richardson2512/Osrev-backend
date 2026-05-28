import { Request, Response, NextFunction } from 'express';
import { prisma } from '../db/client';

// v1 auth is stubbed: a single default org + user. The middleware attaches them to the
// request. (Real auth / multi-tenant resolution is a later phase.)
let cached: { orgId: string; userId: string } | null = null;

export async function getDevContext(): Promise<{ orgId: string; userId: string }> {
  if (cached) return cached;
  let org = await prisma.organization.findFirst({ orderBy: { createdAt: 'asc' } });
  if (!org) org = await prisma.organization.create({ data: { name: 'Demo Startup' } });
  let user = await prisma.user.findFirst({ where: { orgId: org.id } });
  if (!user) {
    user = await prisma.user.create({
      data: { orgId: org.id, name: 'Demo User', email: 'demo@osrev.dev', isOwner: true, seniorityLevel: 'C_SUITE' },
    });
  } else if (!user.isOwner) {
    // the sole dev user is the Org Owner so effectivePermission grants full access
    user = await prisma.user.update({ where: { id: user.id }, data: { isOwner: true, seniorityLevel: 'C_SUITE' } });
  }
  cached = { orgId: org.id, userId: user.id };
  return cached;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      orgId: string;
      userId: string;
    }
  }
}

export async function contextMiddleware(req: Request, _res: Response, next: NextFunction) {
  const ctx = await getDevContext();
  req.orgId = ctx.orgId;
  req.userId = ctx.userId;
  next();
}
