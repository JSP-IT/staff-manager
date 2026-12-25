import type { FastifyInstance, FastifyReply } from 'fastify';
import { audit } from '../audit.ts';
import { access, currentUser, type AppContext } from '../http.ts';
import { EmployeeService } from '../services/employees.ts';
import { ExportService } from '../services/exports.ts';
import { getRetention, previewRetention, RETENTION_FIELDS, saveRetention } from '../services/retention.ts';
import { idParams, periodQuery, retentionBody } from '../validation.ts';

/** Taking data out of the application, and how long it is kept in it. */
export function registerDataRoutes(app: FastifyInstance, ctx: AppContext): void {
  const exports = new ExportService(ctx, new EmployeeService(ctx));
  // The file name has no name of a person: it ends up in download histories.
  const file = (reply: FastifyReply, name: string, type: string) =>
    reply.type(type).header('Content-Disposition', `attachment; filename="staffmanager-${name}"`);

  app.get('/api/employees/:id/export', access('employee'), async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const content = await exports.person(currentUser(req), id);
    return file(reply, `person-${id}-${ctx.today()}.json`, 'application/json; charset=utf-8').send(JSON.stringify(content, null, 2));
  });

  app.get('/api/exports/people', access('admin'), async (req, reply) => {
    const user = currentUser(req);
    const content = await exports.people(user, user.locale);
    return file(reply, `people-${ctx.today()}.csv`, 'text/csv; charset=utf-8').send(content);
  });

  app.get('/api/exports/absences', access('admin'), async (req, reply) => {
    const user = currentUser(req);
    const period = periodQuery.parse(req.query);
    const content = await exports.absences(user, user.locale, period);
    return file(reply, `absences-${period.from}-${period.to}.csv`, 'text/csv; charset=utf-8').send(content);
  });

  app.get('/api/retention', access('admin'), async () => getRetention(ctx.db));

  /** What would be deleted with these settings. Changes nothing. */
  app.post('/api/retention/preview', access('admin'), async (req) => previewRetention(ctx.db, retentionBody.parse(req.body), ctx.today()));

  app.put('/api/retention', access('admin'), async (req, reply) => {
    const body = retentionBody.parse(req.body);
    await ctx.db.transaction(async (tx) => {
      const old = await getRetention(tx);
      const fields = RETENTION_FIELDS.filter((f) => old[f] !== body[f]);
      if (fields.length === 0) return;
      await saveRetention(tx, body);
      await audit(tx, ctx.now(), { actorId: currentUser(req).userId, action: 'settings.update', entity: 'settings', fields });
    });
    return reply.status(204).send();
  });
}
