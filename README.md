# Omah Cukur - Booking Website (Frontend)

Frontend website reservasi untuk Omah Cukur Barbershop.  
Stack: **Vite + Vanilla JS + Supabase** (cocok untuk deploy publik dengan maintenance simpel).

## Fitur
- Landing page 1 halaman (hero, layanan, booking, cek status, lokasi).
- Jam operasional 2 sesi: **10.00-14.00** dan **16.00-22.00** (Jumat tetap bisa booking).
- Daftar layanan & kapster diambil dari Supabase (`services`, `barbers`).
- Form booking memanggil RPC Supabase `create_booking`.
- Cek status booking via RPC `check_booking_status` (butuh kode booking + nomor WhatsApp).

## 1) Yang perlu disiapkan
- Node.js LTS
- Akun Supabase (database/backend)
- Akun GitHub + Vercel/Netlify (untuk hosting publik)

## 2) Setup Supabase (wajib agar booking jalan)
1. Buat project baru di Supabase.
2. Buka **SQL Editor** lalu jalankan file: `supabase-setup.sql` (ada di folder proyek ini).
   - Script ini membuat tabel, RLS, RPC `create_booking`, RPC `check_booking_status`, dan data contoh.
3. Buka **Project Settings > API** dan ambil:
   - Project URL
   - anon/publishable key (**jangan** pakai `service_role` key di frontend)

## 3) Jalankan di lokal
```powershell
npm install
Copy-Item .env.example .env
```

Isi `.env`:
```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY
```

Lalu jalankan:
```powershell
npm run dev
```
Buka URL yang muncul (biasanya `http://localhost:5173`).

## 4) Deploy (agar bisa dipasang di bio TikTok/IG)
### Opsi paling simpel: Vercel
1. Push proyek ini ke GitHub.
2. Di Vercel: **Add New Project** -> import repo.
3. Set environment variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. Deploy. Kamu akan dapat URL publik (contoh `https://...vercel.app`).

## 5) Halaman Admin (Kapi & Abil)
Halaman admin ada di **`/admin.html`** (tidak ditautkan di web publik; bookmark saja di HP admin).

Setup sekali:
1. Jalankan `supabase-admin-setup.sql` di **SQL Editor**.
2. Buat **2 user** di **Supabase > Authentication > Users > Add user**:
   - `kapi@omahcukur.id` + password
   - `abil@omahcukur.id` + password
   - **Centang “Auto Confirm User”** supaya tidak perlu verifikasi email (email ini tidak perlu kotak masuk sungguhan).
3. Buka `/admin.html`, login sekali (session tersimpan), lalu tap **✅ TERIMA** / **❌ TOLAK**.
4. Untuk merapikan riwayat: tiap kartu ada tombol **🗑 Hapus**, dan ada tombol **🗑 Bersihkan riwayat >30 hari** (hanya booking yang bukan `pending`). Fungsi ini tersedia setelah menjalankan ulang `supabase-admin-setup.sql` (aman dijalankan ulang).

Kedua akun bisa mengonfirmasi & menghapus **semua** booking (termasuk booking kapster satunya). Booking yang `pending` memblok slot sampai diterima/ditolak/dihapus. Daftar booking diurutkan dari **yang terbaru dibuat**.

### Notifikasi HP otomatis (Web Push, gratis, walau tab ditutup)
Setup sekali:
1. Jalankan ulang `supabase-admin-setup.sql` (membuat tabel `push_subscriptions`).
2. Di **Vercel → Settings → Environment Variables**, tambahkan:
   - `VITE_VAPID_PUBLIC_KEY` (public key, aman di frontend)
   - `VAPID_PUBLIC_KEY` = sama dengan di atas
   - `VAPID_PRIVATE_KEY` (rahasia, **hanya server**)
   - `VAPID_SUBJECT` = `mailto:omahcukur@omahcukur.id`
   - `SUPABASE_SERVICE_ROLE_KEY` (**hanya server**, jangan pernah di `src/`)
   - `PUSH_WEBHOOK_SECRET` = password bebas untuk mengamankan webhook
3. Di **Supabase → Database → Webhooks → Create webhook**:
   - Table: `public.bookings`, Events: **Insert**
   - Type: HTTP Request, Method: **POST**
   - URL: `https://omah-cukur.vercel.app/api/notify`
   - Header: `x-webhook-secret` = nilai `PUSH_WEBHOOK_SECRET`
4. Di HP Kapi & Abil: buka `/admin.html`, tekan **“Aktifkan notif HP”** lalu izinkan.
   - **Android:** lewat Chrome
   - **iPhone:** Safari → Share → Add to Home Screen → buka dari ikon HP → Aktifkan notif HP

`api/notify.js` berjalan di server Vercel dan memakai `service_role` hanya untuk mengirim push; frontend tetap memakai anon/publishable key saja.

## 6) Sebelum dipakai orang umum (penting)
- Data layanan & kapster sudah diisi sesuai data asli (Kapi & Abil); pengelolaan cukup lewat **Table Editor > services / barbers**.
- Ganti link Google Maps di web (`src/main.js`) dengan lokasi resmi Omah Cukur.
- Media sosial sudah terpasang: IG `@omahcukur_` dan TikTok `@omahcukurbrbrshp_`.
- Pertimbangkan proteksi anti-spam/rate limit untuk endpoint booking kalau mulai ramai.
- Jangan pernah memasukkan `service_role` key ke frontend.

## Catatan teknis
- Frontend mengirim `p_start_at` sebagai ISO timestamp; validasi jam operasional di SQL memakai timezone `Asia/Jakarta`.
- Folder `node_modules` dan file `.env` sudah di-ignore lewat `.gitignore`.
