import type { FastifyInstance } from 'fastify';
import { audit } from '../audit.ts';
import { hashPassword } from '../auth/password.ts';
import { deleteUserSessions } from '../auth/sessions.ts';
import { violatedConstraint } from '../db/database.ts';
import { conflict, notFound } from '../errors.ts';
import { access, currentUser, type AppContext } from '../http.ts';
import type { Role } from '../policy.ts';
import { removeClosedAccount, requireAnotherAdmin } from '../services/employees.ts';
import { getSettings, saveSettings } from '../settings.ts';
import { auditQuery, createUserBody, idParams, settingsBody, updateUserBody } from '../validation.ts';

const AUDIT_PAGE = 50;

export function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/settings', access('admin'), async () => getSettings(ctx.db));

  app.put('/api/settings', access('admin'), async (req, reply) => {
    const body = settingsBody.parse(req.body);
    await ctx.db.transaction(async (tx) => {
      await saveSettings(tx, body);
      await audit(tx, ctx.now(), { actorId: currentUser(req).userId, action: 'settings.update', entity: 'settings', fields: Object.keys(body) });
    });
    return reply.status(204).send();
  });

  app.get('/api/users', access('admin'), async () => {
    const { rows } = await ctx.db.query(
      `SELECT u.id, u.email, u.name, u.role, u.disabled, u.password_hash IS NOT NULL AS "hasPassword", u.oidc_subject IS NOT NULL AS "singleSignOn",
              e.id AS "employeeId"
         FROM users u LEFT JOIN employees e ON e.user_id = u.id ORDER BY lower(u.name), u.id`,
    );
    return rows;
  });

  /** With single sign-on only, accounts come from the provider and have no passwords. */
  const requireLocalLogin = () => {
    if (!ctx.config.localLogin) throw notFound('Password sign-in');
  };

  app.post('/api/users', access('admin'), async (req, reply) => {
    requireLocalLogin();
    const body = createUserBody.parse(req.body);
    const hash = await hashPassword(body.password);
    const now = ctx.now();
    const id = await ctx.db
      .transaction(async (tx) => {
        const { rows } = await tx.query<{ id: number }>(
          'INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id',
          [body.email, body.name, hash, body.role, body.locale, now],
        );
        await audit(tx, now, { actorId: currentUser(req).userId, action: 'user.create', entity: 'user', entityId: rows[0]!.id, detail: body.role });
        return rows[0]!.id;
      })
      .catch((err: unknown) => {
        if (violatedConstraint(err) === 'users_email_unique') throw conflict('Another account has this email address', 'email_taken');
        throw err;
      });
    return reply.status(201).send({ id });
  });

  app.patch('/api/users/:id', access('admin'), async (req, reply) => {
    const admin = currentUser(req);
    const { id } = idParams.parse(req.params);
    const body = updateUserBody.parse(req.body);
    if (body.password) requireLocalLogin();
    const hash = body.password ? await hashPassword(body.password) : null;
    const now = ctx.now();
    await ctx.db.transaction(async (tx) => {
      if (id === admin.userId && body.disabled) throw conflict('You cannot close your own account', 'own_account');
      if ((body.role && body.role !== 'admin') || body.disabled) await requireAnotherAdmin(tx, id, ctx.config);
      const { rows } = await tx.query<{ name: string; role: Role; disabled: boolean }>('SELECT name, role, disabled FROM users WHERE id = $1 FOR UPDATE', [id]);
      const old = rows[0];
      if (!old) throw notFound('User');
      const fields = [...(['name', 'role', 'disabled'] as const).filter((f) => body[f] !== undefined && body[f] !== old[f]), ...(hash ? ['password'] : [])];
      if (fields.length === 0) return;
      await tx.query('UPDATE users SET name = $2, role = $3, disabled = $4, password_hash = COALESCE($5, password_hash), updated_at = $6 WHERE id = $1', [
        id,
        body.name ?? old.name,
        body.role ?? old.role,
        body.disabled ?? old.disabled,
        hash,
        now,
      ]);
      if (body.disabled || hash) await deleteUserSessions(tx, id, id === admin.userId ? req.sessionToken : null);
      await audit(tx, now, {
        actorId: admin.userId,
        action: 'user.update',
        entity: 'user',
        entityId: id,
        fields,
        detail: fields.includes('role') ? `${old.role} > ${body.role}` : '',
      });
    });
    return reply.status(204).send();
  });

  /** For good. An account is closed first, so that nobody deletes one that is in use by a slip. */
  app.delete('/api/users/:id', access('admin'), async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await ctx.db.transaction(async (tx) => {
      const { rows } = await tx.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [id]);
      if (rows.length === 0) throw notFound('User');
      if (!(await removeClosedAccount(tx, id, currentUser(req).userId, ctx.now()))) throw conflict('Close the account first', 'account_open');
    });
    return reply.status(204).send();
  });

  /** The newest entries first, a page at a time. Names are looked up now: a deleted person has none. */
  app.get('/api/audit', access('admin'), async (req) => {
    const { before } = auditQuery.parse(req.query);
    const { rows } = await ctx.db.query<{ id: number }>(
      `SELECT a.id, a.at, a.action, a.fields, a.detail, a.entity, a.entity_id AS "entityId", a.actor_id IS NULL AS automatic, actor.name AS "actorName",
              COALESCE(person.name, target.name, team.name) AS "targetName", person.id AS "employeeId"
         FROM audit_log a
         LEFT JOIN users actor ON actor.id = a.actor_id
         LEFT JOIN employments m ON a.entity = 'employment' AND m.id = a.entity_id
         LEFT JOIN absences absence ON a.entity = 'absence' AND absence.id = a.entity_id
         LEFT JOIN balance_entries balance ON a.entity = 'balance' AND balance.id = a.entity_id
         LEFT JOIN employees person ON person.id = CASE a.entity WHEN 'employee' THEN a.entity_id ELSE COALESCE(m.employee_id, absence.employee_id, balance.employee_id) END
         LEFT JOIN users target ON a.entity = 'user' AND target.id = a.entity_id
         LEFT JOIN teams team ON a.entity = 'team' AND team.id = a.entity_id
        WHERE $1::bigint IS NULL OR a.id < $1
        ORDER BY a.id DESC LIMIT $2`,
      [before ?? null, AUDIT_PAGE + 1],
    );
    const items = rows.slice(0, AUDIT_PAGE);
    return { items, next: rows.length > AUDIT_PAGE ? items.at(-1)!.id : null };
  });
}
