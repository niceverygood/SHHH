// Local player: voice-propelled movement on a matter.js circle body (client authority over own position).
import Matter from 'matter-js';
import { propulsionSpeed, enteredShout } from '../../../shared/logic/propulsion';
import { bandOf, type Band } from '../../../shared/logic/volume';
import type { GameConfig } from '../../../shared/config';
import { entrance } from '../../../shared/map';
import { PXS } from './world';

export interface MoveInput {
  dx: number;
  dy: number;
  anchor: boolean;
}

export class LocalPlayer {
  body: Matter.Body;
  band: Band = 'silence';
  v = 0;
  private dashVx = 0;
  private dashVy = 0;
  private dashCooldown = 0;
  private lastDir = { dx: 0, dy: -1 };
  private radius: number;
  frozen = false; // arrest sequence freeze
  carrying: 'book' | 'globe' | null = null;

  constructor(cfg: GameConfig, spawn = entrance) {
    this.radius = cfg.world.playerRadius;
    this.body = Matter.Bodies.circle(spawn.x, spawn.y, cfg.world.playerRadius, {
      frictionAir: 0.12,
      friction: 0,
      restitution: 0.2,
      label: 'player',
    });
  }

  // Keep local collision geometry aligned with the host's live player-radius tuning.
  setRadius(radius: number): void {
    if (!Number.isFinite(radius) || radius <= 0 || radius === this.radius) return;
    const factor = radius / this.radius;
    Matter.Body.scale(this.body, factor, factor);
    this.radius = radius;
  }

  get pos() {
    return this.body.position;
  }

  // Called once per fixed physics step. Returns whether a dash fired this step.
  update(
    dtSec: number,
    input: MoveInput,
    v: number,
    cfg: GameConfig,
    speedFactor = 1,
    carrySpeedFactor = cfg.lift.carrySpeedFactor,
  ): boolean {
    this.v = v;
    const prevBand = this.band;
    this.band = bandOf(v, cfg.band);
    this.dashCooldown = Math.max(0, this.dashCooldown - dtSec);
    const hasDirection = input.dx !== 0 || input.dy !== 0;
    if (hasDirection) this.lastDir = { dx: input.dx, dy: input.dy };
    const safeSpeedFactor = Number.isFinite(speedFactor) ? Math.max(0, speedFactor) : 1;
    const safeCarrySpeedFactor = Number.isFinite(carrySpeedFactor) ? Math.max(0, carrySpeedFactor) : 1;
    const carryFactor = this.carrying === 'globe' ? safeCarrySpeedFactor : 1;
    const effectiveSpeedFactor = safeSpeedFactor * carryFactor;

    if (this.frozen) {
      Matter.Body.setVelocity(this.body, { x: 0, y: 0 });
      return false;
    }

    let dashed = false;
    if (hasDirection && enteredShout(prevBand, this.band) && this.dashCooldown <= 0) {
      this.dashVx = this.lastDir.dx * cfg.move.dashImpulse * effectiveSpeedFactor;
      this.dashVy = this.lastDir.dy * cfg.move.dashImpulse * effectiveSpeedFactor;
      this.dashCooldown = cfg.move.dashCooldownSec;
      dashed = true;
    }
    // Linear dash decay over dashDecaySec.
    const decay = ((cfg.move.dashImpulse * effectiveSpeedFactor) / cfg.move.dashDecaySec) * dtSec;
    const dashLen = Math.hypot(this.dashVx, this.dashVy);
    if (dashLen > 0) {
      const nl = Math.max(0, dashLen - decay);
      this.dashVx = (this.dashVx / dashLen) * nl;
      this.dashVy = (this.dashVy / dashLen) * nl;
    }

    const anchored = input.anchor && cfg.flag.anchorEnabled;
    let speed = propulsionSpeed(v, cfg.move) * effectiveSpeedFactor;
    if (speed === 0 && cfg.flag.silentWalkEnabled && (input.dx !== 0 || input.dy !== 0)) {
      speed = cfg.move.silentWalkSpeed * effectiveSpeedFactor;
    }

    if (anchored) {
      this.dashVx = 0;
      this.dashVy = 0;
      Matter.Body.setVelocity(this.body, { x: 0, y: 0 });
      return dashed;
    }

    const vx = input.dx * speed + this.dashVx;
    const vy = input.dy * speed + this.dashVy;
    Matter.Body.setVelocity(this.body, { x: vx * PXS, y: vy * PXS });
    return dashed;
  }

  // Current speed in px/s (for latency instrumentation and camera lookahead).
  get speedPxs(): number {
    return Math.hypot(this.body.velocity.x, this.body.velocity.y) / PXS;
  }

  teleport(x: number, y: number): void {
    Matter.Body.setPosition(this.body, { x, y });
    Matter.Body.setVelocity(this.body, { x: 0, y: 0 });
    this.dashVx = 0;
    this.dashVy = 0;
  }
}
