// End-of-run results UI: score telemetry, high-DPI spike timeline, survey delivery, and restart controls.
import type { EndSummary, GameMode } from '../../../shared/protocol';
import {
  shiftPartyGuidance,
  shiftRoleCoverage,
  shiftTagTargetRange,
} from '../../../shared/logic/shift-balance';
import {
  shiftPartyGuidanceCopy,
  shiftRestartButtonCopy,
} from './party-guidance';

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[char]!);
}

export class EndScreen {
  private el: HTMLDivElement | null = null;
  private nextMode: GameMode = 'coop';
  private modeButtons: HTMLButtonElement[] = [];
  private nextModeNote: HTMLElement | null = null;
  private playerCount = 0;
  private humanPlayerCount = 0;
  private configuredLiftPlayers = 3;
  private isHost = false;
  private restartButton: HTMLButtonElement | null = null;
  private waitCopy: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  // Compatibility fallback for callers that mount EndScreen without the app's playerId dataset.
  onSurveySubmit: ((clipMoment: string, fun: number) => void | Promise<void>) | null = null;

  show(
    root: HTMLElement,
    summary: EndSummary,
    isHost: boolean,
    onRestart: () => void,
    onModeChange?: (mode: GameMode) => void,
    playerCount = 4,
    humanPlayerCount = playerCount,
    configuredLiftPlayers = 3,
  ): void {
    this.hide();
    this.nextMode = summary.mode;
    this.playerCount = playerCount;
    this.humanPlayerCount = humanPlayerCount;
    this.configuredLiftPlayers = configuredLiftPlayers;
    this.isHost = isHost;
    const success = summary.reason === 'globe-banked';
    const insufficientPlayers = summary.reason === 'insufficient-players';
    const longest = this.topPlayer(summary.seekerTimesSec, summary.playerNames);
    const tagMvp = this.topPlayer(summary.tagCounts, summary.playerNames);
    const shiftPlayerCount = Math.max(2, summary.runPlayerCount || Object.keys(summary.playerNames).length);
    const tagTarget = shiftTagTargetRange(shiftPlayerCount);
    const idealSeekerShare = 100 / shiftPlayerCount;
    const runPlayerIds = Object.keys(summary.playerNames);
    const roleCoverage = shiftRoleCoverage(summary.seekerTimesSec, runPlayerIds, summary.playerBots);
    const missingNames = roleCoverage.uncoveredIds
      .map((id) => escapeHtml(summary.playerNames[id] ?? '알 수 없음'))
      .join(', ');
    const coverageFeedback = roleCoverage.allCovered
      ? '<div class="shift-coverage is-complete">✓ 실제 유저 전원이 술래를 경험했습니다 · 가장 재미있는 역할 순환 완료</div>'
      : `<div class="shift-coverage">다음 판 목표 · ${missingNames}도 술래를 경험시키기 (${roleCoverage.coveredCount}/${roleCoverage.playerCount})</div>`;
    const shiftLedger = summary.mode === 'shift'
      ? `<section class="shift-ledger" aria-label="전원 역할 기록">
          <div class="shift-ledger-title"><strong>전원 역할 기록</strong><span>균등 술래 점유율 ${idealSeekerShare.toFixed(0)}%</span></div>
          <div class="shift-ledger-row shift-ledger-head"><span>플레이어</span><span>태그</span><span>술래 시간</span><span>점유율</span></div>
          ${Object.entries(summary.playerNames).map(([id, name]) => {
            const tags = summary.tagCounts[id] ?? 0;
            const seekerSec = summary.seekerTimesSec[id] ?? 0;
            const isBot = summary.playerBots[id] ?? false;
            const share = summary.durationSec > 0 ? (seekerSec / summary.durationSec) * 100 : 0;
            return `<div class="shift-ledger-row${!isBot && seekerSec <= 0 ? ' is-uncovered' : ''}">
              <strong>${escapeHtml(name)}${isBot ? ' · 테스트 봇' : ''}</strong><span>${tags}회</span><span>${seekerSec.toFixed(1)}초</span><span>${share.toFixed(0)}%</span>
            </div>`;
          }).join('')}
          ${coverageFeedback}
        </section>`
      : '';
    const stats = summary.mode === 'shift'
      ? `
          <div class="summary-stat summary-stat--gold"><span>공유 점수</span><strong>${summary.score}</strong></div>
          <div class="summary-stat summary-stat--coral"><span>역할 교대 · 목표 ${tagTarget.min}~${tagTarget.max}</span><strong>${summary.tags}회</strong></div>
          <div class="summary-stat summary-stat--mint"><span>최장 술래</span><strong>${escapeHtml(longest.name)} · ${longest.value.toFixed(1)}초</strong></div>
          <div class="summary-stat summary-stat--gold"><span>태그 MVP</span><strong>${escapeHtml(tagMvp.name)} · ${Math.round(tagMvp.value)}회</strong></div>`
      : `
          <div class="summary-stat summary-stat--gold"><span>최종 점수</span><strong>${summary.score}</strong></div>
          <div class="summary-stat summary-stat--coral"><span>체포</span><strong>${summary.arrests}회</strong></div>
          <div class="summary-stat summary-stat--mint"><span>10분당 집단 스파이크</span><strong>${summary.spikesPer10Min.toFixed(1)}회</strong></div>`;
    const el = document.createElement('div');
    el.className = 'end-screen';
    el.innerHTML = `
      <section class="end-card" aria-label="런 결과">
        <p class="end-kicker">${insufficientPlayers ? 'SHIFT SUSPENDED' : summary.mode === 'shift' ? 'SHIFT OVER' : success ? 'MISSION COMPLETE' : 'LIBRARY CLOSED'}</p>
        <h1 class="end-title">${insufficientPlayers ? '👥 인원 부족으로 교대 근무 종료' : summary.mode === 'shift' ? '🔴 사서 교대 근무 종료!' : success ? '🏆 황금 지구본 반출 성공!' : '⏰ 오늘 밤 영업 종료'}</h1>

        <div class="summary-grid${summary.mode === 'shift' ? ' summary-grid--shift' : ''}">${stats}</div>
        ${shiftLedger}

        <section class="spark-card" aria-label="목소리 타임라인">
          <p class="spark-title">전원 최대 볼륨 타임라인 · 빨간 점은 집단 스파이크 ${summary.spikeTimesSec.length}회</p>
          <canvas class="spark-canvas" data-r="spark" role="img" aria-label="런 중 전원 최대 볼륨 그래프"></canvas>
        </section>

        <div data-r="survey"></div>

        <section data-r="next-mode" aria-label="다음 판 모드" style="margin-top:14px;padding:13px;border:1px solid rgba(255,255,255,.1);border-radius:15px;background:rgba(8,15,28,.44);text-align:center;">
          <strong style="display:block;margin-bottom:9px;color:#f1f5f7;font-size:13px;">다음 판 모드</strong>
          <div role="radiogroup" aria-label="다음 판 모드 선택" style="display:flex;justify-content:center;gap:8px;">
            <button class="ui-button ui-button--secondary" type="button" role="radio" data-mode="coop">🤝 미스 쉿 협동</button>
            <button class="ui-button ui-button--secondary" type="button" role="radio" data-mode="shift">🔴 사서 교대 근무</button>
          </div>
          <span data-r="next-mode-note" style="display:block;margin-top:8px;color:#8d99ad;font-size:11px;"></span>
          <span data-r="next-mode-status" role="alert" style="display:block;min-height:17px;margin-top:4px;color:#ff9b9b;font-size:11px;font-weight:800;"></span>
        </section>

        <div class="end-actions">
          <button class="ui-button ui-button--large" type="button" data-b="restart">한 판 더!</button>
          <span class="end-wait" data-r="host-wait">설문을 마치고 호스트의 재시작을 기다려주세요…</span>
        </div>
      </section>`;
    root.appendChild(el);
    this.el = el;
    this.nextModeNote = el.querySelector('[data-r=next-mode-note]');
    this.modeButtons = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-mode]'));
    this.restartButton = el.querySelector('[data-b=restart]');
    this.waitCopy = el.querySelector('[data-r=host-wait]');
    this.statusEl = el.querySelector('[data-r=next-mode-status]');
    this.bindModeSelector(onModeChange);
    this.setHost(isHost);
    this.setPlayerCount(playerCount, humanPlayerCount);
    this.setNextMode(summary.mode);

    this.drawSparkline(el.querySelector('[data-r=spark]') as HTMLCanvasElement, summary);
    this.mountSurvey(
      el.querySelector('[data-r=survey]') as HTMLElement,
      summary.sessionId,
      root.dataset.playerId,
    );
    const restartButton = this.restartButton;
    restartButton?.addEventListener('click', () => {
      if (!this.isHost || restartButton.disabled) return;
      restartButton.disabled = true;
      restartButton.textContent = '도서관 여는 중…';
      this.showStatus('');
      onRestart();
    });
  }

  setHost(isHost: boolean): void {
    this.isHost = isHost;
    if (this.restartButton) this.restartButton.hidden = !isHost;
    if (this.waitCopy) this.waitCopy.hidden = isHost;
    this.setPlayerCount(this.playerCount, this.humanPlayerCount);
  }

  showStatus(message: string): void {
    if (this.statusEl) this.statusEl.textContent = message;
  }

  setPlayerCount(playerCount: number, humanPlayerCount = playerCount): void {
    this.playerCount = Math.max(0, playerCount);
    this.humanPlayerCount = Math.max(0, Math.min(this.playerCount, humanPlayerCount));
    for (const button of this.modeButtons) {
      const shiftUnavailable = button.dataset.mode === 'shift' && this.playerCount < 2;
      button.disabled = !this.isHost || shiftUnavailable;
      button.title = shiftUnavailable ? '사서 교대 근무는 2명부터 시작할 수 있습니다.' : '';
    }
    // Re-evaluate the note, roving tabindex, and restart availability when somebody leaves or
    // joins while the result screen is open.
    this.setNextMode(this.nextMode);
  }

  setLiftPlayers(configuredLiftPlayers: number): void {
    this.configuredLiftPlayers = configuredLiftPlayers;
    this.setNextMode(this.nextMode);
  }

  setNextMode(mode: GameMode): void {
    this.nextMode = mode;
    const party = shiftPartyGuidance(
      this.playerCount,
      this.playerCount - this.humanPlayerCount,
      this.configuredLiftPlayers,
    );
    for (const button of this.modeButtons) {
      const selected = button.dataset.mode === mode;
      button.setAttribute('aria-checked', String(selected));
      button.tabIndex = selected && !button.disabled ? 0 : -1;
      button.style.borderColor = selected ? (mode === 'shift' ? '#ff7180' : '#70dfb2') : '';
      button.style.background = selected ? (mode === 'shift' ? 'rgba(255,75,96,.16)' : 'rgba(112,223,178,.14)') : '';
    }
    if (!this.modeButtons.some((button) => button.tabIndex === 0)) {
      const fallback = this.modeButtons.find((button) => !button.disabled);
      if (fallback) fallback.tabIndex = 0;
    }
    if (this.nextModeNote) {
      this.nextModeNote.textContent = !this.isHost
        ? '호스트가 다음 판 모드를 선택합니다.'
        : this.playerCount < 2
          ? '사서 교대 근무는 2명부터 시작할 수 있습니다 · 친구를 기다리거나 협동 원정을 선택하세요'
          : mode === 'shift'
            ? `다음 판 · ${shiftPartyGuidanceCopy(party)}`
            : '다음 판: 미스 쉿 협동 원정';
    }
    if (this.restartButton) {
      const unavailable = !this.isHost || (mode === 'shift' && this.playerCount < 2);
      this.restartButton.disabled = unavailable;
      this.restartButton.textContent = mode === 'shift' ? shiftRestartButtonCopy(party) : '한 판 더!';
    }
  }

  private bindModeSelector(onModeChange?: (mode: GameMode) => void): void {
    const request = (mode: GameMode) => {
      if (!this.isHost || mode === this.nextMode) return;
      this.showStatus('');
      this.setNextMode(mode);
      onModeChange?.(mode);
    };
    for (const button of this.modeButtons) {
      button.addEventListener('click', () => request(button.dataset.mode as GameMode));
      button.addEventListener('keydown', (event) => {
        const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
        const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
        if (!forward && !backward && event.key !== 'Home' && event.key !== 'End') return;
        event.preventDefault();
        const enabledButtons = this.modeButtons.filter((candidate) => !candidate.disabled);
        if (enabledButtons.length === 0) return;
        const current = Math.max(0, enabledButtons.indexOf(button));
        const index = event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? enabledButtons.length - 1
            : (current + (forward ? 1 : -1) + enabledButtons.length) % enabledButtons.length;
        const target = enabledButtons[index];
        target.focus();
        request(target.dataset.mode as GameMode);
      });
    }
  }

  private topPlayer(values: Record<string, number>, names: Record<string, string>): { name: string; value: number } {
    const top = Object.entries(values).sort((a, b) => b[1] - a[1])[0];
    return top ? { name: names[top[0]] ?? '알 수 없음', value: top[1] } : { name: '없음', value: 0 };
  }

  private drawSparkline(canvas: HTMLCanvasElement, summary: EndSummary): void {
    const width = Math.max(480, Math.round(canvas.getBoundingClientRect().width || 720));
    const height = 82;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const padX = 6;
    const chartTop = 7;
    const chartBottom = height - 14;
    const chartHeight = chartBottom - chartTop;
    const n = summary.vSeries.length;

    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1;
    for (const fraction of [0.25, 0.5, 0.75]) {
      const y = chartBottom - fraction * chartHeight;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(width - padX, y);
      ctx.stroke();
    }

    if (n > 0) {
      const points = summary.vSeries.map((value, index) => ({
        x: padX + (index / Math.max(1, n - 1)) * (width - padX * 2),
        y: chartBottom - Math.max(0, Math.min(1, value)) * chartHeight,
      }));
      const gradient = ctx.createLinearGradient(0, chartTop, 0, chartBottom);
      gradient.addColorStop(0, 'rgba(255,107,107,0.32)');
      gradient.addColorStop(1, 'rgba(112,223,178,0.03)');
      ctx.beginPath();
      ctx.moveTo(points[0].x, chartBottom);
      for (const point of points) ctx.lineTo(point.x, point.y);
      ctx.lineTo(points[points.length - 1].x, chartBottom);
      ctx.closePath();
      ctx.fillStyle = gradient;
      ctx.fill();

      ctx.strokeStyle = '#70dfb2';
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      points.forEach((point, index) => (index === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y)));
      ctx.stroke();
    } else {
      ctx.fillStyle = '#8d99ad';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('타임라인 데이터가 없습니다.', width / 2, height / 2);
    }

    ctx.fillStyle = '#ff6b6b';
    for (const timeSec of summary.spikeTimesSec) {
      const x = padX + (timeSec / Math.max(1, summary.durationSec)) * (width - padX * 2);
      ctx.beginPath();
      ctx.arc(x, chartTop + 4, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#748197';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('시작', padX, height - 2);
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(summary.durationSec)}초`, width - padX, height - 2);
  }

  private mountSurvey(host: HTMLElement, sessionId: string, playerId: string | undefined): void {
    host.innerHTML = `
      <section class="survey-card" aria-label="플레이테스트 설문">
        <h2 class="survey-title">30초 플레이테스트 설문</h2>
        <p class="survey-question">클립으로 잘라 친구에게 보내고 싶은 순간이 있었나요? 있었다면 어떤 순간이었나요?</p>
        <textarea class="ui-textarea" data-i="clip" rows="2" maxlength="2000"
          placeholder="예: 지구본을 들자마자 모두 웃어서 떨어뜨린 순간"></textarea>

        <p class="survey-question">이번 판은 얼마나 재미있었나요?</p>
        <div class="rating-row">
          <span class="rating-edge">전혀 아님</span>
          <div class="rating-buttons" data-r="ratings">
            ${[1, 2, 3, 4, 5]
              .map(
                (rating) =>
                  `<button class="rating-button" type="button" data-fun="${rating}" aria-pressed="false" aria-label="재미 ${rating}점">${rating}</button>`,
              )
              .join('')}
          </div>
          <span class="rating-edge">매우 재미있음</span>
        </div>

        <div class="survey-footer">
          <div class="survey-result" data-r="result" role="status" aria-live="polite">점수를 선택하면 제출할 수 있습니다.</div>
          <button class="ui-button ui-button--gold" type="button" data-b="submit" disabled>설문 제출</button>
        </div>
      </section>`;

    const textarea = host.querySelector('[data-i=clip]') as HTMLTextAreaElement;
    const submitButton = host.querySelector('[data-b=submit]') as HTMLButtonElement;
    const resultEl = host.querySelector('[data-r=result]') as HTMLElement;
    const ratingButtons = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-fun]'));
    let selectedFun: number | null = null;
    let submitting = false;
    let submitted = false;

    ratingButtons.forEach((button) =>
      button.addEventListener('click', () => {
        if (submitting || submitted) return;
        selectedFun = Number(button.dataset.fun);
        ratingButtons.forEach((candidate) => {
          const selected = candidate === button;
          candidate.classList.toggle('is-selected', selected);
          candidate.setAttribute('aria-pressed', String(selected));
        });
        submitButton.disabled = false;
        resultEl.className = 'survey-result';
        resultEl.textContent = `${selectedFun}점을 선택했습니다.`;
      }),
    );

    submitButton.addEventListener('click', async () => {
      if (selectedFun === null || submitting || submitted) return;
      submitting = true;
      submitButton.disabled = true;
      submitButton.textContent = '전송 중…';
      ratingButtons.forEach((button) => (button.disabled = true));
      textarea.disabled = true;
      resultEl.className = 'survey-result';
      resultEl.textContent = '응답을 안전하게 저장하고 있습니다…';

      try {
        if (playerId !== undefined) {
          const response = await fetch('/api/survey', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId, playerId, clipMoment: textarea.value.trim(), fun: selectedFun }),
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
        } else if (this.onSurveySubmit) {
          await this.onSurveySubmit(textarea.value.trim(), selectedFun);
        } else {
          throw new Error('설문 전송 정보를 찾지 못했습니다.');
        }

        submitted = true;
        resultEl.className = 'survey-result is-success';
        resultEl.textContent = '제출 완료! 플레이테스트에 참여해주셔서 감사합니다.';
        submitButton.textContent = '제출 완료';
      } catch {
        submitting = false;
        textarea.disabled = false;
        ratingButtons.forEach((button) => (button.disabled = false));
        submitButton.disabled = false;
        submitButton.textContent = '다시 제출';
        resultEl.className = 'survey-result is-error';
        resultEl.textContent = '저장하지 못했습니다. 연결을 확인하고 다시 제출해주세요.';
      }
    });
  }

  hide(): void {
    this.el?.remove();
    this.el = null;
    this.modeButtons = [];
    this.nextModeNote = null;
    this.playerCount = 0;
    this.isHost = false;
    this.restartButton = null;
    this.waitCopy = null;
    this.statusEl = null;
  }
}
