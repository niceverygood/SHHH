# 쉿! (SHHH!) — 상용화 품질 플레이테스트 빌드

최대 4인 음성 잠입 코미디 게임. 심야 도서관에서 전리품을 훔친다.
**목소리 크기가 이동 동력**(허밍=저속, 말=보통, 고함=대시)이고, **모든 소리는 소음 파동**이 되어
위험을 만든다. 마이크는 상시 개방 — 웃음소리도 소음이다.

> 검증 가설: "볼륨=동력 ∧ 소음=어그로 ∧ 마이크 상시 개방" 조합이 외부인 4인 세션에서 실제 폭소를 만드는가.

원본 음성은 절대 기기를 떠나지 않는다. 네트워크로 전송되는 것은 **볼륨 스칼라 V(0~1)뿐**이다.

**라이브 배포**: https://shhh-greybox-production.up.railway.app (Railway, HTTPS — 마이크 권한 동작)

라이브 환경의 세션/설문 로그 GET API는 Railway의 `ADMIN_TOKEN`으로 보호되어 있다. 토큰 값은 저장소가
아니라 Railway 대시보드 변수에서만 확인하며, 로컬 개발은 변수가 없을 때 기존처럼 개방된다.

## 로컬 실행

```bash
cd /Users/seungsoohan/Games/SHHH
npm install
npm run dev
```

- 클라이언트: http://localhost:5173 (Vite dev, `/ws`·`/api`는 8787로 프록시)
- 서버: :8787 (WS + REST)
- 프로덕션 모드 확인: `npm run build && npm start` → http://localhost:8787

## 화면과 피드백

- 밝은 심야 도서관 테마의 Canvas 2D 맵: 서가·열람실·희귀 서고·창가·반납 트럭을 구역별로 즉시 구분
- 고해상도 캔버스, 플레이어별 색, googly eyes, 소음 위험 이중 링, 화면 밖 지구본/출구 방향 표식
- 카메라 룩어헤드·화면 흔들림·파티클·잔상·조명·상황 배너를 포함한 동적 Canvas 연출
- 제품형 타이틀·캘리브레이션·방/로비·HUD·종료 설문 흐름과 최초 실행 온보딩
- 로비에서 선택하는 두 가지 규칙: AI 미스 쉿을 피하는 `협동 원정`, 잡힌 사람이 술래를 이어받는 `사서 교대 근무`
- 교대 근무 술래 전용 HRTF 방향음과 8방향 청각 부채꼴 — 원본 음성 없이 동기화된 V·위치로 로컬 합성
- `Esc` 로컬 메뉴에서 마스터/음악/효과음 음량, 화면 흔들림, 모션 감소, HUD 크기를 기기별로 저장
- Web Audio로 절차 생성하는 음악·도서관 앰비언스·상황별 효과음 — 외부 오디오 에셋 없이 로컬 재생
- 이산 소음 `SQUAWK!`/`CLATTER!` 피드백과 반복 런 시 도미노·앵무새·링 완전 초기화
- 미스 쉿은 서버 권위 장애물 경로 탐색으로 서가·벽을 우회하면서 PATROL/INVESTIGATE 규칙을 유지
- 연결 heartbeat와 최대 15초 자동 재접속으로 일시적인 네트워크 단절 시 같은 플레이어·호스트 상태 복구

`Esc` 메뉴는 로컬 입력과 표시만 다루며 온라인 런의 서버 타이머를 멈추지 않는다. 설정은 브라우저에만
저장되어 게임 규칙이나 다른 플레이어의 화면·소리에 영향을 주지 않는다.

## 테스트

```bash
cd /Users/seungsoohan/Games/SHHH
npm test
```

vitest 129개: `/shared` 순수 함수 전부(볼륨/캘리브레이션/추진/가청/인원별 교대 밸런스/술래 청각/사서/경로 탐색/설정 검증/스파이크/들기) + 헤드리스 WS 통합
(룸 동기화, 잘못된 WS 입력 방어, 진행 중 참가 거부, 사서 유인·체포, 반복 런 초기화,
봇 협동 들기, 술래 태그·역할 교대·면역·연결 해제 이양, 라이브 튜닝,
heartbeat·자동 재접속, 텔레메트리/설문 API).

추가 확인:

```bash
npx tsc -p client --noEmit
npm run build
```

실제 브라우저에서는 fakemic 1인 및 헤드리스 호스트+브라우저 게스트 2인 흐름으로
방 참가→시작→원격 위치/V→소음 링 렌더를 확인한다.

## 자기검증 하네스 (마이크 없이)

| 수단 | 방법 |
|---|---|
| 가짜 마이크 | `?fakemic=1` — J 홀드=말, K 홀드=고함. 캘리브레이션 자동 통과 |
| 스크립트 볼륨 | `?fakescript=hummer`(작은 허밍), `lure`(5초 침묵→2초 고함), `talker`, `shouter`, `quiet` |
| 조인 자동화 | `?fakemic=1&create=1&name=A&autostart=1` / `?fakemic=1&join=CODE&name=B` |
| 교대 모드 자동화 | `?fakemic=1&create=1&name=A&mode=shift&autostart=1` — 필요하면 봇을 자동 보충한 뒤 시작 |
| 봇 | 로비 "봇 추가" 또는 튜닝 패널. 패널의 "봇 전원 shout"로 협동 들기 강제 테스트 |

2창 스모크 테스트: 창1 `http://localhost:5173/?fakemic=1&create=1&name=A` → 로비 코드 확인 →
창2 `http://localhost:5173/?fakemic=1&join=CODE&name=B` → 창1에서 시작.

## 조작

- **WASD**: 방향 / **목소리**: 추진력 (침묵<0.12≤속삭임<0.35≤말<0.70≤고함)
- **고함 밴드 진입 순간**: 대시 임펄스 (쿨다운 1.2s)
- **Space 홀드**: 앵커(제자리 고정 — 소음은 그대로 방출)
- **Esc**: 로컬 메뉴/설정 — 온라인 타이머는 계속 흐름
- **`** (백쿼트): 튜닝 패널 — 모든 파라미터 라이브 슬라이더(호스트 변경 → 전원+서버 즉시 반영), 재캘리브레이션, 봇 제어, 지연 계측

## 게임 모드

- **협동 원정 (`coop`)**: 1~4인. AI 미스 쉿을 피해 책과 황금 지구본을 함께 반출한다.
- **사서 교대 근무 (`shift`)**: 2~4인. 한 명이 플레이어 술래로 시작하며 접촉한 도둑에게 역할이 넘어간다.
  술래도 목소리로 이동하고 인원에 따라 12~18% 빠르지만 붉은 소음 링으로 위치가 드러난다. 술래는 전리품을 들 수 없고,
  이전 술래는 입구로 이동한 뒤 4~5초간 재태그 면역을 받는다. 점수와 반출 목표는 모두 공유한다.
- 술래는 헤드폰으로 가장 크게 들리는 러너의 절차적 종이 바스락 방향음을 듣는다. 화면에는 이름·거리·정확 좌표 대신
  8방향 청각 부채꼴만 표시된다. 원격 플레이어의 실제 음성은 재생·전송되지 않는다.
- 교대 근무는 2/3/4인에 따라 `180/180/240초`, 술래 속도 `1.12/1.15/1.18배`, 청각 빈도가 자동 조정된다. 런 시작 인원을 끝까지 단일 기준으로 사용하며, 영구 이탈 시 새 인원수로 다시 시작한다.
- 황금 지구본은 2/3/4인 방에서 정확히 1/1/2명만 운반자로 선정된다. 남는 러너는 미끼가 되고,
  미끼가 없는 2인 방은 운반 속도 배율이 0.65이며 책 점수·태그 릴레이가 주목표다.
- 태그 연출 정지 중 옆에 있던 러너는 1.5초 분산 면역을 받아 추격 없는 연쇄 태그를 막는다.
- 교대 근무 중 재접속 유예가 끝나 시작 인원보다 줄면 런을 즉시 정산하고, 새 인원수의 일관된 프로필로 재시작한다.
- 결과 화면에서 호스트가 다음 판 모드를 즉시 바꿀 수 있다. 진행 중에는 모드를 변경할 수 없다.

### 사서 교대 근무 권장 인원

| 실제 사람 | 역할 구조 | 용도 |
|---:|---|---|
| **4명** | 술래 1 + 지구본 운반 2 + 미끼 1 | **베스트**. 영차 협동, 추격, 세 러너의 음성 혼돈이 동시에 완성됨 |
| 3명 | 술래 1 + 운반 1 + 미끼 1 | 좋은 축약판. 추격은 살아 있지만 동시 운반 사고는 적음 |
| 2명 | 술래 1 + 러너 1 | 빠른 1대1 연습전. 협동과 미끼 역할은 없음 |

봇은 자동 검증용 테스트 도우미이며 실제 사람 4명 추천에는 포함하지 않는다. 5명 이상은 화면 가독성, 역할 순환,
현재 맵과 청각 모델을 흐리므로 지원하지 않는다. 결과 화면은 전원이 술래를 경험했는지 알려주되 접촉 태그 자체는 강제로 왜곡하지 않는다.

## 파라미터 용어집 (`/shared/config.ts` — 단일 소스)

| 키 | 기본값 | 의미 |
|---|---|---|
| mic.attackTauMs / releaseTauMs | 50 / 250 | 볼륨 스무딩(비대칭 EMA): 공격 빠르게, 릴리즈 느리게 |
| band.whisper / talk / shout | 0.12 / 0.35 / 0.70 | 정규화 V의 볼륨 밴드 경계 |
| move.deadzone / gamma / maxSpeed | 0.03 / 1.00 / 270 | 작은 허밍은 즉시 움직이고 평상시 말은 효율적인 추진 커브 |
| move.dashImpulse / dashCooldownSec | 300 / 3.0 | 순간 탈출용 고함 진입 대시(반복 카이팅 방지) |
| flag.anchorEnabled / silentWalkEnabled | true / false | 설계 질문 플래그 — 라이브 토글로만 답이 나옴 |
| noise.rangeWhisper/Talk/Shout | 250 / 400 / 1000 | 가청 범위 보간 앵커(px). 유효 소리 = `L*(1-dist/range)` |
| librarian.patrolSpeed / investigateSpeed | 105 / 235 | 사서 속도(px/s): 지속 고함은 추격하고 순간 대시는 탈출 가능 |
| librarian.lingerSec / forgetSec / arrestRadius / soundMemorySec | 3 / 6 / 26 / 1.5 | 조사 대기 / 망각 / 체포 반경 / 소리 기억 |
| arrest.graceSec | 5 | 리스폰 후 체포 면제 |
| shift.tagRadius / transferFreezeSec / bystanderGraceSec | 52 / 0.65 / 1.5 | 교대 접촉 판정 / 연출 정지 / 남은 러너 분산 면역 |
| shift.duoSeekerSpeedFactor / seekerSpeedFactor | 1.12 / 1.18 | 2인 / 4인 술래 속도. 3인은 1.15로 보간 |
| shift.duoFormerGraceSec / formerGraceSec | 4 / 5 | 2인 / 4인 이전 술래 면역. 3인은 4.5초 |
| shift.duoTimerSec / trioTimerSec / run.timerSec | 180 / 180 / 240 | 2인 / 3인 / 4인 교대 런 길이 |
| shift.hearingMinEffective / duoHearingMinEffective | 0.02 / 0.03 | 4인 / 2인 거리 감쇠 후 최소 청각 음량 |
| shift.duoHearingCadenceScale | 1.25 | 2인 방향음 간격 배율. 3인은 1.125, 4인은 1 |
| shift.hearingCueMinSec / hearingCueMaxSec | 0.30 / 0.80 | 크고 가까운 소리 / 작고 먼 소리의 방향음 반복 간격 |
| shift.hearingGain / hearingVisualSec | 0.12 / 0.50 | 방향성 절차음 기본 레벨 / 청각 부채꼴 표시 시간 |
| shift.duoCarrySpeedFactor | 0.65 | 미끼가 없는 2인 교대 방의 지구본 운반 속도 배율 |
| lift.players / radius / holdSec | 3 / 140 / 0.5 | 4인 협동 기준. 협동 1/2/2/3명, 교대 1/1/2명으로 자동 보정 |
| lift.carrySpeedFactor / dropBelowTalkSec | 0.5 / 1 | 운반 감속 / 낙하 조건(말 밴드 미만 유지 시간) |
| parrot.bufferSec / delaySec / triggerRadius | 4 / 10 / 120 | 앵무새(버퍼는 로컬 전용) |
| spike.windowSec / threshold / refractorySec | 1.5 / 0.70 / 5 | 집단 스파이크 감지(minPlayers=min(3,인원), 사람만 집계) |
| run.timerSec / lightBookScore / globeScore | 240 / 100 / 500 | 협동 및 4인 교대 기준 런 구조 |
| net.sendHz / interpBufferMs | 15 / 100 | 상태 전송 주기 / 원격 보간 버퍼 |

## 배포 (Railway / Render / Fly — 단일 Node 프로세스)

서버 하나가 빌드된 클라이언트 정적 파일 + WS + REST를 모두 서빙한다. `PORT` 환경변수 사용.

- **Railway**: 저장소 연결 → Dockerfile 자동 감지 → 배포. (또는 Nixpacks: build `npm run build`, start `npm start`)
- **Render**: New Web Service → Docker 런타임 → 저장소 연결. Health check `/`.
- **Fly**: `fly launch` (Dockerfile 감지) → `fly deploy`.
- 환경변수: `ADMIN_TOKEN`(라이브 로그 API 보호, 운영 환경 필수 권장), `DATA_DIR`(세션 로그 경로 — 영속 볼륨에 마운트 권장. Railway/Fly 볼륨을 `/data`로 붙이고 `DATA_DIR=/data/sessions`).
- HTTPS는 위 플랫폼이 기본 제공(마이크 `getUserMedia`는 HTTPS 또는 localhost에서만 동작).

`.dockerignore`가 로컬 `node_modules`, 빌드 산출물, 텔레메트리와 Git 메타데이터를 배포 컨텍스트에서 제외한다.

## 보유 3D 에셋 감사 결과

`/Users/seungsoohan/Games/Assets`의 Synty/CGTrader 팩은 FBX·OBJ·Unity 패키지와 UV 텍스처이며,
Canvas 2D에서 바로 쓸 수 있는 탑다운 스프라이트·SFX·폰트는 없었다. 원본 파일은 저장소나 배포물에 복사하지 않았다.

또한 구매본에 동봉된 Synty 라이선스 요약은 Generative AI Programs와의 사용을 넓게 제한한다.
현재 공식 EULA는 게임 편입·개작을 허용하지만 기존 구매 라이선스는 이후 변경으로 바뀌지 않는다고 명시하므로,
Codex가 구매 원본을 추출·변환하는 작업은 보수적으로 보류했다. 현재 시각물은 전부 Canvas 2D 코드로 직접 그린다.
향후 구매자가 라이선스에 맞게 탑다운 PNG를 직접 내보내거나 Synty의 서면 확인을 받으면,
서가·책상·의자·플레이어·미스 쉿·반납 트럭 순으로 교체하는 것이 가장 효과적이다.

## 로그 회수

```bash
# 세션 목록
curl https://<배포URL>/api/sessions -H "x-admin-token: $ADMIN_TOKEN"
# 세션 JSONL 다운로드
curl -O https://<배포URL>/api/sessions/<id> -H "x-admin-token: $ADMIN_TOKEN"
```

JSONL 라인 종류: `meta`(설정·참가자·적용된 인원별 교대 프로필) / `v`(10Hz 전원 볼륨 시계열) /
`noise`(이산 소음) / `arrest` / `tag`(접촉·연결 해제 이양) / `spike`(집단 스파이크) /
`end`(태그 수·전원 술래 시간 포함 요약) / `survey`(설문).

## 구조

```
/client  Vite + Canvas 2D + matter.js(로컬 물리) + Web Audio 마이크
/server  express(정적+REST 2개) + ws(룸/사서AI/전리품/텔레메트리 — 서버 권위)
/shared  config(단일 수치 소스), 프로토콜 타입, 맵, 순수 로직(양쪽 공유)
/tests   헤드리스 WS 통합 테스트
```

동기화는 3종뿐: 위치/방향, 볼륨 스칼라 V, 이산 소음 이벤트 (+ 최소 게임 상태).
자기 이동=클라이언트 권위, 사서·전리품·승패·스파이크=서버 권위. 서버에 물리 엔진 없음.
