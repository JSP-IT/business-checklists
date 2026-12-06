import type { FastifyInstance, FastifyReply } from 'fastify';
import type { AppContext } from '../http.ts';
import { parse, requireRole, requireUser } from '../http.ts';
import { isManager } from '../services/checklists.ts';
import { checklistToPdf } from '../export/pdf.ts';
import { checklistsToCsv } from '../export/csv.ts';
import type { Lang } from '../export/labels.ts';
import { getSettings } from './admin.ts';
import {
  checklistsQuery,
  commentBody,
  createChecklistBody,
  exportQuery,
  idParams,
  itemBody,
  itemParams,
  noteBody,
  updateChecklistBody,
} from '../validation.ts';

/** File name part from a title: letters, digits and dashes only. */
export function slug(title: string): string {
  const s = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return s || 'checklist';
}

function attachment(reply: FastifyReply, type: string, filename: string): FastifyReply {
  return reply.type(type).header('Content-Disposition', `attachment; filename="${filename}"`);
}

export async function registerChecklistRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // Scheduled checklists are created when anyone looks at their work, in addition to the background timer.
  const generate = () => ctx.checklists.generateDue();

  app.get('/api/dashboard', async (req) => {
    const user = requireUser(req);
    generate();
    return ctx.checklists.dashboard(user);
  });

  app.get('/api/checklists', async (req) => {
    const user = requireUser(req);
    generate();
    const q = parse(checklistsQuery, req.query);
    return ctx.checklists.list(user, q);
  });

  /** Completed (or otherwise filtered) checklists as CSV, one row per item. */
  app.get('/api/checklists/export.csv', async (req, reply) => {
    const user = requireUser(req);
    const q = parse(checklistsQuery, req.query);
    const lang: Lang = parse(exportQuery, req.query).lang ?? user.locale;
    const details = ctx.checklists.ids(user, q).map((id) => ctx.checklists.get(id, user));
    return attachment(reply, 'text/csv; charset=utf-8', `checklists-${ctx.today()}.csv`).send(checklistsToCsv(details, lang));
  });

  /** Starts a checklist from a template. Employees can start one for themselves only. */
  app.post('/api/checklists', async (req, reply) => {
    const user = requireUser(req);
    const body = parse(createChecklistBody, req.body);
    const assigneeId = isManager(user) ? body.assigneeId : user.id;
    const id = ctx.checklists.create(body.templateId, { dueDate: body.dueDate, assigneeId, title: body.title }, user);
    return reply.status(201).send(ctx.checklists.get(id!, user));
  });

  app.get('/api/checklists/:id', async (req) => {
    const user = requireUser(req);
    return ctx.checklists.get(parse(idParams, req.params).id, user);
  });

  app.patch('/api/checklists/:id', async (req) => {
    const user = requireRole(req, 'manager');
    const { id } = parse(idParams, req.params);
    ctx.checklists.update(id, parse(updateChecklistBody, req.body), user);
    return ctx.checklists.get(id, user);
  });

  app.delete('/api/checklists/:id', async (req, reply) => {
    const user = requireRole(req, 'admin');
    ctx.checklists.remove(parse(idParams, req.params).id, user);
    return reply.status(204).send();
  });

  app.patch('/api/checklists/:id/items/:itemId', async (req) => {
    const user = requireUser(req);
    const { id, itemId } = parse(itemParams, req.params);
    return ctx.checklists.setItem(id, itemId, parse(itemBody, req.body), user);
  });

  app.post('/api/checklists/:id/complete', async (req) => {
    const user = requireUser(req);
    const { id } = parse(idParams, req.params);
    return ctx.checklists.complete(id, parse(noteBody, req.body).note, user);
  });

  app.post('/api/checklists/:id/cancel', async (req) => {
    const user = requireRole(req, 'manager');
    const { id } = parse(idParams, req.params);
    return ctx.checklists.cancel(id, parse(noteBody, req.body).note, user);
  });

  app.post('/api/checklists/:id/reopen', async (req) => {
    const user = requireRole(req, 'manager');
    return ctx.checklists.reopen(parse(idParams, req.params).id, user);
  });

  app.post('/api/checklists/:id/comments', async (req, reply) => {
    const user = requireUser(req);
    const { id } = parse(idParams, req.params);
    return reply.status(201).send(ctx.checklists.addComment(id, parse(commentBody, req.body).body, user));
  });

  app.get('/api/checklists/:id/export.pdf', async (req, reply) => {
    const user = requireUser(req);
    const { id } = parse(idParams, req.params);
    const lang: Lang = parse(exportQuery, req.query).lang ?? user.locale;
    const c = ctx.checklists.get(id, user);
    const pdf = await checklistToPdf(c, lang, getSettings(ctx).organizationName, ctx.now());
    return attachment(reply, 'application/pdf', `${slug(c.title)}-${c.dueDate}.pdf`).send(pdf);
  });

  app.get('/api/checklists/:id/export.csv', async (req, reply) => {
    const user = requireUser(req);
    const { id } = parse(idParams, req.params);
    const lang: Lang = parse(exportQuery, req.query).lang ?? user.locale;
    const c = ctx.checklists.get(id, user);
    return attachment(reply, 'text/csv; charset=utf-8', `${slug(c.title)}-${c.dueDate}.csv`).send(checklistsToCsv([c], lang));
  });
}
