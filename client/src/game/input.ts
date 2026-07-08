// Keyboard input: WASD direction + Space anchor hold.
export class Input {
  private keys = new Set<string>();

  constructor(target: Window = window) {
    target.addEventListener('keydown', (e) => {
      if (e.code === 'Space') e.preventDefault(); // avoid page scroll / button re-click
      this.keys.add(e.code);
    });
    target.addEventListener('keyup', (e) => this.keys.delete(e.code));
    target.addEventListener('blur', () => this.keys.clear());
  }

  get dir(): { dx: number; dy: number } {
    let dx = 0;
    let dy = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) dx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) dx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) dy -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) dy += 1;
    const len = Math.hypot(dx, dy);
    return len > 0 ? { dx: dx / len, dy: dy / len } : { dx: 0, dy: 0 };
  }

  get anchor(): boolean {
    return this.keys.has('Space');
  }

  isDown(code: string): boolean {
    return this.keys.has(code);
  }
}
