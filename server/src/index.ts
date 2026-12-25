import { setTimeout as sleep } from 'node:timers/promises';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { connect, migrate, type Db } from './db/database.ts';
import { addSampleData } from './sample-data.ts';

const config = loadConfig();
const db = connect({ url: config.databaseUrl, onError: (err) => app.log.warn({ err }, 'database connection lost') });
const app = await buildApp({ config, db, logTo: process.stdout });

/** The database may start more slowly than the application. */
async function waitForDatabase(database: Db): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await database.query('SELECT 1');
      return;
    } catch (err) {
      if (attempt === 30) throw err;
      app.log.info({ attempt }, 'waiting for the database');
      await sleep(1000);
    }
  }
}

let stopping = false;
const shutdown = async (signal: string) => {
  if (stopping) return;
  stopping = true;
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await db.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await waitForDatabase(db);
  const applied = await migrate(db);
  if (applied.length > 0) app.log.info({ applied }, 'database migrated');
  if (config.sampleData) {
    const added = await addSampleData(db, new Date(), config.timeZone, config.sampleData);
    app.log.warn(added ? 'sample data added: its passwords are public' : 'sample data not added: the database is in use');
  }
  await app.listen({ host: config.host, port: config.port });
} catch (err) {
  app.log.fatal({ err }, 'start failed');
  process.exitCode = 1;
  await app.close();
  await db.close();
}
