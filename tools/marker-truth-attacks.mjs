/**
 * The attacks `tools/marker-truth.mjs` drives, one row per wind-up declaration.
 *
 * It lives apart from the tool for the same reason `telegraph-markers.mjs`
 * does: the tool launches a browser at module load, so nothing can import it
 * without running it, and the cross-check that keeps this table honest has to
 * be a unit test. `tests/telegraph.test.ts` asserts this table against the
 * declarations it scans out of the brain source IN BOTH DIRECTIONS, so a
 * wind-up cannot exist that this instrument never drives, and this instrument
 * cannot drive a wind-up that no brain declares.
 *
 * That cross-check is not decoration. Trap 7's third form — a measurement
 * whose population silently excludes what it claims to cover — has now been
 * found four times in this project, most recently as a telegraph gate
 * measuring a declaration no brain still made, green the whole time. A tool
 * that picks its own sample and then reports that the sample passes is the
 * same instrument as no tool at all.
 *
 * FIELDS
 *
 * `declares` is what the SOURCE says this attack declares. It is used only for
 * the cross-check; the marked region the tool actually compares against is
 * read off the live enemy at the last frame of its wind-up, because a
 * declaration that never fires at runtime is exactly the failure a source scan
 * cannot see.
 *
 * `truth` is what the DAMAGE CHECK does, and it is the thing being tested:
 *
 *   'contact'  the attack resolves its damage against a region — a disc, a
 *              band, a sector, a capsule — at a moment. The marked region is
 *              claimed to cover it and that claim is GATED.
 *   'emitter'  the attack releases projectiles that then travel. There is no
 *              radius at which such an attack stops, so no marker can cover
 *              it and the declaration is an avowed under-warning of DIRECTION
 *              and EXTENT. The row is still measured, still printed, and its
 *              stated bounds — `maxReach`, `maxHalfArcDeg` — are gated, so the
 *              exemption is a measured claim rather than a skip.
 */

/**
 * @typedef {{
 *   key: string, district: string, owner: string, drive: string,
 *   pattern: number, truth: 'contact' | 'emitter',
 *   declares: { shape: string, r: number, inner?: number, arc?: number, width?: number },
 *   labels: string[], kinds?: string[],
 *   grid: { kind: 'polar', rMax: number, dr: number, angles: number }
 *       | { kind: 'axial', sMin: number, sMax: number, ds: number, uMax: number, du: number },
 *   settle?: number, refDist?: number, wedgeBand?: [number, number], farField?: number,
 *   maxReach?: number, maxHalfArcDeg?: number,
 *   note: string,
 * }} Attack
 * @type {Attack[]}
 */
export const ATTACKS = [
  {
    key: 'bw-slam',
    district: 'chapel',
    owner: 'boss',
    drive: 'counter',
    pattern: 0,
    truth: 'contact',
    declares: { shape: 'cone', r: 3.3, arc: 1.15 },
    labels: ["the Warden's hammer"],
    grid: { kind: 'polar', rMax: 5.4, dr: 0.2, angles: 48 },
    note: 'Bell Warden hammer slam, BW_SLAM_RADIUS + BW_SLAM_ARC',
  },
  {
    key: 'bw-ring',
    district: 'chapel',
    owner: 'boss',
    drive: 'counter',
    pattern: 1,
    truth: 'emitter',
    declares: { shape: 'edge', r: 1.5 },
    labels: [],
    kinds: ['bullet'],
    grid: { kind: 'polar', rMax: 8, dr: 0.25, angles: 36 },
    // The volley is three bursts over ~1.0s and the bullets live 2.4s at 6
    // units/s, so the field is not settled until they have crossed the grid.
    settle: 2.6,
    maxReach: 8.0,
    maxHalfArcDeg: 180,
    note: 'Bell Warden ring burst, BW_RING_R0 - the radius gappedRing emits at',
  },
  {
    key: 'bw-sweep',
    district: 'chapel',
    owner: 'boss',
    drive: 'counter',
    pattern: 2,
    truth: 'contact',
    declares: { shape: 'annulus', r: 3.7, inner: 1.25 },
    labels: ["the Warden's chain"],
    grid: { kind: 'polar', rMax: 5.6, dr: 0.2, angles: 48 },
    note: 'Bell Warden chain sweep, BW_SWEEP_INNER..BW_SWEEP_OUTER',
  },
  {
    key: 'fs-vents',
    district: 'foundry',
    owner: 'boss',
    drive: 'counter',
    pattern: 2,
    truth: 'contact',
    declares: { shape: 'annulus', r: 8.5, inner: 4.5 },
    labels: ['an explosion'],
    grid: { kind: 'polar', rMax: 10.5, dr: 0.25, angles: 36 },
    note: 'Furnace Saint vent band, FS_VENT_RING -/+ FS_VENT_BLAST',
  },
  {
    key: 'saint-erupt',
    district: 'foundry',
    owner: 'burrow_saint',
    drive: 'saint',
    pattern: 0,
    truth: 'contact',
    declares: { shape: 'disc', r: 2.5 },
    labels: ['an explosion'],
    grid: { kind: 'polar', rMax: 4.2, dr: 0.15, angles: 48 },
    note: 'Burrow Saint eruption, saintRadius(e)',
  },
  {
    key: 'guard-swing',
    district: 'foundry',
    owner: 'brass_guard',
    drive: 'guard',
    pattern: 0,
    truth: 'contact',
    declares: { shape: 'cone', r: 2.8, arc: 1.35 },
    labels: ['Brass Guard'],
    grid: { kind: 'polar', rMax: 4.0, dr: 0.15, angles: 48 },
    // Far enough out that the Guard walks the last stretch itself. Its plate
    // turns on its own clock at GUARD_TURN_RATE and `Enemy.spawn` faces it at
    // PI/2, so a Guard dropped inside GUARD_ENGAGE commits on frame one while
    // still 90 degrees off the player and the row would be measuring the TURN
    // rather than the marker. 4.0 units at its 1.5 u/s gives it 1.1s of
    // approach against the 1.12s the turn takes, which is the state a Guard is
    // actually in when it engages: it has been walking at you the whole time.
    refDist: 4.0,
    // The default farField of 3 is OUTSIDE this attack — it reaches 2.64 —
    // so `halfArc` came back 0 from an empty population, which is a column
    // reading like a measurement when it measured nothing. The exclusion
    // exists because a PROJECTILE has a body and a fan is wide at the muzzle
    // for reasons that say nothing about its spread; a cone hit test is
    // angular at every radius and has nothing to exclude, so this sits at the
    // first standable ring instead.
    farField: 0.9,
    note: 'Brass Guard overhead, guardReach/guardArc in brains/advanced.ts',
  },
  {
    key: 'spitter-fan',
    district: 'chapel',
    owner: 'spitter',
    drive: 'spitter',
    pattern: 0,
    truth: 'emitter',
    declares: { shape: 'edge', r: 0.75 },
    labels: [],
    kinds: ['bullet'],
    grid: { kind: 'polar', rMax: 9, dr: 0.3, angles: 72 },
    // 7.5 units/s for 4s is 30 units of flight; the grid only reaches 9, so
    // this is the time for the fan to cross the grid and clear it.
    settle: 1.6,
    maxReach: 9.0,
    // 11 degrees is the authored half-spread (SPIT_SPREAD is 22 and `fireFan`
    // puts three shots at -0.5, 0, +0.5 of it); the bullets have a body of
    // 0.16 and the player one of 0.34, so the widest a shot on the outer lane
    // can reach at `farField` is 11 + asin(0.5 / 3) = 20.7 degrees. Gated at
    // 24 so the measurement pins the SPREAD rather than the grid step.
    maxHalfArcDeg: 24,
    // The band the Spitter actually fires from: SPIT_RANGE 5.5 with a
    // tolerance of SPIT_BAND 1.6 either side.
    wedgeBand: [3.9, 7.1],
    note: 'Spitter shot, SPIT_MARK in brains/standard.ts',
  },
  {
    key: 'hs-spiral',
    district: 'ossuary',
    owner: 'boss',
    drive: 'counter',
    pattern: 1,
    truth: 'emitter',
    declares: { shape: 'disc', r: 3.2 },
    labels: [],
    kinds: ['bullet'],
    grid: { kind: 'polar', rMax: 9, dr: 0.3, angles: 36 },
    settle: 2.4,
    maxReach: 9.0,
    maxHalfArcDeg: 180,
    note: 'Hollow Sun radial spiral, HS_SPIRAL_MARK',
  },
  {
    key: 'hs-beam',
    district: 'ossuary',
    owner: 'boss',
    drive: 'counter',
    pattern: 2,
    truth: 'contact',
    declares: { shape: 'line', r: 18, width: 0.55 },
    labels: ["the Hollow Sun's beam"],
    // The beam's own frame: `s` runs along the axis and `u` across it. A polar
    // grid about the Sun cannot resolve a 0.55-unit half-width at 18 units out
    // — one degree there is 0.31 units — so this one is sampled where its own
    // damage check works, which is the point of the shape being declared.
    grid: { kind: 'axial', sMin: -1.5, sMax: 12, ds: 0.5, uMax: 2.5, du: 0.125 },
    note: "Hollow Sun Shadow Line, HS_BEAM_LEN + HS_BEAM_WIDTH",
  },
];
