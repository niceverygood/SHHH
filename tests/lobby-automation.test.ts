// Lobby automation regression tests: legacy coop URLs and the new shift sequence both remain safe.
import { describe, expect, it } from 'vitest';
import { planLobbyAutomation } from '../client/src/ui/lobby-automation';

const BASE = {
  isHost: true,
  currentMode: 'coop' as const,
  requestedMode: null,
  autoStart: false,
  playerCount: 1,
  modeSent: false,
  botSent: false,
  startSent: false,
};

describe('lobby automation planner', () => {
  it('preserves the legacy ?autostart=1 coop shortcut without a mode parameter', () => {
    expect(planLobbyAutomation({ ...BASE, autoStart: true })).toEqual({ type: 'start' });
  });

  it('sets shift mode before adding a bot or starting', () => {
    expect(planLobbyAutomation({ ...BASE, requestedMode: 'shift', autoStart: true })).toEqual({
      type: 'set-mode',
      mode: 'shift',
    });
  });

  it('fills the second shift slot before autostart', () => {
    expect(
      planLobbyAutomation({
        ...BASE,
        currentMode: 'shift',
        requestedMode: 'shift',
        autoStart: true,
      }),
    ).toEqual({ type: 'add-bot' });
  });

  it('starts shift only once at least two players are present', () => {
    expect(
      planLobbyAutomation({
        ...BASE,
        currentMode: 'shift',
        requestedMode: 'shift',
        autoStart: true,
        playerCount: 2,
      }),
    ).toEqual({ type: 'start' });
  });

  it('can preselect a mode without autostarting', () => {
    expect(planLobbyAutomation({ ...BASE, requestedMode: 'shift' })).toEqual({
      type: 'set-mode',
      mode: 'shift',
    });
    expect(planLobbyAutomation({ ...BASE, requestedMode: 'coop' })).toBeNull();
  });
});
