# 쉿! (SHHH!) — 그레이박스 프로토타입

4인 협동 잠입 코미디 검증 장치. 심야 도서관에서 전리품을 훔친다.
**목소리 크기가 이동 동력**(허밍=저속, 말=보통, 고함=대시)이고, **모든 소리는 소음 파동**이 되어
사서 괴물 '미스 쉿'을 부른다. 마이크는 상시 개방 — 웃음소리도 소음이다.

> 검증 가설: "볼륨=동력 ∧ 소음=어그로 ∧ 마이크 상시 개방" 조합이 외부인 4인 세션에서 실제 폭소를 만드는가.

원본 음성은 절대 기기를 떠나지 않는다. 네트워크로 전송되는 것은 **볼륨 스칼라 V(0~1)뿐**이다.

**라이브 배포**: https://shhh-greybox-production.up.railway.app (Railway, HTTPS — 마이크 권한 동작)

## 로컬 실행

```bash
cd /Users/seungsoohan/Games/SHHH
npm install
npm run dev
```

- 클라이언트: http://localhost:5173 (Vite dev, `/ws`·`/api`는 8787로 프록시)
- 서버: :8787 (WS + REST)
- 프로덕션 모드 확인: `npm run build && npm start` → http://localhost:8787

## 테스트

```bash
cd /Users/seungsoohan/Games/SHHH
npm test
```

vitest 50개: `/shared` 순수 함수 전부(볼륨/추진/가청/사서/스파이크/들기) + 헤드리스 WS 통합
(룸 동기화, 사서 유인·체포, 봇 협동 들기, 라이브 튜닝, 텔레메트리/설문 API).

## 자기검증 하네스 (마이크 없이)

| 수단 | 방법 |
|---|---|
| 가짜 마이크 | `?fakemic=1` — J 홀드=말, K 홀드=고함. 캘리브레이션 자동 통과 |
| 스크립트 볼륨 | `?fakescript=lure` (5초 침묵→2초 고함→침묵), `talker`, `shouter`, `quiet` |
| 조인 자동화 | `?fakemic=1&create=1&name=A&autostart=1` / `?fakemic=1&join=CODE&name=B` |
| 봇 | 로비 "봇 추가" 또는 튜닝 패널. 패널의 "봇 전원 shout"로 협동 들기 강제 테스트 |

2창 스모크 테스트: 창1 `http://localhost:5173/?fakemic=1&create=1&name=A` → 로비 코드 확인 →
창2 `http://localhost:5173/?fakemic=1&join=CODE&name=B` → 창1에서 시작.

## 조작

- **WASD**: 방향 / **목소리**: 추진력 (침묵<0.12≤속삭임<0.35≤말<0.70≤고함)
- **고함 밴드 진입 순간**: 대시 임펄스 (쿨다운 1.2s)
- **Space 홀드**: 앵커(제자리 고정 — 소음은 그대로 방출)
- **`** (백쿼트): 튜닝 패널 — 모든 파라미터 라이브 슬라이더(호스트 변경 → 전원+서버 즉시 반영), 재캘리브레이션, 봇 제어, 지연 계측

## 파라미터 용어집 (`/shared/config.ts` — 단일 소스)

| 키 | 기본값 | 의미 |
|---|---|---|
| mic.attackTauMs / releaseTauMs | 50 / 250 | 볼륨 스무딩(비대칭 EMA): 공격 빠르게, 릴리즈 느리게 |
| band.whisper / talk / shout | 0.12 / 0.35 / 0.70 | 정규화 V의 볼륨 밴드 경계 |
| move.deadzone / gamma / maxSpeed | 0.08 / 1.6 / 260 | 추진 커브: `maxSpeed*((V-dz)/(1-dz))^gamma` |
| move.dashImpulse / dashCooldownSec | 420 / 1.2 | 고함 진입 대시 |
| flag.anchorEnabled / silentWalkEnabled | true / false | 설계 질문 플래그 — 라이브 토글로만 답이 나옴 |
| noise.rangeWhisper/Talk/Shout | 140 / 380 / 950 | 가청 범위 보간 앵커(px). 유효 소리 = `L*(1-dist/range)` |
| librarian.patrolSpeed / investigateSpeed | 90 / 175 | 사서 속도(px/s) |
| librarian.lingerSec / forgetSec / arrestRadius | 3 / 6 / 26 | 조사 대기 / 망각 / 체포 반경 |
| arrest.graceSec | 5 | 리스폰 후 체포 면제 |
| lift.players / radius / holdSec | 2 / 140 / 0.5 | 협동 들기(4인 테스트 시 players=3 권장) |
| lift.carrySpeedFactor / dropBelowTalkSec | 0.5 / 1 | 운반 감속 / 낙하 조건(말 밴드 미만 유지 시간) |
| parrot.bufferSec / delaySec / triggerRadius | 4 / 10 / 120 | 앵무새(버퍼는 로컬 전용) |
| spike.windowSec / threshold / refractorySec | 1.5 / 0.70 / 5 | 집단 스파이크 감지(minPlayers=min(3,인원), 사람만 집계) |
| run.timerSec / lightBookScore / globeScore | 300 / 100 / 500 | 런 구조 |
| net.sendHz / interpBufferMs | 15 / 100 | 상태 전송 주기 / 원격 보간 버퍼 |

## 배포 (Railway / Render / Fly — 단일 Node 프로세스)

서버 하나가 빌드된 클라이언트 정적 파일 + WS + REST를 모두 서빙한다. `PORT` 환경변수 사용.

- **Railway**: 저장소 연결 → Dockerfile 자동 감지 → 배포. (또는 Nixpacks: build `npm run build`, start `npm start`)
- **Render**: New Web Service → Docker 런타임 → 저장소 연결. Health check `/`.
- **Fly**: `fly launch` (Dockerfile 감지) → `fly deploy`.
- 선택 환경변수: `ADMIN_TOKEN`(로그 API 보호), `DATA_DIR`(세션 로그 경로 — 영속 볼륨에 마운트 권장. Railway/Fly 볼륨을 `/data`로 붙이고 `DATA_DIR=/data/sessions`).
- HTTPS는 위 플랫폼이 기본 제공(마이크 `getUserMedia`는 HTTPS 또는 localhost에서만 동작).

## 로그 회수

```bash
# 세션 목록
curl https://<배포URL>/api/sessions -H "x-admin-token: $ADMIN_TOKEN"
# 세션 JSONL 다운로드
curl -O https://<배포URL>/api/sessions/<id> -H "x-admin-token: $ADMIN_TOKEN"
```

JSONL 라인 종류: `meta`(설정·참가자) / `v`(10Hz 전원 볼륨 시계열) / `noise`(이산 소음) /
`arrest` / `spike`(집단 스파이크) / `end`(요약) / `survey`(설문).

## 구조

```
/client  Vite + Canvas 2D + matter.js(로컬 물리) + Web Audio 마이크
/server  express(정적+REST 2개) + ws(룸/사서AI/전리품/텔레메트리 — 서버 권위)
/shared  config(단일 수치 소스), 프로토콜 타입, 맵, 순수 로직(양쪽 공유)
/tests   헤드리스 WS 통합 테스트
```

동기화는 3종뿐: 위치/방향, 볼륨 스칼라 V, 이산 소음 이벤트 (+ 최소 게임 상태).
자기 이동=클라이언트 권위, 사서·전리품·승패·스파이크=서버 권위. 서버에 물리 엔진 없음.
