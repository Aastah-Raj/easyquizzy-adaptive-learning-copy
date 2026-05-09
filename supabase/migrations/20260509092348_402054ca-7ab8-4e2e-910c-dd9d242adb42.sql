
create table public.match_rooms (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'waiting',
  topic text not null,
  difficulty int not null default 3,
  question_ids uuid[] not null default '{}',
  num_questions int not null default 5,
  host_id uuid not null,
  opponent_id uuid,
  host_score int not null default 0,
  opponent_score int not null default 0,
  host_answers jsonb not null default '[]'::jsonb,
  opponent_answers jsonb not null default '[]'::jsonb,
  current_idx int not null default 0,
  winner_id uuid,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.match_rooms enable row level security;

create policy "mr select waiting or participant" on public.match_rooms
  for select to authenticated using (
    status = 'waiting' or auth.uid() = host_id or auth.uid() = opponent_id
  );
create policy "mr insert host" on public.match_rooms
  for insert to authenticated with check (auth.uid() = host_id);
create policy "mr update participant" on public.match_rooms
  for update to authenticated using (auth.uid() = host_id or auth.uid() = opponent_id);

create index match_rooms_waiting_idx on public.match_rooms(status, topic, difficulty);

alter publication supabase_realtime add table public.match_rooms;
alter table public.match_rooms replica identity full;
