/**
 * Types for the shared wind-up marker table.
 *
 * The table itself is `.mjs` because `tools/telegraph-contrast.mjs` is run
 * directly by node and cannot import TypeScript. It is imported by
 * `tests/telegraph.test.ts` as well, which is the whole point — the test
 * cross-checks the gate's table against the declarations it scans out of the
 * brain source, in both directions, because that table was wrong for a round
 * with every gate green.
 */

export interface Marker {
  /** Outer radius, in world units. */
  r: number;
  /** Which of the four declaration shapes this row measures. */
  shape: 'disc' | 'annulus' | 'edge' | 'cone' | 'line';
  /** Inner radius, for an annulus. Absent means zero. */
  inner?: number;
  /** Half-angle in radians, for a cone. */
  arc?: number;
  /** Half-width, for a line. `r` is that line's LENGTH. */
  width?: number;
  /** Enemy id to spawn as the marker's owner, when a boss is the wrong body. */
  on?: string;
  /** `'arena'` for a marker centred somewhere other than its owner. */
  anchor?: string;
  /** The brain and constant this row corresponds to. Documentation. */
  from: string;
}

export declare const MARKERS: Record<string, Marker[]>;
