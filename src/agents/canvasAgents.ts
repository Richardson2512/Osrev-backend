import { BaseAgent } from './BaseAgent';
import { prisma } from '../db/client';
import { Command, CommandResult, OsrevEvent, Query, QueryResult } from './types';

/**
 * Canvas domain (agents-detail.md §G) - the team's Notion. The Canvas Admin is
 * the write-path for agent-contributed content + the ingestion pipeline (human
 * pages ingest only when knowledgeSource=true; agent pages always). It supervises
 * the Task-management (G2) and Project-management (G1) agents.
 */
export class CanvasAdminAgent extends BaseAgent {
  id = 'canvas-admin';
  domain = 'canvas' as const;
  tier = 'admin' as const;
  mode = 'enforce' as const;

  capabilities = ['canvas.pages.list', 'canvas.page.get'];
  actions = ['canvas.page.create', 'canvas.page.update'];
  subscriptions = ['transcript.ready'];

  specs = {
    'canvas.pages.list': {
      description: 'List Canvas pages, optionally for a bound record (refType/refId).',
      parameters: { type: 'object', properties: { refType: { type: 'string' }, refId: { type: 'string' } } },
    },
    'canvas.page.get': {
      description: 'Get one Canvas page by id (with its block body).',
      parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    },
  };

  async handleQuery(q: Query): Promise<QueryResult> {
    const { orgId } = q.ctx;
    const asOf = new Date().toISOString();
    if (q.capability === 'canvas.pages.list') {
      const { refType, refId } = q.params;
      const data = await prisma.canvasPage.findMany({
        where: { orgId, ...(refType ? { refType } : {}), ...(refId ? { refId } : {}) },
        select: { id: true, title: true, refType: true, refId: true, authorType: true, knowledgeSource: true, updatedAt: true },
        orderBy: { updatedAt: 'desc' }, take: 100,
      });
      return { data, asOf };
    }
    if (q.capability === 'canvas.page.get') {
      const data = await prisma.canvasPage.findFirst({ where: { id: q.params.id, orgId } });
      return { data, asOf };
    }
    return super.handleQuery(q);
  }

  async handleCommand(c: Command): Promise<CommandResult> {
    const { orgId, userId, via } = c.ctx;
    if (c.action === 'canvas.page.create') {
      const { title, parentId, refType, refId, body, knowledgeSource, authorType } = c.params;
      const isAgent = (via && via !== 'user') || authorType === 'AGENT';
      const page = await prisma.canvasPage.create({
        data: {
          orgId, parentId, refType, refId, title: title ?? 'Untitled',
          authorType: isAgent ? 'AGENT' : 'USER',
          // agent-dropped pages always ingest; human pages only when toggled on
          knowledgeSource: isAgent ? true : Boolean(knowledgeSource),
          body: body ?? {},
          createdById: userId,
        },
      });
      if (page.knowledgeSource) {
        // ingestion pipeline seam: embed + structured-extract into the vector DB
        console.log(`[canvas-admin] ingest page ${page.id} into knowledge vector DB`);
      }
      await this.emit('canvas.page.created', { id: page.id, refType, refId });
      return { ok: true, effect: { id: page.id } };
    }
    if (c.action === 'canvas.page.update') {
      const { id, fields } = c.params;
      const exists = await prisma.canvasPage.findFirst({ where: { id, orgId } });
      if (!exists) return { ok: false, error: 'page not found' };
      const page = await prisma.canvasPage.update({ where: { id }, data: fields });
      // re-ingest (or de-index) on knowledgeSource change / content edit
      console.log(`[canvas-admin] page ${id} updated; knowledgeSource=${page.knowledgeSource} -> ${page.knowledgeSource ? 're-ingest' : 'de-index'}`);
      await this.emit('canvas.page.updated', { id });
      return { ok: true, effect: { id } };
    }
    return super.handleCommand(c);
  }

  /** A finished call transcript becomes a knowledge-source Canvas page (always ingested). */
  async onEvent(e: OsrevEvent): Promise<void> {
    if (e.type === 'transcript.ready') {
      console.log(`[canvas-admin] transcript.ready -> save recording/transcript page + CRM link-back`);
    }
  }
}

/** Task-management agent (G2): task lifecycle + CRM link-backs. */
export class TaskManagementAgent extends BaseAgent {
  id = 'task-agent';
  domain = 'canvas' as const;
  tier = 'individual' as const;
  mode = 'enforce' as const;

  capabilities = ['canvas.tasks.forUser', 'canvas.tasks.overdue', 'canvas.tasks.forRecord'];
  actions = ['canvas.task.create', 'canvas.task.update', 'canvas.task.complete'];
  subscriptions = ['call.analyzed'];

  specs = {
    'canvas.tasks.forUser': {
      description: 'Tasks assigned to a user (defaults to the requester); optional status.',
      parameters: { type: 'object', properties: { userId: { type: 'string' }, status: { type: 'string' } } },
    },
    'canvas.tasks.overdue': { description: 'Tasks past their due date and not done.', parameters: { type: 'object', properties: {} } },
    'canvas.tasks.forRecord': {
      description: 'Tasks linked to a CRM record.',
      parameters: { type: 'object', properties: { type: { type: 'string' }, id: { type: 'string' } }, required: ['type', 'id'] },
    },
  };

  async handleQuery(q: Query): Promise<QueryResult> {
    const { orgId, userId } = q.ctx;
    const asOf = new Date().toISOString();
    switch (q.capability) {
      case 'canvas.tasks.forUser': {
        const data = await prisma.canvasTask.findMany({
          where: { orgId, assigneeId: q.params.userId ?? userId, ...(q.params.status ? { status: q.params.status } : {}) },
          orderBy: { dueAt: 'asc' }, take: 100,
        });
        return { data, asOf };
      }
      case 'canvas.tasks.overdue': {
        const data = await prisma.canvasTask.findMany({
          where: { orgId, status: { not: 'done' }, dueAt: { lt: new Date() } },
          orderBy: { dueAt: 'asc' }, take: 100,
        });
        return { data, asOf };
      }
      case 'canvas.tasks.forRecord': {
        const data = await prisma.canvasTask.findMany({
          where: { orgId, linkedType: q.params.type, linkedId: q.params.id },
          orderBy: { createdAt: 'desc' },
        });
        return { data, asOf };
      }
      default:
        return super.handleQuery(q);
    }
  }

  async handleCommand(c: Command): Promise<CommandResult> {
    const { orgId, userId, via } = c.ctx;
    switch (c.action) {
      case 'canvas.task.create': {
        const p = c.params;
        const task = await prisma.canvasTask.create({
          data: {
            orgId, projectId: p.projectId, title: p.title ?? 'Task', description: p.description,
            assigneeId: p.assigneeId ?? userId, creatorType: via && via !== 'user' ? 'agent' : 'user',
            dueAt: p.dueAt ? new Date(p.dueAt) : null, linkedType: p.linkedType, linkedId: p.linkedId,
            guests: p.guests ?? [],
          },
        });
        await this.emit('task.created', { id: task.id, projectId: task.projectId, assigneeId: task.assigneeId });
        return { ok: true, effect: { id: task.id } };
      }
      case 'canvas.task.update': {
        const { id, fields } = c.params;
        const exists = await prisma.canvasTask.findFirst({ where: { id, orgId } });
        if (!exists) return { ok: false, error: 'task not found' };
        await prisma.canvasTask.update({ where: { id }, data: fields });
        return { ok: true, effect: { id } };
      }
      case 'canvas.task.complete': {
        const { id } = c.params;
        const exists = await prisma.canvasTask.findFirst({ where: { id, orgId } });
        if (!exists) return { ok: false, error: 'task not found' };
        await prisma.canvasTask.update({ where: { id }, data: { status: 'done' } });
        await this.emit('task.completed', { id, projectId: exists.projectId });
        return { ok: true, effect: { id, status: 'done' } };
      }
      default:
        return super.handleCommand(c);
    }
  }

  async onEvent(e: OsrevEvent): Promise<void> {
    if (e.type === 'call.analyzed') console.log('[task-agent] call.analyzed -> propose follow-up tasks');
  }
}

/** Project-management agent (G1): projects, rollups, at-risk flags. */
export class ProjectManagementAgent extends BaseAgent {
  id = 'project-agent';
  domain = 'canvas' as const;
  tier = 'individual' as const;
  mode = 'suggest' as const;

  capabilities = ['canvas.projects.list', 'canvas.project.status'];
  actions = ['canvas.project.create'];
  subscriptions = ['task.created', 'task.completed', 'task.overdue'];

  specs = {
    'canvas.projects.list': { description: 'List projects with status + health.', parameters: { type: 'object', properties: {} } },
    'canvas.project.status': {
      description: 'A project with its tasks + progress rollup.',
      parameters: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] },
    },
  };

  async handleQuery(q: Query): Promise<QueryResult> {
    const { orgId } = q.ctx;
    const asOf = new Date().toISOString();
    if (q.capability === 'canvas.projects.list') {
      const data = await prisma.canvasProject.findMany({ where: { orgId }, orderBy: { updatedAt: 'desc' }, take: 100 });
      return { data, asOf };
    }
    if (q.capability === 'canvas.project.status') {
      const project = await prisma.canvasProject.findFirst({ where: { id: q.params.projectId, orgId }, include: { tasks: true } });
      if (!project) return { data: null, asOf };
      const done = project.tasks.filter((t) => t.status === 'done').length;
      return { data: { ...project, progress: { done, total: project.tasks.length } }, asOf };
    }
    return super.handleQuery(q);
  }

  async handleCommand(c: Command): Promise<CommandResult> {
    const { orgId, userId } = c.ctx;
    if (c.action === 'canvas.project.create') {
      const p = c.params;
      const project = await prisma.canvasProject.create({
        data: { orgId, name: p.name ?? 'Project', description: p.description, ownerId: p.ownerId ?? userId, dueAt: p.dueAt ? new Date(p.dueAt) : null },
      });
      await this.emit('project.created', { id: project.id });
      return { ok: true, effect: { id: project.id } };
    }
    return super.handleCommand(c);
  }

  async onEvent(e: OsrevEvent): Promise<void> {
    if (e.type === 'task.overdue') console.log('[project-agent] task.overdue -> recompute project health (at_risk?)');
  }
}
