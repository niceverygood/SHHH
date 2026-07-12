// Party-size copy tests keep real-player recommendations distinct from bot harness sessions.
import { describe, expect, it } from 'vitest';
import { shiftPartyGuidance } from '../shared/logic/shift-balance';
import {
  shiftPartyGuidanceCopy,
  shiftRestartButtonCopy,
  shiftStartButtonCopy,
} from '../client/src/ui/party-guidance';

describe('shift party-size UX', () => {
  it('labels four humans as the best composition while smaller sessions remain playable', () => {
    expect(shiftPartyGuidanceCopy(shiftPartyGuidance(4))).toContain('4인 베스트');
    expect(shiftStartButtonCopy(shiftPartyGuidance(4))).toBe('4인 베스트로 시작');
    expect(shiftStartButtonCopy(shiftPartyGuidance(3))).toContain('3인으로 시작');
    expect(shiftStartButtonCopy(shiftPartyGuidance(2))).toContain('2인으로 시작');
    expect(shiftStartButtonCopy(shiftPartyGuidance(1))).toBe('교대 근무는 2명부터 시작');
    expect(shiftRestartButtonCopy(shiftPartyGuidance(4))).toBe('4인 베스트로 한 판 더');
    expect(shiftPartyGuidanceCopy(shiftPartyGuidance(4, 0, 4))).toContain('운반 3 + 미끼 0');
  });

  it('never counts harness bots as the four-person fun recommendation', () => {
    const testParty = shiftPartyGuidance(4, 3);
    expect(testParty.recommended).toBe(false);
    expect(shiftPartyGuidanceCopy(testParty)).toContain('실제 사람 1명 + 테스트 봇 3명');
    expect(shiftStartButtonCopy(testParty)).toBe('테스트 구성으로 시작');
  });
});
