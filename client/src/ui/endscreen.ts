// End-of-run results UI: score telemetry, high-DPI spike timeline, survey delivery, and restart controls.
import type { EndSummary } from '../../../shared/protocol';

export class EndScreen {
  private el: HTMLDivElement | null = null;
  // Compatibility fallback for callers that mount EndScreen without the app's playerId dataset.
  onSurveySubmit: ((clipMoment: string, fun: number) => void | Promise<void>) | null = null;

  show(root: HTMLElement, summary: EndSummary, isHost: boolean, onRestart: () => void): void {
    this.hide();
    const success = summary.reason === 'globe-banked';
    const el = document.createElement('div');
    el.className = 'end-screen';
    el.innerHTML = `
      <section class="end-card" aria-label="런 결과">
        <p class="end-kicker">${success ? 'MISSION COMPLETE' : 'LIBRARY CLOSED'}</p>
        <h1 class="end-title">${success ? '🏆 황금 지구본 반출 성공!' : '⏰ 오늘 밤 영업 종료'}</h1>

        <div class="summary-grid">
          <div class="summary-stat summary-stat--gold"><span>최종 점수</span><strong>${summary.score}</strong></div>
          <div class="summary-stat summary-stat--coral"><span>체포</span><strong>${summary.arrests}회</strong></div>
          <div class="summary-stat summary-stat--mint"><span>10분당 집단 스파이크</span><strong>${summary.spikesPer10Min.toFixed(1)}회</strong></div>
        </div>

        <section class="spark-card" aria-label="목소리 타임라인">
          <p class="spark-title">전원 최대 볼륨 타임라인 · 빨간 점은 집단 스파이크 ${summary.spikeTimesSec.length}회</p>
          <canvas class="spark-canvas" data-r="spark" role="img" aria-label="런 중 전원 최대 볼륨 그래프"></canvas>
        </section>

        <div data-r="survey"></div>

        <div class="end-actions">
          ${
            isHost
              ? '<button class="ui-button ui-button--large" type="button" data-b="restart">한 판 더!</button>'
              : '<span class="end-wait">설문을 마치고 호스트의 재시작을 기다려주세요…</span>'
          }
        </div>
      </section>`;
    root.appendChild(el);
    this.el = el;

    this.drawSparkline(el.querySelector('[data-r=spark]') as HTMLCanvasElement, summary);
    this.mountSurvey(
      el.querySelector('[data-r=survey]') as HTMLElement,
      summary.sessionId,
      root.dataset.playerId,
    );
    el.querySelector('[data-b=restart]')?.addEventListener('click', onRestart, { once: true });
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
  }
}
