import { loadConfig } from './config.ts';
import { openDatabase } from './db/database.ts';
import { seed } from './seed.ts';

const config = loadConfig();
const db = openDatabase(config.databasePath);
try {
  const langArg = process.argv.indexOf('--lang');
  const lang = langArg > 0 ? process.argv[langArg + 1] : (process.env.SEED_LANG ?? 'en');
  if (lang !== 'en' && lang !== 'fi') throw new Error('--lang must be "en" or "fi"');
  await seed(db, new Date(), { force: process.argv.includes('--force'), lang });
  console.log(`Sample data loaded into ${config.databasePath}`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  db.close();
}
