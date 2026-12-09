-- ============================================================================
-- 일회성 운영 작업: 기존 계정의 평점·한줄평 공개를 모두 켭니다. (마이그레이션 아님, 한 번만 실행)
--  - 설정(profile_privacy_settings.review_rating_public / review_text_public)을 모두 true로.
--  - 방문이 확인된 기존 평가(reviews.visit_verified = true)를 평점·한줄평 모두 공개로.
--  - 방문이 확인되지 않은 평가는 기존 규칙(방문 필수)대로 비공개로 둡니다.
-- 전제: 20261218000000_review_public_defaults.sql 적용 후.
-- 실행 순서: [1] 백업 → [2] 사전 확인 → [3] 변경 → [4] 사후 확인. [5] 되돌리기는 필요할 때만.
-- ============================================================================

-- [1] 백업 (현재 공개 상태만 복사해 둡니다)
create table if not exists public._bak_20261209_review_flags as
  select id, user_id, is_rating_public, is_review_public from public.reviews;
create table if not exists public._bak_20261209_privacy_review as
  select user_id, review_rating_public, review_text_public from public.profile_privacy_settings;
revoke all on public._bak_20261209_review_flags, public._bak_20261209_privacy_review from anon, authenticated;
alter table public._bak_20261209_review_flags enable row level security;
alter table public._bak_20261209_privacy_review enable row level security;

-- [2] 사전 확인: 바뀔 건수
select
  (select count(*) from public.profile_privacy_settings where not review_rating_public or not review_text_public) as settings_to_on,
  (select count(*) from public.reviews where visit_verified and (not is_rating_public or not is_review_public)) as reviews_to_public,
  (select count(*) from public.reviews where not visit_verified and (not is_rating_public or not is_review_public)) as reviews_stay_private_no_visit;

-- [3] 변경
begin;
update public.profile_privacy_settings
   set review_rating_public = true, review_text_public = true
 where not review_rating_public or not review_text_public;
update public.reviews
   set is_rating_public = true, is_review_public = true
 where visit_verified and (not is_rating_public or not is_review_public);
commit;

-- [4] 사후 확인: 앞의 두 값은 0, 세 번째는 [2]와 같아야 합니다.
select
  (select count(*) from public.profile_privacy_settings where not review_rating_public or not review_text_public) as settings_off,
  (select count(*) from public.reviews where visit_verified and (not is_rating_public or not is_review_public)) as verified_private,
  (select count(*) from public.reviews where not visit_verified and (not is_rating_public or not is_review_public)) as unverified_private;

-- [5] 되돌리기 (필요할 때만)
-- begin;
-- alter table public.profile_privacy_settings disable trigger profile_privacy_review_public;
-- update public.profile_privacy_settings p set review_rating_public = b.review_rating_public, review_text_public = b.review_text_public
--   from public._bak_20261209_privacy_review b where b.user_id = p.user_id
--     and (p.review_rating_public, p.review_text_public) is distinct from (b.review_rating_public, b.review_text_public);
-- alter table public.profile_privacy_settings enable trigger profile_privacy_review_public;
-- update public.reviews r set is_rating_public = b.is_rating_public, is_review_public = b.is_review_public
--   from public._bak_20261209_review_flags b where b.id = r.id
--     and (r.is_rating_public, r.is_review_public) is distinct from (b.is_rating_public, b.is_review_public);
-- commit;
-- 확인이 끝나면 백업 표 삭제: drop table public._bak_20261209_review_flags, public._bak_20261209_privacy_review;
