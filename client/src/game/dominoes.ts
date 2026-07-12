// Domino shelf rows: client-local matter.js blocks. Only the TRIGGER is networked; every client
// replays the cascade with its own physics — minor cross-client divergence is an accepted greybox
// tradeoff (the librarian only ever hears the trigger owner's noise events).
import Matter from 'matter-js';
import { dominoRows } from '../../../shared/map';
import type { World } from './world';
import type { DominoView } from './render';

const HIT_SPEED = 2.5; // matter velocity units (px per 60Hz tick) ~ 150 px/s

export class Dominoes {
  private blocks = new Map<string, Matter.Body[]>();
  private lastTriggerSent = new Map<string, number>();
  private cascadeOwnedUntil = 0;
  private lastNoiseAt = 0;

  // onTrigger: send the trigger event; onNoise: send an impulse-proportional discrete noise event.
  constructor(
    world: World,
    private playerBody: Matter.Body,
    private onTrigger: (rowId: string, index: number, dir: number) => void,
    private onNoise: (x: number, y: number, loudness: number) => void,
  ) {
    for (const row of dominoRows) {
      const bodies: Matter.Body[] = [];
      for (let i = 0; i < row.count; i++) {
        const b = Matter.Bodies.rectangle(
          row.start.x + i * row.spacing,
          row.start.y,
          row.blockW,
          row.blockH,
          { frictionAir: 0.06, friction: 0.02, restitution: 0.3, density: 0.0008, label: `domino:${row.id}:${i}` },
        );
        bodies.push(b);
        world.add(b);
      }
      this.blocks.set(row.id, bodies);
    }

    Matter.Events.on(world.engine, 'collisionStart', (ev) => {
      const now = performance.now();
      for (const pair of ev.pairs) {
        const labels = [pair.bodyA.label, pair.bodyB.label];
        const dominoBody = pair.bodyA.label.startsWith('domino:') ? pair.bodyA : pair.bodyB.label.startsWith('domino:') ? pair.bodyB : null;
        if (!dominoBody) continue;
        const other = dominoBody === pair.bodyA ? pair.bodyB : pair.bodyA;

        if (other === this.playerBody) {
          const speed = Math.hypot(this.playerBody.velocity.x, this.playerBody.velocity.y);
          if (speed >= HIT_SPEED) {
            const [, rowId, idxStr] = dominoBody.label.split(':');
            if (now - (this.lastTriggerSent.get(rowId) ?? 0) > 2000) {
              this.lastTriggerSent.set(rowId, now);
              const dir = Math.sign(this.playerBody.velocity.x) || 1;
              this.cascadeOwnedUntil = now + 5000; // I own the noise for this cascade
              this.onTrigger(rowId, Number(idxStr), dir);
            }
          }
        } else if (labels.every((l) => l.startsWith('domino:')) && now < this.cascadeOwnedUntil) {
          // chain impacts -> impulse-proportional noise, throttled
          const rel = Math.hypot(
            pair.bodyA.velocity.x - pair.bodyB.velocity.x,
            pair.bodyA.velocity.y - pair.bodyB.velocity.y,
          );
          if (rel > 0.8 && now - this.lastNoiseAt > 200) {
            this.lastNoiseAt = now;
            const loudness = Math.min(1, 0.35 + rel / 8);
            this.onNoise(dominoBody.position.x, dominoBody.position.y, loudness);
          }
        }
      }
    });
  }

  // Remote client replays the same trigger with local physics.
  applyRemoteTrigger(rowId: string, index: number, dir: number): void {
    const row = this.blocks.get(rowId);
    const b = row?.[index] ?? row?.[0];
    if (!b) return;
    Matter.Body.setVelocity(b, { x: dir * 5, y: 0 });
    Matter.Body.setAngularVelocity(b, dir * 0.25);
  }

  // Restore every shelf row and its trigger bookkeeping for a fresh run.
  reset(): void {
    for (const row of dominoRows) {
      const bodies = this.blocks.get(row.id);
      if (!bodies) continue;
      for (let i = 0; i < bodies.length; i++) {
        const body = bodies[i];
        Matter.Sleeping.set(body, false);
        Matter.Body.setPosition(body, { x: row.start.x + i * row.spacing, y: row.start.y });
        Matter.Body.setAngle(body, 0);
        Matter.Body.setVelocity(body, { x: 0, y: 0 });
        Matter.Body.setAngularVelocity(body, 0);
        body.force.x = 0;
        body.force.y = 0;
        body.torque = 0;
      }
    }
    this.lastTriggerSent.clear();
    this.cascadeOwnedUntil = 0;
    this.lastNoiseAt = 0;
  }

  views(): DominoView[] {
    const out: DominoView[] = [];
    for (const [rowId, bodies] of this.blocks) {
      const row = dominoRows.find((r) => r.id === rowId)!;
      for (const b of bodies) {
        out.push({ x: b.position.x, y: b.position.y, angle: b.angle, w: row.blockW, h: row.blockH });
      }
    }
    return out;
  }
}
