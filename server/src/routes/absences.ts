import type { FastifyInstance } from 'fastify';
import { audit } from '../audit.ts';
import { violatedConstraint } from '../db/database.ts';
import { conflict, notFound } from '../errors.ts';
import { access, currentUser, type AppContext } from '../http.ts';
import { AbsenceService } from '../services/absences.ts';
import { BalanceService } from '../services/balances.ts';
import { EmployeeService } from '../services/employees.ts';
import { absenceBody, absenceTypeBody, balanceBody, calendarQuery, cancelBody, decisionBody, idParams } from '../validation.ts';

export function registerAbsenceRoutes(app: FastifyInstance, ctx: AppContext): void {
  const employees = new EmployeeService(ctx);
  const absences = new AbsenceService(ctx, employees);
  const balances = new BalanceService(ctx, employees);
  const idOf = (params: unknown) => idParams.parse(params).id;

  app.get('/api/employees/:id/absences', access('employee'), async (req) => absences.listOf(currentUser(req), idOf(req.params)));

  app.post('/api/employees/:id/absences', access('employee'), async (req, reply) => {
    const id = await absences.create(currentUser(req), idOf(req.params), absenceBody.parse(req.body));
    return reply.status(201).send({ id });
  });

  app.get('/api/employees/:id/balances', access('employee'), async (req) => balances.listOf(currentUser(req), idOf(req.params)));

  app.post('/api/employees/:id/balances', access('admin'), async (req, reply) => {
    const id = await balances.change(currentUser(req), idOf(req.params), balanceBody.parse(req.body));
    return reply.status(201).send({ id });
  });

  app.get('/api/absences/pending', access('supervisor'), async (req) => absences.pending(currentUser(req)));

  app.post('/api/absences/:id/decision', access('supervisor'), async (req, reply) => {
    await absences.decide(currentUser(req), idOf(req.params), decisionBody.parse(req.body));
    return reply.status(204).send();
  });

  app.post('/api/absences/:id/cancel', access('employee'), async (req, reply) => {
    await absences.cancel(currentUser(req), idOf(req.params), cancelBody.parse(req.body));
    return reply.status(204).send();
  });

  app.get('/api/calendar', access('employee'), async (req) => {
    const { month, teamId } = calendarQuery.parse(req.query);
    return absences.calendar(currentUser(req), month, teamId);
  });

  registerTypeRoutes(app, ctx);
}

function registerTypeRoutes(app: FastifyInstance, ctx: AppContext): void {
  const explain = (err: unknown): never => {
    const constraint = violatedConstraint(err);
    if (constraint?.startsWith('absence_types_')) throw conflict('Another type has this name', 'type_name_taken');
    if (constraint === 'absences_type_fk' || constraint === 'balance_entries_type_fk') throw conflict('The type is in use. Take it out of use instead.', 'type_in_use');
    throw err;
  };

  // Everyone gets the types that are out of use too, because old absences have them.
  app.get('/api/absence-types', access('employee'), async () => {
    const { rows } = await ctx.db.query('SELECT id, name_fi AS "nameFi", name_en AS "nameEn", active, balance_weekdays AS "balanceWeekdays" FROM absence_types ORDER BY id');
    return rows;
  });

  app.post('/api/absence-types', access('admin'), async (req, reply) => {
    const body = absenceTypeBody.parse(req.body);
    const now = ctx.now();
    const id = await ctx.db
      .transaction(async (tx) => {
        const { rows } = await tx.query<{ id: number }>(
          'INSERT INTO absence_types (name_fi, name_en, active, balance_weekdays, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id',
          [body.nameFi, body.nameEn, body.active, body.balanceWeekdays, now],
        );
        await audit(tx, now, { actorId: currentUser(req).userId, action: 'absence_type.create', entity: 'absence_type', entityId: rows[0]!.id });
        return rows[0]!.id;
      })
      .catch(explain);
    return reply.status(201).send({ id });
  });

  app.put('/api/absence-types/:id', access('admin'), async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const body = absenceTypeBody.parse(req.body);
    await ctx.db
      .transaction(async (tx) => {
        const { rowCount } = await tx.query('UPDATE absence_types SET name_fi = $2, name_en = $3, active = $4, balance_weekdays = $5 WHERE id = $1', [
          id,
          body.nameFi,
          body.nameEn,
          body.active,
          body.balanceWeekdays,
        ]);
        if (!rowCount) throw notFound('Absence type');
        await audit(tx, ctx.now(), { actorId: currentUser(req).userId, action: 'absence_type.update', entity: 'absence_type', entityId: id });
      })
      .catch(explain);
    return reply.status(204).send();
  });

  app.delete('/api/absence-types/:id', access('admin'), async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await ctx.db
      .transaction(async (tx) => {
        const { rowCount } = await tx.query('DELETE FROM absence_types WHERE id = $1', [id]);
        if (!rowCount) throw notFound('Absence type');
        await audit(tx, ctx.now(), { actorId: currentUser(req).userId, action: 'absence_type.delete', entity: 'absence_type', entityId: id });
      })
      .catch(explain);
    return reply.status(204).send();
  });
}
