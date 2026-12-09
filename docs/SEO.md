# 검색엔진 최적화(SEO)

한탕주의보(https://sauna-alert.pages.dev)의 공개 장소 아카이브가 Google·네이버 검색에 노출되도록 한 기술 구성입니다.
화면·기능·로그인·DB 구조·RLS는 바꾸지 않았고, 새 마이그레이션은 없습니다. 검색 순위는 보장할 수 없습니다.

## 1. 렌더링 방식

React SPA는 그대로 두고, **Cloudflare Pages Functions가 첫 요청의 HTML만 경로별로 채웁니다**(프레임워크 교체 없음).

```
브라우저/검색 로봇 ─ GET /explore/saunas/<id>
   └ functions/[[path]].ts → server/seo.ts
        1) 경로 분류(classify)
        2) 공개 장소면 Supabase REST를 anon 키로 조회(RLS 그대로, 숨긴 장소는 보이지 않음)
        3) 빌드된 index.html의 <!--seo--> … <!--/seo--> 블록을 제목·설명·canonical·OG·Twitter·JSON-LD로 교체
        4) <div id="root"> 안에 본문 요약(H1·주소·요금·운영시간·시설·평점·링크)을 넣음
   └ React가 #root를 다시 그림(화면은 기존과 동일)
```

- 정적 파일(`/assets/*`, 이미지, `robots.txt`, `sw.js` 등)은 `public/_routes.json`에서 제외해 함수를 거치지 않습니다. 확장자가 있는 주소·`/api/*`·GET/HEAD 외 요청도 그대로 넘깁니다.
- 조회 실패(DB 장애 등) 시에는 기존처럼 앱 껍데기만 200으로 돌려주며, 홈 canonical이 다른 주소에 붙지 않도록 canonical 없는 기본 머리말로 바꿉니다.
- 앱 안에서 화면을 옮길 때는 탭 제목만 `src/lib/seo/title.ts`가 맞춥니다(검색 로봇은 주소마다 서버 HTML을 받습니다).
- 보안 헤더(`_headers`와 같은 값)는 함수 응답에도 직접 붙입니다. HTML은 `Cache-Control: no-cache`(기존 index.html과 같음).

환경 변수: 기존 `VITE_SUPABASE_URL`·`VITE_SUPABASE_ANON_KEY`를 함수에서도 읽습니다(`SUPABASE_URL`·`SUPABASE_ANON_KEY`가 있으면 우선). 정식 주소를 바꾸면(커스텀 도메인) `SITE_URL`을 설정하고 `src/lib/seo/meta.ts`의 `SITE_URL`, `public/robots.txt`의 Sitemap 줄도 함께 바꿉니다. 정식 호스트가 아닌 요청(미리보기 배포 `*.sauna-alert.pages.dev`)에는 `X-Robots-Tag: noindex`가 붙습니다.

## 2. 경로별 처리

| 경로 | 상태 | 색인 | 비고 |
|---|---|---|---|
| `/` | 200 | index | WebSite + Organization JSON-LD, 지역·시설 목록 링크(기준 이상만) |
| `/discover` (탕방) | 200 | index | |
| `/explore/saunas/:id` | 200 / 404 | index | 없거나 숨긴 장소·UUID가 아닌 ID는 404 + noindex. `?tab=` 등은 canonical로 정리 |
| `/explore/area/:region`, `/explore/feature/:feature`, `/explore/area/:region/:feature` | 200 / 404 | 공개 장소 3곳 이상만 index | 미만은 `noindex, follow`, 잘못된 slug는 404 |
| `/my*`, `/auth/*`, `/visits/*`, `/editor/*`, `/saunas/new`, `/admin/*`, `/users/:username`, `/explore/plans/:id`, `/explore/saunas/:id/compare·edit` | 200 | noindex | 서버에서 데이터를 읽지 않음(meta robots + X-Robots-Tag) |
| `/explore` | 301 → `/` | | 쿼리는 유지 |
| 그 밖의 주소 | 404 | noindex | |
| 홈·탕방·주제 페이지에 검색·필터 쿼리(`?q=` 등, `utm_*` 제외) | 200 | noindex, follow | 필터 조합 색인 방지 |

공개 프로필(`/users/*`)과 사용자 도면(`/explore/plans/*`)은 이번에는 색인하지 않습니다(공개 장소 아카이브만 색인).

## 3. 메타 문장 규칙 (`src/lib/seo/meta.ts`)

- 홈 제목: `한탕주의보 - 전국 목욕탕·사우나 지도 및 방문 기록 | SAUNA ALERT`
- 상세 제목: `{이름} ({지역}) 이용 요금·운영시간·시설·후기 | 한탕주의보` — 같은 이름의 지점이 있을 수 있어 지역을 넣습니다.
- 상세 설명: 등록된 값만 이어 붙입니다(영업 상태가 휴업·폐업 등일 때만 표시, 대표 요금, 운영시간 요약, '있음'인 시설, 공개 방문 인증 평점). 미확인·없음 값과 추정값은 쓰지 않습니다. 155자 이내.
- 지역·시설 페이지: 실제 공개 장소 수를 씁니다.

## 4. 구조화 데이터(JSON-LD)

- 홈: `WebSite`, `Organization`(로고 `apple-touch-icon.png`).
- 상세: `WebPage`(한탕주의보 발행) → `about` → `HealthAndBeautyBusiness`(이름·주소·좌표는 위치 확정일 때만·전화·공식 사이트/인스타그램·운영시간·대표 요금) + `BreadcrumbList`.
  - 한탕주의보가 업장을 운영한다는 뜻이 되지 않도록 업장은 페이지의 `about`으로만 둡니다.
  - 공용 유형 일러스트는 실제 외관 사진이 아니므로 `image`에 넣지 않습니다.
  - `AggregateRating`은 공개 방문 인증 평점이 1건 이상일 때만(화면의 평균 평점과 같은 값). 개별 `Review`는 넣지 않았습니다.
- 지역·시설: `CollectionPage` + `ItemList`(최대 100곳) + `BreadcrumbList`. 기준 미달(noindex) 페이지에는 넣지 않습니다.

## 5. sitemap.xml · robots.txt

- `https://sauna-alert.pages.dev/sitemap.xml` (`functions/sitemap.xml.ts`): 홈, 탕방, 기준 이상 지역·시설 페이지, 모든 공개 장소 상세. 개인·관리자·로그인·편집·프로필·도면·쿼리 주소는 넣지 않습니다.
  - `lastmod` = 장소 행·운영시간·요금·먹거리의 `updated_at` 중 가장 늦은 날(실제 변경일). 탕방은 변경일을 알 수 없어 생략합니다.
  - 장소를 추가·수정·숨기면 다음 요청부터 반영됩니다(응답 캐시 최대 15분, 함수 인스턴스 메모리 5분).
  - 1,000행 단위로 나눠 읽습니다(장소 2만 곳까지). 그 이상이면 사이트맵 색인 파일로 나눠야 합니다.
- `public/robots.txt`: `User-agent: *`, `Allow: /`, `Disallow: /api/`, `Disallow: /admin/`, Sitemap 줄. JS·CSS·이미지는 막지 않습니다. robots.txt는 개인정보 보호 수단이 아니며 개인 화면은 noindex, 데이터는 RLS로 보호합니다.

## 6. 지역·시설 페이지

- 광역 17개(`seoul`…`jeju`) × 핵심 시설 4종(`women-only`, `private`, `outdoor-bath`, `fire-kiln`)과 그 조합. 규칙은 `src/lib/seo/topics.ts` 한 곳(서버·화면 공용).
- 별도 데이터를 만들지 않고 공개 장소의 지역(`region` 또는 주소)과 시설 값('있음')으로만 거릅니다.
- 화면(`src/pages/TopicPage.tsx`)은 탕방 카드 디자인을 그대로 쓰고, 카드는 실제 `<a href="/explore/saunas/:id">` 링크입니다.
- 이 페이지는 사용 분석에서 아직 집계하지 않습니다(운영 DB 화면 허용 목록 `analytics_routes()`에 없음).

## 7. 성능 조치

- 첫 화면에 그래프 라이브러리(약 414 KB)가 함께 내려받아지던 문제: React가 그래프 묶음에 들어가 있었음 → `vite.config.ts`에서 rolldown `advancedChunks`로 React를 별도 묶음으로 분리. 이제 통계·분석 화면에서만 받습니다.
- 헤더 로고 `brand-logo.png`(2172×724, 약 1 MB) → `brand-logo.webp`(564×188, 33 KB). 표시 크기(최대 188×62)의 3배 해상도라 고해상도 화면에서도 선명합니다. `width`·`height` 속성을 넣어 자리 이동을 막습니다.
- 홈 배너 `home-landscape.jpg`(509 KB) → `home-landscape.webp`(175 KB, 원본 해상도 유지, 픽셀아트 그대로).
- 지도 SDK는 이전부터 필요할 때만 CDN에서 받습니다(변경 없음).

## 8. 검증

- `server/seo.test.ts`: 경로 분류, 제목·설명, 상세·404·noindex·주제 페이지·리다이렉트·조회 실패·미리보기 호스트·HTML 이스케이프, 사이트맵.
- E2E "지역·시설 목록": 숨긴 장소 제외, 실제 링크, 탭 제목, 없는 지역.
- 로컬 `wrangler pages dev`(가짜 Supabase 응답)로 상태 코드·헤더·HTML·사이트맵을 확인했습니다. 운영 배포 확인 절차는 9절.

## 9. 배포 후 확인 절차

```bash
curl -sI https://sauna-alert.pages.dev/robots.txt
```

```bash
curl -s https://sauna-alert.pages.dev/sitemap.xml | head -20
```

```bash
curl -s https://sauna-alert.pages.dev/explore/saunas/<공개 장소 ID> | grep -E "<title>|canonical|ld\+json"
```

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://sauna-alert.pages.dev/explore/saunas/00000000-0000-4000-8000-000000000000
```

- 구조화 데이터: Google 리치 결과 테스트(https://search.google.com/test/rich-results), Schema Markup Validator(https://validator.schema.org)에 상세 주소를 넣어 확인.
- Google Search Console: 사이트맵 제출(`sitemap.xml`), URL 검사로 홈·상세 1곳 색인 요청. 기존 소유권 확인 태그(`google-site-verification`)는 index.html에 그대로 있습니다.
- 네이버 서치어드바이저: 사이트 등록 → HTML 태그 방식 확인 코드를 index.html의 `google-site-verification` 아래에 `<meta name="naver-site-verification" content="…" />`로 추가 → 사이트맵·robots.txt 제출.
