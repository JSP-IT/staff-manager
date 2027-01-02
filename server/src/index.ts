import { loadConfig } from './config.ts';
import { buildOrganizations, checkProcess, FOLDER_SETTING, type RunningApp } from './organizations.ts';
import { hosting, startApp } from './start.ts';

// One organization, as always, or one for each file in a folder.
const folder = process.env[FOLDER_SETTING]?.trim();
if (folder) checkProcess(hosting, process.env);
// The process has no database of its own when it serves several organizations.
const config = loadConfig(folder ? { ...process.env, DATABASE_URL: 'postgres://none' } : process.env);

let running: RunningApp | undefined;
let stopping = false;
const shutdown = async (signal: string) => {
  if (stopping) return;
  stopping = true;
  running?.app.log.info({ signal }, 'shutting down');
  await running?.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

if (folder) {
  const { server, organizations } = buildOrganizations(hosting, process.env, { level: config.logLevel });
  running = { app: server, close: () => server.close() };
  await server.listen({ host: config.host, port: config.port });
  await organizations.watch();
} else {
  running = await startApp(config, { patience: 30 });
  await running.app.listen({ host: config.host, port: config.port });
}
