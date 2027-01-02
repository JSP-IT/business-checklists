import { loadConfig } from './config.ts';
import { buildOrganizations, checkProcess, FOLDER_SETTING } from './organizations.ts';
import { hosting, startApp } from './start.ts';

// One organization, as always, or one for each file in a folder.
const folder = process.env[FOLDER_SETTING]?.trim();
if (folder) checkProcess(hosting, process.env);
const config = loadConfig();
const logger = { level: config.logLevel };
const several = folder ? buildOrganizations(hosting, process.env, logger) : null;
const { app, close } = several ? { app: several.server, close: () => several.server.close() } : await startApp(config, logger);

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
await several?.organizations.watch();
