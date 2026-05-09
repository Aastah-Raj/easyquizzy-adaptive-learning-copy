
-- Roles
create type public.app_role as enum ('user', 'premium', 'pro', 'admin', 'institution_admin');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  avatar_url text,
  target_exams text[] default '{}'::text[],
  ui_mode text not null default 'standard' check (ui_mode in ('standard','gamified')),
  onboarded boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  unique(user_id, role)
);

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;

-- has_role security definer (avoids recursive RLS)
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = _user_id and role = _role
  )
$$;

-- updated_at trigger
create or replace function public.tg_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.tg_set_updated_at();

-- Auto profile + default role on signup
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

  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- Profiles policies
create policy "profiles select authenticated"
  on public.profiles for select
  to authenticated
  using (true);

create policy "profiles insert own"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

create policy "profiles update own"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id);

-- Roles policies
create policy "user_roles select own or admin"
  on public.user_roles for select
  to authenticated
  using (auth.uid() = user_id or public.has_role(auth.uid(),'admin'));

create policy "user_roles admin insert"
  on public.user_roles for insert
  to authenticated
  with check (public.has_role(auth.uid(),'admin'));

create policy "user_roles admin delete"
  on public.user_roles for delete
  to authenticated
  using (public.has_role(auth.uid(),'admin'));
