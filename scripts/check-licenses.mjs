// Fails when a production dependency has a license that is not on the MIT-compatible allow list.
// Run after `npm ci`: node scripts/check-licenses.mjs [--list]
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ALLOWED = new Set([
  'MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'BlueOak-1.0.0', 'CC0-1.0', 'Unlicense',
]);

const tree = JSON.parse(
  execSync('npm ls --omit=dev --all --json --long', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }),
);

const seen = new Map();
(function walk(node) {
  for (const dep of Object.values(node.dependencies ?? {})) {
    if (!dep.path || seen.has(dep.path)) continue;
    let license = 'UNKNOWN';
    try {
      const pkg = JSON.parse(readFileSync(join(dep.path, 'package.json'), 'utf8'));
      license = typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? pkg.licenses?.map((l) => l.type).join(' OR ') ?? 'UNKNOWN');
      seen.set(dep.path, { name: pkg.name, version: pkg.version, license, private: pkg.private === true });
    } catch {
      seen.set(dep.path, { name: dep.name ?? dep.path, version: dep.version, license });
    }
    walk(dep);
  }
})(tree);

/** Accepts an SPDX expression when every alternative of an OR, or every part of an AND, is allowed as required. */
function ok(expr) {
  const e = expr.replace(/[()]/g, ' ').trim();
  if (/\sOR\s/.test(e)) return e.split(/\s+OR\s+/).some((x) => ok(x));
  if (/\sAND\s/.test(e)) return e.split(/\s+AND\s+/).every((x) => ok(x));
  return ALLOWED.has(e);
}

const rows = [...seen.values()].filter((p) => !p.private).sort((a, b) => a.name.localeCompare(b.name));
if (process.argv.includes('--list')) for (const p of rows) console.log(`${p.name}@${p.version}\t${p.license}`);
const bad = rows.filter((p) => !ok(p.license));
const counts = {};
for (const p of rows) counts[p.license] = (counts[p.license] ?? 0) + 1;
console.log(`Checked ${rows.length} production packages:`, counts);
if (bad.length) {
  console.error('Licenses not on the allow list:');
  for (const p of bad) console.error(`  ${p.name}@${p.version}: ${p.license}`);
  process.exit(1);
}
