/**
 * Kimi K2 client - the reasoning model for the Osrev agent swarm (Buddy +
 * Admin agents). Moonshot exposes an OpenAI-compatible Chat Completions API
 * with tool calling, so this is a thin fetch wrapper (no SDK dep), mirroring
 * the provider-client pattern used elsewhere.
 *
 * Config (env):
 *   KIMI_API_KEY    - Moonshot API key (Bearer). Unset => stub mode.
 *   KIMI_BASE_URL   - default https://api.moonshot.ai/v1
 *   KIMI_MODEL      - default kimi-k2-0905-preview (any K2 id; configurable)
 */

const BASE_URL = process.env.KIMI_BASE_URL || 'https://api.moonshot.ai/v1';
const MODEL = process.env.KIMI_MODEL || 'kimi-k2-0905-preview';

export function isKimiConfigured(): boolean {
  return Boolean(process.env.KIMI_API_KEY);
}

export class KimiNotConfiguredError extends Error {
  constructor() {
    super('KIMI_API_KEY is not set');
    this.name = 'KimiNotConfiguredError';
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface Tool {
  type: 'function';
  function: { name: string; description: string; parameters: object };
}

/**
 * One chat-completions turn. Returns the assistant message (which may carry
 * tool_calls). The caller runs the tool-call loop.
 */
export async function chat(opts: {
  messages: ChatMessage[];
  tools?: Tool[];
  temperature?: number;
}): Promise<ChatMessage> {
  if (!isKimiConfigured()) throw new KimiNotConfiguredError();

  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.KIMI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: MODEL,
      messages: opts.messages,
      ...(opts.tools && opts.tools.length ? { tools: opts.tools, tool_choice: 'auto' } : {}),
      temperature: opts.temperature ?? 0.3,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`[kimi] ${res.status} ${res.statusText}: ${body.slice(0, 400)}`);
  }
  const json: any = await res.json();
  const msg = json?.choices?.[0]?.message;
  if (!msg) throw new Error('[kimi] no message in response');
  return msg as ChatMessage;
}

export const kimiModel = MODEL;
