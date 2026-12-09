# 외부 서비스 설정 가이드 (대시보드 기준)

이 서비스는 Supabase, 행정안전부 도로명주소 개발자센터(주소 API), Cloudflare Pages 세 곳의 설정이 필요합니다.
지도는 MapLibre GL JS(CDN)와 자체 스타일(`public/maps/hantang-style.json`, OpenFreeMap 벡터 타일)로 표시하며 별도 키가 필요 없습니다.
모든 단계는 각 서비스의 웹 대시보드에서 진행할 수 있습니다. 메뉴 이름은 서비스 개편에 따라 조금 다를 수 있습니다.

> **브라우저 번들에 들어가는 값(`VITE_`)** — 공개되어도 되는 값만 넣습니다. **Supabase service_role(secret) 키는 절대 넣지 않습니다.**
>
> | 변수 | 값 |
> |---|---|
> | `VITE_SUPABASE_URL` | Supabase Project URL |
> | `VITE_SUPABASE_ANON_KEY` | Supabase anon(또는 publishable) 키 |
> | `VITE_MAP_STYLE_URL` | 비워 두면 OpenFreeMap. `none`이면 지도 끄기 |
> | `VITE_ENABLE_LOCAL_MODE` | 운영 배포에서는 `false` 권장(로컬 체험 모드 비활성화) |
>
> **서버 함수 전용 값(Pages Functions, Secret)** — 번들에 들어가지 않습니다. `VITE_` 접두사를 붙이지 않습니다.
>
> | 변수 | 값 |
> |---|---|
> | `JUSO_SEARCH_KEY` | 도로명주소 **검색 API** 승인키 |
> | `JUSO_COORD_KEY` | **좌표제공 API** 승인키 (검색 API 키와 별도) |
> | `JUSO_SEARCH_URL`, `JUSO_COORD_URL` | (선택) 엔드포인트 변경 시에만 |
> | `ADDRESS_REQUIRE_AUTH` | (선택) 기본은 Supabase 값이 있으면 로그인 사용자만 주소 API 허용. `false`면 확인 생략 |

---

## 1. Supabase

### 1-1. 프로젝트 만들기
1. https://supabase.com/dashboard 에서 **New project**를 만듭니다. 지역은 사용자와 가까운 곳(예: Northeast Asia (Seoul))을 고릅니다.
2. 데이터베이스 비밀번호는 안전한 곳에 보관합니다(앱에는 필요하지 않습니다).

### 1-2. 스키마 적용
1. 왼쪽 메뉴 **SQL Editor** → **New query**.
2. 저장소의 `supabase/migrations/` 파일을 **이름 순서대로** 하나씩 붙여넣고 **Run** 합니다.
   `20261208000000_init.sql` → `20261208010000_illustrations.sql` → `20261208020000_place_rating.sql` → `20261209000000_address_location.sql` → `20261210000000_social_archive.sql` → `20261211000000_discovery.sql` → `20261212000000_place_info.sql` → `20261213000000_place_info_edits.sql` → `20261214000000_privacy_defaults_rating_stats.sql` → `20261215000000_shared_floor_plans.sql` → `20261216000000_analytics_feedback.sql` → `20261217000000_admin_sauna_remove.sql`
   이미 운영 중인 프로젝트라면 적용하지 않은 파일만 실행합니다. `20261210000000_social_archive.sql`은 열 추가·제약 변경·함수/뷰 재생성만 하며 데이터를 지우지 않습니다. 기존 리뷰는 원래 공개 상태를 유지하고, 새 공개 설정은 모두 꺼짐으로 시작합니다. `20261211000000_discovery.sql`은 방문 통계 집계 동의 열(모두 미동의), 탕방 운영 설정 1행, 집계 함수만 추가합니다. 최소 인원을 더 엄격하게 하려면 관리자 계정으로 `update public.discovery_settings set min_visitors = 10;`(5 미만은 거부). `20261212000000_place_info.sql`은 `saunas`에 상태 열(모두 `unknown`)과 연락·출처 열을 추가하고 `sauna_hours`·`sauna_prices`·`sauna_menus` 테이블, 영업 판정 함수, 관리자 저장 RPC를 만들며 `sauna_directory` 뷰를 재생성합니다. 기존 `opening_hours`·`admission_fee` 텍스트는 그대로 보존합니다. 관리자 판정은 기존 `app_admins` 테이블(`is_admin()`)을 그대로 씁니다. `20261213000000_place_info_edits.sql`은 변경 기록 테이블과 저장·되돌리기 함수를 추가합니다(기존 데이터 변경 없음). `20261214000000_privacy_defaults_rating_stats.sql`은 설정 행이 없는 기존 계정에 현재 상태(모두 꺼짐)를 행으로 고정한 뒤 새 계정 기본값을 켜짐으로 바꾸고, 평균 평점 함수를 공개 여부와 무관하게 방문 확인 평점 전체로 바꿉니다. `20261215000000_shared_floor_plans.sql`은 사우나·층별 공동 도면 테이블과 변경 기록, 올리기·가져오기·되돌리기 함수를 추가하고, 공개 중인 도면 중 사우나·층별 가장 최근 것을 공동 도면 1판으로 복사합니다(기존 공개 스냅숏과 개인 도면은 지우지 않으며, 작업본에 연결 열 2개만 추가). `20261216000000_analytics_feedback.sql`은 사용 분석 이벤트 표·개발자 의견 표와 관리자 집계 함수만 추가합니다(기존 데이터 변경 없음, docs/ANALYTICS.md). `20261217000000_admin_sauna_remove.sql`은 관리자 장소 숨기기·다시 공개·완전 삭제 함수만 추가합니다(기존 데이터 변경 없음, docs/PLACE_INFO.md 4절). `20261218000000_review_public_defaults.sql`은 공개 설정에 평점·한줄평 공개 열 2개(새 계정 기본 켜짐, 비공개 평가가 있는 기존 계정은 꺼짐으로 시작)와 설정 변경 시 내 평가에 적용하는 트리거를 추가합니다(평가의 공개 상태는 바꾸지 않음, docs/SOCIAL.md).
   **이미 적용한 파일은 다시 실행하지 않습니다.** 예전 파일(예: 20261208·20261209)을 다시 실행하면 `sauna_directory` 뷰가 예전 정의로 덮어써져 비로그인 목록이 `permission denied for table reviews`로 실패합니다(2026-12-09 운영 장애, `docs/HANDOFF.md` 참고).
   적용 후 확인: `select count(*) from public.reviews;`(적용 전과 같아야 함), anon 키로 `profiles?select=*` 요청이 권한 오류가 나는지.
3. **Table Editor**에서 `saunas`, `user_places`, `visits` 등의 테이블이 생기고 각 테이블에 RLS가 켜져 있는지(“RLS enabled”) 확인합니다.

Supabase CLI를 쓰는 경우 `supabase link` 후 `supabase db push`로도 같은 마이그레이션을 적용할 수 있습니다.

### 1-3. 인증 설정
1. **Authentication → Sign In / Providers → Email**: 활성화. “Confirm email”은 운영에서는 켜 두는 것을 권장합니다(켜면 가입 후 메일 확인 화면이 표시됩니다).
2. **Authentication → URL Configuration**
   - **Site URL**: 배포 주소(예: `https://sauna-atlas.pages.dev` 또는 사용자 도메인)
   - **Redirect URLs**: `https://<배포 도메인>/auth/login`, 개발용 `http://localhost:5173/auth/login`
3. (선택) **Authentication → Emails**에서 확인 메일 문구를 한국어로 바꿀 수 있습니다.

### 1-4. 키 확인
**Project Settings → API**(또는 **API Keys**)에서
- **Project URL** → `VITE_SUPABASE_URL`
- **anon public**(또는 **publishable**) 키 → `VITE_SUPABASE_ANON_KEY`

`service_role`/`secret` 키는 복사하지 않습니다. 이 앱은 그 키 없이 동작하도록 만들었습니다.

### 1-5. 관리자 지정
관리자는 화면에서 스스로 지정할 수 없습니다(프로필 값으로 판단하지 않음).
1. 관리자가 될 계정으로 먼저 가입합니다.
2. **Authentication → Users**에서 해당 사용자의 UUID를 복사합니다.
3. **SQL Editor**에서 실행합니다.
   ```sql
   insert into public.app_admins (user_id) values ('<사용자 UUID>');
   ```
4. 다시 로그인하면 사이드바/MY 메뉴에 “신고 관리”가 나타납니다(`/admin/reports`).

해제는 `delete from public.app_admins where user_id = '<UUID>';` 입니다.

### 1-6. 최초 운영자 기록 가져오기
운영자 계정으로 로그인 → **MY → 데이터 가져오기**에서 `data/initial-import/operator-visits.txt` 내용을 붙여넣고, 미리보기 수치(장소 20 · 방문 47 · 방문 장소 19 · 예정 1)를 확인한 뒤 가져옵니다. 이후 **MY → 미확인 장소 위치 등록**에서 장소마다 주소를 검색해 위치를 확정하고 한 번에 저장합니다(장소 화면의 “주소로 위치 확인하기”로 하나씩 해도 됩니다).

---

## 2. 지도와 주소 API

### 2-1. 지도 (MapLibre + 자체 스타일 / OpenFreeMap) — 설정 불필요
- 기본은 자체 스타일 `/maps/hantang-style.json`이며, 불러오지 못하면 OpenFreeMap Positron으로 대체합니다. 키·가입이 필요 없습니다. 탐색·나의 지도와 위치 선택 지도가 같은 스타일을 씁니다.
- 지도 오른쪽 아래의 OpenFreeMap·OpenMapTiles·OpenStreetMap 저작권 표기를 가리지 않아야 합니다(앱은 표기를 그대로 둡니다).
- 다른 스타일을 쓰려면 `VITE_MAP_STYLE_URL`에 MapLibre 스타일 JSON 주소를 넣습니다. 유료 지도 API는 사용하지 않습니다.

### 2-2. 행정안전부 도로명주소 API (주소 검색 · 좌표 제공)
사용자는 이름과 주소만 입력하고, 위도·경도는 서버가 주소로부터 구합니다. 키가 없어도 **지도에서 직접 위치를 고르는 기능**은 동작합니다.

> 아래 절차는 공공데이터포털 안내(15057017 “실시간 주소정보 조회(검색API)”, 15056663 “실시간 주소별 좌표정보 조회(검색API)”: 별도 사이트 신청 방식(LINK), 무료, 개발·운영 자동승인, 1시스템 1승인키)와
> 일반적인 신청 흐름을 바탕으로 정리했습니다. 이 작업 환경에서는 business.juso.go.kr에 접속하지 못해 화면·메뉴 이름을 직접 확인하지 못했습니다. 실제 화면과 다르면 사이트 안내를 따라 주세요.

1. https://business.juso.go.kr → **API 신청**(또는 개발자센터 → 오픈API → API 신청).
2. **검색API(도로명주소)** 를 신청합니다.
   - 신청 유형: 처음에는 **개발**(기간 제한 있음)로 받아 시험하고, 서비스 시작 전에 **운영**으로 다시 받습니다.
   - 시스템 URL: 배포 주소(예: `https://sauna-atlas.pages.dev`, 사용자 도메인).
   - 발급된 승인키 → `JUSO_SEARCH_KEY`
3. 같은 방법으로 **좌표제공 API** 를 신청합니다. 키가 별도로 발급됩니다 → `JUSO_COORD_KEY`
4. 키를 Cloudflare Pages에 **Secret**으로 등록합니다(3-4 참고). 코드나 `.env`에 넣지 않습니다.
5. 호출 한도·이용 조건: 공공데이터포털에는 트래픽이 “기관 정책에 따라 상이”로 안내되어 있습니다. 무제한으로 가정하지 않도록
   - 서버 함수가 같은 요청 결과를 캐시(검색 1일, 좌표 7일)하고, 클라이언트별로 분당 30회까지만 상위 API로 보냅니다(인스턴스 단위, 최선 노력).
   - 브라우저는 검색 버튼을 누를 때만, 좌표는 주소 후보를 고른 뒤에만 요청하며, 같은 요청은 한 번만 보냅니다.
   - 더 엄격한 제한이 필요하면 Cloudflare 대시보드 **Security → WAF → Rate limiting rules**에서 `/api/address/*` 경로에 규칙을 추가하세요.
6. 저장 범위: 사용자가 고른 주소 1건의 도로명주소·지번주소·사용자가 확인한 좌표만 저장합니다. 검색 결과 목록 자체는 저장하지 않습니다. 최신 이용약관은 개발자센터에서 확인해 주세요.

**확인되지 않은 부분(배포 후 꼭 확인)**
- 엔드포인트(`/addrlink/addrLinkApi.do`, `/addrlink/addrCoordApi.do`)와 파라미터 이름(`confmKey`, `keyword`, `resultType=json`, `admCd` 등), 응답 키(`results.common`, `results.juso`, `entX`/`entY`)는 널리 쓰이는 형태로 구현했고 실제 호출로 검증하지 못했습니다. 다르면 `JUSO_SEARCH_URL`/`JUSO_COORD_URL` 또는 `server/address.ts`를 고칩니다.
- 좌표계는 개발자센터 Q&A 답변 기준 UTM-K(GRS80, EPSG:5179)로 보고 `proj4`로 WGS84로 바꿉니다.
- 이 작업 환경(해외 IP)에서는 juso.go.kr TLS 연결이 끊겼습니다. 해외 접속을 막는 정책이라면 Cloudflare Functions(해외 엣지에서 실행될 수 있음)의 호출도 막힐 가능성이 있습니다. 배포 후 `/api/address/search?q=세종대로 110`이 `upstream_error`를 반환하면 이 경우를 의심해 주세요. 그때도 지도 직접 선택은 동작합니다.

### 2-3. 로컬에서 주소 API 시험
```bash
cp .dev.vars.example .dev.vars   # JUSO_SEARCH_KEY, JUSO_COORD_KEY 입력
```
```bash
npm run dev
```
개발 서버가 `/api/address/*`를 서버 함수와 같은 코드로 처리합니다. Cloudflare 런타임으로 보려면 `npm run build` 후 `npx wrangler pages dev dist`(같은 `.dev.vars`를 읽음).

---

## 3. Cloudflare Pages (배포)

1. https://dash.cloudflare.com → **Workers & Pages → Create → Pages → Connect to Git**.
2. 이 저장소와 배포할 브랜치를 선택합니다.
3. 빌드 설정
   | 항목 | 값 |
   |---|---|
   | Framework preset | None (또는 Vite) |
   | Build command | `npm run build` |
   | Build output directory | `dist` |
4. **Environment variables (Production / Preview)**
   | 이름 | 값 |
   |---|---|
   | `NODE_VERSION` | `22` (Vite 8은 Node 20.19 이상 필요) |
   | `VITE_SUPABASE_URL` | 1-4의 Project URL |
   | `VITE_SUPABASE_ANON_KEY` | 1-4의 anon/publishable 키 |
   | `VITE_ENABLE_LOCAL_MODE` | `false` |
   | `JUSO_SEARCH_KEY` | 2-2의 검색 API 승인키 — **Encrypt(Secret)** 로 등록 |
   | `JUSO_COORD_KEY` | 2-2의 좌표제공 API 승인키 — **Encrypt(Secret)** 로 등록 |
   `VITE_` 값은 빌드 시점에 번들에 들어가므로, 값을 바꾼 뒤에는 **다시 배포**해야 합니다. `JUSO_*`는 서버 함수만 읽습니다(번들에 들어가지 않음). Production과 Preview에 각각 넣어야 하며, 개발용 키는 Preview에, 운영 키는 Production에 넣는 구성을 권장합니다.
5. **Save and Deploy**. 배포 후 주소를 Supabase Site URL/Redirect URLs(1-3)에 추가하고, 주소 API 신청 시 적은 시스템 URL과 같은지 확인합니다.
6. SPA 라우팅은 `public/_redirects`(`/* /index.html 200`), 캐시·보안 헤더는 `public/_headers`가 처리합니다. 저장소 루트의 `functions/`(주소 API 서버 함수)는 Pages가 자동으로 함께 배포합니다. 별도 설정은 필요 없습니다.

`wrangler`로 직접 올릴 때는 `npm run build` 후 `npx wrangler pages deploy dist --project-name sauna-atlas` 입니다(로컬 `.env.local`의 값으로 빌드됨).

---

## 4. 배포 후 확인 순서

1. 화면 상단에 “로컬 체험 모드” 띠가 **보이지 않는지** 확인합니다. 보이면 Supabase 변수가 빌드에 들어가지 않은 것입니다.
2. 회원가입 → (메일 확인) → 로그인.
3. 탐색 화면에서 지도가 보이는지 확인합니다. “지도를 불러오지 못해 목록으로 표시합니다”가 보이면 OpenFreeMap 접속이나 브라우저 WebGL을 확인합니다.
4. `https://<배포 도메인>/api/address/status`가 `{"search":true,"coord":true,...}`인지 확인합니다(키 값은 표시되지 않습니다). `false`면 Secret 이름·환경(Production/Preview)을 확인하고 다시 배포합니다.
5. 로그인 후 **사우나 등록 → 목록에 없어요 · 새로 등록**에서 `세종대로 110`을 검색해 후보 선택 → 지도에 핀이 서울시청 부근에 표시되는지 확인합니다.
6. 방문 기록 1건 추가 → 나의 지도·통계 반영 확인.
7. 두 번째 계정으로 로그인해 첫 계정의 방문 기록이 보이지 않는지 확인합니다.
