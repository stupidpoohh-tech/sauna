-- 장소 정보: 로그인 사용자 직접 수정 + 변경 로그 + 되돌리기
-- (대표 그림은 기존대로 관리자만 올립니다. 이 파일은 그림을 다루지 않습니다.)
--
-- 구조
--  - 모든 장소 정보 저장은 save_place_info 하나로 합니다. 이 함수가 저장 전후 상태(스냅숏)를 place_info_revisions에 남깁니다.
--    세 정보 테이블과 saunas 공식 정보 열의 직접 쓰기는 지금처럼 관리자만 가능하므로, 일반 사용자의 변경은 반드시 기록이 남습니다.
--  - save_place_info는 SECURITY DEFINER입니다. 일반 사용자가 관리자 전용 테이블에 쓰되 '기록을 남기는 경로로만' 쓰게 하려면
--    호출자 권한으로는 불가능하기 때문입니다. 함수 안에서 로그인·장소 공개 상태·변경 가능 항목·하루 저장 횟수를 확인합니다.
--  - 일반 사용자는 이름·주소·지도 위치를 이 함수로 바꿀 수 없습니다(기존 등록자 수정 경로 유지). 숨긴 장소는 관리자만 수정합니다.
--  - 되돌리기(revert_place_revision)는 관리자만 합니다. 선택한 변경 '직전 상태'로 복원하며, 복원도 새 기록으로 남습니다.
--  - 기록 조회(place_revisions)는 관리자만 합니다. 편집자 ID는 관리자에게만 보입니다.
--  - 기존 데이터는 바꾸지 않습니다. admin_save_place_info는 save_place_info를 부르는 호환 함수로 남깁니다.
begin;

-- ----------------------------------------------------------------------------
-- 1. 변경 기록
-- ----------------------------------------------------------------------------
create table if not exists public.place_info_revisions (
  id uuid primary key default gen_random_uuid(),
  sauna_id uuid not null references public.saunas (id) on delete cascade,
  editor_id uuid references auth.users (id) on delete set null,
  editor_is_admin boolean not null default false,
  kind text not null default 'edit' check (kind in ('edit', 'revert')),
  reverts_revision_id uuid references public.place_info_revisions (id) on delete set null,
  sections text[] not null default '{}',
  result jsonb not null default '{}',
  before jsonb not null,
  after jsonb not null,
  reverted_at timestamptz,
  reverted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists place_info_revisions_sauna_idx on public.place_info_revisions (sauna_id, created_at desc);
create index if not exists place_info_revisions_editor_idx on public.place_info_revisions (editor_id, created_at desc);

alter table public.place_info_revisions enable row level security;
drop policy if exists place_info_revisions_admin_select on public.place_info_revisions;
create policy place_info_revisions_admin_select on public.place_info_revisions for select to authenticated
  using (public.is_admin());
revoke all on public.place_info_revisions from public, anon, authenticated;
-- 쓰기 권한은 주지 않습니다(아래 함수만 기록합니다).

-- ----------------------------------------------------------------------------
-- 2. 저장 본체 (기존 admin_save_place_info의 검증·병합 규칙 그대로, 권한 확인만 바깥 함수로 이동)
--    직접 호출할 수 없습니다(실행 권한 없음).
-- ----------------------------------------------------------------------------
create or replace function public.apply_place_info(p_sauna uuid, p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  b jsonb := p_payload -> 'basic';
  st jsonb := p_payload -> 'status';
  item jsonb;
  v_id uuid;
  v_keep uuid[];
  v_mode text;
  v_ins int := 0; v_upd int := 0; v_del int := 0;
  m_ins int := 0; m_upd int := 0; m_del int := 0;
  h_rows int := 0;
  v_ord int;
  k text;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'payload must be an object' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_payload) loop
    if k not in ('basic', 'status', 'hours', 'prices', 'menus') then
      raise exception '알 수 없는 항목: %', k using errcode = '22023';
    end if;
  end loop;
  perform 1 from public.saunas where id = p_sauna for update;
  if not found then raise exception '장소를 찾을 수 없습니다.' using errcode = 'P0002'; end if;

  -- 기본 정보
  if b is not null then
    if jsonb_typeof(b) <> 'object' then raise exception 'basic must be an object' using errcode = '22023'; end if;
    for k in select jsonb_object_keys(b) loop
      if k not in ('name','phone','website','instagram_url','reservation_policy','operating_status','information_notes',
                   'information_source','hours_notes','closure_rules','last_verified_at','address','parcel_address',
                   'detail_address','region','latitude','longitude','location_source') then
        raise exception '알 수 없는 기본 정보 항목: %', k using errcode = '22023';
      end if;
    end loop;
    if b ? 'name' and nullif(btrim(b ->> 'name'), '') is null then
      raise exception '장소명은 비울 수 없습니다.' using errcode = '22023';
    end if;
    if (b ? 'latitude') <> (b ? 'longitude') then
      raise exception '위도와 경도는 함께 입력합니다.' using errcode = '22023';
    end if;
    update public.saunas set
      name = case when b ? 'name' then btrim(b ->> 'name') else name end,
      phone = case when b ? 'phone' then nullif(btrim(b ->> 'phone'), '') else phone end,
      website = case when b ? 'website' then nullif(btrim(b ->> 'website'), '') else website end,
      instagram_url = case when b ? 'instagram_url' then nullif(btrim(b ->> 'instagram_url'), '') else instagram_url end,
      reservation_policy = case when b ? 'reservation_policy' then coalesce(b ->> 'reservation_policy', 'unknown') else reservation_policy end,
      operating_status = case when b ? 'operating_status' then coalesce(b ->> 'operating_status', 'unknown') else operating_status end,
      information_notes = case when b ? 'information_notes' then nullif(btrim(b ->> 'information_notes'), '') else information_notes end,
      information_source = case when b ? 'information_source' then nullif(btrim(b ->> 'information_source'), '') else information_source end,
      hours_notes = case when b ? 'hours_notes' then nullif(btrim(b ->> 'hours_notes'), '') else hours_notes end,
      closure_rules = case when b ? 'closure_rules' then
                        coalesce((select array_agg(x order by o) from jsonb_array_elements_text(coalesce(b -> 'closure_rules', '[]')) with ordinality t(x, o)), '{}')
                      else closure_rules end,
      last_verified_at = case when b ? 'last_verified_at' then (b ->> 'last_verified_at')::date else last_verified_at end,
      address = case when b ? 'address' then nullif(btrim(b ->> 'address'), '') else address end,
      parcel_address = case when b ? 'parcel_address' then nullif(btrim(b ->> 'parcel_address'), '') else parcel_address end,
      detail_address = case when b ? 'detail_address' then nullif(btrim(b ->> 'detail_address'), '') else detail_address end,
      region = case when b ? 'region' then nullif(btrim(b ->> 'region'), '') else region end,
      latitude = case when b ? 'latitude' then (b ->> 'latitude')::double precision else latitude end,
      longitude = case when b ? 'longitude' then (b ->> 'longitude')::double precision else longitude end,
      location_status = case when b ? 'latitude' then case when b ->> 'latitude' is null then 'unverified' else 'confirmed' end
                             else location_status end,
      location_source = case when b ? 'latitude' then case when b ->> 'latitude' is null then null else coalesce(b ->> 'location_source', 'map_pick') end
                             when b ? 'location_source' then b ->> 'location_source' else location_source end
     where id = p_sauna;
  end if;

  -- 시설·편의 상태 (yes / no / unknown)
  if st is not null then
    if jsonb_typeof(st) <> 'object' then raise exception 'status must be an object' using errcode = '22023'; end if;
    for k in select jsonb_object_keys(st) loop
      if k not in ('women_only','is_private','outdoor_bath','fire_kiln','restaurant','snack_bar','lounge',
                   'sleeping_room','parking','body_scrub','massage') then
        raise exception '알 수 없는 시설 항목: %', k using errcode = '22023';
      end if;
    end loop;
    update public.saunas set
      women_only = coalesce(st ->> 'women_only', women_only),
      is_private = coalesce(st ->> 'is_private', is_private),
      outdoor_bath = coalesce(st ->> 'outdoor_bath', outdoor_bath),
      fire_kiln = coalesce(st ->> 'fire_kiln', fire_kiln),
      restaurant = coalesce(st ->> 'restaurant', restaurant),
      snack_bar = coalesce(st ->> 'snack_bar', snack_bar),
      lounge = coalesce(st ->> 'lounge', lounge),
      sleeping_room = coalesce(st ->> 'sleeping_room', sleeping_room),
      parking = coalesce(st ->> 'parking', parking),
      body_scrub = coalesce(st ->> 'body_scrub', body_scrub),
      massage = coalesce(st ->> 'massage', massage)
     where id = p_sauna;
  end if;

  -- 운영시간: 지정한 범위(scope)만 교체
  if p_payload ? 'hours' then
    delete from public.sauna_hours
     where sauna_id = p_sauna
       and scope in (select jsonb_array_elements_text(coalesce(p_payload -> 'hours' -> 'scopes', '[]')));
    insert into public.sauna_hours (sauna_id, scope, weekday, seq, status, opens_at, closes_at, last_admission, notes)
    select p_sauna, coalesce(x ->> 'scope', 'main'), (x ->> 'weekday')::smallint, coalesce((x ->> 'seq')::smallint, 1),
           x ->> 'status', (x ->> 'opens_at')::time, (x ->> 'closes_at')::time, (x ->> 'last_admission')::time,
           nullif(btrim(x ->> 'notes'), '')
      from jsonb_array_elements(coalesce(p_payload -> 'hours' -> 'rows', '[]')) x
     where coalesce(x ->> 'scope', 'main') in (select jsonb_array_elements_text(coalesce(p_payload -> 'hours' -> 'scopes', '[]')));
    get diagnostics h_rows = row_count;
  end if;

  -- 이용 요금
  if p_payload ? 'prices' then
    v_mode := coalesce(p_payload -> 'prices' ->> 'mode', 'merge');
    if v_mode not in ('merge', 'replace') then raise exception 'prices.mode' using errcode = '22023'; end if;
    v_keep := '{}';
    if exists (select 1 from jsonb_array_elements(coalesce(p_payload -> 'prices' -> 'items', '[]')) x
                where coalesce((x ->> 'is_representative')::boolean, false)) then
      update public.sauna_prices set is_representative = false where sauna_id = p_sauna and is_representative;
    end if;
    select coalesce(max(sort_order), 0) into v_ord from public.sauna_prices where sauna_id = p_sauna;
    for item in select x from jsonb_array_elements(coalesce(p_payload -> 'prices' -> 'items', '[]')) x loop
      v_id := null;
      if item ->> 'id' is not null then
        select id into v_id from public.sauna_prices where id = (item ->> 'id')::uuid and sauna_id = p_sauna;
        if v_id is null then raise exception '다른 장소의 요금 항목이거나 없는 항목입니다: %', item ->> 'id' using errcode = '22023'; end if;
      else
        select id into v_id from public.sauna_prices
         where sauna_id = p_sauna and public.normalize_place_name(name) = public.normalize_place_name(item ->> 'name')
           and coalesce(condition, '') = coalesce(nullif(btrim(item ->> 'condition'), ''), '')
           and unit = coalesce(item ->> 'unit', 'person');
      end if;
      v_ord := v_ord + 1;
      if v_id is null then
        insert into public.sauna_prices (sauna_id, name, amount, min_amount, max_amount, unit, condition, usage_time,
                                         is_representative, notes, verified_at, sort_order)
        values (p_sauna, btrim(item ->> 'name'), (item ->> 'amount')::int, (item ->> 'min_amount')::int, (item ->> 'max_amount')::int,
                coalesce(item ->> 'unit', 'person'), nullif(btrim(item ->> 'condition'), ''), nullif(btrim(item ->> 'usage_time'), ''),
                coalesce((item ->> 'is_representative')::boolean, false), nullif(btrim(item ->> 'notes'), ''),
                (item ->> 'verified_at')::date, coalesce((item ->> 'sort_order')::int, v_ord))
        returning id into v_id;
        v_ins := v_ins + 1;
      else
        -- 항목 안에서도 없는 키는 기존 값을 유지합니다. 금액(amount·min·max)은 한 묶음으로 바꿉니다.
        update public.sauna_prices set
          name = btrim(item ->> 'name'),
          amount = case when item ?| array['amount','min_amount','max_amount'] then (item ->> 'amount')::int else amount end,
          min_amount = case when item ?| array['amount','min_amount','max_amount'] then (item ->> 'min_amount')::int else min_amount end,
          max_amount = case when item ?| array['amount','min_amount','max_amount'] then (item ->> 'max_amount')::int else max_amount end,
          unit = coalesce(item ->> 'unit', unit),
          condition = case when item ? 'condition' then nullif(btrim(item ->> 'condition'), '') else condition end,
          usage_time = case when item ? 'usage_time' then nullif(btrim(item ->> 'usage_time'), '') else usage_time end,
          is_representative = coalesce((item ->> 'is_representative')::boolean, is_representative),
          notes = case when item ? 'notes' then nullif(btrim(item ->> 'notes'), '') else notes end,
          verified_at = coalesce((item ->> 'verified_at')::date, verified_at),
          sort_order = coalesce((item ->> 'sort_order')::int, sort_order)
         where id = v_id;
        v_upd := v_upd + 1;
      end if;
      v_keep := v_keep || v_id;
    end loop;
    if v_mode = 'replace' then
      delete from public.sauna_prices where sauna_id = p_sauna and not (id = any (v_keep));
      get diagnostics v_del = row_count;
    end if;
  end if;

  -- 먹거리
  if p_payload ? 'menus' then
    v_mode := coalesce(p_payload -> 'menus' ->> 'mode', 'merge');
    if v_mode not in ('merge', 'replace') then raise exception 'menus.mode' using errcode = '22023'; end if;
    v_keep := '{}';
    select coalesce(max(sort_order), 0) into v_ord from public.sauna_menus where sauna_id = p_sauna;
    for item in select x from jsonb_array_elements(coalesce(p_payload -> 'menus' -> 'items', '[]')) x loop
      v_id := null;
      if item ->> 'id' is not null then
        select id into v_id from public.sauna_menus where id = (item ->> 'id')::uuid and sauna_id = p_sauna;
        if v_id is null then raise exception '다른 장소의 메뉴이거나 없는 메뉴입니다: %', item ->> 'id' using errcode = '22023'; end if;
      else
        select id into v_id from public.sauna_menus
         where sauna_id = p_sauna and public.normalize_place_name(name) = public.normalize_place_name(item ->> 'name')
           and coalesce(unit_label, '') = coalesce(nullif(btrim(item ->> 'unit_label'), ''), '');
      end if;
      v_ord := v_ord + 1;
      if v_id is null then
        insert into public.sauna_menus (sauna_id, category, name, amount, min_amount, max_amount, unit_label, vendor_type,
                                        sale_hours, availability, notes, verified_at, sort_order)
        values (p_sauna, item ->> 'category', btrim(item ->> 'name'), (item ->> 'amount')::int, (item ->> 'min_amount')::int,
                (item ->> 'max_amount')::int, nullif(btrim(item ->> 'unit_label'), ''), item ->> 'vendor_type',
                nullif(btrim(item ->> 'sale_hours'), ''), coalesce(item ->> 'availability', 'on_sale'),
                nullif(btrim(item ->> 'notes'), ''), (item ->> 'verified_at')::date, coalesce((item ->> 'sort_order')::int, v_ord))
        returning id into v_id;
        m_ins := m_ins + 1;
      else
        update public.sauna_menus set
          category = coalesce(item ->> 'category', category), name = btrim(item ->> 'name'),
          amount = case when item ?| array['amount','min_amount','max_amount'] then (item ->> 'amount')::int else amount end,
          min_amount = case when item ?| array['amount','min_amount','max_amount'] then (item ->> 'min_amount')::int else min_amount end,
          max_amount = case when item ?| array['amount','min_amount','max_amount'] then (item ->> 'max_amount')::int else max_amount end,
          unit_label = case when item ? 'unit_label' then nullif(btrim(item ->> 'unit_label'), '') else unit_label end,
          vendor_type = case when item ? 'vendor_type' then item ->> 'vendor_type' else vendor_type end,
          sale_hours = case when item ? 'sale_hours' then nullif(btrim(item ->> 'sale_hours'), '') else sale_hours end,
          availability = coalesce(item ->> 'availability', availability),
          notes = case when item ? 'notes' then nullif(btrim(item ->> 'notes'), '') else notes end,
          verified_at = coalesce((item ->> 'verified_at')::date, verified_at),
          sort_order = coalesce((item ->> 'sort_order')::int, sort_order)
         where id = v_id;
        m_upd := m_upd + 1;
      end if;
      v_keep := v_keep || v_id;
    end loop;
    if v_mode = 'replace' then
      delete from public.sauna_menus where sauna_id = p_sauna and not (id = any (v_keep));
      get diagnostics m_del = row_count;
    end if;
  end if;

  return jsonb_build_object(
    'prices', jsonb_build_object('inserted', v_ins, 'updated', v_upd, 'deleted', v_del),
    'menus', jsonb_build_object('inserted', m_ins, 'updated', m_upd, 'deleted', m_del),
    'hours', h_rows);
end $$;
revoke all on function public.apply_place_info(uuid, jsonb) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. 스냅숏 · 복원 (내부 전용)
-- ----------------------------------------------------------------------------
create or replace function public.place_info_snapshot(p_sauna uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'columns', (select jsonb_build_object('women_only', s.women_only, 'is_private', s.is_private, 'outdoor_bath', s.outdoor_bath, 'fire_kiln', s.fire_kiln, 'restaurant', s.restaurant, 'snack_bar', s.snack_bar, 'lounge', s.lounge, 'sleeping_room', s.sleeping_room, 'parking', s.parking, 'body_scrub', s.body_scrub, 'massage', s.massage, 'instagram_url', s.instagram_url, 'reservation_policy', s.reservation_policy, 'information_notes', s.information_notes, 'information_source', s.information_source, 'hours_notes', s.hours_notes, 'closure_rules', s.closure_rules, 'phone', s.phone, 'website', s.website, 'opening_hours', s.opening_hours, 'admission_fee', s.admission_fee, 'operating_status', s.operating_status, 'last_verified_at', s.last_verified_at, 'name', s.name, 'address', s.address, 'parcel_address', s.parcel_address, 'detail_address', s.detail_address, 'region', s.region, 'latitude', s.latitude, 'longitude', s.longitude, 'location_status', s.location_status, 'location_source', s.location_source)
                  from public.saunas s where s.id = p_sauna),
    'hours', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'scope', h.scope, 'weekday', h.weekday, 'seq', h.seq,
                        'status', h.status, 'opens_at', h.opens_at, 'closes_at', h.closes_at, 'last_admission', h.last_admission,
                        'notes', h.notes) order by h.scope, h.weekday, h.seq)
                      from public.sauna_hours h where h.sauna_id = p_sauna), '[]'),
    'prices', coalesce((select jsonb_agg(to_jsonb(p) - 'sauna_id' - 'created_at' - 'updated_at' order by p.sort_order, p.id)
                       from public.sauna_prices p where p.sauna_id = p_sauna), '[]'),
    'menus', coalesce((select jsonb_agg(to_jsonb(m) - 'sauna_id' - 'created_at' - 'updated_at' order by m.sort_order, m.id)
                      from public.sauna_menus m where m.sauna_id = p_sauna), '[]'))
$$;
revoke all on function public.place_info_snapshot(uuid) from public, anon, authenticated;

create or replace function public.place_info_restore(p_sauna uuid, p_snap jsonb)
returns void language plpgsql set search_path = public as $$
declare r public.saunas%rowtype;
begin
  r := jsonb_populate_record(null::public.saunas, p_snap -> 'columns');
  update public.saunas set
    women_only = r.women_only,
    is_private = r.is_private,
    outdoor_bath = r.outdoor_bath,
    fire_kiln = r.fire_kiln,
    restaurant = r.restaurant,
    snack_bar = r.snack_bar,
    lounge = r.lounge,
    sleeping_room = r.sleeping_room,
    parking = r.parking,
    body_scrub = r.body_scrub,
    massage = r.massage,
    instagram_url = r.instagram_url,
    reservation_policy = r.reservation_policy,
    information_notes = r.information_notes,
    information_source = r.information_source,
    hours_notes = r.hours_notes,
    closure_rules = r.closure_rules,
    phone = r.phone,
    website = r.website,
    opening_hours = r.opening_hours,
    admission_fee = r.admission_fee,
    operating_status = r.operating_status,
    last_verified_at = r.last_verified_at,
    name = r.name,
    address = r.address,
    parcel_address = r.parcel_address,
    detail_address = r.detail_address,
    region = r.region,
    latitude = r.latitude,
    longitude = r.longitude,
    location_status = r.location_status,
    location_source = r.location_source
   where id = p_sauna;
  delete from public.sauna_hours where sauna_id = p_sauna;
  insert into public.sauna_hours (id, sauna_id, scope, weekday, seq, status, opens_at, closes_at, last_admission, notes)
  select x.id, p_sauna, x.scope, x.weekday, x.seq, x.status, x.opens_at, x.closes_at, x.last_admission, x.notes
    from jsonb_populate_recordset(null::public.sauna_hours, coalesce(p_snap -> 'hours', '[]')) x;
  delete from public.sauna_prices where sauna_id = p_sauna;
  insert into public.sauna_prices (id, sauna_id, name, amount, min_amount, max_amount, currency, unit, condition, usage_time,
                                   is_representative, notes, verified_at, sort_order)
  select x.id, p_sauna, x.name, x.amount, x.min_amount, x.max_amount, x.currency, x.unit, x.condition, x.usage_time,
         x.is_representative, x.notes, x.verified_at, x.sort_order
    from jsonb_populate_recordset(null::public.sauna_prices, coalesce(p_snap -> 'prices', '[]')) x;
  delete from public.sauna_menus where sauna_id = p_sauna;
  insert into public.sauna_menus (id, sauna_id, category, name, amount, min_amount, max_amount, unit_label, vendor_type,
                                  sale_hours, availability, notes, verified_at, sort_order)
  select x.id, p_sauna, x.category, x.name, x.amount, x.min_amount, x.max_amount, x.unit_label, x.vendor_type,
         x.sale_hours, x.availability, x.notes, x.verified_at, x.sort_order
    from jsonb_populate_recordset(null::public.sauna_menus, coalesce(p_snap -> 'menus', '[]')) x;
end $$;
revoke all on function public.place_info_restore(uuid, jsonb) from public, anon, authenticated;

create or replace function public.place_info_sections(p_before jsonb, p_after jsonb)
returns text[] language sql immutable as $$
  select coalesce(array_agg(k order by k), '{}') from unnest(array['columns', 'hours', 'prices', 'menus']) k
   where (p_before -> k) is distinct from (p_after -> k)
$$;
revoke all on function public.place_info_sections(jsonb, jsonb) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. 저장 (로그인 사용자) — 바로 반영하고 기록을 남깁니다.
-- ----------------------------------------------------------------------------
create or replace function public.save_place_info(p_sauna uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_admin boolean := public.is_admin();
  v_vis text;
  v_before jsonb;
  v_after jsonb;
  v_result jsonb;
  v_rev uuid;
  k text;
begin
  if v_uid is null then
    raise exception '로그인 후 장소 정보를 수정할 수 있습니다.' using errcode = '42501';
  end if;
  select visibility into v_vis from public.saunas where id = p_sauna for update;
  if not found or (v_vis <> 'public' and not v_admin) then
    raise exception '장소를 찾을 수 없습니다.' using errcode = 'P0002';
  end if;
  if not v_admin then
    if jsonb_typeof(p_payload -> 'basic') = 'object' then
      for k in select jsonb_object_keys(p_payload -> 'basic') loop
        if k in ('name', 'address', 'parcel_address', 'detail_address', 'region', 'latitude', 'longitude', 'location_source') then
          raise exception '이름·주소·지도 위치는 이 화면에서 바꿀 수 없습니다.' using errcode = '42501';
        end if;
      end loop;
    end if;
    if (select count(*) from public.place_info_revisions
         where editor_id = v_uid and created_at > now() - interval '1 day') >= 30 then
      raise exception '하루에 저장할 수 있는 횟수(30회)를 넘었습니다. 내일 다시 시도해 주세요.' using errcode = '54000';
    end if;
  end if;

  v_before := public.place_info_snapshot(p_sauna);
  v_result := public.apply_place_info(p_sauna, p_payload);
  v_after := public.place_info_snapshot(p_sauna);
  if v_after is distinct from v_before then
    insert into public.place_info_revisions (sauna_id, editor_id, editor_is_admin, sections, result, before, after)
    values (p_sauna, v_uid, v_admin, public.place_info_sections(v_before, v_after), v_result, v_before, v_after)
    returning id into v_rev;
  end if;
  return v_result || jsonb_build_object('revision_id', v_rev);
end $$;
revoke all on function public.save_place_info(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_place_info(uuid, jsonb) to authenticated;

-- 호환: 이전 프런트엔드가 부르는 이름. 같은 규칙(기록 포함)으로 저장합니다.
create or replace function public.admin_save_place_info(p_sauna uuid, p_payload jsonb)
returns jsonb language sql security invoker set search_path = public as $$
  select public.save_place_info(p_sauna, p_payload)
$$;
revoke all on function public.admin_save_place_info(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.admin_save_place_info(uuid, jsonb) to authenticated;

-- ----------------------------------------------------------------------------
-- 5. 기록 조회 · 되돌리기 (관리자)
-- ----------------------------------------------------------------------------
create or replace function public.place_revisions(p_sauna uuid, p_limit int default 50, p_offset int default 0)
returns table (id uuid, kind text, created_at timestamptz, editor_id uuid, editor_name text, editor_username text,
               editor_is_admin boolean, sections text[], result jsonb, before jsonb, after jsonb,
               reverts_revision_id uuid, reverted_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  return query
    select r.id, r.kind, r.created_at, r.editor_id, p.display_name, p.username, r.editor_is_admin, r.sections, r.result,
           r.before, r.after, r.reverts_revision_id, r.reverted_at
      from public.place_info_revisions r
      left join public.profiles p on p.id = r.editor_id
     where r.sauna_id = p_sauna
     order by r.created_at desc, r.id
     limit least(greatest(coalesce(p_limit, 50), 1), 100) offset greatest(coalesce(p_offset, 0), 0);
end $$;
revoke all on function public.place_revisions(uuid, int, int) from public, anon, authenticated;
grant execute on function public.place_revisions(uuid, int, int) to authenticated;

create or replace function public.revert_place_revision(p_revision uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.place_info_revisions%rowtype;
  v_now jsonb;
  v_later int;
  v_rev uuid;
begin
  if not public.is_admin() then raise exception '관리자만 되돌릴 수 있습니다.' using errcode = '42501'; end if;
  select * into v from public.place_info_revisions where id = p_revision;
  if not found then raise exception '변경 기록을 찾을 수 없습니다.' using errcode = 'P0002'; end if;
  perform 1 from public.saunas where id = v.sauna_id for update;
  select count(*) into v_later from public.place_info_revisions
   where sauna_id = v.sauna_id and created_at > v.created_at;
  v_now := public.place_info_snapshot(v.sauna_id);
  perform public.place_info_restore(v.sauna_id, v.before);
  insert into public.place_info_revisions (sauna_id, editor_id, editor_is_admin, kind, reverts_revision_id, sections, before, after)
  values (v.sauna_id, auth.uid(), true, 'revert', v.id, public.place_info_sections(v_now, v.before), v_now, v.before)
  returning id into v_rev;
  update public.place_info_revisions set reverted_at = now(), reverted_by = auth.uid() where id = v.id;
  return jsonb_build_object('revision_id', v_rev, 'later_changes_undone', v_later);
end $$;
revoke all on function public.revert_place_revision(uuid) from public, anon, authenticated;
grant execute on function public.revert_place_revision(uuid) to authenticated;

commit;
