// ESC personal menu: blocks only this client's gameplay keys while the online session continues.
import type { HowToDialog } from './onboarding';
import type { SettingsDialog } from './settings';

const GAMEPLAY_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'KeyJ',
  'KeyK',
  'Backquote',
]);

export class GameMenu {
  private readonly dialog: HTMLDialogElement;

  constructor(
    private readonly howTo: HowToDialog,
    private readonly settings: SettingsDialog,
    parent: HTMLElement = document.body,
  ) {
    this.dialog = document.createElement('dialog');
    this.dialog.className = 'product-dialog pause-dialog';
    this.dialog.setAttribute('aria-labelledby', 'pause-title');
    this.dialog.innerHTML = `
      <div class="modal-card modal-card--pause">
        <div class="pause-status"><span aria-hidden="true"></span> 온라인 세션 진행 중</div>
        <p class="eyebrow">개인 메뉴</p>
        <h2 class="modal-title" id="pause-title">잠깐 숨 고르기</h2>
        <p class="pause-copy">
          이 메뉴가 열린 동안 <strong>내 이동과 가짜마이크 키만 차단</strong>됩니다.<br />
          다른 플레이어, 미스 쉿, 런 타이머는 계속 움직입니다.
        </p>
        <div class="pause-actions">
          <button class="ui-button ui-button--large" type="button" data-action="resume">게임으로 돌아가기</button>
          <button class="ui-button ui-button--secondary" type="button" data-action="howto">게임 방법</button>
          <button class="ui-button ui-button--secondary" type="button" data-action="settings">설정</button>
        </div>
        <p class="pause-hint"><kbd>ESC</kbd> 다시 눌러 바로 돌아가기</p>
      </div>`;
    parent.appendChild(this.dialog);

    this.dialog.querySelector<HTMLButtonElement>('[data-action="resume"]')?.addEventListener('click', () => this.close());
    this.dialog.querySelector<HTMLButtonElement>('[data-action="howto"]')?.addEventListener('click', () => {
      void this.howTo.open();
    });
    this.dialog.querySelector<HTMLButtonElement>('[data-action="settings"]')?.addEventListener('click', () => {
      this.settings.open();
    });
    this.dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (!this.hasChildDialogOpen()) this.close();
    });

    window.addEventListener('keydown', (event) => this.captureKeyDown(event), { capture: true });
  }

  private captureKeyDown(event: KeyboardEvent): void {
    const anyProductDialog = document.querySelector<HTMLDialogElement>('dialog.product-dialog[open]');
    const childDialogOpen = this.hasChildDialogOpen();

    if (event.code === 'Escape') {
      if (childDialogOpen) return; // the top native dialog handles Escape first
      event.preventDefault();
      event.stopImmediatePropagation();
      if (this.dialog.open) this.close();
      else this.open();
      return;
    }

    // Stop gameplay listeners beneath pause/settings/how-to dialogs while preserving native
    // button/range behavior (stopPropagation does not cancel the focused control's default action).
    if (anyProductDialog && GAMEPLAY_KEYS.has(event.code)) {
      event.stopImmediatePropagation();
      const target = event.target as HTMLElement | null;
      const isControl = Boolean(target?.closest('button, input, select, textarea'));
      if (!isControl && event.code === 'Space') event.preventDefault();
    }
  }

  private open(): void {
    if (this.dialog.open) return;
    // Input listens for blur to clear any held WASD/Space state. Synthetic keyups also clear
    // FakeMic J/K holds before the capture layer begins blocking new keydowns.
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyJ' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyK' }));
    this.dialog.showModal();
    this.dialog.querySelector<HTMLButtonElement>('[data-action="resume"]')?.focus();
    document.documentElement.dataset.localPaused = 'true';
  }

  private close(): void {
    if (this.dialog.open) this.dialog.close();
    delete document.documentElement.dataset.localPaused;
  }

  private hasChildDialogOpen(): boolean {
    return this.howTo.isOpen || this.settings.isOpen;
  }
}
