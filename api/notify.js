// Vercel Serverless Function: kirim Web Push ke HP Kapi & Abil saat booking baru masuk.
// Dipanggil oleh Supabase Database Webhook (INSERT pada public.bookings).
// SUPABASE_SERVICE_ROLE_KEY & VAPID_PRIVATE_KEY hanya dipakai di SERVER ini,
// TIDAK PERNAH dikirim ke browser / frontend.
import webpush from "web-push";

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const VAPID_PUBLIC = process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY;
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "mailto:omahcukur@omahcukur.id";
const WEBHOOK_SECRET = process.env.PUSH_WEBHOOK_SECRET;

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  if (WEBHOOK_SECRET && req.headers["x-webhook-secret"] !== WEBHOOK_SECRET) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  if (!SUPABASE_URL || !SERVICE_KEY || !VAPID_PUBLIC || !VAPID_PRIVATE) {
    return res.status(500).json({ error: "Push belum dikonfigurasi di Vercel Environment Variables" });
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body || "{}"); } catch (_) { body = {}; }
  }
  body = body || {};
  const record = body.record || body;
  if ((body.type && body.type !== "INSERT") || !record.booking_code) {
    return res.status(200).json({ skipped: true });
  }

  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);

  const headers = {
    apikey: SERVICE_KEY,
    Authorization: "Bearer " + SERVICE_KEY,
    "Content-Type": "application/json"
  };

  const safeFetch = (url) =>
    fetch(url, { headers }).then((r) => r.json().catch(() => [])).catch(() => []);

  const [services, barbers, customers, subs] = await Promise.all([
    safeFetch(`${SUPABASE_URL}/rest/v1/services?id=eq.${encodeURIComponent(record.service_id)}&select=name`),
    safeFetch(`${SUPABASE_URL}/rest/v1/barbers?id=eq.${encodeURIComponent(record.barber_id)}&select=name`),
    safeFetch(`${SUPABASE_URL}/rest/v1/customers?id=eq.${encodeURIComponent(record.customer_id)}&select=name`),
    safeFetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?select=id,endpoint,p256dh,auth`)
  ]);

  if (!Array.isArray(subs) || subs.length === 0) {
    return res.status(200).json({ sent: 0, reason: "Belum ada HP admin yang aktifkan notif" });
  }

  const serviceName = services[0]?.name || "Layanan";
  const barberName = barbers[0]?.name || "Kapster";
  const customerName = customers[0]?.name || "Pelanggan";
  const when = new Date(record.start_at).toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  }).replace(/\./g, ":");

  const payload = JSON.stringify({
    title: "🔔 Booking baru Omah Cukur",
    body: `${record.booking_code} — ${customerName}, ${serviceName}, ${barberName}, ${when} WIB`,
    url: "/admin.html",
    tag: "omah-cukur-booking"
  });

  const results = await Promise.allSettled(subs.map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { TTL: 3600 }
      );
      return s.id;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?id=eq.${s.id}`, { method: "DELETE", headers });
      }
      console.error("Push gagal:", err.statusCode || err.message);
      throw err;
    }
  }));

  return res.status(200).json({
    sent: results.filter((r) => r.status === "fulfilled").length,
    total: subs.length
  });
}
