/**
 * Core determinism and persistence.
 *
 * A seeded run must be reproducible and a save must survive garbage, because
 * both failures are silent: the player only finds out when a QA seed stops
 * matching, or when their unlocks vanish.
 */

import { describe, it, expect } from 'vitest';
import { PRNG, hashStringToSeed, makeRandomSeedString } from '../src/core/PRNG.ts';
import { migrate, defaultSave, SAVE_VERSION, SaveManager } from '../src/core/Save.ts';
import { Pool } from '../src/core/Pool.ts';
import { Emitter } from '../src/core/Events.ts';
import {
  segmentCircleT, segmentAabbT, circleAabbOverlap, angleDelta, clamp, formatTime,
} from '../src/core/MathUtil.ts';

describe('PRNG', () => {
  it('reproduces an identical sequence for the same seed', () => {
    const a = new PRNG('CINDER-TEST-01');
    const b = new PRNG('CINDER-TEST-01');
    const seqA = Array.from({ length: 500 }, () => a.next());
    const seqB = Array.from({ length: 500 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it('diverges for adjacent numeric seeds', () => {
    const a = new PRNG(1);
    const b = new PRNG(2);
    const sa = Array.from({ length: 20 }, () => a.next());
    const sb = Array.from({ length: 20 }, () => b.next());
    let same = 0;
    for (let i = 0; i < sa.length; i++) if (Math.abs(sa[i] - sb[i]) < 1e-9) same++;
    expect(same).toBe(0);
  });

  it('stays inside [0,1) over a long run', () => {
    const r = new PRNG(12345);
    let min = 1;
    let max = 0;
    for (let i = 0; i < 200000; i++) {
      const v = r.next();
      expect(Number.isFinite(v)).toBe(true);
      if (v < min) min = v;
      if (v > max) max = v;
    }
    expect(min).toBeGreaterThanOrEqual(0);
    expect(max).toBeLessThan(1);
  });

  it('is roughly uniform', () => {
    const r = new PRNG('uniformity');
    const buckets = new Array(10).fill(0);
    const n = 100000;
    for (let i = 0; i < n; i++) buckets[Math.floor(r.next() * 10)]++;
    for (const b of buckets) {
      expect(b).toBeGreaterThan(n / 10 * 0.93);
      expect(b).toBeLessThan(n / 10 * 1.07);
    }
  });

  it('int() covers both endpoints and never exceeds them', () => {
    const r = new PRNG(7);
    let sawLo = false;
    let sawHi = false;
    for (let i = 0; i < 5000; i++) {
      const v = r.int(3, 7);
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(7);
      if (v === 3) sawLo = true;
      if (v === 7) sawHi = true;
    }
    expect(sawLo && sawHi).toBe(true);
  });

  it('weightedIndex respects zero weights', () => {
    const r = new PRNG(99);
    for (let i = 0; i < 2000; i++) {
      expect(r.weightedIndex([0, 5, 0, 0])).toBe(1);
    }
  });

  it('save/restore state resumes the same stream', () => {
    const r = new PRNG('resume');
    for (let i = 0; i < 50; i++) r.next();
    const state = r.getState();
    const expected = Array.from({ length: 30 }, () => r.next());
    const r2 = new PRNG(0);
    r2.setState(state);
    expect(Array.from({ length: 30 }, () => r2.next())).toEqual(expected);
  });

  it('fork() is deterministic and diverges from the parent', () => {
    const a = new PRNG('fork');
    const b = new PRNG('fork');
    const fa = a.fork(3);
    const fb = b.fork(3);
    expect(Array.from({ length: 10 }, () => fa.next()))
      .toEqual(Array.from({ length: 10 }, () => fb.next()));
    expect(fa.next()).not.toBe(a.next());
  });

  it('hashStringToSeed is stable and collision-free over the seed alphabet', () => {
    expect(hashStringToSeed('CINDER-TEST-01')).toBe(hashStringToSeed('CINDER-TEST-01'));
    const seen = new Set<number>();
    for (let i = 0; i < 5000; i++) seen.add(hashStringToSeed(`CINDER-${i}`));
    expect(seen.size).toBe(5000);
  });

  it('generated seed strings match the readable format', () => {
    for (let i = 0; i < 50; i++) {
      expect(makeRandomSeedString()).toMatch(/^CINDER-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    }
  });
});

describe('Pool', () => {
  it('recycles rather than allocating, and reports saturation', () => {
    const pool = new Pool<{ active: boolean; n: number }>(4, () => ({ active: false, n: 0 }));
    const taken = [pool.spawn(), pool.spawn(), pool.spawn(), pool.spawn()];
    expect(taken.every(Boolean)).toBe(true);
    expect(pool.spawn()).toBeNull();
    expect(pool.overflows).toBe(1);
    taken[1]!.active = false;
    pool.sweep();
    expect(pool.count).toBe(3);
    const reused = pool.spawn();
    expect(reused).toBe(taken[1]);
  });

  it('clear() returns everything to the free list', () => {
    const pool = new Pool<{ active: boolean }>(8, () => ({ active: false }));
    for (let i = 0; i < 8; i++) pool.spawn();
    pool.clear();
    expect(pool.count).toBe(0);
    expect(pool.spawn()).not.toBeNull();
  });
});

describe('Emitter', () => {
  it('allows unsubscribing during dispatch', () => {
    const em = new Emitter<{ tick: { n: number } }>();
    let calls = 0;
    const off = em.on('tick', () => { calls++; off(); });
    em.emit('tick', { n: 1 });
    em.emit('tick', { n: 2 });
    expect(calls).toBe(1);
  });

  it('clear() drops every listener so runs cannot leak', () => {
    const em = new Emitter<{ a: Record<string, never> }>();
    em.on('a', () => {});
    em.on('a', () => {});
    expect(em.listenerCount()).toBe(2);
    em.clear();
    expect(em.listenerCount()).toBe(0);
  });
});

describe('Save', () => {
  it('round-trips a full save', () => {
    const s = defaultSave();
    s.shards = 412;
    s.meta.vitality = 2;
    s.stats.runs = 9;
    s.codex = ['chapel'];
    const { save, reset } = migrate(JSON.parse(JSON.stringify(s)));
    expect(reset).toBe(false);
    expect(save.shards).toBe(412);
    expect(save.meta.vitality).toBe(2);
    expect(save.stats.runs).toBe(9);
    expect(save.codex).toEqual(['chapel']);
  });

  it('repairs a partial save instead of throwing', () => {
    const { save, reset } = migrate({ version: 1, shards: 30 });
    expect(reset).toBe(false);
    expect(save.version).toBe(SAVE_VERSION);
    expect(save.shards).toBe(30);
    expect(save.settings.masterVolume).toBeGreaterThan(0);
    expect(Array.isArray(save.history)).toBe(true);
  });

  it('rejects garbage and a future version by falling back to defaults', () => {
    expect(migrate(null).reset).toBe(true);
    expect(migrate('nonsense').reset).toBe(true);
    expect(migrate([1, 2, 3]).reset).toBe(true);
    expect(migrate({ version: SAVE_VERSION + 5 }).reset).toBe(true);
  });

  it('clamps out-of-range settings', () => {
    const { save } = migrate({
      version: SAVE_VERSION,
      settings: { masterVolume: 99, screenShake: -4, difficulty: 'impossible', pixelScale: '7' },
    });
    expect(save.settings.masterVolume).toBe(1);
    expect(save.settings.screenShake).toBe(0);
    expect(save.settings.difficulty).toBe('standard');
    expect(save.settings.pixelScale).toBe('auto');
  });

  it('degrades to an in-memory save when storage throws', () => {
    const hostile: Storage = {
      length: 0,
      clear() {},
      getItem() { throw new Error('blocked'); },
      key() { return null; },
      removeItem() {},
      setItem() { throw new Error('blocked'); },
    };
    const mgr = new SaveManager(hostile);
    expect(mgr.ephemeral).toBe(true);
    mgr.data.shards = 10;
    expect(() => mgr.flush()).not.toThrow();
  });

  it('persists and reloads through a fake storage', () => {
    const store = new Map<string, string>();
    const fake: Storage = {
      get length() { return store.size; },
      clear() { store.clear(); },
      getItem: (k) => store.get(k) ?? null,
      key: (i) => Array.from(store.keys())[i] ?? null,
      removeItem: (k) => { store.delete(k); },
      setItem: (k, v) => { store.set(k, v); },
    };
    const a = new SaveManager(fake);
    a.data.shards = 250;
    a.data.meta.unlock_choir = 1;
    a.flush();
    const b = new SaveManager(fake);
    expect(b.data.shards).toBe(250);
    expect(b.data.meta.unlock_choir).toBe(1);
    b.reset();
    const c = new SaveManager(fake);
    expect(c.data.shards).toBe(0);
  });

  it('caps run history so a long session cannot grow the blob without bound', () => {
    const store = new Map<string, string>();
    const fake: Storage = {
      get length() { return store.size; },
      clear() { store.clear(); },
      getItem: (k) => store.get(k) ?? null,
      key: () => null,
      removeItem: (k) => { store.delete(k); },
      setItem: (k, v) => { store.set(k, v); },
    };
    const m = new SaveManager(fake);
    for (let i = 0; i < 40; i++) {
      m.addRunRecord({
        seed: `S${i}`, victory: false, timeSeconds: 60, roomsCleared: 3,
        bossesDefeated: 0, district: 'chapel', cause: 'x', shards: 5,
        favoriteWeapon: 'warden', damageDealt: 100, timestamp: i,
      });
    }
    expect(m.data.history.length).toBeLessThanOrEqual(12);
    expect(m.data.history[0].seed).toBe('S39');
  });
});

describe('MathUtil collision primitives', () => {
  it('detects a swept hit and reports the entry time', () => {
    const t = segmentCircleT(0, 0, 10, 0, 5, 0, 1);
    expect(t).toBeGreaterThan(0.39);
    expect(t).toBeLessThan(0.41);
  });

  it('returns 0 when the segment starts inside the circle', () => {
    expect(segmentCircleT(5, 0, 10, 0, 5, 0, 1)).toBe(0);
  });

  it('misses cleanly', () => {
    expect(segmentCircleT(0, 0, 10, 0, 5, 5, 1)).toBe(-1);
  });

  it('never tunnels a fast projectile through a unit wall', () => {
    // 30 units/second at 1/60 is a 0.5 unit step; the swept test must still
    // find a 1x1 wall anywhere along it.
    for (let start = 0; start < 12; start += 0.05) {
      const end = start + 0.5;
      const hit = segmentAabbT(start, 0.5, end, 0.5, 6, 0, 7, 1);
      const crosses = end > 6 && start < 7;
      if (crosses) expect(hit).toBeGreaterThanOrEqual(0);
    }
  });

  it('circleAabbOverlap matches the corner case', () => {
    expect(circleAabbOverlap(0.5, 0.5, 0.2, 1, 1, 2, 2)).toBe(false);
    expect(circleAabbOverlap(0.95, 0.95, 0.2, 1, 1, 2, 2)).toBe(true);
  });

  it('angleDelta always returns the shortest way round', () => {
    expect(angleDelta(0.1, Math.PI * 2 - 0.1)).toBeCloseTo(-0.2, 5);
    expect(angleDelta(-3.1, 3.1)).toBeCloseTo(-0.0831853, 4);
  });

  it('clamp and formatTime behave', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(65)).toBe('1:05');
    expect(formatTime(3599)).toBe('59:59');
  });
});
