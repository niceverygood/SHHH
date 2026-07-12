// Lobby automation planner: keeps fakemic smoke-test URLs deterministic without bypassing normal room rules.
import type { GameMode } from '../../../shared/protocol';

export interface LobbyAutomationState {
  isHost: boolean;
  currentMode: GameMode;
  requestedMode: GameMode | null;
  autoStart: boolean;
  playerCount: number;
  modeSent: boolean;
  botSent: boolean;
  startSent: boolean;
}

export type LobbyAutomationAction =
  | { type: 'set-mode'; mode: GameMode }
  | { type: 'add-bot' }
  | { type: 'start' }
  | null;

export function planLobbyAutomation(state: LobbyAutomationState): LobbyAutomationAction {
  if (!state.isHost) return null;
  if (state.requestedMode && state.currentMode !== state.requestedMode) {
    return state.modeSent ? null : { type: 'set-mode', mode: state.requestedMode };
  }
  if (!state.autoStart || state.startSent) return null;
  if (state.currentMode === 'shift' && state.playerCount < 2) {
    return state.botSent ? null : { type: 'add-bot' };
  }
  return { type: 'start' };
}
