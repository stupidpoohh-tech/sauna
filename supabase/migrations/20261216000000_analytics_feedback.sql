-- ============================================================================
-- 사용 분석 이벤트 · 개발자에게 하고 싶은 말
--
-- 분석 이벤트 원칙 (docs/ANALYTICS.md)
--  * 계정 ID·이메일·IP를 저장하지 않습니다. 방문자 식별은 브라우저가 만든 무작위 ID(visitor_id)뿐입니다.
--  * 화면 주소는 패턴(/users/:username 등)으로만 받습니다. 쿼리 문자열·장소 ID·사용자 이름은 들어올 수 없습니다.
--  * 이벤트 이름·속성은 허용 목록으로 DB가 검사합니다. 속성 값은 영문 소문자 코드·숫자·참거짓만 받으므로
--    메모·한줄평·검색어 같은 자유 문장은 구조적으로 기록될 수 없습니다.
--  * 쓰기는 누구나(비로그인 포함) 가능, 읽기는 관리자만. 집계 함수는 SECURITY INVOKER(관리자 RLS를 그대로 따름).
--
-- 이미 적용한 마이그레이션 파일은 다시 실행하지 않습니다(docs/HANDOFF.md 3절).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. 허용 목록
-- ----------------------------------------------------------------------------
create or replace function public.analytics_event_names()
returns text[] language sql immutable as $$
  select array[
    'page_view',
    -- 탐색
    'search', 'filter_apply', 'map_fullscreen',
    -- 기록·수집
    'visit_create', 'wishlist_add', 'review_save', 'place_info_save', 'sauna_register', 'import_complete',
    -- 탕 설계소
    'plan_create', 'plan_publish', 'plan_clone', 'plan_like',
    -- 계정·참여
    'signup_complete', 'login', 'intro_confirm', 'feedback_submit', 'report_submit', 'suggestion_submit'
  ]::text[]
$$;

/** 화면 패턴(src/lib/analytics/route.ts의 ROUTE_LABEL과 같아야 함). 실제 주소·ID는 받지 않습니다. */
create or replace function public.analytics_routes()
returns text[] language sql immutable as $$
  select array[
    '/', '/discover', '/users/:username',
    '/explore/saunas/:id', '/explore/saunas/:id/compare', '/explore/saunas/:id/edit', '/explore/plans/:id',
    '/auth/login', '/auth/signup',
    '/my', '/my/map', '/my/saunas/:id', '/my/collection', '/my/wishlist', '/my/plans', '/my/calendar', '/my/statistics',
    '/my/settings', '/my/profile', '/my/privacy', '/my/reviews', '/my/import', '/my/locations',
    '/visits/new', '/visits/:id/edit', '/editor/new', '/editor/:id', '/saunas/new', '/not_found'
  ]::text[]
$$;

/** 속성: 최대 4개, 허용된 키, 값은 영문 소문자 코드(40자 이내)·숫자·참거짓만. */
create or replace function public.analytics_props_ok(p jsonb)
returns boolean language sql immutable as $$
  select jsonb_typeof(p) = 'object'
     and (select count(*) from jsonb_object_keys(p)) <= 4
     and not exists (
       select 1 from jsonb_each(p) e
        where e.key not in ('target', 'filter', 'kind', 'from', 'has_results', 'needs_confirmation')
           or not (
                (jsonb_typeof(e.value) = 'string' and (e.value #>> '{}') ~ '^[a-z0-9_]{1,40}$')
             or jsonb_typeof(e.value) in ('boolean', 'number')
           )
     )
$$;

-- ----------------------------------------------------------------------------
-- 2. 이벤트 표
-- ----------------------------------------------------------------------------
create table if not exists public.analytics_events (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  visitor_id uuid not null,
  session_id uuid not null,
  name text not null,
  route text,
  props jsonb not null default '{}'::jsonb,
  -- 로그인 여부는 서버가 정합니다(클라이언트에 쓰기 권한 없음).
  authed boolean not null default (auth.uid() is not null),
  device text not null default 'unknown',
  referrer text not null default 'direct',
  constraint analytics_events_name_ok check (name = any (public.analytics_event_names())),
  constraint analytics_events_route_ok check (route is null or route = any (public.analytics_routes())),
  constraint analytics_events_page_view_route check (name <> 'page_view' or route is not null),
  constraint analytics_events_props_ok check (public.analytics_props_ok(props)),
  constraint analytics_events_device_ok check (device in ('mobile', 'desktop', 'unknown')),
  constraint analytics_events_referrer_ok check (referrer in ('direct', 'internal', 'instagram', 'kakao', 'naver', 'google', 'other'))
);
create index if not exists analytics_events_time_idx on public.analytics_events (occurred_at);
create index if not exists analytics_events_visitor_idx on public.analytics_events (visitor_id, occurred_at);
create index if not exists analytics_events_session_idx on public.analytics_events (session_id, occurred_at);

alter table public.analytics_events enable row level security;
drop policy if exists analytics_events_insert on public.analytics_events;
drop policy if exists analytics_events_admin_select on public.analytics_events;
drop policy if exists analytics_events_admin_delete on public.analytics_events;
create policy analytics_events_insert on public.analytics_events for insert to anon, authenticated with check (true);
create policy analytics_events_admin_select on public.analytics_events for select to authenticated using (public.is_admin());
create policy analytics_events_admin_delete on public.analytics_events for delete to authenticated using (public.is_admin());

revoke all on public.analytics_events from public, anon, authenticated;
grant insert (visitor_id, session_id, name, route, props, device, referrer) on public.analytics_events to anon, authenticated;
grant select, delete on public.analytics_events to authenticated;

-- ----------------------------------------------------------------------------
-- 3. 개발자에게 하고 싶은 말
-- ----------------------------------------------------------------------------
create table if not exists public.developer_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category text not null default 'other',
  message text not null,
  status text not null default 'new',
  created_at timestamptz not null default now(),
  constraint developer_feedback_category_ok check (category in ('idea', 'bug', 'praise', 'other')),
  constraint developer_feedback_message_len check (char_length(btrim(message)) between 2 and 1000),
  constraint developer_feedback_status_ok check (status in ('new', 'read', 'done'))
);
create index if not exists developer_feedback_created_idx on public.developer_feedback (created_at desc);
create index if not exists developer_feedback_user_idx on public.developer_feedback (user_id, created_at);

alter table public.developer_feedback enable row level security;
drop policy if exists developer_feedback_insert_own on public.developer_feedback;
drop policy if exists developer_feedback_select on public.developer_feedback;
drop policy if exists developer_feedback_admin_update on public.developer_feedback;
create policy developer_feedback_insert_own on public.developer_feedback for insert to authenticated
  with check (user_id = auth.uid() and status = 'new');
create policy developer_feedback_select on public.developer_feedback for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy developer_feedback_admin_update on public.developer_feedback for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

revoke all on public.developer_feedback from public, anon, authenticated;
grant insert (category, message) on public.developer_feedback to authenticated;
grant select on public.developer_feedback to authenticated;
grant update (status) on public.developer_feedback to authenticated;

/** 하루 5건 제한. 호출자 권한으로 본인 글만 셉니다(본인 글 읽기 정책). */
create or replace function public.developer_feedback_limit()
returns trigger language plpgsql as $$
begin
  if current_user in ('anon', 'authenticated') and (
       select count(*) from public.developer_feedback
        where user_id = auth.uid() and created_at > now() - interval '1 day') >= 5 then
    raise exception '하루에 5건까지 보낼 수 있습니다. 내일 다시 보내 주세요.' using errcode = '54000';
  end if;
  new.message := btrim(new.message);
  return new;
end $$;
drop trigger if exists developer_feedback_limit on public.developer_feedback;
create trigger developer_feedback_limit before insert on public.developer_feedback
  for each row execute function public.developer_feedback_limit();

-- ----------------------------------------------------------------------------
-- 4. 관리자 집계 (SECURITY INVOKER: 관리자가 아니면 RLS로 0건 + 명시적 거부)
--    날짜는 한국 시간 기준. 기간은 p_from ~ p_to(포함).
-- ----------------------------------------------------------------------------
create or replace function public.analytics_report(p_from date, p_to date)
returns jsonb language plpgsql stable as $$
declare
  v jsonb;
begin
  if not public.is_admin() then
    raise exception '관리자만 볼 수 있습니다.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception '기간을 확인해 주세요.' using errcode = '22023';
  end if;

  with ev as (
    select e.*, (e.occurred_at at time zone 'Asia/Seoul')::date as day
      from public.analytics_events e
     where e.occurred_at >= (p_from::timestamp at time zone 'Asia/Seoul')
       and e.occurred_at <  ((p_to + 1)::timestamp at time zone 'Asia/Seoul')
  ),
  pv as (select * from ev where name = 'page_view'),
  sess as (
    select session_id, min(visitor_id::text)::uuid as visitor_id, count(*) filter (where name = 'page_view') as pages
      from ev group by session_id
  ),
  -- 방문자가 처음 보인 날(기간 이전 기록 포함)
  first_seen as (
    select visitor_id, (min(occurred_at) at time zone 'Asia/Seoul')::date as first_day
      from public.analytics_events where visitor_id in (select distinct visitor_id from ev) group by visitor_id
  ),
  visitor_days as (select visitor_id, count(distinct day) as days from ev group by visitor_id),
  -- 세션의 마지막 화면 = 이탈 지점
  last_pv as (
    select distinct on (session_id) session_id, route from pv order by session_id, occurred_at desc, id desc
  ),
  signup_visitors as (select distinct visitor_id from ev where name = 'signup_complete'),
  signup_page_visitors as (select distinct visitor_id from pv where route = '/auth/signup'),
  record_page_visitors as (select distinct visitor_id from pv where route = '/visits/new'),
  record_done_visitors as (select distinct visitor_id from ev where name = 'visit_create'),
  cohort as (
    select f.visitor_id, f.first_day,
           exists (select 1 from public.analytics_events x where x.visitor_id = f.visitor_id
                    and (x.occurred_at at time zone 'Asia/Seoul')::date between f.first_day + 1 and f.first_day + 1) as d1,
           exists (select 1 from public.analytics_events x where x.visitor_id = f.visitor_id
                    and (x.occurred_at at time zone 'Asia/Seoul')::date between f.first_day + 1 and f.first_day + 7) as d7,
           exists (select 1 from public.analytics_events x where x.visitor_id = f.visitor_id
                    and (x.occurred_at at time zone 'Asia/Seoul')::date between f.first_day + 1 and f.first_day + 30) as d30
      from first_seen f where f.first_day between p_from and p_to
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'overview', jsonb_build_object(
      'visitors',        (select count(distinct visitor_id) from ev),
      'new_visitors',    (select count(*) from first_seen where first_day >= p_from),
      'sessions',        (select count(*) from sess),
      'page_views',      (select count(*) from pv),
      'bounce_sessions', (select count(*) from sess where pages <= 1),
      'returning_visitors', (select count(*) from visitor_days where days >= 2),
      'signups',         (select count(*) from signup_visitors),
      'member_visitors', (select count(distinct visitor_id) from ev where authed)
    ),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'visitors', coalesce(x.visitors, 0), 'sessions', coalesce(x.sessions, 0),
                                          'page_views', coalesce(x.page_views, 0), 'signups', coalesce(x.signups, 0)) order by d.day)
        from generate_series(p_from, p_to, interval '1 day') as g(ts)
        cross join lateral (select g.ts::date as day) d
        left join (
          select day, count(distinct visitor_id) as visitors, count(distinct session_id) as sessions,
                 count(*) filter (where name = 'page_view') as page_views,
                 count(distinct visitor_id) filter (where name = 'signup_complete') as signups
            from ev group by day
        ) x on x.day = d.day
    ), '[]'::jsonb),
    'pages', coalesce((
      select jsonb_agg(jsonb_build_object('route', p.route, 'views', p.views, 'visitors', p.visitors, 'exits', coalesce(l.exits, 0)) order by p.views desc, p.route)
        from (select route, count(*) as views, count(distinct visitor_id) as visitors from pv group by route) p
        left join (select route, count(*) as exits from last_pv group by route) l on l.route = p.route
    ), '[]'::jsonb),
    'features', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'count', cnt, 'visitors', visitors) order by cnt desc, name)
        from (select name, count(*) as cnt, count(distinct visitor_id) as visitors from ev where name <> 'page_view' group by name) f
    ), '[]'::jsonb),
    'funnels', jsonb_build_object(
      'signup', jsonb_build_array(
        jsonb_build_object('step', 'visit',  'visitors', (select count(distinct visitor_id) from ev where not authed)),
        jsonb_build_object('step', 'signup_page', 'visitors', (select count(*) from signup_page_visitors)),
        jsonb_build_object('step', 'signup_complete', 'visitors', (select count(*) from signup_visitors))
      ),
      'record', jsonb_build_array(
        jsonb_build_object('step', 'record_page', 'visitors', (select count(*) from record_page_visitors)),
        jsonb_build_object('step', 'visit_create', 'visitors', (select count(*) from record_page_visitors r where r.visitor_id in (select visitor_id from record_done_visitors)))
      )
    ),
    'retention', coalesce((
      select jsonb_agg(jsonb_build_object('week', w.week, 'visitors', w.visitors, 'd1', w.d1, 'd7', w.d7, 'd30', w.d30) order by w.week)
        from (select date_trunc('week', first_day)::date as week, count(*) as visitors,
                     count(*) filter (where d1) as d1, count(*) filter (where d7) as d7, count(*) filter (where d30) as d30
                from cohort group by 1) w
    ), '[]'::jsonb),
    'referrers', coalesce((
      select jsonb_agg(jsonb_build_object('referrer', referrer, 'sessions', n) order by n desc, referrer)
        from (select referrer, count(distinct session_id) as n from ev where name = 'page_view' and referrer <> 'internal' group by referrer) r
    ), '[]'::jsonb),
    'devices', coalesce((
      select jsonb_agg(jsonb_build_object('device', device, 'visitors', n) order by n desc, device)
        from (select device, count(distinct visitor_id) as n from ev group by device) dv
    ), '[]'::jsonb)
  ) into v;
  return v;
end $$;

/** 관리자: 개발자에게 하고 싶은 말 목록(작성자 표시 이름만. 아이디는 공개 설정을 따르므로 넣지 않음). */
create or replace function public.list_developer_feedback(p_status text default null)
returns table (id uuid, category text, message text, status text, created_at timestamptz, display_name text)
language plpgsql stable as $$
begin
  if not public.is_admin() then
    raise exception '관리자만 볼 수 있습니다.' using errcode = '42501';
  end if;
  return query
    select f.id, f.category, f.message, f.status, f.created_at, p.display_name
      from public.developer_feedback f
      left join public.profiles p on p.id = f.user_id
     where p_status is null or f.status = p_status
     order by f.created_at desc
     limit 500;
end $$;

revoke all on function public.analytics_event_names() from public;
revoke all on function public.analytics_routes() from public;
revoke all on function public.analytics_props_ok(jsonb) from public;
revoke all on function public.developer_feedback_limit() from public, anon, authenticated;
revoke all on function public.analytics_report(date, date) from public, anon;
revoke all on function public.list_developer_feedback(text) from public, anon;
grant execute on function public.analytics_event_names() to anon, authenticated;
grant execute on function public.analytics_routes() to anon, authenticated;
grant execute on function public.analytics_props_ok(jsonb) to anon, authenticated;
grant execute on function public.analytics_report(date, date) to authenticated;
grant execute on function public.list_developer_feedback(text) to authenticated;
