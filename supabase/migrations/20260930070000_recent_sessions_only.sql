-- Interim privacy lock (30 Sep 2026): anon/authenticated can read InterAct rows
-- only for sessions that are running now or ended recently. Replaces the
-- using(true) SELECT policies. Insert rules are unchanged (their EXISTS checks
-- only look at active sessions, which stay visible). Realtime obeys RLS.
-- Edge functions use the service key and are not affected.
--
-- Window: 14 days (Andy, 30 Sep 2026), so the teacher app's "view class
-- report" page, which still reads these tables with the anon key, keeps
-- working for two weeks. Tighten by editing the one interval below. The
-- follow-up migration (drop_anon_reads) removes anon reads entirely once the
-- new exe + Pages site read through the edge functions.
-- Idempotent: safe to re-run.

create or replace function public.interact_session_is_recent(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.sessions s
    cross join (select interval '14 days' as win) w  -- the one window constant
    where s.id = p_session_id
      and (
        (s.status = 'active' and s.ended_at is null and s.created_at > now() - w.win)
        or (s.ended_at is not null and s.ended_at > now() - w.win)
      )
  );
$$;

revoke all on function public.interact_session_is_recent(uuid) from public;
grant execute on function public.interact_session_is_recent(uuid) to anon, authenticated, service_role;

-- sessions
drop policy if exists "mvp read sessions" on public.sessions;
drop policy if exists "read recent sessions" on public.sessions;
create policy "read recent sessions" on public.sessions for select
  to anon, authenticated using (public.interact_session_is_recent(id));

-- tables keyed by session_id
do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('captions',        'mvp read captions'),
      ('participants',    'mvp read participants'),
      ('messages',        'mvp read messages'),
      ('screenshots',     'mvp read screenshots'),
      ('questions',       'mvp read questions'),
      ('answers',         'mvp read answers'),
      ('ai_summaries',    'mvp read ai summaries'),
      ('exit_tickets',    'mvp read exit tickets'),
      ('shared_contents', 'public read shared contents'),
      ('session_events',  'public read session events')
    ) as v(tbl, old_policy)
  loop
    execute format('drop policy if exists %I on public.%I', t.old_policy, t.tbl);
    execute format('drop policy if exists %I on public.%I', 'read recent session rows', t.tbl);
    execute format(
      'create policy %I on public.%I for select to anon, authenticated using (public.interact_session_is_recent(session_id))',
      'read recent session rows', t.tbl);
  end loop;
end $$;

-- quizzes / quiz_items keep their "dispatched" rule, plus the recency rule
drop policy if exists "read dispatched quizzes" on public.quizzes;
create policy "read dispatched quizzes" on public.quizzes for select
  to anon, authenticated
  using (
    public.interact_session_is_recent(quizzes.session_id)
    and exists (
      select 1 from public.questions
      where questions.id = quizzes.question_id
        and questions.session_id = quizzes.session_id
    )
  );

drop policy if exists "read dispatched quiz items" on public.quiz_items;
create policy "read dispatched quiz items" on public.quiz_items for select
  to anon, authenticated
  using (
    exists (
      select 1 from public.quizzes
      join public.questions on questions.id = quizzes.question_id
      where quizzes.id = quiz_items.quiz_id
        and public.interact_session_is_recent(quizzes.session_id)
    )
  );
