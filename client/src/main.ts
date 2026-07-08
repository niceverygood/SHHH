// Client entrypoint: title -> mic/calibration -> room create/join -> lobby -> networked game.
import { RealMic, FakeMic, type MicSource } from './audio/mic';
import { runCalibration } from './audio/calibration';
import { NetClient } from './net/client';
import { GameScene } from './game/scene';

const app = document.getElementById('app')!;
const params = new URLSearchParams(location.search);
const useFakeMic = params.get('fakemic') === '1' || params.has('fakescript');

function el(html: string): HTMLDivElement {
  const d = document.createElement('div');
  d.innerHTML = html;
  return d.firstElementChild as HTMLDivElement;
}

const screenStyle =
  'display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;gap:14px;';

async function titleScreen(): Promise<MicSource> {
  return new Promise((resolve) => {
    const screen = el(`
      <div style="${screenStyle}">
        <h1 style="font-size:44px;margin:0;">쉿! <span style="font-size:20px;color:#888;">(SHHH!) 그레이박스</span></h1>
        <p style="max-width:480px;text-align:center;color:#aaa;line-height:1.6;">
          목소리 크기가 이동 동력입니다. 허밍=저속, 말=보통, 고함=대시.<br/>
          모든 소리는 소음 파동이 되어 사서 '미스 쉿'을 부릅니다. 웃음소리도 소음입니다.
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
    screen
      .querySelector('[data-b=fake]')!
      .addEventListener('click', () => finish(new FakeMic(params.get('fakescript') ?? undefined)));
    if (useFakeMic) finish(new FakeMic(params.get('fakescript') ?? undefined)); // harness auto-start
  });
}

async function calibrationScreen(mic: RealMic): Promise<void> {
  const { defaultConfig } = await import('../../shared/config');
  while (true) {
    const screen = el(`
      <div style="${screenStyle}">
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
    const q = (s: string) => screen.querySelector(s) as HTMLElement;

    let running = true;
    let last = performance.now();
    const pump = () => {
      if (!running) return;
      const now = performance.now();
      mic.update(now - last, defaultConfig);
      last = now;
      requestAnimationFrame(pump);
    };
    requestAnimationFrame(pump);

    const ok = await runCalibration(mic, {
      setMessage: (m) => (q('[data-r=msg]').textContent = m),
      setProgress: (p) => (q('[data-r=prog]').style.width = p + '%'),
      setLevel: (r) => (q('[data-r=lvl]').style.width = Math.min(100, r * 600) + '%'),
    });
    running = false;
    if (ok) {
      await new Promise((r) => setTimeout(r, 1200));
      screen.remove();
      return;
    }
    q('[data-r=retry]').style.display = 'block';
    await new Promise<void>((r) => q('[data-r=retry] button').addEventListener('click', () => r()));
    screen.remove();
  }
}

async function roomScreen(net: NetClient): Promise<void> {
  // harness shortcuts: ?create=1&name=A  /  ?join=CODE&name=B
  const autoName = params.get('name');
  if (params.get('create') === '1') return net.createRoom(autoName ?? '호스트');
  if (params.get('join')) return net.joinRoom(params.get('join')!.toUpperCase(), autoName ?? '게스트');

  return new Promise((resolve) => {
    const screen = el(`
      <div style="${screenStyle}">
        <h2>방 만들기 / 참가</h2>
        <input data-i="name" placeholder="이름" maxlength="12" style="font-size:16px;padding:8px;width:200px;" value="${autoName ?? ''}"/>
        <button data-b="create" style="font-size:16px;padding:10px 24px;cursor:pointer;">방 만들기</button>
        <div style="display:flex;gap:8px;">
          <input data-i="code" placeholder="4글자 코드" maxlength="4" style="font-size:16px;padding:8px;width:110px;text-transform:uppercase;"/>
          <button data-b="join" style="font-size:16px;padding:10px 18px;cursor:pointer;">참가</button>
        </div>
        <div data-r="err" style="color:#e05050;font-size:14px;"></div>
      </div>`);
    app.appendChild(screen);
    const q = (s: string) => screen.querySelector(s) as HTMLElement;
    const name = () => (q('[data-i=name]') as HTMLInputElement).value.trim() || '플레이어';
    q('[data-b=create]').addEventListener('click', async () => {
      try {
        await net.createRoom(name());
        screen.remove();
        resolve();
      } catch (e) {
        q('[data-r=err]').textContent = String((e as Error).message);
      }
    });
    q('[data-b=join]').addEventListener('click', async () => {
      try {
        await net.joinRoom((q('[data-i=code]') as HTMLInputElement).value.toUpperCase(), name());
        screen.remove();
        resolve();
      } catch (e) {
        q('[data-r=err]').textContent = String((e as Error).message);
      }
    });
  });
}

async function lobbyScreen(net: NetClient): Promise<void> {
  return new Promise((resolve) => {
    const screen = el(`
      <div style="${screenStyle}">
        <h2>대기실 — 코드: <span style="color:#f0c040;letter-spacing:4px;">${net.code}</span></h2>
        <div data-r="list" style="font-size:17px;line-height:1.9;text-align:center;"></div>
        <div style="display:flex;gap:10px;">
          <button data-b="start" style="font-size:17px;padding:10px 26px;cursor:pointer;">게임 시작</button>
          <button data-b="bot" style="font-size:14px;padding:10px 16px;cursor:pointer;">봇 추가</button>
        </div>
        <p style="color:#888;font-size:13px;">디스코드로 대화하며 플레이하세요. 헤드폰 필수!</p>
      </div>`);
    app.appendChild(screen);
    const q = (s: string) => screen.querySelector(s) as HTMLElement;
    const renderList = () => {
      q('[data-r=list]').innerHTML = net.players
        .map(
          (p) =>
            `${p.bot ? '🤖' : '🎤'} ${p.name}${p.id === net.hostId ? ' <span style="color:#f0c040;">(호스트)</span>' : ''}${p.id === net.selfId ? ' ← 나' : ''}`,
        )
        .join('<br/>');
      (q('[data-b=start]') as HTMLButtonElement).disabled = !net.isHost;
      (q('[data-b=bot]') as HTMLButtonElement).disabled = !net.isHost;
    };
    renderList();
    net.handlers.onLobby = renderList;
    net.handlers.onStarted = () => {
      screen.remove();
      resolve();
    };
    q('[data-b=start]').addEventListener('click', () => net.start());
    q('[data-b=bot]').addEventListener('click', () => net.addBot());
    if (params.get('autostart') === '1' && net.isHost) net.start(); // harness
  });
}

async function boot(): Promise<void> {
  const mic = await titleScreen();
  if (mic instanceof RealMic) await calibrationScreen(mic);

  const net = new NetClient();
  await net.connect();
  await roomScreen(net);
  await lobbyScreen(net);

  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;';
  app.appendChild(canvas);
  const scene = new GameScene(app, mic, net, canvas);
  if (mic instanceof RealMic) {
    scene.panel.onRecalibrate = () => void calibrationScreen(mic);
  }
  scene.start();
}

boot();
