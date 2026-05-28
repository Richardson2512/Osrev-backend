/**
 * Agent runtime entry point. `bootstrapAgents()` is called once at API startup
 * to register the live agents with the registry (which auto-wires their event
 * subscriptions). New agents are added here as they are promoted from the v0
 * workers / built per docs/architecture/agents-detail.md.
 */
import { registry } from './registry';
import { CrmAdminAgent } from './crmAdmin';
import { OutreachAdminAgent } from './outreachAdmin';
import { EnrichmentAgent } from './enrichmentAgent';
import { ColdEmailAgent } from './coldEmailAgent';
import { InboundAdminAgent } from './inboundAdmin';
import { SalesIntelAdminAgent } from './salesIntelAdmin';
import { ContractsAdminAgent } from './contractsAdmin';
import { CanvasAdminAgent, TaskManagementAgent, ProjectManagementAgent } from './canvasAgents';
import { AdsAdminAgent } from './adsAdmin';

export { registry } from './registry';
export { eventBus } from './eventBus';
export * from './types';

let booted = false;

export function bootstrapAgents(): void {
  if (booted) return;
  booted = true;
  // Admins (Buddy talks to these)
  registry.register(new CrmAdminAgent());
  registry.register(new OutreachAdminAgent());
  registry.register(new InboundAdminAgent());
  registry.register(new SalesIntelAdminAgent());
  registry.register(new ContractsAdminAgent());
  registry.register(new CanvasAdminAgent());
  registry.register(new AdsAdminAgent());
  // individual agents (supervised by their domain Admin)
  registry.register(new EnrichmentAgent());
  registry.register(new ColdEmailAgent());
  registry.register(new TaskManagementAgent());
  registry.register(new ProjectManagementAgent());
  console.log('[agents] runtime bootstrapped');
}
