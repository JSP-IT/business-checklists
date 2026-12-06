import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../http.ts';
import { parse, requireRole, requireUser } from '../http.ts';
import { ruleOf } from '../services/checklists.ts';
import { nextOccurrences } from '../services/recurrence.ts';
import {
  categoryBody,
  duplicateBody,
  idParams,
  scheduleBody,
  templateBody,
  templatesQuery,
  versionParams,
} from '../validation.ts';

export async function registerTemplateRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // Categories: everyone can read them; managers maintain them.
  app.get('/api/categories', async (req) => {
    requireUser(req);
    return ctx.categories.list();
  });

  app.post('/api/categories', async (req, reply) => {
    requireRole(req, 'manager');
    return reply.status(201).send(ctx.categories.save(parse(categoryBody, req.body)));
  });

  app.put('/api/categories/:id', async (req) => {
    requireRole(req, 'manager');
    const { id } = parse(idParams, req.params);
    return ctx.categories.save(parse(categoryBody, req.body), id);
  });

  app.delete('/api/categories/:id', async (req, reply) => {
    requireRole(req, 'manager');
    ctx.categories.remove(parse(idParams, req.params).id);
    return reply.status(204).send();
  });

  // Templates: everyone can read them (employees start checklists from them); managers edit them.
  app.get('/api/templates', async (req) => {
    requireUser(req);
    const q = parse(templatesQuery, req.query);
    return ctx.templates.list({ q: q.q, categoryId: q.categoryId, archived: q.archived });
  });

  app.post('/api/templates', async (req, reply) => {
    const user = requireRole(req, 'manager');
    const id = ctx.templates.create(parse(templateBody, req.body), user);
    return reply.status(201).send(ctx.templates.get(id, ctx.schedules));
  });

  app.get('/api/templates/:id', async (req) => {
    requireUser(req);
    return ctx.templates.get(parse(idParams, req.params).id, ctx.schedules);
  });

  app.get('/api/templates/:id/versions/:version', async (req) => {
    requireUser(req);
    const { id, version } = parse(versionParams, req.params);
    return ctx.templates.version(id, version);
  });

  app.put('/api/templates/:id', async (req) => {
    const user = requireRole(req, 'manager');
    const { id } = parse(idParams, req.params);
    const result = ctx.templates.update(id, parse(templateBody, req.body), user);
    return { ...ctx.templates.get(id, ctx.schedules), newVersion: result.newVersion };
  });

  app.post('/api/templates/:id/duplicate', async (req, reply) => {
    const user = requireRole(req, 'manager');
    const { id } = parse(idParams, req.params);
    const copy = ctx.templates.duplicate(id, parse(duplicateBody, req.body).title, user);
    return reply.status(201).send({ id: copy });
  });

  app.post('/api/templates/:id/archive', async (req) => {
    requireRole(req, 'manager');
    const { id } = parse(idParams, req.params);
    ctx.templates.setArchived(id, true);
    return ctx.templates.get(id, ctx.schedules);
  });

  app.post('/api/templates/:id/restore', async (req) => {
    requireRole(req, 'manager');
    const { id } = parse(idParams, req.params);
    ctx.templates.setArchived(id, false);
    return ctx.templates.get(id, ctx.schedules);
  });

  // Schedules (recurrence rules) belong to a template.
  app.post('/api/templates/:id/schedules', async (req, reply) => {
    requireRole(req, 'manager');
    const { id } = parse(idParams, req.params);
    const schedule = ctx.schedules.save(id, parse(scheduleBody, req.body));
    ctx.checklists.generateDue();
    return reply.status(201).send(schedule);
  });

  app.put('/api/schedules/:id', async (req) => {
    requireRole(req, 'manager');
    const { id } = parse(idParams, req.params);
    const existing = ctx.schedules.get(id);
    const schedule = ctx.schedules.save(existing.templateId, parse(scheduleBody, req.body), id);
    ctx.checklists.generateDue();
    return schedule;
  });

  app.delete('/api/schedules/:id', async (req, reply) => {
    requireRole(req, 'manager');
    ctx.schedules.remove(parse(idParams, req.params).id);
    return reply.status(204).send();
  });

  /** Next dates of a rule that is being edited, so the form can show what it will do. Reads only. */
  app.post('/api/schedules/preview', async (req) => {
    requireRole(req, 'manager');
    const rule = parse(scheduleBody, req.body);
    return { dates: nextOccurrences(ruleOf(rule), ctx.today(), 5) };
  });
}
