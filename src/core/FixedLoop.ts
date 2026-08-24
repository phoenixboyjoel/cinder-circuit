/**
 * Fixed-timestep simulation with render interpolation.
 *
 * The simulation always advances in exact 1/60 s steps so seeded runs, boss
 * patterns, and physics behave identically regardless of display refresh rate.
 * Large deltas (tab switch, breakpoint, GC hitch) are clamped instead of
 * producing a spiral of catch-up steps.
 */

export const FIXED_DT = 1 / 60;

export interface LoopStats {
  fps: number;
  frameMs: number;
  simMs: number;
  renderMs: number;
  stepsLastFrame: number;
}

export class FixedLoop {
  private accumulator = 0;
  private lastTime = 0;
  private rafId = 0;
  private running = false;
  private readonly maxStepsPerFrame = 5;

  readonly stats: LoopStats = { fps: 60, frameMs: 16.7, simMs: 0, renderMs: 0, stepsLastFrame: 0 };

  private fpsAccum = 0;
  private fpsFrames = 0;

  constructor(
    private readonly step: (dt: number) => void,
    private readonly render: (alpha: number, wallDt: number) => void,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  /** Drops accumulated time. Call after a long pause so the sim does not lurch. */
  resetClock(): void {
    this.lastTime = performance.now();
    this.accumulator = 0;
  }

  private tick = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.tick);

    let wallDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    // Clamp: returning from a background tab must not queue hundreds of steps.
    if (wallDt > 0.25) wallDt = 0.25;
    if (wallDt < 0) wallDt = 0;

    this.fpsAccum += wallDt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.5) {
      this.stats.fps = this.fpsFrames / this.fpsAccum;
      // Derived from the same window as the fps figure. Reporting the last
      // frame's delta alongside a half-second average meant the two numbers
      // openly contradicted each other in every performance report.
      this.stats.frameMs = (this.fpsAccum / this.fpsFrames) * 1000;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    this.accumulator += wallDt;

    const simStart = performance.now();
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < this.maxStepsPerFrame) {
      this.step(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps++;
    }
    if (steps === this.maxStepsPerFrame) {
      // Give up on the backlog rather than falling further behind.
      this.accumulator = 0;
    }
    this.stats.stepsLastFrame = steps;
    this.stats.simMs = performance.now() - simStart;

    const renderStart = performance.now();
    this.render(this.accumulator / FIXED_DT, wallDt);
    this.stats.renderMs = performance.now() - renderStart;
  };
}
