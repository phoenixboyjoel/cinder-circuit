/**
 * Browser smoke test and screenshot capture.
 *
 * Drives a real build in a real browser through the same debug surface a
 * developer would use from the console, captures the shots used to review the
 * art, and fails loudly on any uncaught console error. It is the only check in
 * the project that exercises WebGL, the audio unlock path and the DOM UI
 * together.
 *
 *   node tools/capture.mjs                  # against http://127.0.0.1:4173
 *   node tools/capture.mjs --url=http://127.0.0.1:5173
 *   node tools/capture.mjs --quick          # smoke only, fewer shots
 *   node tools/capture.mjs --ui-only        # the DOM sweep, no fights
 *
 * `--ui-only` exists because the full pass drives two real boss fights and a
 * benchmark before it ever reaches the sweep, and the sweep is the half that
 * changes when a menu changes. Re-shooting 117 UI images should not cost a
 * playthrough. It runs the same `uiSweep` the full pass does, with the same
 * assertions, so a shot taken this way is the shot the full pass would take.
 */

import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'docs/screenshots');
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const URL_BASE = arg('url', 'http://127.0.0.1:4173');

// Refuse to measure a build that is not the one on disk. A preview server left
// running from an earlier session holds the port, the new one dies silently,
// and every number below would describe the wrong bundle. See served.mjs.
assertBuildIsFresh();
const SERVED_BUILD = await assertServedBuild(URL_BASE);
console.log(`measuring ${SERVED_BUILD} at ${URL_BASE}`);
const QUICK = args.includes('--quick');
/** Skips the two full passes and runs only the DOM sweep. See the header. */
const UI_ONLY = args.includes('--ui-only');

/**
 * The full pass: world art, combat, bosses, the benchmark and the save round
 * trip. Two viewports, because it drives real fights and costs minutes each.
 */
const VIEWPORTS = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1366x768', width: 1366, height: 768 },
];

/**
 * THE UI SWEEP, AND WHY IT HAD TO EXIST.
 *
 * The two viewports above are the two this project has always shot, and they
 * are the two whose `--px` happens to agree with the world's integer scale. The
 * UI's logical box is `viewport / --px`, and until this pass `--px` came from a
 * height-only media ladder while the world's scale came from both axes, so five
 * of twelve common resolutions disagreed — and every one of the disagreements
 * made the UI's box SMALLER than the world's 640x360 floor. 1440x900 laid the
 * menus out in 480x300 texels and cut six of the eight THIS RUN rows.
 *
 * None of that had ever been seen, because the rig only ever pointed a camera
 * at the two cases that pass. That is trap 7's third variant — a measurement
 * whose population silently excludes what it claims to cover — and this project
 * has now hit that variant three times: a clip audit that deleted its own
 * pickups before every capture, a telegraph test that hardcoded six radii and
 * omitted the two largest markers in the game, and this.
 *
 * So the UI sweep shoots the DOM screens at every resolution where the layout
 * can differ, and it does not merely photograph them: it ASSERTS, per viewport,
 * that `--px` equals the world's scale and that no screen cuts a text leaf
 * without a scroll affordance to say so. It costs no combat and no benchmark,
 * so nine viewports here are cheaper than one more full pass above.
 *
 * The list is every distinct (--px, box) pair a real display lands on:
 *   1280x720   the floor, 640x360 texels exactly — the tightest layout there is
 *   1366x768   --px 2, the widest box in common use
 *   1280x1024  was 427x341: DAMAGE TAKEN sliced in half by the CLOSE button
 *   1440x900   was 480x300: 2 of 8 THIS RUN rows, the worst measured case
 *   1600x900   was 533x300
 *   1680x1050  was 560x350
 *   1920x1080  --px 3, the reference
 *   2560x1440  --px 4: agreed with the world and was still the second worst
 *              screen in the game, because the modal ladder was in CSS pixels
 *   3840x2160  --px 6: the plate held a third of the characters 1366x768 did
 */
const UI_VIEWPORTS = [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1280x1024', width: 1280, height: 1024 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1600x900', width: 1600, height: 900 },
  { name: '1680x1050', width: 1680, height: 1050 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '2560x1440', width: 2560, height: 1440 },
  { name: '3840x2160', width: 3840, height: 2160 },
];

/**
 * Every visible text leaf on the open screen, and how many of them are cut by
 * an ancestor that offers nothing to say so.
 *
 * Both numbers are reported. `cut` on its own is not a defect — a settings row
 * below the fold of a scroller carrying a caret, an amber rule and a position
 * bar is reachable, and counting it would make the gate unpassable for any list
 * longer than its plate. `silent` is the defect: a leaf clipped by a box that
 * cannot scroll, or that scrolls with no visible affordance, which in this
 * Chrome is what a bare `overflow-y: auto` gives you because it composites
 * overlay scrollbars and they are transparent at rest.
 *
 * `leaves` is printed with them so a fall in `silent` cannot be a fall in the
 * population instead.
 */
const CUT_PROBE = () => {
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden'
      && s.display !== 'none' && +s.opacity > 0.05;
  };
  const announced = (e) => {
    const port = e.closest('.cc-port');
    if (!port || !port.classList.contains('is-scrollable')) return false;
    const bar = port.querySelector('.cc-port__bar');
    return !!bar && vis(bar);
  };
  const clipper = (e) => {
    for (let p = e.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowY !== 'visible' || s.overflowX !== 'visible') return p;
    }
    return null;
  };
  const out = { leaves: 0, cut: 0, silent: [] };
  const root = document.querySelector('.cc-menus');
  if (!root) return out;
  // THE WINDOW IS A CLIPPER AND THIS PROBE COULD NOT SEE IT.
  //
  // `clipper` walks up looking for an ancestor with non-visible overflow and
  // returns null when there is none, and the loop below used to `continue` on
  // null — so a line of type that ran off the BOTTOM OF THE SCREEN, with no
  // scroll port anywhere above it, was not cut, was not silent, and was not
  // even counted. The probe reported "0 of 366 text leaves silently cut" at all
  // nine viewports while THE ALTAR's three weapon cards were running past the
  // bottom edge of a 1920x1080 frame. Same shape as every other defect this
  // project keeps finding: the population excluded the case.
  //
  // The window edge is scored separately from a CSS overflow box because there
  // is no affordance that can excuse it. A scroll port may cut a line, provided
  // it says so with a visible bar; nothing says "there is more of this sentence
  // below your monitor".
  //
  // AND IT IS THE PART STILL SHOWING THAT IS SCORED. A row scrolled out of a
  // port is off screen too, and it is not a defect — the port clipped it and
  // the port has a bar that says so. So the element's rect is first intersected
  // with every clipping ancestor, which is the part a player can actually see
  // through the ports above it, and only THAT is compared with the window. A
  // leaf the ports have already hidden entirely is skipped: it is the port's
  // business and the test above already covers it.
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  //
  // The walk STOPS AT THE UI ROOT, and that is not a detail. `html` and `body`
  // both carry `overflow: hidden` and both measure exactly the viewport, so a
  // walk that runs all the way up intersects every element with the window and
  // the comparison below can never be anything but zero. Written that way first
  // and it turned 31 reported problems into a clean sweep — the check would
  // have shipped as a line of code that always passes, which is the same defect
  // in a probe that it is in a gate.
  const throughPorts = (e, r) => {
    let box = { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    for (let p = e.parentElement; p && p !== root.parentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowY === 'visible' && s.overflowX === 'visible') continue;
      const pr = p.getBoundingClientRect();
      box = {
        top: Math.max(box.top, pr.top),
        bottom: Math.min(box.bottom, pr.bottom),
        left: Math.max(box.left, pr.left),
        right: Math.min(box.right, pr.right),
      };
    }
    return box;
  };
  for (const e of root.querySelectorAll('*')) {
    if (!vis(e)) continue;
    const t = (e.textContent || '').trim();
    if (!t || [...e.children].some((c) => (c.textContent || '').trim().length)) continue;
    out.leaves++;
    const r = e.getBoundingClientRect();
    // One leaf counts once however many edges took a bite out of it, so that
    // "N of M leaves cut" is a count of leaves and not of reasons.
    let counted = false;
    const shown = throughPorts(e, r);
    if (shown.bottom - shown.top > 0.5 && shown.right - shown.left > 0.5) {
      const off = Math.max(0, -shown.top) + Math.max(0, shown.bottom - vh)
        + Math.max(0, -shown.left) + Math.max(0, shown.right - vw);
      if (off > 0.5) {
        out.cut++;
        counted = true;
        out.silent.push(
          `${Math.round(off)}px off SCREEN "${t.slice(0, 40)}" <${e.className || e.tagName}>`,
        );
      }
    }
    const c = clipper(e);
    if (!c) continue;
    const cr = c.getBoundingClientRect();
    const cut = Math.max(0, cr.top - r.top) + Math.max(0, r.bottom - cr.bottom)
      + Math.max(0, cr.left - r.left) + Math.max(0, r.right - cr.right);
    if (cut <= 0.5) continue;
    if (!counted) out.cut++;
    if (!announced(c)) {
      out.silent.push(`${Math.round(cut)}px off "${t.slice(0, 40)}" <${e.className || e.tagName}>`);
    }
  }
  return out;
};

mkdirSync(OUT, { recursive: true });

const problems = [];
const notes = [];

function note(msg) {
  notes.push(msg);
  console.log(`  ${msg}`);
}

async function main() {
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const results = [];

  for (const vp of (UI_ONLY ? [] : VIEWPORTS)) {
    console.log(`\n=== ${vp.name} ===`);
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    const errors = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
      if (m.type() === 'warning' && /missing sprite|overflow/i.test(m.text())) errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

    await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });

    // Boot can take a couple of seconds while every texture is generated.
    await page.waitForFunction(
      () => window.__cinder?.debugApi?.ready?.() === true,
      null,
      { timeout: 120000 },
    );
    const renderer = await page.evaluate(() => {
      const gl = window.__cinder.pipeline.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    });
    const software = /swiftshader|llvmpipe|software/i.test(renderer);
    note(`booted on ${renderer}${software ? ' (SOFTWARE — fps figures are not representative)' : ''}`);

    // A real gesture, so audio unlocks the way it does for a player.
    await page.mouse.move(vp.width / 2, vp.height / 2);
    await page.mouse.click(vp.width / 2, vp.height / 2);
    await settle(page);

    const shot = async (name) => {
      const file = resolve(OUT, `${vp.name}-${name}.png`);
      await page.screenshot({ path: file });
      note(`shot ${name}`);
      return file;
    };

    await shot('01-title');

    // Hub.
    await api(page, 'hub');
    await settle(page, 900);
    await shot('02-hub');

    // Start a deterministic run.
    await api(page, 'startRun', 'CINDER-TEST-01');
    await settle(page, 900);
    await shot('03-district-1');

    // A real fight: spawn a readable spread of enemies, then use the whole
    // control vocabulary against them. A screenshot with no enemies in it
    // proves nothing about how combat reads.
    await api(page, 'godMode', true);
    await api(page, 'jumpToFirstCombat');
    await settle(page, 900);
    const spawned = await page.evaluate(() => window.__cinder.debugApi.spawnShowcase());
    note(`showcase encounter: ${spawned} enemies`);
    await settle(page, 900);
    await drive(page, vp, 1800);
    await shot('04-combat');

    // A dash, caught mid-trail.
    //
    // This block used to be `keyboard.press('Space')` and a blind 90 ms sleep,
    // and it delivered a frame with NO DASH IN IT about one time in six.
    // Measured over 12 trials each: an instantaneous down+up produced a dash
    // 10/12, and both misses had dashCooldown 0 beforehand, so they were lost
    // presses rather than the cooldown refusing them. Holding the key for
    // 40 ms produced a dash 12/12. Critic pass 13 read one of these frames and
    // concluded the dash has no visual signature at all.
    //
    // The sleep was the other half of it. Under SwiftShader a 1920x1080
    // `page.screenshot()` takes 1.1-1.4 s while the simulation keeps running,
    // and the DASH gauge in the delivered pixels (it reads
    // 1 - dashCooldown/0.78, so it is a clock) shows the frame is sampled
    // 140-210 ms after the key, not the 90 ms the sleep asks for. So the shot
    // is taken off the SIMULATION's clock now: wait until the dash is actually
    // running, then shoot. Retried once, and stated in the notes either way,
    // because a screenshot that silently is not of the thing it is named after
    // is worse than a missing screenshot.
    let dashing = false;
    for (let attempt = 0; attempt < 2 && !dashing; attempt++) {
      await page.keyboard.down('KeyA');
      await page.waitForTimeout(120);
      await page.keyboard.down('Space');
      await page.waitForTimeout(40);
      await page.keyboard.up('Space');
      dashing = await page.waitForFunction(
        () => window.__cinder.world.player.dashTimer > 0,
        null,
        { timeout: 1500 },
      ).then(() => true).catch(() => false);
      if (!dashing) {
        await page.keyboard.up('KeyA');
        await settle(page, 900); // clear the 0.78 s cooldown before retrying
      }
    }
    // Shot immediately, with no lead at all, and that is deliberate. The lag
    // between asking for a screenshot and the pixels being sampled is not
    // stable: read back off the DASH gauge, the same request landed at 74 ms
    // once and at 273 ms with 45 ms of lead added — past the end of a 200 ms
    // dash. There is no lead value that reliably lands mid-dash, so the shot
    // is fired at the earliest instant the dash is provably running and the
    // jitter is spent going forwards rather than off the end.
    await shot('04b-dash');
    note(`dash frame: player was mid-dash at the shot: ${dashing}`);
    if (!dashing) problems.push(`${vp.name}: 04b-dash was captured with no dash running`);
    await page.keyboard.up('KeyA');
    await settle(page, 300);

    const midStats = await stats(page);
    note(`combat fps ${midStats.fps.toFixed(0)}, draw calls ${midStats.drawCalls}, sprites ok`);

    if (!QUICK) {
      // Reward cards, opened through the real offer builder.
      await api(page, 'clearRoom');
      await settle(page, 1400);
      await api(page, 'closeAllOverlays');
      const cards = await page.evaluate(() => window.__cinder.debugApi.openRewardCards());
      note(`reward screen: ${cards} cards`);
      await settle(page, 900);
      await shot('05-reward');
      await api(page, 'closeAllOverlays');
      await settle(page, 300);

      // Inventory and map overlays.
      await api(page, 'giveSigil', 'cinder_rounds', 'rare');
      await api(page, 'giveSigil', 'arc_step', 'epic');
      await api(page, 'giveSigil', 'plated_heart', 'common');
      await api(page, 'openOverlay', 'inventory');
      await settle(page, 500);
      await shot('06-inventory');
      await api(page, 'closeAllOverlays');
      await settle(page, 200);

      await api(page, 'openOverlay', 'map');
      await settle(page, 500);
      await shot('07-map');
      await api(page, 'closeAllOverlays');
      await settle(page, 200);

      const shopItems = await page.evaluate(() => window.__cinder.debugApi.openShop());
      note(`shop: ${shopItems} items`);
      await settle(page, 600);
      await shot('07b-shop');
      await api(page, 'closeAllOverlays');
      await settle(page, 200);

      // Each district and each boss.
      for (const [district, index] of [['chapel', '08'], ['foundry', '09'], ['ossuary', '10']]) {
        await api(page, 'godMode', true);
        await api(page, 'jumpToBoss', district);
        await settle(page, 1400);
        // Walk in to engage rather than shooting from the entry door: a player
        // pinned against the far wall is the worst case for framing and not
        // what a fight actually looks like.
        for (let i = 0; i < 90; i++) {
          await page.evaluate(() => {
            const g = window.__cinder;
            const b = g.world.enemies.find((e) => e.isBoss);
            if (b) g.debugApi.steerTo(b.x, b.y + 4.5);
          });
          await page.waitForTimeout(16);
        }
        await api(page, 'stopSteering');
        await drive(page, vp, 1600);
        await shot(`${index}-boss-${district}`);
        // And one caught during a telegraph, which is the frame that decides
        // whether the fight is fair.
        const gotTelegraph = await page.waitForFunction(() => {
          const g = window.__cinder;
          const b = g.world.enemies.find((e) => e.isBoss);
          return !!b && (b.state === 'telegraph' || b.anim === 'telegraph');
        }, null, { timeout: 12000 }).then(() => true).catch(() => false);
        await shot(`${index}b-boss-${district}-telegraph`);
        note(`${district} telegraph frame captured: ${gotTelegraph}`);
        const s = await stats(page);
        note(`${district} boss: fps ${s.fps.toFixed(0)}, hostile bullets ${s.hostile}`);
        results.push({ viewport: vp.name, scene: `boss-${district}`, ...s });
      }

      // Projectile stress.
      await api(page, 'stressProjectiles', 260);
      await settle(page, 300);
      await shot('11-stress');
      const stress = await stats(page);
      note(`stress: ${stress.projectiles} projectiles, fps ${stress.fps.toFixed(0)}`);
      results.push({ viewport: vp.name, scene: 'stress', ...stress });
      // Under software rendering the absolute fps is meaningless; only flag it
      // when a real GPU is present. Frame cost on real hardware is measured by
      // the benchmark in the README instead.
      if (!software && stress.fps < 45) {
        problems.push(`${vp.name}: stress fps ${stress.fps.toFixed(0)} below 45`);
      } else if (software) {
        note(`stress fps ${stress.fps.toFixed(0)} (software renderer, informational only)`);
      }

      // Settings and pause.
      await api(page, 'closeAllOverlays');
      await api(page, 'openOverlay', 'pause');
      await settle(page, 400);
      await shot('12-pause');
      await api(page, 'closeAllOverlays');
      await api(page, 'openOverlay', 'settings');
      await settle(page, 400);
      await shot('13-settings');
      await api(page, 'closeAllOverlays');

      // Death flow.
      await api(page, 'godMode', false);
      await api(page, 'setHp', 1);
      await settle(page, 400);
      // Killed by something the game could actually kill you with. The label
      // goes straight onto the death screen and into the persisted run record,
      // so naming the harness there put a debug string in the one screenshot
      // most likely to be looked at.
      await page.evaluate(() => {
        const g = window.__cinder;
        const nearby = g.world.enemies.find((e) => e.alive);
        g.world.damagePlayer(
          { amount: 999, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'enemy' },
          nearby ? nearby.def.name : 'a stray round',
        );
      });
      await settle(page, 2600);
      await shot('14-death');

      // Save persistence across a reload.
      const shardsBefore = await page.evaluate(() => window.__cinder.save.data.shards);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
      const shardsAfter = await page.evaluate(() => window.__cinder.save.data.shards);
      if (shardsAfter !== shardsBefore) {
        problems.push(`${vp.name}: save did not persist (${shardsBefore} -> ${shardsAfter})`);
      } else {
        note(`save persisted across reload (${shardsAfter} shards)`);
      }
    }

    const final = await stats(page);
    results.push({ viewport: vp.name, scene: 'final', ...final });

    // A frame-cost benchmark that does not depend on the display refresh rate.
    // Skipped under software rendering: SwiftShader does not honour gl.finish()
    // the way a real driver does, so the figures come back measuring CPU submit
    // only and are lower than the same scene on real hardware — worse than
    // useless in a report. Run `__cinder.debugApi.benchmark()` in a real
    // browser instead; the README records the numbers from an RTX 4070 Ti.
    const bench = software ? null : await page.evaluate(() => {
      const g = window.__cinder;
      g.debugApi.startRun('CINDER-TEST-01');
      g.debugApi.godMode(true);
      g.debugApi.jumpToBoss('ossuary');
      return g.debugApi.benchmark(80);
    });
    results.push({ viewport: vp.name, scene: 'benchmark', renderer, software, bench });
    if (bench) {
      for (const b of bench) note(`bench ${b.scene}: ${b.msPerFrame}ms, ${b.drawCalls} draw calls`);
    } else {
      note('frame benchmark skipped: software renderer cannot be timed meaningfully');
    }

    if (errors.length) {
      for (const e of errors.slice(0, 12)) problems.push(`${vp.name} console: ${e}`);
    } else {
      note('no console errors');
    }

    await context.close();
  }

  await browser.close();

  // Its own browser, and a fresh one every few viewports - see uiSweep.
  if (!QUICK) await uiSweep(results);

  writeFileSync(
    resolve(OUT, 'capture-report.json'),
    JSON.stringify({ when: new Date().toISOString(), results, problems, notes }, null, 2),
  );

  console.log('\n=== SUMMARY ===');
  console.log(`screenshots: ${OUT}`);
  if (problems.length) {
    console.log(`\nPROBLEMS (${problems.length}):`);
    for (const p of problems) console.log(`  - ${p}`);
    process.exitCode = 1;
  } else {
    console.log('no problems found');
  }
}

/**
 * The DOM screens at every resolution whose layout can differ, shot and
 * checked. See UI_VIEWPORTS for why this is separate from the full pass.
 */
async function uiSweep(results) {
  console.log('\n=== UI SWEEP ===');
  // A browser of its own, recycled every three viewports.
  //
  // The first version reused the full pass's browser for all nine and died
  // at the seventh with `waitForFunction: Timeout 120000ms exceeded` waiting
  // for ready() - a boot that takes about eight seconds cold. Nine WebGL
  // contexts and two boss fights into one SwiftShader process, boot stops
  // completing at all, and a sweep that cannot boot reports nothing rather
  // than reporting a failure. Recycling costs a launch every third viewport.
  let browser = null;
  let sinceLaunch = 0;
  for (const vp of UI_VIEWPORTS) {
    if (browser === null || sinceLaunch >= 3) {
      if (browser) await browser.close();
      browser = await chromium.launch({
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      });
      sinceLaunch = 0;
    }
    sinceLaunch++;
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForFunction(
      () => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 180000 },
    );
    await page.mouse.click(vp.width / 2, vp.height / 2);
    await api(page, 'startRun', 'CINDER-TEST-01');
    await api(page, 'godMode', true);
    await api(page, 'giveCrowns', 400);
    await api(page, 'giveSigil', 'cinder_rounds', 'rare');
    await api(page, 'giveSigil', 'arc_step', 'epic');
    await api(page, 'giveSigil', 'plated_heart', 'common');
    await settle(page, 1200);

    // The disagreement this sweep exists for. `--px` is the UI's texel and
    // `pipeline.size.scale` is the world's; they are the same decision and a
    // difference between them is the bug, not a tolerance.
    const geo = await page.evaluate(() => {
      const px = Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--px'),
      );
      return { px, scale: window.__cinder.pipeline.size.scale };
    });
    const box = `${Math.round(vp.width / geo.px)}x${Math.round(vp.height / geo.px)}`;
    note(`${vp.name}: --px ${geo.px}, world ${geo.scale}x, UI box ${box} texels`);
    if (geo.px !== geo.scale) {
      problems.push(
        `${vp.name}: --px is ${geo.px} but the world renders at ${geo.scale}x`
        + ' — the UI and the world disagree about the size of a texel',
      );
    }
    // The floor the two-axis ladder exists to hold. Every screen is authored
    // against it, so a box under it is a layout nothing was designed for.
    const [bw, bh] = box.split('x').map(Number);
    if (bw < 640 || bh < 360) {
      problems.push(`${vp.name}: UI box ${box} texels is under the 640x360 floor`);
    }

    // THE THREE HUB-STATION SHOTS USED TO CAPTURE THE PLAIN HUB.
    //
    // They toggled the `is-open` class on the panel directly. That class is
    // written EVERY FRAME by Menus.updateHub from `snapshot.hub.activeStation`,
    // which Game.stepHub sets from the player's distance to the station — so
    // the class was set here and cleared by the next tick of the game, roughly
    // 16ms later, and 900ms after that the screenshot was taken. All 27 shots
    // (three screens x nine viewports) were the plain hub: measured on the
    // shipped files, ui-1920x1080-hub-station.png and ui-1920x1080-hub-altar.png
    // are the same screen and differ only by animated flame. The meta-upgrade
    // altar, the entire between-runs progression surface, was unrepresented at
    // every viewport and no critic pass had ever seen it.
    //
    // The fix is to reach the state the way a player does: walk to the station.
    // `debugApi.steerTo` cannot do it — `debugMove` is read in `stepRun` and
    // NOT in `stepHub`, so steering is inert in the hub, which is presumably why
    // the class shortcut existed at all. So this presses the movement keys, the
    // same events a keyboard produces, and follows `debugApi.pathTo`'s walkable
    // waypoints rather than a straight line, because the hub has pillars in it.
    // It then WAITS FOR THE GAME to open the panel and fails the sweep if it
    // never does, so this can never silently go back to shooting the plain hub.
    const STATION_ORDER = ['altar', 'upgrades', 'history', 'morrow', 'dummy'];
    const STATION_PANEL = {
      altar: '.cc-hub__altar',
      upgrades: '.cc-hub__upgrades',
      history: '.cc-hub__history',
      morrow: '.cc-hub__morrow',
      dummy: '.cc-hub__dummy',
    };
    const MOVE_KEYS = { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' };

    async function walkToStation(page, id) {
      const held = new Set();
      const release = async () => {
        for (const k of held) await page.keyboard.up(k);
        held.clear();
      };
      const hold = async (want) => {
        for (const k of held) if (!want.has(k)) await page.keyboard.up(k);
        for (const k of want) if (!held.has(k)) await page.keyboard.down(k);
        held.clear();
        for (const k of want) held.add(k);
      };
      await page.evaluate(() => window.__cinder.debugApi.hub());
      await settle(page, 600);
      // WALK UNTIL THE PANEL OPENS OR THE PLAYER STOPS CLOSING THE DISTANCE.
      //
      // This was a flat 62 steps of 80ms — five seconds, on the reasoning that
      // the hub is 26x18 units and the player crosses it in about two. That
      // reasoning is about SIMULATED time and the budget is spent in WALL time,
      // and the two are not the same under SwiftShader: at 3840x2160 the frame
      // costs enough that five wall seconds are not five simulated ones, and
      // `3840x2160 hub-board: never reached the station — never opened (closed)`
      // is what that looks like from outside. A fixed wall-clock budget for a
      // job measured in world units is a resolution-dependent flake, and a rig
      // that flakes at one viewport of nine gets its assertion deleted.
      //
      // So the budget is progress, not time: 240 steps is the ceiling, and the
      // walk gives up early only when 25 consecutive steps have failed to get
      // measurably closer — which is a player wedged on geometry, and says so.
      let best = Infinity;
      let stalled = 0;
      for (let step = 0; step < 240; step++) {
        const st = await page.evaluate(([i, sel]) => {
          const g = window.__cinder;
          const anchors = g.debugApi.lightAnchors();
          const a = anchors[i];
          if (!a) return { missing: true };
          const p = g.world.player;
          // The first waypoint that is far enough away to give a direction.
          const path = g.debugApi.pathTo(a.x, a.y);
          const wp = path.find((w) => Math.hypot(w.x - p.x, w.y - p.y) > 0.45)
            ?? { x: a.x, y: a.y };
          const el = document.querySelector(sel);
          return {
            dx: wp.x - p.x,
            dy: wp.y - p.y,
            dist: Math.hypot(a.x - p.x, a.y - p.y),
            open: el ? el.classList.contains('is-open') : false,
          };
        }, [STATION_ORDER.indexOf(id), STATION_PANEL[id]]);
        if (st.missing) { await release(); return 'no such station anchor'; }
        if (st.open) { await release(); return null; }
        if (st.dist < best - 0.02) { best = st.dist; stalled = 0; } else { stalled++; }
        if (stalled >= 25) {
          await release();
          return `the player stopped closing the distance ${st.dist.toFixed(2)} units short`;
        }
        const want = new Set();
        if (st.dx > 0.2) want.add(MOVE_KEYS.right);
        if (st.dx < -0.2) want.add(MOVE_KEYS.left);
        if (st.dy > 0.2) want.add(MOVE_KEYS.down);
        if (st.dy < -0.2) want.add(MOVE_KEYS.up);
        await hold(want);
        await settle(page, 80);
      }
      await release();
      const why = await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        return el ? (el.classList.contains('is-open') ? 'open' : 'closed') : 'no panel element';
      }, STATION_PANEL[id]);
      return why === 'open' ? null : `never opened (${why})`;
    }

    const screens = [
      ['hub', () => window.__cinder.debugApi.hub()],
      ['hub-altar', 'walk:altar'],
      ['hub-station', 'walk:upgrades'],
      ['hub-board', 'walk:history'],
      ['inventory', () => window.__cinder.debugApi.openOverlay('inventory')],
      ['pause', () => window.__cinder.debugApi.openOverlay('pause')],
      ['settings', () => window.__cinder.debugApi.openOverlay('settings')],
      ['controls', () => window.__cinder.debugApi.openOverlay('controls')],
      ['credits', () => window.__cinder.debugApi.openOverlay('credits')],
      ['map', () => window.__cinder.debugApi.openOverlay('map')],
      ['death', () => window.__cinder.debugApi.openOverlay('death')],
      ['reward', () => window.__cinder.debugApi.openRewardCards()],
      ['shop', () => window.__cinder.debugApi.openShop()],
    ];
    let silentHere = 0;
    let leavesHere = 0;
    for (const [name, open, arg] of screens) {
      // Caught rather than thrown: a screen that will not open is one problem
      // to report, not a reason to abandon the eight viewports after it.
      try {
        if (typeof open === 'string' && open.startsWith('walk:')) {
          const failure = await walkToStation(page, open.slice(5));
          if (failure) {
            // NOT a `continue`. A hub-station shot that failed to reach its
            // station is the exact defect this rig had for its whole life, and
            // it has to be reported AND the shot still taken, so the failure is
            // visible in the file as well as in the report.
            problems.push(`${vp.name} ${name}: never reached the station — ${failure}`);
          }
        } else {
          await page.evaluate(open, arg);
        }
      } catch (e) {
        problems.push(`${vp.name} ${name}: could not be opened — ${e.message.split('\n')[0]}`);
        continue;
      }
      // 900ms, not 500. A panel is built on its first open, and at 3840x2160
      // under SwiftShader the credits plate - 17 lines and an arcade rule -
      // was not laid out inside 500ms. The probe read zero leaves and scored
      // it a clean screen, which is the failure mode this whole sweep exists
      // to stop, so the count is also asserted below.
      await settle(page, 900);
      const r = await page.evaluate(CUT_PROBE);
      leavesHere += r.leaves;
      silentHere += r.silent.length;
      await page.screenshot({ path: resolve(OUT, `ui-${vp.name}-${name}.png`) });
      // A screen with no text on it has not passed, it has not rendered.
      if (r.leaves === 0) {
        problems.push(`${vp.name} ${name}: rendered no text at all - the screen did not open`);
      }
      if (r.silent.length) {
        problems.push(
          `${vp.name} ${name}: ${r.silent.length} of ${r.leaves} text leaves cut with no`
          + ` scroll affordance — ${r.silent.slice(0, 3).join('; ')}`,
        );
      }
      // Nothing to close between hub shots any more: the panels are opened by
      // the player standing at a station, so walking to the next one closes the
      // last one through the same code that opened it. Clearing the class here
      // would only be undone by the next frame anyway, which is the bug this
      // whole section existed to carry.
      if (name === 'hub-board') await api(page, 'startRun', 'CINDER-TEST-01');
      await api(page, 'closeAllOverlays');
      await settle(page, 250);
    }
    note(`${vp.name}: ${silentHere} of ${leavesHere} text leaves silently cut`
      + ` across ${screens.length} screens`);
    results.push({
      viewport: vp.name, scene: 'ui-sweep', px: geo.px, worldScale: geo.scale,
      box, leaves: leavesHere, silent: silentHere,
    });
    for (const e of errors.slice(0, 4)) problems.push(`${vp.name} ui-sweep ${e}`);
    await context.close();
  }
  if (browser) await browser.close();
}

async function api(page, method, ...params) {
  await page.evaluate(
    ([m, ps]) => {
      const fn = window.__cinder?.debugApi?.[m];
      if (typeof fn === 'function') fn(...ps);
    },
    [method, params],
  );
}

async function stats(page) {
  return page.evaluate(() => window.__cinder.debugApi.stats());
}

async function settle(page, ms = 500) {
  await page.waitForTimeout(ms);
}

/** Exercises the full control vocabulary so the shot shows a live fight. */
async function drive(page, vp, duration = 2600) {
  const cx = vp.width / 2;
  const cy = vp.height / 2;
  const end = Date.now() + duration;
  await page.keyboard.down('KeyD');
  let i = 0;
  while (Date.now() < end) {
    const a = (i / 12) * Math.PI * 2;
    await page.mouse.move(cx + Math.cos(a) * 260, cy + Math.sin(a) * 150);
    await page.mouse.down();
    await page.waitForTimeout(90);
    await page.mouse.up();
    if (i % 5 === 3) await page.keyboard.press('Space');
    if (i % 9 === 7) await page.keyboard.press('KeyR');
    if (i % 11 === 9) await page.keyboard.press('KeyQ');
    if (i % 7 === 5) {
      await page.mouse.down({ button: 'right' });
      await page.mouse.up({ button: 'right' });
    }
    i++;
  }
  await page.keyboard.up('KeyD');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
