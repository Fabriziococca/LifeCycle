-- Keep type, schedule and history checks when accepting longer card instructions.
create or replace function private.guard_client_maintenance() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare m jsonb:=new.record->'maintenance'; c jsonb; h jsonb; t jsonb; s jsonb;
begin
 if m is null then return new; end if;
 c:=m->'cadence';
 if coalesce(jsonb_typeof(m)='object' and m->>'version'='1' and m->>'scheduleVersion' ~ '^[1-9][0-9]{0,14}$'
  and new.record->>'actor'='me' and new.record->>'status'='open'
  and new.record->>'reviewOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and (new.record->>'reviewOn')::date::text=new.record->>'reviewOn'
  and jsonb_typeof(m->'instructions')='string' and jsonb_typeof(m->'paused')='boolean' and jsonb_typeof(m->'archived')='boolean'
  and jsonb_typeof(m->'times')='array' and jsonb_array_length(m->'times') between 1 and 6 and new.record->>'reminderTime'=m->'times'->>0
  and c->>'type' in('interval','weekly','scheduled') and c->>'anchorDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and (c->>'anchorDate')::date::text=c->>'anchorDate'
  and jsonb_typeof(m->'history')='array' and jsonb_array_length(m->'history')<=2000,false) is not true then raise exception 'Invalid maintenance routine'; end if;
 if c->>'type'='interval' then
  if coalesce(c->>'every' ~ '^[1-9][0-9]{0,2}$' and (c->>'every')::integer between 1 and 365 and c->>'unit' in('days','weeks','months') and c->>'anchor' in('completion','calendar'),false) is not true then raise exception 'Invalid maintenance interval'; end if;
 elsif c->>'type'='weekly' then
  if coalesce(jsonb_typeof(c->'days')='array' and jsonb_array_length(c->'days') between 1 and 7,false) is not true then raise exception 'Invalid maintenance weekdays'; end if;
  if (select count(*)<>count(distinct x) from jsonb_array_elements(c->'days') x) then raise exception 'Duplicate maintenance weekday'; end if;
  for t in select value from jsonb_array_elements(c->'days') loop
   if jsonb_typeof(t)<>'number' or t::text !~ '^[0-6]$' then raise exception 'Invalid maintenance weekday'; end if;
  end loop;
 end if;
 if c->>'type'='scheduled' then
  s:=c->'schedule';
  if coalesce(jsonb_typeof(s)='object' and s->>'type' in('once','interval','weekly','monthly','yearly'),false) is not true then raise exception 'Invalid reminder schedule'; end if;
  if s->>'type'='once' then
   if coalesce(s->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and (s->>'date')::date::text=s->>'date',false) is not true then raise exception 'Invalid reminder date'; end if;
  elsif s->>'type'='interval' then
   if coalesce(s->>'startDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and (s->>'startDate')::date::text=s->>'startDate' and s->>'every' ~ '^[1-9][0-9]{0,2}$' and (s->>'every')::integer between 1 and 365 and s->>'unit' in('days','weeks','months'),false) is not true then raise exception 'Invalid reminder interval'; end if;
  elsif s->>'type'='weekly' then
   if coalesce(jsonb_typeof(s->'days')='array' and jsonb_array_length(s->'days') between 1 and 7,false) is not true then raise exception 'Invalid reminder weekdays'; end if;
   if (select count(*)<>count(distinct x) from jsonb_array_elements(s->'days') x) then raise exception 'Duplicate reminder weekday'; end if;
   for t in select value from jsonb_array_elements(s->'days') loop
    if jsonb_typeof(t)<>'number' or t::text !~ '^[0-6]$' then raise exception 'Invalid reminder weekday'; end if;
   end loop;
  else
   if coalesce(s->>'day' ~ '^[0-9]{1,2}$' and (s->>'day')::integer between 1 and 31,false) is not true then raise exception 'Invalid reminder month day'; end if;
   if s->>'type'='yearly' and coalesce(s->>'month' ~ '^[0-9]{1,2}$' and (s->>'month')::integer between 1 and 12,false) is not true then raise exception 'Invalid reminder month'; end if;
  end if;
 end if;
 if m ? 'completed' and jsonb_typeof(m->'completed')<>'boolean' then raise exception 'Invalid reminder completion'; end if;
 if m ? 'repeatUntilDone' and jsonb_typeof(m->'repeatUntilDone')<>'boolean' then raise exception 'Invalid reminder repeat'; end if;
 if m ? 'pushTitle' and (jsonb_typeof(m->'pushTitle')<>'string' or length(m->>'pushTitle')>100) then raise exception 'Invalid reminder push title'; end if;
 if (select count(*)<>count(distinct x) from jsonb_array_elements(m->'times') x) then raise exception 'Duplicate maintenance time'; end if;
 for t in select value from jsonb_array_elements(m->'times') loop
  if jsonb_typeof(t)<>'string' or (t#>>'{}') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Invalid maintenance time'; end if;
 end loop;
 if (select count(*)<>count(distinct x->>'id') from jsonb_array_elements(m->'history') x) then raise exception 'Duplicate maintenance history'; end if;
 for h in select value from jsonb_array_elements(m->'history') loop
  if coalesce(h->>'id' ~ '^mh_[a-zA-Z0-9-]{3,90}$' and h->>'doneOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and (h->>'doneOn')::date::text=h->>'doneOn' and (h->>'doneOn')::date<=(now() at time zone 'America/Argentina/Buenos_Aires')::date
   and h->>'dueOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and (h->>'dueOn')::date::text=h->>'dueOn'
   and jsonb_typeof(h->'note')='string' and length(h->>'note')<=2000 and h->>'recordedAt' is not null,false) is not true then raise exception 'Invalid maintenance history'; end if;
  perform (h->>'recordedAt')::timestamptz;
 end loop;
 return new;
end $$;
