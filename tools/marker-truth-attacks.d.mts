/**
 * Types for the shared marker-truth attack table.
 *
 * The table is `.mjs` because `tools/marker-truth.mjs` is run directly by node
 * and cannot import TypeScript. It is imported by `tests/telegraph.test.ts` as
 * well, which is the point: the test cross-checks the attacks that instrument
 * drives against the declarations it scans out of the brain source, in both
 * directions, so a wind-up cannot exist that nothing fires.
 */

export interface Attack {
  /** Stable id, used by `--only` and `--inject`. */
  key: string;
  district: 'chapel' | 'foundry' | 'ossuary';
  /** `'boss'`, or an enemy id to spawn as the attack's owner. */
  owner: string;
  /** Which driver puts the brain into this wind-up. */
  drive: 'counter' | 'saint' | 'spitter' | 'guard';
  /** Pattern index, for a boss that picks its pattern off `counter`. */
  pattern: number;
  /**
   * `contact` resolves damage against a region at a moment and its marker is
   * gated to cover it; `emitter` releases projectiles, which no marker can
   * cover, and is gated on the bounds its under-warning is stated to hold to.
   */
  truth: 'contact' | 'emitter';
  /** What the SOURCE declares. Used only for the cross-check. */
  declares: {
    shape: 'disc' | 'annulus' | 'edge' | 'cone' | 'line';
    r: number;
    inner?: number;
    arc?: number;
    width?: number;
  };
  /** Damage labels that belong to this attack. */
  labels: string[];
  /** Damage kinds that belong to it, for a volley whose label is the enemy. */
  kinds?: string[];
  grid:
    | { kind: 'polar'; rMax: number; dr: number; angles: number }
    | { kind: 'axial'; sMin: number; sMax: number; ds: number; uMax: number; du: number };
  /** Extra seconds to run after the attack ends, for projectiles in flight. */
  settle?: number;
  /**
   * Where the reference player stands while the wind-up is declared, when the
   * default 5.0 cannot make this driver's entry condition fire. The Spitter
   * refuses to commit outside its band; the Brass Guard refuses to commit
   * outside GUARD_ENGAGE, and dropped inside it commits before it has finished
   * turning.
   */
  refDist?: number;
  /** Radius past which a half-arc reading is geometry rather than muzzle spread. */
  farField?: number;
  /** Radial band the wedge-fill statistic is read in. */
  wedgeBand?: [number, number];
  /** Stated bounds of an emitter's avowed under-warning. Gated. */
  maxReach?: number;
  maxHalfArcDeg?: number;
  /** The brain and constants this row corresponds to. Documentation. */
  note: string;
}

export declare const ATTACKS: Attack[];
