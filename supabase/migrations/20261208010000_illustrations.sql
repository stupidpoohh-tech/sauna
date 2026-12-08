begin;
create table public.sauna_illustrations (
  sauna_id uuid primary key references public.saunas(id) on delete cascade,
  revision uuid not null default gen_random_uuid(),
  version uuid,
  width integer,
  height integer,
  size_bytes integer,
  stage text not null check (stage in ('default','planned','draft','custom')),
  rights_confirmed boolean not null default false,
  source_note text not null default '' check (length(source_note)<=2000),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  check ((version is null and stage <> 'custom' and size_bytes is null and width is null and height is null)
      or (version is not null and stage='custom' and rights_confirmed and width between 1 and 512 and height between 1 and 512 and size_bytes between 1 and 256000))
);
alter table public.sauna_illustrations enable row level security;
revoke all on public.sauna_illustrations from public, anon, authenticated;
grant select on public.sauna_illustrations to authenticated;
create policy illustration_admin on public.sauna_illustrations for select to authenticated using (public.is_admin());

create function public.public_sauna_covers(p_id uuid default null)
returns table(sauna_id uuid,version uuid) language sql stable security definer set search_path = '' as $$
  select i.sauna_id,i.version from public.sauna_illustrations i join public.saunas s on s.id=i.sauna_id
  where s.visibility='public' and i.version is not null and (p_id is null or s.id=p_id)
  order by i.sauna_id
$$;
revoke all on function public.public_sauna_covers(uuid) from public;
grant execute on function public.public_sauna_covers(uuid) to anon,authenticated;

create function public.save_sauna_cover(p_id uuid,p_revision uuid,p_version uuid,p_width int,p_height int,p_bytes int,p_stage text,p_rights boolean,p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare current_revision uuid;
begin
  if not public.is_admin() then raise insufficient_privilege; end if;
  perform 1 from public.saunas where id=p_id for update;
  if not found then raise exception 'Unknown sauna'; end if;
  select revision into current_revision from public.sauna_illustrations where sauna_id=p_id;
  if current_revision is distinct from p_revision then raise exception 'Revision conflict'; end if;
  insert into public.sauna_illustrations(sauna_id,version,width,height,size_bytes,stage,rights_confirmed,source_note,updated_by)
  values(p_id,p_version,p_width,p_height,p_bytes,p_stage,p_rights,p_note,auth.uid())
  on conflict(sauna_id) do update set revision=gen_random_uuid(),version=excluded.version,width=excluded.width,height=excluded.height,
    size_bytes=excluded.size_bytes,stage=excluded.stage,rights_confirmed=excluded.rights_confirmed,source_note=excluded.source_note,
    updated_by=excluded.updated_by,updated_at=now();
end $$;
revoke all on function public.save_sauna_cover(uuid,uuid,uuid,int,int,int,text,boolean,text) from public;
grant execute on function public.save_sauna_cover(uuid,uuid,uuid,int,int,int,text,boolean,text) to authenticated;
commit;
