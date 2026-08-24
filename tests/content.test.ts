/**
 * The README's content table has to be true.
 *
 * It said 39 room templates. There were 40 — a title-screen room had been
 * added two rounds earlier, when the title stopped borrowing the chapel boss
 * arena, and nothing connected that change to the table that counts rooms.
 * Nobody would have noticed: the table is prose, and prose does not fail.
 *
 * A specification that lists content counts is a promise, and the only way a
 * promise about a number stays true is if something checks it. These read the
 * real registries the game builds itself from, so the failure mode is a test
 * that goes red rather than a document that quietly goes stale.
 *
 * When one of these fails, the right fix is usually to update BOTH the number
 * here and the line in README.md — not to change the number here alone. The
 * comment beside each expectation says what the README claims, so the two can
 * be reconciled without opening it.
 */

import { describe, it, expect } from 'vitest';
import { WEAPONS } from '../src/content/weaponData.ts';
import { ENEMIES, ELITE_MODIFIERS } from '../src/content/enemyData.ts';
import { BOSSES } from '../src/content/bossData.ts';
import { SIGILS, RELICS, SYNERGIES } from '../src/content/upgradeData.ts';
import { META_UPGRADES } from '../src/content/metaData.ts';
import { MORROW_LINES, TALLOW_BARKS } from '../src/content/dialogueData.ts';
import { ALL_TEMPLATES } from '../src/world/templates/index.ts';

describe('content counts match the README', () => {
  it('40 room templates', () => {
    // README: "40 — 9 per district (8 combat + 1 elite), plus 13 special".
    expect(ALL_TEMPLATES.length).toBe(40);
  });

  it('8 combat and 1 elite room in every district', () => {
    // The breakdown, not just the total, because the total can stay right
    // while one district quietly loses a room to another.
    //
    // Counted by KIND rather than by the district tag: the title screen is
    // tagged `chapel` (it borrows that district's palette) and the entry and
    // boss rooms carry a district too, so the district tag alone gives 12/11/11
    // and says nothing about how many places there are to fight.
    for (const d of ['chapel', 'foundry', 'ossuary'] as const) {
      const mine = ALL_TEMPLATES.filter((t) => t.district === d);
      expect(mine.filter((t) => t.kind === 'combat'), `${d} combat rooms`).toHaveLength(8);
      expect(mine.filter((t) => t.kind === 'elite'), `${d} elite room`).toHaveLength(1);
      expect(mine.filter((t) => t.kind === 'boss'), `${d} boss arena`).toHaveLength(1);
    }
  });

  it('8 weapons, each with an alternate fire', () => {
    // README: "8, each with a distinct alternate fire". The second half of
    // that sentence is the part worth checking — a weapon can be added
    // without one and the count still reads correctly.
    const all = Object.values(WEAPONS);
    expect(all).toHaveLength(8);
    const missing = all.filter((w) => !w.altName).map((w) => w.id);
    expect(missing, `weapons with no alt fire: ${missing.join(', ')}`).toEqual([]);
  });

  it('12 enemy archetypes plus the Splinterling fragment', () => {
    // README: "12 + the Splinterling fragment". The Splinterling is only ever
    // spawned by a Splinter's death, never by the Director, so it is counted
    // apart rather than as a thirteenth archetype.
    const ids = Object.keys(ENEMIES);
    expect(ids).toHaveLength(13);
    expect(ids, 'the fragment must still exist to be excluded').toContain('splinterling');
  });

  it('4 elite modifiers', () => {
    expect(Object.keys(ELITE_MODIFIERS)).toHaveLength(4);
  });

  it('3 bosses, with 2, 2 and 3 phases', () => {
    const bosses = Object.values(BOSSES);
    expect(bosses).toHaveLength(3);
    // A boss with N phases has N-1 thresholds: the first phase needs no
    // trigger. Reading it this way keeps the test in the README's units.
    const phases = bosses.map((b) => b.phaseThresholds.length + 1).sort();
    expect(phases).toEqual([2, 2, 3]);
  });

  it('24 sigils across 4 families and 4 rarities, with 9 synergies', () => {
    const all = Object.values(SIGILS);
    expect(all).toHaveLength(24);
    const families = new Set(all.map((s) => s.family));
    expect(families.size).toBe(4);
    // Evenly, which is what makes the four families feel like real choices
    // rather than one deep family and three thin ones.
    for (const f of families) {
      expect(all.filter((s) => s.family === f), `family ${f}`).toHaveLength(6);
    }
    // Rarity is NOT asserted here: it is assigned when a sigil is OFFERED, not
    // authored on the definition, so there is no field to count. The four
    // rarities live in the offer builder.
    expect(SYNERGIES).toHaveLength(9);
  });

  it('3 relics and 10 meta upgrades totalling 16 ranks worth 1400 shards', () => {
    expect(Object.keys(RELICS)).toHaveLength(3);
    const meta = Object.values(META_UPGRADES);
    expect(meta).toHaveLength(10);
    // README claimed 18 ranks. It is 16 — three upgrades have three ranks and
    // seven have one — and this test finding that on its first run is the
    // whole argument for the file existing. `ranks` is a count, not a list.
    expect(meta.reduce((a, u) => a + u.ranks, 0)).toBe(16);
    // The shard total the progression is balanced against. This one the README
    // had right, and it is the number a player actually feels.
    expect(meta.reduce((a, u) => a + u.cost.reduce((x, y) => x + y, 0), 0)).toBe(1400);
  });

  it('the NPC has well over the 12 lines the spec asks for', () => {
    // The spec's floor is 12. Asserting the floor rather than the exact count
    // because lines get written and this should not fail for being generous.
    expect(MORROW_LINES.length).toBeGreaterThanOrEqual(12);
    expect(TALLOW_BARKS.length).toBeGreaterThanOrEqual(4);
  });
});
