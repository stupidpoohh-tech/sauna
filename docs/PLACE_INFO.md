# 장소 정보 · 복수 조건 필터

마이그레이션: `supabase/migrations/20261212000000_place_info.sql` · 도메인 로직: `src/lib/placeInfo.ts` · JSON: `src/lib/placeJson.ts` · 관리자 화면: `/admin/places`, `/admin/places/:saunaId`

## 1. 데이터 구조

### `saunas`에 추가한 열

| 열 | 값 | 비고 |
|---|---|---|
| `women_only`, `is_private`, `outdoor_bath`, `fire_kiln` | `yes` / `no` / `unknown` (기본 `unknown`) | 전국한탕 상단 특징 필터 |
| `restaurant`, `snack_bar`, `lounge`, `sleeping_room`, `parking`, `body_scrub`, `massage` | 같음 | 상세 필터 편의시설 |
| `instagram_url`, `reservation_policy`(`required`/`optional`/`none`/`unknown`) | | |
| `information_notes`, `information_source`, `hours_notes` | 텍스트 | |
| `closure_rules text[]` | `'2-tue'`(둘째 화요일), `'L-mon'`(마지막 월요일) | 정기휴무 |

기존 열 `phone`, `website`, `operating_status`, `last_verified_at`(확인일)는 그대로 씁니다. 기존 자유 입력 `opening_hours`, `admission_fee`는 지우지 않고, 구조화 정보가 없을 때만 상세에 그대로 보여 줍니다.

시설 유형(`category`)이나 이름으로 상태 값을 추정하지 않습니다. 기존 `private_sauna` 장소도 `is_private = 'unknown'`으로 시작합니다.

### 새 테이블

| 테이블 | 주요 열 |
|---|---|
| `sauna_hours` | `scope`(`main`/`jjimjil`/`restaurant`/`snack_bar`), `day`(mon…sun), `seq`(구간 순번), `status`(`open`/`24h`/`closed`/`unknown`), `open_time`, `close_time`, `closes_next_day`(생성 열: 마감 ≤ 시작), `last_admission` |
| `sauna_prices` | `name`, `amount` / `min_amount` / `max_amount`(정수 원, NULL = 미확인, 0 = 무료), `unit`(`person`/`room`/`hour`/`session`/`item`/`other`), `condition`, `usage_time`, `is_representative`(장소당 1개), `notes`, `verified_at`, `sort_order` |
| `sauna_menus` | `category`(`meal`/`bunsik`/`snack`/`drink`/`other`), `name`, 금액 3종, `unit_label`, `vendor_type`(`restaurant`/`snack_bar`/`other`), `sale_hours`, `availability`(`on_sale`/`ended`/`unknown`), `notes`, `verified_at` |

중복 방지 고유 인덱스: 요금은 (장소, 정규화한 이름, 조건, 단위), 메뉴는 (장소, 정규화한 이름, 단위 표기).

### 권한

- 세 테이블 모두 RLS 사용. 조회는 `exists (select 1 from saunas where id = sauna_id)`로 `saunas`의 RLS(공개·운영 중 장소, 관리자는 전체)를 그대로 따릅니다. 숨긴 장소의 요금·메뉴는 일반 사용자에게 보이지 않습니다.
- 쓰기 정책은 `is_admin()`(서버의 `app_admins` 테이블)만 허용합니다. 사용자 메타데이터는 보지 않습니다.
- `saunas_guard_info` 트리거: `anon`/`authenticated` 역할이 공식 정보 열(상태 11종, 연락처·예약·운영 상태·확인일·출처·휴무 규칙 등)을 바꾸려 하면 관리자가 아닐 때 거부합니다. INSERT 시 새 열은 기본값으로 되돌립니다. 열 단위 권한으로도 일반 사용자의 새 열 입력을 막습니다.
- `admin_save_place_info`는 `SECURITY INVOKER`입니다. 함수 안에서 관리자 여부를 다시 확인하고, 실패하면 전체 롤백합니다. service_role 키는 쓰지 않습니다.

### 파생값 (`sauna_directory` 뷰)

- `rep_price_*`: 대표 요금 1건
- `bath_price`: 대표 요금의 단위가 `person`일 때만 `coalesce(amount, min_amount)`. 1실·시간 단위 요금은 1인 비교(가격대 필터·가격순 정렬)에 섞지 않습니다.
- `price_band`(1~5): `bath_price` 기준. 필터와 정렬이 같은 값을 씁니다.
- `open_now`: `sauna_open_at(id, now())` — Asia/Seoul 기준, `true`/`false`/`null`(판단 불가)
- `is_24h`: 기본 시설(`main`) 7개 요일이 모두 24시간일 때만

### 영업 판정 순서

1. `operating_status`가 휴업·폐업·이전이면 `false`, 운영 중이 아니면(미확인 등) `null`
2. 정기휴무 규칙(`closure_rules`)에 해당하면 `false`
3. 전날 자정 넘김 구간이 아직 끝나지 않았으면 `true`
4. 오늘 상태: `24h` → `true`, `closed` → `false`, `unknown`/행 없음 → `null`, `open` → 구간 안이면 `true`, 밖이면 `false`

판정할 수 없으면 “영업 중”으로 표시하지 않습니다. 같은 규칙을 `placeInfo.ts`의 `openAt`이 로컬 모드에서 재현합니다.

## 2. 전국한탕 검색

- 목록: PC(1024px 이상)는 지금 지도에 보이는 범위의 목욕탕만 보여 주고, 지도를 옮기거나 확대하면 그 영역으로 갱신합니다(‘지도 영역 N곳 · 전체 M곳’). 위치 미확인 장소는 이때 목록에서 빠집니다. 영역에 없으면 ‘검색 결과가 보이게 지도 맞추기’를 제공합니다. 그보다 좁은 화면은 처음 5곳만 보이고 ‘더 보기’로 10곳씩 펼칩니다.
- 지도 핀 위에 목욕탕 이름표를 표시합니다. 다른 이름표와 겹치는 이름표는 숨기고(핀은 그대로), 선택한 핀의 이름표를 우선합니다.

- 시설 유형 단일 선택 필터를 없앴습니다. (탕방 화면의 유형 필터는 그대로입니다.)
- 상단: [전체] [여성전용] [프라이빗] [노천탕] [불가마] … [필터]. 여러 개 선택 시 AND, 값이 `yes`인 곳만 포함합니다(미확인은 제외).
- 상세 필터: 지역(시·도 → 시·군·구), 가격대 5구간(OR), 운영 조건(현재 영업 중 / 24시간 / 예약제), 편의시설 7종(AND). “검색 결과 N곳 보기”로 적용합니다.
- 상태는 URL 하나에 있습니다: `?q=&f=outdoor_bath,fire_kiln&am=parking&price=1,2&op=open,24h,resv&region=&district=&sort=`. 지도와 목록이 같은 결과를 씁니다.
- 정렬: 이름순, 거리순(위치 확인 후), 기본 목욕료 낮은/높은 순(1인 대표 요금이 있는 곳이 있을 때만), 공개 평균 평점순, 신규 등록순. 가격 정렬에서 요금 미확인 장소는 뒤로 갑니다.

### 장소 등록 화면의 장소 정보 입력

- 장소 등록(`/saunas/new`) 4단계는 장소 정보 관리와 같은 폼(기본 정보·시설·편의·운영시간·이용 요금·먹거리)을 씁니다(`PlaceInfoDraft`, `src/pages/AdminPlacePage.tsx`). 모두 선택 입력이고, 이름·주소·위치는 등록 화면 1~3단계에서 받습니다.
- 등록 버튼을 누르면 먼저 입력값을 검사합니다(오류가 있으면 해당 탭으로 옮기고 장소를 만들지 않음). 장소를 만든 뒤 입력한 항목만 `save_place_info` 한 번으로 저장하므로 변경 이력에도 남고, 홈 필터·정렬에 바로 쓰입니다. 미확인·빈 값은 보내지 않습니다.
- 장소 저장 후 정보 저장만 실패하면 장소는 남기고 "장소 정보 수정에서 다시 입력" 안내를 띄웁니다.
- 자유 텍스트 `opening_hours`, `admission_fee` 입력은 등록 화면에서 없앴습니다. 기존 값은 그대로 보존·표시합니다.

## 3. 사용자 수정 · 변경 로그 · 되돌리기 (`20261213000000_place_info_edits.sql`)

- 로그인 사용자는 상세페이지 ⋯ › ‘장소 정보 수정’(`/explore/saunas/:id/edit`)에서 기본 정보(연락처·예약·운영 상태·안내·확인일·출처)·시설·편의·운영시간·이용 요금·먹거리를 고칩니다. 저장하면 바로 반영됩니다.
- 이름·주소·지도 위치와 대표 그림은 이 경로로 바꿀 수 없습니다(이름·주소는 기존대로 등록자·관리자, 대표 그림은 관리자). 숨긴 장소는 관리자만 수정합니다. JSON 일괄 입력은 관리자 전용입니다.
- 저장은 모두 `save_place_info` 하나를 거칩니다. 저장 전후 스냅숏(공식 정보 열 + 운영시간·요금·메뉴 전체)과 편집자를 `place_info_revisions`에 남깁니다. 바뀐 것이 없으면 기록하지 않습니다. 일반 사용자는 하루 30회까지 저장할 수 있습니다.
- 정보 테이블과 공식 정보 열의 직접 쓰기는 여전히 관리자만 가능하므로, 일반 사용자의 변경은 기록 없이 들어갈 수 없습니다. 이 때문에 `save_place_info`는 SECURITY DEFINER이며, 함수 안에서 로그인·장소 공개 상태·변경 가능 항목·횟수를 확인합니다. 내부 함수(`apply_place_info`, `place_info_snapshot`, `place_info_restore`)는 실행 권한을 주지 않았습니다.
- 관리자: 편집 화면의 ‘변경 이력’ 탭에서 최신순 기록과 변경 전/후 표를 봅니다(`place_revisions`). ‘이 변경 전으로 되돌리기’(`revert_place_revision`)는 그 변경 **직전 상태**로 복원하므로 이후 변경도 함께 되돌아갑니다(확인 창에 건수 표시). 되돌리기도 새 기록으로 남아 다시 되돌릴 수 있습니다.
- 기록과 편집자 ID는 관리자만 봅니다. 편집자 계정을 삭제하면 기록은 남고 편집자 ID만 비웁니다.
- `admin_save_place_info`는 같은 규칙으로 저장하는 호환 함수로 남겼습니다.

## 4. 관리자 입력

`/admin/places`에서 장소를 찾아 들어가면 탭 6개가 있습니다: 기본 정보 · 시설·편의 · 운영시간 · 이용 요금 · 먹거리 · JSON 입력. 상세 페이지 메뉴(⋯)에도 관리자에게만 ‘장소 정보 편집’이 보입니다.

- 운영시간: 매일 동일 / 평일·주말 / 요일별 / 24시간 / 미확인. 요일별은 여러 구간, 자정 넘김, 마지막 입장, 선택 요일로 복사. 정기휴무(n째 요일), 찜질·식당·매점 시간을 따로 저장합니다.
- 요금: 자주 쓰는 항목 버튼, 금액 칸에 `12000` 또는 `12000-15000`, 비우면 미확인. 대표 요금 1개 선택, 확인일 일괄 적용. 기본은 병합이며, 전체 교체를 고르면 지워질 항목을 확인한 뒤 저장합니다.
- 먹거리: 기본 분류·판매처를 정해 두고 Enter로 다음 줄 추가. 판매 상태(판매 중/판매 종료/미확인).

## 5. JSON 입력 (schemaVersion 1)

흐름: 붙여 넣기 → **검사** → 대상 장소 확인 → 변경 전/후 표 → 확인 체크 → **저장** → 결과(추가·수정·삭제 건수).

규칙

- `schemaVersion`은 1이어야 합니다. 알 수 없는 키는 오류입니다(오타로 정보가 빠지는 것을 막기 위해).
- 없는 키와 `null`은 **변경 없음**입니다. 값을 지우려면 폼에서 지웁니다.
- `placeId`가 있으면 편집 중인 장소와 같아야 합니다. JSON으로 장소를 새로 만들지 않습니다.
- `basicInfo.address`는 반영하지 않습니다(경고만 표시). 주소·좌표는 기본 정보 탭의 주소 검색으로 바꿉니다. `basicInfo.name`이 다르면 경고합니다.
- `prices`, `food.menus`는 기본 병합입니다. `id`가 같거나, 없으면 (이름·조건·단위) / (이름·단위 표기)가 같은 항목을 수정하고, 나머지는 추가합니다. 항목 안에서도 없는 키는 기존 값을 유지합니다. 금액(`amount`/`minAmount`/`maxAmount`)은 하나라도 주면 세 값을 함께 바꿉니다.
- 전체 교체는 `"replace": ["prices"]`, `"replace": ["menus"]` 또는 미리보기 화면의 체크로만 합니다.
- `businessHours`는 준 범위(기본 시설, `jjimjil`, `food.restaurantHours`, `food.snackBarHours`)만 대체하고 다른 범위는 그대로 둡니다.
- 금액은 쉼표·‘원’ 없는 0 이상의 정수입니다. `0`은 무료, 없음/`null`은 미확인입니다.

키 목록

| 위치 | 키 |
|---|---|
| 최상위 | `schemaVersion`, `placeId`, `basicInfo`, `features`, `amenities`, `businessHours`, `prices`, `food`, `verifiedAt`(YYYY-MM-DD), `source`, `replace` |
| `basicInfo` | `name`, `address`(미반영), `phone`, `website`, `instagram`, `reservationPolicy`(`required`/`optional`/`none`/`unknown`), `businessStatus`(`operating`/`temporarily_closed`/`closed`/`unknown`), `notes` |
| `features` | `womenOnly`, `private`, `outdoorBath`, `fireKiln` — 값 `yes`/`no`/`unknown` |
| `amenities` | `restaurant`, `snackBar`, `lounge`, `sleepingRoom`, `parking`, `bodyScrub`, `massage` |
| `businessHours` | `timezone`(`Asia/Seoul`만), `mode`(`daily`/`weekday_weekend`/`weekly`/`24h`/`unknown`), `open`, `close`, `lastAdmission`, `closedWeekdays`, `weekend{open,close,lastAdmission}`, `days{mon…sun: {status, open, close, intervals[{open,close}], lastAdmission}}`, `monthlyClosures`(`["2-tue"]`), `notes`, `jjimjil`(같은 형식) |
| `prices[]` | `id`, `name`, `amount`, `minAmount`, `maxAmount`, `currency`(`KRW`), `unit`, `condition`, `usageTime`, `isRepresentative`, `notes`, `verifiedAt`, `sortOrder` |
| `food` | `restaurantHours`, `snackBarHours`(운영시간 형식), `menus[]` |
| `food.menus[]` | `id`, `category`, `name`, `amount`, `minAmount`, `maxAmount`, `unitLabel`, `vendorType`, `saleHours`, `availability`, `notes`, `verifiedAt`, `sortOrder` |

예시 (설명용입니다. 운영 DB에 넣지 않았습니다)

```json
{
  "schemaVersion": 1,
  "placeId": "<편집 중인 장소 ID>",
  "basicInfo": { "phone": "02-000-0000", "reservationPolicy": "none" },
  "features": { "outdoorBath": "yes", "fireKiln": "unknown" },
  "amenities": { "restaurant": "yes", "snackBar": "yes", "parking": "no" },
  "businessHours": {
    "timezone": "Asia/Seoul",
    "mode": "daily",
    "open": "06:00",
    "close": "02:00",
    "lastAdmission": "01:00",
    "closedWeekdays": ["wed"],
    "monthlyClosures": ["2-tue"]
  },
  "prices": [
    { "name": "기본 목욕료", "amount": 12000, "unit": "person", "condition": "성인", "isRepresentative": true },
    { "name": "프라이빗 이용료", "minAmount": 40000, "maxAmount": 60000, "unit": "room", "usageTime": "2시간" }
  ],
  "food": {
    "snackBarHours": { "mode": "daily", "open": "10:00", "close": "22:00" },
    "menus": [{ "category": "drink", "name": "식혜", "amount": 4000, "vendorType": "snack_bar" }]
  },
  "verifiedAt": "2026-12-09",
  "source": "업체 전화 확인"
}
```

## 6. 상세 페이지

탭: 정보 · 먹거리 · 한줄평 · 탕 도면 · 나의 한탕. 진입 경로별 기본 탭은 기존 규칙을 유지합니다.

- 정보: 운영시간(오늘 먼저, 매일 같으면 한 줄, 아니면 요일별 펼치기), 마지막 입장, 정기휴무, 주소·전화·예약, “SAUNA ALERT · PRICE LIST” 목욕권 요금표, 있음으로 확인된 편의시설, 링크, 확인일·출처.
- 먹거리: “한탕 매점” 메뉴판. 상태 4가지를 구분합니다 — 메뉴 있음 / 식당·매점은 있으나 메뉴 미등록 / 식당·매점 없음 / 미확인. 메뉴를 지어내지 않습니다.

## 4. 관리자 장소 숨기기 · 다시 공개 · 완전 삭제 (`20261217000000_admin_sauna_remove.sql`)

화면: 관리자 장소 화면(`/admin/places/:id`)의 **숨김·삭제** 탭. 관리자 장소 목록에는 숨긴 장소도 `숨김` 표시와 함께 나옵니다.

- **숨기기**(`admin_set_sauna_visibility`): 목록·지도·검색·상세에서 사라지고 데이터는 그대로입니다. 다시 공개할 수 있습니다.
- **완전 삭제**(`admin_delete_sauna`): 되돌릴 수 없습니다. 장소 이름을 정확히 입력해야 실행됩니다. 실행 전에 영향 건수(`admin_sauna_impact`)를 보여 줍니다.
  - 함께 지워짐(기존 외래 키 cascade): 평점·한줄평, 공동 도면과 변경 기록, 예전 공개 평면도, 장소 정보(운영시간·요금·메뉴)와 변경 기록, 정보 수정 제안, 대표 그림
  - 남음(장소 연결만 끊김): 사용자가 담은 장소, 방문 기록(메모 포함), 한탕 계획, 개인 평면도
- 숨기거나 지우기 전에, 이름을 직접 적지 않고 담아 둔 사용자 기록(`user_places.custom_name`이 비어 있는 행)에 장소 이름·유형·지역을 옮겨 적습니다. 이 처리가 없으면 `user_places_name_or_sauna` 제약 때문에 삭제가 실패하고, 숨긴 장소는 사용자 화면에 '이름 없는 장소'로 보입니다.
- 세 함수는 SECURITY DEFINER입니다. 다른 사용자의 개인 기록에 이름을 옮겨 적고 건수를 세야 하는데 개인 기록 RLS(본인 전용)를 완화하지 않기 위해서입니다. 모두 첫 줄에서 `is_admin()`이 아니면 거부하며, 영향 확인은 건수만 돌려줍니다.
- 신고 처리의 '숨김'(`resolve_report`)은 예전 방식 그대로이며 이름 옮겨 적기를 하지 않습니다.
- 삭제 기록(누가 언제 지웠는지)은 따로 남지 않습니다.
