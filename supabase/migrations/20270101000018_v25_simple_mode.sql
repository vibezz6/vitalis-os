-- MalexOS v2.5: Global Simple Mode preference synced across Web + macOS app + Menu Bar
-- Strictly additive migration (zero DROP / DELETE).

alter table public.profiles
  add column if not exists simple_mode boolean not null default false;
