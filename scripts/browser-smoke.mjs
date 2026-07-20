// Browser smoke test against the built single-process server.
// Uses Chrome DevTools Protocol directly (no extra test dependency): screenshots + JS error checks.
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tmp', 'browser-smoke');
mkdirSync(outDir, { recursive: true });
const baseUrl = (process.env.SMOKE_BASE_URL ?? 'http://localhost:8787').replace(/[/]$/, '');
const targetFilter = new Set(
  (process.env.SMOKE_TARGETS ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean),
);

const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

const chrome = chromeCandidates.find((p) => existsSync(p));
if (!chrome) {
  console.error('Chrome executable not found. Set CHROME_PATH to run browser smoke.');
  process.exit(1);
}

const mapAssetAssertion = (mapId, minDecor) => `(() => {
  const assets = window.__r3d?.assetDebugState?.();
  const rect = (selector) => {
    const box = document.querySelector(selector)?.getBoundingClientRect();
    return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height } : null;
  };
  const overlaps = (a, b) => !!a && !!b && a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0
    && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const clipCues = rect('[data-hud-role="clip-cues"]');
  const objective = rect('[data-hud-role="objective"]');
  return {
    ok: assets?.mapId === '${mapId}'
      && assets?.mapDecorExpected >= ${minDecor}
      && assets?.mapDecorCount === assets?.mapDecorExpected
      && assets?.truckModel === true
      && !overlaps(clipCues, objective),
    assets,
    clipCues,
    objective,
  };
})()`;

const targets = [
  {
    name: 'summary',
    url: `${baseUrl}/?summary=1`,
    minBytes: 60_000,
    texts: [
      '\uACB0\uACFC \uC694\uC57D \uBCF5\uC0AC',
      '\uACF5\uC720 \uBB38\uAD6C \uBCF5\uC0AC',
      '다음 판 플랜 복사',
      '클립 리포트',
      '쇼츠 컷 리스트 복사',
      '업로드 패키지 복사',
      '실험 판정 근거',
      '웃음 스파이크',
      '빠른 선택',
      '없었음',
      '\uB2E4\uC74C \uD310 \uCD94\uCC9C',
      '\uB2E4\uC74C \uD310 \uCCB4\uD06C',
      '\uC138\uC158 \uB85C\uADF8 \uB2E4\uC6B4\uB85C\uB4DC',
      '\uC7AC\uC2DC\uC791 \uC900\uBE44',
      '\uB9F5 \uBC14\uAFB8\uAE30',
      '\uAC19\uC740 \uBC29',
      '\uC790\uB3D9 \uC785\uC7A5',
      'GO \uC2E0\uD638',
      '\uC81C\uCD9C \uC644\uB8CC',
    ],
    afterWaitEval: "document.querySelector('[data-fun=\"5\"]')?.click()",
    afterWaitSleepMs: 250,
  },
  {
    name: 'game',
    waitMs: 17_000,
    assertEval: `(() => {
      const state = window.__r3d?.animationDebugState?.();
      const assets = window.__r3d?.assetDebugState?.();
      const rect = (selector) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height } : null;
      };
      const voice = rect('[data-hud-role="voice"]');
      const rail = rect('[data-hud-role="left-rail"]');
      const objective = rect('[data-hud-role="objective"]');
      const ok = state?.modelCharacters >= 1
        && state?.walkRigs >= 1
        && state?.maxPhaseError < 0.0001
        && assets?.mapId === 'office'
        && assets?.mapDecorExpected >= 10
        && assets?.mapDecorCount === assets?.mapDecorExpected
        && assets?.truckModel === true
        && !/그레이박스|greybox|prototype/i.test(document.title)
        && voice?.height < 150
        && voice?.bottom < 165
        && rail?.left < 40
        && rail?.width <= 340
        && objective?.width <= 270
        && objective?.height < 390;
      return { ok, state, assets, voice, rail, objective };
    })()`,
    url: `${baseUrl}/?demo=1&map=office&name=Smoke`,
    minBytes: 220_000,
    texts: ['현재 목표', '작전 페이스', '다음 목적지', '작전 레이더', '반출 진행', '목소리 코치', '첫 플레이 체크', '1. 책 줍기', '가까운 책', 'C 클립마크', 'RTT', 'loss', 'snap'],
  },
  {
    name: 'game-compact',
    viewport: { width: 1024, height: 768 },
    waitMs: 17_000,
    url: `${baseUrl}/?demo=1&map=office&name=CompactSmoke`,
    minBytes: 150_000,
    texts: ['현재 목표', '첫 플레이 체크', '작전 레이더', 'CompactSmoke'],
    assertEval: `(() => {
      const rect = (selector) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height } : null;
      };
      const overlaps = (a, b) => !!a && !!b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      const voice = rect('[data-hud-role="voice"]');
      const rail = rect('[data-hud-role="left-rail"]');
      const rage = rect('[data-hud-role="rage"]');
      const party = rect('[data-hud-role="voice-party"]');
      const controls = rect('[data-hud-role="controls"]');
      const objective = rect('[data-hud-role="objective"]');
      const ok = [voice, rail, rage, party, controls, objective].every(Boolean)
        && !overlaps(rail, voice)
        && !overlaps(voice, rage)
        && !overlaps(party, controls)
        && !overlaps(controls, objective)
        && controls.width < 430
        && controls.bottom <= innerHeight - 8
        && objective.right <= innerWidth - 8;
      return { ok, voice, rail, rage, party, controls, objective, viewport: { width: innerWidth, height: innerHeight } };
    })()`,
  },
  {
    name: 'assets-library',
    url: `${baseUrl}/?demo=1&map=library&name=LibraryAssets`,
    waitMs: 8_000,
    minBytes: 170_000,
    assertEval: mapAssetAssertion('library', 12),
  },
  {
    name: 'assets-archive',
    url: `${baseUrl}/?demo=1&map=archive&name=ArchiveAssets`,
    waitMs: 8_000,
    minBytes: 170_000,
    assertEval: mapAssetAssertion('archive', 13),
  },
  {
    name: 'assets-warehouse',
    url: `${baseUrl}/?demo=1&map=warehouse&name=WarehouseAssets`,
    waitMs: 8_000,
    minBytes: 170_000,
    assertEval: mapAssetAssertion('warehouse', 15),
  },
  {
    name: 'room-health',
    url: `${baseUrl}/?fakemic=1&name=SmokeRoom`,
    minBytes: 110_000,
    texts: ['서버 정상', '진단 복사', 'SHHH 진단 정보', '클라이언트: dist=', '빌드: v'],
    afterWaitEval: "document.querySelector('details.shhh-details')?.setAttribute('open', ''); document.querySelector('[data-b=diag]')?.click()",
  },
  {
    name: 'room-persistence',
    url: `${baseUrl}/?fakemic=1`,
    minBytes: 125_000,
    afterNavigateEval: `
      if (!sessionStorage.getItem('shhhPersistSmoke')) {
        localStorage.setItem('shhh-player-name', 'PersistedSmoke');
        localStorage.setItem('shhh-map-id', 'warehouse');
        sessionStorage.setItem('shhhPersistSmoke', '1');
        location.reload();
      }
    `,
    afterWaitEval: "document.querySelector('[data-b=create]')?.click()",
    afterWaitSleepMs: 1200,
    texts: ['배송 창고', 'PersistedSmo'],
    assertEval: `
      (() => {
        const text = document.body.innerText;
        const lobbyName = [...document.querySelectorAll('[data-r=list] .shhh-pill')].some((el) => el.textContent.includes('PersistedSmo'));
        const selected = [...document.querySelectorAll('[data-map]')].some((el) => el.dataset.map === 'warehouse' && el.textContent.includes('선택됨'));
        const inGame = text.includes('PersistedSmo') && text.includes('현재 목표 · 배송 창고');
        return (lobbyName && selected) || inGame;
      })()
    `,
  },
  {
    name: 'mic-error',
    url: `${baseUrl}/?forcemicerror=1`,
    minBytes: 55_000,
    texts: ['\uB9C8\uC774\uD06C \uC7A5\uCE58', '\uAC8C\uC784 \uC624\uB514\uC624', '마이크 준비 체크', '헤드폰 착용', '평소 말소리로 캘리브레이션', '\uC0C8\uB85C\uACE0\uCE68', '\uB9C8\uC774\uD06C \uC811\uADFC \uC2E4\uD328', '\uAC00\uC9DC \uB9C8\uC774\uD06C\uB85C \uD14C\uC2A4\uD2B8'],
    afterWaitEval: "document.querySelector('[data-b=mic]')?.click()",
  },
  {
    name: 'focus-warning',
    url: `${baseUrl}/?demo=1&map=office&name=FocusSmoke`,
    minBytes: 220_000,
    texts: ['\uCC3D \uD3EC\uCEE4\uC2A4\uAC00 \uD544\uC694\uD569\uB2C8\uB2E4'],
    afterWaitEval: "window.dispatchEvent(new Event('blur'))",
  },
  {
    name: 'lobby-preflight',
    url: `${baseUrl}/?fakemic=1&create=1&name=SmokeLobby`,
    minBytes: 130_000,
    texts: ['\uC138\uC158 \uC900\uBE44\uB3C4', 'READY', '\uC900\uBE44 \uC644\uB8CC', '\uCD08\uB300 \uD328\uD0B7', '전송 문구 미리보기', '친구 준비물', '런 시트 복사', '초대, 맵, 첫 20초 작전', '\uB7F0 \uBE0C\uB9AC\uD551', '첫 20초 작전', '책 담당', '지구본 담당', '\uC804\uC6D0 \uC900\uBE44 \uC644\uB8CC', '\uCD9C\uBC1C \uC804 \uCCB4\uD06C', '\uC0AC\uACE0 \uD3EC\uC778\uD2B8', '추천 맵', '재미 종류를 먼저 고르세요', '선택 맵 작전', '추격 클립', '방송 추천', '운반 Mid'],
    afterWaitEval: "document.querySelector('[data-b=ready]')?.click()",
    afterWaitSleepMs: 500,
    assertEval: `(() => {
      const text = document.body.innerText;
      const screen = document.querySelector('.shhh-lobby-screen');
      const panel = document.querySelector('[data-r="lobbypanel"]')?.getBoundingClientRect();
      const start = document.querySelector('[data-b="start"]')?.getBoundingClientRect();
      const firstMap = document.querySelector('[data-map]')?.getBoundingClientRect();
      const overflow = screen ? getComputedStyle(screen).overflowY : '';
      return text.includes('\uC900\uBE44 \uCDE8\uC18C')
        && text.includes('READY 1/1')
        && overflow === 'auto'
        && panel?.top >= 8
        && panel?.width >= 1000
        && start?.bottom < innerHeight
        && firstMap?.top < innerHeight
        && screen.scrollWidth <= screen.clientWidth + 1;
    })()`,
  },
  {
    name: 'lobby-compact',
    viewport: { width: 1024, height: 768 },
    url: `${baseUrl}/?fakemic=1&create=1&name=CompactLobby`,
    minBytes: 95_000,
    texts: ['대기실', '게임 시작', '맵 선택', '추천 맵', '초대 패킷'],
    assertEval: `(() => {
      const screen = document.querySelector('.shhh-lobby-screen');
      const panel = document.querySelector('[data-r="lobbypanel"]')?.getBoundingClientRect();
      const start = document.querySelector('[data-b="start"]')?.getBoundingClientRect();
      const firstMap = document.querySelector('[data-map]')?.getBoundingClientRect();
      const ok = !!screen
        && getComputedStyle(screen).overflowY === 'auto'
        && screen.scrollWidth <= screen.clientWidth + 1
        && panel?.left >= 0
        && panel?.right <= innerWidth
        && start?.top >= 0
        && start?.bottom < innerHeight
        && firstMap?.top >= 0
        && firstMap?.top < innerHeight;
      return { ok, panel, start, firstMap, viewport: { width: innerWidth, height: innerHeight }, scrollWidth: screen?.scrollWidth, clientWidth: screen?.clientWidth };
    })()`,
  },
  {
    name: 'lobby-start-confirm',
    url: `${baseUrl}/?fakemic=1&create=1&name=StartConfirm`,
    minBytes: 130_000,
    texts: ['한 번 더 누르면 그대로 시작합니다', '그래도 시작', '혼자 시작하면 스모크 테스트만 가능합니다'],
    afterWaitEval: "document.querySelector('[data-b=start]')?.click()",
    afterWaitSleepMs: 300,
    assertEval: "document.body.innerText.includes('대기실') && document.querySelector('[data-b=start]')?.textContent.includes('그래도 시작')",
  },
  {
    name: 'lobby-expired-recovery',
    url: `${baseUrl}/?fakemic=1&create=1&name=ExpiredSmoke&expireui=1`,
    minBytes: 130_000,
    texts: ['\uC138\uC158 \uC900\uBE44\uB3C4', '\uCD08\uB300 \uB9C1\uD06C \uBCF5\uC0AC'],
    afterWaitEval: `
      window.__oldRoomCode = document.querySelector('[data-r=code]')?.innerText ?? '';
      document.querySelector('[data-b=newroom]')?.click();
    `,
    afterWaitSleepMs: 1000,
    assertEval: `
      (() => {
        const code = document.querySelector('[data-r=code]')?.innerText ?? '';
        const notice = document.querySelector('[data-r=neterr]');
        return code.length === 4 && code !== window.__oldRoomCode && notice?.style.display === 'none';
      })()
    `,
  },
  {
    name: 'invite-join-recovery',
    url: `${baseUrl}/?fakemic=1&join=TEST&name=InviteSmoke`,
    minBytes: 120_000,
    texts: ['초대 링크로 들어왔지만', '초대 방 참가 실패', '최근 설정', '마지막 맵', '방 만들기', '참가', 'TEST'],
    assertEval: `
      (() => {
        const code = document.querySelector('[data-i=code]')?.value ?? '';
        const detailsOpen = !!document.querySelector('details.shhh-details[open]');
        return code === 'TEST' && detailsOpen;
      })()
    `,
  },
  {
    name: 'game-2d',
    url: `${baseUrl}/?demo=1&map=office&name=Smoke2D&2d=1`,
    minBytes: 80_000,
    texts: ['현재 목표', '작전 페이스', '다음 목적지', '작전 레이더', '반출 진행', '목소리 코치', '첫 플레이 체크', '1. 책 줍기', '가까운 책', 'C 클립마크', 'RTT', 'loss', 'snap'],
  },
  {
    name: 'help-overlay',
    url: `${baseUrl}/?demo=1&map=office&name=HelpSmoke&2d=1`,
    minBytes: 90_000,
    texts: ['빠른 도움말', 'H를 다시 누르면 닫힙니다', '목소리 = 추진력', '책 미끼', '지구본'],
    afterWaitEval: "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', code: 'KeyH', bubbles: true }))",
    afterWaitSleepMs: 300,
  },
  {
    name: 'session-menu',
    url: `${baseUrl}/?demo=1&map=office&name=MenuSmoke&2d=1`,
    minBytes: 95_000,
    texts: ['세션 메뉴', '초대 문구 복사', '진단 복사', '현재 상태', '세션 품질', '빠른 조작', '게임 설정', '전체화면 켜기', '게임 오디오', 'C 클립마크', '지금 할 일', '맵 작전 요약', '타이틀로 나가기', 'RTT', 'loss', 'snap', '멀티플레이는 일시정지되지 않습니다'],
    afterWaitEval: "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))",
    afterWaitSleepMs: 300,
  },
  {
    name: 'stream-session-menu',
    url: `${baseUrl}/?demo=1&map=office&name=StreamMenu&stream=1&2d=1`,
    minBytes: 95_000,
    texts: ['세션 메뉴', '방송 모드', '방 코드', '****', '초대 숨김 확인', '초대 URL 숨김'],
    afterWaitEval: "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))",
    afterWaitSleepMs: 300,
    assertEval: `!document.body.innerText.includes('join=') && !document.body.innerText.match(/방 코드:\\s*[A-Z]{4}/)`,
  },
  {
    name: 'debug-panel',
    url: `${baseUrl}/?demo=1&map=office&name=DebugSmoke&2d=1`,
    minBytes: 90_000,
    texts: ['\uD29C\uB2DD \uD328\uB110', '\uAC8C\uC784 \uC624\uB514\uC624', '\uBD07 \uCD94\uAC00', '\uBD07 \uC804\uC6D0 \uACE0\uD568', '\uC9C4\uB2E8 \uBCF5\uC0AC'],
    afterWaitEval: "window.dispatchEvent(new KeyboardEvent('keydown', { key: '`', code: 'Backquote', bubbles: true }))",
  },
  {
    name: 'game-fallback',
    url: `${baseUrl}/?demo=1&map=office&name=Fallback&force2dfallback=1`,
    minBytes: 80_000,
    text: '현재 목표',
    allowWarnings: ['Forced 3D fallback smoke path'],
  },
  {
    name: 'voice-danger',
    url: `${baseUrl}/?fakemic=1&create=1&name=DangerSmoke&autostart=1&2d=1`,
    minBytes: 90_000,
    texts: ['내 목소리가 미스 쉿에게 닿음'],
    afterNavigateWaitMs: 2500,
    afterNavigateEval: `
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true }));
    `,
    allowWarnings: ['WebSocket'],
  },
  {
    name: 'server-fallback',
    url: `${baseUrl}/?fakemic=1&server=127.0.0.1:9`,
    minBytes: 110_000,
    texts: ['방 만들기 / 참가', '로컬 서버로 전환했습니다', '기본 서버', '온라인 서버 설정', '서버 정상'],
    assertEval: `
      (() => {
        const text = document.body.innerText;
        return text.includes('로컬 서버로 전환했습니다') && document.querySelector('[data-i=server]')?.value === '';
      })()
    `,
    allowWarnings: ['WebSocket', 'ERR_CONNECTION_REFUSED', '127.0.0.1:9'],
  },
];

async function main() {
  const selectedTargets = targetFilter.size > 0 ? targets.filter((target) => targetFilter.has(target.name)) : targets;
  if (targetFilter.size > 0 && selectedTargets.length !== targetFilter.size) {
    const known = new Set(targets.map((target) => target.name));
    const unknown = [...targetFilter].filter((name) => !known.has(name));
    throw new Error(`Unknown browser smoke target(s): ${unknown.join(', ')}`);
  }
  for (let i = 0; i < selectedTargets.length; i++) {
    await runTarget(selectedTargets[i], 9330 + i);
  }
  if (targetFilter.size === 0) {
    await runLateJoinRunningSmoke(9330 + targets.length);
    await runLateJoinEndedSmoke(9331 + targets.length);
    await runHostPromotionEndScreenSmoke(9332 + targets.length);
  }
  console.log(`Browser smoke OK (${outDir})`);
}

async function runTarget(target, port) {
  const profile = join(outDir, `profile-${target.name}`);
  const shot = join(outDir, `${target.name}.png`);
  const viewport = target.viewport ?? { width: 1280, height: 900 };
  await rm(profile, { recursive: true, force: true });
  await rm(shot, { force: true });

  const chromeProc = spawn(
    chrome,
    [
      '--headless=new',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${profile}`,
      `--window-size=${viewport.width},${viewport.height}`,
      `--remote-debugging-port=${port}`,
      'about:blank',
    ],
    { cwd: root, stdio: 'ignore' },
  );

  const errors = [];
  let cdp = null;
  try {
    const browserWsUrl = await waitForBrowserWs(port);
    cdp = await Cdp.connect(browserWsUrl);
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    cdp.onMessage((msg) => collectRuntimeErrors(msg, sessionId, errors, target.allowWarnings ?? []));

    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Log.enable', {}, sessionId);
    await cdp.send('Network.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url: target.url }, sessionId);
    if (target.afterNavigateWaitMs) await sleep(target.afterNavigateWaitMs);
    if (target.afterNavigateEval) {
      await cdp.send('Runtime.evaluate', { expression: target.afterNavigateEval, returnByValue: true }, sessionId);
    }
    if (target.earlyTexts) {
      await sleep(target.earlyWaitMs ?? 1200);
      for (const text of target.earlyTexts) {
        const expr = `document.body && document.body.innerText.includes(${JSON.stringify(text)})`;
        const result = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true }, sessionId);
        if (!result.result?.value) errors.push(`Missing expected early text: ${text}`);
      }
    }
    await sleep(target.waitMs ?? 8500);
    if (target.afterWaitEval) {
      await cdp.send('Runtime.evaluate', { expression: target.afterWaitEval, returnByValue: true }, sessionId);
      await sleep(target.afterWaitSleepMs ?? 300);
    }

    const pageTextResult = await cdp.send('Runtime.evaluate', { expression: 'document.body?.innerText ?? ""', returnByValue: true }, sessionId);
    const pageText = String(pageTextResult.result?.value ?? '');
    writeFileSync(join(outDir, `${target.name}.txt`), pageText);

    for (const text of target.texts ?? (target.text ? [target.text] : [])) {
      const expr = `document.body && document.body.innerText.includes(${JSON.stringify(text)})`;
      const result = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true }, sessionId);
      if (!result.result?.value) errors.push(`Missing expected text: ${text}`);
    }
    if (target.assertEval) {
      const result = await cdp.send('Runtime.evaluate', { expression: target.assertEval, returnByValue: true }, sessionId);
      const value = result.result?.value;
      const passed = value && typeof value === 'object' && 'ok' in value ? value.ok : value;
      if (!passed) errors.push(`Custom assertion failed for ${target.name}: ${JSON.stringify(value)}`);
    }

    const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId);
    writeFileSync(shot, Buffer.from(screenshot.data, 'base64'));
    const bytes = statSync(shot).size;
    if (bytes < target.minBytes) errors.push(`Screenshot is suspiciously small: ${bytes} bytes`);

    if (errors.length) {
      console.error(`Browser smoke failed for ${target.name}:`);
      for (const e of errors) console.error(`- ${e}`);
      process.exitCode = 1;
    } else {
      console.log(`${target.name}: ${bytes} bytes`);
    }
  } finally {
    try {
      await cdp?.send('Browser.close');
    } catch {
      // process cleanup below is the fallback
    }
    chromeProc.kill();
    await sleep(150);
  }

  if (process.exitCode) process.exit(process.exitCode);
}

async function runLateJoinRunningSmoke(port) {
  const name = 'late-join-running';
  const profile = join(outDir, `profile-${name}`);
  const shot = join(outDir, `${name}.png`);
  await rm(profile, { recursive: true, force: true });
  await rm(shot, { force: true });

  const host = new WsSmokeClient(wsUrl());
  const chromeProc = launchChrome(profile, port);
  const errors = [];
  let cdp = null;
  try {
    await host.open();
    host.send({ t: 'create', name: 'SmokeHost', clientId: `smoke-running-host-${Date.now()}` });
    await host.waitFor((m) => m.t === 'joined');
    host.send({ t: 'addBot' });
    host.send({ t: 'addBot' });
    host.send({ t: 'addBot' });
    await host.waitFor((m) => m.t === 'lobby' && m.players?.length === 4 && m.players.filter((p) => p.bot).length === 3);
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'started');

    const { cdp: connected, sessionId } = await attachPage(port, `${baseUrl}/?fakemic=1&join=${host.code}&name=LateRun&2d=1`, errors);
    cdp = connected;
    await waitForEval(
      cdp,
      sessionId,
      `!!document.querySelector('canvas') && document.body.innerText.includes('\\uD604\\uC7AC \\uBAA9\\uD45C') && document.body.innerText.includes('LateRun')`,
      10_000,
      'late joiner replaces a bot and enters running game',
    );

    const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId);
    writeFileSync(shot, Buffer.from(screenshot.data, 'base64'));
    const bytes = statSync(shot).size;
    if (bytes < 80_000) errors.push(`Screenshot is suspiciously small: ${bytes} bytes`);

    if (errors.length) {
      console.error(`Browser smoke failed for ${name}:`);
      for (const e of errors) console.error(`- ${e}`);
      process.exitCode = 1;
    } else {
      console.log(`${name}: ${bytes} bytes`);
    }
  } finally {
    host.close();
    try {
      await cdp?.send('Browser.close');
    } catch {
      // process cleanup below is the fallback
    }
    chromeProc.kill();
    await sleep(150);
  }

  if (process.exitCode) process.exit(process.exitCode);
}

async function runLateJoinEndedSmoke(port) {
  const name = 'late-join-ended';
  const profile = join(outDir, `profile-${name}`);
  const shot = join(outDir, `${name}.png`);
  await rm(profile, { recursive: true, force: true });
  await rm(shot, { force: true });

  const host = new WsSmokeClient(wsUrl());
  const chromeProc = launchChrome(profile, port);
  const errors = [];
  let cdp = null;
  try {
    await host.open();
    host.send({ t: 'create', name: 'SmokeHost', clientId: `smoke-ended-host-${Date.now()}` });
    await host.waitFor((m) => m.t === 'joined');
    host.send({ t: 'config', config: { run: { timerSec: 1 }, librarian: { chaseEnabled: false } } });
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'ended', 8_000);

    const { cdp: connected, sessionId } = await attachPage(port, `${baseUrl}/?fakemic=1&join=${host.code}&name=LateEnd&2d=1`, errors);
    cdp = connected;
    await waitForEval(
      cdp,
      sessionId,
      `!!document.querySelector('[data-b=copyrecap]') && !document.querySelector('[data-b=restart]') && document.body.innerText.includes('\\uC2DC\\uAC04 \\uC885\\uB8CC')`,
      10_000,
      'late joiner sees restored end screen as guest',
    );

    const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId);
    writeFileSync(shot, Buffer.from(screenshot.data, 'base64'));
    const bytes = statSync(shot).size;
    if (bytes < 90_000) errors.push(`Screenshot is suspiciously small: ${bytes} bytes`);

    if (errors.length) {
      console.error(`Browser smoke failed for ${name}:`);
      for (const e of errors) console.error(`- ${e}`);
      process.exitCode = 1;
    } else {
      console.log(`${name}: ${bytes} bytes`);
    }
  } finally {
    host.close();
    try {
      await cdp?.send('Browser.close');
    } catch {
      // process cleanup below is the fallback
    }
    chromeProc.kill();
    await sleep(150);
  }

  if (process.exitCode) process.exit(process.exitCode);
}

async function runHostPromotionEndScreenSmoke(port) {
  const name = 'host-promotion-end-screen';
  const profile = join(outDir, `profile-${name}`);
  const shot = join(outDir, `${name}.png`);
  await rm(profile, { recursive: true, force: true });
  await rm(shot, { force: true });

  const host = new WsSmokeClient(wsUrl());
  const chromeProc = launchChrome(profile, port);

  const errors = [];
  let cdp = null;
  try {
    await host.open();
    host.send({ t: 'create', name: 'SmokeHost', clientId: `smoke-host-${Date.now()}` });
    await host.waitFor((m) => m.t === 'joined');

    const attached = await attachPage(port, `${baseUrl}/?fakemic=1&join=${host.code}&name=SmokeGuest&2d=1`, errors);
    cdp = attached.cdp;
    const { sessionId } = attached;
    await host.waitFor((m) => m.t === 'lobby' && m.players?.length === 2, 10_000);

    host.send({ t: 'config', config: { run: { timerSec: 1 }, librarian: { chaseEnabled: false } } });
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'ended', 8_000);
    host.close();

    await waitForEval(
      cdp,
      sessionId,
      `!!document.querySelector('[data-b=restart]') && !!document.querySelector('[data-b=backlobby]') && document.body.innerText.includes('호스트가 나가 권한을 이어받았습니다.')`,
      10_000,
      'promoted guest end-screen controls',
    );
    await cdp.send(
      'Runtime.evaluate',
      { expression: "document.querySelector('[data-b=restart]')?.scrollIntoView({ block: 'center' })", returnByValue: true },
      sessionId,
    );
    await sleep(250);

    const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId);
    writeFileSync(shot, Buffer.from(screenshot.data, 'base64'));
    const bytes = statSync(shot).size;
    if (bytes < 90_000) errors.push(`Screenshot is suspiciously small: ${bytes} bytes`);

    await cdp.send('Runtime.evaluate', { expression: "document.querySelector('[data-b=restart]')?.click()", returnByValue: true }, sessionId);
    await waitForEval(
      cdp,
      sessionId,
      `!document.querySelector('[data-b=restart]') && !!document.querySelector('canvas')`,
      8_000,
      'promoted host restart enters the next run',
    );

    if (errors.length) {
      console.error(`Browser smoke failed for ${name}:`);
      for (const e of errors) console.error(`- ${e}`);
      process.exitCode = 1;
    } else {
      console.log(`${name}: ${bytes} bytes`);
    }
  } finally {
    host.close();
    try {
      await cdp?.send('Browser.close');
    } catch {
      // process cleanup below is the fallback
    }
    chromeProc.kill();
    await sleep(150);
  }

  if (process.exitCode) process.exit(process.exitCode);
}

function collectRuntimeErrors(msg, sessionId, errors, allowWarnings) {
  if (msg.sessionId !== sessionId) return;
  if (msg.method === 'Runtime.exceptionThrown') {
    const text = msg.params?.exceptionDetails?.text ?? 'Runtime exception';
    const desc = msg.params?.exceptionDetails?.exception?.description ?? '';
    errors.push(`${text}${desc ? `: ${desc}` : ''}`);
  }
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
    const text = (msg.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ');
    if (!allowWarnings.some((w) => text.includes(w))) errors.push(`console.error: ${text}`);
  }
  if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
    const entry = msg.params.entry;
    const text = entry.text ?? '';
    const url = entry.url ?? '';
    if (url.endsWith('/favicon.ico')) return;
    if (!allowWarnings.some((w) => text.includes(w))) errors.push(`log.error: ${text}${url ? ` (${url})` : ''}`);
  }
  if (msg.method === 'Network.responseReceived') {
    const response = msg.params?.response;
    const status = Number(response?.status ?? 0);
    const url = String(response?.url ?? '');
    if (url.endsWith('/favicon.ico')) return;
    if (status >= 400 && !allowWarnings.some((w) => url.includes(w))) {
      errors.push(`network.${status}: ${url}`);
    }
  }
}

function launchChrome(profile, port) {
  return spawn(
    chrome,
    [
      '--headless=new',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${profile}`,
      '--window-size=1280,900',
      `--remote-debugging-port=${port}`,
      'about:blank',
    ],
    { cwd: root, stdio: 'ignore' },
  );
}

async function attachPage(port, url, errors, allowWarnings = []) {
  const browserWsUrl = await waitForBrowserWs(port);
  const cdp = await Cdp.connect(browserWsUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  cdp.onMessage((msg) => collectRuntimeErrors(msg, sessionId, errors, allowWarnings));
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Log.enable', {}, sessionId);
  await cdp.send('Network.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url }, sessionId);
  return { cdp, sessionId };
}

async function waitForEval(cdp, sessionId, expression, timeoutMs, label) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true }, sessionId);
    if (result.result?.value) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function waitForBrowserWs(port) {
  const url = `http://127.0.0.1:${port}/json/version`;
  const started = Date.now();
  while (Date.now() - started < 8000) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const json = await res.json();
        if (json.webSocketDebuggerUrl) return json.webSocketDebuggerUrl;
      }
    } catch {
      // Chrome is still starting.
    }
    await sleep(100);
  }
  throw new Error(`Chrome DevTools did not start on port ${port}`);
}

function wsUrl() {
  const url = new URL(baseUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = '/ws';
  url.search = '';
  url.hash = '';
  return url.toString();
}

class WsSmokeClient {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.messages = [];
    this.selfId = '';
    this.code = '';
    this.ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      this.messages.push(msg);
      if (msg.t === 'joined') {
        this.selfId = msg.selfId;
        this.code = msg.code;
      }
    });
  }

  open() {
    return new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
  }

  send(msg) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  waitFor(pred, timeoutMs = 8000) {
    const hit = this.messages.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const iv = setInterval(() => {
        const msg = this.messages.find(pred);
        if (msg) {
          clearInterval(iv);
          resolve(msg);
        } else if (Date.now() - started > timeoutMs) {
          clearInterval(iv);
          reject(new Error('WS smoke waitFor timeout'));
        }
      }, 20);
    });
  }

  close() {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) this.ws.close();
  }
}

class Cdp {
  static connect(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.once('open', () => resolve(new Cdp(ws)));
      ws.once('error', reject);
    });
  }

  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = [];
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result ?? {});
      }
      for (const listener of this.listeners) listener(msg);
    });
  }

  onMessage(listener) {
    this.listeners.push(listener);
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const msg = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(msg));
    });
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

await main();
