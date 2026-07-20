# 쉿! (SHHH!)

4인 협동 잠입 코미디 게임입니다. 심야 도서관에서 책과 황금 지구본을 훔쳐 나오되, **목소리 크기가 이동 동력**이고 **모든 소리가 미스 쉿의 어그로**가 됩니다.

원본 음성은 네트워크로 전송하지 않습니다. 각 클라이언트는 로컬 마이크에서 계산한 볼륨 스칼라 `V(0..1)`만 서버에 보냅니다.

## 빠른 실행

```bash
npm install
npm run dev
```

- 클라이언트: `http://localhost:5173`
- 서버/WS/REST: `http://localhost:8787`
- 프로덕션 확인: `npm run build && npm start`, 접속 `http://localhost:8787`

## 자주 쓰는 QA 명령

```bash
npm run verify
npm run check:text
npm run build
npm test
npm run smoke:browser
npm run release:preflight
npm run release:check
npm run release:audit
npm run release:ready
npm run store:capture
npm run desktop:smoke
npm run desktop:dist
npm run desktop:sign
npm run desktop:smoke:packaged
npm run desktop:release
```

- `verify`: 빌드, 테스트, 텍스트 헬스를 한 번에 실행하는 기본 릴리스 게이트
- `check:text`: 깨진 한글/모지바케를 잡는 텍스트 헬스 체크
- `build`: 서버 TypeScript + Vite 클라이언트 빌드
- `test`: 공유 로직, WS 통합, 텔레메트리, 코어 루프 테스트
- `smoke:browser`: 최신 빌드와 격리 서버를 자동으로 띄워 로비, 게임, 복구, 1024×768/1280×900 레이아웃을 캡처 검증
- `release:preflight`: 공개 서버 주소, HTTPS 상태, `ADMIN_TOKEN`, 배포 클라이언트와 신뢰 코드서명 입력을 출시 작업 전에 확인
- `release:check`: `verify`를 먼저 끝낸 뒤 새 단일 프로세스 서버를 띄워 브라우저 스모크까지 순차 실행
- `release:audit`: 상점/프레스/런북 문서, 핵심 문구, store capture 산출물 상태를 빠르게 확인
- `release:ready`: `release:preflight`, `release:check`, `store:capture`, `release:audit`, 신뢰된 Authenticode 서명을 요구하는 `desktop:release`를 묶은 업로드 직전 최종 게이트
- `store:capture`: 빌드 후 임시 서버와 Chrome을 사용해 `tmp/store-captures`에 1920x1080 상점용 스크린샷 세트 생성
- `desktop:smoke`: Electron 데스크톱 앱이 내장 서버를 띄우고 첫 화면을 로드하는지 검증
- `desktop:sign`: `desktop/dist/win-unpacked/SHHH.exe`에 코드 서명을 붙임. 상용 배포는 `WINDOWS_CERT_PATH`와 `WINDOWS_CERT_PASSWORD`로 신뢰된 PFX를 지정
- `desktop:smoke:packaged`: `desktop:dist`로 만든 실제 `SHHH.exe`가 첫 화면까지 뜨는지 검증
- `desktop:release`: 데스크톱 빌드, 패키징, 코드 서명, 실제 `SHHH.exe` 스모크를 한 번에 실행
- `npm run release:ready`는 내부적으로 `REQUIRE_TRUSTED_SIGNATURE=1`을 설정해 신뢰된 Authenticode 서명이 아니면 실패합니다. 개발 PC에서 일반 점검만 할 때는 `npm run release:check`, `npm run release:audit`, `npm run desktop:smoke`를 따로 실행하세요.

권장 릴리스 전 순서:

```bash
npm run release:preflight
npm run release:check
npm run release:ready
```

`smoke:browser`는 최신 빌드 후 빈 임시 포트에 격리 서버를 직접 띄웁니다. `SMOKE_BASE_URL`을 지정한 경우에만 기존 서버를 대상으로 실행합니다. `release:check`는 빌드/테스트와 브라우저 스모크를 순차로 묶어 정적 파일 해시가 중간에 바뀌는 상황을 피합니다.
`store:capture`는 Chrome 설치가 필요하며, `STORE_CAPTURE_BASE_URL`을 지정하면 이미 배포된 서버를 대상으로 캡처할 수 있습니다.
공개 서버와 운영 코드서명 입력을 설정한 뒤 `npm run release:preflight`를 먼저 통과시키세요. 상점 제출 직전에는 `npm run release:ready`를 실행하세요. 이 최종 게이트가 상점 캡처도 새로 생성합니다. 스크린샷만 따로 갱신할 때는 `npm run store:capture`를 직접 실행하면 됩니다.

## 테스트용 URL

| 목적 | URL |
|---|---|
| 가짜 마이크 | `http://localhost:8787/?fakemic=1` |
| 즉시 데모 | `http://localhost:8787/?demo=1&map=office` |
| 자동 방 생성 | `http://localhost:8787/?fakemic=1&create=1&name=Host` |
| 자동 시작 | `http://localhost:8787/?fakemic=1&create=1&name=Host&autostart=1` |
| 방 참가 | `http://localhost:8787/?fakemic=1&join=CODE&name=Guest` |
| 스트리밍 모드 | `http://localhost:8787/?stream=1` |
| 종료 화면 QA | `http://localhost:8787/?summary=1` |
| 2D 렌더러 fallback | `http://localhost:8787/?fakemic=1&2d=1` |

가짜 마이크 조작:

- `J`: 말하기 레벨
- `K`: 고함 레벨
- 키를 놓으면 release 감쇠

## 기본 조작

- `WASD`: 방향
- 목소리: 추진력
- `Space`: 앵커, 제자리 고정. 소음은 그대로 발생
- `E`: 들고 있는 책을 바라보는 방향으로 던져 미끼 소음 생성
- `C`: 방금 장면을 종료 화면 클립 후보 타임라인에 수동 마크
- `H`: 빠른 도움말 열기/닫기
- `` ` ``: 튜닝 패널

## 현재 게임 루프

1. 로비에서 방 생성/참가
2. 마이크 준비 체크 확인, 장치 선택, 게임 오디오 볼륨 설정, 캘리브레이션
3. 호스트가 `선택 맵 작전`을 확인하고 맵 선택, `런 시트 복사`로 초대/첫 20초 작전을 공유, 전원이 `준비 완료`
4. 책 6권을 출구에 반납
5. 황금 지구본을 함께 고함쳐 들어 올림
6. 지구본을 출구까지 운반하고 마지막으로 함께 고함쳐 적재
7. 종료 화면에서 점수, 체포, 집단 스파이크, 클립 후보, 시상, 다음 판 체크 확인
8. `업로드 패키지 복사`로 제목, 설명, 추천 컷, 해시태그를 녹화 메모에 저장
9. `다음 판 플랜 복사`로 튜닝/맵/진행 개선안을 공유
10. `재시작 준비` 안내를 확인한 뒤 호스트가 같은 방에서 바로 다음 판을 시작하거나 `맵 바꾸기`로 로비에 돌아가 다음 맵을 선택

## 맵

- 심야 도서관: 균형형 기본 맵
- 아카이브 미로: 좁은 복도와 긴 소리 전파
- 오픈 오피스: 넓은 시야와 빠른 추격 인지
- 배송 창고: 긴 반출 루트와 지구본 사고 중심

로비 카드에는 추천 태그가 표시됩니다.

- 첫 판 추천: 처음 테스트할 때 가장 안정적인 맵
- 방송 추천: 관전자에게 상황이 잘 읽히는 맵
- 지구본 챌린지: 협동 운반 사고를 강하게 만드는 맵
- 운반 Short/Mid/Long: 지구본 반출 동선 길이

## 주요 시스템

- 마이크 캘리브레이션: 3초 침묵, 3초 평소 목소리, 입력 품질 표시
- 볼륨 밴드: 침묵, 속삭임, 말, 고함
- 미스 쉿 AI: 순찰, 조사, 추격
- 소음 링: 내 목소리가 얼마나 위험한지 시각화
- 사건 오브젝트: 앵무새, 도미노 서가, 화분, 책 미끼
- 실시간 사건 배너: 위험 반납, 도미노 대참사, 앵무새 폭로, 지구본 낙하 등
- 플레이 HUD: 현재 목표, 다음 목적지, 작전 레이더, 반출 진행, 목소리 코치
- 빠른 도움말: `H` 키로 핵심 규칙을 플레이 중 다시 확인
- 세션 메뉴: `ESC`로 지금 할 일, 맵 작전 요약, 세션 품질, 네트워크 상태, 진단 복사, 타이틀로 나가기를 한 화면에서 확인
- 종료 화면: 바로 잘라도 되는 순간, 자동/수동 클립 후보 타임라인, 업로드 패키지 복사, 시상, 설문, 다음 판 플랜 복사, 같은 방 즉시 재시작과 로비 복귀 맵 변경
- 로비 안정성: 런 시트 복사, 선택 맵 작전 카드, 준비 완료 표시, 마지막 선택 맵/이름 저장, 호스트 연결 해제 시 연결된 플레이어에게 권한 승계
- 시작 안전장치: 미준비 인원 또는 1인 노봇 상태에서는 호스트가 한 번 더 눌러야 시작
- 플레이 중 복구 UX: RTT/loss/snapshot 지연, 재접속/끊김 상태 표시와 자동 복구 안내

## 운영 체크

- 테스트는 데스크톱 Chrome/Edge에서 진행하세요.
- 헤드폰을 사용하세요. 스피커를 쓰면 디스코드 음성이 마이크에 다시 들어가 가짜 소음이 됩니다.
- 캘리브레이션 품질이 낮으면 화면의 재시도 전 확인 목록대로 마이크 장치, 입력 레벨, 주변 소음을 먼저 조정하세요.
- 방 만들기/참가 화면의 `진단 복사`는 접속 장애 보고용입니다. 서버 상태, 빌드 정보, 브라우저 정보를 한 번에 복사합니다.
- 초대 링크로 들어왔는데 방이 만료되면 새 방을 만들고 초대 패킷을 다시 보내세요.

## 로그와 텔레메트리

서버는 세션별 JSONL을 기록합니다.

기록 유형:

- `meta`: 세션 설정
- `v`: 10Hz 볼륨 시계열
- `noise`: 이산 소음
- `arrest`: 체포
- `spike`: 집단 스파이크
- `gevent`: 게임 사건
- `end`: 종료 요약
- `survey`: 종료 설문

로그 회수:

```bash
curl http://localhost:8787/api/health
curl http://localhost:8787/api/sessions
curl -O http://localhost:8787/api/sessions/<id>
```

`/api/health`의 `warnings`는 운영자가 바로 봐야 하는 항목입니다.
`/api/health.telemetry.latestSession`은 세션 ID를 노출하지 않고 최근 JSONL 로그의 수정 시각과 바이트 수만 보여줍니다. 테스트 직후 이 값이 비어 있으면 로그 생성부터 확인하세요.

- `admin-token-disabled`: 로그 API가 공개 상태입니다. 공개 배포에서는 `ADMIN_TOKEN`을 설정하세요.
- `telemetry-unwritable`: JSONL 저장 폴더에 쓸 수 없습니다. `DATA_DIR` 권한을 확인하세요.
- `room-capacity-high`: `MAX_ROOMS`의 80% 이상 사용 중입니다.
- `players-reconnecting`: 재접속 유예 중인 플레이어가 있습니다.

헬스체크에는 `reconnectGraceMs`, `roomIdleTtlMs`, `roomIdleSweepMs`, `build`, `client`도 포함됩니다. `client.indexExists=false`이면 서버는 떴지만 빌드된 클라이언트가 없는 상태입니다. 공개 서버에서 방이 계속 쌓이면 `ROOM_IDLE_TTL_MS`를 낮추고, 테스트 중 방이 너무 빨리 사라지면 높이세요.

입장 장애를 볼 때는 `/api/health`의 슬롯 숫자를 먼저 확인하세요. `openPlayerSlots`는 즉시 입장 가능한 빈 자리, `replaceablePlayerSlots`는 새 사람이 들어오면 회수할 수 있는 재접속 유예/봇 자리, `fullRooms`는 현재 4슬롯이 찬 방 수입니다. 방별 `roomsDetail[].openSlots`, `replaceableSlots`, `full`도 같은 의미이며 방 코드는 노출하지 않습니다.

WebSocket close code:

- `4001 superseded`: 같은 `clientId`가 다른 창에서 다시 접속해 이전 창을 종료했습니다. 이전 창은 자동 재접속하지 않습니다.
- `4002 idle timeout`: 로비/종료 상태 방이 `ROOM_IDLE_TTL_MS`보다 오래 방치되어 서버가 정리했습니다.

`ADMIN_TOKEN`이 설정된 배포 환경에서는 헤더가 필요합니다.

```bash
curl https://<URL>/api/sessions -H "x-admin-token: $ADMIN_TOKEN"
curl -O https://<URL>/api/sessions/<id> -H "x-admin-token: $ADMIN_TOKEN"
```

## 배포

단일 Node 프로세스가 빌드된 클라이언트 정적 파일, REST API, WebSocket `/ws`를 함께 서빙합니다. `PORT` 환경변수를 사용합니다.

### Docker

```bash
docker build -t shhh .
docker run -p 8787:8787 -e PORT=8787 shhh
```

### Railway / Render / Fly

- Build: `npm run build`
- Start: `npm start`
- 권장 환경변수:
  - `PORT`
  - `ADMIN_TOKEN`
  - `DATA_DIR=/data/sessions`
  - `MAX_ROOMS=100`
  - `RECONNECT_GRACE_MS=30000`
  - `ROOM_IDLE_TTL_MS=7200000`
  - `ROOM_IDLE_SWEEP_MS=60000`

마이크 권한 때문에 배포 URL은 HTTPS가 필요합니다. localhost는 브라우저 예외로 동작합니다.

## 저장소 구조

```text
client/  Vite 클라이언트, Web Audio, 렌더러, HUD
server/  Express, WebSocket, 룸, 미스 쉿 AI, 텔레메트리
shared/  config, protocol, map, 순수 로직
tests/   Vitest 단위/통합 테스트
scripts/ QA 보조 스크립트
```

## 참고

- 기본 렌더러는 3D 표현을 쓰지만, 게임 시뮬레이션은 탑다운 2D 좌표와 클라이언트 로컬 물리 위에서 동작합니다.
- `?2d=1`을 붙이면 Canvas 2D fallback 렌더러를 사용할 수 있습니다.
- 3D 렌더러 청크가 4초 안에 준비되지 않거나 초기화에 실패하면 자동으로 2D 안전 모드로 시작합니다. 로딩 화면은 현재 렌더러 준비 단계를 표시합니다.
- 구입한 Synty POLYGON Office 에셋은 `client/public/models/synty` 아래에서 직접 로드합니다.
- `?stream=1`은 로비와 게임 중 세션 메뉴에서 방 코드/초대 URL을 화면에 노출하지 않습니다.
- 상점/홍보 자료는 [STORE_PAGE.md](STORE_PAGE.md), 외부 공유용 프레스/크리에이터 자료는 [PRESS_KIT.md](PRESS_KIT.md)를 기준으로 정리합니다.
