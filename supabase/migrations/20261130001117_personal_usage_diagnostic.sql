-- Enrollment is an operator decision. Authenticated clients may read only their own window.
create table public.usage_studies (
    user_id uuid primary key references auth.users(id) on delete cascade,
    cohort text not null check (cohort in ('owner','qa')),
    started_at timestamptz not null default now(),
    ends_at timestamptz not null default (now() + interval '90 days'),
    paused boolean not null default false,
    check (ends_at > started_at and ends_at <= started_at + interval '90 days')
);
create table public.usage_samples (
    user_id uuid not null references public.usage_studies(user_id) on delete cascade,
    stream uuid not null,
    day date not null,
    device text not null check (device in ('pc','mobile')),
    revision integer not null check (revision > 0),
    counters jsonb not null check (jsonb_typeof(counters)='array' and jsonb_array_length(counters) between 1 and 128),
    primary key(user_id,stream)
);
alter table public.usage_studies enable row level security;
alter table public.usage_samples enable row level security;
revoke all on public.usage_studies,public.usage_samples from public,anon,authenticated;
grant select on public.usage_studies,public.usage_samples to authenticated;
grant select,insert,update,delete on public.usage_studies,public.usage_samples to service_role;
create policy usage_study_self on public.usage_studies for select to authenticated using (user_id=(select auth.uid()));
create policy usage_sample_self on public.usage_samples for select to authenticated using (user_id=(select auth.uid()));

-- Only the API may submit. It validates the catalog and obtains the account from its bearer token.
create function public.save_usage_sample(p_user uuid,p_stream uuid,p_day date,p_device text,p_revision integer,p_counters jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
    perform 1 from public.usage_studies where user_id=p_user and not paused
        and now() >= started_at and now() < ends_at
        and p_day between (started_at at time zone 'America/Argentina/Buenos_Aires')::date
                      and (now() at time zone 'America/Argentina/Buenos_Aires')::date for share;
    if not found then return false; end if;
    insert into public.usage_samples(user_id,stream,day,device,revision,counters)
        values(p_user,p_stream,p_day,p_device,p_revision,p_counters)
        on conflict(user_id,stream) do update set counters=excluded.counters, revision=excluded.revision
        where usage_samples.revision < excluded.revision and usage_samples.day=excluded.day
        and usage_samples.device=excluded.device;
    return true;
end $$;
revoke all on function public.save_usage_sample(uuid,uuid,date,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.save_usage_sample(uuid,uuid,date,text,integer,jsonb) to service_role;
