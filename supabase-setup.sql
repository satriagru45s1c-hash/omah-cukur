-- Omah Cukur - Supabase setup (jalankan di Supabase SQL Editor)
-- Urutan: jalankan seluruh script ini sekali pada project baru.
-- Catatan: sesuaikan data services/barbers di bagian SEED.

create extension if not exists pgcrypto;

-- =========================
-- TABLES
-- =========================
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price integer not null default 0 check (price >= 0),
  duration_minutes integer not null check (duration_minutes > 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.barbers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  booking_code text not null unique,
  customer_id uuid not null references public.customers(id) on delete restrict,
  barber_id uuid not null references public.barbers(id) on delete restrict,
  service_id uuid not null references public.services(id) on delete restrict,
  start_at timestamptz not null,
  end_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled','expired')),
  notes text,
  created_at timestamptz not null default now(),
  constraint bookings_time_order check (end_at > start_at)
);

create index if not exists bookings_barber_start_idx on public.bookings (barber_id, start_at);
create index if not exists bookings_code_idx on public.bookings (booking_code);
create index if not exists bookings_status_idx on public.bookings (status);

-- =========================
-- ROW LEVEL SECURITY
-- =========================
alter table public.customers enable row level security;
alter table public.services enable row level security;
alter table public.barbers enable row level security;
alter table public.bookings enable row level security;

-- Hapus policy lama bila script dijalankan ulang (aman untuk development)
drop policy if exists "Public can read active services" on public.services;
drop policy if exists "Public can read active barbers" on public.barbers;

-- Frontend (anon) boleh membaca layanan & kapster aktif saja.
create policy "Public can read active services"
on public.services for select
to anon, authenticated
using (active = true);

create policy "Public can read active barbers"
on public.barbers for select
to anon, authenticated
using (active = true);

-- TIDAK ada policy SELECT/INSERT langsung untuk customers & bookings.
-- Semua pembuatan/cek booking lewat RPC SECURITY DEFINER di bawah.

-- =========================
-- HELPER: generate booking code
-- =========================
create or replace function public.generate_booking_code()
returns text
language plpgsql
as $$
declare
  chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  result text := 'OC-';
  i int;
begin
  for i in 1..6 loop
    result := result || substr(chars, floor(random() * length(chars) + 1)::int, 1);
  end loop;
  return result;
end;
$$;

-- =========================
-- RPC: create_booking
-- Dipanggil dari frontend: supabase.rpc('create_booking', {...})
-- =========================
create or replace function public.create_booking(
  p_name text,
  p_phone text,
  p_barber_id uuid,
  p_service_id uuid,
  p_start_at timestamptz,
  p_notes text default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_service record;
  v_barber record;
  v_customer_id uuid;
  v_end_at timestamptz;
  v_start_local timestamp;
  v_local_date date;
  v_local_time time;
  v_minutes int;
  v_code text;
  v_conflict boolean;
begin
  -- Normalisasi input
  p_name := trim(coalesce(p_name, ''));
  p_phone := regexp_replace(trim(coalesce(p_phone, '')), '\s+', '', 'g');
  p_notes := nullif(trim(coalesce(p_notes, '')), '');

  if p_name = '' or char_length(p_name) < 2 then
    raise exception 'Nama wajib diisi (min. 2 karakter).';
  end if;
  if p_phone = '' or char_length(p_phone) < 8 then
    raise exception 'Nomor WhatsApp tidak valid.';
  end if;
  if p_barber_id is null or p_service_id is null or p_start_at is null then
    raise exception 'Data booking belum lengkap.';
  end if;

  select * into v_service from public.services where id = p_service_id and active = true;
  if not found then
    raise exception 'Layanan tidak tersedia.';
  end if;

  select * into v_barber from public.barbers where id = p_barber_id and active = true;
  if not found then
    raise exception 'Kapster tidak tersedia.';
  end if;

  if p_start_at < now() + interval '5 minutes' then
    raise exception 'Waktu booking sudah lewat atau terlalu dekat. Pilih waktu lain.';
  end if;

  v_end_at := p_start_at + make_interval(mins => v_service.duration_minutes);

  -- Validasi jam operasional berdasarkan waktu lokal Asia/Jakarta (WIB)
  v_start_local := (p_start_at at time zone 'Asia/Jakarta');
  v_local_date := v_start_local::date;
  v_local_time := v_start_local::time;
  v_minutes := extract(hour from v_local_time)::int * 60 + extract(minute from v_local_time)::int;

  -- Batas 30 hari ke depan
  if v_local_date > ((now() at time zone 'Asia/Jakarta')::date + 30) then
    raise exception 'Booking maksimal 30 hari ke depan.';
  end if;

  -- Sesi pagi 10:00-14:00, sesi sore 16:00-22:00 (akhir = start + durasi harus masuk sesi)
  if not (
    (v_minutes >= 10*60 and (v_minutes + v_service.duration_minutes) <= 14*60)
    or
    (v_minutes >= 16*60 and (v_minutes + v_service.duration_minutes) <= 22*60)
  ) then
    raise exception 'Jam di luar sesi operasional (10:00-14:00 / 16:00-22:00).';
  end if;

  -- Cegah bentrok jadwal untuk kapster yang sama (pending/approved dianggap memblok)
  select exists (
    select 1 from public.bookings b
    where b.barber_id = p_barber_id
      and b.status in ('pending', 'approved')
      and b.start_at < v_end_at
      and b.end_at > p_start_at
  ) into v_conflict;

  if v_conflict then
    raise exception 'Slot sudah terisi untuk kapster ini. Silakan pilih jam/kapster lain.';
  end if;

  -- Simpan customer (sederhana: buat record baru)
  insert into public.customers (name, phone)
  values (p_name, p_phone)
  returning id into v_customer_id;

  -- Generate kode unik
  loop
    v_code := public.generate_booking_code();
    exit when not exists (select 1 from public.bookings where booking_code = v_code);
  end loop;

  insert into public.bookings (booking_code, customer_id, barber_id, service_id, start_at, end_at, status, notes)
  values (v_code, v_customer_id, p_barber_id, p_service_id, p_start_at, v_end_at, 'pending', p_notes);

  return v_code;
end;
$$;

-- =========================
-- RPC: check_booking_status (aman untuk publik)
-- Butuh kode booking + nomor telepon
-- =========================
create or replace function public.check_booking_status(
  p_booking_code text,
  p_phone text
)
returns table (
  booking_code text,
  status text,
  start_at timestamptz,
  service_name text,
  barber_name text,
  customer_name text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := upper(trim(coalesce(p_booking_code, '')));
  v_phone text := regexp_replace(trim(coalesce(p_phone, '')), '\s+', '', 'g');
begin
  if v_code = '' or v_phone = '' then
    raise exception 'Kode booking dan nomor WhatsApp wajib diisi.';
  end if;

  return query
  select
    b.booking_code,
    b.status,
    b.start_at,
    s.name as service_name,
    br.name as barber_name,
    c.name as customer_name
  from public.bookings b
  join public.customers c on c.id = b.customer_id
  join public.services s on s.id = b.service_id
  join public.barbers br on br.id = b.barber_id
  where upper(b.booking_code) = v_code
    and regexp_replace(c.phone, '\s+', '', 'g') = v_phone
  limit 1;
end;
$$;

-- Izin akses baca untuk tabel yang dipakai frontend (RLS tetap membatasi baris yang bisa dibaca)
grant usage on schema public to anon, authenticated;
grant select on table public.services to anon, authenticated;
grant select on table public.barbers to anon, authenticated;

-- Izin eksekusi RPC untuk anon (frontend publik)
grant execute on function public.create_booking(text, text, uuid, uuid, timestamptz, text) to anon, authenticated;
grant execute on function public.check_booking_status(text, text) to anon, authenticated;

-- =========================
-- SEED DATA CONTOH (ganti sesuai data asli Omah Cukur)
-- =========================
insert into public.services (name, price, duration_minutes, active)
values
  ('Haircut', 35000, 45, true),
  ('Haircut + Wash', 45000, 60, true),
  ('Kids Haircut', 30000, 30, true)
on conflict do nothing;

-- Kapster resmi Omah Cukur
insert into public.barbers (name, active)
values
  ('Kapi', true),
  ('Abil', true)
on conflict do nothing;

-- Selesai.
-- Setelah ini: isi .env frontend dengan SUPABASE_URL dan ANON KEY, lalu jalankan web.
