-- PatiRutin — Supabase veritabanı şeması
-- Supabase Dashboard > SQL Editor'a yapıştır ve çalıştır

-- Köpek profilleri tablosu
create table if not exists public.dogs (
  id          uuid default gen_random_uuid() primary key,
  user_id     uuid references auth.users(id) on delete cascade not null unique,
  name        text,
  size        text default 'unknown',
  age_stage   text default 'unknown',
  neutered    text default 'unknown',
  adoption_mode boolean default false,
  created_at  timestamptz default now(),
  updated_at  timestamptz default now()
);

-- Etkinlik kayıtları tablosu
create table if not exists public.events (
  id          uuid primary key,
  user_id     uuid references auth.users(id) on delete cascade not null,
  type        text not null,
  timestamp   timestamptz not null,
  created_at  timestamptz default now()
);

-- İndeksler (hızlı sorgu için)
create index if not exists events_user_id_idx       on public.events(user_id);
create index if not exists events_timestamp_idx     on public.events(timestamp desc);
create index if not exists events_user_timestamp_idx on public.events(user_id, timestamp desc);

-- Row Level Security (RLS) — her kullanıcı sadece kendi verisini görsün
alter table public.dogs   enable row level security;
alter table public.events enable row level security;

-- Köpek profili politikaları
create policy "dogs: kendi profilini gör"   on public.dogs for select using (auth.uid() = user_id);
create policy "dogs: kendi profilini ekle"  on public.dogs for insert with check (auth.uid() = user_id);
create policy "dogs: kendi profilini güncelle" on public.dogs for update using (auth.uid() = user_id);
create policy "dogs: kendi profilini sil"   on public.dogs for delete using (auth.uid() = user_id);

-- Etkinlik politikaları
create policy "events: kendi kayıtlarını gör"   on public.events for select using (auth.uid() = user_id);
create policy "events: kendi kayıtlarını ekle"  on public.events for insert with check (auth.uid() = user_id);
create policy "events: kendi kayıtlarını sil"   on public.events for delete using (auth.uid() = user_id);
