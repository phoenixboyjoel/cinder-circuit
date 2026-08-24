/**
 * Is the server we are about to measure actually serving the build on disk?
 *
 * This exists because of a failure that produced plausible, wrong numbers for
 * an unknown length of time.
 *
 * `vite preview` binds a port. If a preview from an earlier session — or from a
 * different project entirely — is still holding 4173, the new one fails to
 * bind. With `--strictPort` it exits, and when its output is redirected (which
 * is how every script here starts it) that exit is SILENT. `curl` then returns
 * 200, the page loads, `window.__cinder` is present, every tool runs to
 * completion and prints numbers that look exactly like real ones. They describe
 * a different build.
 *
 * Two stale servers were found live on the machine that developed this: one on
 * 4174 from the previous day serving an unrelated `dist`, and one on 4173 from
 * two days earlier. The 4173 one happened to track the live directory, so the
 * project's numbers survived — but "happened to" is not a property you can
 * verify a renderer with, and a whole session's measurements rested on it.
 *
 * The fix is cheap and total: Vite content-hashes its entry bundle, so
 * `dist/index.html` names the exact build on disk. Fetch the served
 * `index.html`, pull the same reference out of it, and refuse to measure
 * anything if they differ.
 *
 *   import { assertServedBuild } from './served.mjs';
 *   await assertServedBuild(URL_BASE);
 */

import { readFileSync, statSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST_INDEX = join(HERE, '..', 'dist', 'index.html');

/** The hashed entry bundle an index.html refers to, e.g. `index-8n19TyH6.js`. */
function entryOf(html) {
  const m = html.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/);
  return m ? m[1] : null;
}

/**
 * Throws unless `url` is serving the build currently in `dist/`.
 *
 * Returns the entry bundle name so a tool can print what it measured — a
 * number is worth more when it says which build produced it.
 */
export async function assertServedBuild(url) {
  let onDisk;
  try {
    onDisk = entryOf(readFileSync(DIST_INDEX, 'utf8'));
  } catch {
    throw new Error(
      `no dist/index.html at ${DIST_INDEX} — run \`npm run build\` before measuring`,
    );
  }
  if (!onDisk) {
    throw new Error('dist/index.html names no hashed entry bundle; cannot verify the server');
  }

  const base = url.replace(/\/+$/, '');
  let served;
  try {
    const res = await fetch(`${base}/index.html`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    served = entryOf(await res.text());
  } catch (e) {
    throw new Error(
      `nothing usable at ${base} (${e.message}) — start one with \`npm run preview\``,
    );
  }

  // The two index.html files agreeing is necessary but not sufficient. Both
  // sides read the same directory, so a `dist/` caught mid-write — or hand-
  // edited, which is how this guard was tested — agrees with itself perfectly
  // while naming a bundle that does not exist. Critic pass 13 saw exactly that
  // and correctly asked for this check even though the cause it inferred was
  // the test rather than a race.
  if (served === onDisk) {
    let head;
    try {
      head = await fetch(`${base}/assets/${served}`, { cache: 'no-store' });
    } catch (e) {
      throw new Error(`${base} names ${served} but it could not be fetched (${e.message})`);
    }
    if (!head.ok) {
      throw new Error(
        [
          `${base} names entry bundle ${served}, which is NOT THERE (HTTP ${head.status}).`,
          '  dist/index.html and the served index.html agree, so this is not a stale',
          '  server — it is a dist/ that names a bundle it does not contain. Usually a',
          '  build caught mid-write. Re-run `npm run build` and measure again.',
        ].join('\n'),
      );
    }
    const type = head.headers.get('content-type') ?? '';
    if (!/javascript|ecmascript/i.test(type)) {
      throw new Error(
        `${base} serves ${served} as "${type}", not JavaScript — the page will not boot`,
      );
    }
  }

  if (served !== onDisk) {
    throw new Error(
      `${base} is serving a DIFFERENT BUILD than dist/.\n`
      + `    served:  ${served ?? '(no hashed entry found)'}\n`
      + `    on disk: ${onDisk}\n`
      + '  This is the stale-preview trap: a preview server left running from an\n'
      + '  earlier session (or another project) holds the port, the new one fails\n'
      + '  to bind silently because its output is redirected, and every tool then\n'
      + '  measures the old build and prints numbers that look real.\n'
      + '  Kill the process holding the port and start a fresh preview.',
    );
  }
  return onDisk;
}

/**
 * Throws if `dist/` is older than the sources it was built from.
 *
 * The other half of the same bug, and it cost this project a whole agent's
 * work: one round's report ends "I could not verify my change with the
 * measurement tools — `dist/` is 01:17:42, my edits are 02:06/02:08, and all
 * four tools pass, BUT THOSE NUMBERS ARE THE PRE-CHANGE BASELINE." Every tool
 * ran green against a build that predated the change being tested.
 *
 * The served-build check cannot catch this, because a stale `dist/` is served
 * faithfully. Only the clock can.
 *
 * Returns the number of seconds by which the build leads its sources.
 */
export function assertBuildIsFresh() {
  const root = join(HERE, '..');
  let built;
  try {
    built = statSync(join(root, 'dist', 'index.html')).mtimeMs;
  } catch {
    throw new Error('no dist/ — run `npm run build` before measuring');
  }

  let newest = 0;
  let newestPath = '';
  const walk = (dir) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (!/\.(ts|tsx|js|mjs|css|html|json)$/.test(e.name)) continue;
      const m = statSync(full).mtimeMs;
      if (m > newest) { newest = m; newestPath = full; }
    }
  };
  walk(join(root, 'src'));
  for (const f of ['index.html', 'vite.config.ts', 'tsconfig.json']) {
    try {
      const m = statSync(join(root, f)).mtimeMs;
      if (m > newest) { newest = m; newestPath = join(root, f); }
    } catch { /* optional */ }
  }

  if (newest > built) {
    const behind = Math.round((newest - built) / 1000);
    throw new Error(
      [
        `dist/ is ${behind}s OLDER than its sources — every number below would be`,
        '  a pre-change baseline, not a measurement of the current code.',
        `    newest source: ${newestPath}`,
        '  Run `npm run build` and measure again.',
      ].join('\n'),
    );
  }
  return Math.round((built - newest) / 1000);
}
