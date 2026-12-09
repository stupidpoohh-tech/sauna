# 한탕주의보 (SAUNA ALERT)

건전한 한탕주의를 지향합니다. — https://sauna-alert.pages.dev

방문 기록과 사용자가 직접 만든 내부 평면도를 아카이브하는 모바일 우선 웹 서비스입니다.
사진은 업로드하거나 저장하지 않으며, 시설 내부는 모듈형 평면도(JSON)로만 기록합니다.

| 영역 | 내용 |
|---|---|
| **홈** (발견) | 통합 검색(목욕탕 / 한탕주의자), 목욕탕 목록과 지도(같은 검색 상태, 전체화면), 내 주변·유형·지역·정렬, 신규 목욕탕 등록 |
| **탕방** (발견) | 요즘 뜨는 탕(방문 통계 집계 동의자 5명 이상), 최근·전체 공개 한줄평, 공개 평점 추천(3명 이상), 새롭게 등록된 탕, 다시 찾는 탕, 공개 탕 도면 — 실제 공개 데이터만 |
| **한탕 도감** (수집) | 방문한 장소만 장소당 카드 1장, 도감 번호, 지역·유형 필터, 정렬 |
| **MY** (개인) | 프로필, 목욕권(→ 한탕결산), 최근 한탕(→ 한탕 일지), 한탕 계획, 나의 탕 도면, 나의 한줄평, 개인정보 공개 설정, 가져오기, 계정 설정 |
| **목욕탕 상세** | 목욕탕 정보 / 나의 한탕 / 한줄평 / 탕 도면 |
| **공개 프로필** | `/users/:아이디` — 사용자가 켠 항목만(도감·한탕지도·한줄평·도면) |

서비스 구조와 소셜 기능의 규칙·보안 설계·Phase 2 계획은 [docs/SOCIAL.md](docs/SOCIAL.md), 탕방의 집계·개인정보 보호 기준은 [docs/DISCOVERY.md](docs/DISCOVERY.md)에 있습니다.

## 빠른 시작

```bash
npm install
```

```bash
cp .env.example .env.local   # 값이 비어 있으면 로컬 체험 모드로 실행됩니다
```

```bash
npm run dev
```

- 환경 변수를 넣지 않으면 **로컬 체험 모드**로 실행됩니다. 데이터는 이 브라우저(localStorage)에만 저장되고, 화면 상단에 그 사실이 항상 표시됩니다. 실제 서버에 연결된 것처럼 보이지 않도록 설계했습니다.
- Supabase 값을 넣으면 실제 서버(회원가입·RLS)로 동작합니다. 연결 방법은 [docs/SETUP.md](docs/SETUP.md)를 참고하세요.
- 주소 뒤에 `?backend=local`을 붙이면 Supabase가 설정되어 있어도 이 탭에서만 로컬 모드로 전환됩니다(`?backend=remote`로 해제). `VITE_ENABLE_LOCAL_MODE=false`이면 로컬 모드가 완전히 꺼집니다.

## 스크립트

| 명령 | 내용 |
|---|---|
| `npm run dev` | 개발 서버 |
| `npm run build` | 타입 검사 + 프로덕션 빌드(`dist/`) |
| `npm run test` | 단위 테스트 (가져오기 파서·통계·평면도 기하/연산/JSON·에디터 이력) |
| `npm run test:db` | PostgreSQL RLS/RPC 통합 테스트 (`bash tests/db/reset.sh` 선행) |
| `npm run test:e2e` | 프로덕션 빌드를 띄워 브라우저 E2E 실행 (`npm run build` 선행) |
| `node scripts/gen-icons.mjs` | `public/icons/hot-spring.svg`(열탕 아이콘)로 홈 화면·PWA PNG 아이콘 생성 |

## 기술 구성

React 19 · TypeScript · Vite · Tailwind CSS v4 · React Router · TanStack Query · Zustand · Recharts · Lucide ·
Supabase(Postgres, Auth, RLS, RPC) · MapLibre GL JS + 자체 스타일/OpenFreeMap · 행정안전부 도로명주소 검색/좌표제공 API(Cloudflare Pages Functions 경유) · proj4 · Cloudflare Pages · PWA(서비스 워커)

- 화면 글꼴은 명세에 따라 Pretendard(본문)와 Newsreader(제목 일부)를 CDN으로 불러옵니다.
- 구조와 데이터 모델은 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)에 정리했습니다.
- 테스트 범위와 최근 실행 결과는 [docs/TESTING.md](docs/TESTING.md)에 있습니다.

## 디렉터리

```
src/
  lib/domain/      가져오기 파서, 장소 요약(도감 번호·방문 수), 통계 — 순수 함수, 단위 테스트
  lib/floorplan/   평면도 모듈 카탈로그, 기하(크기 조절·회전), 연산(반복 배치·레이어), JSON 정규화
  lib/api/         AtlasApi 인터페이스 / SupabaseApi(운영) / LocalApi(체험 모드)
  lib/address/     주소 검색·좌표 클라이언트(/api/address 호출, 중복 제거·캐시·간격)
  stores/          에디터 상태(실행 취소 이력·저장 상태), 인증, 토스트
  pages/           라우트별 화면
  components/      UI, 지도(AtlasMap·LocationPicker), 주소 위치 찾기(AddressLocator), 평면도 렌더러, 에디터
server/            주소 API 서버 로직(검증·상위 호출·UTM-K→WGS84·캐시·호출 제한), Pages/Vite 어댑터
functions/api/address/  Cloudflare Pages Functions 진입점(status·search·coord)
supabase/migrations/  스키마 · RLS · RPC (초기 + 주소 위치 열 추가)
data/initial-import/  최초 운영자 기록 원문(개인 가져오기용, 공용 시드 아님)
tests/db/          Supabase 흉내 스텁 + RLS 통합 테스트
tests/e2e/         Playwright 시나리오
public/            PWA manifest·서비스 워커·아이콘, Cloudflare `_redirects`·`_headers`
```

## 최초 운영자 기록

운영자 기록은 공용 시드로 넣지 않았습니다. 운영자가 로그인한 뒤 **MY → 데이터 가져오기**에서
`data/initial-import/operator-visits.txt`를 붙여넣어 본인 계정에만 등록합니다.
가져온 장소는 위치 미확인 개인 장소로 만들어지며(임의 좌표 없음), **MY → 미확인 장소 위치 등록**에서 주소로 위치를 찾아 한 번에 저장하거나 장소 화면의 “주소로 위치 확인하기”로 하나씩 연결합니다.
기준 수치(20곳·47회·19곳·예정 1건 등)는 단위 테스트와 E2E에서 모두 검증합니다. 자세한 내용은 [data/initial-import/README.md](data/initial-import/README.md).

## 구현 상태

### 구현하고 이 환경에서 검증한 것

- 전체 라우트와 화면(홈·도감·MY·상세·공개 프로필·에디터·관리자), 모바일 하단 탭(홈 / 탕방 / + / 도감 / MY)·데스크톱 사이드바 반응형 레이아웃
- 데이터베이스 스키마·RLS·RPC: 실제 PostgreSQL 16에서 Supabase 역할(anon/authenticated)과 `auth.uid()`를 흉내 내 **64개 통합 테스트 통과**
  (장소 정보: 상태 기본 미확인·일반 사용자/비로그인/등록자 수정 거부·숨긴 장소 비노출·부분 업데이트·요금 병합/교체·대표 요금 1개·가격대·미확인과 무료 구분·1실 요금 1인 비교 제외·메뉴 판매 종료·항목 단위 부분 수정·검증 실패 롤백·영업 판정(요일 휴무·둘째 화요일·자정 넘김·24시간·휴업·미확인)·범위별 운영시간 교체·필터 조회, 탕방 집계: 기본 미동의·동의 이전 기록 분리·최소 5명·고유 방문자·철회/장소 숨김/기록·계정 삭제 즉시 반영·기간/지역/유형 필터·입력 거부·공개 평균 3명 기준·비공개 평점 제외·관리자 숨김 제외·설정 권한, 평점·한줄평 방문 필수와 공개 범위, 공개 프로필 함수의 공개 설정·장소 숨김 반영, `profiles` 전체 열 조회 거부, 사용자 검색 조건, 프로필 신고·운영 이력, 주소 위치 열·대한민국 범위 제약·같은 주소 중복 후보, 사용자 간 격리, 소유자 위조 차단, 공개 스냅샷 정제·원본과 분리, 좋아요 1회, 복제 독립성, 공개 취소, 위치 미확인 장소 공개 차단, 방문 예정 완료 멱등성, 가져오기 원자성·멱등성, 장소 병합, 리뷰, 관리자 조치, 계정 삭제, 클라이언트/서버 정제 결과 일치)
- 가져오기 파서와 운영자 기준 수치, 통계, 평면도 기하·연산·JSON, 에디터 이력, 주소 서버 로직(UTM-K→WGS84를 PROJ 기준값과 대조, 응답 매핑, 오류 구분, 캐시·호출 제한·키 비노출): 장소 정보(영업 판정·운영시간 변환·병합·JSON 검증·변경 비교): **94개 단위 테스트 통과**
- 브라우저 E2E(로컬 모드, Chromium): **19개 시나리오 통과** — 장소 정보(관리자 기본 정보·시설 3상태·운영시간·요금·먹거리 입력, JSON 검사·변경 전후·부분 업데이트, 전국한탕 특징 AND 필터·상세 필터·URL 유지, 카드 가격·태그, 상세 정보·먹거리 탭 반영), 탕방(+ 버튼 정중앙, 5칸 메뉴, 최소 인원 미달 섹션 숨김, 공개 한줄평·신규탕 표시, 중첩 링크 없음, 한줄평 탭 정렬·필터, 한탕 계획 저장/해제, 집계 동의·철회), 홈 탐색(`/explore` 이동·검색어 유지, 지도 높이, 전체화면 후 상태 유지, 거리순은 위치 후에만, 하단 메뉴 4개), 한줄평(공개 기본 꺼짐, 평점/한줄평 공개 분리, 150자 제한, 방문 삭제 시 리뷰 보존·공개 제외), 공개 프로필(기본 비공개, 없는 아이디와 같은 화면, 미리보기, 항목별 공개, 장소 숨김, 검색 노출 조건, 이메일 검색 불가), 주소 검색(목) → 좌표 → 지도 핀 표시·드래그 조정 → 등록, 키 미설정 시 지도 직접 선택, 결과 없음·호출 제한·변환 실패 구분, 미확인 장소 일괄 등록과 실패한 곳만 재시도(기록 보존), 가져오기·재가져오기, 통계·컬렉션·캘린더 수치, 방문 추가/삭제 반영, 미래 날짜→방문 예정, 에디터(탭 배치·드래그 배치·크기 조절·회전·원형 변경·샤워기 10개 반복·실행 취소/다시 실행·벽/문·자동 저장·새로고침 유지·화면 크기 전환), 저장 실패 시 “저장됨” 미표시와 복구, 여러 층, 컬렉션 썸네일, 위치 확인→공동 도면 올리기(바로 반영)→작업본 수정은 올리기 전 미반영→충돌 확인·덮어쓰기→수정하기는 연결된 작업본 열기→관리자 변경 기록·되돌리기, 한탕 도감 비로그인 예시는 Supabase 모드 빌드로 별도 확인, 360/390/430/768/1024/1280/1440px 가로 넘침 없음
- 프로덕션 빌드, PWA manifest·서비스 워커·아이콘, Cloudflare Pages SPA 라우팅·보안 헤더
- Pages Functions 번들(`wrangler pages functions build`)과 로컬 workerd 실행(가짜 상위 서버로 status·search·coord 응답 확인)

### 구현했지만 이 환경에서 실행해 보지 못한 것

- **행정안전부 주소 검색·좌표제공 API 실제 호출**: 승인키가 없고, 이 환경에서 business.juso.go.kr 접속(TLS)이 끊겨 공식 개발자 문서와 실제 응답을 확인하지 못했습니다. 공공데이터포털 명세의 요청·응답 항목은 확인했고, 엔드포인트·영문 파라미터·응답 키 이름은 **검증되지 않은 값**입니다. 주소 검색이 실제로 동작한다고 보고하지 않습니다. 확인 방법은 [docs/SETUP.md](docs/SETUP.md) 2-2.
- **OpenFreeMap 실제 타일 표시와 클러스터 마커**: 스타일 JSON 응답만 확인했고, 화면 검증은 로컬 배경 스타일로 했습니다.
- **실제 Supabase 프로젝트와의 통신**(`SupabaseApi`): 쿼리·RPC 호출은 스키마와 맞춰 작성했고 동일한 SQL을 PostgreSQL에서 검증했지만, PostgREST·Supabase Auth를 거친 실제 호출(회원가입 메일 확인, 로그인 세션 유지 포함)은 실행하지 못했습니다.
- **Cloudflare Pages 실제 배포**, 서비스 워커의 오프라인 동작, 설치형 PWA 동작.
- iOS Safari·Android Chrome 실기기 터치(핀치 줌, 팔레트 세로 드래그). E2E는 데스크톱 Chromium의 마우스 포인터 이벤트로 검증했습니다.

- **두 사용자 간 상호작용 화면**: 로컬 모드는 사용자가 1명이라 다른 사람의 한줄평·프로필 신고 버튼, 남의 공개 프로필에서 ‘나도 한탕’, 관리자 숨김 처리 화면은 브라우저에서 눌러 보지 못했습니다. 서버 규칙(신고·숨김·이력·평점 수정 불가)은 DB 테스트로만 확인했습니다.
- **운영 DB 적용**: `20261210000000_social_archive.sql`, `20261211000000_discovery.sql`, `20261212000000_place_info.sql`, `20261213000000_place_info_edits.sql`, `20261214000000_privacy_defaults_rating_stats.sql`, `20261215000000_shared_floor_plans.sql`, `20261216000000_analytics_feedback.sql`, `20261217000000_admin_sauna_remove.sql`은 테스트용 PostgreSQL에만 적용했습니다. 운영 Supabase에는 적용하지 않았고 운영 데이터에 아무것도 넣지 않았습니다.

- **탕방 방문 기반 섹션의 실제 표시**: 로컬 모드는 사용자 1명이라 최소 5명 조건을 넘는 화면(요즘 뜨는 탕·다시 찾는 탕·공개 평균 추천)은 브라우저로 보지 못했습니다. 집계 규칙은 DB 테스트(사용자 7명)로만 확인했습니다.

- **장소 정보 실제 데이터**: 실제 목욕탕의 운영시간·요금·메뉴는 입력하지 않았습니다. 테스트와 문서의 예시 값은 설명용입니다. ‘현재 영업 중’은 E2E에서 24시간 데이터로만 눌러 보았고, 시간대별 판정은 DB·단위 테스트로 확인했습니다.

### 외부 설정이 필요한 것

[docs/SETUP.md](docs/SETUP.md)에 대시보드 기준 절차를 적었습니다.

1. Supabase 프로젝트 생성, 마이그레이션 실행(`supabase/migrations`의 파일을 이름 순서대로, 이번 변경은 `20261212000000_place_info.sql`, `20261213000000_place_info_edits.sql`, `20261214000000_privacy_defaults_rating_stats.sql`, `20261215000000_shared_floor_plans.sql`, `20261216000000_analytics_feedback.sql`, `20261217000000_admin_sauna_remove.sql`), Auth URL 설정, 이메일 확인 정책
2. 관리자 지정: SQL Editor에서 `insert into public.app_admins (user_id) values ('<사용자 UUID>');` (화면에서 스스로 관리자가 될 수 없습니다)
3. 도로명주소 개발자센터에서 검색 API·좌표제공 API 승인키 발급(각각)
4. Cloudflare Pages 프로젝트 연결, 환경 변수(`VITE_*`)와 Secret(`JUSO_SEARCH_KEY`, `JUSO_COORD_KEY`)

### 이번 범위에서 제외한 것

- 사진 업로드·저장(명세상 금지)
- 이메일 외 소셜 로그인, 비밀번호 재설정 화면(Supabase 기본 메일 흐름은 대시보드 설정으로 사용 가능)
- 푸시 알림, 다국어
