import type { FastifyInstance } from 'fastify';
import { setTimeout as sleep } from 'node:timers/promises';
import { buildApp } from './app.ts';
import { loadConfig, OUTBOUND, type Config } from './config.ts';
import { connect, migrate, type Db } from './db/database.ts';
import { todayIn } from './dates.ts';
import type { Hosting, RunningApp } from './organizations.ts';
import { setupState } from './routes/auth.ts';
import { addSampleData } from './sample-data.ts';
import { applyRetention } from './services/retention.ts';

/** Builds the application of one organization and makes its database ready. It does not listen yet. `patience`: how many times the database is tried. */
export async function startApp(config: Config, options: { patience: number; organization?: string }): Promise<RunningApp> {
  const db = connect({ url: config.databaseUrl, onError: (err) => app?.log.warn({ err }, 'database connection lost') });
  let app: FastifyInstance | undefined;
  try {
    app = await buildApp({ config, db, logTo: process.stdout, organization: options.organization });
    await app.ready();
    await waitForDatabase(db, app, options.patience);
    const applied = await migrate(db);
    if (applied.length > 0) app.log.info({ applied }, 'database migrated');
    if (config.sampleData) {
      const added = await addSampleData(db, new Date(), config.timeZone, config.sampleData);
      app.log.warn(added ? 'sample data added: its passwords are public' : 'sample data not added: the database is in use');
    }
    await deleteOldData(db, app, config);
    if (config.isolated) app.log.info({ ignored: config.ignoredSettings }, 'isolated mode: no outbound connections');
    if ((await setupState(db, config)) === 'code') {
      app.log.warn({ code: app.setupCode }, 'no administrator can sign in: the setup page makes one with this code, which changes at every start');
    }
    const running = app;
    const daily = setInterval(() => void deleteOldData(db, running, config), 24 * 3_600_000);
    return {
      app: running,
      close: async () => {
        clearInterval(daily);
        await running.close();
        await db.close();
      },
    };
  } catch (err) {
    await app?.close();
    await db.close();
    throw err;
  }
}

/** The database may start more slowly than the application. */
async function waitForDatabase(database: Db, app: FastifyInstance, patience: number): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await database.query('SELECT 1');
      return;
    } catch (err) {
      if (attempt >= patience) throw err;
      app.log.info({ attempt }, 'waiting for the database');
      await sleep(1000);
    }
  }
}

/** Deletes what is older than the settings allow, at start and then once a day. */
async function deleteOldData(db: Db, app: FastifyInstance, config: Config): Promise<void> {
  try {
    const now = () => new Date();
    const deleted = await applyRetention({ db, now, today: () => todayIn(config.timeZone, now()) });
    if (Object.values(deleted).some((n) => n > 0)) app.log.info({ deleted }, 'old data deleted');
  } catch (err) {
    app.log.error({ err }, 'deleting old data failed');
  }
}

/** This application when one process serves several organizations (ORGANIZATIONS_PATH). */
export const hosting: Hosting = {
  name: 'Staff Manager',
  healthPath: '/api/health',
  shared: ['NODE_ENV', 'CLIENT_DIR', 'COOKIE_SECURE', 'SESSION_IDLE_MINUTES', 'SESSION_MAX_HOURS', 'TRUST_PROXY', 'TIME_ZONE', 'LOG_LEVEL', 'ISOLATED_MODE'],
  own: [
    'PUBLIC_URL', 'DATABASE_URL', 'DATABASE_URL_FILE', 'AUTH_LOCAL_LOGIN', 'ISOLATED_MODE', 'COOKIE_SECURE',
    'SESSION_IDLE_MINUTES', 'SESSION_MAX_HOURS', 'TIME_ZONE', 'SAMPLE_DATA', ...OUTBOUND,
  ],
  database(settings) {
    // The same database must be seen whoever connects to it, and whatever else its address has.
    const url = new URL(loadConfig(settings).databaseUrl);
    const host = url.searchParams.get('host') || url.hostname || 'localhost';
    const port = url.searchParams.get('port') || url.port || '5432';
    return `${host.toLowerCase()}:${port}/${decodeURIComponent(url.pathname.slice(1)) || decodeURIComponent(url.username)}`;
  },
  // No waiting here: the others would wait too. One whose database is away is started again a little later.
  start: (settings, organization) => startApp(loadConfig(settings), { patience: 1, organization }),
};
