import { Router } from 'express';
import { registry } from '../agents';
import { ActorContext } from '../agents/types';

/**
 * Agent runtime API. Lets the UI / buddy inspect the live agents and call the
 * query + command channels. Mounted under /api/agents (context middleware
 * attaches req.orgId/userId), so every call carries an ActorContext.
 */
export const agents = Router();

agents.get('/', (_req, res) => {
  res.json({ agents: registry.list() });
});

agents.post('/query', async (req, res) => {
  const ctx: ActorContext = { orgId: req.orgId, userId: req.userId, via: 'user' };
  try {
    const result = await registry.routeQuery({
      capability: req.body.capability,
      params: req.body.params ?? {},
      ctx,
    });
    res.json(result);
  } catch (e: any) {
    res.status(400).json({ error: e?.message ?? String(e) });
  }
});

agents.post('/command', async (req, res) => {
  const ctx: ActorContext = { orgId: req.orgId, userId: req.userId, via: 'user' };
  const result = await registry.routeCommand({
    action: req.body.action,
    params: req.body.params ?? {},
    ctx,
  });
  res.status(result.ok ? 200 : 400).json(result);
});
