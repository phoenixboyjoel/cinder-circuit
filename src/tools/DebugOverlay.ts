/**
 * F1 debug overlay.
 *
 * Deliberately a plain DOM table rather than anything drawn in-engine: it must
 * keep working when the renderer is the thing that is broken.
 */

export class DebugOverlay {
  private el: HTMLDivElement;
  private rows = new Map<string, { key: HTMLElement; value: HTMLElement; last: string }>();
  private open = false;

  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'cc-debug';
    this.el.setAttribute('aria-hidden', 'true');
    Object.assign(this.el.style, {
      position: 'fixed',
      top: '8px',
      left: '8px',
      zIndex: '9999',
      // var(--cc-font), not a third literal copy of the stack. Two copies is
      // how the HUD and the menus were able to drift onto different faces.
      font: '11px/1.35 var(--cc-font)',
      color: '#d8e0ea',
      background: 'rgba(8, 7, 14, 0.82)',
      border: '1px solid rgba(180, 200, 230, 0.25)',
      padding: '6px 8px',
      pointerEvents: 'none',
      display: 'none',
      minWidth: '190px',
      whiteSpace: 'pre',
    } satisfies Partial<CSSStyleDeclaration>);
    document.body.appendChild(this.el);
  }

  toggle(): void {
    this.open = !this.open;
    this.el.style.display = this.open ? 'block' : 'none';
  }

  get visible(): boolean { return this.open; }

  render(info: Record<string, string | number>): void {
    if (!this.open) return;
    for (const [key, value] of Object.entries(info)) {
      const str = String(value);
      let row = this.rows.get(key);
      if (!row) {
        const line = document.createElement('div');
        const k = document.createElement('span');
        k.textContent = key.padEnd(12, ' ');
        k.style.color = '#8fa4c0';
        const v = document.createElement('span');
        line.append(k, v);
        this.el.appendChild(line);
        row = { key: k, value: v, last: '' };
        this.rows.set(key, row);
      }
      if (row.last !== str) {
        row.value.textContent = str;
        row.last = str;
      }
    }
  }

  dispose(): void {
    this.el.remove();
    this.rows.clear();
  }
}
