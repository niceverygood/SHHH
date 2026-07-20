// Lazy sprite loader for the Codex-generated asset pack under /assets/cohesive.
// Every accessor returns null until the image is loaded (and forever on 404), so the renderer
// can always fall back to greybox shapes — new art drops in and simply starts appearing.
const BASE = '/assets/cohesive';

// Asset pack slot palette (design-tokens.json) — order = join order.
export const PLAYER_COLOR_NAMES = ['cyan', 'yellow', 'lime', 'coral'] as const;
export const PLAYER_COLORS = ['#4cd5ec', '#ffda58', '#8dde5f', '#f46158'];

export type Dir8 = 'e' | 'se' | 's' | 'sw' | 'w' | 'nw' | 'n' | 'ne';
const DIRS: Dir8[] = ['e', 'se', 's', 'sw', 'w', 'nw', 'n', 'ne'];

// Velocity -> 8-way direction token (null when basically stationary).
export function dir8(vx: number, vy: number): Dir8 | null {
  if (Math.hypot(vx, vy) < 12) return null;
  const a = Math.atan2(vy, vx); // canvas y-down: s = +y
  const idx = Math.round(a / (Math.PI / 4));
  return DIRS[((idx % 8) + 8) % 8];
}

export type PlayerAnim =
  | 'idle'
  | 'walk'
  | 'dash'
  | 'carry'
  | 'anchor'
  | 'shout-burst'
  | 'thrown'
  | 'stunned'
  | 'respawn'
  | 'return-walk';

export type LibrarianAnim =
  | 'patrol'
  | 'investigate'
  | 'alert'
  | 'arresting'
  | 'shushing'
  | 'linger'
  | 'confused'
  | 'returning';

const pad2 = (n: number) => String(n).padStart(2, '0');

export class Assets {
  private cache = new Map<string, HTMLImageElement | null>(); // null = still loading or failed
  private patterns = new Map<string, CanvasPattern>();

  // Returns the image if loaded, else kicks off loading and returns null.
  img(path: string): HTMLImageElement | null {
    const hit = this.cache.get(path);
    if (hit !== undefined) return hit;
    this.cache.set(path, null);
    const im = new Image();
    im.onload = () => this.cache.set(path, im);
    im.onerror = () => this.cache.set(path, null); // stays null forever -> shape fallback
    im.src = path;
    return null;
  }

  // Tiling pattern for long wall strips (built once per image).
  pattern(ctx: CanvasRenderingContext2D, path: string): CanvasPattern | null {
    const cached = this.patterns.get(path);
    if (cached) return cached;
    const im = this.img(path);
    if (!im) return null;
    const p = ctx.createPattern(im, 'repeat');
    if (p) this.patterns.set(path, p);
    return p;
  }

  // --- path conventions of the cohesive pack ---

  // 8-dir animated player sprite (expanded pack, 8 frames per anim); falls back to frame 00
  // while the exact frame is still streaming in.
  player(colorIdx: number, anim: PlayerAnim, dir: Dir8, frame: number): HTMLImageElement | null {
    const c = PLAYER_COLOR_NAMES[colorIdx % PLAYER_COLOR_NAMES.length];
    const p = `${BASE}/expanded/characters/players/${c}/${anim}/player-${c}-${dir}-${anim}-${pad2(frame % 8)}.png`;
    return this.img(p) ?? this.img(`${BASE}/expanded/characters/players/${c}/${anim}/player-${c}-${dir}-${anim}-00.png`);
  }

  // 8-dir animated Miss Shhh (10 frames per state).
  librarian(anim: LibrarianAnim, dir: Dir8, frame: number): HTMLImageElement | null {
    const p = `${BASE}/expanded/characters/librarian/${anim}/miss-shhh-${dir}-${anim}-${pad2(frame % 10)}.png`;
    return this.img(p) ?? this.img(`${BASE}/expanded/characters/librarian/${anim}/miss-shhh-${dir}-${anim}-00.png`);
  }

  book(id: number, state: 'idle' | 'held' | 'loaded' | 'dropped'): HTMLImageElement | null {
    return this.img(`${BASE}/loot/book-${pad2((id % 6) + 1)}-${state}.png`);
  }

  globe(state: 'idle' | 'lift-ready' | 'carried' | 'dropped' | 'loaded' | 'highlight'): HTMLImageElement | null {
    return this.img(`${BASE}/loot/golden-globe-${state}.png`);
  }

  parrot(state: 'idle' | 'listening' | 'remembered' | 'squawk' | 'cooldown'): HTMLImageElement | null {
    return this.img(`${BASE}/props/parrot-${state}.png`);
  }

  prop(name: string): HTMLImageElement | null {
    return this.img(`${BASE}/props/${name}.png`);
  }

  floor(variant: number): HTMLImageElement | null {
    return this.img(`${BASE}/map/floors/floor-${pad2(variant % 12)}.png`);
  }

  wallPattern(ctx: CanvasRenderingContext2D, variant: number): CanvasPattern | null {
    return this.pattern(ctx, `${BASE}/map/walls/wall-${pad2(variant % 8)}.png`);
  }

  decal(group: string, index: number, count = 20): HTMLImageElement | null {
    return this.img(`${BASE}/addon/mapkit/decals/${group}/${group}-${pad2(index % count)}.png`);
  }
}

// Screen background helpers (DOM screens use these as CSS backgrounds with a dark overlay).
export const SCREEN_BG = {
  lobby: `${BASE}/screens/lobby-background.png`,
  calibration: `${BASE}/screens/calibration-quiet-background.png`,
  summary: `${BASE}/screens/game-over-summary-background.png`,
};

export function screenBgCss(url: string): string {
  return `background:linear-gradient(rgba(10,10,16,0.78),rgba(10,10,16,0.86)),url('${url}') center/cover no-repeat;`;
}
