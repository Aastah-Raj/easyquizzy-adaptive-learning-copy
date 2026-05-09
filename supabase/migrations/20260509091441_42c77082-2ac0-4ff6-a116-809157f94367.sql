
create table public.ai_generation_cache (
  id uuid primary key default gen_random_uuid(),
  cache_key text not null unique,
  exam_type text not null,
  topic text not null,
  difficulty int not null,
  count int not null,
  model text not null,
  payload jsonb not null,
  hits int not null default 0,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);
alter table public.ai_generation_cache enable row level security;
create policy "agc admin all" on public.ai_generation_cache
  for all to authenticated
  using (has_role(auth.uid(),'admin'))
  with check (has_role(auth.uid(),'admin'));

create table public.generation_jobs (
  id uuid primary key default gen_random_uuid(),
  requested_by uuid not null,
  params jsonb not null,
  status text not null default 'pending',
  cache_hit boolean not null default false,
  inserted_count int not null default 0,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.generation_jobs enable row level security;
create policy "gj admin select" on public.generation_jobs
  for select to authenticated using (has_role(auth.uid(),'admin'));
create policy "gj insert own admin" on public.generation_jobs
  for insert to authenticated with check (has_role(auth.uid(),'admin') and requested_by = auth.uid());
create policy "gj update admin" on public.generation_jobs
  for update to authenticated using (has_role(auth.uid(),'admin'));

create index ai_generation_cache_lookup on public.ai_generation_cache (exam_type, topic, difficulty);
