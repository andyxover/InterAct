-- Step 3 of the privacy rollout. DO NOT APPLY until the new exe (1.2.0) is on
-- every teacher PC and the new Pages site is live: v1.1.5 and the old site
-- read these tables with the anon key and would go blank.
--
-- After this, the browser (anon key) can no longer SELECT any InterAct table
-- or receive its postgres_changes; all reads go through presenter-action /
-- participant-action, and live updates come from the per-session broadcast
-- topics (20260930080000). Student inserts (danmaku, answers, exit tickets)
-- keep their existing INSERT policies; the new clients insert without
-- RETURNING. Both public buckets become private; the edge functions hand out
-- signed URLs. Idempotent. Does not delete any data.

-- 1. No anon/authenticated reads.
do $$
declare
  t text;
  p record;
begin
  foreach t in array array['sessions', 'participants', 'questions', 'answers', 'exit_tickets', 'ai_summaries',
                           'messages', 'captions', 'screenshots', 'shared_contents', 'session_events',
                           'quizzes', 'quiz_items']
  loop
    for p in select policyname from pg_policies
             where schemaname = 'public' and tablename = t and cmd = 'SELECT'
    loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('revoke select on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- captions are written only by the live-caption function (service key).
revoke all on public.captions from anon, authenticated;

-- The INSERT policies' EXISTS checks read sessions/participants/questions as
-- the inserting role. With SELECT revoked those lookups would see nothing, so
-- they go through SECURITY DEFINER helpers instead.
create or replace function public.interact_session_is_active(p_session_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sessions where id = p_session_id and status = 'active');
$$;

create or replace function public.interact_exit_ticket_open(p_session_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sessions
                 where id = p_session_id and status = 'active' and exit_ticket_prompt is not null);
$$;

create or replace function public.interact_participant_matches(p_participant_id uuid, p_session_id uuid, p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.participants
                 where id = p_participant_id and session_id = p_session_id and name = p_name);
$$;

create or replace function public.interact_question_open(p_question_id uuid, p_session_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.questions
                 where id = p_question_id and session_id = p_session_id
                   and status = 'active' and type <> 'custom_quiz');
$$;

revoke all on function public.interact_session_is_active(uuid) from public;
revoke all on function public.interact_exit_ticket_open(uuid) from public;
revoke all on function public.interact_participant_matches(uuid, uuid, text) from public;
revoke all on function public.interact_question_open(uuid, uuid) from public;
grant execute on function public.interact_session_is_active(uuid) to anon, authenticated;
grant execute on function public.interact_exit_ticket_open(uuid) to anon, authenticated;
grant execute on function public.interact_participant_matches(uuid, uuid, text) to anon, authenticated;
grant execute on function public.interact_question_open(uuid, uuid) to anon, authenticated;

drop policy if exists "join active sessions" on public.participants;
create policy "join active sessions" on public.participants for insert
to anon, authenticated
with check (
  public.interact_session_is_active(session_id)
  and char_length(btrim(name)) between 1 and 80
  and char_length(device_id) between 1 and 200
);

drop policy if exists "send messages to active sessions" on public.messages;
create policy "send messages to active sessions" on public.messages for insert
to anon, authenticated
with check (
  public.interact_session_is_active(session_id)
  and public.interact_participant_matches(participant_id, session_id, participant_name)
  and char_length(btrim(content)) between 1 and 180
);

drop policy if exists "answer active questions" on public.answers;
create policy "answer active questions" on public.answers for insert
to anon, authenticated
with check (
  public.interact_session_is_active(session_id)
  and public.interact_question_open(question_id, session_id)
  and public.interact_participant_matches(participant_id, session_id, participant_name)
  and is_correct is null
  and coalesce(char_length(answer_value), 0) <= 500
  and coalesce(char_length(answer_text), 0) <= 1000
  and coalesce(array_length(answer_values, 1), 0) <= 20
  and not exists (
    select 1
    from unnest(coalesce(answer_values, '{}'::text[])) as submitted_value
    where char_length(submitted_value) > 500
  )
);

drop policy if exists "submit exit tickets to active sessions" on public.exit_tickets;
create policy "submit exit tickets to active sessions" on public.exit_tickets for insert
to anon, authenticated
with check (
  public.interact_exit_ticket_open(session_id)
  and public.interact_participant_matches(participant_id, session_id, participant_name)
  and coalesce(char_length(response_text), 0) <= 2000
);

-- 2. No postgres_changes for these tables (the broadcast triggers replace it).
do $$
declare
  t text;
begin
  foreach t in array array['sessions', 'participants', 'questions', 'answers', 'exit_tickets', 'ai_summaries',
                           'messages', 'captions', 'screenshots', 'shared_contents', 'session_events']
  loop
    if exists (select 1 from pg_publication_tables
               where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime drop table public.%I', t);
    end if;
  end loop;
end $$;

-- 3. Private buckets (object URLs now need a signature from the edge functions).
update storage.buckets set public = false
where id in ('interact-screenshots', 'interact-caption-audio');

-- The recent-sessions helper from 20260930070000 is no longer referenced.
drop function if exists public.interact_session_is_recent(uuid);
