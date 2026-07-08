// Client-local matter.js world: static walls/shelves, fixed-timestep stepping. No server physics exists.
import Matter from 'matter-js';
import { walls, shelves } from '../../../shared/map';

const FIXED_DT_MS = 1000 / 60;

export class World {
  engine: Matter.Engine;
  private acc = 0;

  constructor() {
    this.engine = Matter.Engine.create();
    this.engine.gravity.x = 0;
    this.engine.gravity.y = 0; // top-down view
    const statics = [...walls, ...shelves].map((r) =>
      Matter.Bodies.rectangle(r.x + r.w / 2, r.y + r.h / 2, r.w, r.h, { isStatic: true }),
    );
    Matter.Composite.add(this.engine.world, statics);
  }

  // Fixed-timestep accumulator so matter velocities stay in px-per-60Hz-tick units.
  step(dtMs: number, beforeStep?: () => void): void {
    this.acc += Math.min(dtMs, 100); // clamp huge tab-switch deltas
    while (this.acc >= FIXED_DT_MS) {
      beforeStep?.();
      Matter.Engine.update(this.engine, FIXED_DT_MS);
      this.acc -= FIXED_DT_MS;
    }
  }

  add(body: Matter.Body): void {
    Matter.Composite.add(this.engine.world, body);
  }
}

// Convert px/s to matter velocity units (px per 60Hz tick).
export const PXS = 1 / 60;
