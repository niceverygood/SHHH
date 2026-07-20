// Client entrypoint: title -> mic/calibration -> room create/join -> lobby -> networked game.
import { RealMic, FakeMic, listAudioInputDevices, type MicSource } from './audio/mic';
import { runCalibration } from './audio/calibration';
import { NetClient } from './net/client';
import { GameScene } from './game/scene';
import { escapeHtml } from './ui/hud';
import { EndScreen } from './ui/endscreen';
import { SCREEN_BG, screenBgCss } from './game/assets';
import { getMap, mapCatalog, MAP_H, MAP_W, operationPlanForMap, type MapId } from '../../shared/map';
import { defaultConfig } from '../../shared/config';
import type { EndSummary } from '../../shared/protocol';

const app = document.getElementById('app')!;
const params = new URLSearchParams(location.search);
const demoMode = params.get('demo') === '1';
const useFakeMic = demoMode || params.get('fakemic') === '1' || params.has('fakescript');
const AUDIO_VOLUME_KEY = 'shhh-audio-volume';
let fatalShown = false;
let activeServerOverride: string | null = null;
let bootConnectionWarning = '';

function installUiStyles(): void {
  if (document.getElementById('shhh-ui-style')) return;
  const style = document.createElement('style');
  style.id = 'shhh-ui-style';
  style.textContent = `
    :root {
      color-scheme: dark;
      --panel: rgba(20, 18, 22, 0.76);
      --panel-strong: rgba(14, 13, 17, 0.88);
      --line: rgba(255, 226, 188, 0.16);
      --gold: #f0c040;
      --blue: #7ab0e0;
      --red: #e05050;
      --text: #f6efe5;
      --muted: #b7a89a;
    }
    .shhh-screen {
      height: 100vh;
      display: grid;
      place-items: center;
      padding: 40px;
      box-sizing: border-box;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
    }
    .shhh-panel {
      width: min(680px, calc(100vw - 48px));
      border: 1px solid var(--line);
      background: linear-gradient(180deg, rgba(33, 27, 25, 0.88), rgba(15, 14, 18, 0.86));
      box-shadow: 0 24px 80px rgba(0,0,0,.46), inset 0 1px 0 rgba(255,255,255,.06);
      border-radius: 12px;
      padding: 30px;
      text-align: center;
      backdrop-filter: blur(12px);
    }
    .shhh-title {
      margin: 0;
      font-size: 56px;
      letter-spacing: 0;
      color: var(--text);
      text-shadow: 0 4px 22px rgba(0,0,0,.6);
    }
    .shhh-subtitle {
      margin: 8px 0 0;
      color: var(--gold);
      font-weight: 800;
      letter-spacing: 0;
    }
    .shhh-copy {
      max-width: 560px;
      margin: 18px auto;
      color: var(--muted);
      line-height: 1.7;
      font-size: 15px;
    }
    .shhh-error {
      display: none;
      max-width: 560px;
      margin: 14px auto 0;
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid rgba(224,80,80,.45);
      background: rgba(96,28,28,.28);
      color: #ffd8d8;
      font-size: 13px;
      line-height: 1.5;
      text-align: left;
      white-space: pre-line;
    }
    .shhh-actions {
      display: flex;
      gap: 10px;
      justify-content: center;
      flex-wrap: wrap;
      margin-top: 18px;
    }
    .shhh-btn {
      appearance: none;
      border: 1px solid rgba(255,255,255,.14);
      border-radius: 8px;
      padding: 11px 20px;
      color: #18110d;
      background: linear-gradient(180deg, #f7d87a, #d99d3d);
      box-shadow: 0 10px 24px rgba(0,0,0,.28), inset 0 1px 0 rgba(255,255,255,.45);
      font-weight: 800;
      font-size: 15px;
      cursor: pointer;
    }
    .shhh-btn.secondary {
      color: var(--text);
      background: linear-gradient(180deg, rgba(76,72,78,.94), rgba(37,35,42,.94));
    }
    .shhh-btn:disabled {
      cursor: not-allowed;
      filter: grayscale(.8);
      opacity: .45;
    }
    .shhh-input, .shhh-textarea {
      border: 1px solid rgba(255,255,255,.16);
      border-radius: 8px;
      background: rgba(8,8,12,.72);
      color: var(--text);
      padding: 11px 12px;
      font-size: 15px;
      outline: none;
      box-shadow: inset 0 1px 0 rgba(255,255,255,.04);
    }
    .shhh-input:focus, .shhh-textarea:focus {
      border-color: rgba(122,176,224,.72);
      box-shadow: 0 0 0 3px rgba(122,176,224,.18);
    }
    .shhh-row {
      display: flex;
      gap: 10px;
      align-items: center;
      justify-content: center;
      flex-wrap: wrap;
      margin-top: 10px;
    }
    .shhh-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 7px 11px;
      border-radius: 999px;
      background: rgba(10,10,14,.62);
      border: 1px solid rgba(255,255,255,.1);
      color: var(--muted);
      font-size: 13px;
    }
    .shhh-meter {
      position: relative;
      width: min(420px, 76vw);
      height: 14px;
      margin: 8px auto;
      overflow: hidden;
      border-radius: 999px;
      border: 1px solid rgba(255,255,255,.14);
      background: rgba(12,12,18,.72);
    }
    .shhh-meter > span {
      display: block;
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, #5fb85f, #f0c040);
    }
    @keyframes shhhload {
      from { transform: translateX(-35%); }
      to { transform: translateX(45%); }
    }
    details.shhh-details {
      margin-top: 16px;
      color: var(--muted);
      font-size: 13px;
    }
    details.shhh-details summary {
      cursor: pointer;
      color: #d8c6b3;
    }
    .shhh-map-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .shhh-map-card {
      appearance: none;
      text-align: left;
      border-radius: 8px;
      padding: 0;
      color: var(--text);
      overflow: hidden;
      cursor: pointer;
      background: rgba(255,255,255,.055);
      transition: transform .12s ease, border-color .12s ease, background .12s ease;
    }
    .shhh-map-card:not(:disabled):hover {
      transform: translateY(-1px);
      background: rgba(255,255,255,.075);
    }
    .shhh-map-card:disabled {
      cursor: default;
      opacity: .82;
    }
    .shhh-map-mini {
      height: 82px;
      background: radial-gradient(circle at 50% 40%, rgba(240,192,64,.08), rgba(8,8,12,.72));
      border-bottom: 1px solid rgba(255,255,255,.08);
    }
    .shhh-map-body {
      padding: 9px 10px 10px;
    }
    .shhh-map-meta {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      margin-top: 7px;
    }
    .shhh-map-chip {
      border-radius: 999px;
      padding: 3px 7px;
      font-size: 11px;
      font-weight: 800;
      color: #e9dfd2;
      background: rgba(10,10,14,.58);
      border: 1px solid rgba(255,255,255,.09);
    }
    .shhh-ready-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
      margin: 16px auto 0;
      max-width: 760px;
    }
    .shhh-ready-card {
      border-radius: 8px;
      padding: 9px 10px;
      min-height: 58px;
      background: rgba(8,8,12,.56);
      border: 1px solid rgba(255,255,255,.1);
    }
    .shhh-ready-card.good {
      border-color: rgba(95,184,95,.42);
      background: rgba(38,80,48,.2);
    }
    .shhh-ready-card.warn {
      border-color: rgba(240,192,64,.42);
      background: rgba(95,70,24,.18);
    }
    .shhh-ready-title {
      color: #f4e6d6;
      font-size: 12px;
      font-weight: 900;
    }
    .shhh-ready-copy {
      margin-top: 4px;
      color: var(--muted);
      font-size: 11px;
      line-height: 1.35;
    }
    .shhh-lobby-screen {
      overflow-x: hidden;
      overflow-y: auto;
      place-items: start center;
      padding: 16px 24px 24px;
    }
    .shhh-lobby-panel {
      width: min(1120px, 100%);
      max-width: none !important;
      box-sizing: border-box;
      padding: 20px 22px;
    }
    .shhh-lobby-header {
      display: grid;
      grid-template-columns: 240px minmax(0, 1fr);
      align-items: center;
      gap: 18px;
      text-align: left;
    }
    .shhh-lobby-player-list {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-content: center;
      gap: 6px;
      min-height: 42px;
      font-size: 13px;
      line-height: 1.25;
    }
    .shhh-lobby-actions {
      margin-top: 10px;
    }
    .shhh-lobby-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.12fr) minmax(380px, .88fr);
      gap: 12px;
      align-items: start;
      margin-top: 10px;
      text-align: left;
    }
    .shhh-lobby-column {
      display: grid;
      gap: 10px;
      min-width: 0;
    }
    .shhh-lobby-column [data-r="invitecard"] > div,
    .shhh-lobby-column [data-r="briefing"] > div {
      max-width: none !important;
      margin-top: 0 !important;
    }
    .shhh-lobby-panel .shhh-map-mini {
      height: 64px;
    }
    .shhh-lobby-panel .shhh-map-body {
      padding: 8px 9px 9px;
    }
    .shhh-lobby-panel .shhh-ready-grid {
      max-width: none;
      margin-top: 8px;
    }
    .shhh-lobby-preflight {
      text-align: left;
      border: 1px solid rgba(255,226,188,.13);
      border-radius: 10px;
      background: rgba(10,9,12,.54);
      padding: 10px 11px;
    }
    @media (max-width: 1100px) {
      .shhh-lobby-header {
        grid-template-columns: 1fr;
      }
      .shhh-lobby-grid {
        grid-template-columns: 1fr;
      }
      .shhh-lobby-player-list {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    @media (max-height: 760px) and (min-width: 1001px) {
      .shhh-lobby-screen {
        padding-top: 10px;
      }
      .shhh-lobby-panel {
        padding-top: 15px;
      }
      .shhh-lobby-panel .shhh-map-mini {
        height: 52px;
      }
    }
  `;
  document.head.appendChild(style);
}

installUiStyles();

function el(html: string): HTMLDivElement {
  const d = document.createElement('div');
  d.innerHTML = html;
  return d.firstElementChild as HTMLDivElement;
}

function sceneLoadingScreen(): HTMLDivElement {
  const screen = el(`
    <div class="shhh-screen" style="${lobbyBg};position:absolute;inset:0;z-index:20;">
      <section class="shhh-panel" style="width:min(420px,calc(100vw - 48px));">
        <h1 class="shhh-title" style="font-size:32px;">&#51089;&#51204; &#51456;&#48708; &#51473;</h1>
        <p data-r="loadmsg" class="shhh-copy" style="margin-bottom:0;">렌더러와 맵 자산을 불러오는 중입니다.</p>
        <div data-r="loaddetail" style="margin-top:8px;color:var(--muted);font-size:12px;line-height:1.45;font-weight:800;">첫 실행에서는 캐시를 채우느라 잠시 걸릴 수 있습니다.</div>
        <div class="shhh-meter" style="margin-top:16px;"><span style="width:70%;animation:shhhload 1.1s ease-in-out infinite alternate;"></span></div>
      </section>
    </div>`);
  return screen;
}

function fatalScreen(err: unknown): void {
  if (fatalShown) return;
  fatalShown = true;
  const msg = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? err.stack : '';
  const screen = el(`
    <div class="shhh-screen" style="${lobbyBg}">
      <section class="shhh-panel">
        <h1 class="shhh-title" style="font-size:36px;">실행을 시작하지 못했습니다</h1>
        <p class="shhh-copy" style="color:var(--text);">
          서버 연결, 방 참가, 또는 렌더러 초기화 중 문제가 생겼습니다.
        </p>
        <div style="text-align:left;background:rgba(8,8,12,.72);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:10px 12px;color:#ffb0a0;font-size:13px;line-height:1.5;word-break:break-word;">
          ${escapeHtml(msg || '알 수 없는 오류')}
        </div>
        <div class="shhh-actions">
          <button class="shhh-btn" data-b="reload">다시 시도</button>
          <button class="shhh-btn secondary" data-b="reset">서버 설정 초기화</button>
          <button class="shhh-btn secondary" data-b="copyfatal">오류 진단 복사</button>
        </div>
        <div data-r="fatalcopy" style="height:18px;margin-top:10px;color:#5fb85f;font-size:12px;"></div>
        <div class="shhh-pill" style="margin-top:12px;">배포 서버를 쓰는 중이면 주소와 방 코드를 다시 확인하세요.</div>
      </section>
    </div>`);
  app.innerHTML = '';
  app.appendChild(screen);
  screen.querySelector('[data-b=reload]')!.addEventListener('click', () => location.reload());
  screen.querySelector('[data-b=reset]')!.addEventListener('click', () => {
    localStorage.removeItem('shhh-server');
    location.href = location.pathname;
  });
  screen.querySelector('[data-b=copyfatal]')!.addEventListener('click', async () => {
    const text = fatalDiagnosticsText(msg, stack);
    const ok = await copyText(text);
    const out = screen.querySelector('[data-r=fatalcopy]') as HTMLElement;
    out.textContent = ok ? '오류 진단이 복사되었습니다.' : text;
    out.style.color = ok ? '#5fb85f' : 'var(--gold)';
  });
}

window.addEventListener('error', (event) => {
  fatalScreen(event.error ?? event.message);
});

window.addEventListener('unhandledrejection', (event) => {
  fatalScreen(event.reason);
});

function fatalDiagnosticsText(message: string, stack = ''): string {
  return [
    'SHHH 오류 진단 정보',
    `메시지: ${message || '알 수 없는 오류'}`,
    ...clientDiagnosticsLines(),
    `URL: ${location.href}`,
    `브라우저: ${navigator.userAgent}`,
    `저장된 이름: ${preferredPlayerName('') || '없음'}`,
    `저장된 맵: ${preferredMapId()}`,
    `게임 오디오: ${Math.round(preferredAudioVolume() * 100)}%`,
    `마이크 장치 저장: ${preferredMicDeviceId() ? '있음' : '없음'}`,
    stack ? `스택:\n${stack}` : '스택: 없음',
  ].join('\n');
}

function clientDiagnosticsLines(net?: NetClient): string[] {
  const endpoint = net?.endpointInfo();
  return [
    `서버 입력: ${endpoint?.input || preferredServer() || '기본'}`,
    `서버 라벨: ${endpoint?.label || location.host || 'unknown'}`,
    `HTTP: ${endpoint?.http || location.origin}`,
    `WS: ${endpoint?.ws || 'unknown'}`,
    `온라인: ${navigator.onLine ? 'yes' : 'no'}`,
    `가시성: ${document.visibilityState}`,
    `포커스: ${document.hasFocus() ? 'yes' : 'no'}`,
    `뷰포트: ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio || 1}`,
    `언어: ${navigator.language}`,
    `플랫폼: ${navigator.platform}`,
  ];
}

const lobbyBg = screenBgCss(SCREEN_BG.lobby);
const calibBg = screenBgCss(SCREEN_BG.calibration);

function mapPreviewSvg(id: MapId): string {
  const map = getMap(id);
  const sx = 100 / MAP_W;
  const sy = 66 / MAP_H;
  const rect = (x: number, y: number, w: number, h: number, fill: string, opacity = 1) =>
    `<rect x="${(x * sx).toFixed(2)}" y="${(y * sy).toFixed(2)}" width="${(w * sx).toFixed(2)}" height="${(h * sy).toFixed(2)}" rx="1.2" fill="${fill}" opacity="${opacity}"/>`;
  const dots = map.bookSpawns
    .map((p) => `<circle cx="${(p.x * sx).toFixed(2)}" cy="${(p.y * sy).toFixed(2)}" r="1.35" fill="#7ab0e0"/>`)
    .join('');
  const dominoes = map.dominoRows
    .map((row) => {
      const endX = row.start.x + row.spacing * Math.max(0, row.count - 1);
      return `<line x1="${(row.start.x * sx).toFixed(2)}" y1="${(row.start.y * sy).toFixed(2)}" x2="${(endX * sx).toFixed(2)}" y2="${(row.start.y * sy).toFixed(2)}" stroke="#e05050" stroke-width="1.4" stroke-linecap="round" opacity=".88"/>`;
    })
    .join('');
  return `<svg viewBox="0 0 100 66" width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">
    <rect width="100" height="66" fill="#101016"/>
    ${rect(map.exitZone.x, map.exitZone.y, map.exitZone.w, map.exitZone.h, '#5fb85f', 0.48)}
    ${map.shelves.map((r) => rect(r.x, r.y, r.w, r.h, '#b58a45', 0.72)).join('')}
    ${map.creakZones.map((r) => rect(r.x, r.y, r.w, r.h, '#e0a03c', 0.18)).join('')}
    ${map.walls.slice(4).map((r) => rect(r.x, r.y, r.w, r.h, '#423931', 0.92)).join('')}
    ${dominoes}
    ${dots}
    <circle cx="${(map.globeSpawn.x * sx).toFixed(2)}" cy="${(map.globeSpawn.y * sy).toFixed(2)}" r="2.4" fill="#f0c040"/>
    <circle cx="${(map.parrotPerch.x * sx).toFixed(2)}" cy="${(map.parrotPerch.y * sy).toFixed(2)}" r="1.9" fill="#70d070"/>
    <circle cx="${(map.entrance.x * sx).toFixed(2)}" cy="${(map.entrance.y * sy).toFixed(2)}" r="2.2" fill="#f6efe5"/>
  </svg>`;
}

function mapRiskLabel(id: MapId): string {
  const map = getMap(id);
  const score = map.dominoRows.length * 2 + map.creakZones.length + Math.round(map.shelves.length / 4);
  if (score >= 13) return 'High';
  if (score >= 10) return 'Medium';
  return 'Low';
}

function mapIncidentLabel(id: MapId): string {
  switch (id) {
    case 'archive':
      return '좁은 복도에서 합창 사고';
    case 'office':
      return '탁 트인 시야와 책상 추격';
    case 'warehouse':
      return '긴 운반 루트와 연쇄 충돌';
    case 'library':
    default:
      return '중앙 열람실 소음 링 학습';
  }
}

function mapAudienceLabel(id: MapId): string {
  switch (id) {
    case 'archive':
      return '숙련 팀';
    case 'office':
      return '방송 추천';
    case 'warehouse':
      return '지구본 챌린지';
    case 'library':
    default:
      return '첫 판 추천';
  }
}

function mapPitchLabel(id: MapId): string {
  switch (id) {
    case 'archive':
      return '좁아서 같이 웃다 같이 걸립니다';
    case 'office':
      return '추격이 잘 보여 클립이 빨리 나옵니다';
    case 'warehouse':
      return '지구본 운반 대참사가 가장 잘 납니다';
    case 'library':
    default:
      return '처음 1판에 소음 규칙을 익히기 좋습니다';
  }
}

function mapClipLabel(id: MapId): string {
  switch (id) {
    case 'archive':
      return '합창 사고';
    case 'office':
      return '추격 클립';
    case 'warehouse':
      return '운반 대참사';
    case 'library':
    default:
      return '룰 학습';
  }
}

function recommendedMapId(humans: number, bots: number): MapId {
  if (humans <= 1 && bots === 0) return 'library';
  if (humans >= 3) return 'office';
  if (bots >= 2) return 'warehouse';
  return 'library';
}

function mapRecommendationHtml(activeId: MapId, humans: number, bots: number): string {
  const recommended = recommendedMapId(humans, bots);
  const active = getMap(activeId);
  const pick = getMap(recommended);
  const reason =
    recommended === 'office'
      ? '3명 이상이면 추격과 소음 링이 화면에 가장 잘 잡힙니다.'
      : recommended === 'warehouse'
        ? '봇을 넣은 스모크 테스트에서는 지구본 운반 루프를 빠르게 확인할 수 있습니다.'
        : '첫 판은 규칙을 익히고 웃음 스파이크 기준선을 잡는 편이 좋습니다.';
  return `
    <div style="margin-bottom:10px;border:1px solid rgba(240,192,64,.24);border-radius:10px;background:linear-gradient(180deg,rgba(40,28,12,.44),rgba(8,8,12,.34));padding:10px 12px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div>
          <div style="font-size:11px;color:#b7a89a;font-weight:950;">추천 맵</div>
          <div style="font-size:17px;color:var(--gold);font-weight:950;margin-top:2px;">${escapeHtml(pick.name)} · ${escapeHtml(mapClipLabel(recommended))}</div>
        </div>
        <div style="font-size:12px;color:#f6efe5;line-height:1.45;max-width:500px;">${escapeHtml(reason)}</div>
      </div>
      <div style="margin-top:7px;font-size:12px;color:#d8cbbd;line-height:1.45;">
        현재 선택: <b style="color:#f6efe5;">${escapeHtml(active.name)}</b> · ${escapeHtml(mapPitchLabel(active.id))}
      </div>
      </div>`;
}

function mapOperationCardHtml(activeId: MapId): string {
  const map = getMap(activeId);
  const plan = operationPlanForMap(activeId);
  return `
    <div style="margin:10px 0;border:1px solid rgba(122,176,224,.22);border-radius:8px;background:rgba(10,10,14,.5);padding:11px 12px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
        <div style="font-size:12px;color:#7ab0e0;font-weight:950;">선택 맵 작전</div>
        <div style="font-size:11px;color:#b7a89a;font-weight:900;">${escapeHtml(map.name)} · ${escapeHtml(mapClipLabel(activeId))}</div>
      </div>
      <div style="font-size:13px;color:#f6efe5;font-weight:900;line-height:1.45;margin-top:5px;">${escapeHtml(plan.opener)}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px;">
        <div style="border-top:1px solid rgba(255,255,255,.08);padding-top:7px;">
          <div style="font-size:11px;color:#f0c040;font-weight:950;">책 담당</div>
          <div style="font-size:12px;color:#d8cbbd;line-height:1.4;margin-top:3px;">${escapeHtml(plan.bookRole)}</div>
        </div>
        <div style="border-top:1px solid rgba(255,255,255,.08);padding-top:7px;">
          <div style="font-size:11px;color:#f0c040;font-weight:950;">지구본 담당</div>
          <div style="font-size:12px;color:#d8cbbd;line-height:1.4;margin-top:3px;">${escapeHtml(plan.globeRole)}</div>
        </div>
      </div>
      <div style="font-size:11px;color:#c9957a;line-height:1.4;margin-top:7px;">${escapeHtml(plan.danger)}</div>
    </div>`;
}

function mapCarryLabel(id: MapId): string {
  const map = getMap(id);
  const exit = { x: map.exitZone.x + map.exitZone.w / 2, y: map.exitZone.y + map.exitZone.h / 2 };
  const dist = Math.hypot(map.globeSpawn.x - exit.x, map.globeSpawn.y - exit.y);
  if (dist >= 1750) return '운반 Long';
  if (dist >= 1250) return '운반 Mid';
  return '운반 Short';
}

function requestedMapId(fallback: MapId): MapId {
  const requested = params.get('map') as MapId | null;
  return requested && mapCatalog.some((m) => m.id === requested) ? requested : fallback;
}

function preferredMapId(fallback: MapId = 'library'): MapId {
  const saved = localStorage.getItem('shhh-map-id') as MapId | null;
  return saved && mapCatalog.some((m) => m.id === saved) ? saved : fallback;
}

function rememberMapId(mapId: MapId): void {
  localStorage.setItem('shhh-map-id', mapId);
}

function preferredMicDeviceId(): string {
  return localStorage.getItem('shhh-mic-device-id') ?? '';
}

function rememberMicDeviceId(deviceId: string): void {
  if (deviceId) localStorage.setItem('shhh-mic-device-id', deviceId);
  else localStorage.removeItem('shhh-mic-device-id');
}

function preferredAudioVolume(): number {
  const raw = localStorage.getItem(AUDIO_VOLUME_KEY);
  const n = raw === null ? 1 : Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
}

function rememberAudioVolume(volume: number): number {
  const v = Math.max(0, Math.min(1, volume));
  localStorage.setItem(AUDIO_VOLUME_KEY, String(v));
  return v;
}

function lobbyReadinessHtml(net: NetClient): string {
  const humanPlayers = net.players.filter((p) => !p.bot);
  const humans = humanPlayers.length;
  const bots = net.players.length - humans;
  const map = getMap(net.mapId);
  const crewGood = humans >= 2 || bots > 0;
  const readyHumans = humanPlayers.filter((p) => p.ready).length;
  const allReady = humans > 0 && readyHumans === humans;
  const readyColor = allReady ? '#5fb85f' : '#f0c040';
  const hostCopy = net.isHost
    ? allReady
      ? '전원 준비 완료. 지금 시작해도 됩니다.'
      : '맵을 고르고 준비 신호를 확인하세요.'
    : '준비 완료를 누르고 호스트의 시작을 기다립니다.';
  const crewCopy =
    humans >= 2
      ? `사람 ${humans}명 접속`
      : bots > 0
        ? `사람 ${humans}명 + 봇 ${bots}명`
        : '친구 초대 또는 봇 추가 권장';
  return `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin:16px auto 8px;max-width:760px;text-align:left;">
      <div style="font-size:13px;color:var(--muted);font-weight:900;">세션 준비도</div>
      <div style="font-size:12px;color:${readyColor};font-weight:900;">READY ${readyHumans}/${Math.max(1, humans)}</div>
    </div>
    <div class="shhh-ready-grid">
      <div class="shhh-ready-card ${crewGood ? 'good' : 'warn'}">
        <div class="shhh-ready-title">참가 인원</div>
        <div class="shhh-ready-copy">${escapeHtml(crewCopy)}</div>
      </div>
      <div class="shhh-ready-card good">
        <div class="shhh-ready-title">선택 맵</div>
        <div class="shhh-ready-copy">${escapeHtml(map.name)} · ${escapeHtml(mapIncidentLabel(map.id))}</div>
      </div>
      <div class="shhh-ready-card ${net.isHost ? 'good' : 'warn'}">
        <div class="shhh-ready-title">${net.isHost ? '호스트 권한' : '대기 상태'}</div>
        <div class="shhh-ready-copy">${escapeHtml(hostCopy)}</div>
      </div>
    </div>`;
}

function lobbyBriefingHtml(net: NetClient): string {
  const map = getMap(net.mapId);
  const humans = net.players.filter((p) => !p.bot).length;
  const bots = net.players.length - humans;
  const crew = bots > 0 ? `사람 ${humans} + 봇 ${bots}` : `사람 ${humans}`;
  const plan = operationPlanForMap(map.id);
  return `
    <div style="margin:14px auto 0;max-width:760px;text-align:left;border:1px solid rgba(122,176,224,.18);border-radius:10px;background:rgba(8,8,12,.48);padding:11px 12px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:7px;">
        <div style="font-size:13px;color:#7ab0e0;font-weight:950;">런 브리핑</div>
        <div style="font-size:11px;color:#b7a89a;font-weight:900;">${escapeHtml(crew)} · ${escapeHtml(map.name)}</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;">
        <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
          <div class="shhh-ready-title">1. 회수</div>
          <div class="shhh-ready-copy">책 6권을 줍고 출구에 반납</div>
        </div>
        <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
          <div class="shhh-ready-title">2. 협동</div>
          <div class="shhh-ready-copy">지구본은 같이 고함쳐서 들기</div>
        </div>
        <div class="shhh-ready-card warn" style="min-height:auto;padding:8px 9px;">
          <div class="shhh-ready-title">3. 소음</div>
          <div class="shhh-ready-copy">웃음도 미스 쉿을 부릅니다</div>
        </div>
      </div>
      <div style="font-size:12px;color:#d8cbbd;line-height:1.45;margin-top:8px;">${escapeHtml(map.briefing[0] ?? map.tagline)}</div>
      <div style="margin-top:9px;border-top:1px solid rgba(255,255,255,.08);padding-top:9px;">
        <div style="font-size:12px;color:var(--gold);font-weight:950;margin-bottom:6px;">첫 20초 작전</div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;">
          <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
            <div class="shhh-ready-title">오프닝</div>
            <div class="shhh-ready-copy">${escapeHtml(plan.opener)}</div>
          </div>
          <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
            <div class="shhh-ready-title">책 담당</div>
            <div class="shhh-ready-copy">${escapeHtml(plan.bookRole)}</div>
          </div>
          <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
            <div class="shhh-ready-title">지구본 담당</div>
            <div class="shhh-ready-copy">${escapeHtml(plan.globeRole)}</div>
          </div>
          <div class="shhh-ready-card warn" style="min-height:auto;padding:8px 9px;">
            <div class="shhh-ready-title">사고 경보</div>
            <div class="shhh-ready-copy">${escapeHtml(plan.danger)}</div>
          </div>
        </div>
      </div>
    </div>`;
}

function lobbyInviteCardHtml(net: NetClient, streamMode: boolean): string {
  const server = preferredServer() || '기본 서버';
  const map = getMap(net.mapId);
  const humans = net.players.filter((p) => !p.bot).length;
  const bots = net.players.length - humans;
  const code = streamMode ? '방송 모드로 숨김' : net.code;
  const crew = bots > 0 ? `사람 ${humans}명 + 봇 ${bots}명` : `사람 ${humans}명`;
  const preview = lobbyInviteText(net, params.get('desktop') === '1', streamMode);
  return `
    <div style="margin:14px auto 0;max-width:760px;text-align:left;border:1px solid rgba(240,192,64,.2);border-radius:10px;background:rgba(20,14,10,.42);padding:11px 12px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;">
        <div style="font-size:13px;color:var(--gold);font-weight:950;">초대 패킷</div>
        <div style="font-size:11px;color:#d8cbbd;font-weight:900;">복사 버튼으로 친구에게 바로 전송</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;">
        <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
          <div class="shhh-ready-title">방 코드</div>
          <div class="shhh-ready-copy" style="color:#f0c040;font-weight:950;letter-spacing:${streamMode ? '0' : '2px'};">${escapeHtml(code)}</div>
        </div>
        <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
          <div class="shhh-ready-title">서버</div>
          <div class="shhh-ready-copy">${escapeHtml(server)}</div>
        </div>
        <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
          <div class="shhh-ready-title">맵</div>
          <div class="shhh-ready-copy">${escapeHtml(map.name)}</div>
        </div>
        <div class="shhh-ready-card ${humans >= 2 || bots > 0 ? 'good' : 'warn'}" style="min-height:auto;padding:8px 9px;">
          <div class="shhh-ready-title">파티</div>
          <div class="shhh-ready-copy">${escapeHtml(crew)}</div>
        </div>
      </div>
        <div style="display:grid;grid-template-columns:1.25fr .75fr;gap:8px;margin-top:8px;">
        <div style="border:1px solid rgba(255,255,255,.1);border-radius:8px;background:rgba(5,5,9,.34);padding:8px 9px;">
          <div class="shhh-ready-title">전송 문구 미리보기</div>
          <div class="shhh-ready-copy" style="white-space:pre-wrap;color:#e8ddd0;">${escapeHtml(preview)}</div>
        </div>
        <div style="border:1px solid rgba(122,176,224,.2);border-radius:8px;background:rgba(8,12,18,.34);padding:8px 9px;">
          <div class="shhh-ready-title">친구 준비물</div>
          <div class="shhh-ready-copy">Chrome/Edge · 헤드폰 · 디스코드 · 마이크 권한</div>
          <div style="margin-top:8px;border-top:1px solid rgba(255,255,255,.08);padding-top:7px;">
            <div class="shhh-ready-title">런 시트</div>
            <div class="shhh-ready-copy">초대, 맵, 첫 20초 작전을 한 번에 공유</div>
          </div>
        </div>
      </div>
    </div>`;
}

async function titleScreen(): Promise<MicSource> {
  return new Promise((resolve) => {
    const screen = el(`
      <div class="shhh-screen" style="${lobbyBg}">
        <section class="shhh-panel">
          <h1 class="shhh-title">&#49759;!</h1>
          <div class="shhh-subtitle">SHHH! &middot; &#51020;&#49457; &#52628;&#51652; &#51104;&#51077; &#53076;&#48120;&#46356;</div>
          <p class="shhh-copy">
            &#47785;&#49548;&#47532;&#51032; &#53356;&#44592;&#44032; &#51060;&#46041; &#46041;&#47141;&#51077;&#45768;&#45796;. &#49549;&#49325;&#51060;&#47732; &#51060;&#44552;&#51060;&#44552;, &#47568;&#54616;&#47732; &#51204;&#51652;, &#44256;&#54632;&#52824;&#47732; &#45824;&#49884;&#54633;&#45768;&#45796;.
            &#47784;&#46304; &#49548;&#47532;&#45716; &#46020;&#49436;&#44288;&#50640; &#54140;&#51648;&#44256;, &#48120;&#49828; &#49759;&#51060; &#44032;&#51109; &#49884;&#45124;&#47084;&#50868; &#49324;&#46988;&#51012; &#52286;&#50500;&#50741;&#45768;&#45796;.
          </p>
          <div class="shhh-pill">&#50896;&#48376; &#51020;&#49457;&#51008; &#51208;&#45824; &#51060; &#44592;&#44592;&#47484; &#46496;&#45208;&#51648; &#50506;&#49845;&#45768;&#45796;. &#48380;&#47492; &#49688;&#52824;&#47564; &#51204;&#49569;&#54633;&#45768;&#45796;.</div>
          <div style="margin:14px auto 0;max-width:560px;text-align:left;border:1px solid rgba(122,176,224,.18);border-radius:10px;background:rgba(8,8,12,.42);padding:10px 12px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:7px;">
              <label for="shhh-mic-device" style="font-size:13px;color:#7ab0e0;font-weight:950;">마이크 장치</label>
              <button class="shhh-btn secondary" data-b="refreshmic" style="font-size:12px;padding:5px 10px;">새로고침</button>
            </div>
            <select id="shhh-mic-device" class="shhh-input" data-i="micdevice" style="width:100%;max-width:none;">
              <option value="">기본 마이크</option>
            </select>
            <div data-r="michint" style="margin-top:6px;font-size:12px;color:var(--muted);line-height:1.4;">헤드셋 마이크를 선택하면 디스코드 소리가 다시 마이크로 들어가는 사고를 줄일 수 있습니다.</div>
          </div>
          <div style="margin:10px auto 0;max-width:560px;text-align:left;border:1px solid rgba(255,226,188,.14);border-radius:10px;background:rgba(8,8,12,.34);padding:10px 12px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:6px;">
              <label for="shhh-audio-volume" style="font-size:13px;color:var(--gold);font-weight:950;">게임 오디오</label>
              <span data-r="audiovalue" style="font-size:12px;color:#d8cbbd;font-weight:900;font-variant-numeric:tabular-nums;">100%</span>
            </div>
            <input id="shhh-audio-volume" data-i="audiovolume" type="range" min="0" max="100" step="5" value="100" style="width:100%;accent-color:#f0c040;"/>
            <div style="margin-top:5px;font-size:12px;color:var(--muted);line-height:1.4;">SFX와 긴장 앰비언스만 조절합니다. 마이크 입력과 볼륨 판정에는 영향을 주지 않습니다.</div>
          </div>
          <div style="margin:10px auto 0;max-width:560px;text-align:left;border:1px solid rgba(95,184,95,.18);border-radius:10px;background:rgba(8,16,10,.34);padding:10px 12px;">
            <div style="font-size:13px;color:#5fb85f;font-weight:950;margin-bottom:7px;">마이크 준비 체크</div>
            <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;font-size:12px;color:#d8cbbd;line-height:1.35;">
              <div class="shhh-pill" style="justify-content:flex-start;">헤드폰 착용</div>
              <div class="shhh-pill" style="justify-content:flex-start;">디스코드 소리 유입 방지</div>
              <div class="shhh-pill" style="justify-content:flex-start;">마이크 10-20cm 거리</div>
              <div class="shhh-pill" style="justify-content:flex-start;">평소 말소리로 캘리브레이션</div>
            </div>
          </div>
          <div class="shhh-actions">
            <button class="shhh-btn" data-b="mic">&#47560;&#51060;&#53356;&#47196; &#49884;&#51089;</button>
            <button class="shhh-btn secondary" data-b="demo">&#46356;&#47784; &#48372;&#44592;</button>
            <button class="shhh-btn secondary" data-b="fake">&#44032;&#51676; &#47560;&#51060;&#53356;&#47196; &#53580;&#49828;&#53944;</button>
          </div>
          <div class="shhh-error" data-r="micerr" role="status"></div>
          <div data-r="micnotice" style="display:none;margin-top:8px;color:#f0c040;font-size:13px;line-height:1.45;"></div>
        </section>
      </div>`);
    app.appendChild(screen);
    const errorBox = screen.querySelector('[data-r=micerr]') as HTMLElement;
    const micNotice = screen.querySelector('[data-r=micnotice]') as HTMLElement;
    const micSelect = screen.querySelector('[data-i=micdevice]') as HTMLSelectElement;
    const micHint = screen.querySelector('[data-r=michint]') as HTMLElement;
    const audioSlider = screen.querySelector('[data-i=audiovolume]') as HTMLInputElement;
    const audioValue = screen.querySelector('[data-r=audiovalue]') as HTMLElement;
    const setAudioUi = (volume: number) => {
      const pct = Math.round(rememberAudioVolume(volume) * 100);
      audioSlider.value = String(pct);
      audioValue.textContent = `${pct}%`;
    };
    setAudioUi(preferredAudioVolume());
    const refreshMicDevices = async () => {
      micHint.textContent = '마이크 장치를 확인하는 중...';
      try {
        const selected = preferredMicDeviceId();
        const devices = await listAudioInputDevices();
        micSelect.innerHTML =
          '<option value="">기본 마이크</option>' +
          devices
            .map((device) => `<option value="${escapeHtml(device.deviceId)}">${escapeHtml(device.label)}</option>`)
            .join('');
        micSelect.value = devices.some((device) => device.deviceId === selected) ? selected : '';
        micHint.textContent =
          devices.length > 0
            ? `${devices.length}개 입력 장치를 찾았습니다. 권한 허용 후에는 실제 장치명이 표시됩니다.`
            : '브라우저가 아직 장치 목록을 공개하지 않았습니다. 마이크 시작 후 기본 장치로 진행합니다.';
      } catch {
        micSelect.innerHTML = '<option value="">기본 마이크</option>';
        micHint.textContent = '장치 목록을 읽지 못했습니다. 기본 마이크로 진행할 수 있습니다.';
      }
    };
    const finish = (mic: MicSource) => {
      screen.remove();
      resolve(mic);
    };
    screen.querySelector('[data-b=refreshmic]')!.addEventListener('click', () => void refreshMicDevices());
    micSelect.addEventListener('change', () => rememberMicDeviceId(micSelect.value));
    audioSlider.addEventListener('input', () => setAudioUi(Number(audioSlider.value) / 100));
    screen.querySelector('[data-b=mic]')!.addEventListener('click', async () => {
      const deviceId = micSelect.value;
      const mic = new RealMic(deviceId);
      try {
        if (params.get('forcemicerror') === '1') throw new Error('forced smoke path');
        await mic.start();
        rememberMicDeviceId(deviceId);
        finish(mic);
      } catch (e) {
        if (deviceId) {
          try {
            const fallbackMic = new RealMic('');
            await fallbackMic.start();
            rememberMicDeviceId('');
            micNotice.style.display = 'block';
            micNotice.textContent = '저장된 마이크 장치가 응답하지 않아 기본 마이크로 전환했습니다. 다음 화면에서 입력 품질을 확인하세요.';
            await new Promise((r) => setTimeout(r, 800));
            finish(fallbackMic);
            return;
          } catch (fallbackError) {
            errorBox.style.display = 'block';
            errorBox.textContent = micStartFailureText(e, fallbackError);
            void refreshMicDevices();
            return;
          }
        }
        errorBox.style.display = 'block';
        errorBox.textContent = micStartFailureText(e);
        void refreshMicDevices();
      }
    });
    screen.querySelector('[data-b=demo]')!.addEventListener('click', () => {
      const next = new URLSearchParams(location.search);
      next.set('demo', '1');
      next.set('fakemic', '1');
      next.set('name', next.get('name') ?? 'Demo');
      location.search = next.toString();
    });
    screen.querySelector('[data-b=fake]')!.addEventListener('click', () => finish(new FakeMic(params.get('fakescript') ?? undefined)));
    void refreshMicDevices();
    if (useFakeMic) finish(new FakeMic(params.get('fakescript') ?? undefined));
  });
}

async function calibrationScreen(mic: RealMic): Promise<void> {
  while (true) {
    const screen = el(`
      <div class="shhh-screen" style="${calibBg}">
        <section class="shhh-panel">
          <h1 class="shhh-title" style="font-size:38px;">&#47560;&#51060;&#53356; &#52896;&#47532;&#48652;&#47112;&#51060;&#49496;</h1>
          <p data-r="msg" class="shhh-copy" style="font-size:18px;color:var(--text);">&#51456;&#48708; &#51473;...</p>
          <div class="shhh-meter"><span data-r="prog"></span></div>
          <div class="shhh-meter" style="height:10px;"><span data-r="lvl"></span></div>
          <div data-r="livehint" style="margin:6px auto 0;max-width:560px;text-align:left;color:#7ab0e0;font-size:12px;font-weight:900;">입력 레벨을 기다리는 중...</div>
          <div style="margin:14px auto 0;max-width:560px;text-align:left;border:1px solid rgba(255,226,188,.13);border-radius:10px;background:rgba(10,9,12,.52);padding:11px 12px;">
            <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;">
              <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
                <div class="shhh-ready-title">바닥 소음</div>
                <div data-r="floor" class="shhh-ready-copy">측정 전</div>
              </div>
              <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
                <div class="shhh-ready-title">말소리</div>
                <div data-r="speech" class="shhh-ready-copy">측정 전</div>
              </div>
              <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
                <div class="shhh-ready-title">입력 품질</div>
                <div data-r="quality" class="shhh-ready-copy">대기</div>
              </div>
            </div>
            <div data-r="advice" style="margin-top:8px;color:var(--muted);font-size:12px;line-height:1.45;">헤드셋 마이크를 쓰고, 디스코드 소리가 스피커로 새지 않게 해주세요.</div>
            <div data-r="fixes" style="display:none;margin-top:9px;border-top:1px solid rgba(255,255,255,.08);padding-top:8px;color:#ffd8d8;font-size:12px;line-height:1.45;">
              <b>재시도 전 확인</b><br/>
              1. 브라우저 입력 장치가 헤드셋 마이크인지 확인<br/>
              2. 스피커 대신 헤드폰 사용<br/>
              3. 조용한 3초에는 말하지 않기<br/>
              4. 말소리 3초에는 평소 대화처럼 계속 말하기
            </div>
          </div>
          <div data-r="retry" style="display:none;margin-top:16px;"><button class="shhh-btn">&#45796;&#49884; &#49884;&#46020;</button></div>
        </section>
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
      setLevel: (r) => {
        q('[data-r=lvl]').style.width = Math.min(100, r * 600) + '%';
        const hint = q('[data-r=livehint]');
        if (r < 0.006) {
          hint.textContent = '거의 무음입니다. 조용한 단계라면 좋고, 말하기 단계라면 마이크가 멀 수 있습니다.';
          hint.style.color = '#7ab0e0';
        } else if (r < 0.035) {
          hint.textContent = '작은 입력이 들어옵니다. 평소 말소리 단계에서는 조금 더 또렷하게 말해보세요.';
          hint.style.color = 'var(--gold)';
        } else {
          hint.textContent = '입력이 또렷하게 들어옵니다.';
          hint.style.color = '#5fb85f';
        }
      },
      setStats: (stats) => {
        if (stats.floor !== undefined) q('[data-r=floor]').textContent = stats.floor.toFixed(4);
        if (stats.speech !== undefined) q('[data-r=speech]').textContent = stats.speech.toFixed(4);
        if (stats.quality !== undefined) {
          const quality = q('[data-r=quality]');
          quality.textContent = stats.quality;
          quality.style.color = stats.ok === false ? 'var(--red)' : stats.ok ? '#5fb85f' : 'var(--gold)';
        }
        if (stats.advice !== undefined) q('[data-r=advice]').textContent = stats.advice;
        if (stats.step !== undefined) {
          const fixes = q('[data-r=fixes]');
          fixes.style.display = stats.step === 'fail' ? 'block' : 'none';
          q('[data-r=prog]').style.background =
            stats.step === 'fail' ? 'var(--red)' : stats.step === 'done' ? '#5fb85f' : 'var(--gold)';
        }
      },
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

export function preferredServer(): string {
  return activeServerOverride ?? params.get('server') ?? localStorage.getItem('shhh-server') ?? '';
}

function preferredPlayerName(fallback = ''): string {
  return params.get('name') ?? localStorage.getItem('shhh-player-name') ?? fallback;
}

function rememberPlayerName(name: string): void {
  const clean = name.trim().slice(0, 12);
  if (clean) localStorage.setItem('shhh-player-name', clean);
}

type ServerHealthView = {
  text: string;
  warn: boolean;
  raw: {
    rooms?: number;
    maxRooms?: number;
    roomCapacityUsed?: number;
    connectedPlayers?: number;
    totalPlayers?: number;
    reconnectingPlayers?: number;
    maxRoomIdleSec?: number;
    uptimeSec?: number;
    warnings?: string[];
    adminTokenEnabled?: boolean;
    telemetry?: { writable?: boolean; sessionCount?: number; latestSession?: { bytes?: number; mtime?: string } | null };
    build?: { version?: string; buildId?: string | null; node?: string; platform?: string; pid?: number };
    client?: {
      distExists?: boolean;
      indexExists?: boolean;
      distName?: string;
      indexBytes?: number;
      indexMtime?: string | null;
      assetFiles?: number;
      assetBytes?: number;
      pruned?: boolean;
      prune?: {
        beforeFiles?: number;
        beforeBytes?: number;
        afterFiles?: number;
        afterBytes?: number;
        removedFiles?: number;
        removedBytes?: number;
      } | null;
    };
  };
};

function telemetryHealthText(telemetry?: {
  writable?: boolean;
  sessionCount?: number;
  latestSession?: { bytes?: number; mtime?: string } | null;
}): string {
  const status = telemetry?.writable === false ? '쓰기 실패' : '정상 또는 미확인';
  const count = telemetry?.sessionCount ?? '?';
  const latest = telemetry?.latestSession
    ? `${telemetry.latestSession.mtime ?? '시간 미확인'} / ${telemetry.latestSession.bytes ?? '?'}B`
    : '최근 로그 없음';
  return `${status} · 로그 ${count}개 · ${latest}`;
}

function roomJoinFailureText(message: string, fromInvite = false): string {
  const clean = message.trim() || '참가 요청에 실패했습니다.';
  const tips: string[] = [];
  if (clean.includes('찾을 수') || clean.includes('만료')) {
    tips.push('방이 만료되었을 수 있습니다. 호스트가 새 방을 만들고 초대 링크를 다시 보내야 합니다.');
  }
  if (clean.includes('가득')) {
    tips.push('방이 가득 찼습니다. 호스트가 봇을 빼거나 비어 있는 새 방을 만들어야 합니다.');
  }
  if (clean.includes('서버') || clean.includes('연결') || clean.toLowerCase().includes('timeout')) {
    tips.push('모든 플레이어가 같은 온라인 서버 주소를 쓰는지 확인하세요.');
  }
  if (tips.length === 0) {
    tips.push('방 코드 4글자와 서버 주소를 다시 확인한 뒤 재시도하세요.');
  }
  return [`${fromInvite ? '초대 방 참가 실패' : '방 참가 실패'}: ${clean}`, ...tips.map((tip) => `- ${tip}`)].join('\n');
}

function micStartFailureText(error: unknown, fallbackError?: unknown): string {
  const first = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const second = fallbackError instanceof Error ? `${fallbackError.name}: ${fallbackError.message}` : fallbackError ? String(fallbackError) : '';
  const tips = [
    '브라우저 주소창의 마이크 권한을 허용하세요.',
    'Windows 입력 장치가 헤드셋 마이크인지 확인하세요.',
    '공개 배포 URL은 HTTPS여야 마이크 권한이 동작합니다.',
  ];
  return [
    '마이크 접근 실패: 권한과 입력 장치를 확인하세요.',
    '지금은 "가짜 마이크로 테스트"로 바로 입장할 수 있습니다.',
    ...tips.map((tip) => `- ${tip}`),
    `오류: ${first}${second ? ` / 기본 마이크도 실패: ${second}` : ''}`,
  ].join('\n');
}

async function serverHealthLine(net: NetClient): Promise<ServerHealthView> {
  const res = await fetch(net.apiUrl('/api/health'), { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const health = (await res.json()) as {
    ok?: boolean;
    rooms?: number;
    maxRooms?: number;
    roomCapacityUsed?: number;
    connectedPlayers?: number;
    totalPlayers?: number;
    reconnectingPlayers?: number;
    maxRoomIdleSec?: number;
    uptimeSec?: number;
    warnings?: string[];
    adminTokenEnabled?: boolean;
    telemetry?: { writable?: boolean; sessionCount?: number; latestSession?: { bytes?: number; mtime?: string } | null };
    build?: { version?: string; buildId?: string | null; node?: string; platform?: string; pid?: number };
    client?: {
      distExists?: boolean;
      indexExists?: boolean;
      distName?: string;
      indexBytes?: number;
      indexMtime?: string | null;
      assetFiles?: number;
      assetBytes?: number;
      pruned?: boolean;
      prune?: {
        beforeFiles?: number;
        beforeBytes?: number;
        afterFiles?: number;
        afterBytes?: number;
        removedFiles?: number;
        removedBytes?: number;
      } | null;
    };
  };
  if (!health.ok) throw new Error('health not ok');
  const uptime = Math.max(0, Math.floor(health.uptimeSec ?? 0));
  const idle = Math.max(0, Math.floor(health.maxRoomIdleSec ?? 0));
  const mm = Math.floor(uptime / 60);
  const ss = String(uptime % 60).padStart(2, '0');
  const roomCap = health.maxRooms ? `${health.rooms ?? 0}/${health.maxRooms}` : `${health.rooms ?? 0}`;
  const reconnecting = health.reconnectingPlayers ? ` · 복구대기 ${health.reconnectingPlayers}` : '';
  const capacity = Math.max(0, Math.min(1, health.roomCapacityUsed ?? 0));
  const warn = capacity >= 0.8;
  const capacityLabel = capacity >= 1 ? '서버 만원' : warn ? '방 용량 경고' : '서버 정상';
  return {
    text: `${capacityLabel} · 방 ${roomCap} · 접속 ${health.connectedPlayers ?? 0}/${health.totalPlayers ?? 0}${reconnecting} · idle ${idle}s · ${mm}:${ss}`,
    warn,
    raw: health,
  };
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard?.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function lobbyInviteText(net: NetClient, desktop: boolean, redacted = false): string {
  const srv = preferredServer();
  const code = redacted ? '****' : net.code;
  if (desktop) {
    return [
      `[SHHH!] 같이 하자! 서버: ${srv || '기본'} / 방 코드: ${code}`,
      '헤드폰 필수, 디스코드 켜고 들어와. 목소리 크기로 움직이는 잠입 코미디야.',
    ].join('\n');
  }
  const url = `${location.origin}${location.pathname}?join=${code}${srv ? `&server=${encodeURIComponent(srv)}` : ''}`;
  return [`[SHHH!] 같이 하자!`, url, '헤드폰 필수, 디스코드 켜고 입장. 목소리 크기로 움직이는 잠입 코미디야.'].join('\n');
}

function lobbyRunSheetText(net: NetClient, desktop: boolean, redacted = false): string {
  const map = getMap(net.mapId);
  const plan = operationPlanForMap(map.id);
  const humans = net.players.filter((p) => !p.bot).length;
  const bots = net.players.length - humans;
  const crew = bots > 0 ? `사람 ${humans}명 + 봇 ${bots}명` : `사람 ${humans}명`;
  return [
    '[SHHH!] 오늘 런 시트',
    '',
    lobbyInviteText(net, desktop, redacted),
    '',
    `[맵] ${map.name} · ${mapClipLabel(map.id)} · ${mapPitchLabel(map.id)}`,
    `[파티] ${crew}`,
    '',
    '[첫 20초 작전]',
    `- 오프닝: ${plan.opener}`,
    `- 책 담당: ${plan.bookRole}`,
    `- 지구본 담당: ${plan.globeRole}`,
    `- 사고 경보: ${plan.danger}`,
    '',
    '[출발 전 체크]',
    '- 헤드폰 필수: 스피커 소리가 마이크로 새면 가짜 소음이 됩니다.',
    '- Discord 음성 채널을 켜고, 게임 탭 포커스를 유지합니다.',
    '- 원본 음성은 전송하지 않고 볼륨 수치만 동기화합니다.',
    '- 웃음도 소음입니다. 웃으면 미스 쉿이 옵니다.',
  ].join('\n');
}

function setupMemoryHtml(): string {
  const savedName = preferredPlayerName('플레이어');
  const map = getMap(preferredMapId());
  const server = preferredServer() || '기본 서버';
  const audioPct = Math.round(preferredAudioVolume() * 100);
  const mic = preferredMicDeviceId() ? '선택 장치 저장됨' : '기본 마이크';
  return `
    <div style="margin:14px auto 0;max-width:560px;text-align:left;border:1px solid rgba(122,176,224,.18);border-radius:10px;background:rgba(8,12,18,.42);padding:10px 12px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:7px;">
        <div style="font-size:13px;color:#7ab0e0;font-weight:950;">최근 설정</div>
        <div style="font-size:11px;color:#b7a89a;font-weight:900;">반복 플레이용 자동 적용</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;">
        <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
          <div class="shhh-ready-title">이름</div>
          <div class="shhh-ready-copy">${escapeHtml(savedName)}</div>
        </div>
        <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
          <div class="shhh-ready-title">마지막 맵</div>
          <div class="shhh-ready-copy">${escapeHtml(map.name)}</div>
        </div>
        <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
          <div class="shhh-ready-title">서버</div>
          <div class="shhh-ready-copy">${escapeHtml(server)}</div>
        </div>
        <div class="shhh-ready-card good" style="min-height:auto;padding:8px 9px;">
          <div class="shhh-ready-title">오디오 / 마이크</div>
          <div class="shhh-ready-copy">${audioPct}% · ${escapeHtml(mic)}</div>
        </div>
      </div>
    </div>`;
}

async function roomScreen(net: NetClient): Promise<void> {
  const autoName = preferredPlayerName();
  let joinCodePrefill = '';
  let initialJoinError = '';
  if (demoMode) {
    const name = autoName || 'Demo';
    rememberPlayerName(name);
    await net.createRoom(name);
    const mapId = requestedMapId(preferredMapId('office'));
    rememberMapId(mapId);
    net.selectMap(mapId);
    return;
  }
  if (params.get('create') === '1') {
    const name = autoName || '\uD638\uC2A4\uD2B8';
    rememberPlayerName(name);
    await net.createRoom(name);
    const mapId = requestedMapId(preferredMapId());
    rememberMapId(mapId);
    net.selectMap(mapId);
    return;
  }
  if (params.get('join')) {
    const name = autoName || '\uAC8C\uC2A4\uD2B8';
    rememberPlayerName(name);
    joinCodePrefill = params.get('join')!.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    try {
      return await net.joinRoom(joinCodePrefill, name);
    } catch (error) {
      initialJoinError = roomJoinFailureText((error as Error).message, true);
    }
  }

  return new Promise((resolve) => {
    const screen = el(`
      <div class="shhh-screen" style="${lobbyBg}">
        <section class="shhh-panel">
          <h1 class="shhh-title" style="font-size:40px;">&#48169; &#47564;&#46308;&#44592; / &#52280;&#44032;</h1>
          ${
            bootConnectionWarning
              ? `<div data-r="bootwarn" style="margin:12px auto 0;max-width:560px;text-align:left;border:1px solid rgba(240,192,64,.32);border-radius:10px;background:rgba(70,48,16,.22);padding:10px 12px;color:#f4dfb6;font-size:13px;line-height:1.5;">
                  ${escapeHtml(bootConnectionWarning)}
                </div>`
              : ''
          }
          ${
            joinCodePrefill
              ? `<div style="margin:12px auto 0;max-width:560px;text-align:left;border:1px solid rgba(240,192,64,.28);border-radius:10px;background:rgba(70,48,16,.2);padding:10px 12px;color:#d8cbbd;font-size:13px;line-height:1.5;">
                  초대 링크로 들어왔지만 바로 참가하지 못했습니다. 서버와 방 코드를 확인한 뒤 다시 참가하거나 새 방을 만들 수 있습니다.
                </div>`
              : ''
          }
          ${setupMemoryHtml()}
          <div class="shhh-row">
            <input class="shhh-input" data-i="name" placeholder="&#51060;&#47492;" maxlength="12" value="${escapeHtml(autoName)}"/>
            <button class="shhh-btn" data-b="create">&#48169; &#47564;&#46308;&#44592;</button>
          </div>
          <div class="shhh-row">
            <input class="shhh-input" data-i="code" placeholder="4&#44544;&#51088; &#53076;&#46300;" maxlength="4" style="width:120px;text-transform:uppercase;" value="${escapeHtml(joinCodePrefill)}"/>
            <button class="shhh-btn secondary" data-b="join">&#52280;&#44032;</button>
          </div>
          <details class="shhh-details" ${preferredServer() || joinCodePrefill ? 'open' : ''}>
            <summary>&#50728;&#46972;&#51064; &#49436;&#48260; &#49444;&#51221;</summary>
            <div class="shhh-row">
              <input class="shhh-input" data-i="server" placeholder="&#50696;: shhh.up.railway.app" style="width:280px;" value="${escapeHtml(preferredServer())}"/>
              <button class="shhh-btn secondary" data-b="applysrv">&#51201;&#50857;</button>
              <button class="shhh-btn secondary" data-b="health">&#C0C1;&#D0DC; &#D655;&#C778;</button>
              <button class="shhh-btn secondary" data-b="diag">&#51652;&#45800; &#48373;&#49324;</button>
            </div>
            <div style="margin-top:4px;color:var(--muted);font-size:13px;">&#47784;&#46304; &#54540;&#47112;&#51060;&#50612;&#44032; &#44057;&#51008; &#49436;&#48260;&#50752; &#44057;&#51008; &#48169; &#53076;&#46300;&#47196; &#51217;&#49549;&#54644;&#50556; &#54633;&#45768;&#45796;.</div>
          </details>
          <div data-r="srv" style="margin-top:10px;color:var(--blue);font-size:13px;"></div>
          <div data-r="diag" style="margin-top:6px;color:#5fb85f;font-size:12px;min-height:16px;"></div>
          <div data-r="err" style="color:var(--red);font-size:14px;margin-top:12px;white-space:pre-line;"></div>
        </section>
      </div>`);
    app.appendChild(screen);
    const q = (s: string) => screen.querySelector(s) as HTMLElement;
    const createButton = q('[data-b=create]') as HTMLButtonElement;
    const joinButton = q('[data-b=join]') as HTMLButtonElement;
    const codeInput = q('[data-i=code]') as HTMLInputElement;
    const nameInput = q('[data-i=name]') as HTMLInputElement;
    const err = q('[data-r=err]');
    let roomRequestBusy = false;
    let healthPoll: number | null = null;
    let healthBusy = false;
    const cleanup = () => {
      if (healthPoll !== null) {
        window.clearInterval(healthPoll);
        healthPoll = null;
      }
      screen.remove();
    };
    const setBusy = (busy: boolean, label = '') => {
      roomRequestBusy = busy;
      createButton.disabled = busy;
      joinButton.disabled = busy;
      createButton.textContent = busy && label === 'create' ? '방 만드는 중...' : '방 만들기';
      joinButton.textContent = busy && label === 'join' ? '참가 중...' : '참가';
    };
    const setError = (message: string) => {
      err.textContent = message;
    };
    const name = () => (q('[data-i=name]') as HTMLInputElement).value.trim() || '\uD50C\uB808\uC774\uC5B4';
    q('[data-r=srv]').textContent = preferredServer() ? `\uD604\uC7AC \uC11C\uBC84: ${preferredServer()}` : '\uD604\uC7AC \uC11C\uBC84: \uAE30\uBCF8';
    if (initialJoinError) setError(initialJoinError);
    let lastHealth: ServerHealthView | null = null;
    const checkHealth = async () => {
      if (healthBusy || !screen.isConnected) return;
      healthBusy = true;
      const srv = q('[data-r=srv]');
      try {
        const health = await serverHealthLine(net);
        lastHealth = health;
        srv.textContent = health.text;
        srv.style.color = health.warn ? 'var(--gold)' : 'var(--blue)';
      } catch {
        srv.textContent = '서버 상태 확인 실패: 주소 또는 서버 실행 상태를 확인하세요.';
        srv.style.color = 'var(--red)';
      } finally {
        healthBusy = false;
      }
    };
    q('[data-b=health]').addEventListener('click', () => void checkHealth());
    q('[data-b=diag]').addEventListener('click', async () => {
      const health = lastHealth ?? (await serverHealthLine(net).catch(() => null));
      const server = preferredServer() || '기본';
      const raw = health?.raw;
      const text = [
        'SHHH 진단 정보',
        `서버: ${server}`,
        ...clientDiagnosticsLines(net),
        `상태: ${health?.text ?? '확인 실패'}`,
        `경고: ${raw?.warnings?.join(', ') || '없음'}`,
        `방: ${raw?.rooms ?? '?'} / ${raw?.maxRooms ?? '?'}`,
        `접속: ${raw?.connectedPlayers ?? '?'} / ${raw?.totalPlayers ?? '?'}`,
        `용량: ${Math.round((raw?.roomCapacityUsed ?? 0) * 100)}%`,
        `빌드: v${raw?.build?.version ?? '?'} / ${raw?.build?.buildId ?? 'local'} / ${raw?.build?.node ?? '?'}`,
        `클라이언트: dist=${raw?.client?.distExists ?? '?'} index=${raw?.client?.indexExists ?? '?'} name=${raw?.client?.distName ?? '?'} indexBytes=${raw?.client?.indexBytes ?? '?'} indexMtime=${raw?.client?.indexMtime ?? '?'} assets=${raw?.client?.assetFiles ?? '?'}/${raw?.client?.assetBytes ?? '?'}B pruned=${raw?.client?.pruned ?? '?'} removed=${raw?.client?.prune?.removedFiles ?? '?'}/${raw?.client?.prune?.removedBytes ?? '?'}B`,
        `텔레메트리: ${telemetryHealthText(raw?.telemetry)}`,
        `브라우저: ${navigator.userAgent}`,
        `URL: ${location.href}`,
      ].join('\n');
      const ok = await copyText(text);
      const diag = q('[data-r=diag]');
      diag.textContent = ok ? '진단 정보가 복사되었습니다.' : text;
      diag.style.color = ok ? '#5fb85f' : 'var(--gold)';
    });
    void checkHealth();
    healthPoll = window.setInterval(() => void checkHealth(), 10_000);
    q('[data-b=applysrv]').addEventListener('click', async () => {
      if (roomRequestBusy) return;
      const v = (q('[data-i=server]') as HTMLInputElement).value.trim();
      localStorage.setItem('shhh-server', v);
      try {
        await net.connect(v);
        activeServerOverride = v;
        bootConnectionWarning = '';
        const bootWarn = screen.querySelector('[data-r=bootwarn]') as HTMLElement | null;
        if (bootWarn) bootWarn.style.display = 'none';
        q('[data-r=srv]').textContent = v ? `\uD604\uC7AC \uC11C\uBC84: ${v} · \uC5F0\uACB0\uB428` : '\uD604\uC7AC \uC11C\uBC84: \uAE30\uBCF8 · \uC5F0\uACB0\uB428';
        q('[data-r=srv]').style.color = 'var(--blue)';
        void checkHealth();
      } catch {
        setError('\uC11C\uBC84 \uC5F0\uACB0 \uC2E4\uD328: \uC8FC\uC18C\uB97C \uD655\uC778\uD558\uC138\uC694.');
      }
    });
    const createRoomFromForm = async () => {
      if (roomRequestBusy) return;
      setError('');
      setBusy(true, 'create');
      try {
        const playerName = name();
        rememberPlayerName(playerName);
        await net.createRoom(playerName);
        const mapId = requestedMapId(preferredMapId());
        rememberMapId(mapId);
        net.selectMap(mapId);
        cleanup();
        resolve();
      } catch (e) {
        setError(`방 만들기 실패: ${(e as Error).message}`);
        setBusy(false);
      }
    };
    const joinRoomFromForm = async () => {
      if (roomRequestBusy) return;
      const code = codeInput.value.trim().toUpperCase().replace(/[^A-Z]/g, '');
      codeInput.value = code;
      if (code.length !== 4) {
        setError('방 코드는 영문 4글자입니다.');
        codeInput.focus();
        return;
      }
      setError('');
      setBusy(true, 'join');
      try {
        const playerName = name();
        rememberPlayerName(playerName);
        await net.joinRoom(code, playerName);
        cleanup();
        resolve();
      } catch (e) {
        setError(roomJoinFailureText((e as Error).message));
        setBusy(false);
      }
    };
    createButton.addEventListener('click', () => void createRoomFromForm());
    joinButton.addEventListener('click', () => void joinRoomFromForm());
    codeInput.addEventListener('input', () => {
      codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
      if (codeInput.value.length === 4) setError('');
    });
    nameInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') void createRoomFromForm();
    });
    codeInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') void joinRoomFromForm();
    });
  });
}

async function lobbyScreen(net: NetClient): Promise<void> {
  const streamMode = params.get('stream') === '1';
  const codeShown = streamMode ? '****' : net.code;
  let demoStarted = false;
  let startConfirmUntil = 0;
  return new Promise((resolve) => {
    const screen = el(`
      <div class="shhh-screen shhh-lobby-screen" style="${lobbyBg}">
        <section class="shhh-panel shhh-lobby-panel" data-r="lobbypanel">
          <div class="shhh-lobby-header">
            <div>
              <h1 class="shhh-title" style="font-size:38px;">&#45824;&#44592;&#49892;</h1>
              <div style="font-size:17px;color:var(--muted);margin-top:6px;">&#48169; &#53076;&#46300;:
                <b data-r="code" style="color:var(--gold);letter-spacing:4px;">${codeShown}</b>
                ${streamMode ? '<span style="font-size:12px;color:var(--muted);">(&#48169;&#49569; &#47784;&#46300;)</span>' : ''}
              </div>
            </div>
            <div data-r="list" class="shhh-lobby-player-list"></div>
          </div>

          <div data-r="readiness"></div>

          <div class="shhh-actions shhh-lobby-actions">
            <button class="shhh-btn secondary" data-b="ready">준비 완료</button>
            <button class="shhh-btn" data-b="start">&#44172;&#51076; &#49884;&#51089;</button>
            <button class="shhh-btn secondary" data-b="bot">&#48391; &#52628;&#44032;</button>
            <button class="shhh-btn secondary" data-b="invite">&#52488;&#45824; &#47553;&#53356; &#48373;&#49324;</button>
            <button class="shhh-btn secondary" data-b="runsheet">런 시트 복사</button>
          </div>
          <div data-r="startnote" style="height:18px;margin-top:7px;color:var(--muted);font-size:12px;font-weight:800;"></div>
          <div data-r="copied" style="color:#5fb85f;font-size:13px;min-height:18px;margin-top:5px;"></div>
          <div data-r="neterr" style="display:none;margin:7px auto 0;max-width:900px;border:1px solid rgba(224,80,80,.45);border-radius:8px;background:rgba(96,28,28,.24);padding:9px 12px;color:#ffd8d8;font-size:13px;line-height:1.5;">
            <span data-r="neterrtext"></span>
            <button class="shhh-btn secondary" data-b="newroom" style="font-size:12px;padding:5px 10px;margin-left:8px;">&#49352; &#48169; &#47564;&#46308;&#44592;</button>
          </div>

          <div class="shhh-lobby-grid">
            <div class="shhh-lobby-column">
              <div data-r="maps" style="text-align:left;"></div>
            </div>
            <div class="shhh-lobby-column">
              <div data-r="invitecard"></div>
              <div data-r="briefing"></div>
              <div class="shhh-lobby-preflight">
                <div style="font-size:13px;color:var(--gold);font-weight:900;margin-bottom:8px;">&#52636;&#48156; &#51204; &#52404;&#53356;</div>
                <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;color:var(--muted);font-size:12px;line-height:1.4;">
                  <div class="shhh-pill" style="justify-content:flex-start;">&#54756;&#46300;&#54256; &#54596;&#49688;: &#49828;&#54588;&#52964; &#47560;&#51060;&#53356; &#50976;&#51077; &#48169;&#51648;</div>
                  <div class="shhh-pill" style="justify-content:flex-start;">&#46356;&#49828;&#53076;&#46300; &#51020;&#49457; &#52292;&#45328; &#48337;&#54665;</div>
                  <div class="shhh-pill" style="justify-content:flex-start;">&#52285; &#54252;&#52964;&#49828; &#50976;&#51648;: WASD + &#47785;&#49548;&#47532;</div>
                  <div class="shhh-pill" style="justify-content:flex-start;">&#50896;&#48376; &#51020;&#49457; &#51204;&#49569; &#50630;&#51020;: &#48380;&#47492;&#47564; &#46041;&#44592;&#54868;</div>
                </div>
              </div>
            </div>
          </div>

          <div class="shhh-pill" style="margin-top:10px;">&#46356;&#49828;&#53076;&#46300; &#48337;&#54665; &middot; &#54756;&#46300;&#54256; &#54596;&#49688; &middot; &#47560;&#51060;&#53356;&#45716; &#54637;&#49345; &#50676;&#47548;</div>
        </section>
      </div>`);
    app.appendChild(screen);
    const q = (s: string) => screen.querySelector(s) as HTMLElement;
    const setLobbyNotice = (text: string, showButton = false) => {
      q('[data-r=neterr]').style.display = text ? 'block' : 'none';
      q('[data-r=neterrtext]').textContent = text;
      (q('[data-b=newroom]') as HTMLButtonElement).style.display = showButton ? 'inline-block' : 'none';
    };
    const updateCode = () => {
      q('[data-r=code]').textContent = streamMode ? '****' : net.code;
    };
    q('[data-b=invite]').addEventListener('click', () => {
      const isDesktop = params.get('desktop') === '1';
      const invite = lobbyInviteText(net, isDesktop);
      void copyText(invite).then((ok) => {
        q('[data-r=copied]').textContent = ok
          ? isDesktop
            ? '\uC11C\uBC84\uC640 \uBC29 \uCF54\uB4DC\uAC00 \uBCF5\uC0AC\uB410\uC2B5\uB2C8\uB2E4.'
            : '\uCD08\uB300 \uB9C1\uD06C\uAC00 \uBCF5\uC0AC\uB410\uC2B5\uB2C8\uB2E4.'
          : invite;
      });
    });
    q('[data-b=runsheet]').addEventListener('click', () => {
      const isDesktop = params.get('desktop') === '1';
      const sheet = lobbyRunSheetText(net, isDesktop, streamMode);
      void copyText(sheet).then((ok) => {
        q('[data-r=copied]').textContent = ok ? '런 시트가 복사됐습니다.' : sheet;
      });
    });
    const renderList = () => {
      q('[data-r=list]').innerHTML = net.players
        .map(
          (player) => {
            const ready = player.ready || player.bot;
            return `<div class="shhh-pill" style="margin:0;justify-content:space-between;gap:10px;width:100%;min-width:0;box-sizing:border-box;">
              <span>${player.bot ? '\uBD07' : '\uB9C8\uC774\uD06C'} ${escapeHtml(player.name)}${player.id === net.hostId ? ' <span style="color:var(--gold);">(\uD638\uC2A4\uD2B8)</span>' : ''}${player.id === net.selfId ? ' \u2190 \uB098' : ''}</span>
              <span style="font-size:11px;color:${ready ? '#5fb85f' : '#f0c040'};font-weight:950;">${ready ? '\uC900\uBE44' : '\uB300\uAE30'}</span>
            </div>`;
          },
        )
        .join('');
      q('[data-r=readiness]').innerHTML = lobbyReadinessHtml(net);
      q('[data-r=invitecard]').innerHTML = lobbyInviteCardHtml(net, streamMode);
      q('[data-r=briefing]').innerHTML = lobbyBriefingHtml(net);
      updateCode();
      const self = net.players.find((p) => p.id === net.selfId);
      const readyButton = q('[data-b=ready]') as HTMLButtonElement;
      readyButton.textContent = self?.ready ? '준비 취소' : '준비 완료';
      readyButton.classList.toggle('secondary', !!self?.ready);
      const start = q('[data-b=start]') as HTMLButtonElement;
      start.disabled = !net.isHost;
      const humans = net.players.filter((p) => !p.bot).length;
      const bots = net.players.length - humans;
      const readyHumans = net.players.filter((p) => !p.bot && p.ready).length;
      const allReady = humans > 0 && readyHumans === humans;
      const needsConfirm = net.isHost && (!allReady || (humans < 2 && bots === 0));
      if (!net.isHost) start.textContent = '호스트 대기 중';
      else start.textContent = needsConfirm && performance.now() < startConfirmUntil ? '그래도 시작' : '게임 시작';
      q('[data-r=startnote]').textContent = net.isHost
        ? allReady
          ? '전원 준비 완료. 헤드폰과 디스코드만 확인하고 출발하세요.'
          : humans >= 2 || bots > 0
            ? `준비 ${readyHumans}/${humans}. 시작은 가능하지만 출발 전 신호를 맞추면 더 안정적입니다.`
          : '혼자 스모크 테스트는 가능하지만, 폭소 검증은 친구 초대나 봇 추가 후 시작하세요.'
        : '호스트가 시작하면 바로 입장합니다.';
      (q('[data-b=bot]') as HTMLButtonElement).disabled = !net.isHost;
    };
    const renderMaps = () => {
      const humans = net.players.filter((p) => !p.bot).length;
      const bots = net.players.length - humans;
      q('[data-r=maps]').innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;">
          <div style="font-size:13px;color:var(--muted);font-weight:900;">맵 선택</div>
          <div style="font-size:11px;color:#b7a89a;font-weight:900;">재미 종류를 먼저 고르세요</div>
        </div>
        ${mapRecommendationHtml(net.mapId, humans, bots)}
        ${mapOperationCardHtml(net.mapId)}
        <div class="shhh-map-grid">
          ${mapCatalog
            .map((m) => {
              const active = m.id === net.mapId;
              const disabled = !net.isHost;
              const map = getMap(m.id);
              return `<button class="shhh-map-card" data-map="${m.id}" ${disabled ? 'disabled' : ''} style="border:1px solid ${active ? 'rgba(240,192,64,.82)' : 'rgba(255,255,255,.12)'};box-shadow:${active ? '0 0 0 1px rgba(240,192,64,.24) inset, 0 12px 30px rgba(240,192,64,.08)' : 'none'};">
                <div class="shhh-map-mini">${mapPreviewSvg(m.id)}</div>
                <div class="shhh-map-body">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                    <div style="font-weight:900;color:${active ? 'var(--gold)' : 'var(--text)'};">${escapeHtml(m.name)}</div>
                    ${active ? '<span style="font-size:11px;color:var(--gold);font-weight:900;">선택됨</span>' : ''}
                  </div>
                  <div style="font-size:12px;color:var(--muted);line-height:1.35;margin-top:3px;">${escapeHtml(m.tagline)}</div>
                  <div class="shhh-map-meta">
                    <span class="shhh-map-chip">${escapeHtml(mapAudienceLabel(m.id))}</span>
                    <span class="shhh-map-chip">&#52293; ${map.bookSpawns.length}</span>
                    <span class="shhh-map-chip">&#51648;&#44396;&#48376; 1</span>
                    <span class="shhh-map-chip">${escapeHtml(mapCarryLabel(m.id))}</span>
                    <span class="shhh-map-chip">&#50948;&#54744; ${mapRiskLabel(m.id)}</span>
                    <span class="shhh-map-chip">${escapeHtml(mapClipLabel(m.id))}</span>
                  </div>
                  <div style="font-size:12px;color:${active ? '#f6d889' : '#d8cbbd'};font-weight:800;line-height:1.35;margin-top:7px;">${escapeHtml(mapPitchLabel(m.id))}</div>
                  <div style="font-size:11px;color:${active ? '#f6d889' : 'var(--muted)'};margin-top:7px;">사고 포인트 · ${escapeHtml(mapIncidentLabel(m.id))}</div>
                </div>
              </button>`;
            })
            .join('')}
        </div>
        <div style="font-size:12px;color:var(--muted);margin-top:8px;">&#54840;&#49828;&#53944;&#47564; &#47196;&#48708;&#50640;&#49436; &#48320;&#44221;&#54624; &#49688; &#51080;&#49845;&#45768;&#45796;. &#49884;&#51089; &#54980;&#50640;&#45716; &#47605;&#51060; &#44256;&#51221;&#46121;&#45768;&#45796;.</div>`;
      q('[data-r=maps]').querySelectorAll<HTMLButtonElement>('[data-map]').forEach((button) => {
        button.addEventListener('click', () => {
          const mapId = button.dataset.map as MapId;
          rememberMapId(mapId);
          net.selectMap(mapId);
        });
      });
    };
    const maybeStartDemo = () => {
      if (!demoMode || demoStarted || !net.isHost) return;
      demoStarted = true;
      const mapId = requestedMapId(preferredMapId('office'));
      rememberMapId(mapId);
      net.selectMap(mapId);
      net.addBot();
      net.addBot();
      net.botsShout(true);
      net.start();
    };
    renderList();
    renderMaps();
    net.handlers.onLobby = () => {
      setLobbyNotice('');
      renderList();
      renderMaps();
      maybeStartDemo();
    };
    net.handlers.onConnection = (state) => {
      if (state === 'connected') setLobbyNotice('');
      else if (state === 'reconnecting') setLobbyNotice('서버 재접속 중입니다. 잠시만 기다리세요.');
      else setLobbyNotice('서버 연결이 끊겼습니다. 자동으로 다시 연결을 시도합니다.');
    };
    net.handlers.onError = (msg) => {
      const expired = msg.includes('방을 찾을 수 없습니다');
      setLobbyNotice(expired ? '방이 만료되었거나 서버에서 정리되었습니다. 새 방을 만들고 친구에게 다시 초대 링크를 보내세요.' : msg, expired);
    };
    net.handlers.onStarted = () => {
      screen.remove();
      resolve();
    };
    q('[data-b=start]').addEventListener('click', () => {
      if (!net.isHost) return;
      const humans = net.players.filter((p) => !p.bot).length;
      const bots = net.players.length - humans;
      const readyHumans = net.players.filter((p) => !p.bot && p.ready).length;
      const allReady = humans > 0 && readyHumans === humans;
      const needsConfirm = !allReady || (humans < 2 && bots === 0);
      const now = performance.now();
      if (needsConfirm && now > startConfirmUntil) {
        startConfirmUntil = now + 4500;
        const reason =
          humans < 2 && bots === 0
            ? '혼자 시작하면 스모크 테스트만 가능합니다. 한 번 더 누르면 그대로 시작합니다.'
            : `아직 준비 ${readyHumans}/${humans}입니다. 한 번 더 누르면 그대로 시작합니다.`;
        q('[data-r=startnote]').textContent = reason;
        (q('[data-b=start]') as HTMLButtonElement).textContent = '그래도 시작';
        window.setTimeout(() => {
          if (performance.now() > startConfirmUntil) renderList();
        }, 4600);
        return;
      }
      net.start();
    });
    q('[data-b=ready]').addEventListener('click', () => {
      const self = net.players.find((p) => p.id === net.selfId);
      net.setReady(!self?.ready);
    });
    q('[data-b=bot]').addEventListener('click', () => net.addBot());
    q('[data-b=newroom]').addEventListener('click', async () => {
      try {
        await net.connect(preferredServer());
        await net.createRoom('호스트');
        setLobbyNotice('');
        renderList();
        renderMaps();
      } catch (e) {
        setLobbyNotice(String((e as Error).message), true);
      }
    });
    maybeStartDemo();
    if (params.get('autostart') === '1' && net.isHost) net.start();
    if (params.get('expireui') === '1') {
      window.setTimeout(() => net.handlers.onError?.('방을 찾을 수 없습니다: TEST'), 400);
    }
  });
}

async function boot(): Promise<void> {
  if (params.get('summary') === '1') {
    showSummaryPreview();
    return;
  }
  const mic = await titleScreen();
  if (mic instanceof RealMic) await calibrationScreen(mic);

  const net = new NetClient();
  const requestedServer = preferredServer();
  try {
    await net.connect(requestedServer);
  } catch (error) {
    if (!requestedServer) throw error;
    activeServerOverride = '';
    bootConnectionWarning = `온라인 서버 "${requestedServer}"에 연결하지 못해 이 PC의 로컬 서버로 전환했습니다. 친구와 인터넷으로 하려면 온라인 서버 설정에 같은 서버 주소를 다시 입력하세요.`;
    await net.connect('');
  }
  await roomScreen(net);

  while (true) {
    if (net.phase === 'lobby') await lobbyScreen(net);

    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;';
    app.appendChild(canvas);
    const loading = sceneLoadingScreen();
    app.appendChild(loading);
    let scene: GameScene;
    try {
      const loadMsg = loading.querySelector('[data-r=loadmsg]') as HTMLElement | null;
      const loadDetail = loading.querySelector('[data-r=loaddetail]') as HTMLElement | null;
      scene = await GameScene.create(app, mic, net, canvas, (message, detail) => {
        if (loadMsg) loadMsg.textContent = message;
        if (loadDetail && detail) loadDetail.textContent = detail;
      });
    } finally {
      loading.remove();
    }
    if (mic instanceof RealMic) {
      scene.panel.onRecalibrate = () => void calibrationScreen(mic);
    }
    const backToLobby = new Promise<void>((resolve) => {
      scene.onBackToLobby = resolve;
    });
    scene.start();
    await backToLobby;
    scene.stop();
    canvas.remove();
  }
}

boot().catch((err) => fatalScreen(err));

function showSummaryPreview(): void {
  const summary: EndSummary = {
    sessionId: 'PREVIEW',
    score: 1280,
    arrests: 3,
    spikeTimesSec: [18.2, 44.8, 91.1, 132.4],
    spikesPer10Min: 5.7,
    durationSec: 300,
    reason: 'globe-banked',
    vSeries: [0.08, 0.22, 0.35, 0.18, 0.74, 0.92, 0.41, 0.3, 0.81, 0.58, 0.22, 0.9],
    vSeriesHz: 2,
    awards: [
      { emoji: 'MVP', title: 'MVP 도둑', playerId: 'a', playerName: 'Host', detail: '760점 획득' },
      { emoji: 'LOUD', title: '소음기계', playerId: 'b', playerName: 'Guest', detail: '평균 볼륨 72%' },
      { emoji: 'GASP', title: '간발의 차이', playerId: 'a', playerName: 'Host', detail: '2번 아슬아슬' },
    ],
    clipMoments: [
      { tSec: 12.4, label: '심야 도서관: 첫 책 반납 성공' },
      { tSec: 31.2, label: '앵무새가 Guest의 말을 폭로' },
      { tSec: 64.7, label: 'Host 위험 반납 x4!' },
      { tSec: 102.1, label: '지구본 대참사 (범인: Guest)' },
      { tSec: 155.3, label: '집단 웃음 스파이크' },
      { tSec: 231.8, label: '황금 지구본 반출 성공!' },
    ],
  };
  const end = new EndScreen();
  end.onSurveySubmit = () => true;
  end.show(
    app,
    summary,
    true,
    () => undefined,
    (id) => (id === 'a' ? '#7ab0e0' : '#e0a03c'),
    '/api/sessions/PREVIEW',
    () => undefined,
  );
}
