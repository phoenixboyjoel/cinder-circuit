/**
 * Run-level flow.
 *
 * The template and route tests each check their own layer; this one checks the
 * seam between them, which is where a player actually gets stranded: a room
 * with fewer usable doors than the route has branches, an exit door sitting on
 * top of the entry, or an encounter that cannot be cleared.
 */

import { describe, it, expect } from 'vitest';
import { generateRoute } from '../src/world/RouteGenerator.ts';
import { templateById } from '../src/world/templates/index.ts';
import { parseTemplate, doorInnerTile, doorSpawnPoint } from '../src/world/RoomGenerator.ts';
import { planEncounter } from '../src/game/Director.ts';
import { TileMap } from '../src/world/Collision.ts';
import { World } from '../src/game/World.ts';
import { ENEMIES } from '../src/content/enemyData.ts';
import type { RoomInstance } from '../src/game/types.ts';

const SEEDS = ['CINDER-TEST-01', 'CINDER-TEST-02', 'CINDER-BOSS-RUSH', 'A', 'B', 'C', 'D', 'E'];

function stubWorld(): World {
  const w = new World();
  w.camera = {
    x: 0, y: 0, viewWidth: 20, viewHeight: 11.25,
    addShake() {}, addImpulse() {},
    isVisible: () => true,
    visibleBounds: () => ({ minX: -99, minY: -99, maxX: 99, maxY: 99 }),
  } as unknown as World['camera'];
  const noop = (): void => {};
  w.audio = {
    play: noop, playAt: noop, setMusic: noop, setCombatIntensity: noop,
    sting: noop, setDistrict: noop,
  } as unknown as World['audio'];
  return w;
}

/** Mirrors Game.openExits: doors furthest from the entry become exits. */
function exitDoors(room: RoomInstance, entryDoorIndex: number, choiceCount: number): number[] {
  const order = room.doors
    .map((d, i) => ({ i, d }))
    .filter((e) => e.i !== entryDoorIndex)
    .sort((a, b) => {
      const ia = doorInnerTile(room, a.d);
      const ib = doorInnerTile(room, b.d);
      const da = (ia.x - room.entry.x) ** 2 + (ia.y - room.entry.y) ** 2;
      const db = (ib.x - room.entry.x) ** 2 + (ib.y - room.entry.y) ** 2;
      return db - da;
    });
  return order.slice(0, choiceCount).map((e) => e.i);
}

describe('run flow', () => {
  it('every node has enough doors for every route choice it offers', () => {
    const failures: string[] = [];
    for (const seed of SEEDS) {
      const route = generateRoute(seed);
      for (const node of route.nodes) {
        if (node.next.length === 0) continue;
        const t = templateById(node.templateId);
        if (!t) { failures.push(`${seed}: missing template ${node.templateId}`); continue; }
        const room = parseTemplate(t, node.district, node.seed);
        // Spare doors are preferred for exits, but the entry door may be
        // reused as a last resort (boss arenas have exactly one). What must
        // never happen is more branches than doors.
        const usable = room.doors.length;
        if (usable < node.next.length) {
          failures.push(
            `${seed}: node ${node.index} (${node.kind}, ${node.templateId}) offers `
            + `${node.next.length} choices but has only ${usable} doors`,
          );
        }
      }
    }
    expect(failures.slice(0, 6).join('\n')).toBe('');
  });

  it('the player never spawns on top of an exit door', () => {
    const failures: string[] = [];
    for (const seed of SEEDS) {
      const route = generateRoute(seed);
      for (const node of route.nodes) {
        if (node.next.length === 0) continue;
        const t = templateById(node.templateId);
        if (!t) continue;
        const room = parseTemplate(t, node.district, node.seed);
        // The player arrives through door 0 in every room after the first.
        const entryIdx = 0;
        const spawn = doorSpawnPoint(room, room.doors[entryIdx]);
        for (const exitIdx of exitDoors(room, entryIdx, node.next.length)) {
          const inner = doorInnerTile(room, room.doors[exitIdx]);
          const d = Math.hypot(inner.x - spawn.x, inner.y - spawn.y);
          // Doors arm only after the player moves 2.6 units away, so a nearby
          // exit is safe; a coincident one would still be wrong.
          if (d < 0.9) {
            failures.push(
              `${seed}: node ${node.index} (${node.templateId}) spawns ${d.toFixed(2)} `
              + `units from exit door ${room.doors[exitIdx].dir}`,
            );
          }
        }
      }
    }
    expect(failures.slice(0, 6).join('\n')).toBe('');
  });

  it('the player can always walk from the entry to every exit', () => {
    const failures: string[] = [];
    for (const seed of SEEDS.slice(0, 4)) {
      const route = generateRoute(seed);
      for (const node of route.nodes) {
        const t = templateById(node.templateId);
        if (!t) continue;
        const room = parseTemplate(t, node.district, node.seed);
        const map = new TileMap();
        map.load(room);
        const spawn = room.doors.length > 0 ? doorSpawnPoint(room, room.doors[0]) : room.entry;
        const start = map.nearestWalkable(spawn.x, spawn.y, 4) ?? room.entry;
        const seen = map.floodFill(start.x, start.y);
        for (const d of room.doors) {
          const inner = doorInnerTile(room, d);
          const tx = Math.floor(inner.x);
          const ty = Math.floor(inner.y);
          if (!seen[ty * room.width + tx]) {
            failures.push(`${seed}: node ${node.index} (${node.templateId}) door ${d.dir} unreachable`);
          }
        }
      }
    }
    expect(failures.slice(0, 6).join('\n')).toBe('');
  });

  it('every combat room in a full run can actually be cleared', () => {
    const failures: string[] = [];
    for (const seed of SEEDS.slice(0, 3)) {
      const route = generateRoute(seed);
      for (const node of route.nodes) {
        if (node.kind !== 'combat' && node.kind !== 'elite') continue;
        const t = templateById(node.templateId);
        if (!t) continue;
        const room = parseTemplate(t, node.district, node.seed);
        const w = stubWorld();
        w.loadRoom(room, node.district, node.seed);
        w.player.reset('warden', { maxHpBonus: 0, ammoMul: 1, startFlux: 0, relic: 'cinder_pulse' });
        w.player.x = room.entry.x;
        w.player.y = room.entry.y;

        const plan = planEncounter(room, node.seed, {
          district: node.district,
          budget: node.budget,
          eliteRoom: node.eliteRoom,
          progress: 0.5,
          difficulty: 'standard',
        });
        for (const e of plan.entries) w.spawnEnemy(e.def, e.x, e.y, { elite: e.elite });
        if (w.requiredEnemiesAlive() === 0) {
          failures.push(`${seed}: node ${node.index} spawned nothing`);
          continue;
        }

        // Kill everything the way the player would, letting deaths cascade
        // (Splinter fragments must also die, or the room never unlocks).
        let guard = 0;
        while (w.requiredEnemiesAlive() > 0 && guard++ < 40) {
          for (const e of [...w.enemies]) {
            if (e.alive) w.killEnemy(e, true);
          }
          for (let i = 0; i < 90; i++) w.update(1 / 60);
        }
        if (w.requiredEnemiesAlive() > 0) {
          failures.push(`${seed}: node ${node.index} (${node.templateId}) never cleared`);
        }
        for (const e of w.enemies) {
          if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) {
            failures.push(`${seed}: node ${node.index} produced NaN enemy position`);
            break;
          }
        }
      }
    }
    expect(failures.slice(0, 6).join('\n')).toBe('');
  });

  it('summoned enemies never gate a room open forever', () => {
    const w = stubWorld();
    const t = templateById('ossuary_star_vault') ?? templateById('chapel_nave')!;
    const room = parseTemplate(t, 'ossuary', 5);
    w.loadRoom(room, 'ossuary', 5);
    w.player.reset('warden', { maxHpBonus: 0, ammoMul: 1, startFlux: 0, relic: 'cinder_pulse' });
    w.player.x = room.entry.x;
    w.player.y = room.entry.y;

    const parent = w.spawnEnemy(ENEMIES.splinter, room.spawnPoints[0].x, room.spawnPoints[0].y, {})!;
    expect(w.requiredEnemiesAlive()).toBe(1);
    w.killEnemy(parent, true);
    for (let i = 0; i < 120; i++) w.update(1 / 60);
    // The fragments are summoned, so they must not hold the doors shut.
    expect(w.requiredEnemiesAlive()).toBe(0);
  });

  it('a full route can be walked end to end without a dead end', () => {
    for (const seed of SEEDS) {
      const route = generateRoute(seed);
      let index = route.startIndex;
      const path: number[] = [];
      const guard = new Set<number>();
      while (!guard.has(index)) {
        guard.add(index);
        path.push(index);
        const node = route.nodes[index];
        if (node.next.length === 0) break;
        index = node.next[0];
      }
      const last = route.nodes[path[path.length - 1]];
      expect(last.kind, `${seed} ends on ${last.kind}`).toBe('boss');
      expect(last.district, `${seed} final district`).toBe('ossuary');
    }
  });
});
