-- Omah Cukur - Admin setup (jalankan di Supabase SQL Editor)
-- Jalankan SETELAH supabase-setup.sql.
-- Tujuan: 2 akun admin (Kapi & Abil) bisa melihat & mengonfirmasi semua booking
-- lewat halaman /admin.html tanpa menyentuh Table Editor.

-- =========================
-- 1. DAFTAR AKUN ADMIN
-- =========================
-- Email di sini harus SAMA PERSIS dengan email akun yang dibuat di
-- Supabase Dashboard > Authentication > Users > Add user (centang "Auto Confirm User").
-- Ganti email di bawah kalau kamu pakai email lain.
create table if not exists public.admin_users (
  email text primary key,
  display_name text not null,
  created_at timestamptz not null default now()
);

alter table public.admin_users enable row level security;

insert into public.admin_users (email, display_name)
values
  ('kapi@omahcukur.id', 'Kapi'),
  ('abil@omahcukur.id', 'Abil')
on conflict (email) do update set display_name = excluded.display_name;

-- =========================
-- 2. KOLOM PENCATAT SIAPA YANG KONFIRMASI
-- =========================
alter table public.bookings
  add column if not exists updated_at timestamptz,
  add column if not exists updated_by text;

-- =========================
-- 3. IZIN BACA UNTUK ADMIN (RLS membatasi hanya email di admin_users)
-- =========================
grant usage on schema public to authenticated;
grant select on table public.bookings to authenticated;
grant select on table public.customers to authenticated;
grant select on table public.admin_users to authenticated;

drop policy if exists "Admin can read own admin record" on public.admin_users;
create policy "Admin can read own admin record"
on public.admin_users for select
to authenticated
using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

drop policy if exists "Admin can read bookings" on public.bookings;
create policy "Admin can read bookings"
on public.bookings for select
to authenticated
using (
  exists (
    select 1 from public.admin_users a
    where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
);

drop policy if exists "Admin can read customers" on public.customers;
create policy "Admin can read customers"
on public.customers for select
to authenticated
using (
  exists (
    select 1 from public.admin_users a
    where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
);

-- =========================
-- 4. RPC: ubah status booking (hanya admin)
-- =========================
-- Publik (anon) TIDAK diberi izin eksekusi ini.
create or replace function public.set_booking_status(
  p_booking_code text,
  p_status text
)
returns table (
  booking_code text,
  status text,
  updated_by text,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_code text := upper(trim(coalesce(p_booking_code, '')));
  v_status text := lower(trim(coalesce(p_status, '')));
begin
  if v_email = '' or not exists (
    select 1 from public.admin_users where lower(email) = v_email
  ) then
    raise exception 'Akses ditolak: akun ini bukan admin.';
  end if;

  if v_status not in ('approved', 'rejected', 'cancelled') then
    raise exception 'Status tidak valid.';
  end if;

  return query
  update public.bookings b
  set status = v_status,
      updated_at = now(),
      updated_by = v_email
  where upper(b.booking_code) = v_code
  returning b.booking_code, b.status, b.updated_by, b.updated_at;
end;
$$;

revoke execute on function public.set_booking_status(text, text) from public, anon;
grant execute on function public.set_booking_status(text, text) to authenticated;

-- =========================
-- 5. RPC: hapus booking (hanya admin)
-- =========================
-- Dipakai untuk membersihkan riwayat booking yang sudah selesai/ditolak.
-- Menghapus booking juga membebaskan slot kapster pada jam tersebut.
create or replace function public.delete_booking(
  p_booking_code text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_code text := upper(trim(coalesce(p_booking_code, '')));
  v_customer_id uuid;
begin
  if v_email = '' or not exists (
    select 1 from public.admin_users where lower(email) = v_email
  ) then
    raise exception 'Akses ditolak: akun ini bukan admin.';
  end if;

  select customer_id into v_customer_id
  from public.bookings
  where upper(booking_code) = v_code;

  if not found then
    return false;
  end if;

  delete from public.bookings where upper(booking_code) = v_code;

  -- Bersihkan data customer kalau tidak dipakai booking lain
  delete from public.customers c
  where c.id = v_customer_id
    and not exists (select 1 from public.bookings b where b.customer_id = c.id);

  return true;
end;
$$;

revoke execute on function public.delete_booking(text) from public, anon;
grant execute on function public.delete_booking(text) to authenticated;

-- =========================
-- 6. RPC: bersihkan riwayat lama sekaligus (hanya admin)
-- =========================
-- Hanya menghapus booking non-pending yang dibuat lebih dari N hari lalu.
create or replace function public.delete_old_bookings(
  p_older_than_days int default 30
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_days int := greatest(coalesce(p_older_than_days, 30), 1);
  v_deleted int;
begin
  if v_email = '' or not exists (
    select 1 from public.admin_users where lower(email) = v_email
  ) then
    raise exception 'Akses ditolak: akun ini bukan admin.';
  end if;

  with removed as (
    delete from public.bookings
    where status <> 'pending'
      and created_at < now() - make_interval(days => v_days)
    returning customer_id
  )
  select count(*) into v_deleted from removed;

  delete from public.customers c
  where not exists (select 1 from public.bookings b where b.customer_id = c.id);

  return v_deleted;
end;
$$;

revoke execute on function public.delete_old_bookings(int) from public, anon;
grant execute on function public.delete_old_bookings(int) to authenticated;

-- =========================
-- 7. TABEL SUBSCRIPSI NOTIF HP (Web Push gratis)
-- =========================
-- Berisi endpoint HP Kapi & Abil yang sudah mengaktifkan notifikasi.
-- Publik TIDAK bisa membaca tabel ini. Fungsi server /api/notify memakai
-- service_role (hanya di Vercel, bukan di frontend) untuk mengirim push.
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  email text not null,
  created_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;

grant select, insert, delete on table public.push_subscriptions to authenticated;

drop policy if exists "Admin can manage own push subscription" on public.push_subscriptions;
create policy "Admin can manage own push subscription"
on public.push_subscriptions for all
to authenticated
using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')))
with check (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

-- Selesai.
-- Selanjutnya: buat 2 user di Authentication > Users dengan email di atas,
-- centang "Auto Confirm User", lalu buka /admin.html.
