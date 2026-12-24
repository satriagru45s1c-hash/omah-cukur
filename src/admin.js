import "./admin.css";
import { supabase, isConfigured } from "./supabase.js";

const root = document.querySelector("#admin-app");
const PUBLIC_URL = "https://omah-cukur.vercel.app";
const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY || "";

const state = {
  session: null,
  adminName: "",
  bookings: [],
  filter: "pending",
  loading: false,
  busyCode: "",
  message: "",
  lastPendingCount: null,
  hasLoadedOnce: false,
  audioCtx: null,
  swRegistration: null,
  pushReady: false
};

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return null;
  if (state.swRegistration) return state.swRegistration;
  try {
    state.swRegistration = await navigator.serviceWorker.register("/sw.js");
    return state.swRegistration;
  } catch (err) {
    console.error("Service worker gagal:", err);
    return null;
  }
}

async function refreshPushState() {
  const reg = await registerServiceWorker();
  if (!reg || !("PushManager" in window)) {
    state.pushReady = false;
    return;
  }
  try {
    const sub = await reg.pushManager.getSubscription();
    state.pushReady = Boolean(sub) && "Notification" in window && Notification.permission === "granted";
  } catch (_) {
    state.pushReady = false;
  }
}

async function subscribePush() {
  if (!("Notification" in window)) {
    state.message = "Browser ini belum mendukung notifikasi. Di iPhone: Safari → Share → Add to Home Screen, lalu buka dari ikon HP. Di Android: buka lewat Chrome.";
    render();
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") {
    state.message = "Izin notifikasi ditolak browser. Aktifkan lagi lewat ikon gembok/site settings ya.";
    render();
    return;
  }
  if (!VAPID_PUBLIC_KEY) {
    state.message = "Kunci notif HP belum terisi di Vercel (VITE_VAPID_PUBLIC_KEY).";
    render();
    return;
  }
  const reg = await registerServiceWorker();
  if (!reg) {
    state.message = "Service worker gagal didaftarkan. Coba buka ulang halaman admin.";
    render();
    return;
  }
  try {
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
      });
    }
    const json = sub.toJSON();
    const { error } = await supabase.from("push_subscriptions").upsert(
      [{
        endpoint: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
        email: state.session.user?.email || ""
      }],
      { onConflict: "endpoint" }
    );
    if (error) throw error;
    state.pushReady = true;
    try {
      await reg.showNotification("🔔 Notif Omah Cukur aktif", {
        body: "Booking baru tetap muncul di HP walau tab admin ditutup.",
        icon: "/icon-192.png",
        badge: "/icon-192.png"
      });
    } catch (_) {}
    state.message = "✅ Notifikasi HP AKTIF! Tab admin boleh ditutup, booking baru tetap muncul di HP.";
  } catch (err) {
    console.error(err);
    state.message = "Gagal mengaktifkan notif: " + (err.message || "coba lagi");
  }
  render();
}

function beep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!state.audioCtx) state.audioCtx = new AudioCtx();
    if (state.audioCtx.state === "suspended") state.audioCtx.resume();
    const now = state.audioCtx.currentTime;
    [0, 0.22].forEach((offset) => {
      const osc = state.audioCtx.createOscillator();
      const gain = state.audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.18, now + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.18);
      osc.connect(gain).connect(state.audioCtx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.2);
    });
  } catch (_) {
    // Audio bisa diblokir browser; abaikan.
  }
}

function notifyNewBooking(count, latest) {
  beep();
  document.title = `(${count}) Admin - Omah Cukur`;
  const who = latest?.customer?.name ? ` dari ${latest.customer.name}` : "";
  const when = latest?.start_at ? ` • ${formatWhen(latest.start_at)}` : "";
  state.message = `🔔 Booking baru${who}${when}!`;

  if ("Notification" in window && Notification.permission === "granted") {
    try {
      new Notification("Booking baru Omah Cukur", {
        body: `${count} menunggu konfirmasi${who}${when}`,
        tag: "omah-cukur-booking"
      });
    } catch (_) {}
  }
}

const statusLabel = {
  pending: "MENUNGGU",
  approved: "DISETUJUI",
  rejected: "DITOLAK",
  cancelled: "DIBATALKAN",
  expired: "KEDALUWARSA"
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function waLink(phone, text = "") {
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (!digits) return "#";
  let normalized = digits;
  if (normalized.startsWith("0")) normalized = "62" + normalized.slice(1);
  else if (normalized.startsWith("8")) normalized = "62" + normalized;
  return `https://wa.me/${normalized}${text ? "?text=" + encodeURIComponent(text) : ""}`;
}

function waTemplate(b) {
  const name = (b.customer?.name || "Pelanggan").trim();
  const code = b.booking_code || "";
  const service = b.service?.name || "-";
  const barber = b.barber?.name || "-";
  const when = formatWhen(b.start_at);
  const detail = `Kode: ${code}\nLayanan: ${service}\nKapster: ${barber}\nWaktu: ${when} WIB`;

  if (b.status === "approved") {
    return `Halo ${name} 👋\n\nBooking kamu di Omah Cukur SUDAH DISETUJUI ✅\n\n${detail}\n\nSampai jumpa di Omah Cukur! Kalau perlu ubah jadwal, balas pesan ini ya 🙏`;
  }
  if (b.status === "rejected") {
    return `Halo ${name}, maaf ya 🙏\n\nPermintaan booking kamu belum bisa kami terima.\n\n${detail}\n\nKamu bisa booking ulang pilih jam/kapster lain di:\n${PUBLIC_URL}\n\nTerima kasih sudah menghubungi Omah Cukur 🙏`;
  }
  if (b.status === "cancelled" || b.status === "expired") {
    return `Halo ${name}, booking kamu di Omah Cukur dibatalkan / kedaluwarsa 🙏\n\n${detail}\n\nKalau masih mau cuti, silakan booking ulang di:\n${PUBLIC_URL}\n\nTerima kasih ya 🙏`;
  }
  return `Halo ${name}, kami dari Omah Cukur 🙏\n\nPermintaan booking kamu sedang kami cek ya:\n\n${detail}\n\nKami kabari lagi setelah dikonfirmasi. Terima kasih!`;
}

function waButtonLabel(status) {
  if (status === "approved") return "Kirim WA: Booking Diterima ✅ ↗";
  if (status === "rejected") return "Kirim WA: Booking Ditolak ❌ ↗";
  if (status === "cancelled" || status === "expired") return "Kirim WA: Booking Dibatalkan ↗";
  return "Kirim WA: Menunggu Konfirmasi ↗";
}

function formatWhen(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).replace(/\./g, ":");
}

function money(value) {
  return value > 0
    ? new Intl.NumberFormat("id-ID", {
        style: "currency",
        currency: "IDR",
        maximumFractionDigits: 0
      }).format(value)
    : "Harga menyesuaikan";
}

function render() {
  if (!isConfigured) {
    root.innerHTML = `
      <div class="admin-wrap">
        <div class="admin-card">
          <h1>Belum terkonfigurasi</h1>
          <p>Isi <code>VITE_SUPABASE_URL</code> dan <code>VITE_SUPABASE_ANON_KEY</code> di file <code>.env</code>, lalu restart dev server.</p>
        </div>
      </div>`;
    return;
  }

  if (!state.session) {
    root.innerHTML = `
      <div class="admin-wrap">
        <header class="admin-top"><span class="brand-mark">OC</span><span>ADMIN OMAH CUKUR</span></header>
        <div class="admin-card login-card">
          <p class="eyebrow">KHUSUS KAPI & ABIL</p>
          <h1>Masuk Admin</h1>
          <p class="sub">Login sekali saja di HP ini. Nanti langsung masuk terus.</p>
          <form id="login-form">
            <label>Email<input type="email" name="email" autocomplete="username" placeholder="kapi@omahcukur.id" required /></label>
            <label>Password<input type="password" name="password" autocomplete="current-password" placeholder="Password admin" required /></label>
            <button class="btn btn-primary" type="submit">MASUK</button>
            <p class="feedback ${state.message ? "error" : ""}" id="login-feedback">${escapeHtml(state.message)}</p>
          </form>
          <a class="back-link" href="/">&#8592; Kembali ke web pelanggan</a>
        </div>
      </div>`;
    bindLogin();
    return;
  }

  const pending = state.bookings.filter((b) => b.status === "pending");
  const approved = state.bookings.filter((b) => b.status === "approved");
  const visible = state.filter === "pending"
    ? pending
    : state.filter === "approved"
      ? approved
      : state.bookings;

  const tabs = [
    { key: "pending", label: `Menunggu (${pending.length})` },
    { key: "approved", label: `Disetujui (${approved.length})` },
    { key: "all", label: `Semua (${state.bookings.length})` }
  ];

  const notifSupported = "Notification" in window;
  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const notifLabel = state.pushReady
    ? "🔔 Notif HP aktif"
    : notifSupported
      ? "🔔 Aktifkan notif HP"
      : "ℹ️ Cara notif HP";
  const showNotifHint = !notifSupported || (isIOS && !isStandalone);

  root.innerHTML = `
    <div class="admin-wrap">
      <header class="admin-top">
        <span class="brand-mark">OC</span>
        <span>ADMIN OMAH CUKUR</span>
        <button class="btn-ghost" id="logout-btn" type="button">KELUAR</button>
      </header>

      <div class="admin-head">
        <div>
          <p class="eyebrow">HALO, ${escapeHtml(state.adminName || "ADMIN")}</p>
          <h1>Daftar Booking</h1>
        </div>
        <div class="head-actions">
          <button class="btn-ghost" id="notif-btn" type="button">${notifLabel}</button>
          <button class="btn-ghost" id="refresh-btn" type="button">Muat ulang</button>
        </div>
      </div>

      ${showNotifHint ? `
        <p class="notif-hint">${isIOS
          ? "Di iPhone: tekan <b>Share → Add to Home Screen</b>, lalu buka admin dari ikon di layar utama dan tekan <b>“Aktifkan notif HP”</b>."
          : "Buka <b>admin.html</b> lewat aplikasi <b>Chrome</b> (bukan browser dalam IG/TikTok/WA), lalu tekan <b>“Aktifkan notif HP”</b>."}</p>
      ` : ""}

      <div class="tabs">
        ${tabs.map((t) => `
          <button class="tab ${state.filter === t.key ? "active" : ""}" data-filter="${t.key}" type="button">${t.label}</button>
        `).join("")}
        <button class="tab tab-danger" id="clean-btn" type="button">🗑 Bersihkan riwayat &gt;30 hari</button>
      </div>

      ${state.message ? `<p class="banner ${state.message.startsWith("✅") ? "ok" : "err"}">${escapeHtml(state.message)}</p>` : ""}
      ${state.loading ? `<p class="empty">Memuat booking...</p>` : ""}

      ${!state.loading && !visible.length ? `
        <div class="admin-card empty-card">
          <p>${state.filter === "pending" ? "Tidak ada booking yang menunggu konfirmasi." : "Belum ada booking di kategori ini."}</p>
          <small>Booking baru akan muncul otomatis di sini.</small>
        </div>` : ""}

      <div class="booking-list">
        ${visible.map((b) => {
          const customer = b.customer || {};
          const service = b.service || {};
          const barber = b.barber || {};
          const isBusy = state.busyCode === b.booking_code;
          return `
            <article class="booking-card status-${escapeHtml(b.status)}">
              <div class="card-top">
                <span class="code">${escapeHtml(b.booking_code)}</span>
                <div class="card-top-right">
                  <span class="badge badge-${escapeHtml(b.status)}">${statusLabel[b.status] || escapeHtml(b.status)}</span>
                  <button class="del-btn" data-delete="${escapeHtml(b.booking_code)}" type="button" ${isBusy ? "disabled" : ""}>🗑 Hapus</button>
                </div>
              </div>
              <h2>${escapeHtml(customer.name || "Pelanggan")}</h2>
              <p class="when">${escapeHtml(formatWhen(b.start_at))} &ndash; ${escapeHtml(formatWhen(b.end_at))}</p>
              <dl class="details">
                <div><dt>Layanan</dt><dd>${escapeHtml(service.name || "-")} (${escapeHtml(money(service.price))})</dd></div>
                <div><dt>Kapster</dt><dd>${escapeHtml(barber.name || "-")}</dd></div>
                <div><dt>WhatsApp</dt><dd><a href="${waLink(customer.phone)}" target="_blank" rel="noreferrer">${escapeHtml(customer.phone || "-")} &#8599;</a></dd></div>
                ${b.notes ? `<div><dt>Catatan</dt><dd>${escapeHtml(b.notes)}</dd></div>` : ""}
                ${b.created_at ? `<div><dt>Dipesan</dt><dd>${escapeHtml(formatWhen(b.created_at))}</dd></div>` : ""}
                ${b.updated_by ? `<div><dt>Diproses</dt><dd>${escapeHtml(b.updated_by)}${b.updated_at ? " / " + escapeHtml(formatWhen(b.updated_at)) : ""}</dd></div>` : ""}
              </dl>
              ${b.status === "pending" ? `
                <div class="actions">
                  <button class="btn btn-accept" data-code="${escapeHtml(b.booking_code)}" data-status="approved" type="button" ${isBusy ? "disabled" : ""}>${isBusy ? "MEMPROSES..." : "✅ TERIMA"}</button>
                  <button class="btn btn-reject" data-code="${escapeHtml(b.booking_code)}" data-status="rejected" type="button" ${isBusy ? "disabled" : ""}>❌ TOLAK</button>
                </div>` : ""}
              <a class="wa-btn" href="${waLink(customer.phone, waTemplate(b))}" target="_blank" rel="noreferrer" title="Pesan otomatis siap dikirim, tinggal tekan Kirim di WhatsApp">${waButtonLabel(b.status)}</a>
            </article>`;
        }).join("")}
      </div>
      <p class="footnote">Otomatis muat ulang tiap 30 detik &middot; <a href="/">Web pelanggan</a></p>
    </div>`;

  bindDashboard();
}

function bindLogin() {
  document.querySelector("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const button = e.currentTarget.querySelector("button");
    button.disabled = true;
    button.textContent = "MASUK...";
    state.message = "";
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: String(form.get("email") || "").trim(),
        password: String(form.get("password") || "")
      });
      if (error) throw error;
      // onAuthStateChange akan memuat sesi & booking otomatis
    } catch (err) {
      state.message = err.message || "Gagal masuk. Cek email & password.";
      render();
    }
  });
}

function bindDashboard() {
  document.querySelector("#logout-btn").addEventListener("click", async () => {
    await supabase.auth.signOut();
    state.session = null;
    state.bookings = [];
    state.message = "";
    state.lastPendingCount = null;
    state.hasLoadedOnce = false;
    document.title = "Admin - Omah Cukur";
    render();
  });

  document.querySelector("#refresh-btn").addEventListener("click", loadBookings);

  const notifBtn = document.querySelector("#notif-btn");
  if (notifBtn) {
    notifBtn.addEventListener("click", subscribePush);
  }

  const cleanBtn = document.querySelector("#clean-btn");
  if (cleanBtn) {
    cleanBtn.addEventListener("click", async () => {
      if (!window.confirm("Hapus semua booking yang sudah selesai/ditolak & lebih dari 30 hari lalu? Booking yang masih MENUNGGU tidak ikut terhapus.")) return;
      cleanBtn.disabled = true;
      try {
        const { data, error } = await supabase.rpc("delete_old_bookings", { p_older_than_days: 30 });
        if (error) throw error;
        state.message = `✅ ${data || 0} booking lama dihapus.`;
        await loadBookings(false);
      } catch (err) {
        console.error(err);
        state.message = "Gagal membersihkan: " + (err.message || "coba lagi");
        render();
      } finally {
        cleanBtn.disabled = false;
      }
    });
  }

  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filter = btn.dataset.filter;
      render();
    });
  });

  document.querySelectorAll("[data-status]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const code = btn.dataset.code;
      const status = btn.dataset.status;
      state.busyCode = code;
      state.message = "";
      render();
      try {
        const { error } = await supabase.rpc("set_booking_status", {
          p_booking_code: code,
          p_status: status
        });
        if (error) throw error;
        state.message = status === "approved"
          ? `✅ ${code} DISETUJUI`
          : `❌ ${code} DITOLAK`;
        await loadBookings(false);
      } catch (err) {
        console.error(err);
        state.message = "Gagal: " + (err.message || "coba lagi");
        render();
      } finally {
        state.busyCode = "";
      }
    });
  });

  document.querySelectorAll("[data-delete]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const code = btn.dataset.delete;
      const card = btn.closest(".booking-card");
      const name = card?.querySelector("h2")?.textContent || "pelanggan";
      if (!window.confirm(`Hapus booking ${code} (${name})? Data ini tidak bisa dikembalikan.`)) return;
      state.busyCode = code;
      state.message = "";
      render();
      try {
        const { error } = await supabase.rpc("delete_booking", { p_booking_code: code });
        if (error) throw error;
        state.message = `🗑 ${code} dihapus.`;
        await loadBookings(false);
      } catch (err) {
        console.error(err);
        state.message = "Gagal menghapus: " + (err.message || "coba lagi");
        render();
      } finally {
        state.busyCode = "";
      }
    });
  });
}

async function loadBookings(showLoading = true) {
  if (showLoading) {
    state.loading = true;
    render();
  }
  const { data, error } = await supabase
    .from("bookings")
    .select(`
      booking_code, status, start_at, end_at, notes, created_at, updated_by, updated_at,
      customer:customers(name, phone),
      service:services(name, price),
      barber:barbers(name)
    `)
    .order("created_at", { ascending: false });

  state.loading = false;
  if (error) {
    console.error("Gagal memuat booking:", error);
    state.message = "Gagal memuat booking: " + error.message;
    render();
    return;
  }
  state.bookings = data || [];
  const pending = state.bookings.filter((b) => b.status === "pending");
  const count = pending.length;

  document.title = count > 0 ? `(${count}) Admin - Omah Cukur` : "Admin - Omah Cukur";

  const prev = state.lastPendingCount;
  if (state.hasLoadedOnce && prev !== null && count > prev) {
    const latest = [...pending].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))[0];
    notifyNewBooking(count, latest);
  }
  state.lastPendingCount = count;
  state.hasLoadedOnce = true;
  render();
}

async function initSession() {
  const { data } = await supabase.auth.getSession();
  state.session = data.session;
  if (!state.session) {
    render();
    return;
  }

  const email = state.session.user?.email || "";
  const { data: admin } = await supabase
    .from("admin_users")
    .select("display_name")
    .ilike("email", email)
    .maybeSingle();

  state.adminName = admin?.display_name || email.split("@")[0] || "Admin";
  await refreshPushState();
  render();
  await loadBookings();
}

supabase.auth.onAuthStateChange((_event, session) => {
  if (Boolean(session) !== Boolean(state.session)) {
    initSession();
  }
});

initSession();
setInterval(() => {
  if (state.session && !state.busyCode) loadBookings(false);
}, 30000);
