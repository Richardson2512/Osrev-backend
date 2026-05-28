import { Router } from 'express';
import { listPending, approve, decline } from '../lib/proposals';
import { ActorContext } from '../agents/types';

/**
 * Proposals API = the proactive inbox + the SUGGEST approval gate. Buddy renders
 * the pending list; approving dispatches the stored command (Flow D).
 */
export const proposals = Router();

function ctx(req: any): ActorContext {
  return { orgId: req.orgId, userId: req.userId, via: 'user' };
}

proposals.get('/', async (req, res) => {
  res.json({ proposals: await listPending(req.orgId) });
});

proposals.post('/:id/approve', async (req, res) => {
  const result = await approve(req.orgId, req.params.id, ctx(req));
  res.status(result.ok ? 200 : 400).json(result);
});

proposals.post('/:id/decline', async (req, res) => {
  const result = await decline(req.orgId, req.params.id, ctx(req));
  res.status(result.ok ? 200 : 400).json(result);
});
