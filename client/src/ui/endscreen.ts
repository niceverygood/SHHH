// End-of-run screen: turns telemetry into shareable clip moments, test verdicts, survey, and restart.
import type { ClipMoment, EndSummary } from '../../../shared/protocol';
import { escapeHtml } from './hud';
import { SCREEN_BG } from '../game/assets';

const T = {
  globeWin: '지구본 반출 성공!',
  timeEnd: '시간 종료',
  score: '점수',
  arrests: '체포',
  spikes: '10분당 웃음 스파이크',
  bestClip: '바로 잘라도 되는 순간',
  clipTimeline: '클립 후보 타임라인',
  noClips: '기록된 클립 후보가 없습니다.',
  copyClips: '클립 목록 복사',
  copyShorts: '쇼츠 컷 리스트 복사',
  copyRecap: '결과 요약 복사',
  copyShare: '공유 문구 복사',
  copyUpload: '업로드 패키지 복사',
  copyNext: '다음 판 플랜 복사',
  clipReport: '클립 리포트',
  uploadPack: '업로드 패키지',
  experimentRead: '실험 판정 근거',
  downloadLog: '세션 로그 다운로드',
  verdict: '테스트 판정 신호',
  nextRun: '다음 판 추천',
  nextChecklist: '다음 판 체크',
  shareReady: '공유용 한 줄 요약',
  copied: '복사됨',
  restart: '다시 시작',
  changeMap: '맵 바꾸기',
  hostRestart: '호스트가 다시 시작하거나 로비로 돌아갈 수 있습니다.',
  restartReady: '재시작 준비',
  hostRestartHint: '다시 시작을 누르면 같은 방과 같은 맵으로 바로 다음 판을 시작합니다.',
  guestRestartHint: '호스트가 다시 시작하면 다음 판에, 맵을 바꾸면 같은 방 로비에 자동으로 들어갑니다.',
  restartPrep: '참가자는 자동 입장합니다. 맵을 바꾸려면 로비로 돌아가 선택 맵 작전과 준비 상태를 다시 맞추세요.',
  spark: '전원 최대 V 타임라인 · 빨간 점 = 집단 웃음 스파이크',
  noSeries: '타임라인 데이터 없음',
  surveyQ: '클립으로 잘라 친구에게 보내고 싶은 순간이 있었나요?',
  quickPick: '빠른 선택',
  quickHint: '버튼 하나를 고르고 재미 점수만 누르면 제출됩니다.',
  noMoment: '없었음',
  customMoment: '직접 입력',
  fun: '재미',
  submitting: '저장 중...',
  submitted: '제출 완료. 감사합니다.',
  submitFailed: '저장 실패. 네트워크를 확인한 뒤 다시 눌러주세요.',
};

type Verdict = { title: string; body: string; color: string; bg: string };
type Coach = { title: string; body: string };
type ExperimentRead = {
  headline: string;
  body: string;
  color: string;
  rows: Array<{ label: string; value: string; status: 'pass' | 'watch' | 'fail'; note: string }>;
};
type ClipReport = { grade: string; title: string; body: string; color: string; cuts: string[] };
type UploadPack = { title: string; caption: string; hashtags: string; cut: string };

export class EndScreen {
  private el: HTMLDivElement | null = null;
  onSurveySubmit: ((clipMoment: string, fun: number) => boolean | Promise<boolean>) | null = null;

  show(
    root: HTMLElement,
    summary: EndSummary,
    isHost: boolean,
    onRestart: () => void,
    colorOf: (playerId: string) => string = () => '#ddd',
    logUrl: string | null = null,
    onBackToLobby: (() => void) | null = null,
  ): void {
    this.hide();
    const el = document.createElement('div');
    el.style.cssText =
      `position:absolute;inset:0;background:linear-gradient(rgba(9,8,11,.88),rgba(9,8,11,.96)),url('${SCREEN_BG.summary}') center/cover no-repeat;` +
      'display:grid;place-items:center;z-index:20;overflow:auto;padding:28px;box-sizing:border-box;color:#f6efe5;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;';

    const best = this.bestClip(summary.clipMoments);
    const verdict = this.verdict(summary);
    const coach = this.coach(summary);
    const checklist = this.nextRunChecklist(summary);
    const shareLine = this.shareLine(summary, verdict, best);
    const report = this.clipReport(summary, best);
    const uploadPack = this.uploadPack(summary, verdict, best, report, shareLine);
    const experiment = this.experimentRead(summary);
    const awardsHtml = this.awards(summary, colorOf);
    const clipsHtml =
      summary.clipMoments.length > 0
        ? summary.clipMoments
            .slice(-14)
            .map((c) => this.clipRow(c, c === best))
            .join('')
        : `<div style="color:#777;">${T.noClips}</div>`;

    el.innerHTML = `
      <section style="width:min(920px,calc(100vw - 48px));background:linear-gradient(180deg,rgba(34,27,25,.9),rgba(14,13,18,.9));border:1px solid rgba(255,226,188,.16);border-radius:12px;padding:26px;box-shadow:0 28px 90px rgba(0,0,0,.5);backdrop-filter:blur(12px);">
        <h1 style="margin:0;text-align:center;font-size:38px;">${summary.reason === 'globe-banked' ? T.globeWin : T.timeEnd}</h1>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:18px 0;">
          ${this.stat(T.score, String(summary.score), '#f0c040')}
          ${this.stat(T.arrests, `${summary.arrests}회`, '#e05050')}
          ${this.stat(T.spikes, summary.spikesPer10Min.toFixed(1), '#7ab0e0')}
        </div>
        <div style="display:flex;justify-content:center;margin:-4px 0 12px;">
          <button data-b="copyrecap" class="shhh-btn secondary" style="font-size:13px;padding:7px 12px;">${T.copyRecap}</button>
        </div>
        ${this.verdictBlock(verdict)}
        ${this.experimentReadBlock(experiment)}
        ${this.clipReportBlock(report)}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px;">
          <div style="border:1px solid rgba(122,176,224,.22);border-radius:10px;background:rgba(10,10,14,.5);padding:12px 14px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div style="font-size:12px;color:#7ab0e0;font-weight:950;">${T.nextRun}</div>
              <button data-b="copynext" class="shhh-btn secondary" style="font-size:12px;padding:5px 9px;">${T.copyNext}</button>
            </div>
            <div style="font-size:17px;color:#f6efe5;font-weight:950;margin-top:4px;">${escapeHtml(coach.title)}</div>
            <div style="font-size:12px;color:#b7a89a;line-height:1.5;margin-top:4px;">${escapeHtml(coach.body)}</div>
            <div style="margin-top:10px;border-top:1px solid rgba(255,255,255,.08);padding-top:8px;">
              <div style="font-size:11px;color:#7ab0e0;font-weight:950;margin-bottom:5px;">${T.nextChecklist}</div>
              ${checklist.map((item) => `<div style="font-size:12px;color:#f6efe5;line-height:1.55;">${escapeHtml(item)}</div>`).join('')}
            </div>
          </div>
          <div style="border:1px solid rgba(240,192,64,.22);border-radius:10px;background:rgba(10,10,14,.5);padding:12px 14px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div style="font-size:12px;color:#f0c040;font-weight:950;">${T.shareReady}</div>
              <button data-b="copyshare" class="shhh-btn secondary" style="font-size:12px;padding:5px 9px;">${T.copyShare}</button>
            </div>
            <div style="font-size:12px;color:#f6efe5;line-height:1.5;margin-top:6px;word-break:break-word;">${escapeHtml(shareLine)}</div>
            <div style="margin-top:10px;border-top:1px solid rgba(255,255,255,.08);padding-top:8px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <div style="font-size:11px;color:#f0c040;font-weight:950;">${T.uploadPack}</div>
                <button data-b="copyupload" class="shhh-btn secondary" style="font-size:12px;padding:5px 9px;">${T.copyUpload}</button>
              </div>
              <div style="font-size:12px;color:#f6efe5;line-height:1.45;margin-top:5px;">${escapeHtml(uploadPack.title)}</div>
              <div style="font-size:11px;color:#b7a89a;line-height:1.45;margin-top:3px;">${escapeHtml(uploadPack.cut)}</div>
            </div>
          </div>
        </div>
        ${best ? this.bestClipBlock(best) : ''}
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin:14px 0;">${awardsHtml}</div>
        <canvas data-r="spark" width="800" height="88" style="width:100%;height:88px;background:rgba(10,10,14,.68);border:1px solid rgba(255,255,255,.1);border-radius:8px;"></canvas>
        <div style="margin-top:12px;background:rgba(10,10,14,.58);border:1px solid rgba(255,255,255,.08);border-radius:10px;padding:12px 16px;max-height:178px;overflow:auto;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:6px;">
            <div style="color:#f0c040;font-size:13px;font-weight:900;">${T.clipTimeline}</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
              ${
                summary.clipMoments.length > 0
                  ? `<button data-b="copyshorts" class="shhh-btn secondary" style="font-size:12px;padding:5px 9px;">${T.copyShorts}</button>
                     <button data-b="copyclips" class="shhh-btn secondary" style="font-size:12px;padding:5px 9px;">${T.copyClips}</button>`
                  : ''
              }
            </div>
          </div>
          <div style="font-size:13px;line-height:1.7;">${clipsHtml}</div>
          <div data-r="copydone" style="height:16px;margin-top:4px;color:#5fb85f;font-size:12px;"></div>
        </div>
        <div data-r="survey"></div>
        ${this.restartReadyBlock(isHost)}
        <div style="display:flex;justify-content:center;gap:10px;margin-top:14px;">
          ${
            logUrl
              ? `<a href="${escapeHtml(logUrl)}" download="${escapeHtml(summary.sessionId)}.jsonl" class="shhh-btn secondary" style="font-size:18px;padding:12px 22px;text-decoration:none;">${T.downloadLog}</a>`
              : ''
          }
          ${
            isHost
              ? `${onBackToLobby ? `<button data-b="backlobby" class="shhh-btn secondary" style="font-size:18px;padding:12px 22px;">${T.changeMap}</button>` : ''}
                 <button data-b="restart" class="shhh-btn" style="font-size:18px;padding:12px 30px;">${T.restart}</button>`
              : `<span style="color:#b7a89a;">${T.hostRestart}</span>`
          }
        </div>
      </section>`;

    root.appendChild(el);
    this.el = el;
    this.drawSparkline(el.querySelector('[data-r=spark]') as HTMLCanvasElement, summary);
    el.querySelector('[data-b=restart]')?.addEventListener('click', onRestart);
    el.querySelector('[data-b=backlobby]')?.addEventListener('click', () => onBackToLobby?.());
    el.querySelector('[data-b=copyrecap]')?.addEventListener('click', () => this.copyRecap(el, summary, verdict, best));
    el.querySelector('[data-b=copyshare]')?.addEventListener('click', () => this.writeClipboard(el, shareLine));
    el.querySelector('[data-b=copyupload]')?.addEventListener('click', () => this.copyUploadPack(el, uploadPack, summary, report));
    el.querySelector('[data-b=copyclips]')?.addEventListener('click', () => this.copyClips(el, summary));
    el.querySelector('[data-b=copyshorts]')?.addEventListener('click', () => this.copyShorts(el, summary, report));
    el.querySelector('[data-b=copynext]')?.addEventListener('click', () =>
      this.copyNextPlan(el, summary, verdict, coach, checklist, experiment),
    );
    this.mountSurvey(el.querySelector('[data-r=survey]') as HTMLElement, summary);
  }

  private stat(label: string, value: string, color: string): string {
    return `
      <div style="background:rgba(10,10,14,.62);border:1px solid rgba(255,255,255,.08);border-radius:10px;padding:12px;text-align:center;">
        <div style="color:#b7a89a;font-size:12px;font-weight:800;">${label}</div>
        <div style="color:${color};font-size:28px;font-weight:900;margin-top:2px;">${value}</div>
      </div>`;
  }

  private restartReadyBlock(isHost: boolean): string {
    return `
      <div style="margin-top:12px;border:1px solid rgba(95,184,95,.24);border-radius:10px;background:rgba(10,14,12,.62);padding:12px 14px;">
        <div style="font-size:12px;color:#5fb85f;font-weight:950;">${T.restartReady}</div>
        <div style="font-size:13px;color:#f6efe5;line-height:1.55;margin-top:5px;">${isHost ? T.hostRestartHint : T.guestRestartHint}</div>
        <div style="font-size:12px;color:#b7a89a;line-height:1.5;margin-top:4px;">${T.restartPrep}</div>
      </div>`;
  }

  private awards(summary: EndSummary, colorOf: (playerId: string) => string): string {
    return summary.awards
      .map(
        (a) => `
          <div style="background:rgba(22,20,25,.8);border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:12px 14px;min-width:152px;text-align:center;box-shadow:0 14px 32px rgba(0,0,0,.28);">
            <div style="font-size:28px;">${a.emoji}</div>
            <div style="font-size:14px;font-weight:900;color:#f0c040;margin-top:2px;">${escapeHtml(a.title)}</div>
            <div style="font-size:15px;font-weight:900;color:${colorOf(a.playerId)};margin-top:3px;">${escapeHtml(a.playerName)}</div>
            <div style="font-size:12px;color:#b7a89a;">${escapeHtml(a.detail)}</div>
          </div>`,
      )
      .join('');
  }

  private bestClip(clips: ClipMoment[]): ClipMoment | null {
    const keywords = /지구본|대참사|체포|스파이크|위험|추격|앵무새|반납 성공|도미노|화분/;
    return clips
      .slice()
      .reverse()
      .find((c) => keywords.test(c.label)) ?? clips.at(-1) ?? null;
  }

  private bestClipBlock(c: ClipMoment): string {
    return `
      <div style="display:flex;gap:12px;align-items:center;justify-content:center;background:rgba(240,192,64,.12);border:1px solid rgba(240,192,64,.32);border-radius:10px;padding:12px 16px;margin-top:16px;box-shadow:0 14px 34px rgba(0,0,0,.22);">
        <span style="color:#f0c040;font-size:12px;font-weight:950;">${T.bestClip}</span>
        <span style="color:#7ab0e0;font-family:monospace;font-weight:900;">${this.fmt(c.tSec)}</span>
        <span style="font-weight:900;">${escapeHtml(c.label)}</span>
      </div>`;
  }

  private clipRow(c: ClipMoment, featured: boolean): string {
    return `<div style="display:flex;gap:12px;align-items:center;padding:5px 0;${featured ? 'color:#f0c040;font-weight:900;' : ''}">
      <span style="color:#7ab0e0;font-family:monospace;font-weight:800;">${this.fmt(c.tSec)}</span>
      <span>${featured ? '★ ' : ''}${escapeHtml(c.label)}</span>
    </div>`;
  }

  private fmt(t: number): string {
    return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  }

  private verdict(summary: EndSummary): Verdict {
    const spikeOk = summary.spikesPer10Min >= 3;
    const clipOk = summary.clipMoments.length > 0;
    if (spikeOk && clipOk) {
      return {
        title: 'GO 신호',
        body: '자동 지표상 집단 웃음 스파이크와 클립 후보가 모두 잡혔습니다. 종료 후 자발적인 재시작 반응과 설문 내용을 함께 확인하세요.',
        color: '#5fb85f',
        bg: 'rgba(95,184,95,.12)',
      };
    }
    if (spikeOk || clipOk) {
      return {
        title: 'PIVOT 신호',
        body: '한쪽 지표는 살아 있습니다. 튜닝 패널에서 이동, 사서, 소음 값 중 하나만 바꿔 다음 판과 비교하세요.',
        color: '#f0c040',
        bg: 'rgba(240,192,64,.12)',
      };
    }
    return {
      title: 'KILL 위험',
      body: '자동 지표상 웃음 스파이크와 클립 후보가 모두 약합니다. 외부인 2그룹에서도 같다면 핵심 가설을 접는 쪽을 검토하세요.',
      color: '#e05050',
      bg: 'rgba(224,80,80,.12)',
    };
  }

  private verdictBlock(verdict: Verdict): string {
    return `
      <div style="margin-top:12px;border:1px solid ${verdict.color}88;border-radius:10px;background:${verdict.bg};padding:12px 16px;box-shadow:0 12px 32px rgba(0,0,0,.24);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="font-size:12px;color:#b7a89a;font-weight:900;">${T.verdict}</div>
            <div style="font-size:22px;color:${verdict.color};font-weight:950;margin-top:2px;">${verdict.title}</div>
          </div>
          <div style="font-size:13px;color:#f6efe5;line-height:1.45;max-width:560px;">${escapeHtml(verdict.body)}</div>
        </div>
      </div>`;
  }

  private experimentRead(summary: EndSummary): ExperimentRead {
    const clipCount = summary.clipMoments.length;
    const spikePass = summary.spikesPer10Min >= 3;
    const clipPass = clipCount >= 1;
    const arrestWatch = summary.arrests >= 3 && summary.arrests <= 7;
    const arrestTooHigh = summary.arrests >= 8;
    const loopPass = summary.reason === 'globe-banked' || summary.score >= 600;
    const passCount = [spikePass, clipPass, arrestWatch, loopPass].filter(Boolean).length;
    const headline = passCount >= 4 ? '가설 재현 확인 단계' : passCount >= 2 ? '한 변수 조정 후 재테스트' : '핵심 재미 반응 부족';
    const color = passCount >= 4 ? '#5fb85f' : passCount >= 2 ? '#f0c040' : '#e05050';
    const body =
      passCount >= 4
        ? '다음 판을 같은 조건으로 한 번 더 돌려 외부인 반응이 재현되는지 확인하세요.'
        : passCount >= 2
          ? '하나의 변수만 바꾸고 같은 관찰 포인트를 비교하세요. 여러 값을 동시에 바꾸면 원인이 흐려집니다.'
          : '첫 사고까지의 시간, 사서 압박, 마이크 반응 중 하나를 강하게 바꿔야 합니다.';
    return {
      headline,
      body,
      color,
      rows: [
        {
          label: '웃음 스파이크',
          value: `${summary.spikesPer10Min.toFixed(1)}/10분`,
          status: spikePass ? 'pass' : summary.spikesPer10Min >= 1.5 ? 'watch' : 'fail',
          note: spikePass ? 'Go 기준 통과' : '마이크 반응과 사건 빈도 확인',
        },
        {
          label: '클립 후보',
          value: `${clipCount}개`,
          status: clipPass ? 'pass' : 'fail',
          note: clipPass ? '설문에서 기억 장면 확인' : '첫 사고와 추격을 더 빠르게',
        },
        {
          label: '체포 압박',
          value: `${summary.arrests}회`,
          status: arrestTooHigh ? 'watch' : arrestWatch ? 'pass' : 'watch',
          note: arrestTooHigh ? '웃기기 전에 답답할 수 있음' : arrestWatch ? '압박 빈도 적정' : '사서 민감도 상향 후보',
        },
        {
          label: '코어 루프',
          value: summary.reason === 'globe-banked' ? '지구본 성공' : `${summary.score}점`,
          status: loopPass ? 'pass' : 'watch',
          note: loopPass ? '반출 루프 확인' : '책 반납과 지구본 유도 강화',
        },
      ],
    };
  }

  private experimentReadBlock(read: ExperimentRead): string {
    const colorOf = (status: 'pass' | 'watch' | 'fail') =>
      status === 'pass' ? '#5fb85f' : status === 'watch' ? '#f0c040' : '#e05050';
    const labelOf = (status: 'pass' | 'watch' | 'fail') => (status === 'pass' ? '통과' : status === 'watch' ? '관찰' : '위험');
    return `
      <div style="margin-top:10px;border:1px solid ${read.color}66;border-radius:10px;background:rgba(10,10,14,.52);padding:12px 14px;">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="font-size:11px;color:#b7a89a;font-weight:950;">${T.experimentRead}</div>
            <div style="font-size:17px;color:${read.color};font-weight:950;margin-top:3px;">${escapeHtml(read.headline)}</div>
          </div>
          <div style="font-size:12px;color:#d8cbbd;line-height:1.45;max-width:520px;">${escapeHtml(read.body)}</div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-top:10px;">
          ${read.rows
            .map((row) => {
              const color = colorOf(row.status);
              return `<div style="border:1px solid ${color}55;border-radius:8px;background:${color}12;padding:8px 9px;min-height:82px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                  <span style="font-size:11px;color:#b7a89a;font-weight:900;">${escapeHtml(row.label)}</span>
                  <span style="font-size:10px;color:${color};font-weight:950;">${labelOf(row.status)}</span>
                </div>
                <div style="font-size:18px;color:${color};font-weight:950;margin-top:4px;">${escapeHtml(row.value)}</div>
                <div style="font-size:11px;color:#e8ddd0;line-height:1.35;margin-top:3px;">${escapeHtml(row.note)}</div>
              </div>`;
            })
            .join('')}
        </div>
      </div>`;
  }

  private clipReport(summary: EndSummary, best: ClipMoment | null): ClipReport {
    const clipCount = summary.clipMoments.length;
    const score =
      summary.spikesPer10Min * 11 +
      Math.min(clipCount, 8) * 7 +
      Math.min(summary.arrests, 10) * 2 +
      (summary.reason === 'globe-banked' ? 18 : 0);
    const grade = score >= 115 ? 'S' : score >= 82 ? 'A' : score >= 54 ? 'B' : 'C';
    const color = grade === 'S' ? '#5fb85f' : grade === 'A' ? '#7ab0e0' : grade === 'B' ? '#f0c040' : '#e05050';
    const title =
      grade === 'S'
        ? '바로 쇼츠로 잘라낼 수 있는 판'
        : grade === 'A'
          ? '클립 후보가 충분한 판'
          : grade === 'B'
            ? '한두 장면은 살아있는 판'
            : '클립 반응이 약한 판';
    const body =
      grade === 'S'
        ? '웃음 스파이크, 사건, 결말이 모두 잡혔습니다. 녹화가 있다면 베스트 클립부터 먼저 자르세요.'
        : grade === 'A'
          ? '시청자가 이해할 만한 사건 반응은 있습니다. 다음 판에서 같은 맵으로 재현성을 확인하세요.'
          : grade === 'B'
            ? '하이라이트는 있지만 빈 시간이 깁니다. 사서 민감도나 지구본 루트를 한 단계 더 공격적으로 조정하세요.'
            : '아직 판매용 영상으로는 약합니다. 맵 설명, 첫 사고, 강한 추격을 더 빠르게 만들어야 합니다.';
    const fallback = best ? [best] : summary.clipMoments.slice(-1);
    const cuts = (summary.clipMoments.length ? summary.clipMoments : fallback)
      .slice(-5)
      .map((c) => `${this.fmt(Math.max(0, c.tSec - 3))}-${this.fmt(c.tSec + 7)} ${c.label}`);
    return { grade, title, body, color, cuts };
  }

  private clipReportBlock(report: ClipReport): string {
    const cutHtml = report.cuts.length
      ? report.cuts.map((cut) => `<div style="font-size:12px;color:#f6efe5;line-height:1.55;">${escapeHtml(cut)}</div>`).join('')
      : '<div style="font-size:12px;color:#b7a89a;line-height:1.55;">추천 컷 후보 없음</div>';
    return `
      <div style="display:grid;grid-template-columns:150px 1fr;gap:10px;margin-top:10px;border:1px solid ${report.color}66;border-radius:10px;background:rgba(10,10,14,.52);padding:12px 14px;">
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;border-right:1px solid rgba(255,255,255,.08);padding-right:12px;">
          <div style="font-size:11px;color:#b7a89a;font-weight:950;">${T.clipReport}</div>
          <div style="font-size:46px;line-height:1;color:${report.color};font-weight:950;margin-top:4px;">${escapeHtml(report.grade)}</div>
        </div>
        <div>
          <div style="font-size:17px;color:${report.color};font-weight:950;">${escapeHtml(report.title)}</div>
          <div style="font-size:12px;color:#d8cbbd;line-height:1.5;margin-top:4px;">${escapeHtml(report.body)}</div>
          <div style="margin-top:8px;border-top:1px solid rgba(255,255,255,.08);padding-top:7px;">
            <div style="font-size:11px;color:#7ab0e0;font-weight:950;margin-bottom:4px;">추천 컷 범위</div>
            ${cutHtml}
          </div>
        </div>
      </div>`;
  }

  private coach(summary: EndSummary): Coach {
    if (summary.spikesPer10Min >= 6 && summary.arrests >= 8) {
      return {
        title: '웃음은 강함, 피로만 낮추기',
        body: '체포가 너무 많습니다. 사서 속도나 소음 감도를 한 단계 낮춰 지구본 반출까지 갈 수 있는지를 확인하세요.',
      };
    }
    if (summary.spikesPer10Min < 3 && summary.clipMoments.length >= 3) {
      return {
        title: '사건은 있음, 마이크 반응 키우기',
        body: '클립 후보는 있지만 집단 스파이크가 약합니다. shout 임계값이나 소리 보상을 낮춰 더 쉽게 반응하게 해보세요.',
      };
    }
    if (summary.score < 300 && summary.arrests <= 2) {
      return {
        title: '위험이 약함, 사서를 더 붙이기',
        body: '플레이어가 조용히 오래 머무는 신호입니다. 사서 조사 속도와 talk 소음 범위를 올려 압박을 만드세요.',
      };
    }
    if (summary.reason === 'globe-banked') {
      return {
        title: '성공 루프 확인, 같은 세팅 재현',
        body: '반출 성공까지 도달했습니다. 같은 세팅으로 다른 그룹에도 돌려 웃음 스파이크가 재현되는지 보세요.',
      };
    }
    return {
      title: '한 변수만 바꿔 재테스트',
      body: '다음 판에서는 이동감, 사서 민감도, 소음 범위 중 하나만 바꿔 로그 차이를 비교하세요.',
    };
  }

  private nextRunChecklist(summary: EndSummary): string[] {
    const keepMap = summary.reason === 'globe-banked' || summary.spikesPer10Min >= 3;
    const difficulty =
      summary.arrests >= 8
        ? '사서 속도 또는 소음 범위 1단계 낮추기'
        : summary.arrests <= 1 && summary.spikesPer10Min < 3
          ? '사서 민감도 또는 talk 소음 범위 1단계 올리기'
          : '튜닝 수치를 유지하고 같은 조건으로 재실행';
    const voice =
      summary.spikesPer10Min < 3 ? 'shout 임계값을 조금 낮춰 반응성 올리기' : '마이크 캘리브레이션은 그대로 유지';
    return [keepMap ? '같은 맵으로 재현성 확인' : '첫 사고가 많은 맵으로 교체', difficulty, voice];
  }

  private shareLine(summary: EndSummary, verdict: { title: string }, best: ClipMoment | null): string {
    const result = summary.reason === 'globe-banked' ? '지구본 반출 성공' : '시간 종료';
    const clip = best ? ` 베스트 ${this.fmt(best.tSec)} "${best.label}"` : '';
    return `SHHH! ${result} · ${summary.score}점 · 체포 ${summary.arrests}회 · 웃음 스파이크 ${summary.spikesPer10Min.toFixed(1)}/10분 · ${verdict.title}.${clip}`;
  }

  private uploadPack(
    summary: EndSummary,
    verdict: { title: string },
    best: ClipMoment | null,
    report: ClipReport,
    shareLine: string,
  ): UploadPack {
    const result = summary.reason === 'globe-banked' ? '지구본 반출 성공' : '시간 종료';
    const titleMoment = best ? best.label.replace(/[.!?。！？]+$/u, '') : result;
    const title = `목소리 내면 죽는 협동 잠입 게임 - ${titleMoment}`;
    const caption = [
      shareLine,
      `클립 등급 ${report.grade}: ${report.title}`,
      '마이크 볼륨이 이동 동력이고, 웃음소리까지 사서를 부릅니다.',
    ].join('\n');
    const cut = report.cuts[0] ? `추천 첫 컷: ${report.cuts[0]}` : '추천 첫 컷: 녹화에서 첫 추격 또는 첫 체포 장면을 사용';
    return {
      title,
      caption,
      hashtags: '#SHHH #쉿 #협동게임 #잠입코미디 #인디게임 #스팀게임',
      cut,
    };
  }

  private copyClips(el: HTMLElement, summary: EndSummary): void {
    const lines = [
      `SHHH! ${summary.sessionId} | score ${summary.score} | spikes/10m ${summary.spikesPer10Min.toFixed(1)}`,
      ...summary.clipMoments.slice(-14).map((c) => `${this.fmt(c.tSec)} ${c.label}`),
    ];
    this.writeClipboard(el, lines.join('\n'));
  }

  private copyShorts(el: HTMLElement, summary: EndSummary, report: ClipReport): void {
    const lines = [
      `SHHH! 쇼츠 컷 리스트 · 등급 ${report.grade}`,
      report.title,
      `세션 ${summary.sessionId} · ${summary.score}점 · 스파이크 ${summary.spikesPer10Min.toFixed(1)}/10분`,
      '',
      ...report.cuts.map((cut, i) => `${i + 1}. ${cut}`),
      '',
      report.body,
    ];
    this.writeClipboard(el, lines.join('\n'));
  }

  private copyUploadPack(el: HTMLElement, pack: UploadPack, summary: EndSummary, report: ClipReport): void {
    const lines = [
      '[제목]',
      pack.title,
      '',
      '[설명]',
      pack.caption,
      '',
      '[권장 컷]',
      pack.cut,
      ...report.cuts.slice(1).map((cut, i) => `${i + 2}. ${cut}`),
      '',
      '[세션 지표]',
      `세션 ${summary.sessionId} · ${summary.score}점 · 체포 ${summary.arrests}회 · 웃음 스파이크 ${summary.spikesPer10Min.toFixed(1)}/10분`,
      '',
      '[해시태그]',
      pack.hashtags,
    ];
    this.writeClipboard(el, lines.join('\n'));
  }

  private copyNextPlan(
    el: HTMLElement,
    summary: EndSummary,
    verdict: { title: string },
    coach: Coach,
    checklist: string[],
    experiment: ExperimentRead,
  ): void {
    const lines = [
      'SHHH! 다음 판 플랜',
      `세션 ${summary.sessionId} · ${verdict.title}`,
      `현재 지표: ${summary.score}점 / 체포 ${summary.arrests}회 / 웃음 스파이크 ${summary.spikesPer10Min.toFixed(1)}/10분`,
      '',
      `실험 판정 근거: ${experiment.headline}`,
      experiment.body,
      ...experiment.rows.map((row) => `- ${row.label}: ${row.value} (${row.status}) ${row.note}`),
      '',
      coach.title,
      coach.body,
      '',
      ...checklist.map((item) => `- ${item}`),
    ];
    this.writeClipboard(el, lines.join('\n'));
  }

  private copyRecap(el: HTMLElement, summary: EndSummary, verdict: { title: string; body: string }, best: ClipMoment | null): void {
    const lines = [
      'SHHH! 결과 요약',
      `점수 ${summary.score} · 체포 ${summary.arrests}회 · 10분당 스파이크 ${summary.spikesPer10Min.toFixed(1)}`,
      `판정: ${verdict.title}`,
      best ? `베스트 클립: ${this.fmt(best.tSec)} ${best.label}` : '베스트 클립: 없음',
      `세션: ${summary.sessionId}`,
      '',
      verdict.body,
      '',
      ...summary.clipMoments.slice(-5).map((c) => `- ${this.fmt(c.tSec)} ${c.label}`),
    ];
    this.writeClipboard(el, lines.join('\n'));
  }

  private writeClipboard(el: HTMLElement, text: string): void {
    const done = el.querySelector('[data-r=copydone]') as HTMLElement | null;
    const write = navigator.clipboard?.writeText(text);
    if (!write) {
      if (done) done.textContent = text;
      return;
    }
    void write.then(
      () => {
        if (done) done.textContent = T.copied;
      },
      () => {
        if (done) done.textContent = text;
      },
    );
  }

  private drawSparkline(cv: HTMLCanvasElement, s: EndSummary): void {
    const ctx = cv.getContext('2d')!;
    ctx.clearRect(0, 0, cv.width, cv.height);
    const n = s.vSeries.length;
    ctx.strokeStyle = 'rgba(255,255,255,.08)';
    ctx.lineWidth = 1;
    for (let y = 16; y < cv.height; y += 16) {
      ctx.beginPath();
      ctx.moveTo(8, y);
      ctx.lineTo(cv.width - 8, y);
      ctx.stroke();
    }
    ctx.strokeStyle = '#5fb85f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = (i / Math.max(1, n - 1)) * (cv.width - 16) + 8;
      const y = cv.height - 12 - s.vSeries[i] * (cv.height - 24);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    if (n > 0) ctx.stroke();
    ctx.fillStyle = '#e05050';
    for (const t of s.spikeTimesSec) {
      const x = (t / Math.max(1, s.durationSec)) * (cv.width - 16) + 8;
      ctx.beginPath();
      ctx.arc(x, 12, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#b7a89a';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(n > 0 ? T.spark : T.noSeries, 10, cv.height - 7);
  }

  private mountSurvey(host: HTMLElement, summary: EndSummary): void {
    if (!this.onSurveySubmit) return;
    const quickPicks = summary.clipMoments.slice(-5).reverse();
    const pickHtml = quickPicks
      .map(
        (c, idx) =>
          `<button data-pick="${idx}" class="shhh-btn secondary" style="font-size:13px;padding:6px 10px;text-align:left;white-space:normal;line-height:1.25;">${escapeHtml(this.fmt(c.tSec))} ${escapeHtml(c.label)}</button>`,
      )
      .join('');
    host.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:10px;align-items:center;background:rgba(10,10,14,.54);border:1px solid rgba(255,255,255,.08);padding:14px 18px;border-radius:10px;margin-top:12px;">
        <div style="font-size:14px;color:#ddd;font-weight:800;">${T.surveyQ}</div>
        <div style="font-size:12px;color:#b7a89a;">${T.quickHint}</div>
        <div style="font-size:12px;color:#f0c040;font-weight:900;align-self:flex-start;width:min(620px,74vw);">${T.quickPick}</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(148px,1fr));gap:6px;width:min(620px,74vw);" aria-label="${T.quickPick}">
          ${pickHtml}
          <button data-pick-none="1" class="shhh-btn secondary" style="font-size:13px;padding:6px 10px;">${T.noMoment}</button>
        </div>
        <label style="display:flex;flex-direction:column;gap:5px;font-size:12px;color:#b7a89a;width:min(620px,74vw);">
          ${T.customMoment}
          <textarea class="shhh-textarea" data-i="clip" rows="2" style="width:100%;resize:vertical;box-sizing:border-box;"></textarea>
        </label>
        <div style="font-size:14px;color:#ddd;">${T.fun}:
          <span data-r="funset">
            ${[1, 2, 3, 4, 5].map((i) => `<button data-fun="${i}" class="shhh-btn secondary" style="font-size:14px;padding:5px 10px;margin-left:4px;">${i}</button>`).join('')}
          </span>
        </div>
        <div data-r="done" style="color:#5fb85f;font-size:13px;"></div>
      </div>`;
    const input = host.querySelector('[data-i=clip]') as HTMLTextAreaElement;
    const setSelected = (target: HTMLElement | null) => {
      host.querySelectorAll('[data-pick], [data-pick-none]').forEach((b) => {
        (b as HTMLElement).style.borderColor = 'rgba(255,255,255,.16)';
        (b as HTMLElement).style.background = 'rgba(255,255,255,.06)';
      });
      if (target) {
        target.style.borderColor = '#f0c040';
        target.style.background = 'rgba(240,192,64,.18)';
      }
    };
    host.querySelectorAll('[data-pick]').forEach((b) =>
      b.addEventListener('click', () => {
        const pick = quickPicks[Number((b as HTMLElement).dataset.pick)];
        input.value = pick ? `${this.fmt(pick.tSec)} ${pick.label}` : '';
        setSelected(b as HTMLElement);
      }),
    );
    host.querySelector('[data-pick-none]')?.addEventListener('click', () => {
      input.value = T.noMoment;
      setSelected(host.querySelector('[data-pick-none]') as HTMLElement);
    });
    host.querySelectorAll('[data-fun]').forEach((b) =>
      b.addEventListener('click', async () => {
        const fun = Number((b as HTMLElement).dataset.fun);
        const clip = input.value.trim();
        const done = host.querySelector('[data-r=done]') as HTMLElement;
        const buttons = [...host.querySelectorAll('[data-fun]')] as HTMLButtonElement[];
        buttons.forEach((funButton) => (funButton.disabled = true));
        done.style.color = '#f0c040';
        done.textContent = T.submitting;
        try {
          const ok = (await this.onSurveySubmit?.(clip, fun)) !== false;
          if (!ok) throw new Error('survey rejected');
          (b as HTMLElement).style.borderColor = '#5fb85f';
          done.style.color = '#5fb85f';
          done.textContent = T.submitted;
        } catch {
          buttons.forEach((funButton) => (funButton.disabled = false));
          done.style.color = '#e05050';
          done.textContent = T.submitFailed;
        }
      }),
    );
  }

  hide(): void {
    this.el?.remove();
    this.el = null;
  }
}
