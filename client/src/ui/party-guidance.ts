// Party-size UX copy: presents four actual people as the fun target without blocking smaller sessions.
import type { ShiftPartyGuidance } from '../../../shared/logic/shift-balance';

export function shiftPartyGuidanceCopy(party: ShiftPartyGuidance): string {
  if (party.botPlayers > 0) {
    return `테스트 구성 · 실제 사람 ${party.humanPlayers}명 + 테스트 봇 ${party.botPlayers}명. ` +
      `봇은 웃음과 비명을 만들지 않아 4인 베스트 인원에는 포함되지 않습니다.`;
  }
  if (party.status === 'best') {
    return `4인 베스트 · 술래 1 + 지구본 운반 ${party.carrierCount} + 미끼 ${party.baitCount}. ` +
      `역할 충돌과 음성 사고가 가장 많이 생깁니다.`;
  }
  if (party.status === 'good') {
    return `3인 좋은 조합 · 술래 1 + 운반 ${party.carrierCount} + 미끼 ${party.baitCount}. ` +
      `한 명이 더 오면 영차 협동까지 완성됩니다.`;
  }
  if (party.status === 'duel') {
    return '2인 연습전 · 빠른 1대1 태그 릴레이입니다. 협동과 음성 혼돈은 실제 사람 4명에서 가장 살아납니다.';
  }
  return '사서 교대 근무는 총 2명부터 시작할 수 있습니다. 실제 사람 4명이 가장 재미있는 추천 구성입니다.';
}

export function shiftStartButtonCopy(party: ShiftPartyGuidance): string {
  if (!party.canStart) return '교대 근무는 2명부터 시작';
  if (party.botPlayers > 0) return '테스트 구성으로 시작';
  if (party.recommended) return '4인 베스트로 시작';
  return `${party.humanPlayers}인으로 시작 · 4인 베스트`;
}

export function shiftRestartButtonCopy(party: ShiftPartyGuidance): string {
  if (!party.canStart) return '협동 모드를 선택하세요';
  if (party.botPlayers > 0) return '테스트 구성으로 한 판 더';
  if (party.recommended) return '4인 베스트로 한 판 더';
  return `${party.humanPlayers}인으로 한 판 더 · 4인 베스트`;
}
