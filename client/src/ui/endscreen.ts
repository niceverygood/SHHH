// End-of-run screen: score, arrests, spikes-per-10min, spike timeline sparkline, host restart.
// (Survey modal hooks in here — Phase 6.)
import type { EndSummary } from '../../../shared/protocol';

export class EndScreen {
  private el: HTMLDivElement | null = null;
  onSurveySubmit: ((clipMoment: string, fun: number) => void) | null = null;

  show(root: HTMLElement, summary: EndSummary, isHost: boolean, onRestart: () => void): void {
    this.hide();
    const per10 = summary.spikesPer10Min;
    const el = document.createElement('div');
    el.style.cssText =
      'position:absolute;inset:0;background:rgba(10,10,14,0.88);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;z-index:20;';
    el.innerHTML = `
      <h1 style="margin:0;">런 종료 — ${summary.reason === 'globe-banked' ? '🏆 지구본 반출 성공!' : '⏰ 시간 만료'}</h1>
      <div style="font-size:22px;">점수 <b style="color:#f0c040;">${summary.score}</b> · 체포 <b style="color:#e05050;">${summary.arrests}회</b></div>
      <div style="font-size:17px;">집단 웃음 스파이크: <b>${summary.spikeTimesSec.length}회</b> (10분당 ${per10.toFixed(1)}회)</div>
      <canvas data-r="spark" width="480" height="70" style="background:#1c1c23;border:1px solid #333;border-radius:6px;"></canvas>
      <div data-r="survey"></div>
      <div style="display:flex;gap:10px;margin-top:8px;">
        ${isHost ? '<button data-b="restart" style="font-size:18px;padding:12px 30px;cursor:pointer;">한 판 더!</button>' : '<span style="color:#999;">호스트가 재시작할 수 있습니다…</span>'}
      </div>`;
    root.appendChild(el);
    this.el = el;
    this.drawSparkline(
      el.querySelector('[data-r=spark]') as HTMLCanvasElement,
      summary,
    );
    el.querySelector('[data-b=restart]')?.addEventListener('click', onRestart);
    this.mountSurvey(el.querySelector('[data-r=survey]') as HTMLElement);
  }

  // group-max V timeline with spike markers
  private drawSparkline(cv: HTMLCanvasElement, s: EndSummary): void {
    const ctx = cv.getContext('2d')!;
    ctx.clearRect(0, 0, cv.width, cv.height);
    const n = s.vSeries.length;
    ctx.strokeStyle = '#5fb85f';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = (i / Math.max(1, n - 1)) * (cv.width - 8) + 4;
      const y = cv.height - 6 - s.vSeries[i] * (cv.height - 12);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    if (n > 0) ctx.stroke();
    // spike markers
    ctx.fillStyle = '#e05050';
    for (const t of s.spikeTimesSec) {
      const x = (t / Math.max(1, s.durationSec)) * (cv.width - 8) + 4;
      ctx.beginPath();
      ctx.arc(x, 10, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#777';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(n > 0 ? '전원 최대 V 타임라인 · 빨간 점 = 집단 스파이크' : '(타임라인 데이터 없음)', 6, cv.height - 4);
  }

  private mountSurvey(host: HTMLElement): void {
    if (!this.onSurveySubmit) return;
    host.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:6px;align-items:center;background:#1e1e26;padding:12px 18px;border-radius:8px;margin-top:6px;">
        <div style="font-size:14px;color:#ccc;">클립으로 잘라 친구에게 보내고 싶은 순간이 있었나요? 있었다면 어떤 순간?</div>
        <textarea data-i="clip" rows="2" style="width:380px;font-size:13px;"></textarea>
        <div style="font-size:14px;color:#ccc;">재미: <span data-r="funset">
          ${[1, 2, 3, 4, 5].map((i) => `<button data-fun="${i}" style="font-size:15px;padding:4px 10px;cursor:pointer;">${i}</button>`).join('')}
        </span></div>
        <div data-r="done" style="color:#5fb85f;font-size:13px;"></div>
      </div>`;
    host.querySelectorAll('[data-fun]').forEach((b) =>
      b.addEventListener('click', () => {
        const fun = Number((b as HTMLElement).dataset.fun);
        const clip = (host.querySelector('[data-i=clip]') as HTMLTextAreaElement).value;
        this.onSurveySubmit?.(clip, fun);
        (host.querySelector('[data-r=done]') as HTMLElement).textContent = '제출 완료. 감사합니다!';
      }),
    );
  }

  hide(): void {
    this.el?.remove();
    this.el = null;
  }
}
