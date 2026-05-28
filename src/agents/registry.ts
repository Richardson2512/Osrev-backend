import { BaseAgent } from './BaseAgent';
import { eventBus } from './eventBus';
import { Command, CommandResult, Query, QueryResult } from './types';

/**
 * Agent registry + dispatch (agent-hierarchy.md §10 step 1). Holds the live
 * agents, auto-wires their subscriptions to the event bus, and routes queries
 * (by capability) + commands (by action) to the owning agent. This is what
 * Buddy/Admins call instead of touching data directly.
 */
class AgentRegistry {
  private agents = new Map<string, BaseAgent>();

  register(agent: BaseAgent): void {
    if (this.agents.has(agent.id)) throw new Error(`duplicate agent id: ${agent.id}`);
    this.agents.set(agent.id, agent);
    if (agent.subscriptions.length) {
      eventBus.subscribe(agent.id, agent.subscriptions, (e) => agent.onEvent(e));
    }
    console.log(
      `[registry] + ${agent.id} (${agent.tier}/${agent.domain}) ` +
        `caps=[${agent.capabilities.join(', ')}] actions=[${agent.actions.join(', ')}]`,
    );
  }

  get(id: string): BaseAgent | undefined {
    return this.agents.get(id);
  }

  list() {
    return [...this.agents.values()].map((a) => ({
      id: a.id,
      domain: a.domain,
      tier: a.tier,
      mode: a.mode,
      capabilities: a.capabilities,
      actions: a.actions,
      subscriptions: a.subscriptions,
      specs: a.specs,
    }));
  }

  async routeQuery(q: Query): Promise<QueryResult> {
    const agent = [...this.agents.values()].find((a) => a.capabilities.includes(q.capability));
    if (!agent) throw new Error(`no agent answers capability: ${q.capability}`);
    return agent.handleQuery(q);
  }

  async routeCommand(c: Command): Promise<CommandResult> {
    const agent = [...this.agents.values()].find((a) => a.actions.includes(c.action));
    if (!agent) return { ok: false, error: `no agent handles action: ${c.action}` };
    return agent.handleCommand(c);
  }
}

export const registry = new AgentRegistry();
