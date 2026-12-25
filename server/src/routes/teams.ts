import type { FastifyInstance } from 'fastify';
import { audit } from '../audit.ts';
import { violatedConstraint } from '../db/database.ts';
import { conflict, notFound } from '../errors.ts';
import { access, currentUser, type AppContext } from '../http.ts';
import { idParams, teamBody } from '../validation.ts';

export function registerTeamRoutes(app: FastifyInstance, ctx: AppContext): void {
  const explain = (err: unknown): never => {
    const constraint = violatedConstraint(err);
    if (constraint === 'teams_name_unique') throw conflict('Another team has this name', 'team_name_taken');
    if (constraint === 'employees_team_fk') throw conflict('The team has people. Move them to another team first.', 'team_in_use');
    throw err;
  };

  app.get('/api/teams', access('employee'), async () => {
    const { rows } = await ctx.db.query(
      `SELECT t.id, t.name, count(e.id)::int AS "memberCount"
         FROM teams t LEFT JOIN employees e ON e.team_id = t.id AND e.archived_at IS NULL
        GROUP BY t.id ORDER BY lower(t.name)`,
    );
    return rows;
  });

  app.post('/api/teams', access('admin'), async (req, reply) => {
    const { name } = teamBody.parse(req.body);
    const now = ctx.now();
    const id = await ctx.db
      .transaction(async (tx) => {
        const { rows } = await tx.query<{ id: number }>('INSERT INTO teams (name, created_at) VALUES ($1, $2) RETURNING id', [name, now]);
        await audit(tx, now, { actorId: currentUser(req).userId, action: 'team.create', entity: 'team', entityId: rows[0]!.id });
        return rows[0]!.id;
      })
      .catch(explain);
    return reply.status(201).send({ id });
  });

  app.put('/api/teams/:id', access('admin'), async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const { name } = teamBody.parse(req.body);
    await ctx.db
      .transaction(async (tx) => {
        const { rowCount } = await tx.query('UPDATE teams SET name = $2 WHERE id = $1', [id, name]);
        if (!rowCount) throw notFound('Team');
        await audit(tx, ctx.now(), { actorId: currentUser(req).userId, action: 'team.update', entity: 'team', entityId: id, fields: ['name'] });
      })
      .catch(explain);
    return reply.status(204).send();
  });

  // Archived people keep their team, so a team with only archived people is in use too.
  app.delete('/api/teams/:id', access('admin'), async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await ctx.db
      .transaction(async (tx) => {
        const { rowCount } = await tx.query('DELETE FROM teams WHERE id = $1', [id]);
        if (!rowCount) throw notFound('Team');
        await audit(tx, ctx.now(), { actorId: currentUser(req).userId, action: 'team.delete', entity: 'team', entityId: id });
      })
      .catch(explain);
    return reply.status(204).send();
  });
}
