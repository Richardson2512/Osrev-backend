import crypto from 'crypto';
import { OsrevEvent } from './types';

/**
 * In-process event bus (agent-hierarchy.md §4): typed, idempotent pub/sub for
 * admin<->admin coordination + pushing state up the chain. v1 is in-memory; the
 * interface is intentionally swappable for a durable bus (BullMQ/Redis) later
 * without touching agent code.
 *
 * Idempotent: an event id is delivered at most once, so reaction loops (e.g. the
 * signal -> rewrite loop) cannot run away.
 */

type Handler = (e: OsrevEvent) => void | Promise<void>;
interface Subscription {
  agentId: string;
  types: Set<string>; // event types, or '*' for all
  handler: Handler;
}

class EventBus {
  private subs: Subscription[] = [];
  private seen = new Set<string>(); // dedup window (in-process)

  subscribe(agentId: string, types: string[], handler: Handler): void {
    this.subs.push({ agentId, types: new Set(types), handler });
  }

  async publish(event: OsrevEvent): Promise<void> {
    if (!event.id) event.id = crypto.randomUUID();
    if (this.seen.has(event.id)) return; // idempotent: never double-deliver
    this.seen.add(event.id);
    console.log(`[bus] ${event.type} <- ${event.source} (${event.id.slice(0, 8)})`);
    const targets = this.subs.filter((s) => s.types.has(event.type) || s.types.has('*'));
    for (const t of targets) {
      try {
        await t.handler(event);
      } catch (err) {
        console.error(`[bus] ${t.agentId} failed handling ${event.type}:`, err);
      }
    }
  }
}

export const eventBus = new EventBus();
