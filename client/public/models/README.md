# 구매한 3D 모델 넣는 곳

로딩 우선순위 (슬롯별 3단계 폴백, [models.ts](../../src/game/models.ts)):
1. 이 폴더의 `<이름>.glb` (직접 넣은 모델 — 항상 최우선)
2. `synty/` 폴더의 POLYGON Office 팩 FBX (구매분, FBXLoader로 직접 로드 — 변환 불필요)
3. 프리미티브 플레이스홀더 — 게임은 절대 깨지지 않는다

현재 Synty 매핑: 플레이어 4명(Business/Developer/Cleaner), 사서(Boss_Female), 서가(Shelf_04 타일링),
테이블(Desk_01), 책(Book_Group), 지구본(Globe_01), 화분(Plant_02), 문(Door_01).
캐릭터는 로드 시 T포즈 팔을 자동으로 내린다(본 회전). 텍스처는 `PolygonOffice_Texture_01_A` 아틀라스 공유 —
`_B`/`_C`로 바꾸면 전체 색 배리에이션 교체 가능.

⚠️ Synty 라이선스: 원본 재배포 금지 조항이 있으므로 **공개 배포 시** synty 폴더 노출 여부를 검토할 것
(비공개 플레이테스트는 실질적 문제 없음).

.glb를 아래 이름으로 넣으면 Synty/플레이스홀더보다 우선 적용된다:

| 파일명 | 대상 | 권장 스타일 |
|---|---|---|
| `player-cyan.glb` `player-yellow.glb` `player-lime.glb` `player-coral.glb` | 플레이어 4슬롯 | 로우폴리 캐릭터/마스코트, 색은 슬롯 색 계열 |
| `librarian.glb` | 미스 쉿 | 키 크고 위압적인 사서/할머니 캐릭터 |
| `bookshelf.glb` | 서가 (가로 기준, 세로는 자동 회전) | 로우폴리 책장 (책 꽂힌 것) |
| `table.glb` | 열람실 테이블 | 로우폴리 테이블 |
| `book.glb` | 전리품 책 | 책 한 권 |
| `globe.glb` | 황금 지구본 | 스탠드 지구본 |
| `vase.glb` | 꽃병 | 도자기 꽃병 |
| `parrot.glb` | 앵무새 | 앵무새/새 |
| `truck.glb` | 반납 트럭 | 탑뷰 보이는 밴/트럭 |
| `door.glb` | 입구 문 | 도서관 문/아치 |
| `domino.glb` | 도미노 블록 (선택) | 얇은 책 블록 |

주의:
- 포맷은 .glb 권장 (FBX/OBJ로 산 경우 Blender에서 File > Export > glTF 2.0으로 변환)
- 텍스처 임베드된 .glb가 가장 간편함
- 애니메이션 클립은 현재 미사용 (정적 메시만) — 추후 애니메이션 연동 예정
- 넣은 뒤 브라우저 새로고침 (플레이 중이면 자동 핫스왑되는 오브젝트도 있음)
