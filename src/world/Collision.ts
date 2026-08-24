/**
 * Tile collision for the simulation plane.
 *
 * Movement is circle-vs-tile with axis separation, which gives free wall
 * sliding: a player pushing into a corner keeps whichever axis is clear instead
 * of sticking. Projectiles use a swept segment test with sub-stepping so a
 * 30 unit/second shot cannot tunnel through a 1 unit wall.
 */

import { TILE, type RoomInstance } from '../game/types.ts';
import { clamp, segmentAabbT } from '../core/MathUtil.ts';

export interface Circle {
  x: number;
  y: number;
  radius: number;
}

export class TileMap {
  width = 0;
  height = 0;
  tiles: Uint8Array = new Uint8Array(0);
  /** Bit masks precomputed once per room; avoids a switch in the hot loop. */
  private blockMove: Uint8Array = new Uint8Array(0);
  private blockShot: Uint8Array = new Uint8Array(0);
  private blockSight: Uint8Array = new Uint8Array(0);

  load(room: RoomInstance): void {
    this.width = room.width;
    this.height = room.height;
    this.tiles = room.tiles;
    const n = room.tiles.length;
    this.blockMove = new Uint8Array(n);
    this.blockShot = new Uint8Array(n);
    this.blockSight = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const t = room.tiles[i];
      // Pits stop movement but let projectiles fly over.
      this.blockMove[i] = t === TILE.WALL || t === TILE.PILLAR || t === TILE.COVER || t === TILE.PIT ? 1 : 0;
      this.blockShot[i] = t === TILE.WALL || t === TILE.PILLAR || t === TILE.COVER ? 1 : 0;
      this.blockSight[i] = t === TILE.WALL || t === TILE.PILLAR ? 1 : 0;
    }
  }

  inside(tx: number, ty: number): boolean {
    return tx >= 0 && ty >= 0 && tx < this.width && ty < this.height;
  }

  tileAt(x: number, y: number): number {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (!this.inside(tx, ty)) return TILE.WALL;
    return this.tiles[ty * this.width + tx];
  }

  solidAt(x: number, y: number): boolean {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (!this.inside(tx, ty)) return true;
    return this.blockMove[ty * this.width + tx] === 1;
  }

  shotBlockedAt(x: number, y: number): boolean {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (!this.inside(tx, ty)) return true;
    return this.blockShot[ty * this.width + tx] === 1;
  }

  sightBlockedAt(x: number, y: number): boolean {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (!this.inside(tx, ty)) return true;
    return this.blockSight[ty * this.width + tx] === 1;
  }

  walkable(tx: number, ty: number): boolean {
    if (!this.inside(tx, ty)) return false;
    return this.blockMove[ty * this.width + tx] === 0;
  }

  /** Circle-vs-tile overlap test used before every committed move. */
  circleHitsSolid(x: number, y: number, r: number): boolean {
    const minX = Math.floor(x - r);
    const maxX = Math.floor(x + r);
    const minY = Math.floor(y - r);
    const maxY = Math.floor(y + r);
    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        if (!this.inside(tx, ty)) return true;
        if (this.blockMove[ty * this.width + tx] === 0) continue;
        const nx = clamp(x, tx, tx + 1);
        const ny = clamp(y, ty, ty + 1);
        const dx = x - nx;
        const dy = y - ny;
        if (dx * dx + dy * dy < r * r) return true;
      }
    }
    return false;
  }

  /**
   * Moves a circle by (dx, dy), sliding along whatever it hits.
   * Returns which axes were blocked so callers can react (wall-slam damage,
   * cancelling a charge).
   */
  moveCircle(c: Circle, dx: number, dy: number): { hitX: boolean; hitY: boolean } {
    let hitX = false;
    let hitY = false;
    // Sub-step so a fast dash cannot skip a wall.
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.24));
    const sx = dx / steps;
    const sy = dy / steps;
    for (let i = 0; i < steps; i++) {
      if (sx !== 0) {
        const nx = c.x + sx;
        if (!this.circleHitsSolid(nx, c.y, c.radius)) c.x = nx;
        else hitX = true;
      }
      if (sy !== 0) {
        const ny = c.y + sy;
        if (!this.circleHitsSolid(c.x, ny, c.radius)) c.y = ny;
        else hitY = true;
      }
    }
    return { hitX, hitY };
  }

  /**
   * Pushes a circle out of any solid it is already inside. Used after spawning
   * and after knockback so nothing can end up embedded in geometry.
   */
  resolveOverlap(c: Circle, maxIterations = 6): boolean {
    for (let iter = 0; iter < maxIterations; iter++) {
      if (!this.circleHitsSolid(c.x, c.y, c.radius)) return true;
      let pushX = 0;
      let pushY = 0;
      const minX = Math.floor(c.x - c.radius);
      const maxX = Math.floor(c.x + c.radius);
      const minY = Math.floor(c.y - c.radius);
      const maxY = Math.floor(c.y + c.radius);
      for (let ty = minY; ty <= maxY; ty++) {
        for (let tx = minX; tx <= maxX; tx++) {
          if (this.walkable(tx, ty)) continue;
          const nx = clamp(c.x, tx, tx + 1);
          const ny = clamp(c.y, ty, ty + 1);
          let dx = c.x - nx;
          let dy = c.y - ny;
          const d = Math.hypot(dx, dy);
          if (d >= c.radius) continue;
          if (d < 1e-5) {
            // Dead centre in a tile: push toward the tile we came from.
            dx = c.x - (tx + 0.5);
            dy = c.y - (ty + 0.5);
            const dd = Math.hypot(dx, dy) || 1;
            dx /= dd; dy /= dd;
            pushX += dx * c.radius;
            pushY += dy * c.radius;
          } else {
            const overlap = c.radius - d;
            pushX += (dx / d) * overlap;
            pushY += (dy / d) * overlap;
          }
        }
      }
      const mag = Math.hypot(pushX, pushY);
      if (mag < 1e-6) break;
      c.x += (pushX / mag) * Math.min(mag, 0.25);
      c.y += (pushY / mag) * Math.min(mag, 0.25);
    }
    return !this.circleHitsSolid(c.x, c.y, c.radius);
  }

  /**
   * Earliest wall hit along a segment. Returns t in [0,1] and the surface
   * normal, or null. Walks the tiles the segment crosses rather than testing
   * every tile in the room.
   */
  raycastWall(
    x0: number, y0: number, x1: number, y1: number,
  ): { t: number; nx: number; ny: number } | null {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return this.shotBlockedAt(x0, y0) ? { t: 0, nx: 0, ny: 0 } : null;

    // DDA across the tile grid.
    let tx = Math.floor(x0);
    let ty = Math.floor(y0);
    const stepX = dx > 0 ? 1 : -1;
    const stepY = dy > 0 ? 1 : -1;
    const invDx = dx === 0 ? Infinity : 1 / dx;
    const invDy = dy === 0 ? Infinity : 1 / dy;
    let tMaxX = dx === 0 ? Infinity : ((dx > 0 ? tx + 1 - x0 : tx - x0) * invDx);
    let tMaxY = dy === 0 ? Infinity : ((dy > 0 ? ty + 1 - y0 : ty - y0) * invDy);
    const tDeltaX = Math.abs(invDx);
    const tDeltaY = Math.abs(invDy);

    let guard = 0;
    while (guard++ < 512) {
      if (!this.inside(tx, ty) || this.blockShot[ty * this.width + tx] === 1) {
        const t = segmentAabbT(x0, y0, x1, y1, tx, ty, tx + 1, ty + 1);
        if (t < 0) return null;
        // Normal from which slab was entered.
        const hx = x0 + dx * t;
        const hy = y0 + dy * t;
        const eps = 0.002;
        let nx = 0;
        let ny = 0;
        if (Math.abs(hx - tx) < eps) nx = -1;
        else if (Math.abs(hx - (tx + 1)) < eps) nx = 1;
        else if (Math.abs(hy - ty) < eps) ny = -1;
        else ny = 1;
        return { t, nx, ny };
      }
      if (tMaxX < tMaxY) {
        if (tMaxX > 1) return null;
        tx += stepX;
        tMaxX += tDeltaX;
      } else {
        if (tMaxY > 1) return null;
        ty += stepY;
        tMaxY += tDeltaY;
      }
    }
    return null;
  }

  /** True when nothing tall stands between two points. */
  hasLineOfSight(x0: number, y0: number, x1: number, y1: number): boolean {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return true;
    const steps = Math.ceil(len / 0.4);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (this.sightBlockedAt(x0 + dx * t, y0 + dy * t)) return false;
    }
    return true;
  }

  /** Nearest walkable point to (x,y) within `maxRadius`, or null. */
  nearestWalkable(x: number, y: number, maxRadius = 4): { x: number; y: number } | null {
    if (!this.solidAt(x, y)) return { x, y };
    for (let r = 1; r <= maxRadius; r++) {
      for (let ty = -r; ty <= r; ty++) {
        for (let tx = -r; tx <= r; tx++) {
          if (Math.max(Math.abs(tx), Math.abs(ty)) !== r) continue;
          const cx = Math.floor(x) + tx + 0.5;
          const cy = Math.floor(y) + ty + 0.5;
          if (!this.solidAt(cx, cy)) return { x: cx, y: cy };
        }
      }
    }
    return null;
  }

  /**
   * Breadth-first path between two world points, returned as tile-centre
   * waypoints. Used by the automated playthrough to walk a room the way a
   * player would, and by room validation to prove a route exists.
   * Returns an empty array when the target is unreachable.
   */
  findPath(fromX: number, fromY: number, toX: number, toY: number): Array<{ x: number; y: number }> {
    const sx = Math.floor(fromX);
    const sy = Math.floor(fromY);
    const gx = Math.floor(toX);
    const gy = Math.floor(toY);
    if (!this.walkable(sx, sy) || !this.walkable(gx, gy)) return [];
    const n = this.width * this.height;
    const prev = new Int32Array(n).fill(-1);
    const seen = new Uint8Array(n);
    const start = sy * this.width + sx;
    const goal = gy * this.width + gx;
    seen[start] = 1;
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    while (head < tail) {
      const cur = queue[head++];
      if (cur === goal) break;
      const cx = cur % this.width;
      const cy = (cur / this.width) | 0;
      for (let k = 0; k < 4; k++) {
        const nx = cx + (k === 0 ? 1 : k === 1 ? -1 : 0);
        const ny = cy + (k === 2 ? 1 : k === 3 ? -1 : 0);
        if (!this.walkable(nx, ny)) continue;
        const idx = ny * this.width + nx;
        if (seen[idx]) continue;
        seen[idx] = 1;
        prev[idx] = cur;
        queue[tail++] = idx;
      }
    }
    if (!seen[goal]) return [];
    const out: Array<{ x: number; y: number }> = [];
    for (let cur = goal; cur !== -1; cur = prev[cur]) {
      out.push({ x: (cur % this.width) + 0.5, y: ((cur / this.width) | 0) + 0.5 });
      if (cur === start) break;
    }
    out.reverse();
    return out;
  }

  /** Flood-fill reachability from a start tile. Used by room validation. */
  floodFill(startX: number, startY: number): Uint8Array {
    const seen = new Uint8Array(this.width * this.height);
    const sx = Math.floor(startX);
    const sy = Math.floor(startY);
    if (!this.walkable(sx, sy)) return seen;
    const stack: number[] = [sy * this.width + sx];
    seen[sy * this.width + sx] = 1;
    while (stack.length) {
      const i = stack.pop() as number;
      const x = i % this.width;
      const y = (i / this.width) | 0;
      const push = (nx: number, ny: number): void => {
        if (!this.walkable(nx, ny)) return;
        const j = ny * this.width + nx;
        if (seen[j]) return;
        seen[j] = 1;
        stack.push(j);
      };
      push(x + 1, y);
      push(x - 1, y);
      push(x, y + 1);
      push(x, y - 1);
    }
    return seen;
  }
}
