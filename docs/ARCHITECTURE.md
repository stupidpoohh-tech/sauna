# 구조와 데이터 모델

## 1. 전체 구조

```
브라우저 (React SPA, Cloudflare Pages 정적 호스팅)
 ├─ AtlasApi ── SupabaseApi ── supabase-js ──▶ Supabase (PostgREST · Auth · RPC)
 │           └─ LocalApi ──── localStorage   (체험 모드, 서버 규칙을 같은 방식으로 흉내)
 ├─ Kakao Maps JS SDK (지도 · 장소 검색 · 주소→좌표)  ※ JavaScript 키만 사용
 └─ 서비스 워커 (앱 셸·정적 자산 캐시, API 응답은 캐시하지 않음)
```

- 보안은 화면이 아니라 **데이터베이스**가 결정합니다. 모든 테이블에 RLS를 켜고, 기본 권한을 모두 회수한 뒤 필요한 권한만 명시적으로 부여합니다(열 단위 권한 포함).
- 여러 테이블을 함께 바꾸는 작업(공개, 복제, 방문 예정 완료, 가져오기, 장소 병합, 신고 처리)은 `security definer` RPC로만 처리하고 함수 안에서 `auth.uid()`와 소유권을 확인합니다.
- 프런트엔드에 들어가는 키는 Supabase **anon 키**와 Kakao **JavaScript 키**뿐입니다. service_role 키는 어디에도 쓰지 않습니다.

## 2. 파생값 원칙

방문 횟수, 첫/최근 방문일, 올해 방문 수, 평균 만족도, 지출 합계, 도감 번호는 **저장하지 않고** 방문 행에서 계산합니다(`src/lib/domain/places.ts`, `stats.ts`). 방문을 추가·수정·삭제하면 개인 데이터 쿼리 하나만 무효화하면 지도·컬렉션·통계·캘린더가 함께 갱신됩니다.

- 도감 번호: 첫 방문일 → 같은 날이면 가장 이른 방문 기록 생성 시각 → 장소 생성 시각 → id 순. 방문이 없는 장소는 번호가 없습니다.
- 방문 예정은 `wishlists`에만 저장되며 방문 횟수·통계에 들어가지 않습니다. `visits`는 미래 날짜를 거부합니다(한국 시간 기준, 하루 여유).
- 통계는 오늘까지의 완료 방문만 사용합니다.

## 3. 테이블

| 테이블 | 용도 | 접근 |
|---|---|---|
| `profiles` | 표시 이름. 가입 시 트리거로 생성 | 누구나 조회, 본인만 수정 |
| `app_admins` | 관리자 목록. `is_admin()`이 참조 | 클라이언트 접근 불가(SQL Editor로만 추가) |
| `saunas` | 공용 사우나 디렉터리. `normalized_name`(트리거), `external_place_id`(유일), `location_status`, `operating_status`, `moved_to_sauna_id`, `visibility` | 공개 항목은 누구나 조회. 등록은 로그인 사용자(`created_by`=본인 강제). 수정은 등록자·관리자, `visibility`는 관리자만 |
| `user_places` | 개인 장소. `sauna_id`가 비어 있으면 위치 미확인 개인 장소(`custom_name/category/region`). `(user_id, sauna_id)` 유일 | 본인만 |
| `visits` | 완료 방문. 날짜·시간·만족도(1–5)·금액·동행·메모, `import_reference`(사용자별 유일) | 본인만 |
| `wishlists` | 방문 예정. 장소당 진행 중(`planned`) 1건, 완료 시 `completed_visit_id` | 본인만 |
| `floor_plans` | 개인 평면도 원본. `canvas_data` JSON, 층·공간 구분·정렬, 복제 출처(`source_publication_id`, `source_author_name`) | 본인만 |
| `floor_plan_publications` | 공개 스냅샷. 원본 1개당 1개, `version`, `status`(published/unpublished/hidden), `like_count` | `published`는 누구나 조회. 쓰기는 RPC 전용 |
| `floor_plan_likes` | “도움이 됐어요”. (공개본, 사용자) 유일, 트리거로 집계 | 본인 것만 조회·추가·삭제 |
| `reviews` | 사우나별 공개 평가(사용자당 1개) | 누구나 조회, 본인만 작성·수정(평점·내용 열만)·삭제 |
| `reports` | 신고 | 본인 신고 작성·조회, 관리자 전체 |
| `sauna_suggestions` | 정보 수정 제안 | 본인 작성·조회, 관리자 처리 |
| `import_batches` | 가져오기 배치(원본 해시로 멱등) | 본인 조회 |

뷰 `sauna_directory`(security_invoker)는 사우나에 공개 평면도 수·리뷰 수·평균 평점을 붙여 탐색 화면에 씁니다. 개인 방문 정보는 포함하지 않습니다.

### 소유권 트리거

- `enforce_user_place_owner`: 방문·예정·평면도를 **다른 사용자의 장소**에 붙이는 것을 막고, 장소의 `sauna_id`를 함께 기록합니다.
- `propagate_user_place_sauna`: 개인 장소가 공용 사우나와 연결되면 하위 기록의 `sauna_id`를 갱신합니다.

## 4. RPC

| 함수 | 내용 |
|---|---|
| `publish_floor_plan(plan, title, description, last_verified_at)` | 위치 확인된 장소의 본인 평면도만 공개. 서버에서 `sanitize_canvas`로 정제한 스냅샷을 만들고, 다시 공개하면 버전 증가 |
| `unpublish_publication(id)` | 공개 취소(작성자) |
| `clone_publication(id)` | 공개본을 내 평면도로 복제. 출처 보존, 이후 원본과 독립 |
| `complete_wishlist(id, date)` | 방문 예정 → 방문 기록. 두 번 호출해도 기록 1건 |
| `link_place_to_sauna(place, sauna)` | 위치 미확인 장소를 공용 사우나에 연결. 이미 같은 사우나 장소가 있으면 기록을 병합 |
| `import_records(hash, payload)` | 가져오기. 사용자별 advisory lock, 같은 해시는 `already_imported`, 방문 단위 참조키로 중복 무시, 실패 시 전체 롤백 |
| `find_sauna_candidates(name, lat, lng, external_id)` | 중복 등록 후보: 외부 장소 ID 일치 / 같은 이름 / 150m 이내 / 비슷한 이름 |
| `resolve_report(id, action, note)` | 관리자: 대상 숨김·복구·기각 |
| `resolve_suggestion(id, accept)` | 관리자: 수정 제안 반영·반려 |
| `delete_my_account()` | 본인 계정과 모든 개인 기록 삭제(연쇄 삭제) |

## 5. 평면도 JSON (schemaVersion 1)

```json
{
  "schemaVersion": 1,
  "canvas": { "width": 1000, "height": 800, "gridSize": 20 },
  "objects": [
    {
      "id": "obj_…", "type": "bath", "subtype": "warm_bath", "shape": "circle",
      "label": "온탕", "x": 120, "y": 140, "width": 200, "height": 200,
      "rotation": 30, "color": "#EBC9B9", "zIndex": 1,
      "temperature": 41, "description": null, "groupId": null, "fontSize": null,
      "locked": false, "personalRating": null, "personalNote": null
    }
  ]
}
```

- 좌표 단위는 캔버스 논리 단위이며 `(x, y)`는 회전 전 상자의 왼쪽 위, 회전은 상자 중심 기준입니다.
- `normalizePlan`이 저장본을 읽을 때 누락값 기본화·범위 제한·중복 id 정리를 하므로 오래되거나 일부 손상된 문서도 열립니다. 알 수 없는 모듈은 사용자 정의 도형으로 표시됩니다.
- 공개 스냅샷에는 허용 목록의 키만 남습니다. `personalRating`, `personalNote`, `locked`는 제외됩니다. 서버(`sanitize_canvas`)와 클라이언트 미리보기(`sanitizeForPublic`)의 결과가 같은지 DB 테스트로 확인합니다.

## 6. 평면도 에디터

- 입력은 Pointer Events로 통일했습니다: 팔레트 탭 후 캔버스 탭(배치), 팔레트에서 위로 끌어 놓기, 이동, 회전된 좌표계에서의 크기 조절, 15° 단위 회전, 영역 선택, 핀치·휠 확대, 두 손가락/빈 곳 드래그 이동.
- 연속 동작(이동·크기·회전)은 `beginGesture → live → endGesture`로 한 번의 실행 취소 단위가 됩니다.
- 자동 저장: 변경 후 1.2초 디바운스, 실패 시 재시도. 저장 전 내용은 `localStorage`의 `sauna-atlas:draft:<planId>`에 임시 보관하고, 다음에 열 때 복원 여부를 묻습니다. 저장되지 않은 변경이 있으면 페이지 이탈을 확인합니다. 저장 실패 시 “저장됨”을 표시하지 않습니다.
- 새 객체는 시트 밖을 눌러도 가장 가까운 시트 안쪽에 놓입니다.

## 7. 지도

- Kakao SDK는 `autoload=false`로 필요할 때만 불러옵니다. 키가 없거나 로드에 실패하면 목록으로 대체하고 그 이유를 표시합니다.
- 나의 지도 마커는 방문 횟수를 숫자로 표시하며 크기는 30–60px 범위에서 방문 횟수에 따라 커집니다. 위치가 확인되지 않은 장소는 지도에 올리지 않습니다(임의 좌표 없음).
- 탐색 지도는 공용 사우나만 표시하고 개인 방문 정보는 노출하지 않습니다.

## 8. 로컬 체험 모드

`LocalApi`는 같은 `AtlasApi` 인터페이스를 localStorage로 구현합니다. 사용자는 하나(로컬 사용자)이며, 소유권·미래 날짜 거부·공개 정제·복제·멱등 가져오기 같은 서버 규칙을 같은 방식으로 흉내 냅니다. E2E는 이 모드에서 실행합니다. 테스트용으로 `localStorage['sauna-atlas:local:fail-writes'] = '1'`이면 모든 쓰기가 네트워크 오류로 실패합니다.
