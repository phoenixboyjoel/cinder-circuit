/**
 * Entry point.
 *
 * Keeps the boot path defensive: a WebGL failure, a missing element or a throw
 * during asset generation must produce a readable message on screen rather than
 * a blank canvas and a console trace nobody will read.
 */

import './styles/base.css';
import './styles/menus.css';
import './styles/hud.css';
import { Game } from './game/Game.ts';
import { installUIFont } from './art/sprites/uifont.ts';

declare global {
  interface Window {
    /** Exposed for automated smoke tests and the debug console. */
    __cinder?: Game;
  }
}

function fatal(message: string, detail?: unknown): void {
  console.error('[cinder]', message, detail);
  const boot = document.getElementById('boot-screen');
  const host = boot ?? document.body;
  host.innerHTML = `
    <div class="boot-inner boot-error">
      <div class="boot-title">CINDER CIRCUIT</div>
      <div class="boot-sub">${escapeHtml(message)}</div>
      ${detail ? `<pre class="boot-detail">${escapeHtml(String(detail))}</pre>` : ''}
    </div>`;
  if (boot) boot.style.display = 'grid';
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string
  ));
}

async function main(): Promise<void> {
  // Before anything paints. The UI typeface is generated at runtime from the
  // same 5x7 alphabet the world labels use, so without this the entire DOM UI
  // silently falls back to whatever the machine resolves `ui-monospace` to —
  // Cascadia here, Courier New elsewhere — and the game looks like a different
  // product on every machine. It costs about a millisecond, it never throws,
  // and it returns false rather than failing if FontFace is unavailable.
  const styled = await installUIFont();
  if (!styled) console.warn('[cinder] UI typeface unavailable; falling back to the system mono stack');

  const canvas = document.getElementById('game-canvas');
  const uiRoot = document.getElementById('ui-root');
  if (!(canvas instanceof HTMLCanvasElement) || !uiRoot) {
    fatal('The page is missing its canvas. Try a hard refresh.');
    return;
  }

  // Fail fast and clearly when WebGL is unavailable, rather than deep inside
  // three.js during the first draw.
  const probe = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (!probe) {
    fatal('WebGL is not available in this browser. Enable hardware acceleration and reload.');
    return;
  }

  let game: Game;
  try {
    game = new Game(canvas, uiRoot);
  } catch (err) {
    fatal('The renderer failed to start.', err);
    return;
  }

  window.__cinder = game;
  window.addEventListener('beforeunload', () => game.dispose());

  try {
    await game.boot();
  } catch (err) {
    fatal('Something broke while forging the circuit.', err);
  }
}

void main();
