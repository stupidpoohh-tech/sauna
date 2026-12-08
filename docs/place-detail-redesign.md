# 목욕탕 상세페이지 재설계

## 범위

- 기존 `/my/saunas/:userPlaceId`, `/explore/saunas/:saunaId` URL 유지.
- 공통 PlaceDetailPage에서 동일한 히어로, 계획 상태, 탭, 정보/도면 컴포넌트 사용.
- `?tab=my|info|reviews|plans`로 탭 복원. 개인 경로 기본 my, 공개 경로 기본 info. 도면 상세에서 장소로 복귀할 때 plans 지정.
- 4:3 대표 이미지와 fallback, 60:40 완료/계획 버튼. 데스크톱 상단 메뉴와 2열 히어로.
- 개인 통계·장소 평점·개인 메모와 최근 3건/전체 연도별 방문 일지.
- 도면 썸네일/전체화면 열람/기존 편집기 분리. 원본 contentBounds의 회전 경계 계산 재사용. 빈 도면은 작은 안내만 표시.
- 공개 시설 출처와 본인 개인 도면 출처를 구분. 개인 도면을 공식 시설 정보로 표시하지 않음.

## 데이터 및 권한

DB 마이그레이션, RLS 변경, 사용자 데이터 변경 없음. 기존 개인 데이터 API와 공개 API를 분리해서 재사용한다. 비로그인 시 개인 데이터 조회는 useMyData의 enabled 조건으로 비활성화되며, UI 역시 현재 user가 있을 때만 개인 summary를 사용한다. 관리자 여부는 api.isAdmin을 사용하고 대표 이미지 관리 서버의 기존 검증을 유지한다.

## 아직 없는 서비스 기능

현재 저장소에는 공개 회원증/공개 범위 선택형 한줄평, 대표 도면 지정 및 관리자 JSON 도면 입력 기능이 확인되지 않았다. 해당 기능을 가짜 메뉴로 추가하지 않았다. 기존 공개 리뷰는 평점이 필수인 별도 공개 평가로 유지하며, 개인 메모를 공개 한줄평으로 전송하지 않는다. 신규 공개 리뷰 입력 길이는 150자, 기존 긴 리뷰는 손실 없이 수정 가능하다. 도면 작성자 정보는 기존 공개 닉네임만 표시한다.

## 검수

- 타입 검사 및 프로덕션 빌드 통과.
- 단위 테스트 50개 통과: 회전/희소 도면 경계, 장소 평점, 통계, 공개 스냅샷 정제 포함.
- 실제 브라우저: 360·390·430·768·1024·1280·1440px에서 가로 넘침 없음.
- 최근 3건/전체 10건·연도별 집계, 장소 평점 저장 및 실패 시 복원, 계획 등록/취소와 두 버튼 상태 공유 통과.
- 도면 탭 URL 유지, 편집 도구 없는 썸네일, 전체화면 열람과 확대 버튼 통과. 공개/비공개 전환 확인.
- 방문 1회·미평가, 방문 전, 공개 경로의 정보 탭 기본 진입 확인.
- 브라우저 로컬 검수 데이터로 방문 추가 후 10→11회, 올해 7→8회 집계 및 기존 장소 평점 4탕 유지 확인.
- 실제 서버의 공개 장소 조회와 비로그인 방문 등록 시 로그인 연결 확인. 운영 데이터 수정 없음.
- 공개 회원증, 대표 도면, 관리자 JSON 입력은 기존 미구현 사항. 실사용자 두 계정의 RLS 검증 및 이번 턴의 방문 수정/삭제 전체 흐름 검증은 미실시.
- 도면 확대 버튼의 포인터 이벤트 충돌을 발견하여 수정하고 재검증 완료.
- 스크린샷: screenshots/place-detail/mobile-390.jpg, desktop-1440.jpg. 브라우저 로컬 검수 데이터이며 운영 기록이 아님.
- 로컬 브라우저 실행은 OS socket 제한으로 불가. 별도 review 브랜치의 브라우저 내부 fixture로 검수한다. 해당 브랜치의 config 및 detail-review.html은 운영 릴리스에 포함하지 않는다.
- 운영 DB에서 타인 세션을 이용한 RLS 침투 테스트는 수행하지 않는다. 기존 정책 코드와 변경 범위를 점검한다.

## 변경 파일

- src/components/place/PlaceDetailPage.tsx — 공통 화면, 경로/탭/계획/메뉴
- src/components/place/MyPlaceOverview.tsx — 통계/평점/메모/연도별 일지
- src/components/place/PlaceInformation.tsx — 공개 정보/지도/시설 출처
- src/components/place/FloorplanGallery.tsx — 도면 갤러리/층 필터/전체화면
- src/components/place/PublicContent.tsx — 기존 공개 리뷰/도면 카드 재사용
- src/components/place/EditPlaceSheet.tsx — 기존 개인 편집 기능 이동
- src/components/place/place-detail.css — 상세페이지 범위 반응형 스타일
- src/pages/MyPlacePage.tsx, PublicSaunaPage.tsx — 기존 경로 어댑터
- src/pages/PublicationPage.tsx — 도면 탭 복귀
- src/components/layout/AppShell.tsx — 상세 PC 상단 메뉴와 사이드바 중복 제거
- src/components/plan/PlanViewer.tsx — 확대 버튼 포인터 이벤트 충돌 수정
- src/lib/floorplan/floorplan.test.ts — 썸네일 경계 회귀 검사
- tests/detail/check.cjs, tests/e2e/run.mjs — 상세/기존 기능 검수

## 롤백

직전 운영 커밋 80bf4f11739a261d96a04c196b2c24fc14a1c46e로 배포를 되돌릴 수 있다. DB 변경이 없으므로 별도의 데이터 롤백은 필요하지 않다.
