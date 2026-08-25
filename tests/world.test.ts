/**
 * Room templates, route generation and the encounter director.
 *
 * These are the systems that can strand a player mid-run, so they are checked
 * exhaustively rather than by sampling: every authored template, and hundreds
 * of route seeds.
 */

import { describe, it, expect } from 'vitest';
import { ALL_TEMPLATES, templatesFor, templateById } from '../src/world/templates/index.ts';
import { validateTemplate, parseTemplate, doorInnerTile, doorSpawnPoint } from '../src/world/RoomGenerator.ts';
import { generateRoute, auditRoute } from '../src/world/RouteGenerator.ts';
import { planEncounter, auditEncounter } from '../src/game/Director.ts';
import { TileMap } from '../src/world/Collision.ts';
import { DISTRICT_ORDER, TILE } from '../src/game/types.ts';
import { BOSSES } from '../src/content/bossData.ts';
import { HUB_DECOR } from '../src/world/templates/special.ts';
import { NPC_SIZE, NPC_DECOR_KINDS, NPC_STATION_KINDS } from '../src/art/sprites/npc.ts';
import { WALL_HEIGHT, PILLAR_HEIGHT, COVER_HEIGHT } from '../src/render/WorldMesh.ts';
import { CAMERA_PITCH_DEG } from '../src/render/CameraRig.ts';

const QA_SEEDS = ['CINDER-TEST-01', 'CINDER-TEST-02', 'CINDER-BOSS-RUSH'];

describe('room templates', () => {
  it('there are enough of them', () => {
    for (const d of DISTRICT_ORDER) {
      const combat = templatesFor(d, 'combat').filter((t) => t.district === d);
      expect(combat.length, `${d} combat templates`).toBeGreaterThanOrEqual(8);
    }
    expect(templatesFor('chapel', 'boss').length).toBeGreaterThanOrEqual(1);
    expect(templatesFor('chapel', 'shop').length).toBeGreaterThanOrEqual(1);
    expect(templatesFor('chapel', 'rest').length).toBeGreaterThanOrEqual(1);
    expect(templatesFor('chapel', 'entry').length).toBeGreaterThanOrEqual(1);
  });

  it('every template id is unique', () => {
    const ids = ALL_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(ALL_TEMPLATES.map((t) => [t.id, t] as const))('%s validates', (_id, t) => {
    const r = validateTemplate(t);
    if (!r.ok) throw new Error(`${t.id}:\n  ${r.errors.join('\n  ')}`);
    expect(r.ok).toBe(true);
  });

  it('every door leads somewhere walkable and the player can stand there', () => {
    for (const t of ALL_TEMPLATES) {
      const room = parseTemplate(t, 'chapel', 1);
      const map = new TileMap();
      map.load(room);
      for (const d of room.doors) {
        const inner = doorInnerTile(room, d);
        expect(map.solidAt(inner.x, inner.y), `${t.id} door inner ${d.dir}`).toBe(false);
        const spawn = doorSpawnPoint(room, d);
        // The spawn point may need nudging, but a walkable tile must exist near it.
        const near = map.nearestWalkable(spawn.x, spawn.y, 3);
        expect(near, `${t.id} door spawn ${d.dir}`).not.toBeNull();
      }
    }
  });

  it('spawn points are reachable, not in walls, and clear of the entry', () => {
    for (const t of ALL_TEMPLATES) {
      const room = parseTemplate(t, 'chapel', 1);
      const map = new TileMap();
      map.load(room);
      const seen = map.floodFill(room.entry.x, room.entry.y);
      for (const s of room.spawnPoints) {
        const tx = Math.floor(s.x);
        const ty = Math.floor(s.y);
        expect(map.solidAt(s.x, s.y), `${t.id} spawn in wall`).toBe(false);
        expect(seen[ty * room.width + tx], `${t.id} spawn unreachable`).toBe(1);
        const d = Math.hypot(s.x - room.entry.x, s.y - room.entry.y);
        expect(d, `${t.id} spawn too close to entry`).toBeGreaterThan(2.4);
      }
    }
  });

  it('a player circle can stand at every entry without clipping', () => {
    for (const t of ALL_TEMPLATES) {
      const room = parseTemplate(t, 'chapel', 1);
      const map = new TileMap();
      map.load(room);
      const c = { x: room.entry.x, y: room.entry.y, radius: 0.34 };
      expect(map.circleHitsSolid(c.x, c.y, c.radius), `${t.id} entry blocked`).toBe(false);
    }
  });

  it('boss arenas are big and mostly open', () => {
    for (const id of DISTRICT_ORDER) {
      const t = templateById(`boss_${id}`);
      expect(t, `boss_${id} exists`).toBeTruthy();
      const room = parseTemplate(t!, id, 1);
      expect(room.width).toBeGreaterThanOrEqual(24);
      expect(room.height).toBeGreaterThanOrEqual(16);
      // What matters is not raw walkable count but one contiguous space big
      // enough to dodge a full-arena pattern in. The Ossuary arena is a
      // deliberate island over void, so it fails a naive percentage test while
      // being the most open of the three to actually fight in.
      const map = new TileMap();
      map.load(room);
      const seen = map.floodFill(room.entry.x, room.entry.y);
      let region = 0;
      let minX = room.width; let maxX = 0; let minY = room.height; let maxY = 0;
      for (let ty = 0; ty < room.height; ty++) {
        for (let tx = 0; tx < room.width; tx++) {
          if (!seen[ty * room.width + tx]) continue;
          region++;
          if (tx < minX) minX = tx;
          if (tx > maxX) maxX = tx;
          if (ty < minY) minY = ty;
          if (ty > maxY) maxY = ty;
        }
      }
      const interior = (room.width - 2) * (room.height - 2);
      expect(region / interior, `boss_${id} contiguous arena`).toBeGreaterThan(0.55);
      expect(maxX - minX, `boss_${id} arena width`).toBeGreaterThanOrEqual(16);
      expect(maxY - minY, `boss_${id} arena depth`).toBeGreaterThanOrEqual(9);
      expect(room.spawnPoints.length, `boss_${id} has no ordinary spawns`).toBe(0);
    }
  });

  it('the hub exposes exactly five stations', () => {
    const t = templateById('hub_lantern');
    expect(t).toBeTruthy();
    const room = parseTemplate(t!, 'chapel', 1);
    expect(room.lightAnchors.length).toBeGreaterThanOrEqual(5);
    expect(room.doors.length).toBe(1);
    expect(room.spawnPoints.length).toBe(0);
  });

  /**
   * The Last Lantern's furniture is authored in one file and the grid it stands
   * on in another, and until this test existed nothing held them together.
   * HUB_DECOR's own doc comment claimed this test already existed; it did not,
   * and by the time anyone checked, four of the seven pieces of furniture in the
   * room were being drawn somewhere the camera cannot see.
   *
   * Walkability is the assertion the comment promised. Visibility is the one it
   * did not think of, and is the one that had actually broken: a decor point can
   * sit on perfectly walkable floor and still be behind a solid, because the
   * camera is orthographic at 54 degrees and a solid of height h paints
   * h * cot(54) = 0.7265h units of the floor BEHIND its own footprint.
   *
   * THE SOUTH FACE MATTERS AND THE FIRST VERSION OF THIS TEST GOT IT WRONG.
   *
   * A solid's TOP face is one tile square, so it projects to a band exactly one
   * unit deep, `[ty - 0.7265h, ty + 1 - 0.7265h]`. Its SOUTH face fills the rest
   * of the way down to `ty + 1` — but only when it is drawn, and WorldMesh culls
   * a face whose neighbour is at least as tall. Out of bounds counts as WALL, so
   * the room's own south boundary has NO south face and stops occluding at
   * 12.293 rather than at 13. Modelling the wall as opaque all the way down
   * would have been conservative in the safe direction and wrong in its
   * reasoning, which in this file is the expensive kind of wrong.
   *
   * WHAT THIS NUMBER IS AND IS NOT. It is the share of a billboard that no SOLID
   * stands in front of, and it is an UPPER BOUND on what a player sees, because
   * the frame's own bottom edge cuts earlier again once the camera clamps
   * against the south wall. Measured against `node tools/room-identity.mjs`,
   * which diffs the live frame: `stores` on (5.5, 12.5) scores 28.1% here and
   * put 90 px on screen against 7731 for the same sprite on row 10. Both agree
   * row 12 is unusable; only the tool knows by how much. A gate wants the cheap
   * bound it can compute from the templates alone, and 0.7 is far enough above
   * 0.28 that the gap between the two models never decides anything.
   */
  it('everything standing in the hub is on walkable floor and in frame', () => {
    const t = templateById('hub_lantern');
    expect(t).toBeTruthy();
    const room = parseTemplate(t!, 'chapel', 1);
    const COT = 1 / Math.tan((CAMERA_PITCH_DEG * Math.PI) / 180);
    const tileAt = (tx: number, ty: number): number => (
      tx < 0 || ty < 0 || tx >= room.width || ty >= room.height
        ? TILE.WALL
        : room.tiles[ty * room.width + tx]
    );
    const heightOf = (code: number): number => (
      code === TILE.WALL ? WALL_HEIGHT
        : code === TILE.PILLAR ? PILLAR_HEIGHT
          : code === TILE.COVER ? COVER_HEIGHT : 0
    );

    /**
     * The population is BOTH lists, and that is the point.
     *
     * HUB_DECOR is furniture and the five stations are the reason the room
     * exists, and they are placed by two different mechanisms — an explicit
     * list of world points, and the first five `L` characters of the grid in
     * row-major order. Checking only the one that happened to be broken would
     * be this project's trap 7 in the form it has now recurred five times: a
     * measurement whose population silently excludes what it claims to cover.
     * The station order comes from NPC_STATION_KINDS, which is documented as
     * the order Game.ts assigns, rather than being restated here.
     */
    const standing: Array<{ what: string; kind: keyof typeof NPC_SIZE; x: number; y: number }> = [
      ...HUB_DECOR.map((d) => ({ what: 'decor', kind: d.kind, x: d.x, y: d.y })),
      ...room.lightAnchors.slice(0, NPC_STATION_KINDS.length).map((a, i) => ({
        what: 'station', kind: NPC_STATION_KINDS[i], x: a.x, y: a.y,
      })),
    ];

    for (const d of standing) {
      if (d.what === 'decor') {
        expect(NPC_DECOR_KINDS, `${d.kind} is a rasterised decor kind`).toContain(d.kind);
      }
      const under = tileAt(Math.floor(d.x), Math.floor(d.y));
      expect(
        heightOf(under),
        `${d.what} ${d.kind} at (${d.x}, ${d.y}) stands inside a solid tile`,
      ).toBe(0);

      // A billboard's world size comes straight from its source rect at 32 px
      // per unit; see NPC_SIZE. Its screen band, expressed in ground-equivalent
      // y, runs from its feet at d.y up to its head at d.y - COT * height.
      const w = NPC_SIZE[d.kind].w / 32;
      const h = NPC_SIZE[d.kind].h / 32;
      const head = d.y - COT * h;
      let seen = 0;
      let total = 0;
      for (let sx = 0; sx < 32; sx++) {
        const px = d.x - w / 2 + ((sx + 0.5) / 32) * w;
        const tx = Math.floor(px);
        for (let sy = 0; sy < 32; sy++) {
          const gy = head + ((sy + 0.5) / 32) * (d.y - head);
          total++;
          let blocked = false;
          // Only tiles at or south of the item's own row are nearer the camera
          // and can occlude it.
          for (let ty = Math.floor(d.y); ty < room.height && !blocked; ty++) {
            const ht = heightOf(tileAt(tx, ty));
            if (ht <= 0) continue;
            // Top face: one tile square, so exactly one unit deep on screen.
            // South face: only drawn when the neighbour south of it is shorter.
            const southFace = heightOf(tileAt(tx, ty + 1)) < ht;
            const near = southFace ? ty + 1 : ty + 1 - COT * ht;
            if (gy >= ty - COT * ht && gy <= near) blocked = true;
          }
          if (!blocked) seen++;
        }
      }
      const visible = seen / total;
      expect(
        visible,
        `${d.what} ${d.kind} at (${d.x}, ${d.y}) is ${(100 * visible).toFixed(1)}% clear of solids`,
      ).toBeGreaterThan(0.7);
    }
  });
});

describe('route generation', () => {
  it('is deterministic per seed', () => {
    for (const seed of QA_SEEDS) {
      const a = generateRoute(seed);
      const b = generateRoute(seed);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    }
  });

  it('satisfies every run guarantee across 300 seeds', () => {
    const failures: string[] = [];
    for (let i = 0; i < 300; i++) {
      const seed = `CINDER-SEED-${i}`;
      const g = generateRoute(seed);
      const errs = auditRoute(g);
      if (errs.length) failures.push(`${seed}: ${errs.join('; ')}`);
    }
    expect(failures.slice(0, 5).join('\n')).toBe('');
  });

  it('produces a run of a sensible length', () => {
    for (const seed of QA_SEEDS) {
      const g = generateRoute(seed);
      // Walk the shortest path from start to the final boss.
      let traversed = 0;
      let index = g.startIndex;
      const guard = new Set<number>();
      while (index !== undefined && !guard.has(index)) {
        guard.add(index);
        traversed++;
        const next = g.nodes[index].next[0];
        if (next === undefined) break;
        index = next;
      }
      expect(traversed, `${seed} rooms traversed`).toBeGreaterThanOrEqual(18);
      expect(traversed, `${seed} rooms traversed`).toBeLessThanOrEqual(30);
    }
  });

  it('places all three bosses in district order', () => {
    const g = generateRoute('CINDER-TEST-01');
    let last = -1;
    for (const d of DISTRICT_ORDER) {
      const idx = g.bossIndex[d];
      expect(idx).toBeGreaterThan(last);
      expect(g.nodes[idx].kind).toBe('boss');
      expect(g.nodes[idx].templateId).toBe(`boss_${d}`);
      last = idx;
    }
  });

  it('never leads an elite straight into another elite', () => {
    for (let i = 0; i < 200; i++) {
      const g = generateRoute(`elite-${i}`);
      for (const n of g.nodes) {
        if (!n.eliteRoom) continue;
        for (const nx of n.next) expect(g.nodes[nx].eliteRoom).toBe(false);
      }
    }
  });

  it('every referenced template actually exists', () => {
    for (let i = 0; i < 120; i++) {
      const g = generateRoute(`templates-${i}`);
      for (const n of g.nodes) {
        expect(templateById(n.templateId), `missing ${n.templateId}`).toBeTruthy();
      }
    }
  });

  it('encounter budget rises monotonically across the run', () => {
    const g = generateRoute('CINDER-TEST-02');
    const combat = g.nodes.filter((n) => n.budget > 0);
    const first = combat[0].budget;
    const last = combat[combat.length - 1].budget;
    expect(last).toBeGreaterThan(first * 1.8);
  });

  it('cartography reveals additional icons without breaking guarantees', () => {
    const plain = generateRoute('cart', { revealBonus: 0 });
    const revealed = generateRoute('cart', { revealBonus: 1 });
    const hiddenPlain = plain.nodes.filter((n) => n.reward === 'unknown').length;
    const hiddenRevealed = revealed.nodes.filter((n) => n.reward === 'unknown').length;
    expect(hiddenRevealed).toBeLessThanOrEqual(hiddenPlain);
    expect(auditRoute(revealed)).toEqual([]);
  });
});

describe('encounter director', () => {
  it('never produces an unfair mix, over every combat template and many budgets', () => {
    const failures: string[] = [];
    for (const t of ALL_TEMPLATES) {
      if (t.kind !== 'combat' && t.kind !== 'elite') continue;
      const district = t.district === 'any' ? 'chapel' : t.district;
      const room = parseTemplate(t, district, 7);
      for (let budget = 3; budget <= 22; budget += 2) {
        for (let seed = 0; seed < 6; seed++) {
          const plan = planEncounter(room, seed * 977 + budget, {
            district,
            budget,
            eliteRoom: t.kind === 'elite',
            progress: budget / 22,
            difficulty: 'standard',
          });
          const errs = auditEncounter(plan, room);
          if (errs.length) failures.push(`${t.id} b=${budget} s=${seed}: ${errs.join('; ')}`);
          expect(plan.entries.length).toBeGreaterThan(0);
        }
      }
    }
    expect(failures.slice(0, 5).join('\n')).toBe('');
  });

  it('only spawns enemies that belong to the district', () => {
    for (const d of DISTRICT_ORDER) {
      const t = templatesFor(d, 'combat').find((x) => x.district === d)!;
      const room = parseTemplate(t, d, 3);
      for (let seed = 0; seed < 20; seed++) {
        const plan = planEncounter(room, seed, {
          district: d, budget: 14, eliteRoom: false, progress: 0.5, difficulty: 'standard',
        });
        for (const e of plan.entries) {
          expect(e.def.districts, `${e.def.id} in ${d}`).toContain(d);
        }
      }
    }
  });

  it('scales with difficulty', () => {
    const t = templatesFor('foundry', 'combat')[0];
    const room = parseTemplate(t, 'foundry', 5);
    const opts = { district: 'foundry' as const, budget: 16, eliteRoom: false, progress: 0.6 };
    const forgiving = planEncounter(room, 42, { ...opts, difficulty: 'forgiving' });
    const severe = planEncounter(room, 42, { ...opts, difficulty: 'severe' });
    expect(severe.budget).toBeGreaterThan(forgiving.budget);
  });

  it('is deterministic for a given seed', () => {
    const t = templatesFor('ossuary', 'combat')[0];
    const room = parseTemplate(t, 'ossuary', 11);
    const opts = {
      district: 'ossuary' as const, budget: 18, eliteRoom: false,
      progress: 0.9, difficulty: 'standard' as const,
    };
    const a = planEncounter(room, 1234, opts);
    const b = planEncounter(room, 1234, opts);
    expect(a.entries.map((e) => `${e.def.id}@${e.x},${e.y}:${e.elite}`))
      .toEqual(b.entries.map((e) => `${e.def.id}@${e.x},${e.y}:${e.elite}`));
  });

  it('elite rooms always contain exactly one elite', () => {
    for (const d of DISTRICT_ORDER) {
      const t = templatesFor(d, 'elite').find((x) => x.district === d);
      if (!t) continue;
      const room = parseTemplate(t, d, 9);
      for (let seed = 0; seed < 25; seed++) {
        const plan = planEncounter(room, seed, {
          district: d, budget: 16, eliteRoom: true, progress: 0.7, difficulty: 'standard',
        });
        expect(plan.entries.filter((e) => e.elite !== null).length).toBe(1);
      }
    }
  });
});

describe('boss data', () => {
  it('phase thresholds descend and stay inside (0,1)', () => {
    for (const b of Object.values(BOSSES)) {
      let last = 1;
      for (const t of b.phaseThresholds) {
        expect(t).toBeGreaterThan(0);
        expect(t).toBeLessThan(last);
        last = t;
      }
    }
  });

  it('each boss has an arena that exists', () => {
    for (const b of Object.values(BOSSES)) {
      expect(templateById(b.arenaTemplateId), b.arenaTemplateId).toBeTruthy();
    }
  });

  it('HP scales up across the three fights', () => {
    expect(BOSSES.furnace_saint.hp).toBeGreaterThan(BOSSES.bell_warden.hp);
    expect(BOSSES.hollow_sun.hp).toBeGreaterThan(BOSSES.furnace_saint.hp);
  });
});
