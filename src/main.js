import "./style.css";
import { supabase, isConfigured } from "./supabase.js";

const app = document.querySelector("#app");

const state = {
  services: [],
  barbers: [],
  selectedService: "",
  selectedBarber: "",
  selectedDate: "",
  selectedTime: "",
  lastBookingCode: ""
};

const money = (value) =>
  value > 0
    ? new Intl.NumberFormat("id-ID", {
        style: "currency",
        currency: "IDR",
        maximumFractionDigits: 0
      }).format(value)
    : "Harga menunggu konfirmasi";

const today = new Date();

const localDate = (d) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function shell() {
  app.innerHTML = `
    <header class="topbar">
      <a class="brand" href="#home" aria-label="Omah Cukur home">
        <span class="brand-mark">OC</span>
        <span>OMAH <b>CUKUR</b><small>BARBERSHOP</small></span>
      </a>
      <nav><a href="#services">Services</a><a href="#booking">Booking</a><a href="#location">Location</a></nav>
      <a class="nav-cta" href="#booking">BOOK NOW <span>&#8599;</span></a>
    </header>

    <main>
      <section class="hero" id="home">
        <div class="hero-copy">
          <p class="eyebrow">TRUSTED AND PRO MEN'S HAIR STYLING</p>
          <h1>YOUR STYLE.<br><em>YOUR</em> STATEMENT.</h1>
          <p class="hero-desc">Rapi bukan kebetulan. Temukan gaya rambut yang paling cocok dengan karakter kamu di Omah Cukur.</p>
          <div class="hero-actions">
            <a class="button button-light" href="#booking">RESERVE YOUR SLOT <span>&#8599;</span></a>
            <a class="text-link" href="#services">EXPLORE SERVICES &#8595;</a>
          </div>
          <div class="hero-meta"><span>EST. OMAH CUKUR</span><span>PRECISION / STYLE / DETAIL</span></div>
        </div>
        <div class="hero-art" role="img" aria-label="Ilustrasi editorial barbershop">
          <div class="art-circle"></div>
          <div class="art-word">CUT<br>ABOVE<br>THE REST.</div>
          <div class="art-caption">OMAH CUKUR<br>BARBERSHOP / 001</div>
        </div>
      </section>

      <section class="hours-strip">
        <div><span class="eyebrow">OPENING HOURS</span><strong>10:00 - 14:00</strong><small>MORNING SESSION</small></div>
        <div><span class="eyebrow">BREAK TIME</span><strong>14:00 - 16:00</strong><small>SHOP CLOSED</small></div>
        <div><span class="eyebrow">OPENING HOURS</span><strong>16:00 - 22:00</strong><small>AFTERNOON SESSION</small></div>
      </section>

      <section class="section services-section" id="services">
        <div class="section-heading">
          <div><p class="eyebrow">WHAT WE DO</p><h2>THE <em>SERVICES</em></h2></div>
          <p>Detail matters. Pilih layanan yang sesuai dengan kebutuhan dan gaya kamu.</p>
        </div>
        <div class="service-grid" id="service-list"><div class="loading">Memuat layanan...</div></div>
      </section>

      <section class="booking-section" id="booking">
        <div class="booking-intro">
          <p class="eyebrow">MAKE IT YOURS</p>
          <h2>BOOK YOUR<br><em>NEXT CUT.</em></h2>
          <p>Isi detail reservasi. Booking akan berstatus menunggu sampai admin Omah Cukur menyetujuinya.</p>
          <div class="booking-note"><span>01</span><p>Pilih layanan, kapster, tanggal, dan jam.</p></div>
          <div class="booking-note"><span>02</span><p>Admin memeriksa dan menyetujui reservasi.</p></div>
          <div class="booking-note"><span>03</span><p>Simpan kode booking untuk mengecek status.</p></div>
        </div>
        <form class="booking-form" id="booking-form">
          <div class="form-title"><span>RESERVATION FORM</span><span>01 / 01</span></div>
          <label>Nama lengkap<input name="name" autocomplete="name" placeholder="Nama kamu" minlength="2" required /></label>
          <label>Nomor WhatsApp<input name="phone" autocomplete="tel" inputmode="tel" placeholder="08xxxxxxxxxx" minlength="8" required /></label>
          <div class="form-row">
            <label>Layanan<select name="service" id="service-select" required><option value="">Pilih layanan</option></select></label>
            <label>Kapster<select name="barber" id="barber-select" required><option value="">Pilih kapster</option></select></label>
          </div>
          <div class="form-row">
            <label>Tanggal<input name="date" id="date-input" type="date" required /></label>
            <label>Jam mulai<select name="time" id="time-select" required><option value="">Pilih tanggal dahulu</option></select></label>
          </div>
          <p class="field-help">Sesi pagi 10.00-14.00 / Sesi sore 16.00-22.00. Hari Jumat juga dapat dipesan melalui website.</p>
          <label>Catatan tambahan <span class="optional">(opsional)</span><textarea name="notes" rows="3" maxlength="500" placeholder="Contoh: ingin taper fade..."></textarea></label>
          <div class="booking-summary" id="booking-summary">Pilih layanan untuk melihat estimasi durasi dan harga.</div>
          <button class="button button-dark submit-button" type="submit">KIRIM PERMINTAAN BOOKING <span>&#8599;</span></button>
          <p class="form-foot">Pengiriman formulir belum berarti reservasi disetujui. Tunggu konfirmasi admin.</p>
          <div class="form-message" id="form-message" role="status" aria-live="polite"></div>
        </form>
      </section>

      <section class="status-section">
        <div><p class="eyebrow">ALREADY RESERVED?</p><h2>CHECK YOUR<br><em>BOOKING STATUS.</em></h2></div>
        <form id="status-form" class="status-form">
          <label for="booking-code">Kode booking</label>
          <input id="booking-code" placeholder="Contoh: OC-AB12CD" required />
          <label for="status-phone">Nomor WhatsApp (untuk verifikasi)</label>
          <div>
            <input id="status-phone" autocomplete="tel" inputmode="tel" placeholder="08xxxxxxxxxx" required />
            <button class="button button-light" id="status-button" type="submit">CHECK <span>&#8599;</span></button>
          </div>
          <p id="status-result" role="status" aria-live="polite"></p>
        </form>
      </section>

      <section class="location-section" id="location">
        <p class="eyebrow">FIND YOUR WAY</p>
        <h2>SEE YOU <em>SOON.</em></h2>
        <p>Temukan Omah Cukur dan datang sesuai jadwal reservasi yang telah dikonfirmasi.</p>
        <a class="text-link" href="https://www.google.com/maps/search/?api=1&query=Omah+Cukur+Barbershop" target="_blank" rel="noreferrer">OPEN GOOGLE MAPS &#8599;</a>
        <div class="social-links">
          <a href="https://www.instagram.com/omahcukur_/" target="_blank" rel="noreferrer">INSTAGRAM @omahcukur_ &#8599;</a>
          <a href="https://www.tiktok.com/@omahcukurbrbrshp_" target="_blank" rel="noreferrer">TIKTOK @omahcukurbrbrshp_ &#8599;</a>
        </div>
        <small>Ganti tautan Google Maps dengan lokasi resmi Omah Cukur sebelum dipublikasikan.</small>
      </section>
    </main>

    <footer>
      <a class="brand" href="#home"><span class="brand-mark">OC</span><span>OMAH <b>CUKUR</b><small>BARBERSHOP</small></span></a>
      <span>&copy; ${new Date().getFullYear()} OMAH CUKUR. ALL RIGHTS RESERVED.</span>
      <a href="#home">BACK TO TOP &#8593;</a>
    </footer>
  `;
}

function showMessage(message, type = "info") {
  const el = document.querySelector("#form-message");
  el.className = `form-message ${type}`;
  el.textContent = message;
}

function setStatusResult(message, type = "info") {
  const el = document.querySelector("#status-result");
  el.className = `status-result ${type}`;
  el.textContent = message;
}

function getSlots(dateString, duration) {
  if (!dateString) return [];
  const [year, month, day] = dateString.split("-").map(Number);
  const slots = [];
  const sessions = [
    [10 * 60, 14 * 60],
    [16 * 60, 22 * 60]
  ];
  const now = new Date();

  for (const [open, close] of sessions) {
    for (let minutes = open; minutes + duration <= close; minutes += 15) {
      const hour = Math.floor(minutes / 60);
      const minute = minutes % 60;
      const local = new Date(year, month - 1, day, hour, minute, 0);
      if (local > now) {
        slots.push(`${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`);
      }
    }
  }
  return slots;
}

function updateSummary() {
  const service = state.services.find((x) => x.id === state.selectedService);
  const el = document.querySelector("#booking-summary");
  el.textContent = service
    ? `${service.name} / ${service.duration_minutes} menit / ${money(service.price)}`
    : "Pilih layanan untuk melihat estimasi durasi dan harga.";
}

function refreshSlots() {
  const select = document.querySelector("#time-select");
  const service = state.services.find((x) => x.id === state.selectedService);
  const duration = service?.duration_minutes || 45;
  const slots = getSlots(state.selectedDate, duration);

  if (!state.selectedDate) {
    select.innerHTML = `<option value="">Pilih tanggal dahulu</option>`;
    state.selectedTime = "";
    return;
  }

  if (!slots.length) {
    select.innerHTML = `<option value="">Tidak ada slot tersedia</option>`;
    state.selectedTime = "";
    return;
  }

  select.innerHTML =
    `<option value="">Pilih jam mulai</option>` +
    slots.map((x) => `<option value="${x}">${x.replace(":", ".")}</option>`).join("");

  state.selectedTime = "";
}

function renderServices() {
  const list = document.querySelector("#service-list");
  const select = document.querySelector("#service-select");

  if (!state.services.length) {
    list.innerHTML = `<p class="loading">Layanan belum tersedia. Tambahkan data layanan di Supabase.</p>`;
    select.innerHTML = `<option value="">Pilih layanan</option>`;
    return;
  }

  list.innerHTML = state.services
    .map(
      (s, i) => `
    <article class="service-card">
      <span class="service-number">0${i + 1}</span>
      <div><h3>${escapeHtml(s.name)}</h3><p>${s.duration_minutes} MENIT</p></div>
      <strong>${money(s.price)}</strong>
    </article>
  `
    )
    .join("");

  select.innerHTML =
    `<option value="">Pilih layanan</option>` +
    state.services
      .map((s) => `<option value="${s.id}">${escapeHtml(s.name)} - ${s.duration_minutes} menit</option>`)
      .join("");
}

function renderBarbers() {
  const select = document.querySelector("#barber-select");
  if (!state.barbers.length) {
    select.innerHTML = `<option value="">Kapster belum tersedia</option>`;
    return;
  }
  select.innerHTML =
    `<option value="">Pilih kapster</option>` +
    state.barbers.map((b) => `<option value="${b.id}">${escapeHtml(b.name)}</option>`).join("");
}

async function loadData() {
  if (!isConfigured) {
    document.querySelector("#service-list").innerHTML =
      `<p class="loading">Website belum terhubung ke Supabase. Isi file <code>.env</code> (lihat <code>.env.example</code>), lalu restart <code>npm run dev</code>.</p>`;
    document.querySelector("#barber-select").innerHTML = `<option value="">Konfigurasi Supabase dulu</option>`;
    showMessage("Supabase belum dikonfigurasi. Isi VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY di file .env.", "error");
    return;
  }

  const [services, barbers] = await Promise.all([
    supabase.from("services").select("id,name,price,duration_minutes").eq("active", true).order("name"),
    supabase.from("barbers").select("id,name").eq("active", true).order("name")
  ]);

  if (services.error) {
    console.error("Gagal memuat layanan:", services.error);
    showMessage("Gagal memuat layanan dari Supabase. Pastikan tabel/services policy sudah dibuat (lihat supabase-setup.sql).", "error");
  }
  if (barbers.error) {
    console.error("Gagal memuat kapster:", barbers.error);
  }

  state.services = services.data || [];
  state.barbers = barbers.data || [];

  renderServices();
  renderBarbers();
}

function bindEvents() {
  const dateInput = document.querySelector("#date-input");
  dateInput.min = localDate(today);
  const max = new Date(today);
  max.setDate(max.getDate() + 30);
  dateInput.max = localDate(max);

  document.querySelector("#service-select").addEventListener("change", (e) => {
    state.selectedService = e.target.value;
    updateSummary();
    refreshSlots();
  });

  document.querySelector("#barber-select").addEventListener("change", (e) => {
    state.selectedBarber = e.target.value;
  });

  dateInput.addEventListener("change", (e) => {
    state.selectedDate = e.target.value;
    refreshSlots();
  });

  document.querySelector("#time-select").addEventListener("change", (e) => {
    state.selectedTime = e.target.value;
  });

  document.querySelector("#booking-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!isConfigured) return showMessage("Supabase belum dikonfigurasi. Isi file .env terlebih dahulu.", "error");

    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    const service = state.services.find((x) => x.id === form.get("service"));
    if (!service) return showMessage("Pilih layanan terlebih dahulu.", "error");

    const barberId = String(form.get("barber") || "");
    const dateValue = String(form.get("date") || "");
    const timeValue = String(form.get("time") || "");
    if (!barberId) return showMessage("Pilih kapster terlebih dahulu.", "error");
    if (!dateValue || !timeValue) return showMessage("Pilih tanggal dan jam terlebih dahulu.", "error");

    const [year, month, day] = dateValue.split("-").map(Number);
    const [hour, minute] = timeValue.split(":").map(Number);
    const localDateTime = new Date(year, month - 1, day, hour, minute);
    if (Number.isNaN(localDateTime.getTime())) return showMessage("Tanggal atau jam tidak valid.", "error");

    const payload = {
      p_name: String(form.get("name") || "").trim(),
      p_phone: String(form.get("phone") || "").trim(),
      p_barber_id: barberId,
      p_service_id: String(form.get("service")),
      p_start_at: localDateTime.toISOString(),
      p_notes: String(form.get("notes") || "").trim() || null
    };

    const button = document.querySelector(".submit-button");
    button.disabled = true;
    button.textContent = "MENGIRIM...";
    try {
      const { data, error } = await supabase.rpc("create_booking", payload);
      if (error) throw error;

      state.lastBookingCode = String(data || "");
      document.querySelector("#booking-code").value = state.lastBookingCode;

      showMessage(
        `Permintaan booking terkirim. Kode booking: ${state.lastBookingCode}. Status: MENUNGGU PERSETUJUAN ADMIN. Simpan kode ini untuk cek status.`,
        "success"
      );
      setStatusResult(`Kode booking terakhir: ${state.lastBookingCode}. Masukkan nomor WhatsApp lalu klik CHECK untuk melihat status.`, "info");

      formEl.reset();
      state.selectedService = "";
      state.selectedDate = "";
      state.selectedTime = "";
      updateSummary();
      document.querySelector("#time-select").innerHTML = `<option value="">Pilih tanggal dahulu</option>`;
    } catch (err) {
      console.error(err);
      showMessage(err.message || "Booking gagal dikirim. Coba lagi.", "error");
    } finally {
      button.disabled = false;
      button.innerHTML = `KIRIM PERMINTAAN BOOKING <span>&#8599;</span>`;
    }
  });

  document.querySelector("#status-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!isConfigured) return setStatusResult("Supabase belum dikonfigurasi. Isi file .env terlebih dahulu.", "error");

    const code = document.querySelector("#booking-code").value.trim();
    const phone = document.querySelector("#status-phone").value.trim();
    if (!code || !phone) return setStatusResult("Isi kode booking dan nomor WhatsApp.", "error");

    const button = document.querySelector("#status-button");
    button.disabled = true;
    button.textContent = "MENGECEK...";
    setStatusResult("Mengecek status booking...", "info");

    try {
      const { data, error } = await supabase.rpc("check_booking_status", {
        p_booking_code: code,
        p_phone: phone
      });
      if (error) throw error;

      const row = Array.isArray(data) ? data[0] : data;
      if (!row) {
        setStatusResult("Booking tidak ditemukan. Pastikan kode booking dan nomor WhatsApp sesuai.", "error");
        return;
      }

      const when = row.start_at
        ? new Date(row.start_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })
        : "-";
      const statusLabel = {
        pending: "MENUNGGU PERSETUJUAN ADMIN",
        approved: "DISETUJUI",
        rejected: "DITOLAK",
        cancelled: "DIBATALKAN",
        expired: "KEDALUWARSA"
      }[row.status] || String(row.status || "-").toUpperCase();

      setStatusResult(
        `Kode ${row.booking_code} (${row.customer_name || "Pelanggan"}) - ${row.service_name || "Layanan"} dengan ${row.barber_name || "kapster"} pada ${when}. Status: ${statusLabel}.`,
        row.status === "approved" ? "success" : row.status === "pending" ? "info" : "error"
      );
    } catch (err) {
      console.error(err);
      setStatusResult(err.message || "Gagal mengecek status booking.", "error");
    } finally {
      button.disabled = false;
      button.innerHTML = `CHECK <span>&#8599;</span>`;
    }
  });
}

shell();
bindEvents();
loadData();
