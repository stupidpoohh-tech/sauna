# 구조와 데이터 모델

## 1. 전체 구조

```
브라우저 (React SPA, Cloudflare Pages 정적 호스팅)
 ├─ AtlasApi ── SupabaseApi ── supabase-js ──▶ Supabase (PostgREST · Auth · RPC)
 │           └─ LocalApi ──── localStorage   (체험 모드, 서버 규칙을 같은 방식으로 흉내)
 ├─ MapLibre GL JS(CDN) ──▶ 자체 스타일 + OpenFreeMap 벡터 타일 (키 없음)
 ├─ /api/address/* ──▶ Cloudflare Pages Functions (functions/, server/address.ts)
 │                       ├─ 승인키: 서버 Secret(JUSO_SEARCH_KEY, JUSO_COORD_KEY)
 │                       ├─ 도로명주소 검색 API → 후보(도로명·지번·좌표 키)
 │                       ├─ 좌표제공 API → UTM-K(EPSG:5179) → proj4 → WGS84, 대한민국 범위 검사
 │                       └─ 결과 캐시(Cache API) · 클라이언트별 호출 제한 · Supabase 로그인 확인
 └─ 서비스 워커 (앱 셸·정적 자산 캐시, API 응답은 캐시하지 않음)
```

- 보안은 화면이 아니라 **데이터베이스**가 결정합니다. 모든 테이블에 RLS를 켜고, 기본 권한을 모두 회수한 뒤 필요한 권한만 명시적으로 부여합니다(열 단위 권한 포함).
- 여러 테이블을 함께 바꾸는 작업(공개, 복제, 방문 예정 완료, 가져오기, 장소 병합, 신고 처리)은 `security definer` RPC로만 처리하고 함수 안에서 `auth.uid()`와 소유권을 확인합니다.
- 프런트엔드에 들어가는 키는 Supabase **anon 키**뿐입니다. 주소 API 승인키는 서버 함수의 환경 변수에만 있고 응답·번들에 포함되지 않습니다(빌드 결과에서 검사). service_role 키는 어디에도 쓰지 않습니다.

## 2. 파생값 원칙

방문 횟수, 첫/최근 방문일, 올해 방문 수, 평균 만족도, 지출 합계, 도감 번호는 **저장하지 않고** 방문 행에서 계산합니다(`src/lib/domain/places.ts`, `stats.ts`). 방문을 추가·수정·삭제하면 개인 데이터 쿼리 하나만 무효화하면 지도·컬렉션·통계·캘린더가 함께 갱신됩니다.

- 도감 번호: 첫 방문일 → 같은 날이면 가장 이른 방문 기록 생성 시각 → 장소 생성 시각 → id 순. 방문이 없는 장소는 번호가 없습니다.
- 방문 예정은 `wishlists`에만 저장되며 방문 횟수·통계에 들어가지 않습니다. `visits`는 미래 날짜를 거부합니다(한국 시간 기준, 하루 여유).
- 통계는 오늘까지의 완료 방문만 사용합니다.

## 3. 테이블

| 테이블 | 용도 | 접근 |
|---|---|---|
| `profiles` | 표시 이름, 공개 아이디(`username`), 캐릭터 아바타(`avatar_key`), 소개(`bio`), 운영 상태. 가입 시 트리거로 생성 | 열 단위 권한: 누구나 `id·display_name·avatar_key·created_at`만 조회, 나머지는 함수로만. 본인만 수정 |
| `profile_privacy_settings` | 공개 프로필·검색 노출·항목별 공개 설정(모두 false 기본) | 본인만 |
| `app_admins` | 관리자 목록. `is_admin()`이 참조 | 클라이언트 접근 불가(SQL Editor로만 추가) |
| `saunas` | 공용 사우나 디렉터리. `normalized_name`(트리거), `address`(도로명주소 우선), `parcel_address`(지번), `detail_address`, `latitude/longitude`(WGS84, 대한민국 범위 제약), `location_status`, `location_source`(address_api/map_pick/legacy), `location_verified_at`(트리거 기록), `external_place_id`(유일), `operating_status`, `moved_to_sauna_id`, `visibility` | 공개 항목은 누구나 조회. 등록은 로그인 사용자(`created_by`=본인 강제). 수정은 등록자·관리자, `visibility`는 관리자만 |
| `user_places` | 개인 장소. `sauna_id`가 비어 있으면 위치 미확인 개인 장소(`custom_name/category/region`). `(user_id, sauna_id)` 유일. `rating`은 나의 평점의 유일한 원본, `hidden_from_profile`은 공개 프로필 숨김 | 본인만 |
| `visits` | 완료 방문. 날짜·시간·만족도(1–5)·금액·동행·메모, `import_reference`(사용자별 유일) | 본인만 |
| `wishlists` | 방문 예정. 장소당 진행 중(`planned`) 1건, 완료 시 `completed_visit_id` | 본인만 |
| `floor_plans` | 개인 평면도 원본. `canvas_data` JSON, 층·공간 구분·정렬, 복제 출처(`source_publication_id`, `source_author_name`) | 본인만 |
| `floor_plan_publications` | 공개 스냅샷. 원본 1개당 1개, `version`, `status`(published/unpublished/hidden), `like_count` | `published`는 누구나 조회. 쓰기는 RPC 전용 |
| `floor_plan_likes` | “도움이 됐어요”. (공개본, 사용자) 유일, 트리거로 집계 | 본인 것만 조회·추가·삭제 |
| `reviews` | 사우나별 평가(사용자당 1개). `rating`은 `user_places.rating` 복사본(트리거), `content` 150자, `is_rating_public`/`is_review_public`, `visit_verified`(방문 트리거) | 본인·관리자만 직접 조회. 공개 목록·집계는 `sauna_reviews`·`sauna_review_stats` 함수로만. 본인만 작성·수정(내용·공개 여부 열만)·삭제 |
| `moderation_actions` | 신고 처리 이력 | 관리자만 |
| `discovery_settings` | 탕방 최소 집계 인원(방문 5명 이상만 설정 가능, 평가 3명) | 관리자만 |
| `reports` | 신고 | 본인 신고 작성·조회, 관리자 전체 |
| `sauna_suggestions` | 정보 수정 제안 | 본인 작성·조회, 관리자 처리 |
| `import_batches` | 가져오기 배치(원본 해시로 멱등) | 본인 조회 |

뷰 `sauna_directory`(security_invoker)는 사우나에 공개 평면도 수, 공개 평점 수·평균(소수 1자리), 공개 한줄평 수를 붙여 홈 목록에 씁니다(집계는 `sauna_review_stats`). 개인 방문 정보는 포함하지 않습니다.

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
| `find_sauna_candidates(name, lat, lng, external_id, address, parcel_address)` | 중복 등록 후보: 외부 장소 ID 일치 / 같은 주소(도로명·지번, 공백·괄호 참고항목 무시) / 같은 이름 / 150m 이내 / 비슷한 이름. 뒤 두 인자는 선택 |
| `resolve_report(id, action, note)` | 관리자: 대상(목욕탕·도면·한줄평·프로필) 숨김·복구·기각, `moderation_actions`에 기록 |
| `public_profile`, `public_profile_places`, `public_profile_reviews`, `public_profile_plans` | 공개 프로필 조회. 공개 설정·장소 숨김·운영 상태를 서버에서 확인하고 지정 열만 반환. `preview`는 본인만 |
| `search_profiles(q, limit, offset)` | 공개·검색 허용 사용자만, 닉네임·아이디로 검색(2~30자, 최대 20개씩) |
| `sauna_reviews(sauna, sort, limit, offset)` | 공개 평점·한줄평 목록(방문 검증된 것만) |
| `get_my_profile()`, `admin_report_target(type, id)` | 본인 프로필 전체 / 관리자용 신고 대상 미리보기 |

| `discover_saunas(metric, period, region, category, limit, offset)` | 탕방 장소 단위 공개 집계(집계 동의·최소 인원 적용, 사용자·날짜 미반환) |
| `discover_metrics()` | 지금 운영 가능한 인기 기준 |
| `public_reviews(sauna, region, category, sort, text_only, limit, offset)` | 전체 공개 평가 목록(`sauna_reviews`가 감싸 씀) |

소셜 기능의 상세 규칙은 [SOCIAL.md](SOCIAL.md), 탕방은 [DISCOVERY.md](DISCOVERY.md), 장소 정보·복수 조건 필터·관리자 JSON은 [PLACE_INFO.md](PLACE_INFO.md)를 봅니다.
| `admin_save_place_info(sauna, payload)` | 관리자: 장소 정보(기본·시설 상태·운영시간·요금·먹거리) 부분 저장. 목록은 병합/교체, 한 트랜잭션 |
| `sauna_open_at(sauna, at)` | Asia/Seoul 기준 영업 여부(true/false/null) |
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

## 7. 지도와 위치 등록

- MapLibre GL JS는 `src/components/map/maplibre.js`가 필요할 때 CDN에서 불러옵니다. 스타일은 자체 스타일(`/maps/hantang-style.json`, OpenFreeMap 타일)이며 실패하면 OpenFreeMap Positron으로 대체하고, `VITE_MAP_STYLE_URL`로 바꿀 수 있습니다. 위치 선택 지도(`LocationPicker`)도 같은 로더·스타일을 씁니다. 불러오지 못하면 목록 또는 안내로 대체합니다. 좌표는 항상 `[lng, lat]` 순서로 MapLibre에 넘깁니다.
- 나의 지도 마커는 방문 횟수를 숫자로 표시하며 크기는 30–60px 범위에서 방문 횟수에 따라 커집니다. 위치가 확인되지 않은 장소는 지도에 올리지 않습니다(임의 좌표 없음).
- 탐색 지도는 공용 사우나만 표시하고 개인 방문 정보는 노출하지 않습니다.

### 위치 등록 흐름 (`/saunas/new`, `/saunas/new?place=<개인 장소>`)
1. 자체 DB에서 이미 등록된 사우나 검색(이름·도로명·지번 주소) → 있으면 연결
2. 없으면 이름·시설 유형 → 주소 검색(검색 버튼·Enter로만 호출) → 후보 선택(도로명·지번 표시) → 좌표 요청 → 지도 핀 표시 → 핀 끌기·지도 누르기로 미세 조정 → 등록
3. 주소 API가 없거나 실패: 주소를 직접 적고 지도에서 위치를 고르거나(`map_pick`), 좌표 없이 위치 미확인으로 저장. 변환 실패 시 좌표를 만들지 않습니다.
4. 중복 확인: 이름·좌표·도로명/지번 주소로 `find_sauna_candidates`. 후보가 있으면 “다른 곳입니다” 확인 전에는 등록할 수 없습니다.
5. 개인 장소의 위치 확인은 좌표가 있어야 확정하며 `link_place_to_sauna`로 연결합니다(개인 장소를 지우거나 새로 만들지 않음. 같은 사우나에 이미 연결된 개인 장소가 있을 때만 기존 규칙대로 기록을 병합).

### 미확인 장소 위치 등록 (`/my/locations`)
- 위치가 없는 개인 장소만 나열합니다. 장소마다 기존 사우나 후보 연결 또는 주소 검색 → 좌표 → 지도 확인 후 “확정 대기”로 모읍니다.
- “N곳 저장”은 400ms 간격으로 차례로 저장하고, 실패한 장소만 다시 시도할 수 있습니다. 사우나를 만든 뒤 연결만 실패한 경우 다시 시도에서 사우나를 또 만들지 않습니다.

### 주소 API 호출 제어
- 브라우저: 입력 중 호출 없음, 같은 요청 공유(진행 중) + 10분 메모리 캐시, 요청 사이 최소 350ms 간격.
- 서버 함수: 같은 검색어/주소 결과를 Cache API에 보관(검색 1일·좌표 7일), 클라이언트 IP별 분당 30회(인스턴스 단위), Supabase가 설정되어 있으면 로그인 토큰 확인.
- 오류 구분: `not_configured`(키 없음) · `unavailable`(서버 함수 없음) · `invalid_request` · `unauthenticated` · `key_rejected` · `rate_limited` · `upstream_error` · `coord_not_found` · `conversion_failed`. 결과 없음은 오류가 아니라 빈 목록입니다. 지도 로드 실패는 `LocationPicker`가, 중복은 후보 목록이, DB 저장 실패는 화면 알림과 일괄 화면의 실패 표시가 따로 보여 줍니다.

## 8. 로컬 체험 모드

`LocalApi`는 같은 `AtlasApi` 인터페이스를 localStorage로 구현합니다. 사용자는 하나(로컬 사용자)이며, 소유권·미래 날짜 거부·공개 정제·복제·멱등 가져오기 같은 서버 규칙을 같은 방식으로 흉내 냅니다. E2E는 이 모드에서 실행합니다. 테스트용으로 `localStorage['sauna-atlas:local:fail-writes'] = '1'`이면 모든 쓰기가 네트워크 오류로 실패합니다.
