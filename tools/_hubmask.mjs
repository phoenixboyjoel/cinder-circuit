/**
 * Scratch. Were `.cc-prompt` and `.cc-vitals` over the DUMMY and the ARMOURY
 * BEFORE the hub cards moved, or did moving them put those two there?
 *
 * hud-occlusion.mjs reports the LARGEST single painter over a subject and says
 * so — "taking the largest single one is a LOWER bound on the union". That is
 * honest about the number and silent about the census: while `.cc-hub__altar`
 * covered the DUMMY's prop at 100%, any other element also covering it was
 * invisible to the row. So a round that moves the altar off the DUMMY cannot
 * tell, from the gate's output alone, whether it revealed a second occluder or
 * created one.
 *
 * This asks the question directly. It lists EVERY painter over each subject,
 * and it does it twice at each viewport: once with the shipped layout, and
 * once with the pre-change panel geometry injected back over it as a
 * stylesheet. The second pass is the old build's geometry on the new build's
 * DOM, which is all that is needed — `.cc-prompt` and `.cc-vitals` are in
 * src/styles/hud.css and neither this round's diff nor this stylesheet touches
 * them.
 *
 *   node tools/_hubmask.mjs [url] [viewport]
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const POSITIONAL = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const URL_BASE = POSITIONAL[0] ?? 'http://127.0.0.1:4173';
const ONLY = POSITIONAL[1] ?? '';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

/** The five panel rules exactly as they stood at 03c0659. */
const LEGACY_CSS = `
.cc-hub__panel { bottom: auto; width: auto; max-height: none; padding: var(--space-4) var(--space-5); }
.cc-hub__altar {
  left: 50%; right: auto; bottom: var(--space-5); transform: translateX(-50%);
  width: min(calc(var(--px) * 480), 92vw);
}
.cc-hub__upgrades {
  left: 50%; right: auto; top: 50%; transform: translate(-50%, -50%);
  width: min(calc(var(--px) * 340), 88vw); max-height: min(78vh, calc(var(--px) * 280));
}
.cc-hub__history {
  left: auto; right: var(--space-5); top: 50%; transform: translateY(-50%);
  width: min(calc(var(--px) * 210), 40vw); max-height: min(72vh, calc(var(--px) * 259));
}
.cc-hub__morrow, .cc-hub__dummy {
  left: 50%; right: auto; bottom: var(--space-6); transform: translateX(-50%);
  width: min(calc(var(--px) * 310), 80vw);
}
`;

const STATIONS = [
  { kind: 'altar', label: 'ARMOURY', panel: 'altar' },
  { kind: 'upgrades', label: 'MASKSMITH', panel: 'upgrades' },
  { kind: 'history', label: 'RECORDS', panel: 'history' },
  { kind: 'morrow', label: 'MORROW', panel: 'morrow' },
  { kind: 'dummy', label: 'DUMMY', panel: 'dummy' },
];

const VIEWPORTS = [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1920x1080', width: 1920, height: 1080 },
].filter((v) => !ONLY || v.name === ONLY);

const PAINTERS = () => {
  const out = [];
  const root = document.getElementById('ui-root');
  if (!root) return out;
  const transparent = (c) => !c || c === 'transparent' || /rgba\(\s*0,\s*0,\s*0,\s*0\s*\)/.test(c);
  const walk = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    if (!(Number.parseFloat(cs.opacity) > 0)) return;
    const hasBg = !transparent(cs.backgroundColor) || cs.backgroundImage !== 'none';
    let hasBorder = false;
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      const w = Number.parseFloat(cs[`border${side}Width`]);
      if (w > 0 && cs[`border${side}Style`] !== 'none' && !transparent(cs[`border${side}Color`])) {
        hasBorder = true;
      }
    }
    if (hasBg || hasBorder) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        out.push({ name: el.className || el.tagName.toLowerCase(), x: r.left, y: r.top, w: r.width, h: r.height });
      }
    }
    for (const child of el.children) walk(child);
  };
  walk(root);
  return out;
};
const PAINTERS_SRC = String(PAINTERS);

const everyEval = ({ paintersSrc, stations }) => {
  const g = window.__cinder;
  const api = g.debugApi;
  const painters = (0, eval)(`(${paintersSrc})`)();
  const anchors = api.lightAnchors();
  const W = window.innerWidth;
  const H = window.innerHeight;
  const px = (wx, wy, h) => { const p = api.project(wx, wy, h); return { x: p[0] * W, y: p[1] * H }; };
  const out = [];
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const a = anchors[i];
    const rect = g.assets.atlas.set(`npc_${st.kind}`).frames[0];
    const propW = rect.w / 32;
    const propH = rect.h / 32;
    const font = g.assets.font;
    const glyphW = font.advance / 32;
    const halfRun = (st.label.length * glyphW) / 2;
    const cam = g.camera;
    const halfView = Math.max(halfRun, cam.viewWidth / 2 - 0.35);
    const cx = Math.min(Math.max(a.x, cam.x - halfView + halfRun), cam.x + halfView - halfRun);
    const pad = 3 / 32;
    const startX = Math.round((cx - halfRun) * 32) / 32;
    const labelH = 1.9;
    const labelHalfH = ((font.glyphH / 32) + pad) / 2;
    const subjects = [
      {
        part: 'prop',
        left: px(a.x, a.y, 0).x - (propW / 2) * (px(a.x + 1, a.y, 0).x - px(a.x, a.y, 0).x),
        right: px(a.x, a.y, 0).x + (propW / 2) * (px(a.x + 1, a.y, 0).x - px(a.x, a.y, 0).x),
        top: px(a.x, a.y, propH).y,
        bottom: px(a.x, a.y, 0).y,
      },
      {
        part: 'label',
        left: px(startX - pad, a.y, labelH).x,
        right: px(startX + halfRun * 2 + pad, a.y, labelH).x,
        top: px(a.x, a.y, labelH + labelHalfH).y,
        bottom: px(a.x, a.y, labelH - labelHalfH).y,
      },
    ];
    for (const sub of subjects) {
      const x0 = Math.max(0, sub.left);
      const y0 = Math.max(0, sub.top);
      const x1 = Math.min(W, sub.right);
      const y1 = Math.min(H, sub.bottom);
      const onScreen = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
      if (onScreen <= 0) continue;
      const hits = [];
      for (const r of painters) {
        const ix = Math.max(0, Math.min(x1, r.x + r.w) - Math.max(x0, r.x));
        const iy = Math.max(0, Math.min(y1, r.y + r.h) - Math.max(y0, r.y));
        const area = ix * iy;
        if (area <= 0) continue;
        hits.push(`${r.name.split(' ').slice(0, 2).join('.')}=${(100 * area / onScreen).toFixed(1)}%`);
      }
      if (hits.length) out.push({ station: st.label, part: sub.part, hits: hits.join('  ') });
    }
  }
  return out;
};

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
for (const vp of VIEWPORTS) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => window.__cinder && window.__cinder.debugApi
    && window.__cinder.debugApi.ready() === true, null, { timeout: 240000 });
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__cinder.debugApi.hub());
  await page.waitForTimeout(900);
  await page.waitForFunction(() => {
    const el = document.querySelector('.cc-banner');
    return !el || getComputedStyle(el).display === 'none';
  }, null, { timeout: 6000 }).catch(() => {});

  for (const layout of ['shipped', 'pre-change']) {
    if (layout === 'pre-change') {
      await page.addStyleTag({ content: LEGACY_CSS });
      await page.waitForTimeout(300);
    }
    console.log(`\n=== ${vp.name}  ${layout} panel geometry`);
    for (let i = 0; i < STATIONS.length; i++) {
      await page.evaluate((n) => {
        const g = window.__cinder;
        const a = g.debugApi.lightAnchors()[n];
        g.world.player.x = a.x;
        g.world.player.y = a.y;
      }, i);
      await page.waitForTimeout(400);
      const rows = await page.evaluate(everyEval, { paintersSrc: PAINTERS_SRC, stations: STATIONS });
      for (const r of rows) {
        console.log(`  at-${STATIONS[i].panel.padEnd(9)} ${r.station.padEnd(9)} ${r.part.padEnd(5)}  ${r.hits}`);
      }
      // The two HUD boxes above, in texels from the frame edge they are
      // anchored to, so the hand-off says how far each has to move rather than
      // that it has to move.
      if (layout === 'shipped') {
        const hud = await page.evaluate(() => {
          const px = Number.parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue('--px'),
          );
          const out = {};
          for (const sel of ['.cc-prompt', '.cc-vitals']) {
            const el = document.querySelector(sel);
            if (!el) continue;
            const r = el.getBoundingClientRect();
            out[sel] = {
              leftTex: +(r.left / px).toFixed(1),
              rightTex: +(r.right / px).toFixed(1),
              topTex: +(r.top / px).toFixed(1),
              upFromBottomTex: +((window.innerHeight - r.top) / px).toFixed(1),
              wTex: +(r.width / px).toFixed(1),
              hTex: +(r.height / px).toFixed(1),
            };
          }
          return out;
        });
        console.log(`    HUD ${JSON.stringify(hud)}`);
      }
    }
  }
  await page.close();
}
await browser.close();
