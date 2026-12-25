import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { afterAll } from 'vitest';
import { buildApp } from '../src/app.ts';
import { hashPassword } from '../src/auth/password.ts';
import { createSession, SESSION_COOKIE } from '../src/auth/sessions.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { connect, migrate, type Db } from '../src/db/database.ts';
import type { Role } from '../src/policy.ts';

/** A PostgreSQL server where the tests may create databases. See CONTRIBUTING.md. */
const SERVER = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:test@127.0.0.1:55440/postgres';
export const PASSWORD = 'correct horse battery';
const passwordHash = hashPassword(PASSWORD);

const cleanups: (() => Promise<unknown>)[] = [];
afterAll(async () => {
  for (const fn of cleanups.reverse()) await fn();
});

/** A database of its own for the caller, dropped after the test file. */
export async function emptyDatabase(): Promise<{ db: Db; url: string }> {
  const name = `test_${randomBytes(8).toString('hex')}`;
  const server = connect({ url: SERVER, maxConnections: 1 });
  await server.query(`CREATE DATABASE ${name}`);
  const url = new URL(SERVER);
  url.pathname = `/${name}`;
  const db = connect({ url: url.href, maxConnections: 5 });
  cleanups.push(async () => {
    await db.close();
    await server.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await server.close();
  });
  return { db, url: url.href };
}

export interface Reply {
  status: number;
  // The tests check the content themselves.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  headers: Record<string, unknown>;
}

export type Client = (method: string, url: string, body?: unknown, headers?: Record<string, string>) => Promise<Reply>;

export interface World {
  app: FastifyInstance;
  db: Db;
  clock: { now: Date };
  logs: string[];
  /** Sends requests without a session. */
  anonymous: Client;
  /** Creates an account, and an employee for it, and signs in. */
  person: (name: string, role: Role, options?: { supervisorId?: number; teamId?: number }) => Promise<Person>;
  /** Creates an employee without an account. */
  employee: (name: string, options?: { supervisorId?: number; teamId?: number; userId?: number }) => Promise<number>;
  signIn: (email: string, password?: string) => Promise<Client>;
}

export interface Person {
  api: Client;
  userId: number;
  id: number;
  email: string;
}

export async function world(options: { config?: Partial<Config>; clientDir?: string; env?: Record<string, string> } = {}): Promise<World> {
  const { db, url } = await emptyDatabase();
  await migrate(db);
  const clock = { now: new Date('2026-12-28T10:00:00Z') };
  const logs: string[] = [];
  const config = { ...loadConfig({ DATABASE_URL: url, CLIENT_DIR: options.clientDir ?? '', ...options.env }), ...options.config };
  const app = await buildApp({ config, db, now: () => clock.now, logTo: { write: (l) => void logs.push(l) } });
  cleanups.push(() => app.close());

  const client =
    (cookie: string): Client =>
    async (method, path, body, headers = {}) => {
      const res = await app.inject({
        method: method as 'GET',
        url: path,
        headers: { 'x-requested-with': 'jsp-staffmanager', ...(cookie ? { cookie } : {}), ...headers },
        ...(body === undefined ? {} : { payload: body as object }),
      });
      const json = String(res.headers['content-type']).includes('json') && res.body;
      return { status: res.statusCode, body: json ? res.json() : res.body, headers: res.headers };
    };

  const signIn = async (email: string, password = PASSWORD) => {
    const res = await client('')('POST', '/api/auth/login', { email, password });
    if (res.status !== 200) throw new Error(`sign-in of ${email}: ${res.status}`);
    return client(String(res.headers['set-cookie']).split(';')[0]!);
  };
  const employee: World['employee'] = async (name, o = {}) => {
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO employees (name, employee_number, supervisor_id, team_id, user_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
      [name, `N-${name}`.slice(0, 30), o.supervisorId ?? null, o.teamId ?? null, o.userId ?? null, clock.now],
    );
    return rows[0]!.id;
  };
  return {
    app,
    db,
    clock,
    logs,
    anonymous: client(''),
    employee,
    signIn,
    person: async (name, role, o = {}) => {
      const email = `${name.toLowerCase()}@example.com`;
      const { rows } = await db.query<{ id: number }>(
        "INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES ($1, $2, $3, $4, 'en', $5, $5) RETURNING id",
        [email, name, await passwordHash, role, clock.now],
      );
      const userId = rows[0]!.id;
      // Straight to a session: checking a password is slow on purpose, and signing in has tests of its own.
      const token = await createSession(db, userId, { idleMinutes: config.sessionIdleMinutes, maxHours: config.sessionMaxHours }, clock.now);
      return { userId, email, id: await employee(name, { ...o, userId }), api: client(`${SESSION_COOKIE}=${token}`) };
    },
  };
}
