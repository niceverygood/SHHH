// First-run four-step onboarding and replayable How to Play dialog.

// Bump when a material rule changes so returning players see the new mode exactly once.
const ONBOARDING_STORAGE_KEY = 'shhh:onboarding:v3';

interface HowToStep {
  kicker: string;
  title: string;
  copy: string;
  visual: string;
  tips: Array<{ key: string; text: string }>;
}

const STEPS: HowToStep[] = [
  {
    kicker: '01 · 목소리가 엔진',
    title: '방향은 손으로, 속도는 목소리로',
    copy: 'WASD로 가고 싶은 방향을 잡은 뒤 허밍하거나 말해보세요. 크게 외칠수록 빨라지고, 고함에 들어서는 순간 대시합니다.',
    visual: `
      <div class="howto-meter" aria-hidden="true">
        <span class="howto-meter-fill"></span>
        <i style="left:12%"></i><i style="left:35%"></i><i style="left:70%"></i>
      </div>
      <div class="howto-band-labels" aria-hidden="true"><span>침묵</span><span>속삭임</span><span>말</span><span>고함!</span></div>`,
    tips: [
      { key: 'WASD', text: '이동 방향' },
      { key: '허밍', text: '조용하고 느리게' },
      { key: '고함', text: '빠른 대시, 큰 위험' },
    ],
  },
  {
    kicker: '02 · 소리는 흔적',
    title: '내가 낸 모든 소리가 미스 쉿을 부릅니다',
    copy: '목소리와 충돌은 소음 파동으로 퍼집니다. 파동이 클수록 멀리서도 들키니, 도망칠 때와 숨을 때를 구분하세요.',
    visual: `
      <div class="howto-noise" aria-hidden="true">
        <span class="noise-ring noise-ring--outer"></span><span class="noise-ring noise-ring--inner"></span>
        <span class="noise-player">• •</span><span class="noise-librarian">쉿!</span>
      </div>`,
    tips: [
      { key: 'SPACE', text: '목소리를 내도 그 자리에 고정' },
      { key: '소음 링', text: '위험 반경을 눈으로 확인' },
      { key: '서가 충돌', text: '연쇄 소음에 주의' },
    ],
  },
  {
    kicker: '03 · 함께 영차',
    title: '외치고, 버티고, 반납 트럭으로',
    copy: '책은 주워서 출구에 넣고, 황금 지구본은 화면에 표시된 필요 인원만 가까이서 외치면 듭니다. 남는 러너는 미끼가 되고, 운반자의 목소리가 작아지면 그대로 추락합니다.',
    visual: `
      <div class="howto-heist" aria-hidden="true">
        <span class="heist-player">• •</span><span class="heist-globe">◎</span><span class="heist-player">• •</span>
        <span class="heist-arrow">→</span><span class="heist-truck">반납 트럭</span>
      </div>`,
    tips: [
      { key: '필요 인원만 고함', text: '나머지는 술래 미끼' },
      { key: '말 이상 유지', text: '운반 중 떨어뜨리지 않기' },
      { key: '🎧', text: '헤드폰 + 디스코드 필수' },
    ],
  },
  {
    kicker: '04 · 두 가지 플레이',
    title: '협동하거나, 사서를 서로 넘기거나',
    copy: '사서 교대 근무는 실제 사람 4명이 베스트입니다. 술래 1명, 지구본 운반 2명, 미끼 1명의 역할이 동시에 완성됩니다. 3인은 좋은 축약판이고 2인은 빠른 연습전이며, 잡힌 플레이어가 다음 술래가 됩니다.',
    visual: `
      <div class="howto-modes" aria-hidden="true">
        <div class="howto-mode-side howto-mode-side--coop">
          <strong>협동 원정</strong><span>🎤 + 🎤 + 🎤</span><small>미스 쉿을 피해 함께 반출</small>
        </div>
        <span class="howto-mode-divider">또는</span>
        <div class="howto-mode-side howto-mode-side--shift">
          <strong>사서 교대 근무 · 4인 베스트</strong><span>📕 + 🎤🎤🎤</span><small>술래 1 · 운반 2 · 미끼 1</small>
        </div>
      </div>`,
    tips: [
      { key: '4인 베스트', text: '운반 2 + 미끼 1 + 술래 1' },
      { key: '3인 지원', text: '운반 1 + 미끼 1 + 술래 1' },
      { key: '2인 연습', text: '빠른 1대1 태그 릴레이' },
    ],
  },
];

function hasCompletedOnboarding(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_STORAGE_KEY) === 'complete';
  } catch {
    return false;
  }
}

function markOnboardingComplete(): void {
  try {
    localStorage.setItem(ONBOARDING_STORAGE_KEY, 'complete');
  } catch {
    // The onboarding can still be dismissed when browser storage is unavailable.
  }
}

export class HowToDialog {
  private readonly dialog: HTMLDialogElement;
  private step = 0;
  private firstRun = false;
  private pendingResolve: (() => void) | null = null;

  constructor(parent: HTMLElement = document.body) {
    this.dialog = document.createElement('dialog');
    this.dialog.className = 'product-dialog howto-dialog';
    this.dialog.setAttribute('aria-labelledby', 'howto-title');
    parent.appendChild(this.dialog);
    this.dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.finish();
    });
    this.dialog.addEventListener('click', (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('[data-action]');
      if (!button) return;
      const action = button.dataset.action;
      if (action === 'next') this.goTo(Math.min(STEPS.length - 1, this.step + 1));
      if (action === 'back') this.goTo(Math.max(0, this.step - 1));
      if (action === 'skip' || action === 'done' || action === 'close') this.finish();
      if (action === 'step') this.goTo(Number(button.dataset.step));
    });
  }

  async showFirstRun(skipForAutomation: boolean): Promise<void> {
    if (skipForAutomation || hasCompletedOnboarding()) return;
    await this.open(true);
  }

  open(firstRun = false): Promise<void> {
    if (this.dialog.open) return Promise.resolve();
    this.firstRun = firstRun;
    this.step = 0;
    this.render();
    this.dialog.showModal();
    this.dialog.querySelector<HTMLButtonElement>('[data-action="next"]')?.focus();
    return new Promise((resolve) => {
      this.pendingResolve = resolve;
    });
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  private goTo(step: number): void {
    if (!Number.isInteger(step) || step < 0 || step >= STEPS.length) return;
    this.step = step;
    this.render();
    this.dialog.querySelector<HTMLButtonElement>('[data-action="next"], [data-action="done"]')?.focus();
  }

  private render(): void {
    const step = STEPS[this.step];
    const isLast = this.step === STEPS.length - 1;
    this.dialog.innerHTML = `
      <div class="modal-card modal-card--howto">
        <header class="modal-header howto-header">
          <div>
            <p class="eyebrow">${step.kicker}</p>
            <h2 class="modal-title" id="howto-title">${step.title}</h2>
          </div>
          ${this.firstRun ? '' : '<button class="modal-close" type="button" data-action="close" aria-label="게임 방법 닫기">×</button>'}
        </header>

        <div class="howto-visual">${step.visual}</div>
        <p class="howto-copy">${step.copy}</p>
        <div class="howto-tips" aria-label="핵심 요약">
          ${step.tips
            .map(
              (tip) => `<div class="howto-tip"><kbd>${tip.key}</kbd><span>${tip.text}</span></div>`,
            )
            .join('')}
        </div>

        <div class="howto-progress" aria-label="총 ${STEPS.length}단계 중 ${this.step + 1}단계">
          ${STEPS.map(
            (_, index) => `<button type="button" class="howto-dot${index === this.step ? ' is-active' : ''}"
              data-action="step" data-step="${index}" aria-label="${index + 1}단계 보기"
              ${index === this.step ? 'aria-current="step"' : ''}></button>`,
          ).join('')}
          <span>${this.step + 1} / ${STEPS.length}</span>
        </div>

        <footer class="modal-actions modal-actions--onboarding">
          <div>
            ${this.firstRun ? '<button class="text-button" type="button" data-action="skip">건너뛰기</button>' : ''}
          </div>
          <div class="button-row button-row--flush">
            <button class="ui-button ui-button--secondary" type="button" data-action="back" ${this.step === 0 ? 'disabled' : ''}>이전</button>
            <button class="ui-button" type="button" data-action="${isLast ? 'done' : 'next'}">${isLast ? '도서관 입장 준비' : '다음'}</button>
          </div>
        </footer>
      </div>`;
  }

  private finish(): void {
    if (this.firstRun) markOnboardingComplete();
    if (this.dialog.open) this.dialog.close();
    this.pendingResolve?.();
    this.pendingResolve = null;
  }
}
