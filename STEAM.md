# STEAM.md — 스팀 출시 런북

이 게임은 이미 4인 온라인 멀티플레이(룸코드)이며, 스팀 배포용 데스크톱 빌드가 준비돼 있다.

## 아키텍처 요약

```
[스팀 유저 A PC]  SHHH.exe (Electron)
   ├─ 임베디드 게임서버 (127.0.0.1:랜덤) ← 솔로 및 오프라인 실행 보장
   └─ 게임 클라이언트 ──────────────┐
                                    ├──> [공개 게임서버] wss://<배포주소>/ws  ← 인터넷 멀티
[스팀 유저 B PC]  SHHH.exe ─────────┘        (Railway/Render/Fly — 기존 Dockerfile 그대로)
```

- 전원이 **같은 서버**에 접속해 **4글자 방 코드**로 만난다 (인게임 "🌐 온라인 서버 설정")
- 원본 음성은 여전히 어떤 서버로도 전송되지 않는다 (볼륨 스칼라만)

## 1. 인터넷 멀티플레이 서버 배포 (필수, 1회)

```bash
# Railway 예시 — 저장소 연결하면 Dockerfile 자동 감지
# 또는 아무 VPS: docker build -t shhh . && docker run -p 443:8787 -e PORT=8787 shhh
```

배포 후 주소(예: `shhh.up.railway.app`)를 [desktop/default-server.json](desktop/default-server.json)의
`server`에 넣고 데스크톱을 다시 빌드하면 **모든 스팀 유저가 자동으로 그 서버에 연결**된다.
(비워두면 로컬 솔로 테스트 전용으로 시작하고, 유저가 인게임에서 직접 서버를 입력해야 한다)

- 권장 환경변수: `ADMIN_TOKEN`(로그 API 보호), `DATA_DIR`(영속 볼륨), `MAX_ROOMS`, `ROOM_IDLE_TTL_MS`, `ROOM_IDLE_SWEEP_MS`
- 서버 1대 = 다수의 방(룸) 동시 수용. 방당 최대 4인
- 로비/결과 화면에 오래 방치된 방은 `ROOM_IDLE_TTL_MS` 이후 정리된다. 실행 중인 방은 idle 정리 대상이 아니다.

## 2. 데스크톱 빌드

```bash
npm run release:preflight  # 공개 서버 상태와 운영 코드서명 입력을 가장 먼저 확인
npm run desktop:smoke       # 루트에서 — Electron이 내장 서버와 첫 화면을 실제로 여는지 확인
npm run desktop:dist        # 루트에서 — 웹 빌드 → desktop/dist/win-unpacked/ 생성
npm run desktop:sign        # 루트에서 — SHHH.exe 코드 서명. 상용 배포는 WINDOWS_CERT_PATH/PASSWORD로 신뢰된 PFX 사용
npm run desktop:smoke:packaged  # 루트에서 — 빌드된 SHHH.exe가 실제로 첫 화면까지 뜨는지 확인
npm run desktop:release     # 루트에서 — dist 생성, 서명, 실제 SHHH.exe 스모크까지 한 번에 확인
npm run release:ready       # 루트에서 — release:preflight + 웹/상점 감사 + trusted desktop:release 최종 게이트
```

- 산출물: `desktop/dist/win-unpacked/` 폴더 전체 (SHHH.exe 포함) — **이 폴더가 곧 스팀 디포 콘텐츠**
- 업로드 전 최종 스모크: `npm run release:ready` 하나로 공개 서버 사전 검사, 웹 검증, 상점 캡처 갱신, 감사, trusted desktop release를 순서대로 실행
- Windows Application Control 또는 Smart App Control이 켜진 PC에서는 미서명 exe가 실행 전 차단될 수 있음. Steam 업로드 전에는 신뢰된 코드서명 인증서로 서명하고 `npm run desktop:release`가 통과해야 함
- CI/릴리즈 머신에서는 `WINDOWS_CERT_PATH`, `WINDOWS_CERT_PASSWORD`를 설정하고 공개 서버에 `ADMIN_TOKEN`을 활성화한 뒤 `npm run release:preflight` 실행
- `npm run release:ready`는 `REQUIRE_TRUSTED_SIGNATURE=1`을 자동 설정한다. 신뢰된 Authenticode 서명이 아니면 `desktop:smoke:packaged` 단계에서 실패해야 정상이다.
- 로컬 실행 테스트: `npm run desktop` (개발) 또는 `desktop/dist/win-unpacked/SHHH.exe` 직접 실행
- 마이크 권한은 앱이 자동 허용(OS 권한은 최초 1회 뜸), 세션 로그는 `%APPDATA%/shhh-desktop/sessions`
- 데스크톱 시작 실패 로그는 `%APPDATA%/shhh-desktop/desktop.log`
- Windows 앱 아이콘은 [desktop/build/icon.ico](desktop/build/icon.ico)에 포함되어 있다.
- 3D 렌더러가 4초 안에 준비되지 않으면 자동으로 2D 안전 모드로 시작한다. `npm run desktop:smoke`는 이 기본 실행 경로가 첫 화면까지 도달하는지 확인한다.

## 3. Steamworks 업로드

1. [Steamworks 파트너 등록](https://partner.steamgames.com) + 앱 등록비($100) → **App ID** 발급
2. Steamworks SDK 다운로드 → `sdk/tools/ContentBuilder/`
3. 빌드 스크립트 예시 (`scripts/app_build_<APPID>.vdf`):

```vdf
"AppBuild"
{
  "AppID" "<APPID>"
  "Desc" "SHHH! Windows release candidate"
  "ContentRoot" "C:\games\SHHH-main\desktop\dist\win-unpacked\"
  "BuildOutput" "C:\steamlogs\"
  "Depots" { "<APPID+1>" { "FileMapping" { "LocalPath" "*" "DepotPath" "." "recursive" "1" } } }
}
```

4. 업로드: `steamcmd +login <계정> +run_app_build <vdf경로> +quit`
5. Steamworks 웹에서: 실행 옵션 = `SHHH.exe` / OS = Windows / 빌드를 default 브랜치로 승격
6. 스토어 페이지 심사 → 출시

## 4. 이후 단계 (선택)

- **steamworks.js** 연동: 친구 초대(방 코드 자동 전달), Rich Presence, 도전과제 — Electron에서 동작
- **용량 다이어트**: `npm run build`가 `scripts/prune-dist-assets.mjs`를 실행해 제작용 컨택트시트/매니페스트/미사용 공개 에셋을 `client/dist`에서 제거한다. `release:audit`은 pruned dist가 70MB를 넘거나 핵심 런타임 이미지가 빠지면 실패한다.
- macOS/Linux 타깃: `electron-builder --mac` / `--linux` (각 OS에서 빌드 권장)

## 5. 스토어 페이지 준비

상점 문구, 스크린샷 샷리스트, 트레일러 구성, 캡슐 아트 방향은 [STORE_PAGE.md](STORE_PAGE.md)에 정리한다. 외부 공유/스트리머 안내 문구는 [PRESS_KIT.md](PRESS_KIT.md)를 사용한다.

출시 전 최소 상점 자료:

- 1920x1080 스크린샷 7장: 로비, HUD/소음 링, 추격, 지구본 운반, 사고, 체포 도장, 종료 화면
- 55-75초 트레일러: 목소리 이동 → 소음 위험 → 협동 사고 → 지구본 클라이맥스 → 결과 화면
- 짧은 설명에 "마이크 볼륨이 이동 동력"과 "원본 음성은 전송하지 않음"을 반드시 포함
- 태그는 순수 호러보다 `Co-op`, `Multiplayer`, `Comedy`, `Stealth`, `Party Game`, `Voice Control` 우선

## 체크리스트

- [ ] 공개 서버 배포 + `default-server.json` 설정 + 재빌드
- [ ] 친구 2명과 인터넷 멀티 스모크 테스트 (서로 다른 네트워크에서 같은 방)
- [ ] Steamworks 앱 등록 → 디포 업로드 → 브랜치 승격
- [ ] Synty 라이선스 검토 (asar 패킹)
- [ ] [STORE_PAGE.md](STORE_PAGE.md) 기준 스토어 문구, 스크린샷, 트레일러, 캡슐 아트 준비
