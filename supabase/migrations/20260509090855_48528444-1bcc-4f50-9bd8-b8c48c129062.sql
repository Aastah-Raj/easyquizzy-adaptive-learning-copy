
-- Question bank
create table public.question_bank (
  id uuid primary key default gen_random_uuid(),
  exam_type text not null default 'general',
  topic text not null,
  subtopic text,
  skill text,
  bloom_level text default 'understand',
  difficulty int not null check (difficulty between 1 and 5),
  question text not null,
  options jsonb not null,
  correct_index int not null check (correct_index between 0 and 3),
  explanation text,
  irt_a numeric not null default 1.0,
  irt_b numeric not null default 0.0,
  irt_c numeric not null default 0.25,
  source text default 'curated',
  approved boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_qb_lookup on public.question_bank (exam_type, topic, difficulty) where approved;
create index idx_qb_irt_b  on public.question_bank (irt_b) where approved;

create trigger qb_set_updated_at
before update on public.question_bank
for each row execute function public.tg_set_updated_at();

alter table public.question_bank enable row level security;

create policy "qb select approved authenticated"
  on public.question_bank for select
  to authenticated
  using (approved = true or public.has_role(auth.uid(),'admin'));

create policy "qb admin insert"
  on public.question_bank for insert
  to authenticated
  with check (public.has_role(auth.uid(),'admin'));

create policy "qb admin update"
  on public.question_bank for update
  to authenticated
  using (public.has_role(auth.uid(),'admin'));

create policy "qb admin delete"
  on public.question_bank for delete
  to authenticated
  using (public.has_role(auth.uid(),'admin'));

-- Exam attempts
create table public.exam_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exam_type text not null default 'general',
  topic text,
  num_questions int not null,
  duration_seconds int not null default 1800,
  status text not null default 'in_progress' check (status in ('in_progress','submitted','abandoned')),
  score int not null default 0,
  total int not null default 0,
  correct_count int not null default 0,
  accuracy numeric not null default 0,
  avg_time_ms int not null default 0,
  theta numeric not null default 0,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_attempts_user on public.exam_attempts (user_id, created_at desc);

create trigger attempts_set_updated_at
before update on public.exam_attempts
for each row execute function public.tg_set_updated_at();

alter table public.exam_attempts enable row level security;

create policy "attempts select own"
  on public.exam_attempts for select to authenticated
  using (auth.uid() = user_id);

create policy "attempts insert own"
  on public.exam_attempts for insert to authenticated
  with check (auth.uid() = user_id);

create policy "attempts update own"
  on public.exam_attempts for update to authenticated
  using (auth.uid() = user_id);

-- Responses
create table public.responses (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.exam_attempts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  question_id uuid not null references public.question_bank(id),
  selected_index int,
  is_correct boolean not null default false,
  time_ms int not null default 0,
  difficulty int not null,
  created_at timestamptz not null default now()
);

create index idx_responses_attempt on public.responses (attempt_id);
create index idx_responses_user on public.responses (user_id, created_at desc);

alter table public.responses enable row level security;

create policy "responses select own"
  on public.responses for select to authenticated
  using (auth.uid() = user_id);

create policy "responses insert own"
  on public.responses for insert to authenticated
  with check (auth.uid() = user_id);

-- User skill profile
create table public.user_skill_profile (
  user_id uuid primary key references auth.users(id) on delete cascade,
  theta numeric not null default 0,
  attempts int not null default 0,
  accuracy numeric not null default 0,
  topic_mastery jsonb not null default '{}'::jsonb,
  bandit_state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create trigger usp_set_updated_at
before update on public.user_skill_profile
for each row execute function public.tg_set_updated_at();

alter table public.user_skill_profile enable row level security;

create policy "usp select own"
  on public.user_skill_profile for select to authenticated
  using (auth.uid() = user_id);

create policy "usp insert own"
  on public.user_skill_profile for insert to authenticated
  with check (auth.uid() = user_id);

create policy "usp update own"
  on public.user_skill_profile for update to authenticated
  using (auth.uid() = user_id);

-- Update handle_new_user to also seed skill profile
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'display_name', new.raw_user_meta_data->>'name', split_part(new.email,'@',1)),
    new.raw_user_meta_data->>'avatar_url'
  )
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, 'user')
  on conflict do nothing;

  insert into public.user_skill_profile (user_id)
  values (new.id)
  on conflict do nothing;

  return new;
end $$;
