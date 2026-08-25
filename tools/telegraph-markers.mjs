/**
 * The wind-up markers this project measures, in one place both the gate and the
 * test can read.
 *
 * It lives apart from the gate because the gate launches a browser at module
 * load, so nothing can import it without running it — and the cross-check that
 * keeps this table honest has to be a unit test.
 *
 * That cross-check exists because this table was WRONG for a whole round with
 * every gate green. The Furnace Saint's vent row said `edge` at 6.5 after the
 * brain had been changed to declare a 4.5-to-8.5 annulus, so the instrument
 * measured a marker that no longer existed anywhere in the game and reported
 * that it was fine. `tests/telegraph.test.ts` now asserts this table against
 * the declarations it scans out of the brain source, in both directions.
 */

/**
 * The markers to measure, per district: the shape, the numbers, and the brain
 * that declares them.
 *
 * Every row is a declaration that exists in a brain today - and that is now
 * ENFORCED rather than asserted: `tests/telegraph.test.ts` cross-checks this
 * table against the declarations it scans out of the brain source, because
 * this comment was false for a whole round. The vent row said `edge` at 6.5
 * after the brain had been changed to declare a 4.5-8.5 annulus, and the gate
 * stayed green throughout by measuring a marker that no longer existed.
 *
 * Every SHAPE the
 * game can declare appears at least once. `tests/telegraph.test.ts` reads the
 * same declarations out of the brain source and asserts the full list, so a
 * new attack cannot quietly fall outside both.
 */
/**
 * @typedef {{ r: number, shape: string, inner?: number, arc?: number,
 *             width?: number, on?: string, anchor?: string, from: string }} Marker
 * @type {Record<string, Marker[]>}
 */
export const MARKERS = {
  chapel: [
    { r: 0.75, shape: 'edge', on: 'spitter', from: 'Spitter shot, SPIT_MARK in brains/standard.ts' },
    {
      // 1.5, not 2.6. `gappedRing` emits at BW_RING_R0 in both phases and the
      // marker declared BW_RING_R1, so `warnEdge`'s "the middle is safe"
      // covered 1.1 units of ground the volley sweeps from its first frame.
      // Found by tools/marker-truth.mjs and fixed in the brain; this row moved
      // with it, which is the cross-check in tests/telegraph.test.ts doing the
      // job the vent band's row went a whole round without.
      r: 1.5, shape: 'edge', from: 'Bell Warden ring burst, BW_RING_R0',
    },
    { r: 3.3, shape: 'cone', arc: 1.15, from: 'Bell Warden slam, BW_SLAM_RADIUS + BW_SLAM_ARC' },
    {
      r: 3.7, shape: 'annulus', inner: 1.25,
      from: 'Bell Warden chain sweep, BW_SWEEP_INNER..BW_SWEEP_OUTER',
    },
  ],
  foundry: [
    { r: 0.75, shape: 'edge', on: 'spitter', from: 'Spitter shot, SPIT_MARK in brains/standard.ts' },
    {
      r: 2.5, shape: 'disc', on: 'burrow_saint',
      from: 'Burrow Saint eruption, SAINT_TWIN_RADIUS',
    },
    {
      // The second attack in two rounds found by asking what a wind-up
      // DECLARES rather than what it draws — after the Shadow Line, and by
      // the check that generalised it: `tests/telegraph.test.ts` now asserts
      // the population of WIND-UPS, not of declarations. The Brass
      // Guard's overhead is a cone hit test - `d <= reach + p.radius` and
      // `|angleDelta| <= arc`, the same two lines as the Bell Warden's hammer
      // - and it declared nothing for the whole life of the project, so
      // `drawTelegraph` fell back to `max(1.4, radius * 2.6)` and drew a
      // 1.4-unit DISC over a 2.64-unit, 114.6-degree sector. `r` and `arc`
      // are the TWINSHOT numbers, the wider of the two branches, the same
      // convention `SAINT_TWIN_RADIUS` sets on the row above.
      r: 2.8, arc: 1.35, shape: 'cone', on: 'brass_guard',
      from: 'Brass Guard overhead, GUARD_TWIN_REACH + GUARD_TWIN_ARC',
    },
    {
      // 4.5..8.5, not an edge at 6.5. The vents stand ON 6.5 and each blasts
      // FS_VENT_BLAST = 2.0, so the band is what kills. This row said `edge`
      // at 6.5 for one round AFTER the brain was changed to declare the band,
      // and the gate stayed green the whole time because it was measuring a
      // declaration that no longer existed anywhere in the game. That is why
      // tests/telegraph.test.ts now cross-checks this table against the
      // brains.
      r: 8.5, inner: 4.5, shape: 'annulus', anchor: 'arena',
      from: 'Furnace Saint vent band, FS_VENT_RING -/+ FS_VENT_BLAST',
    },
  ],
  ossuary: [
    { r: 0.75, shape: 'edge', on: 'spitter', from: 'Spitter shot, SPIT_MARK in brains/standard.ts' },
    {
      // Measured in BOTH of the Guard's districts, because `enemyData` says it
      // spawns in the foundry and the ossuary and a marker that only clears
      // its floor in one of them is a marker that is unreadable in half the
      // fights it appears in. The Spitter row above sets the same precedent.
      r: 2.8, arc: 1.35, shape: 'cone', on: 'brass_guard',
      from: 'Brass Guard overhead, GUARD_TWIN_REACH + GUARD_TWIN_ARC',
    },
    { r: 3.2, shape: 'disc', from: 'Hollow Sun radial spiral, HS_SPIRAL_MARK' },
    {
      // The fifth shape, and for four rounds it was in the game with nothing
      // measuring it. The Shadow Line is a 24-damage capsule 18 units long
      // and 0.55 wide, and its wind-up was `drawLine(..., 0.22)` - width
      // literals at the call site, never routed through a declaration, so
      // neither this table nor tests/telegraph.test.ts could see it existed.
      // `r` is the LENGTH and `width` the half-width; both come from the
      // constants hsRunAttack builds its own segment from.
      r: 18, width: 0.55, shape: 'line',
      from: 'Hollow Sun Shadow Line, HS_BEAM_LEN + HS_BEAM_WIDTH',
    },
  ],
};
