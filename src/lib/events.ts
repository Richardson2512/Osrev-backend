import crypto from 'crypto';
import { eventBus } from '../agents/eventBus';
import { DomainName } from '../agents/types';

/**
 * Publish a typed event onto the in-process bus from a service (i.e. outside an
 * agent class). Mirrors BaseAgent.emit() so service-originated events
 * (lead.captured, visitor.identified, ...) reach the same subscribers and
 * idempotency window as agent-originated ones.
 */
export function publishEvent(
  type: string,
  domain: DomainName | 'system',
  source: string,
  payload: any,
): Promise<void> {
  return eventBus.publish({
    id: crypto.randomUUID(),
    type,
    domain,
    source,
    payload,
    occurredAt: new Date().toISOString(),
  });
}
