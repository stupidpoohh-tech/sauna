begin;
alter table public.user_places add column rating smallint check (rating between 1 and 5);
update public.user_places p set rating = (select v.rating from public.visits v where v.user_place_id=p.id and v.rating is not null order by v.visit_date desc,v.created_at desc,v.id desc limit 1);
commit;
