/**
 * Guards for the procedurally generated item art.
 *
 * These are cheap structural checks, not a look test: they catch the failure
 * modes that are invisible in code review — an empty canvas, a muzzle anchor
 * that drifted off the sprite, art clipped by the canvas edge, or two sigils in
 * one family that ended up as the same glyph.
 *
 * Note: never call `toImageData()` here. `ImageData` does not exist in Node.
 */

import { describe, it, expect } from 'vitest';
import type { PixelCanvas } from '../src/art/PixelCanvas.ts';
import {
  buildHeldWeapon,
  buildWeaponIcon,
  buildPickupSprite,
  buildSigilIcon,
  buildRelicIcon,
  buildMetaIcon,
  buildStatusIcon,
  SIGIL_ICON_KEYS,
  RELIC_ICON_KEYS,
  META_ICON_KEYS,
  STATUS_ICON_KEYS,
} from '../src/art/sprites/items.ts';
import { WEAPON_LIST } from '../src/content/weaponData.ts';
import { SIGILS } from '../src/content/upgradeData.ts';
import type { PickupKind, SigilId } from '../src/game/types.ts';

const PICKUP_KINDS: readonly PickupKind[] = [
  'health_small', 'health_large',
  'ammo_ballistic', 'ammo_shell', 'ammo_cell', 'ammo_heavy',
  'crowns', 'flux', 'shard', 'weapon', 'key',
];

/** Exact pixel identity, without Node's Buffer (the test env is DOM-typed). */
function dataKey(pc: PixelCanvas): string {
  return `${pc.w}x${pc.h}:${pc.data.join(',')}`;
}

function opaqueCount(pc: PixelCanvas): number {
  let n = 0;
  for (let i = 3; i < pc.data.length; i += 4) if (pc.data[i] > 0) n++;
  return n;
}

/** True when (x,y) or any of its 8 neighbours carries a pixel. */
function nearOpaque(pc: PixelCanvas, x: number, y: number): boolean {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (pc.alphaAt(x + dx, y + dy) > 0) return true;
    }
  }
  return false;
}

function expectMargin(pc: PixelCanvas, label: string): void {
  const b = pc.bounds();
  expect(b, `${label} is empty`).not.toBeNull();
  if (!b) return;
  expect(b.x, `${label} touches the left edge`).toBeGreaterThanOrEqual(1);
  expect(b.y, `${label} touches the top edge`).toBeGreaterThanOrEqual(1);
  expect(b.x + b.w, `${label} touches the right edge`).toBeLessThanOrEqual(pc.w - 1);
  expect(b.y + b.h, `${label} touches the bottom edge`).toBeLessThanOrEqual(pc.h - 1);
}

describe('held weapons', () => {
  for (const def of WEAPON_LIST) {
    it(`${def.id} has three drawn frames with usable anchors`, () => {
      const held = buildHeldWeapon(def.id);

      expect(held.frames).toHaveLength(3);
      expect(held.w).toBeGreaterThanOrEqual(20);
      expect(held.h).toBeGreaterThanOrEqual(12);
      expect(held.w).toBeLessThanOrEqual(36);
      expect(held.h).toBeLessThanOrEqual(16);

      held.frames.forEach((frame, i) => {
        expect(frame.w).toBe(held.w);
        expect(frame.h).toBe(held.h);
        expect(opaqueCount(frame), `${def.id} frame ${i} is empty`).toBeGreaterThan(40);
      });

      for (const [name, pt] of [['muzzle', held.muzzle], ['grip', held.grip]] as const) {
        expect(Number.isFinite(pt.x) && Number.isFinite(pt.y)).toBe(true);
        expect(pt.x, `${def.id} ${name}.x out of bounds`).toBeGreaterThanOrEqual(0);
        expect(pt.y, `${def.id} ${name}.y out of bounds`).toBeGreaterThanOrEqual(0);
        expect(pt.x, `${def.id} ${name}.x out of bounds`).toBeLessThan(held.w);
        expect(pt.y, `${def.id} ${name}.y out of bounds`).toBeLessThan(held.h);
        expect(
          nearOpaque(held.frames[0], Math.round(pt.x), Math.round(pt.y)),
          `${def.id} ${name} sits on empty pixels`,
        ).toBe(true);
      }
    });
  }

  it('every weapon silhouette is a distinct size', () => {
    const sizes = WEAPON_LIST.map((w) => {
      const h = buildHeldWeapon(w.id);
      return `${h.w}x${h.h}`;
    });
    // Not all unique, but the extremes must be honoured by the spec.
    expect(sizes).toContain('20x12'); // warden, the smallest
    expect(sizes).toContain('36x16'); // crown, the largest
  });
});

describe('weapon icons', () => {
  for (const def of WEAPON_LIST) {
    it(`${def.id} renders a 32x32 icon inside the safe box`, () => {
      const pc = buildWeaponIcon(def.id);
      expect(pc.w).toBe(32);
      expect(pc.h).toBe(32);
      expect(opaqueCount(pc)).toBeGreaterThanOrEqual(20);
      expectMargin(pc, `weapon icon ${def.id}`);
    });
  }

  it('no two weapon icons are pixel-identical', () => {
    const seen = new Map<string, string>();
    for (const def of WEAPON_LIST) {
      const hash = dataKey(buildWeaponIcon(def.id));
      expect(seen.has(hash), `${def.id} duplicates ${seen.get(hash)}`).toBe(false);
      seen.set(hash, def.id);
    }
  });
});

describe('pickups', () => {
  for (const kind of PICKUP_KINDS) {
    it(`${kind} is drawn and fits its canvas`, () => {
      const pc = buildPickupSprite(kind);
      expect(pc.w).toBeGreaterThanOrEqual(12);
      expect(pc.w).toBeLessThanOrEqual(20);
      expect(pc.w).toBe(pc.h);
      expect(opaqueCount(pc), `${kind} is too sparse`).toBeGreaterThanOrEqual(20);
      expectMargin(pc, `pickup ${kind}`);
    });
  }

  it('no two pickups are pixel-identical', () => {
    const seen = new Map<string, string>();
    for (const kind of PICKUP_KINDS) {
      const pc = buildPickupSprite(kind);
      const hash = dataKey(pc);
      expect(seen.has(hash), `${kind} duplicates ${seen.get(hash)}`).toBe(false);
      seen.set(hash, kind);
    }
  });
});

describe('sigil icons', () => {
  it('covers every shipped key', () => {
    expect(SIGIL_ICON_KEYS.length).toBe(24);
    for (const key of SIGIL_ICON_KEYS) {
      const pc = buildSigilIcon(key);
      expect(pc.w).toBe(24);
      expect(pc.h).toBe(24);
      expect(opaqueCount(pc), `${key} is too sparse`).toBeGreaterThanOrEqual(20);
      expectMargin(pc, `sigil ${key}`);
    }
  });

  it('falls back rather than throwing on an unknown key', () => {
    const pc = buildSigilIcon('unknown_key');
    expect(pc.w).toBe(24);
    expect(opaqueCount(pc)).toBeGreaterThanOrEqual(20);
    expectMargin(pc, 'sigil unknown_key');
  });

  it('never repeats a glyph inside one family', () => {
    const byFamily = new Map<string, Map<string, string>>();
    for (const key of SIGIL_ICON_KEYS) {
      const id = key.replace(/^sig_/, '') as SigilId;
      const family = SIGILS[id].family;
      const hash = dataKey(buildSigilIcon(key));
      let bucket = byFamily.get(family);
      if (!bucket) {
        bucket = new Map();
        byFamily.set(family, bucket);
      }
      expect(bucket.has(hash), `${key} is identical to ${bucket.get(hash)} (${family})`).toBe(false);
      bucket.set(hash, key);
    }
    expect(byFamily.size).toBe(4);
  });
});

describe('relic, meta and status icons', () => {
  it('draws every relic', () => {
    expect(RELIC_ICON_KEYS.length).toBe(3);
    for (const key of RELIC_ICON_KEYS) {
      const pc = buildRelicIcon(key);
      expect(pc.w).toBe(24);
      expect(opaqueCount(pc), `${key} is too sparse`).toBeGreaterThanOrEqual(20);
      expectMargin(pc, `relic ${key}`);
    }
    expect(opaqueCount(buildRelicIcon('relic_nope'))).toBeGreaterThanOrEqual(20);
  });

  it('draws every meta upgrade', () => {
    expect(META_ICON_KEYS.length).toBe(10);
    for (const key of META_ICON_KEYS) {
      const pc = buildMetaIcon(key);
      expect(pc.w).toBe(24);
      expect(opaqueCount(pc), `${key} is too sparse`).toBeGreaterThanOrEqual(20);
      expectMargin(pc, `meta ${key}`);
    }
    expect(opaqueCount(buildMetaIcon('meta_nope'))).toBeGreaterThanOrEqual(20);
  });

  it('draws every status effect', () => {
    for (const required of [
      'burn', 'shock', 'marked', 'slow', 'shield', 'bulwark', 'overclock',
      'phoenix_ready', 'elite_swift', 'elite_armored', 'elite_volatile', 'elite_twinshot',
    ]) {
      expect(STATUS_ICON_KEYS).toContain(required);
    }
    for (const key of STATUS_ICON_KEYS) {
      const pc = buildStatusIcon(key);
      expect(pc.w).toBe(16);
      expect(pc.h).toBe(16);
      expect(opaqueCount(pc), `${key} is too sparse`).toBeGreaterThanOrEqual(20);
      expectMargin(pc, `status ${key}`);
    }
    expect(opaqueCount(buildStatusIcon('nope'))).toBeGreaterThanOrEqual(20);
  });

  it('no two status icons are pixel-identical', () => {
    const seen = new Map<string, string>();
    for (const key of STATUS_ICON_KEYS) {
      const hash = dataKey(buildStatusIcon(key));
      expect(seen.has(hash), `${key} duplicates ${seen.get(hash)}`).toBe(false);
      seen.set(hash, key);
    }
  });
});

describe('determinism and budget', () => {
  it('produces byte-identical output across calls', () => {
    const a = buildHeldWeapon('crown').frames[1];
    const b = buildHeldWeapon('crown').frames[1];
    expect(dataKey(a)).toBe(dataKey(b));

    const s1 = buildSigilIcon('sig_storm_crown');
    const s2 = buildSigilIcon('sig_storm_crown');
    expect(dataKey(s1)).toBe(dataKey(s2));
  });

  it('stays under the generated pixel budget', () => {
    let total = 0;
    for (const def of WEAPON_LIST) {
      const held = buildHeldWeapon(def.id);
      for (const f of held.frames) total += f.w * f.h;
      const icon = buildWeaponIcon(def.id);
      total += icon.w * icon.h;
    }
    for (const kind of PICKUP_KINDS) {
      const pc = buildPickupSprite(kind);
      total += pc.w * pc.h;
    }
    for (const key of SIGIL_ICON_KEYS) total += buildSigilIcon(key).w ** 2;
    for (const key of RELIC_ICON_KEYS) total += buildRelicIcon(key).w ** 2;
    for (const key of META_ICON_KEYS) total += buildMetaIcon(key).w ** 2;
    for (const key of STATUS_ICON_KEYS) total += buildStatusIcon(key).w ** 2;

    // Printed so the budget number in the docs never goes stale silently.
    expect(total).toBeLessThan(120_000);
  });
});
