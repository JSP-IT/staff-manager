import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { loadMigrations, migrate } from '../src/db/database.ts';
import { todayIn } from '../src/dates.ts';
import { addSampleData, SAMPLE_PASSWORD } from '../src/sample-data.ts';
import { emptyDatabase, PASSWORD, world } from './helpers.ts';

describe('the audit log', () => {
  it('cannot be changed or emptied, even with the application\'s own database account', async () => {
    const w = await world();
    const admin = await w.person('Admin', 'admin');
    await admin.api('POST', '/api/teams', { name: 'Team' });
    for (const sql of ["UPDATE audit_log SET action = 'x'", 'DELETE FROM audit_log', 'TRUNCATE audit_log']) {
      await expect(w.db.query(sql)).rejects.toThrow('the audit log cannot be changed');
    }
  });

  it('names the changed fields but never the values', async () => {
    const w = await world();
    const admin = await w.person('Admin', 'admin');
    const id = await w.employee('Subject');
    await admin.api('PATCH', `/api/employees/${id}`, { version: 1, jobTitle: 'Secret Title', workPhone: '050 555 0123' });
    const { rows } = await w.db.query('SELECT * FROM audit_log');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'employee.update', fields: ['jobTitle', 'workPhone'], actor_id: admin.userId, entity_id: id });
    expect(JSON.stringify(rows)).not.toMatch(/Secret|050|Subject/);
  });

  it('keeps no entry of a change that was refused or changed nothing', async () => {
    const w = await world();
    const admin = await w.person('Admin', 'admin');
    await w.employee('Subject');
    await admin.api('POST', '/api/employees', { name: 'Copy', employeeNumber: 'N-Subject' });
    await admin.api('PATCH', `/api/employees/${admin.id}`, { version: 1, jobTitle: '' });
    expect((await w.db.query('SELECT 1 FROM audit_log')).rows).toEqual([]);
  });

  it('is read a page at a time without gaps', async () => {
    const w = await world();
    const admin = await w.person('Admin', 'admin');
    await w.db.query("INSERT INTO audit_log (at, action, entity) SELECT now(), 'team.create', 'team' FROM generate_series(1, 120)");
    const seen: number[] = [];
    let next: number | null = null;
    do {
      const { body } = await admin.api('GET', `/api/audit${next ? `?before=${next}` : ''}`);
      seen.push(...body.items.map((i: { id: number }) => i.id));
      next = body.next;
    } while (next);
    expect(new Set(seen).size).toBe(120);
  });
});

describe('the server log', () => {
  it('has no names, addresses, searches or passwords', async () => {
    const w = await world({ config: { logLevel: 'debug' } });
    const admin = await w.person('Verysecret', 'admin');
    await admin.api('GET', '/api/employees?q=Verysecret');
    await admin.api('POST', '/api/users', { name: 'Verysecret', email: admin.email, password: PASSWORD, role: 'employee' });
    // A fault that the application does not expect: its details repeat the row.
    await w.db.query("ALTER TABLE teams ADD CONSTRAINT no_teams CHECK (name <> 'Verysecret')");
    expect((await admin.api('POST', '/api/teams', { name: 'Verysecret' })).body).toEqual({ error: 'internal', message: 'Internal server error' });
    const log = w.logs.join('');
    expect(log).toContain('no_teams');
    expect(log).toContain('/api/employees');
    expect(log).not.toMatch(/verysecret|correct horse|sm_session/i);
  });
});

describe('answers', () => {
  it('have security headers, and data is not cached', async () => {
    const w = await world();
    const { headers } = await w.anonymous('GET', '/api/health');
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'cache-control': 'no-store' });
  });

  it('serve the pages of the client, but not missing files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'client-'));
    writeFileSync(join(dir, 'index.html'), '<div id="root"></div>');
    const w = await world({ clientDir: dir });
    expect((await w.anonymous('GET', '/employees/1')).body).toContain('id="root"');
    expect((await w.anonymous('GET', '/missing.js')).status).toBe(404);
    expect((await w.anonymous('GET', '/..%2f..%2fpackage.json')).status).toBe(404);
  });

  it('take the address of the client from the nearest proxy only', async () => {
    const w = await world({ config: { trustProxy: true } });
    const attempt = (n: number) =>
      w.anonymous('POST', '/api/auth/login', { email: `x${n}@example.com`, password: 'wrong' }, { 'x-forwarded-for': `10.0.0.${n}, 192.0.2.7` });
    for (let i = 0; i < 10; i++) expect((await attempt(i)).status).toBe(401);
    expect((await attempt(11)).status).toBe(429);
  });
});

describe('the database', () => {
  it('is migrated once, also by several processes at the same time', async () => {
    const { db } = await emptyDatabase();
    const runs = await Promise.all([migrate(db), migrate(db), migrate(db)]);
    expect(runs.flat()).toEqual(loadMigrations().map((m) => m.version));
  });

  it('gets only the new migrations when it has been in use', async () => {
    const { db } = await emptyDatabase();
    const all = loadMigrations();
    await migrate(db, all.slice(0, 1));
    expect(await migrate(db)).toEqual(all.slice(1).map((m) => m.version));
  });

  it('is left as it was when a migration fails', async () => {
    const { db } = await emptyDatabase();
    const bad = [...loadMigrations(), { version: 999, name: '999_bad.sql', sql: 'CREATE TABLE extra (id int); SELECT broken;' }];
    await expect(migrate(db, bad)).rejects.toThrow('broken');
    const { rows } = await db.query("SELECT 1 FROM information_schema.tables WHERE table_schema = 'public'");
    expect(rows).toEqual([]);
  });

  it.each(['fi', 'en'] as const)('gets sample data in %s only when it is empty', async (locale) => {
    const w = await world();
    expect(await addSampleData(w.db, w.clock.now, 'Europe/Helsinki', locale)).toBe(true);
    expect(await addSampleData(w.db, w.clock.now, 'Europe/Helsinki', locale)).toBe(false);
    const admin = await w.signIn('aino@example.com', SAMPLE_PASSWORD);
    const people = (await admin('GET', '/api/employees')).body;
    expect(people).toHaveLength(8);
    expect(people[0].jobTitle).toBe(locale === 'fi' ? 'Toimitusjohtaja' : 'Managing director');
    const { rows } = await w.db.query<{ email: string }>("SELECT email FROM users WHERE email NOT LIKE '%@example.com'");
    expect(rows).toEqual([]);
  });
});

describe('configuration', () => {
  const url = 'postgres://user:hidden-password@db/app';

  it('has safe defaults in production', () => {
    expect(loadConfig({ NODE_ENV: 'production', DATABASE_URL: url })).toMatchObject({ cookieSecure: true, trustProxy: false, sampleData: null });
  });

  it('refuses mistakes without repeating the password', () => {
    expect(() => loadConfig({})).toThrow('DATABASE_URL');
    expect(() => loadConfig({ DATABASE_URL: url, COOKIE_SECURE: 'yes' })).toThrow('COOKIE_SECURE');
    expect(() => loadConfig({ DATABASE_URL: url, SAMPLE_DATA: 'yes' })).toThrow('SAMPLE_DATA');
    expect(() => loadConfig({ DATABASE_URL: url, TIME_ZONE: 'Mars/Base' })).toThrow('TIME_ZONE');
    expect(() => loadConfig({ DATABASE_URL: `mysql${url}` })).toThrow(/^DATABASE_URL must start with postgres:\/\/$/);
  });

  it('reads the database address from a file', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'secret-')), 'url');
    writeFileSync(file, `${url}\n`);
    expect(loadConfig({ DATABASE_URL_FILE: file }).databaseUrl).toBe(url);
  });

  it('decides the day in the configured time zone', () => {
    const at = new Date('2026-06-30T21:30:00Z');
    expect([todayIn('Europe/Helsinki', at), todayIn('UTC', at)]).toEqual(['2026-07-01', '2026-06-30']);
  });
});
