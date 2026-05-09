-- Daily GK pipeline tables

create table if not exists public.gk_articles (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  url text unique,
  title text not null,
  summary text,
  category text not null default 'national',
  published_at timestamptz,
  content_hash text unique,
  created_at timestamptz not null default now()
);

alter table public.gk_articles enable row level security;
create policy "gk_articles read all" on public.gk_articles for select to authenticated using (true);
create policy "gk_articles admin write" on public.gk_articles for all to authenticated
  using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));

create table if not exists public.gk_questions (
  id uuid primary key default gen_random_uuid(),
  article_id uuid references public.gk_articles(id) on delete cascade,
  category text not null default 'national',
  question text not null,
  options jsonb not null,
  correct_index int not null,
  explanation text,
  difficulty int not null default 2,
  approved boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.gk_questions enable row level security;
create policy "gk_q read approved" on public.gk_questions for select to authenticated
  using (approved = true or public.has_role(auth.uid(),'admin'));
create policy "gk_q admin write" on public.gk_questions for all to authenticated
  using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));

create table if not exists public.daily_gk_sets (
  id uuid primary key default gen_random_uuid(),
  set_date date not null unique,
  question_ids uuid[] not null default '{}',
  brief text,
  categories text[] not null default '{}',
  created_at timestamptz not null default now()
);

alter table public.daily_gk_sets enable row level security;
create policy "daily_gk read all" on public.daily_gk_sets for select to authenticated using (true);
create policy "daily_gk admin write" on public.daily_gk_sets for all to authenticated
  using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));

-- Track which user has done which daily set
create table if not exists public.gk_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  set_id uuid not null references public.daily_gk_sets(id) on delete cascade,
  score int not null default 0,
  total int not null default 0,
  answers jsonb not null default '[]',
  completed_at timestamptz not null default now(),
  unique (user_id, set_id)
);

alter table public.gk_attempts enable row level security;
create policy "gk_att select own" on public.gk_attempts for select to authenticated using (auth.uid() = user_id);
create policy "gk_att insert own" on public.gk_attempts for insert to authenticated with check (auth.uid() = user_id);

create index if not exists idx_gk_articles_pub on public.gk_articles(published_at desc);
create index if not exists idx_gk_questions_cat on public.gk_questions(category);
