import crypto from 'crypto';
import { eventBus } from './eventBus';
import { prisma } from '../db/client';
import {
  ActorContext,
  AgentMode,
  AgentTier,
  Command,
  CommandResult,
  DomainName,
  OsrevEvent,
  Query,
  QueryResult,
} from './types';

/**
 * Uniform agent contract (agent-hierarchy.md §8). Every agent - Admin or
 * individual - exposes: id/domain/tier/mode, the query capabilities it answers,
 * the command actions it executes, the event types it subscribes to, and
 * handleQuery / handleCommand / onEvent. emit() publishes up the event bus.
 */
export abstract class BaseAgent {
  abstract id: string;
  abstract domain: DomainName;
  abstract tier: AgentTier;
  mode: AgentMode = 'observe';

  /** query capability strings this agent answers (the read channel). */
  capabilities: string[] = [];
  /** command action strings this agent executes (the command channel). */
  actions: string[] = [];
  /** event types this agent consumes off the bus. */
  subscriptions: string[] = [];
  /**
   * Optional per-capability description + JSON-schema params, used to build
   * the tool list the Buddy hands to Kimi. Keyed by capability string.
   */
  specs: Record<string, { description: string; parameters: object }> = {};

  async handleQuery(q: Query): Promise<QueryResult> {
    throw new Error(`${this.id}: no handler for capability "${q.capability}"`);
  }

  async handleCommand(c: Command): Promise<CommandResult> {
    return { ok: false, error: `${this.id}: no handler for action "${c.action}"` };
  }

  /** Override to react to subscribed events. Default: no-op. */
  async onEvent(_e: OsrevEvent): Promise<void> {}

  /** Publish a typed event up the bus. */
  protected async emit(type: string, payload: any, _ctx?: ActorContext): Promise<void> {
    await eventBus.publish({
      id: crypto.randomUUID(),
      type,
      domain: this.domain,
      source: this.id,
      payload,
      occurredAt: new Date().toISOString(),
    });
  }

  /**
   * SUGGEST mode: instead of acting, record a Proposal for the user to approve
   * via Buddy (the proactive inbox). On approval the stored command is dispatched
   * back to this agent. Returns the proposal id.
   */
  protected async propose(
    action: string,
    params: any,
    opts: { orgId: string; rationale?: string; preview?: string },
  ): Promise<string> {
    const row = await prisma.proposal.create({
      data: {
        orgId: opts.orgId,
        agentId: this.id,
        action,
        params: params ?? {},
        rationale: opts.rationale,
        preview: opts.preview,
      },
    });
    await this.emit('proposal.created', { id: row.id, action, agentId: this.id });
    return row.id;
  }
}
