/**
 * Fixed-capacity object pool with a dense active list.
 *
 * Everything that spawns per-frame (projectiles, particles, damage numbers,
 * pickups) lives in one of these so a heavy boss pattern allocates nothing.
 */
export class Pool<T extends { active: boolean }> {
  readonly items: T[] = [];
  /** Dense list of currently active items. Iterate this, never `items`. */
  readonly active: T[] = [];
  private free: T[] = [];
  readonly capacity: number;
  /** Number of spawn requests refused because the pool was saturated. */
  overflows = 0;

  constructor(capacity: number, factory: () => T) {
    this.capacity = capacity;
    for (let i = 0; i < capacity; i++) {
      const item = factory();
      item.active = false;
      this.items.push(item);
      this.free.push(item);
    }
  }

  get count(): number {
    return this.active.length;
  }

  /** Returns null when saturated. Callers must handle null. */
  spawn(): T | null {
    const item = this.free.pop();
    if (!item) { this.overflows++; return null; }
    item.active = true;
    this.active.push(item);
    return item;
  }

  /**
   * Compacts the active list, returning any item whose `active` flag was
   * cleared during the step back to the free list.
   */
  sweep(onRelease?: (item: T) => void): void {
    let w = 0;
    for (let i = 0; i < this.active.length; i++) {
      const it = this.active[i];
      if (it.active) {
        this.active[w++] = it;
      } else {
        onRelease?.(it);
        this.free.push(it);
      }
    }
    this.active.length = w;
  }

  /** Deactivates everything. Used on room change and run teardown. */
  clear(onRelease?: (item: T) => void): void {
    for (let i = 0; i < this.active.length; i++) {
      const it = this.active[i];
      it.active = false;
      onRelease?.(it);
      this.free.push(it);
    }
    this.active.length = 0;
    this.overflows = 0;
  }
}
