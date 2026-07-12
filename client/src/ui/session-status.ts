// Persistent WebSocket and browser-focus status layer for live multiplayer sessions.
import type { ConnectionState, NetClient } from '../net/client';

const CONNECTION_COPY: Record<ConnectionState, string> = {
  connected: '서버 연결됨',
  reconnecting: '재접속 중 · 15초간 자리 보존',
  failed: '서버 연결 끊김',
};

export class SessionStatus {
  private readonly root: HTMLDivElement;
  private readonly connectionEl: HTMLDivElement;
  private readonly connectionText: HTMLSpanElement;
  private readonly reloadButton: HTMLButtonElement;
  private readonly focusWarning: HTMLDivElement;
  private state: ConnectionState | null = null;

  constructor(private readonly net: NetClient, parent: HTMLElement = document.body) {
    this.root = document.createElement('div');
    this.root.className = 'session-status-layer';
    this.root.innerHTML = `
      <div class="connection-pill" data-r="connection" role="status" aria-live="polite">
        <span class="connection-dot" aria-hidden="true"></span>
        <span data-r="connection-text">${CONNECTION_COPY.connected}</span>
        <button type="button" data-r="reload" hidden>새로고침</button>
      </div>
      <div class="focus-warning" data-r="focus" role="alert" hidden>
        <span aria-hidden="true">!</span>
        <div><strong>게임 탭으로 돌아오세요</strong><small>키 입력은 포커스된 탭에서만 작동합니다.</small></div>
      </div>`;
    parent.appendChild(this.root);
    this.connectionEl = this.root.querySelector('[data-r="connection"]')!;
    this.connectionText = this.root.querySelector('[data-r="connection-text"]')!;
    this.reloadButton = this.root.querySelector('[data-r="reload"]')!;
    this.focusWarning = this.root.querySelector('[data-r="focus"]')!;
    this.reloadButton.addEventListener('click', () => location.reload());

    const previousConnectionHandler = net.handlers.onConnectionState;
    net.handlers.onConnectionState = (state) => {
      previousConnectionHandler?.(state);
      this.setState(state);
    };
    window.addEventListener('blur', (event) => {
      // GameMenu emits a synthetic blur solely to clear held movement keys.
      if (event.isTrusted) this.setFocusWarning(true);
    });
    window.addEventListener('focus', () => this.setFocusWarning(false));
    document.addEventListener('visibilitychange', () => this.setFocusWarning(document.hidden));

    this.setState(net.connectionState);
  }

  private setState(state: ConnectionState): void {
    this.state = state;
    this.connectionEl.dataset.state = state;
    this.connectionText.textContent = CONNECTION_COPY[state];
    this.reloadButton.hidden = state !== 'failed';
  }

  private setFocusWarning(show: boolean): void {
    this.focusWarning.hidden = !show;
  }
}
