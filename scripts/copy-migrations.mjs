// Copies SQL migrations next to the compiled server so dist/ is self-contained.
import { cpSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const from = fileURLToPath(new URL('../server/src/db/migrations', import.meta.url));
const to = fileURLToPath(new URL('../server/dist/db/migrations', import.meta.url));
cpSync(from, to, { recursive: true });
