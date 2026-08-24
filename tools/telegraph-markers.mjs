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
 *             on?: string, anchor?: string, from: string }} Marker
 * @type {Record<string, Marker[]>}
 */
export const MARKERS = {
  chapel: [
    { r: 0.75, shape: 'edge', on: 'spitter', from: 'Spitter shot, SPIT_MARK in brains/standard.ts' },
    { r: 2.6, shape: 'edge', from: 'Bell Warden ring burst, BW_RING_R1' },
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
    { r: 3.2, shape: 'disc', from: 'Hollow Sun radial spiral, HS_SPIRAL_MARK' },
  ],
};
