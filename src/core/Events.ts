/**
 * Tiny typed event bus. Deliberately synchronous: gameplay reactions must land
 * inside the same fixed step that produced them.
 */

export type Listener<T> = (payload: T) => void;

export class Emitter<Events extends Record<string, object>> {
  private map = new Map<keyof Events, Set<Listener<never>>>();

  on<K extends keyof Events>(key: K, fn: Listener<Events[K]>): () => void {
    let set = this.map.get(key);
    if (!set) { set = new Set(); this.map.set(key, set); }
    set.add(fn as Listener<never>);
    return () => this.off(key, fn);
  }

  once<K extends keyof Events>(key: K, fn: Listener<Events[K]>): () => void {
    const off = this.on(key, (p) => { off(); fn(p); });
    return off;
  }

  off<K extends keyof Events>(key: K, fn: Listener<Events[K]>): void {
    this.map.get(key)?.delete(fn as Listener<never>);
  }

  emit<K extends keyof Events>(key: K, payload: Events[K]): void {
    const set = this.map.get(key);
    if (!set || set.size === 0) return;
    // Copy so a listener may unsubscribe during dispatch.
    for (const fn of Array.from(set)) (fn as Listener<Events[K]>)(payload);
  }

  /** Drops every listener. Called on run teardown so nothing leaks between runs. */
  clear(): void {
    this.map.clear();
  }

  listenerCount(): number {
    let n = 0;
    for (const s of this.map.values()) n += s.size;
    return n;
  }
}
