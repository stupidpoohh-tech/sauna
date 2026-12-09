# 작업 인계 메모 (2026-12-09 기준)

새 세션은 이 문서부터 읽고 시작합니다. 세부 설계는 각 문서(아래 "참고 문서")에 있습니다.

## 1. 프로젝트

- 서비스: 한탕주의보 (SAUNA ALERT) · 운영 https://sauna-alert.pages.dev
- 스택: React + TypeScript + Vite + Tailwind v4, Supabase(DB·인증), Cloudflare Pages(+ Pages Functions)
- 개발 브랜치: `claude/happy-turing-n4brcf` (PR은 요청이 있을 때만)
- 운영 배포: 이 브랜치의 최신 코드가 운영에 반영되어 있음을 2026-12-09에 배포 번들로 확인함

## 2. 현재 상태

### 코드
최근 반영된 기능:
- 장소 정보(영업시간·요금·매점 메뉴·시설) 사용자 직접 수정 → 즉시 반영 + 변경 이력 기록, 관리자 되돌리기 (대표 그림은 관리자 전용 유지)
  - DB: `save_place_info`, `place_revisions`, `revert_place_revision`, 테이블 `place_info_revisions`
  - 일반 사용자는 이름·주소·좌표 수정 불가(수정 제안으로), 하루 30회 제한
  - 화면: `/explore/saunas/:id/edit`(사용자), 관리자 화면의 "변경 이력" 탭
- 홈 지도: 핀 위 사우나 이름표(겹치면 숨김), PC는 지도에 보이는 영역의 사우나만 목록에 표시, 모바일은 5곳 + "더 보기"(10곳씩)
- 개인정보 공개 설정: 신규 가입자는 기본 모두 켜짐(`share_activity`만 꺼짐). 기존 계정은 바꾸지 않음
- 평균 평점: 공개 여부와 관계없이 방문 확인된 평점 모두 집계(개별 평점은 비공개 유지)
- 오류 화면에 서버 오류 코드·원문 표시(`오류 코드: …`)
- 사용 분석 이벤트 수집 + 관리자 분석 대시보드(`/admin/analytics`), 설정의 "개발자에게 하고 싶은 말"(대시보드 "받은 의견" 탭). 설계·수집 제외 항목은 `docs/ANALYTICS.md`
  - DB: `20261216000000_analytics_feedback.sql` — **운영 DB 미적용**(적용 전까지 운영에서는 이벤트 전송이 실패하고 무시되며, 대시보드·의견 보내기는 오류 표시)
- 관리자 장소 숨기기·다시 공개·완전 삭제(관리자 장소 화면 '숨김·삭제' 탭, `docs/PLACE_INFO.md` 4절)
  - DB: `20261217000000_admin_sauna_remove.sql` — **운영 DB 미적용**
- 첫 접속 이용 안내 팝업(`IntroGuide`, 그림 `public/brand/intro-guide.webp`): "이 안내를 확인했습니다" 체크 시 localStorage `sauna-atlas:intro-seen:v1`에 저장해 다시 표시 안 함. X·Esc·바깥 클릭은 해당 탭에서만 닫힘(다음 접속 때 다시 표시)

### 검증 결과 (이 세션에서 실제 실행)
- `npm run build` 통과
- 단위 테스트 105/105, DB 테스트 78/78, E2E 21/21 (2026-12-09, 장소 숨김·삭제 추가 후)

### 운영 DB
- 2026-12-09 사용자가 SQL Editor로 적용 완료(사용자 보고):
  1. `sauna_directory` 뷰를 최신 정의(20261212 기준)로 재생성
  2. `20261213000000_place_info_edits.sql`
  3. `20261214000000_privacy_defaults_rating_stats.sql`
- 적용 후 비로그인 목록 조회 정상(사용자 확인). 13·14번 적용 결과는 Claude가 직접 확인하지 못함.
  확인 쿼리는 아래 "운영 DB 확인 쿼리" 참고.

## 3. 해결한 운영 장애 기록 (재발 방지용)

- 증상: 비로그인(인스타그램·카카오톡 인앱 브라우저, 새 창)에서 홈 목록 "이 작업을 수행할 권한이 없습니다", 목욕탕 0곳
- 오류 원문: `42501 · permission denied for table reviews`
- 원인(추정, 재현으로 확인): 운영의 `sauna_directory` 뷰가 예전 정의(`reviews`를 직접 읽음)로 되돌아가 있었음.
  20261210 이후 `reviews`는 비로그인 읽기 권한이 없으므로 비로그인 조회만 실패. 로그인 상태는 통과했지만 평점 집계가 본인 것만 반영됐을 수 있음.
  예전 마이그레이션(20261208·20261209)을 다시 실행해 뷰가 덮어써진 것으로 추정.
- 조치: 최신 뷰 정의 재생성(평점은 `sauna_review_stats()` SECURITY DEFINER 함수로만 집계)
- 교훈: **이미 적용한 마이그레이션 파일은 다시 실행하지 않는다.** 뷰 정의가 예전 것으로 덮어써질 수 있음.

## 4. 운영 DB 확인 쿼리 (읽기 전용)

```sql
select
  to_regclass('public.place_info_revisions') is not null           as edits_table,
  to_regprocedure('public.save_place_info(uuid,jsonb)') is not null as save_fn,
  to_regprocedure('public.revert_place_revision(uuid)') is not null as revert_fn,
  (select column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'profile_privacy_settings'
      and column_name = 'is_public')                                as privacy_default,
  (select count(*) from public.profiles p
    where not exists (select 1 from public.profile_privacy_settings s where s.user_id = p.id)) as profiles_without_privacy;
-- 기대값: true, true, true, true, 0
```

분석·의견 마이그레이션(20261216) 적용 확인:
```sql
select
  to_regclass('public.analytics_events') is not null                          as events_table,
  to_regclass('public.developer_feedback') is not null                        as feedback_table,
  to_regprocedure('public.analytics_report(date,date)') is not null            as report_fn,
  to_regprocedure('public.list_developer_feedback(text)') is not null          as feedback_fn;
-- 기대값: true, true, true, true
```

비로그인 권한으로 목록 조회 재현(데이터 변경 없음):
```sql
begin;
set local role anon;
select * from public.sauna_directory where visibility = 'public' order by name limit 3;
rollback;
```
열을 몇 개만 고르면 집계 조인이 생략되어 권한 문제가 가려질 수 있으므로 `select *`로 확인합니다.

## 5. 남은 확인 사항 (미검증)

- 운영 DB에 `20261216000000_analytics_feedback.sql` 적용(사용자가 적용했다고 알림, 확인 쿼리 결과는 아직 받지 못함), 적용 후 운영에서 이벤트 적재·대시보드·의견 보내기 확인
- 운영 DB에 `20261217000000_admin_sauna_remove.sql` 적용 후 관리자 숨기기·삭제 확인

- 운영에서 일반 계정 "장소 정보 수정" 저장 → 즉시 반영, 관리자 "변경 이력"·되돌리기 동작
- 운영에서 신규 가입 계정의 공개 설정 기본값
- 운영 평균 평점에 비공개 평점 포함 여부

## 6. 작업 원칙 (사용자 지시)

- 실제로 수행하지 않은 테스트·배포를 완료로 보고하지 않는다. 확인 못 한 것은 그렇다고 적는다.
- 운영 DB 변경은 사전 백업과 테스트 DB 검증 후. 파괴적 변경 금지. 가상 데이터를 운영 DB에 넣지 않는다.
- 운영 Supabase에 Claude가 직접 요청을 보내지 않는다(세션 권한 검사에서 거부됨). 사용자에게 SQL을 드리고 결과를 받는다.
- 개인 원본 테이블의 RLS를 완화해 공개 기능을 만들지 않는다. 불필요한 SECURITY DEFINER 금지.
- service_role·비밀 키를 프런트엔드에 넣지 않는다. 관리자 판정은 사용자가 고칠 수 있는 메타데이터에 의존하지 않는다.
- 요청 범위를 넘어 개발 범위를 넓히지 않는다. 미구현 기능을 동작하는 것처럼 표시하지 않는다.
- 응답: 격식 있는 입니다체, 가설은 가설로 제시, 이견은 끝에 짧게.
- 브랜드: 색 #00DC84, #00b7ff, #000a14, #2870ff, #6f36ff · 서체 freesentation

## 7. 개발·검증 명령

```bash
npm install
npm run build
npx vitest run                                   # 단위
bash tests/db/reset.sh && REQUIRE_DB=1 npm run test:db   # DB (로컬 PostgreSQL 필요)
npm run test:e2e                                 # E2E (Playwright, 로컬 모드)
```

## 8. 참고 문서

- `docs/SETUP.md` 설치·마이그레이션 순서 · `docs/TESTING.md` 테스트
- `docs/PLACE_INFO.md` 장소 정보·사용자 수정·변경 이력 · `docs/SOCIAL.md` 프로필·공개 설정·평가
- `docs/DISCOVERY.md` 탕방 · `docs/ARCHITECTURE.md` 구조 · `docs/SEO.md` 검색엔진 최적화

## 추가 (2026-12-09 오후)
- 탕 도면 공동 편집으로 변경: `docs/SHARED_PLANS.md`. 마이그레이션 `20261215000000_shared_floor_plans.sql`은 **운영 미적용**(테스트 DB에서만 확인). 적용 전 백업.
- 장소 상세 구역별 연필 수정 버튼, 홈 '내 주변' 버튼 제거(지도 현재 위치 버튼이 거리순 정렬을 엶), 구글 서치 콘솔 확인 메타 태그, 홈 화면 아이콘 교체, 한탕 도감 비로그인 예시 화면.
- 검증: 단위 94/94, DB 64/64, E2E 19/19.

## 추가 (2026-12-09 저녁) — 검색엔진 최적화
- `docs/SEO.md`. Pages Functions(`functions/[[path]].ts`, `functions/sitemap.xml.ts` → `server/seo.ts`)가 첫 요청 HTML에 경로별 제목·설명·canonical·OG·JSON-LD·본문 요약을 넣음. 화면은 React 그대로.
- 공개 장소 상세(없거나 숨김 → 404), 지역·시설 페이지(`/explore/area/:region(/:feature)`, `/explore/feature/:feature`, 공개 장소 3곳 미만 noindex), 개인·관리자·프로필·도면 noindex, `/sitemap.xml`(lastmod=실제 변경일), `public/robots.txt`, `public/_routes.json`.
- 성능: React를 그래프 묶음에서 분리(첫 화면에서 charts 제외), 로고·홈 배너 webp.
- 마이그레이션 없음. 운영 배포 후 확인은 `docs/SEO.md` 9절(아직 운영에서 확인하지 않음).
- 검증: 단위 126/126, DB 78/78, E2E 22/22, 로컬 wrangler pages dev(가짜 Supabase 응답)로 상태 코드·헤더·HTML·사이트맵 확인.

## 추가 (2026-12-09 밤) — 평점·한줄평 공개를 설정 한 곳에서
- 평가 편집 화면의 평점 공개·한줄평 공개 체크를 없애고, 개인정보 공개 설정(`/my/privacy`, 설정 화면에서 연결)의 "평점·한줄평 공개" 스위치를 따름. 새 계정 기본 켜짐. 바꾸면 기존 평가에도 적용(켤 때는 방문 확인된 평가만).
- 마이그레이션 `20261218000000_review_public_defaults.sql` **운영 미적용**. 적용 전에는 설정 스위치 저장이 실패하고 평가 저장은 기본값(공개)으로 동작함.
- 검증: 단위 126/126, DB 83/83, E2E 22/22. 기존 계정 초기값은 마이그레이션 직전 상태 DB에 적용해 확인(비공개 평가 있는 계정 꺼짐, 없는 계정 켜짐, 평가 상태 변화 없음).

## 추가 (2026-12-09 밤) — 탕방 정리, 장소 등록에 구조화 입력
- 탕방: '새롭게 발견된 탕'·'인기탕' 탭 제거. 추천 탭 = 최근 한줄평 + 별점 높은 인기탕.
- 장소 등록 4단계를 장소 정보 관리와 같은 폼으로 교체(모두 선택). 등록 직후 `save_place_info`로 저장 → 필터에 바로 반영. 자유 텍스트 요금·운영시간 입력 제거(기존 값 보존). DB 변경 없음.
- 기존 자유 텍스트만 있는 장소는 구조화 정보가 없어 필터에 잡히지 않음 — 처리 방식 사용자 결정 대기.
- 검증: 타입 검사, 단위 126/126, E2E 22/22(등록 화면 입력 → 저장 → 노천탕 필터 반영, 입력 오류 시 등록 차단 포함). DB 테스트는 SQL 변경이 없어 다시 돌리지 않음.

## 추가 (2026-12-09 밤) — 배포 후 편집기 오류, 기존 평가 공개 일괄 켜기
- 증상: 도면 편집기에서 `Failed to fetch dynamically imported module …/assets/EditorPage-<hash>.js`. 추정 원인: 새 배포 전에 연 화면이 이전 배포의 청크를 요청(새 배포에는 없음) → 사이트가 index.html(200)을 돌려줌.
- 조치: 지연 로딩 화면(편집기·통계·분석) 실패 시 30초에 한 번 자동 새로고침(`src/lib/app/chunkReload.ts`), `vite:preloadError` 처리, 라우터 오류 화면(원시 오류 대신 새로고침 안내). 서비스 워커 v4: HTML 응답을 /assets 캐시에 넣지 않고 이전 캐시 정리.
- 검증: E2E에 "이전 파일 없음" 시나리오 추가(1회 실패 → 새로고침 후 열림, 반복 실패 → 안내 화면, 무한 새로고침 없음). E2E 23/23 연속 2회. 운영에서 직접 재현·확인은 못 함.
- 기존 평가 공개 일괄 켜기: `supabase/ops/20261209_review_public_all_on.sql`(일회성, 백업·사전/사후 확인·되돌리기 포함). 테스트 DB에서 변경·되돌리기 확인. **운영 실행은 사용자**. 방문 미확인 평가는 규칙대로 비공개 유지.

