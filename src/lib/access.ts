import { prisma } from '../db/client';
import { ActorContext } from '../agents/types';

/**
 * Access control - the implementation of effectivePermission(user, resource, action)
 * from docs/architecture/access-control.md. Posture: open-by-default for general
 * info, minus explicit gates, minus sensitive-by-default categories, intersected
 * with functional-role + seniority for writes. Owner / C-suite are privileged.
 *
 * Resolved here (the access seam the CRM Admin + other Admins call), never in Buddy.
 */

export type Action = 'read' | 'create' | 'update' | 'delete' | 'configure';

export interface ResourceRef {
  type: string;            // 'Contact' | 'Account' | 'Deal' | 'commission' | 'contract' | ...
  id?: string;
  ownerId?: string | null; // record owner - for self / management-chain checks
  sensitive?: boolean;     // compensation / contracts / perf reviews
  domain?: string;         // functional domain for write checks (crm, outreach, ...)
}

export interface PermissionDecision {
  allow: boolean;
  reason: string;
}

async function loadActor(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, seniorityLevel: true, isOwner: true, managerId: true },
  });
}

/** True if `viewerId` is the subject or somewhere in the subject's upward manager chain. */
async function inUpwardChain(viewerId: string, subjectId: string): Promise<boolean> {
  let cursor: string | null = subjectId;
  const guard = new Set<string>();
  while (cursor && !guard.has(cursor)) {
    if (cursor === viewerId) return true;
    guard.add(cursor);
    const u: { managerId: string | null } | null = await prisma.user.findUnique({
      where: { id: cursor },
      select: { managerId: true },
    });
    cursor = u?.managerId ?? null;
  }
  return false;
}

async function isGated(orgId: string, actor: { seniorityLevel: string }, resource: ResourceRef): Promise<boolean> {
  if (!resource.id) return false;
  const gates = await prisma.gate.findMany({
    where: { orgId, resourceType: resource.type, resourceId: resource.id },
  });
  // v1: a BELOW gate hides the resource from everyone not explicitly privileged
  // (Owner/C-suite already short-circuit before this is called).
  return gates.length > 0;
}

const RANK: Record<string, number> = { EMPLOYEE: 0, MANAGER: 1, DIRECTOR: 2, VP: 3, C_SUITE: 4 };

async function hasWriteRole(userId: string, resource: ResourceRef, action: Action): Promise<boolean> {
  const domain = resource.domain ?? 'crm';
  const roles = await prisma.domainRole.findMany({ where: { userId, domain } });
  const need = action === 'configure' ? ['CONFIGURE'] : ['EDIT', 'CONFIGURE'];
  return roles.some((r) => need.includes(r.capability));
}

export async function effectivePermission(
  ctx: ActorContext,
  resource: ResourceRef,
  action: Action,
): Promise<PermissionDecision> {
  // Agent-originated system writes (via != 'user') act with the org's authority;
  // they are still audited at the call site.
  if (ctx.via && ctx.via !== 'user') return { allow: true, reason: 'agent-actor' };

  const actor = await loadActor(ctx.userId);
  if (!actor) return { allow: false, reason: 'no-user' };
  const privileged = actor.isOwner || actor.seniorityLevel === 'C_SUITE';

  // 1. sensitive category - deny-by-default (self + upward chain + Owner/C-suite)
  if (resource.sensitive) {
    if (privileged) return { allow: true, reason: 'owner/csuite' };
    if (resource.ownerId && resource.ownerId === actor.id) return { allow: true, reason: 'self' };
    if (resource.ownerId && (await inUpwardChain(actor.id, resource.ownerId)))
      return { allow: true, reason: 'manager-chain' };
    return { allow: false, reason: 'sensitive-deny' };
  }

  if (privileged) return { allow: true, reason: 'owner/csuite' };

  // 2. explicit gate
  if (await isGated(ctx.orgId, actor, resource)) return { allow: false, reason: 'gated' };

  // 3. general read - open by default
  if (action === 'read') return { allow: true, reason: 'open-default' };

  // 4. write - requires a functional role with EDIT+ in the resource's domain
  return (await hasWriteRole(actor.id, resource, action))
    ? { allow: true, reason: 'role' }
    : { allow: false, reason: 'no-edit-role' };
}

/**
 * Filter a list of records to those the actor may read. Owner/C-suite fast-path
 * (no per-row queries); otherwise applies gates + sensitivity per row.
 */
export async function filterReadable<T extends { id: string; ownerId?: string | null }>(
  ctx: ActorContext,
  resourceType: string,
  rows: T[],
  opts: { sensitive?: boolean } = {},
): Promise<T[]> {
  if (ctx.via && ctx.via !== 'user') return rows;
  const actor = await loadActor(ctx.userId);
  if (actor && (actor.isOwner || actor.seniorityLevel === 'C_SUITE')) return rows;
  const out: T[] = [];
  for (const r of rows) {
    const d = await effectivePermission(
      ctx,
      { type: resourceType, id: r.id, ownerId: r.ownerId ?? null, sensitive: opts.sensitive },
      'read',
    );
    if (d.allow) out.push(r);
  }
  return out;
}
