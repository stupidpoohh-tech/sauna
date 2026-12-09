-- 평점·한줄평 공개를 평가마다 고르지 않고, 개인정보 공개 설정 한 곳에서 정합니다.
--  - profile_privacy_settings에 review_rating_public(평점 공개)·review_text_public(한줄평 공개) 열 추가. 새 계정 기본은 공개(동의).
--  - 기존 계정: 이미 남긴 평가 중 비공개인 것이 있으면 그 항목은 꺼짐으로 시작합니다(지금 비공개인 평가를 공개로 바꾸지 않기 위해).
--    비공개 평가가 없거나 평가가 없는 계정은 켜짐으로 시작합니다. 이 마이그레이션은 평가(reviews)의 공개 상태를 바꾸지 않습니다.
--  - 설정을 바꾸면 그 사용자의 기존 평가에도 바로 적용합니다(호출자 권한·RLS로 실행, SECURITY DEFINER 아님).
--    공개로 켤 때는 방문이 확인된 평가만 공개됩니다(방문 없는 평가는 기존 규칙대로 공개할 수 없음).
begin;

alter table public.profile_privacy_settings
  add column if not exists review_rating_public boolean not null default true,
  add column if not exists review_text_public boolean not null default true;

update public.profile_privacy_settings ps
   set review_rating_public = not exists (
         select 1 from public.reviews r where r.user_id = ps.user_id and not r.is_rating_public),
       review_text_public = not exists (
         select 1 from public.reviews r where r.user_id = ps.user_id and not r.is_review_public and r.content is not null);

grant insert (review_rating_public, review_text_public) on public.profile_privacy_settings to authenticated;
grant update (review_rating_public, review_text_public) on public.profile_privacy_settings to authenticated;

create or replace function public.apply_review_public_settings()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.review_rating_public is distinct from old.review_rating_public then
    if tg_op = 'UPDATE' or not new.review_rating_public then
      update public.reviews r set is_rating_public = new.review_rating_public
       where r.user_id = new.user_id
         and r.is_rating_public is distinct from new.review_rating_public
         and (not new.review_rating_public or r.visit_verified);
    end if;
  end if;
  if tg_op = 'INSERT' or new.review_text_public is distinct from old.review_text_public then
    if tg_op = 'UPDATE' or not new.review_text_public then
      update public.reviews r set is_review_public = new.review_text_public
       where r.user_id = new.user_id
         and r.is_review_public is distinct from new.review_text_public
         and (not new.review_text_public or r.visit_verified);
    end if;
  end if;
  return null;
end $$;
revoke all on function public.apply_review_public_settings() from public, anon, authenticated;

drop trigger if exists profile_privacy_review_public on public.profile_privacy_settings;
create trigger profile_privacy_review_public after insert or update on public.profile_privacy_settings
  for each row execute function public.apply_review_public_settings();

commit;
