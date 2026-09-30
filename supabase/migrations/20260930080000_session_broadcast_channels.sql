-- Step 1 of the privacy rollout (30 Sep 2026). Additive and safe for the
-- v1.1.5 exe and the current Pages site: nothing they use changes.
--
-- The new clients stop reading tables with the anon key and stop using
-- postgres_changes (which only delivers rows the anon role may SELECT).
-- Instead, a trigger on each classroom table broadcasts every change to two
-- per-session Realtime topics whose names are random and handed out only by
-- the edge functions after checking a key:
--   interact-t:<presenter_topic>   the teacher's windows; full rows
--   interact-s:<participant_topic> the students; ids only, except captions
--                                  and session events, which they display
-- Clients react to a ping by re-reading through presenter-action /
-- participant-action. Idempotent: safe to re-run.

create table if not exists public.session_channels (
  session_id uuid primary key references public.sessions(id) on delete cascade,
  presenter_topic uuid not null default gen_random_uuid(),
  participant_topic uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);
alter table public.session_channels enable row level security;
revoke all on public.session_channels from anon, authenticated;

insert into public.session_channels (session_id)
select id from public.sessions
on conflict (session_id) do nothing;

create or replace function public.interact_create_session_channel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.session_channels (session_id) values (new.id)
  on conflict (session_id) do nothing;
  return null;
end;
$$;

drop trigger if exists a_interact_session_channel on public.sessions;
create trigger a_interact_session_channel
  after insert on public.sessions
  for each row execute function public.interact_create_session_channel();

create or replace function public.interact_broadcast_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  rec jsonb;
  sid uuid;
  topics record;
  meta jsonb;
begin
  if tg_op = 'DELETE' then rec := to_jsonb(old); else rec := to_jsonb(new); end if;
  sid := case when tg_table_name = 'sessions' then (rec->>'id')::uuid else (rec->>'session_id')::uuid end;
  select presenter_topic, participant_topic into topics
    from public.session_channels where session_id = sid;
  if not found then return null; end if;

  meta := jsonb_build_object(
    'table', tg_table_name,
    'type', tg_op,
    'id', rec->'id',
    'session_id', sid,
    'participant_id', rec->'participant_id',
    'question_id', rec->'question_id'
  );

  perform realtime.send(meta || jsonb_build_object('record', rec), 'db', 'interact-t:' || topics.presenter_topic, false);

  -- Students never receive danmaku rows (names in anonymous mode) and get
  -- only ids for everything except what they display live.
  if tg_table_name <> 'messages' then
    perform realtime.send(
      meta || case when tg_table_name in ('captions', 'session_events') then jsonb_build_object('record', rec) else '{}'::jsonb end,
      'db', 'interact-s:' || topics.participant_topic, false);
  end if;
  return null;
exception when others then
  -- A broadcast must never block the classroom write itself.
  return null;
end;
$$;

revoke all on function public.interact_broadcast_change() from public, anon, authenticated;
revoke all on function public.interact_create_session_channel() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['sessions', 'participants', 'questions', 'answers', 'exit_tickets', 'ai_summaries',
                           'messages', 'captions', 'screenshots', 'shared_contents', 'session_events']
  loop
    execute format('drop trigger if exists z_interact_broadcast on public.%I', t);
    execute format(
      'create trigger z_interact_broadcast after insert or update or delete on public.%I
         for each row execute function public.interact_broadcast_change()', t);
  end loop;
end $$;
