/**
 * Object taxonomy for the Osrev agent runtime.
 * Mirrors docs/architecture/agent-hierarchy.md §7-8 (Event / Query / Command / contract).
 */

export type AgentTier = 'admin' | 'individual';
export type AgentMode = 'observe' | 'suggest' | 'enforce';

export type DomainName =
  | 'sales-intel'
  | 'inbound'
  | 'ads'
  | 'outreach'
  | 'crm'
  | 'contracts'
  | 'canvas';

/**
 * Who/what is acting. Threaded through every query + command so the owning
 * Admin can resolve effectivePermission (access-control.md) and audit.
 * `via` is 'user' for human-originated calls, or the acting agent's id.
 */
export interface ActorContext {
  orgId: string;
  userId: string;
  via?: string;
}

export interface OsrevEvent<T = any> {
  id: string;            // idempotency key (dedup at the bus)
  type: string;          // e.g. 'crm.record.updated', 'signal.detected'
  domain: DomainName | 'system';
  source: string;        // emitting agent id or subsystem
  payload: T;
  occurredAt: string;    // ISO
}

export interface Query<P = any> {
  capability: string;    // e.g. 'crm.contact.get'
  params: P;
  ctx: ActorContext;
}
export interface QueryResult<D = any> {
  data: D;
  asOf: string;          // ISO
}

export interface Command<P = any> {
  action: string;        // e.g. 'crm.contact.update'
  params: P;
  ctx: ActorContext;
}
export interface CommandResult {
  ok: boolean;
  effect?: any;
  error?: string;
}
