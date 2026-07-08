// Pure propulsion curve: normalized volume V -> movement speed (px/s).
import type { GameConfig } from '../config';
import type { Band } from './volume';

export function propulsionSpeed(v: number, move: GameConfig['move']): number {
  if (v <= move.deadzone) return 0;
  const x = (v - move.deadzone) / (1 - move.deadzone);
  return move.maxSpeed * Math.pow(x, move.gamma);
}

// Dash fires on the transition into the shout band (not while staying in it).
export function enteredShout(prev: Band, cur: Band): boolean {
  return cur === 'shout' && prev !== 'shout';
}
