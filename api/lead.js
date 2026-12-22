// api/lead.js: receives the visitor's name and phone from the menu and forwards them to your Telegram bot.
// The bot token stays on the server (Vercel Environment Variables), never in the public page.
const recentPhone = new Map();   // phone -> time of the last entry
const recentIp = new Map();      // ip -> { start, count }
let windowStart = 0, windowCount = 0;   // all entries together (limits are per server instance, so best-effort)

const sameSite = (req) => {
  try { return new URL(req.headers.origin).host === req.headers.host; } catch (e) { return false; }
};
const clean = (v, n) => String(v || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ ok: false }); }
  if (!sameSite(req)) return res.status(403).json({ ok: false });   // only this website's own page may send

  let d = req.body;
  if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) { d = null; } }
  if (!d || typeof d !== "object") return res.status(400).json({ ok: false });
  const name = clean(d.name, 60);
  const phone = String(d.phone || "").replace(/[^\d+]/g, "").slice(0, 16);
  if (name.length < 2 || !/^\+?\d{8,15}$/.test(phone)) return res.status(400).json({ ok: false });

  const now = Date.now();
  const ip = clean(String(req.headers["x-forwarded-for"] || "").split(",")[0], 45);
  const seen = recentIp.get(ip);
  if (!seen || now - seen.start > 60000) recentIp.set(ip, { start: now, count: 1 });
  else seen.count++;
  if (now - windowStart > 60000) { windowStart = now; windowCount = 0; }
  windowCount++;
  if (recentIp.size > 500) recentIp.clear();
  if (recentPhone.size > 500) recentPhone.clear();
  if (windowCount > 60 || (recentIp.get(ip) || {}).count > 10 || now - (recentPhone.get(phone) || 0) < 60000) return res.status(429).json({ ok: false });
  recentPhone.set(phone, now);

  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat } = process.env;
  if (!token || !chat) return res.status(500).json({ ok: false });
  try {
    const r = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: "New customer\nName: " + name + "\nPhone: " + phone, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error("Telegram answered", r.status);
    return res.status(r.ok ? 200 : 502).json({ ok: r.ok });
  } catch (e) {
    console.error("Telegram request failed:", e && e.name);
    return res.status(502).json({ ok: false });
  }
};
