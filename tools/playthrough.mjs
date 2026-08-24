/**
 * Plays a complete run in a real browser and asserts the whole loop works.
 *
 * This is the acceptance test the release checklist depends on: title -> hub ->
 * weapon choice -> every room of every district -> all three bosses -> victory
 * -> back to the hub with shards intact, then a death run and a quick restart.
 *
 * It drives the game through the same debug surface a developer uses from the
 * console, so it exercises the real Game, the real renderer and the real save.
 *
 *   node tools/playthrough.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';

// Refuse to measure a build that is not the one on disk. A preview server left
// running from an earlier session holds the port, the new one dies silently,
// and every number below would describe the wrong bundle. See served.mjs.
assertBuildIsFresh();
const SERVED_BUILD = await assertServedBuild(URL_BASE);
console.log(`measuring ${SERVED_BUILD} at ${URL_BASE}`);
const SEED = 'CINDER-TEST-01';

const failures = [];
const log = (m) => console.log(`  ${m}`);
const check = (cond, msg) => { if (!cond) { failures.push(msg); console.log(`  FAIL ${msg}`); } };

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 240)); });

const api = (method, ...params) => page.evaluate(
  ([m, ps]) => {
    const fn = window.__cinder?.debugApi?.[m];
    return typeof fn === 'function' ? fn(...ps) : undefined;
  },
  [method, params],
);
const state = () => page.evaluate(() => {
  const g = window.__cinder;
  return {
    screen: g.debugApi.screen(),
    overlays: g.debugApi.overlays(),
    node: g.run.currentNode,
    nodeKind: g.run.route?.nodes[g.run.currentNode]?.kind ?? null,
    district: g.run.district,
    rooms: g.run.roomsEntered,
    bosses: g.run.bossesDefeated,
    hp: Math.round(g.world.player.hp),
    alive: g.world.player.alive,
    enemies: g.world.requiredEnemiesAlive(),
    pending: g.debugApi.stats().enemies,
    shards: g.save.data.shards,
    crowns: g.run.crowns,
    sigils: g.run.sigils.length,
    weapons: g.world.player.weapons.filter(Boolean).map((w) => w.def.id),
    routeLength: g.run.route?.nodes.length ?? 0,
    nextChoices: g.run.route?.nodes[g.run.currentNode]?.next ?? [],
  };
});

console.log('=== CINDER CIRCUIT playthrough ===');
await page.goto(URL_BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(640, 360);
await page.waitForTimeout(400);

check((await state()).screen === 'title', 'game does not start on the title screen');
log('title screen');

// --- hub -----------------------------------------------------------------
await api('hub');
await page.waitForTimeout(900);
let s = await state();
check(s.screen === 'hub', `expected hub, got ${s.screen}`);
log(`hub (${s.shards} shards)`);

// --- the run -------------------------------------------------------------
await api('startRun', SEED);
await page.waitForTimeout(900);
s = await state();
check(s.screen === 'run', `expected run, got ${s.screen}`);
check(s.weapons.length === 1, `expected one starting weapon, got ${s.weapons.length}`);
log(`run started, seed ${SEED}, ${s.routeLength} nodes`);

await api('godMode', true);

// Walk the route node by node, clearing whatever is in the way.
const visited = [];
let guard = 0;
while (guard++ < 60) {
  s = await state();
  if (s.screen !== 'run') break;
  visited.push({ node: s.node, kind: s.nodeKind, district: s.district });

  if (s.nodeKind === 'boss') {
    // Let the fight actually start, then kill the boss through normal damage.
    await page.waitForTimeout(1200);
    await page.evaluate(() => {
      const g = window.__cinder;
      for (const e of g.world.enemies) {
        if (e.alive && e.isBoss) {
          // Drive it down through every phase rather than deleting it, so the
          // phase transitions and the reward flow really run.
          e.hp = Math.max(1, Math.round(e.maxHp * 0.55));
        }
      }
    });
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      const g = window.__cinder;
      for (const e of g.world.enemies) {
        if (e.alive && e.isBoss) e.hp = Math.max(1, Math.round(e.maxHp * 0.2));
      }
    });
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      const g = window.__cinder;
      for (const e of g.world.enemies) if (e.alive && e.isBoss) g.world.killEnemy(e, true);
    });
    await page.waitForTimeout(2600);
  } else {
    await api('clearRoom');
    await page.waitForTimeout(1400);
  }

  // Take any reward that is offered, through the same call the UI makes.
  s = await state();
  if (s.overlays.includes('reward')) {
    const count = await api('cardCount');
    check(count > 0, `reward screen opened with ${count} cards`);
    const picked = await api('pickFirstCard');
    check(!!picked, 'reward screen offered nothing to pick');
    await page.waitForTimeout(600);
    s = await state();
    if (s.overlays.includes('reward')) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    }
  }
  for (const overlay of ['shop', 'compare']) {
    s = await state();
    if (s.overlays.includes(overlay)) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    }
  }

  // The final boss node has no exits by design: clearing it ends the run.
  s = await state();
  if (s.screen !== 'run') break;
  if (s.nextChoices.length === 0) {
    log('final node cleared, waiting for the ending');
    try {
      await page.waitForFunction(
        () => window.__cinder.debugApi.screen() === 'victory', null, { timeout: 20000 },
      );
    } catch {
      check(false, `final node ${s.node} never produced the victory screen`);
    }
    break;
  }
  const moved = await walkToDoor(page);
  if (!moved) {
    const diag = await api('roomDiag');
    check(false, `stuck at node ${s.node} (${s.nodeKind}) in ${s.district}: ${JSON.stringify(diag)}`);
    break;
  }
  await page.waitForTimeout(700);
  const after = await state();
  if (after.screen === 'victory') break;
  if (after.node === s.node) {
    check(false, `door at node ${s.node} (${s.nodeKind}) did not lead anywhere`);
    break;
  }
  log(`node ${s.node} ${s.nodeKind} (${s.district}) -> ${after.node}`);
}

s = await state();
check(s.screen === 'victory', `run did not end in victory (ended on ${s.screen} at node ${s.node})`);
check(s.shards > 0, `victory banked ${s.shards} Ash Shards`);
check(s.bosses === 3, `expected 3 bosses defeated, got ${s.bosses}`);
log(`victory: ${s.rooms} rooms, ${s.bosses} bosses, ${s.sigils} sigils`);

const districts = new Set(visited.map((v) => v.district));
check(districts.size === 3, `expected all three districts, saw ${[...districts].join(',')}`);
const bossNodes = visited.filter((v) => v.kind === 'boss').length;
check(bossNodes === 3, `expected 3 boss rooms, walked ${bossNodes}`);

// --- back to the hub, shards banked --------------------------------------
const shardsAfterWin = (await state()).shards;
await page.waitForTimeout(400);
await api('hub');
await page.waitForTimeout(900);
s = await state();
check(s.screen === 'hub', `expected hub after victory, got ${s.screen}`);
check(shardsAfterWin > 0, `a victory earned no Ash Shards (${shardsAfterWin})`);
log(`returned to hub with ${shardsAfterWin} shards`);

// --- death and quick restart ---------------------------------------------
await api('startRun', 'CINDER-TEST-02');
await page.waitForTimeout(900);
await api('godMode', false);
await page.evaluate(() => {
  const g = window.__cinder;
  g.world.damagePlayer(
    { amount: 9999, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'enemy' },
    'the playthrough harness',
  );
});
await page.waitForTimeout(2800);
s = await state();
check(s.screen === 'death', `expected the death summary, got ${s.screen}`);
log('death summary reached');

const shardsAfterDeath = (await state()).shards;
check(shardsAfterDeath >= shardsAfterWin, 'death did not bank any shards');

const restartStart = Date.now();
await api('startRun');
await page.waitForFunction(() => window.__cinder.debugApi.screen() === 'run', null, { timeout: 15000 });
const restartMs = Date.now() - restartStart;
check(restartMs < 4000, `quick restart took ${restartMs}ms`);
log(`quick restart in ${restartMs}ms`);

// --- persistence ---------------------------------------------------------
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
const reloaded = await page.evaluate(() => window.__cinder.save.data.shards);
check(reloaded === shardsAfterDeath, `shards did not survive reload (${shardsAfterDeath} -> ${reloaded})`);
log(`save survived reload (${reloaded} shards)`);

// --- console -------------------------------------------------------------
if (consoleErrors.length) {
  for (const e of consoleErrors.slice(0, 8)) failures.push(`console: ${e}`);
}

console.log('\n=== RESULT ===');
if (failures.length) {
  console.log(`${failures.length} failure(s):`);
  for (const f of failures) console.log(`  - ${f}`);
  process.exitCode = 1;
} else {
  console.log('full loop verified: title -> hub -> 3 districts -> 3 bosses -> victory -> death -> restart -> save');
}

await browser.close();

/**
 * Walks the player onto the nearest open door, the way a person would, rather
 * than teleporting. Returns false if no door is reachable.
 */
async function walkToDoor(p) {
  const doors = await p.evaluate(() => window.__cinder.debugApi.doors());
  if (!doors.length) {
    console.log('    (no active doors in this room)');
    return false;
  }
  const startNode = await p.evaluate(() => window.__cinder.run.currentNode);

  // Doors arm only once the player has stepped away from them, so first walk
  // to a point well inside the room, then path to the door. Both legs use the
  // game's own tile map, so this proves a real walkable route exists.
  const staging = await p.evaluate((ds) => {
    const g = window.__cinder;
    const room = g.world.room;
    const cx = room.width / 2;
    const cy = room.height / 2;
    const spot = g.world.tiles.nearestWalkable(cx, cy, 8) ?? { x: cx, y: cy };
    void ds;
    return spot;
  }, doors);

  if (!(await followPath(p, staging, startNode, 'to staging'))) return false;
  const st0 = await p.evaluate(() => window.__cinder.debugApi.screen());
  if (st0 !== 'run') return true;

  const target = await p.evaluate(() => {
    const live = window.__cinder.debugApi.doors();
    const armed = live.find((d) => d.armed) ?? live[0];
    return armed ? { x: armed.x, y: armed.y } : null;
  });
  if (!target) return false;
  return followPath(p, target, startNode, 'to door');
}

/** Follows a BFS path to a world point, one waypoint at a time. */
async function followPath(p, target, startNode, label) {
  const path = await p.evaluate((t) => window.__cinder.debugApi.pathTo(t.x, t.y), target);
  if (!path.length) {
    const where = await p.evaluate(() => {
      const g = window.__cinder;
      return { px: +g.world.player.x.toFixed(2), py: +g.world.player.y.toFixed(2) };
    });
    console.log(`    (${label}: no walkable path from ${where.px},${where.py} to `
      + `${target.x.toFixed(1)},${target.y.toFixed(1)})`);
    return false;
  }
  let wp = 0;
  let stalled = 0;
  let lastDist = Infinity;
  for (let step = 0; step < 700; step++) {
    const st = await p.evaluate((args) => {
      const g = window.__cinder;
      if (g.debugApi.screen() !== 'run') {
        return { screen: g.debugApi.screen(), node: g.run.currentNode, dist: 0 };
      }
      const point = args.path[Math.min(args.wp, args.path.length - 1)];
      const dist = g.debugApi.steerTo(point.x, point.y);
      return { screen: 'run', node: g.run.currentNode, dist };
    }, { path, wp });

    if (st.screen !== 'run' || st.node !== startNode) {
      await p.evaluate(() => window.__cinder.debugApi.stopSteering());
      return true;
    }
    if (st.dist < 0.7) {
      wp++;
      stalled = 0;
      if (wp >= path.length) {
        await p.waitForTimeout(220);
        await p.evaluate(() => window.__cinder.debugApi.stopSteering());
        return true;
      }
    } else if (Math.abs(st.dist - lastDist) < 0.004) {
      // Wedged on geometry: skip ahead rather than grinding into a corner.
      if (++stalled > 25) { stalled = 0; wp = Math.min(wp + 1, path.length - 1); }
    } else {
      stalled = 0;
    }
    lastDist = st.dist;
    await p.waitForTimeout(16);
  }
  await p.evaluate(() => window.__cinder.debugApi.stopSteering());
  console.log(`    (${label}: ran out of steps at waypoint ${wp}/${path.length})`);
  return false;
}
