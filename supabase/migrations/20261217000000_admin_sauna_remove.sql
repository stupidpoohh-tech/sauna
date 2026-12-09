-- ============================================================================
-- 관리자: 장소 숨기기·다시 공개·완전 삭제
--
-- * 숨기기: 목록·지도·검색·상세에서 사라지고 데이터는 그대로. 관리자가 다시 공개할 수 있습니다.
-- * 완전 삭제: 되돌릴 수 없습니다. 장소에 딸린 공개 자료(한줄평·공개 평면도·공동 도면과 기록·장소 정보·
--   변경 기록·수정 제안·대표 그림)는 기존 외래 키 규칙대로 함께 지워지고,
--   사용자 개인 기록(담은 장소·방문·계획·내 도면)은 남되 장소 연결만 끊깁니다.
-- * 숨기거나 지우기 전에, 이름을 직접 적지 않고 담아 둔 사용자 기록에 장소 이름·유형·지역을 옮겨 적습니다.
--   (user_places_name_or_sauna 제약 때문에 이 처리 없이는 삭제가 실패하고, 숨긴 장소는 '이름 없는 장소'로 보입니다.)
--
-- SECURITY DEFINER가 필요한 이유: 다른 사용자의 개인 기록(user_places)에 이름을 옮겨 적고 영향 건수를 세야 하는데,
-- 개인 기록 RLS는 본인 전용이며 이를 완화하지 않기 위해서입니다. 세 함수 모두 첫 줄에서 관리자가 아니면 거부하고,
-- 영향 확인 함수는 건수만 돌려줍니다.
-- 이미 적용한 마이그레이션 파일은 다시 실행하지 않습니다(docs/HANDOFF.md 3절).
-- ============================================================================

/** 이름을 적지 않고 담아 둔 개인 기록에 장소 이름·유형·지역을 옮겨 적습니다(내부용). */
create or replace function public.preserve_place_names(p_sauna_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  if not public.is_admin() then
    raise exception '관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  update public.user_places up
     set custom_name = left(s.name, 80),
         custom_category = coalesce(up.custom_category, s.category),
         custom_region = coalesce(up.custom_region, left(s.region, 40))
    from public.saunas s
   where s.id = p_sauna_id and up.sauna_id = s.id and up.custom_name is null;
  get diagnostics n = row_count;
  return n;
end $$;

/** 관리자: 삭제 전 영향 확인(건수만). */
create or replace function public.admin_sauna_impact(p_sauna_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception '관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.saunas where id = p_sauna_id) then
    raise exception '장소를 찾을 수 없습니다.' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    -- 함께 지워짐
    'reviews',           (select count(*) from public.reviews where sauna_id = p_sauna_id),
    'publications',      (select count(*) from public.floor_plan_publications where sauna_id = p_sauna_id),
    'shared_plans',      (select count(*) from public.sauna_floor_plans where sauna_id = p_sauna_id),
    'shared_revisions',  (select count(*) from public.sauna_floor_plan_revisions where sauna_id = p_sauna_id),
    'info_revisions',    (select count(*) from public.place_info_revisions where sauna_id = p_sauna_id),
    'suggestions',       (select count(*) from public.sauna_suggestions where sauna_id = p_sauna_id),
    -- 남고 연결만 끊김
    'users',             (select count(distinct user_id) from public.user_places where sauna_id = p_sauna_id),
    'visits',            (select count(*) from public.visits where sauna_id = p_sauna_id),
    'wishlists',         (select count(*) from public.wishlists where sauna_id = p_sauna_id),
    'floor_plans',       (select count(*) from public.floor_plans where sauna_id = p_sauna_id),
    'moved_from',        (select count(*) from public.saunas where moved_to_sauna_id = p_sauna_id)
  );
end $$;

/** 관리자: 숨기기('hidden') · 다시 공개('public') */
create or replace function public.admin_set_sauna_visibility(p_sauna_id uuid, p_visibility text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception '관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if p_visibility not in ('public', 'hidden') then
    raise exception '공개 상태를 확인해 주세요.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.saunas where id = p_sauna_id) then
    raise exception '장소를 찾을 수 없습니다.' using errcode = 'P0002';
  end if;
  if p_visibility = 'hidden' then
    perform public.preserve_place_names(p_sauna_id);
  end if;
  update public.saunas set visibility = p_visibility where id = p_sauna_id;
end $$;

/** 관리자: 완전 삭제. 실수 방지를 위해 장소 이름을 정확히 입력해야 합니다. */
create or replace function public.admin_delete_sauna(p_sauna_id uuid, p_confirm_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_impact jsonb;
begin
  if not public.is_admin() then
    raise exception '관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  select name into v_name from public.saunas where id = p_sauna_id for update;
  if v_name is null then
    raise exception '장소를 찾을 수 없습니다.' using errcode = 'P0002';
  end if;
  if btrim(coalesce(p_confirm_name, '')) <> btrim(v_name) then
    raise exception '확인용 장소 이름이 맞지 않습니다.' using errcode = '22023';
  end if;
  v_impact := public.admin_sauna_impact(p_sauna_id);
  perform public.preserve_place_names(p_sauna_id);
  delete from public.saunas where id = p_sauna_id;
  return v_impact;
end $$;

revoke all on function public.preserve_place_names(uuid) from public, anon, authenticated;
revoke all on function public.admin_sauna_impact(uuid) from public, anon;
revoke all on function public.admin_set_sauna_visibility(uuid, text) from public, anon;
revoke all on function public.admin_delete_sauna(uuid, text) from public, anon;
grant execute on function public.admin_sauna_impact(uuid) to authenticated;
grant execute on function public.admin_set_sauna_visibility(uuid, text) to authenticated;
grant execute on function public.admin_delete_sauna(uuid, text) to authenticated;
