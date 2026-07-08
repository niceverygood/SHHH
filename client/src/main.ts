// Client entrypoint: title -> mic start/calibration -> solo game (Phase 1; lobby/net arrive in Phase 2).
import { defaultConfig, cloneConfig } from '../../shared/config';
import { bandOf } from '../../shared/logic/volume';
import { RealMic, FakeMic, type MicSource } from './audio/mic';
import { runCalibration } from './audio/calibration';
import { World } from './game/world';
import { LocalPlayer } from './game/player';
import { Renderer, type RenderState } from './game/render';
import { Input } from './game/input';
import { Hud } from './ui/hud';
import { LatencyMeter } from './debug/latency';

const app = document.getElementById('app')!;
const params = new URLSearchParams(location.search);
const useFakeMic = params.get('fakemic') === '1' || params.has('fakescript');

function el(html: string): HTMLDivElement {
  const d = document.createElement('div');
  d.innerHTML = html;
  return d.firstElementChild as HTMLDivElement;
}

async function titleScreen(): Promise<MicSource> {
  return new Promise((resolve) => {
    const screen = el(`
      <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;gap:16px;">
        <h1 style="font-size:44px;margin:0;">쉿! <span style="font-size:20px;color:#888;">(SHHH!) 그레이박스</span></h1>
        <p style="max-width:460px;text-align:center;color:#aaa;line-height:1.6;">
          목소리 크기가 이동 동력입니다. 허밍=저속, 말=보통, 고함=대시.<br/>
          모든 소리는 소음이 되어 사서 '미스 쉿'을 부릅니다.
        </p>
        <p style="color:#7ab0e0;font-size:13px;">🔒 원본 음성은 절대 이 기기를 떠나지 않습니다. 볼륨 수치만 전송됩니다.</p>
        <button data-b="mic" style="font-size:18px;padding:12px 28px;cursor:pointer;">🎤 마이크로 시작</button>
        <button data-b="fake" style="font-size:13px;padding:8px 16px;cursor:pointer;color:#888;">키보드 가짜마이크로 시작 (J=말, K=고함)</button>
      </div>`);
    app.appendChild(screen);
    const finish = (mic: MicSource) => {
      screen.remove();
      resolve(mic);
    };
    screen.querySelector('[data-b=mic]')!.addEventListener('click', async () => {
      // AudioContext must start inside this click gesture.
      const mic = new RealMic();
      try {
        await mic.start();
        finish(mic);
      } catch (e) {
        alert('마이크 접근 실패: ' + e);
      }
    });
    screen.querySelector('[data-b=fake]')!.addEventListener('click', () =>
      finish(new FakeMic(params.get('fakescript') ?? undefined)),
    );
    if (useFakeMic) finish(new FakeMic(params.get('fakescript') ?? undefined)); // harness auto-start
  });
}

export async function calibrationScreen(mic: RealMic): Promise<void> {
  const cfg = defaultConfig;
  while (true) {
    const screen = el(`
      <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;gap:14px;">
        <h2>마이크 캘리브레이션</h2>
        <div data-r="msg" style="font-size:18px;color:#ddd;">준비…</div>
        <div style="width:360px;height:14px;background:#2a2a33;border-radius:7px;overflow:hidden;">
          <div data-r="prog" style="height:100%;width:0%;background:#7ab0e0;"></div>
        </div>
        <div style="width:360px;height:10px;background:#2a2a33;border-radius:5px;overflow:hidden;">
          <div data-r="lvl" style="height:100%;width:0%;background:#5fb85f;"></div>
        </div>
        <div data-r="retry" style="display:none;"><button style="padding:8px 20px;cursor:pointer;">다시 시도</button></div>
      </div>`);
    app.appendChild(screen);
    const msg = screen.querySelector('[data-r=msg]') as HTMLElement;
    const prog = screen.querySelector('[data-r=prog]') as HTMLElement;
    const lvl = screen.querySelector('[data-r=lvl]') as HTMLElement;

    // keep the mic RMS updating during calibration
    let running = true;
    let last = performance.now();
    const pump = () => {
      if (!running) return;
      const now = performance.now();
      mic.update(now - last, cfg);
      last = now;
      requestAnimationFrame(pump);
    };
    requestAnimationFrame(pump);

    const ok = await runCalibration(mic, {
      setMessage: (m) => (msg.textContent = m),
      setProgress: (p) => (prog.style.width = p + '%'),
      setLevel: (r) => (lvl.style.width = Math.min(100, r * 600) + '%'),
    });
    running = false;
    if (ok) {
      await new Promise((r) => setTimeout(r, 1200));
      screen.remove();
      return;
    }
    const retry = screen.querySelector('[data-r=retry]') as HTMLElement;
    retry.style.display = 'block';
    await new Promise<void>((r) => retry.querySelector('button')!.addEventListener('click', () => r()));
    screen.remove();
  }
}

function soloGame(mic: MicSource): void {
  const cfg = cloneConfig(defaultConfig);
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;';
  app.appendChild(canvas);

  const world = new World();
  const player = new LocalPlayer(cfg);
  world.add(player.body);
  const renderer = new Renderer(canvas);
  const input = new Input();
  const hud = new Hud(app);
  const latency = new LatencyMeter();
  hud.setStatus(
    mic.kind === 'fake' ? 'FAKEMIC: J=말, K=고함 · WASD 이동 · Space 앵커' : 'WASD 방향 + 목소리 = 이동 · Space 앵커',
  );

  let v = 0;
  let last = performance.now();
  const frame = () => {
    const now = performance.now();
    const dtMs = now - last;
    last = now;
    v = mic.update(dtMs, cfg);
    world.step(dtMs, () => {
      player.update(1 / 60, { ...input.dir, anchor: input.anchor }, v, cfg);
    });
    latency.onFrame(mic.lastSpikeAtMs, player.speedPxs);

    const state: RenderState = {
      players: [
        {
          id: 'self',
          name: '나',
          x: player.pos.x,
          y: player.pos.y,
          vx: player.body.velocity.x * 60,
          vy: player.body.velocity.y * 60,
          v,
          band: player.band,
          carrying: player.carrying,
          self: true,
        },
      ],
      librarian: null,
      books: [],
      globe: null,
      pulses: [],
      dominoes: [],
      stampT: null,
      parrotArmedRemainSec: null,
    };
    renderer.draw(state, cfg, dtMs / 1000);
    hud.update(v, bandOf(v, cfg.band), cfg);
    hud.setStatus(latency.text);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

async function boot(): Promise<void> {
  const mic = await titleScreen();
  if (mic instanceof RealMic) await calibrationScreen(mic);
  soloGame(mic);
}

boot();
