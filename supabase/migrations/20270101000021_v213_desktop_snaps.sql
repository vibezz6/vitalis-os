-- MalexOS v2.13: Visual Day History & In-App Screenshots (desktop_snaps + private Storage bucket)

create table if not exists public.desktop_snaps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_date date not null,
  captured_at timestamptz not null default now(),
  source_app text not null default 'Mac',
  domain text,
  note text not null default '',
  ocr_excerpt text,
  destination text not null default 'journal',
  storage_path text not null,
  mime_type text not null default 'image/jpeg',
  width integer not null default 0,
  height integer not null default 0,
  byte_size integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint desktop_snaps_destination_check check (
    destination in ('journal', 'vault', 'task', 'scratchpad', 'localOnly', 'web')
  ),
  constraint desktop_snaps_mime_check check (
    mime_type in ('image/jpeg', 'image/png', 'image/webp')
  ),
  constraint desktop_snaps_dims_check check (
    width >= 0 and height >= 0 and byte_size >= 0 and byte_size <= 5242880
  )
);

alter table public.desktop_snaps enable row level security;

create index if not exists idx_desktop_snaps_user_day
  on public.desktop_snaps (user_id, day_date desc, captured_at desc);

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'desktop_snaps' and policyname = 'desktop_snaps_select_own'
  ) then
    create policy desktop_snaps_select_own
      on public.desktop_snaps
      for select
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'desktop_snaps' and policyname = 'desktop_snaps_insert_own'
  ) then
    create policy desktop_snaps_insert_own
      on public.desktop_snaps
      for insert
      to authenticated
      with check ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'desktop_snaps' and policyname = 'desktop_snaps_update_own'
  ) then
    create policy desktop_snaps_update_own
      on public.desktop_snaps
      for update
      to authenticated
      using ((select auth.uid()) = user_id)
      with check ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'desktop_snaps' and policyname = 'desktop_snaps_delete_own'
  ) then
    create policy desktop_snaps_delete_own
      on public.desktop_snaps
      for delete
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;
end $$;

-- Private per-user Storage bucket for synced screenshots (never public)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'desktop-snaps',
  'desktop-snaps',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'desktop_snaps_storage_select_own'
  ) then
    create policy desktop_snaps_storage_select_own
      on storage.objects
      for select
      to authenticated
      using (
        bucket_id = 'desktop-snaps'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'desktop_snaps_storage_insert_own'
  ) then
    create policy desktop_snaps_storage_insert_own
      on storage.objects
      for insert
      to authenticated
      with check (
        bucket_id = 'desktop-snaps'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'desktop_snaps_storage_update_own'
  ) then
    create policy desktop_snaps_storage_update_own
      on storage.objects
      for update
      to authenticated
      using (
        bucket_id = 'desktop-snaps'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      )
      with check (
        bucket_id = 'desktop-snaps'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'desktop_snaps_storage_delete_own'
  ) then
    create policy desktop_snaps_storage_delete_own
      on storage.objects
      for delete
      to authenticated
      using (
        bucket_id = 'desktop-snaps'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );
  end if;
end $$;
