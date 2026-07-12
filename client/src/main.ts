// Client entrypoint and product UI flow: title -> calibration -> room -> lobby -> networked game.
import { RealMic, FakeMic, type MicSource } from './audio/mic';
import { runCalibration } from './audio/calibration';
import { NetClient } from './net/client';
import { GameScene } from './game/scene';
import { defaultConfig } from '../../shared/config';
import { HowToDialog } from './ui/onboarding';
import { SettingsDialog } from './ui/settings';
import { GameMenu } from './ui/game-menu';
import { SessionStatus } from './ui/session-status';
import { planLobbyAutomation } from './ui/lobby-automation';
import { shiftPartyGuidance } from '../../shared/logic/shift-balance';
import { shiftPartyGuidanceCopy, shiftStartButtonCopy } from './ui/party-guidance';
import type { GameMode } from '../../shared/protocol';

const app = document.getElementById('app')!;
const params = new URLSearchParams(location.search);
const useFakeMic = params.get('fakemic') === '1' || params.has('fakescript');

function el(html: string): HTMLDivElement {
  const d = document.createElement('div');
  d.innerHTML = html.trim();
  return d.firstElementChild as HTMLDivElement;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (char) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;',
    };
    return entities[char];
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

async function titleScreen(howTo: HowToDialog, settings: SettingsDialog): Promise<MicSource> {
  return new Promise((resolve) => {
    const screen = el(`
      <main class="flow-screen" aria-label="쉿 게임 시작 화면">
        <section class="flow-card flow-card--hero">
          <header class="flow-header">
            <p class="eyebrow">실제 사람 4인 권장 목소리 잠입 파티 게임</p>
            <h1 class="brand-title">쉿!</h1>
            <span class="brand-en">SHHH!</span>
            <p class="flow-copy">
              목소리가 곧 엔진입니다. 살금살금 허밍하고, 함께 외치고,<br />
              웃음이 터지기 전에 전리품을 반납 트럭까지 옮기세요.<br />
              함께 잠입하거나, 친구에게 사서 근무를 넘길 수도 있습니다.
            </p>
          </header>

          <div class="mechanic-row" aria-label="핵심 조작">
            <div class="mechanic-chip"><strong>허밍 = 이동</strong><span>WASD로 방향을 잡아요</span></div>
            <div class="mechanic-chip"><strong>고함 = 대시</strong><span>빠르지만 아주 시끄러워요</span></div>
            <div class="mechanic-chip"><strong>웃음 = 위험</strong><span>모든 소리가 미스 쉿을 불러요</span></div>
          </div>

          <div class="privacy-note">
            <span aria-hidden="true">🔒</span>
            <span>원본 음성은 절대 이 기기를 떠나지 않습니다. 정규화된 볼륨 수치만 전송됩니다.</span>
          </div>

          <div class="button-row">
            <button class="ui-button ui-button--large" type="button" data-b="mic">🎤 마이크 열고 시작</button>
          </div>
          <div class="form-error" data-r="err" role="alert"></div>

          <details class="dev-entry">
            <summary>마이크 없이 테스트</summary>
            <button class="ui-button ui-button--secondary" type="button" data-b="fake">
              키보드 가짜마이크 · J 말 / K 고함
            </button>
          </details>

          <nav class="flow-utility" aria-label="도움말과 설정">
            <button class="text-button" type="button" data-b="howto">게임 방법</button>
            <span aria-hidden="true">·</span>
            <button class="text-button" type="button" data-b="settings">설정</button>
          </nav>
        </section>
      </main>`);
    app.appendChild(screen);

    const micButton = screen.querySelector('[data-b=mic]') as HTMLButtonElement;
    const fakeButton = screen.querySelector('[data-b=fake]') as HTMLButtonElement;
    const errorEl = screen.querySelector('[data-r=err]') as HTMLElement;
    const finish = (mic: MicSource) => {
      screen.remove();
      resolve(mic);
    };

    micButton.addEventListener('click', async () => {
      // AudioContext must start inside this click gesture.
      const mic = new RealMic();
      micButton.disabled = true;
      micButton.textContent = '마이크 여는 중…';
      errorEl.textContent = '';
      try {
        await mic.start();
        finish(mic);
      } catch (error) {
        micButton.disabled = false;
        micButton.textContent = '🎤 마이크 다시 열기';
        errorEl.textContent = `마이크를 열지 못했습니다. 브라우저 권한을 확인해주세요. (${errorMessage(error)})`;
      }
    });
    fakeButton.addEventListener('click', () => finish(new FakeMic(params.get('fakescript') ?? undefined)));
    screen.querySelector('[data-b=howto]')?.addEventListener('click', () => void howTo.open());
    screen.querySelector('[data-b=settings]')?.addEventListener('click', () => settings.open());

    if (useFakeMic) finish(new FakeMic(params.get('fakescript') ?? undefined)); // harness auto-start
  });
}

async function calibrationScreen(mic: RealMic): Promise<void> {
  while (true) {
    const screen = el(`
      <main class="flow-screen" aria-label="마이크 캘리브레이션">
        <section class="flow-card flow-card--compact">
          <header class="flow-header">
            <p class="eyebrow">목소리 엔진 준비</p>
            <h2 class="flow-title">마이크 캘리브레이션</h2>
            <p class="flow-copy">조용한 소리와 평소 말소리를 구분해 이동 속도를 맞춥니다.</p>
          </header>

          <div class="calibration-steps" aria-label="캘리브레이션 단계">
            <div class="calibration-step is-active" data-step="quiet">1 · 조용히 있기</div>
            <div class="calibration-step" data-step="speech">2 · 평소처럼 말하기</div>
          </div>

          <div class="calibration-message" data-r="msg" aria-live="polite">준비 중…</div>

          <div class="meter-block">
            <div class="meter-label"><span>단계 진행</span><span>3초</span></div>
            <div class="progress-track" role="progressbar" aria-label="단계 진행률" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
              <div class="progress-fill" data-r="prog"></div>
            </div>
          </div>

          <div class="meter-block">
            <div class="meter-label"><span>현재 입력</span><span>마이크 레벨</span></div>
            <div class="level-track" aria-hidden="true"><div class="level-fill" data-r="lvl"></div></div>
          </div>

          <div class="info-note info-note--gold" style="margin-top:18px;">
            헤드폰을 쓰고 디스코드 음성이 마이크로 다시 들어가지 않게 해주세요.<br />
            2단계에서는 고함치지 말고, 실제 플레이 때 쓸 편한 목소리로 말해주세요.
          </div>

          <div class="button-row" data-r="retry" style="display:none;">
            <button class="ui-button ui-button--gold" type="button">캘리브레이션 다시 하기</button>
          </div>
        </section>
      </main>`);
    app.appendChild(screen);
    const q = (selector: string) => screen.querySelector(selector) as HTMLElement;
    const quietStep = q('[data-step=quiet]');
    const speechStep = q('[data-step=speech]');
    const progressTrack = q('[role=progressbar]');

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

    const setMessage = (message: string) => {
      q('[data-r=msg]').textContent = message;
      if (message.startsWith('2/2')) {
        quietStep.className = 'calibration-step is-done';
        speechStep.className = 'calibration-step is-active';
      } else if (message.startsWith('완료')) {
        quietStep.className = 'calibration-step is-done';
        speechStep.className = 'calibration-step is-done';
      } else if (message.startsWith('1/2')) {
        quietStep.className = 'calibration-step is-active';
        speechStep.className = 'calibration-step';
      }
    };

    const ok = await runCalibration(mic, {
      setMessage,
      setProgress: (progress) => {
        q('[data-r=prog]').style.width = `${progress}%`;
        progressTrack.setAttribute('aria-valuenow', String(Math.round(progress)));
      },
      setLevel: (rms) => (q('[data-r=lvl]').style.width = `${Math.min(100, rms * 600)}%`),
    });
    running = false;
    if (ok) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      screen.remove();
      return;
    }
    q('[data-r=retry]').style.display = 'flex';
    await new Promise<void>((resolve) =>
      q('[data-r=retry] button').addEventListener('click', () => resolve(), { once: true }),
    );
    screen.remove();
  }
}

async function roomScreen(net: NetClient): Promise<void> {
  // Harness shortcuts: ?create=1&name=A / ?join=CODE&name=B.
  const autoName = params.get('name');
  if (params.get('create') === '1') return net.createRoom(autoName ?? '호스트');
  if (params.get('join')) return net.joinRoom(params.get('join')!.toUpperCase(), autoName ?? '게스트');

  return new Promise((resolve) => {
    const screen = el(`
      <main class="flow-screen" aria-label="방 만들기 또는 참가">
        <section class="flow-card">
          <header class="flow-header">
            <p class="eyebrow">오늘 밤의 도서관 원정대</p>
            <h2 class="flow-title">누구로 들어갈까요?</h2>
            <p class="flow-copy">친구 한 명부터 네 명까지 같은 4글자 코드로 모일 수 있습니다.</p>
          </header>

          <div class="form-field">
            <label for="player-name">플레이어 이름</label>
            <input class="ui-input" id="player-name" data-i="name" maxlength="12" autocomplete="nickname"
              placeholder="도서관에서 불릴 이름" value="${escapeHtml(autoName ?? '')}" />
          </div>

          <div class="room-actions">
            <section class="action-card">
              <h3>새 원정대 만들기</h3>
              <p>내가 호스트가 되어 친구와 봇을 초대합니다.</p>
              <button class="ui-button" type="button" data-b="create">새 방 만들기</button>
            </section>
            <section class="action-card">
              <h3>코드로 합류하기</h3>
              <p>호스트가 알려준 네 글자를 입력하세요.</p>
              <input class="ui-input room-code-input" data-i="code" maxlength="4" inputmode="text"
                autocomplete="off" aria-label="4글자 방 코드" placeholder="CODE" />
              <button class="ui-button ui-button--gold" type="button" data-b="join">원정대 참가</button>
            </section>
          </div>
          <div class="form-error" data-r="err" role="alert"></div>
        </section>
      </main>`);
    app.appendChild(screen);

    const nameInput = screen.querySelector('[data-i=name]') as HTMLInputElement;
    const codeInput = screen.querySelector('[data-i=code]') as HTMLInputElement;
    const createButton = screen.querySelector('[data-b=create]') as HTMLButtonElement;
    const joinButton = screen.querySelector('[data-b=join]') as HTMLButtonElement;
    const errorEl = screen.querySelector('[data-r=err]') as HTMLElement;
    let busy = false;

    const playerName = () => nameInput.value.trim() || '플레이어';
    const setBusy = (next: boolean, active?: HTMLButtonElement) => {
      busy = next;
      createButton.disabled = next;
      joinButton.disabled = next;
      if (!next) {
        createButton.textContent = '새 방 만들기';
        joinButton.textContent = '원정대 참가';
      } else if (active) {
        active.textContent = '연결 중…';
      }
    };

    const create = async () => {
      if (busy) return;
      errorEl.textContent = '';
      setBusy(true, createButton);
      try {
        await net.createRoom(playerName());
        screen.remove();
        resolve();
      } catch (error) {
        errorEl.textContent = errorMessage(error);
        setBusy(false);
      }
    };

    const join = async () => {
      if (busy) return;
      const code = codeInput.value.trim().toUpperCase();
      if (!/^[A-Z0-9]{4}$/.test(code)) {
        errorEl.textContent = '방 코드는 영문 또는 숫자 4글자입니다.';
        codeInput.focus();
        return;
      }
      errorEl.textContent = '';
      setBusy(true, joinButton);
      try {
        await net.joinRoom(code, playerName());
        screen.remove();
        resolve();
      } catch (error) {
        errorEl.textContent = errorMessage(error);
        setBusy(false);
      }
    };

    codeInput.addEventListener('input', () => {
      codeInput.value = codeInput.value.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 4);
    });
    codeInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') void join();
    });
    nameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') void create();
    });
    createButton.addEventListener('click', () => void create());
    joinButton.addEventListener('click', () => void join());
    nameInput.focus();
  });
}

async function lobbyScreen(net: NetClient, howTo: HowToDialog, settings: SettingsDialog): Promise<void> {
  return new Promise((resolve) => {
    const screen = el(`
      <main class="flow-screen" aria-label="게임 대기실">
        <section class="flow-card">
          <header class="flow-header">
            <p class="eyebrow">원정대 집결 중</p>
            <h2 class="flow-title">심야 도서관 대기실</h2>
            <p class="flow-copy">친구에게 아래 코드를 알려주세요. 모두 헤드폰을 썼다면 출발 준비 완료!</p>
          </header>

          <div class="lobby-code-wrap">
            <div class="lobby-code" aria-label="방 코드 ${escapeHtml(net.code)}">${escapeHtml(net.code)}</div>
            <button class="ui-button ui-button--secondary" type="button" data-b="copy">코드 복사</button>
          </div>
          <div class="form-status" data-r="copy" aria-live="polite"></div>

          <div class="player-list" data-r="list" aria-label="참가자 목록"></div>

          <section class="lobby-mode-section" aria-labelledby="lobby-mode-title">
            <div class="lobby-section-heading">
              <div>
                <p class="eyebrow">플레이 방식</p>
                <h3 id="lobby-mode-title">오늘 밤의 규칙</h3>
              </div>
              <span data-r="mode-owner">호스트가 선택합니다</span>
            </div>
            <div class="mode-picker" role="radiogroup" aria-label="게임 모드 선택" aria-describedby="lobby-mode-help">
              <button class="mode-card" type="button" role="radio" aria-checked="false" data-mode="coop">
                <span class="mode-card-icon" aria-hidden="true">🤝</span>
                <span class="mode-card-copy">
                  <strong>협동 원정</strong>
                  <small>AI 미스 쉿을 피해 모두 함께 전리품을 반출합니다.</small>
                  <em>1~4명</em>
                </span>
                <span class="mode-card-check" aria-hidden="true">✓</span>
              </button>
              <button class="mode-card mode-card--shift" type="button" role="radio" aria-checked="false" data-mode="shift">
                <span class="mode-card-icon" aria-hidden="true">📕</span>
                <span class="mode-card-copy">
                  <strong>사서 교대 근무</strong>
                  <small>술래는 목소리 방향을 듣고 추격하며, 잡힌 사람이 다음 술래가 됩니다.</small>
                  <em>실제 사람 4명 베스트 · 2~3명 지원</em>
                </span>
                <span class="mode-card-check" aria-hidden="true">✓</span>
              </button>
            </div>
            <p class="mode-guidance" id="lobby-mode-help" data-r="mode-help" aria-live="polite"></p>
          </section>

          <div class="info-note info-note--gold">
            🎧 헤드폰 필수 · 디스코드 병행 · 플레이 중에는 게임 탭에 포커스를 유지하세요.
          </div>

          <div class="button-row">
            <button class="ui-button ui-button--large" type="button" data-b="start">게임 시작</button>
            <button class="ui-button ui-button--secondary" type="button" data-b="bot">봇 한 명 추가</button>
          </div>
          <nav class="flow-utility" aria-label="도움말과 설정">
            <button class="text-button" type="button" data-b="howto">게임 방법</button>
            <span aria-hidden="true">·</span>
            <button class="text-button" type="button" data-b="settings">설정</button>
          </nav>
          <div class="form-error" data-r="err" role="alert"></div>
        </section>
      </main>`);
    app.appendChild(screen);

    const listEl = screen.querySelector('[data-r=list]') as HTMLElement;
    const startButton = screen.querySelector('[data-b=start]') as HTMLButtonElement;
    const botButton = screen.querySelector('[data-b=bot]') as HTMLButtonElement;
    const copyButton = screen.querySelector('[data-b=copy]') as HTMLButtonElement;
    const copyStatus = screen.querySelector('[data-r=copy]') as HTMLElement;
    const errorEl = screen.querySelector('[data-r=err]') as HTMLElement;
    const modeHelp = screen.querySelector('[data-r=mode-help]') as HTMLElement;
    const modeOwner = screen.querySelector('[data-r=mode-owner]') as HTMLElement;
    const modeButtons = Array.from(screen.querySelectorAll<HTMLButtonElement>('[data-mode]'));
    const requestedMode = params.get('mode');
    const automationMode: GameMode | null =
      requestedMode === 'coop' || requestedMode === 'shift' ? requestedMode : null;
    const shouldAutoStart = params.get('autostart') === '1';
    let automationModeSent = false;
    let automationBotSent = false;
    let automationStartSent = false;

    const advanceAutomation = () => {
      const action = planLobbyAutomation({
        isHost: net.isHost,
        currentMode: net.mode,
        requestedMode: automationMode,
        autoStart: shouldAutoStart,
        playerCount: net.players.length,
        modeSent: automationModeSent,
        botSent: automationBotSent,
        startSent: automationStartSent,
      });
      if (action?.type === 'set-mode') {
        automationModeSent = true;
        net.setMode(action.mode);
      } else if (action?.type === 'add-bot') {
        automationBotSent = true;
        net.addBot();
      } else if (action?.type === 'start') {
        automationStartSent = true;
        startButton.disabled = true;
        startButton.textContent = '도서관 여는 중…';
        net.start();
      }
    };

    const renderLobby = () => {
      const botCount = net.players.filter((player) => player.bot).length;
      const shiftParty = shiftPartyGuidance(
        net.players.length,
        botCount,
        net.config?.lift.players ?? defaultConfig.lift.players,
      );
      const cards = net.players.map((player) => {
        const hostBadge = player.id === net.hostId ? '<span class="player-badge">호스트</span>' : '';
        const selfBadge = player.id === net.selfId ? '<span class="player-badge player-badge--self">나</span>' : '';
        return `<div class="player-card">
          <span class="player-avatar" aria-hidden="true">${player.bot ? '🤖' : '🎤'}</span>
          <span class="player-name">${escapeHtml(player.name)}</span>${hostBadge}${selfBadge}
        </div>`;
      });
      while (cards.length < 4) {
        cards.push(`<div class="player-slot">${net.mode === 'shift' ? '친구 자리 · 4인 베스트' : '빈 자리'}</div>`);
      }
      listEl.innerHTML = cards.join('');

      for (const button of modeButtons) {
        const selected = button.dataset.mode === net.mode;
        button.classList.toggle('is-selected', selected);
        button.setAttribute('aria-checked', String(selected));
        button.disabled = !net.isHost;
        button.tabIndex = net.isHost && selected ? 0 : -1;
      }
      modeOwner.textContent = net.isHost ? '호스트인 내가 선택' : '호스트가 선택합니다';
      if (net.mode === 'shift') {
        modeHelp.dataset.fit = shiftParty.status;
        modeHelp.dataset.badge = shiftParty.badge;
        modeHelp.textContent = shiftPartyGuidanceCopy(shiftParty);
      } else {
        delete modeHelp.dataset.fit;
        delete modeHelp.dataset.badge;
        modeHelp.textContent = '기존 미스 쉿 AI를 피해 힘을 합쳐 전리품을 반출하는 협동 모드입니다.';
      }

      const hasEnoughPlayers = net.mode !== 'shift' || shiftParty.canStart;
      startButton.disabled = !net.isHost || !hasEnoughPlayers || automationStartSent;
      startButton.textContent = !net.isHost
        ? '호스트를 기다리는 중'
        : !hasEnoughPlayers
          ? '교대 근무는 2명부터 시작'
          : automationStartSent
            ? '도서관 여는 중…'
            : net.mode === 'shift'
              ? shiftStartButtonCopy(shiftParty)
              : '협동 원정 시작';
      botButton.disabled = !net.isHost || net.players.length >= 4;
      botButton.textContent = net.players.length >= 4 ? '원정대 정원 완료' : '테스트 봇 추가';
      advanceAutomation();
    };

    renderLobby();
    net.handlers.onLobby = renderLobby;
    net.handlers.onError = (message) => {
      errorEl.textContent = message;
      renderLobby();
    };
    net.handlers.onStarted = () => {
      net.handlers.onLobby = undefined;
      net.handlers.onError = undefined;
      screen.remove();
      resolve();
    };

    startButton.addEventListener('click', () => {
      if (!net.isHost || (net.mode === 'shift' && net.players.length < 2)) return;
      startButton.disabled = true;
      startButton.textContent = '도서관 여는 중…';
      net.start();
    });
    botButton.addEventListener('click', () => net.addBot());
    const requestMode = (mode: string | undefined) => {
      if (!net.isHost || (mode !== 'coop' && mode !== 'shift') || mode === net.mode) return;
      errorEl.textContent = '';
      for (const item of modeButtons) item.disabled = true;
      modeHelp.textContent = '모드 변경을 모든 플레이어에게 알리는 중…';
      net.setMode(mode);
    };
    for (const button of modeButtons) {
      button.addEventListener('click', () => requestMode(button.dataset.mode));
      button.addEventListener('keydown', (event) => {
        const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
        const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
        if (!forward && !backward && event.key !== 'Home' && event.key !== 'End') return;
        event.preventDefault();
        const current = modeButtons.indexOf(button);
        const targetIndex = event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? modeButtons.length - 1
            : (current + (forward ? 1 : -1) + modeButtons.length) % modeButtons.length;
        const target = modeButtons[targetIndex];
        target.focus();
        requestMode(target.dataset.mode);
      });
    }
    copyButton.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(net.code);
        copyStatus.textContent = '코드를 복사했습니다.';
      } catch {
        copyStatus.textContent = '복사 권한이 없습니다. 코드를 직접 선택해주세요.';
      }
    });
    screen.querySelector('[data-b=howto]')?.addEventListener('click', () => void howTo.open());
    screen.querySelector('[data-b=settings]')?.addEventListener('click', () => settings.open());
  });
}

function showFatal(error: unknown): void {
  app.replaceChildren(
    el(`
      <main class="flow-screen" aria-label="연결 오류">
        <section class="flow-card flow-card--compact">
          <header class="flow-header">
            <p class="eyebrow">도서관 문이 잠겼습니다</p>
            <h1 class="flow-title">게임 서버에 연결하지 못했습니다</h1>
            <p class="flow-copy">잠시 후 페이지를 새로고침해주세요.</p>
          </header>
          <div class="form-error">${escapeHtml(errorMessage(error))}</div>
          <div class="button-row"><button class="ui-button" type="button" data-b="reload">새로고침</button></div>
        </section>
      </main>`),
  );
  app.querySelector('[data-b=reload]')?.addEventListener('click', () => location.reload());
}

async function boot(): Promise<void> {
  const howTo = new HowToDialog();
  const settings = new SettingsDialog();
  const automationFlow =
    useFakeMic || params.get('create') === '1' || params.has('join') || params.get('autostart') === '1';
  await howTo.showFirstRun(automationFlow);

  const mic = await titleScreen(howTo, settings);
  if (mic instanceof RealMic) await calibrationScreen(mic);

  const net = new NetClient();
  await net.connect();
  new SessionStatus(net);
  await roomScreen(net);
  await lobbyScreen(net, howTo, settings);

  // EndScreen owns the survey request so it can show the real HTTP result without changing game protocol.
  app.dataset.playerId = net.selfId;

  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;';
  app.appendChild(canvas);
  new GameMenu(howTo, settings);
  const scene = new GameScene(app, mic, net, canvas);
  if (mic instanceof RealMic) {
    let recalibrating = false;
    scene.panel.onRecalibrate = () => {
      if (recalibrating) return;
      recalibrating = true;
      scene.setCalibrationPaused(true);
      void calibrationScreen(mic).finally(() => {
        recalibrating = false;
        scene.setCalibrationPaused(false);
      });
    };
  }
  scene.start();
}

void boot().catch(showFatal);
