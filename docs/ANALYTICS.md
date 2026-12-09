# 사용 분석 · 개발자에게 하고 싶은 말

마이그레이션: `supabase/migrations/20261216000000_analytics_feedback.sql`
화면: 관리자 `/admin/analytics`(사용 분석 · 받은 의견), 사용자 `/my/settings`의 "개발자에게 하고 싶은 말"

## 1. 수집 원칙

| 수집함 | 수집하지 않음 |
|---|---|
| 브라우저가 만든 무작위 방문자 ID(localStorage `sauna-atlas:aid`) | 계정 ID, 이메일, 이름, IP |
| 세션 ID(sessionStorage, 30분 무활동 시 새 세션) | 검색어, 메모, 한줄평, 금액, 평점, 방문 날짜 |
| 화면 패턴(`/explore/saunas/:id` 등) | 실제 주소의 장소·기록 ID, 사용자 아이디, 쿼리 문자열 |
| 이벤트 이름, 코드 값 속성(예: `filter: f_women_only`) | 자유 입력 문장 |
| 로그인 여부(서버가 판정), 기기(모바일/PC), 유입 분류 | 유입 사이트의 실제 주소 |

- DB가 이름·화면·속성을 허용 목록으로 검사합니다(`analytics_event_names()`, `analytics_routes()`, `analytics_props_ok()`). 속성 값은 영문 소문자 코드·숫자·참거짓만 받으므로 한국어 문장은 구조적으로 저장될 수 없습니다.
- 기록 시각(`occurred_at`)과 로그인 여부(`authed`)는 서버가 정하며 클라이언트는 쓸 수 없습니다.
- 관리자 화면(`/admin/*`) 이동과 바로 넘기는 화면(`/explore`)은 기록하지 않습니다.
- 이벤트·화면 목록을 바꾸면 `src/lib/analytics/types.ts`(EVENT_NAMES)·`route.ts`(ROUTE_LABEL)와 DB 함수를 함께 고칩니다. DB 테스트가 두 목록이 같은지 확인합니다.

## 2. 이벤트

| 이름 | 언제 | 속성 |
|---|---|---|
| `page_view` | 화면 이동 | route |
| `search` | 빈 검색창에서 새 검색을 시작할 때 1건 | target: sauna/profile |
| `filter_apply` | 홈 필터를 켤 때 | filter: 필터 코드(가격대는 `price`) |
| `map_fullscreen` | 지도 전체화면 | |
| `visit_create` | 한탕 완료 저장 성공 | from: form/plan |
| `wishlist_add`, `review_save`, `place_info_save`, `sauna_register`, `import_complete` | 각 저장 성공 | |
| `plan_create`, `plan_like` | 평면도 기능 성공 | |
| `plan_publish` | 공동 도면 올리기(바뀐 내용이 있을 때) 또는 예전 공개 | kind: new/update |
| `plan_clone` | 공동 도면 가져오기(새로 고침 제외) 또는 예전 복제 | from: shared |
| `signup_complete` | 가입 요청 성공 | needs_confirmation |
| `login` | 로그인 성공 | |
| `intro_confirm` | 첫 접속 안내 "확인했습니다" | |
| `feedback_submit`, `report_submit`, `suggestion_submit` | 각 전송 성공 | kind / target |

기능 이벤트는 `src/lib/api/index.ts`의 `TRACKED`에서 API 호출이 **성공한 뒤** 기록합니다. 입력값은 넘기지 않습니다.
전송: 3초마다 또는 20건마다 묶어서, 화면을 떠날 때(`pagehide`) 남은 것을 `keepalive`로 보냅니다. 실패는 무시합니다(화면 동작에 영향 없음).
로컬 체험 모드는 서버로 보내지 않고 이 브라우저(`sauna-atlas:local:analytics`, 최근 5000건)에만 저장합니다.

## 3. 대시보드 지표 (`analytics_report(from, to)`, 한국 시간 날짜, 최대 367일)

- 방문자·신규 방문자(처음 보인 날이 기간 안)·세션·화면 보기·세션당 화면 수
- 1화면 이탈률: 화면 보기가 1개 이하인 세션 ÷ 세션
- 재방문율: 기간 안에 2일 이상 온 방문자 ÷ 방문자
- 가입 전환율: 가입 완료 방문자 ÷ 비로그인 상태로 온 방문자
- 화면별 이탈: 세션의 마지막 화면. 이탈률 = 이탈 ÷ 화면 보기
- 전환 단계: 가입(비로그인 방문 → 회원가입 화면 → 가입 완료), 한탕 기록(기록 화면 진입 → 저장)
- 재방문 코호트: 첫 방문 주(월요일 시작)별로 다음 1·7·30일 안에 다시 온 비율
- 유입 경로(세션), 기기(방문자)

같은 계산을 로컬 체험 모드용으로 `src/lib/analytics/report.ts`에 두었고, DB 테스트가 두 결과가 같은지 확인합니다.

## 4. 권한

- `analytics_events`: 쓰기 anon·authenticated(허용 열만), 읽기·삭제 관리자(`is_admin()`)만. 집계 함수는 SECURITY INVOKER이며 관리자가 아니면 거부합니다.
- `developer_feedback`: 로그인 사용자가 본인 이름으로만 작성(작성자·상태는 서버가 정함), 하루 5건. 본인 글과 관리자만 읽고, 상태(새 글·읽음·처리 완료) 변경은 관리자만. 목록에는 작성자 표시 이름만 보입니다(아이디는 공개 설정을 따르므로 넣지 않음). 회원 탈퇴 시 함께 삭제됩니다.

## 5. 한계

- 방문자 ID는 브라우저 단위입니다. 같은 사람이 다른 기기·브라우저로 오거나 저장소를 지우면 다른 방문자로 셉니다.
- 쓰기가 공개이므로 누군가 임의로 이벤트를 넣어 수치를 부풀릴 수 있습니다(개인정보 노출은 없음). 필요해지면 서버 함수 경유 전송·속도 제한을 검토합니다.
- 보관 기간 자동 삭제는 없습니다. 관리자가 SQL Editor에서 `delete from public.analytics_events where occurred_at < now() - interval '180 days';` 로 지울 수 있습니다.
- 개인정보 처리방침 등 서비스 약관 문서에 반영할지는 운영자가 정합니다. 앱 설정 화면의 "개인정보" 안내에는 수집 사실을 한 줄로 적었습니다.
