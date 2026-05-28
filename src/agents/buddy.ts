import { registry } from './registry';
import { ActorContext } from './types';
import { chat, ChatMessage, Tool, isKimiConfigured } from '../services/kimiClient';

/**
 * Buddy orchestrator (agent-hierarchy.md §1, §9) - the top of the swarm, powered
 * by Kimi K2. It NEVER touches data directly: it plans which Admin-agent
 * capabilities to call, fans them out through the registry, then consolidates
 * the structured results into one grounded, conversational answer. It talks
 * only to Admin-tier agents (the swarm coordinates beneath them).
 */

const SYSTEM = `You are Buddy, the orchestrator of Osrev (the revenue OS for startups).
You do not access data yourself. You answer by calling the available tools, which are
capabilities exposed by the platform's domain Admin agents (CRM, etc.). Plan which tools to
call, call them, then answer the user conversationally and concisely, grounded ONLY in the
tool results. Never invent data or use outside knowledge about the user's business. If the
tools cannot answer, say so plainly. Prefer a short, direct answer over a long one.`;

const MAX_TURNS = 5;

/** Build the tool list from the registry's Admin agents (capabilities + specs). */
function buildTools(): Tool[] {
  const tools: Tool[] = [];
  for (const a of registry.list()) {
    if (a.tier !== 'admin') continue; // Buddy talks to Admins only
    for (const cap of a.capabilities) {
      const spec = (a.specs as any)?.[cap];
      tools.push({
        type: 'function',
        function: {
          name: cap.replace(/\./g, '_'),
          description: spec?.description ?? cap,
          parameters: spec?.parameters ?? { type: 'object', properties: {} },
        },
      });
    }
  }
  return tools;
}

function toContactItem(c: any) {
  return {
    id: c.id,
    name: [c.firstName, c.lastName].filter(Boolean).join(' ') || c.email || 'Contact',
    sub: c.title || c.email || '',
    stage: c.lifecycleStage,
  };
}

export interface BuddyReply {
  answer: string;
  items?: any[];
  model: 'kimi' | 'fallback';
}

/**
 * Ask Buddy. Runs the Kimi tool-call loop over the registry. Throws if Kimi is
 * not configured (the route falls back to the v0 intent matcher).
 */
export async function ask(message: string, ctx: ActorContext): Promise<BuddyReply> {
  if (!isKimiConfigured()) throw new Error('kimi-not-configured');

  const tools = buildTools();
  const messages: ChatMessage[] = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: message },
  ];
  const collectedItems: any[] = [];

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const reply = await chat({ messages, tools });
    messages.push(reply);

    if (reply.tool_calls && reply.tool_calls.length) {
      for (const tc of reply.tool_calls) {
        const capability = tc.function.name.replace(/_/g, '.');
        let params: any = {};
        try {
          params = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          /* leave params empty on bad JSON */
        }
        let content: string;
        try {
          const result = await registry.routeQuery({ capability, params, ctx });
          // surface contact rows to the UI as clickable items
          const d: any = result.data;
          if (Array.isArray(d)) d.forEach((row) => row?.firstName !== undefined && collectedItems.push(toContactItem(row)));
          else if (d?.firstName !== undefined) collectedItems.push(toContactItem(d));
          content = JSON.stringify(result).slice(0, 8000);
        } catch (e: any) {
          content = JSON.stringify({ error: e?.message ?? String(e) });
        }
        messages.push({ role: 'tool', tool_call_id: tc.id, content });
      }
      continue; // let Kimi read the tool results and continue
    }

    // No tool calls -> final answer.
    return {
      answer: reply.content ?? '',
      items: collectedItems.length ? collectedItems : undefined,
      model: 'kimi',
    };
  }

  return { answer: 'I gathered some data but could not finish reasoning - please rephrase.', items: collectedItems.length ? collectedItems : undefined, model: 'kimi' };
}
