// Fails when a package that is shipped has a licence that does not suit an MIT application.
// Run after `npm ci`: node scripts/check-licenses.mjs [--list]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ALLOWED = new Set(['MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'BlueOak-1.0.0', 'CC0-1.0', 'Unlicense']);

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));

/** Whether an SPDX expression is allowed: one alternative of an OR is enough, and an AND needs them all. */
function allowed(expression) {
  const e = expression.replace(/[()]/g, ' ').trim();
  if (/\sOR\s/.test(e)) return e.split(/\s+OR\s+/).some(allowed);
  if (/\sAND\s/.test(e)) return e.split(/\s+AND\s+/).every(allowed);
  return ALLOWED.has(e);
}

const packages = [];
for (const [path, entry] of Object.entries(read('package-lock.json').packages)) {
  // The root, the workspaces and their links are this project itself.
  if (!path.includes('node_modules/') || entry.link || entry.dev) continue;
  let manifest;
  try {
    manifest = read(join(path, 'package.json'));
  } catch (err) {
    // A package for another operating system is not installed here.
    if (entry.optional || entry.devOptional) continue;
    throw err;
  }
  const { name, version, license, licenses } = manifest;
  packages.push({ name, version, license: license?.type ?? license ?? licenses?.map((l) => l.type).join(' OR ') ?? 'UNKNOWN' });
}
if (packages.length === 0) throw new Error('No packages found');

packages.sort((a, b) => a.name.localeCompare(b.name));
if (process.argv.includes('--list')) for (const p of packages) console.log(`${p.name}@${p.version}\t${p.license}`);
const counts = {};
for (const p of packages) counts[p.license] = (counts[p.license] ?? 0) + 1;
console.log(`Checked ${packages.length} packages:`, counts);
const refused = packages.filter((p) => !allowed(p.license));
for (const p of refused) console.error(`Not allowed: ${p.name}@${p.version}: ${p.license}`);
if (refused.length > 0) process.exitCode = 1;
