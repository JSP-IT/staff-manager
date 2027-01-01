// The interfaces of Business Suite, version 1 of its integration contract. `suite` routes take an access token
// of the single sign-on provider and answer 404 without single sign-on. docs/api.md describes them.
import type { FastifyInstance } from 'fastify';
import { audit } from '../audit.ts';
import { APP_NAMES } from '../auth/sso-messages.ts';
import { APP_ID } from '../config.ts';
import { todayIn } from '../dates.ts';
import type { Queryable } from '../db/database.ts';
import { access, currentUser, type AppContext } from '../http.ts';
import { AbsenceService } from '../services/absences.ts';
import { EmployeeService } from '../services/employees.ts';
import { addDemo, demoState, lockDemo, removeDemo } from '../suite/demo.ts';
import { SuiteItems } from '../suite/items.ts';
import { exportDocument, IMPORT_BODY_LIMIT, importBody, importDocument, ImportRefused, importStatus } from '../suite/transfer.ts';
import { absencesQuery, agendaQuery, demoQuery, feedQuery, idParams, newcomersQuery, notificationsQuery, peopleQuery } from '../validation.ts';

const NOTIFICATION_DAYS = 30;
const MAX_NEWCOMERS = 200;

export function registerSuiteRoutes(app: FastifyInstance, ctx: AppContext): void {
  const employees = new EmployeeService(ctx);
  const absences = new AbsenceService(ctx, employees);
  const items = new SuiteItems(ctx, absences);
  const answer = (content: object) => ({ contract: 1, app: APP_ID, ...content });
  const zone = ctx.config.timeZone;

  app.get('/api/suite/summary', access('suite'), async (req) => answer({ items: await items.summary(currentUser(req)) }));

  app.get('/api/suite/feed', access('suite'), async (req) => {
    const { tz = zone, date = todayIn(tz, ctx.now()) } = feedQuery.parse(req.query);
    return answer({ date, items: await items.feed(currentUser(req), date, tz) });
  });

  app.get('/api/suite/agenda', access('suite'), async (req) => {
    const { from, to, tz = zone, scope } = agendaQuery.parse(req.query);
    return answer({ from, to, items: await items.agenda(currentUser(req), from, to, tz, scope === 'all') });
  });

  app.get('/api/suite/notifications', access('suite'), async (req) => {
    const { since = new Date(ctx.now().getTime() - NOTIFICATION_DAYS * 86_400_000) } = notificationsQuery.parse(req.query);
    const viewer = currentUser(req);
    return answer({ kinds: items.kinds(viewer), items: await items.notifications(viewer, since) });
  });

  const changeDemo = (entry: { actorId: number; action: string }, change: (tx: Queryable, now: Date) => Promise<void>) =>
    ctx.db.transaction(async (tx) => {
      await lockDemo(tx);
      await change(tx, ctx.now());
      await audit(tx, ctx.now(), { ...entry, entity: 'settings' });
      return answer({ demo: await demoState(tx) });
    });

  // For another app that lets the person choose colleagues. Only the name, the team and the work email leave this app.
  app.get('/api/suite/people', access('suite'), async (req) => {
    const { q, ids, limit = ids ? 50 : 20 } = peopleQuery.parse(req.query);
    const viewer = currentUser(req);
    const people = ids ? await employees.listByIds(viewer, ids) : await employees.list(viewer, { q, scope: 'all' });
    return answer({ name: APP_NAMES[viewer.locale], items: people.slice(0, limit).map((p) => items.person(p)) });
  });

  // For another app that prepares the start of new people. Only supervisors and administrators, as in the app itself.
  app.get('/api/suite/newcomers', access('suite'), async (req) => {
    const { from, to } = newcomersQuery.parse(req.query);
    const viewer = currentUser(req);
    const people = await employees.newcomers(viewer, from, to, MAX_NEWCOMERS + 1);
    const more = people.length > MAX_NEWCOMERS;
    return answer({ name: APP_NAMES[viewer.locale], from, to, more, items: people.slice(0, MAX_NEWCOMERS).map((p) => items.newcomer(p)) });
  });

  // For another app that shows a person's week. Only the days leave this app: never the type, the note or a request.
  app.get('/api/suite/absences', access('suite'), async (req) => {
    const { from, to, email } = absencesQuery.parse(req.query);
    const viewer = currentUser(req);
    const away = await absences.awayOf(viewer, email, from, to);
    return answer({ name: APP_NAMES[viewer.locale], from, to, person: away && `employee:${away.employeeId}`, items: away ? items.daysAway(away) : [] });
  });

  app.get('/api/suite/demo', access('suite'), async () => answer({ demo: await demoState(ctx.db) }));

  app.post('/api/suite/demo', access('suiteAdmin'), async (req) => {
    const { tz = zone } = demoQuery.parse(req.query);
    const { userId, locale } = currentUser(req);
    return changeDemo({ actorId: userId, action: 'suite.demo_add' }, (tx, now) => addDemo(tx, locale, todayIn(tz, now), now));
  });

  app.delete('/api/suite/demo', access('suiteAdmin'), async (req) => {
    return changeDemo({ actorId: currentUser(req).userId, action: 'suite.demo_remove' }, removeDemo);
  });

  app.get('/api/suite/export', access('suiteAdmin'), async (req) => exportDocument(ctx, currentUser(req)));

  app.get('/api/suite/import', access('suiteAdmin'), async () => importStatus(ctx.db));

  /** The person is checked before the body, which can be large, is read. */
  app.post('/api/suite/import', { ...access('suiteAdmin'), bodyLimit: IMPORT_BODY_LIMIT }, async (req, reply) => {
    try {
      return await importDocument(ctx, currentUser(req), importBody.parse(req.body));
    } catch (err) {
      if (err instanceof ImportRefused) return reply.status(err.status).send(err.body);
      throw err;
    }
  });
}

/** The bell and the messages of the dashboard for the pages. The server asks, so the browser never gets the token. */
export function registerSuiteBarRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/suite-bar', access('employee'), async (req, reply) => {
    const { locale } = currentUser(req);
    const bar = ctx.suiteBar && (await ctx.suiteBar.get(req.sessionToken!, locale, req.log));
    return bar ?? reply.status(204).send();
  });

  /** Always 204: the message goes away on the page, whatever the dashboard answers. */
  app.post('/api/suite-bar/messages/:id/dismiss', access('employee'), async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await ctx.suiteBar?.dismiss(req.sessionToken!, id, currentUser(req).locale, req.log);
    return reply.status(204).send();
  });
}
