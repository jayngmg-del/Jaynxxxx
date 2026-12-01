const SESSION_DAYS = 30;
const PASSWORD_ITERATIONS = 180000;
const MAX_MESSAGE_LENGTH = 1200;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const encoder = new TextEncoder();

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}

function originAllowed(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
  return allowed.includes(origin);
}

function addCors(response, request, env) {
  const origin = request.headers.get("Origin");
  const headers = new Headers(response.headers);
  headers.set("Vary", "Origin");
  if (origin && originAllowed(request, env)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Authorization,Content-Type");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function hex(bytes) { return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join(""); }
function fromHex(value) {
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function randomHex(bytes = 32) { const out = new Uint8Array(bytes); crypto.getRandomValues(out); return hex(out); }
async function sha256(value) { return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value))); }
function safeEqual(a, b) {
  const x = encoder.encode(String(a)); const y = encoder.encode(String(b));
  if (x.length !== y.length) return false;
  let diff = 0; for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function passwordHash(password, saltHex) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: fromHex(saltHex), iterations: PASSWORD_ITERATIONS, hash: "SHA-256" }, key, 256);
  return hex(bits);
}

async function readJson(request, maxBytes = 16000) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > maxBytes) throw new HttpError(413, "Data permintaan terlalu besar.");
  try { return await request.json(); } catch { throw new HttpError(400, "Format data tidak valid."); }
}

function cleanUsername(value) {
  const username = String(value || "").trim();
  if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(username)) {
    throw new HttpError(400, "Username harus 3–24 karakter: huruf, angka, titik, garis bawah, atau tanda hubung.");
  }
  return username;
}

function validatePassword(value) {
  const password = String(value || "");
  if (password.length < 8 || password.length > 72) throw new HttpError(400, "Password harus 8–72 karakter.");
  return password;
}

function publicUser(user) {
  return { id: user.id, username: user.username, role: user.role, status: user.status, createdAt: user.created_at };
}

async function getAuth(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!/^[a-f0-9]{64}$/i.test(token)) throw new HttpError(401, "Silakan masuk kembali.");
  const tokenHash = await sha256(token);
  const now = Date.now();
  const row = await env.DB.prepare(
    "SELECT u.id,u.username,u.role,u.status,u.created_at,s.token_hash FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?"
  ).bind(tokenHash, now).first();
  if (!row) throw new HttpError(401, "Sesi telah berakhir. Silakan masuk kembali.");
  if (row.status !== "active") {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(tokenHash).run();
    throw new HttpError(403, "Akun ini diblokir oleh admin.");
  }
  return { user: row, tokenHash };
}

async function requireAdmin(request, env) {
  const auth = await getAuth(request, env);
  if (auth.user.role !== "admin") throw new HttpError(403, "Fitur ini hanya untuk admin.");
  return auth;
}

async function issueSession(user, env) {
  const token = randomHex(32);
  const now = Date.now();
  await env.DB.prepare("INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)")
    .bind(await sha256(token), user.id, now + SESSION_DAYS * 86400000, now).run();
  await env.DB.prepare("UPDATE users SET last_seen=? WHERE id=?").bind(now, user.id).run();
  return { token, user: publicUser(user) };
}

function moderationReason(text) {
  const value = String(text || "").toLowerCase();
  const adult = /\b(porn|porno|bokep|nudes?|xxx)\b|konten\s*(dewasa|18\s*\+)|alat\s*kelamin|video\s*seks|chat\s*seks/iu;
  const bully = /\b(mati\s+aja|bunuh\s+(kamu|dia|dirimu)|dasar\s+(tolol|goblok|bodoh)|kamu\s+(tolol|goblok|bodoh)|rasis)\b/iu;
  if (adult.test(value)) return "Pesan mengandung kata atau ajakan konten dewasa. CHT ini khusus percakapan yang aman.";
  if (bully.test(value)) return "Pesan terdeteksi mengandung hinaan atau ancaman. Gunakan bahasa yang sopan.";
  return null;
}

async function saveLoginAttempt(request, env, success) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const code = success === "register" ? 2 : success ? 1 : 0;
  await env.DB.prepare("INSERT INTO login_attempts(id,ip_hash,success,created_at) VALUES(?,?,?,?)")
    .bind(crypto.randomUUID(), await sha256(ip), code, Date.now()).run();
}

async function handle(request, env) {
  const url = new URL(request.url);
  let path = url.pathname;
  if (path === "/api") path = "/";
  else if (path.startsWith("/api/")) path = path.slice(4);
  const method = request.method.toUpperCase();
  const now = Date.now();

  if (method === "GET" && path === "/health") return json({ ok: true, service: "JAYN GMG CHT API", time: now });
  if (method === "GET" && path === "/status") {
    const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM users WHERE role='admin' AND status='active'").first();
    return json({ hasAdmin: Number(row?.count || 0) > 0 });
  }

  if (method === "POST" && path === "/auth/register") {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const ipHash = await sha256(ip);
    const recentRegistrations = await env.DB.prepare("SELECT COUNT(*) AS count FROM login_attempts WHERE ip_hash=? AND success=2 AND created_at>?")
      .bind(ipHash, now - 24 * 60 * 60 * 1000).first();
    if (Number(recentRegistrations?.count || 0) >= 5) throw new HttpError(429, "Batas pembuatan akun dari jaringan ini sudah tercapai. Coba lagi besok.");
    const body = await readJson(request);
    const username = cleanUsername(body.username);
    const password = validatePassword(body.password);
    const existing = await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE").bind(username).first();
    if (existing) throw new HttpError(409, "Username sudah digunakan. Pilih username lain.");
    const id = crypto.randomUUID(); const salt = randomHex(16); const hash = await passwordHash(password, salt);
    await env.DB.prepare("INSERT INTO users(id,username,password_hash,password_salt,role,status,created_at) VALUES(?,?,?,?, 'user','active',?)")
      .bind(id, username, hash, salt, now).run();
    const user = await env.DB.prepare("SELECT id,username,role,status,created_at FROM users WHERE id=?").bind(id).first();
    await saveLoginAttempt(request, env, "register");
    return json(await issueSession(user, env), 201);
  }

  if (method === "POST" && path === "/auth/login") {
    const body = await readJson(request);
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    if (!username || !password) throw new HttpError(400, "Masukkan username dan password.");
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const ipHash = await sha256(ip);
    const attempts = await env.DB.prepare("SELECT COUNT(*) AS count FROM login_attempts WHERE ip_hash=? AND success=0 AND created_at>?")
      .bind(ipHash, now - 15 * 60 * 1000).first();
    if (Number(attempts?.count || 0) >= 10) throw new HttpError(429, "Terlalu banyak percobaan masuk. Coba lagi setelah 15 menit.");
    const user = await env.DB.prepare("SELECT id,username,password_hash,password_salt,role,status,created_at FROM users WHERE username=? COLLATE NOCASE")
      .bind(username).first();
    if (!user || user.status !== "active") {
      await saveLoginAttempt(request, env, false);
      throw new HttpError(401, "Username atau password tidak cocok, atau akun diblokir.");
    }
    const check = await passwordHash(password, user.password_salt);
    if (!safeEqual(check, user.password_hash)) {
      await saveLoginAttempt(request, env, false);
      throw new HttpError(401, "Username atau password tidak cocok.");
    }
    await saveLoginAttempt(request, env, true);
    return json(await issueSession(user, env));
  }

  if (method === "GET" && path === "/me") {
    const { user } = await getAuth(request, env);
    return json({ user: publicUser(user) });
  }

  if (method === "POST" && path === "/auth/logout") {
    const auth = await getAuth(request, env);
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(auth.tokenHash).run();
    return json({ ok: true });
  }

  if (method === "POST" && path === "/admin/bootstrap") {
    const auth = await getAuth(request, env);
    const body = await readJson(request);
    if (!env.ADMIN_SETUP_KEY) throw new HttpError(503, "ADMIN_SETUP_KEY belum dipasang di Cloudflare.");
    if (!safeEqual(String(body.setupKey || ""), env.ADMIN_SETUP_KEY)) throw new HttpError(403, "Kode aktivasi admin salah.");
    const result = await env.DB.prepare("UPDATE users SET role='admin' WHERE id=? AND NOT EXISTS (SELECT 1 FROM users WHERE role='admin')")
      .bind(auth.user.id).run();
    if (!result.meta?.changes) throw new HttpError(409, "Admin pertama sudah dibuat. Aktivasi awal hanya bisa sekali.");
    const user = await env.DB.prepare("SELECT id,username,role,status,created_at FROM users WHERE id=?").bind(auth.user.id).first();
    return json({ ok: true, user: publicUser(user) });
  }

  if (method === "POST" && path === "/upload") {
    const { user } = await getAuth(request, env);
    const form = await request.formData();
    const file = form.get("image");
    if (!(file instanceof File)) throw new HttpError(400, "Pilih gambar terlebih dahulu.");
    if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) throw new HttpError(413, "Ukuran gambar maksimal 5 MB.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    let type = "", ext = "";
    if (bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((v,i) => bytes[i] === v)) { type = "image/png"; ext = "png"; }
    else if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) { type = "image/jpeg"; ext = "jpg"; }
    else if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0,4)) === "RIFF" && String.fromCharCode(...bytes.slice(8,12)) === "WEBP") { type = "image/webp"; ext = "webp"; }
    else throw new HttpError(415, "Gunakan gambar JPG, PNG, atau WEBP yang valid. SVG tidak diterima.");
    const key = `chat/${crypto.randomUUID()}.${ext}`;
    await env.MEDIA_BUCKET.put(key, bytes, { httpMetadata: { contentType: type, cacheControl: "public, max-age=86400" }, customMetadata: { owner: user.id } });
    return json({ mediaKey: key, mediaType: type, mediaSize: file.size });
  }

  if (method === "GET" && path.startsWith("/media/")) {
    const { user } = await getAuth(request, env);
    const key = decodeURIComponent(path.slice("/media/".length));
    if (!/^chat\/[a-f0-9-]+\.(jpg|png|webp)$/i.test(key)) throw new HttpError(404, "Gambar tidak ditemukan.");
    const message = await env.DB.prepare("SELECT user_id,media_approved,deleted FROM messages WHERE media_key=? LIMIT 1").bind(key).first();
    if (!message || message.deleted || (!message.media_approved && message.user_id !== user.id && user.role !== "admin")) {
      throw new HttpError(404, "Foto tidak tersedia untuk akun ini.");
    }
    const object = await env.MEDIA_BUCKET.get(key);
    if (!object) throw new HttpError(404, "Gambar tidak ditemukan.");
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("Cache-Control", "private, no-store");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Cross-Origin-Resource-Policy", "same-origin");
    return new Response(object.body, { headers });
  }

  if (method === "GET" && path === "/messages") {
    const { user } = await getAuth(request, env);
    const rawLimit = Number(url.searchParams.get("limit") || 80);
    const limit = Math.max(1, Math.min(100, Number.isFinite(rawLimit) ? rawLimit : 80));
    const result = await env.DB.prepare(
      "SELECT m.id,m.user_id,m.body,m.media_key,m.media_type,m.media_approved,m.pinned,m.deleted,m.created_at,u.username FROM messages m JOIN users u ON u.id=m.user_id ORDER BY m.pinned DESC,m.created_at DESC LIMIT ?"
    ).bind(limit).all();
    const messages = (result.results || []).map(row => ({
      id: row.id, userId: row.user_id, username: row.username,
      body: row.deleted ? "Pesan dihapus oleh admin." : (!row.media_approved && row.media_key && row.user_id !== user.id && user.role !== "admin" && !row.body ? "Foto sedang menunggu persetujuan admin." : row.body),
      mediaUrl: !row.deleted && row.media_key && (row.media_approved || row.user_id === user.id || user.role === "admin") ? `/api/media/${row.media_key}` : null,
      mediaType: row.media_type, mediaApproved: !!row.media_approved, mediaPending: !!row.media_key && !row.media_approved,
      pinned: !!row.pinned, deleted: !!row.deleted,
      createdAt: row.created_at, own: row.user_id === user.id
    }));
    return json({ messages });
  }

  if (method === "POST" && path === "/messages") {
    const { user } = await getAuth(request, env);
    const body = await readJson(request, 12000);
    const message = String(body.body || "").trim();
    const mediaKey = body.mediaKey ? String(body.mediaKey) : null;
    const mediaType = body.mediaType ? String(body.mediaType) : null;
    if (!message && !mediaKey) throw new HttpError(400, "Tulis pesan atau lampirkan foto.");
    if (message.length > MAX_MESSAGE_LENGTH) throw new HttpError(400, "Pesan maksimal 1.200 karakter.");
    const reason = moderationReason(message);
    if (reason) throw new HttpError(422, reason);
    if (mediaKey) {
      if (!/^chat\/[a-f0-9-]+\.(jpg|png|webp)$/i.test(mediaKey) || !["image/jpeg","image/png","image/webp"].includes(mediaType)) throw new HttpError(400, "Lampiran gambar tidak valid.");
      const object = await env.MEDIA_BUCKET.head(mediaKey);
      if (!object || object.customMetadata?.owner !== user.id) throw new HttpError(403, "Gambar tidak ditemukan atau bukan milik akun ini.");
    }
    const recent = await env.DB.prepare("SELECT COUNT(*) AS count FROM messages WHERE user_id=? AND created_at>?")
      .bind(user.id, now - 60 * 1000).first();
    if (Number(recent?.count || 0) >= 12) throw new HttpError(429, "Kamu terlalu cepat mengirim pesan. Coba lagi sebentar.");
    const id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO messages(id,user_id,body,media_key,media_type,media_size,media_approved,pinned,deleted,created_at) VALUES(?,?,?,?,?,?,?,0,0,?)")
      .bind(id, user.id, message, mediaKey, mediaType, null, mediaKey ? 0 : 1, now).run();
    return json({ ok: true, id }, 201);
  }

  if (method === "GET" && path === "/history") {
    const { user } = await getAuth(request, env);
    const result = await env.DB.prepare("SELECT id,action,detail_json,created_at FROM edit_history WHERE user_id=? ORDER BY created_at DESC LIMIT 60")
      .bind(user.id).all();
    return json({ history: (result.results || []).map(row => ({ id: row.id, action: row.action, details: safeJson(row.detail_json), createdAt: row.created_at })) });
  }

  if (method === "POST" && path === "/history") {
    const { user } = await getAuth(request, env);
    const body = await readJson(request, 5000);
    const action = String(body.action || "").slice(0, 60);
    if (!["CONFIG_SELECTION_UPDATED", "THEME_CHANGED", "TEXTURE_EDITED", "AUDIO_EDITED"].includes(action)) throw new HttpError(400, "Jenis riwayat tidak dikenal.");
    const details = JSON.stringify(body.details || {}).slice(0, 1800);
    await env.DB.prepare("INSERT INTO edit_history(id,user_id,action,detail_json,created_at) VALUES(?,?,?,?,?)")
      .bind(crypto.randomUUID(), user.id, action, details, now).run();
    return json({ ok: true }, 201);
  }

  if (path.startsWith("/admin/") && method === "GET" && path === "/admin/users") {
    await requireAdmin(request, env);
    const result = await env.DB.prepare("SELECT id,username,role,status,created_at,last_seen FROM users ORDER BY created_at DESC LIMIT 200").all();
    return json({ users: result.results || [] });
  }

  const approvePhotoMatch = path.match(/^\/admin\/messages\/([a-f0-9-]+)\/approve-photo$/i);
  if (approvePhotoMatch && method === "PATCH") {
    await requireAdmin(request, env);
    const result = await env.DB.prepare("UPDATE messages SET media_approved=1 WHERE id=? AND media_key IS NOT NULL AND deleted=0").bind(approvePhotoMatch[1]).run();
    if (!result.meta?.changes) throw new HttpError(404, "Foto pesan tidak ditemukan atau sudah dihapus.");
    return json({ ok: true, approved: true });
  }

  const pinMatch = path.match(/^\/admin\/messages\/([a-f0-9-]+)\/pin$/i);
  if (pinMatch && method === "PATCH") {
    await requireAdmin(request, env);
    const body = await readJson(request);
    const pinned = body.pinned ? 1 : 0;
    const result = await env.DB.prepare("UPDATE messages SET pinned=? WHERE id=?").bind(pinned, pinMatch[1]).run();
    if (!result.meta?.changes) throw new HttpError(404, "Pesan tidak ditemukan.");
    return json({ ok: true, pinned: !!pinned });
  }

  const deleteMatch = path.match(/^\/admin\/messages\/([a-f0-9-]+)$/i);
  if (deleteMatch && method === "DELETE") {
    await requireAdmin(request, env);
    const row = await env.DB.prepare("SELECT media_key FROM messages WHERE id=?").bind(deleteMatch[1]).first();
    if (!row) throw new HttpError(404, "Pesan tidak ditemukan.");
    await env.DB.prepare("UPDATE messages SET deleted=1,body='',media_key=NULL,media_type=NULL,media_approved=0,pinned=0 WHERE id=?").bind(deleteMatch[1]).run();
    if (row.media_key) await env.MEDIA_BUCKET.delete(row.media_key);
    return json({ ok: true });
  }

  const blockMatch = path.match(/^\/admin\/users\/([a-f0-9-]+)\/block$/i);
  if (blockMatch && method === "POST") {
    const admin = await requireAdmin(request, env);
    const body = await readJson(request);
    const target = await env.DB.prepare("SELECT id,role FROM users WHERE id=?").bind(blockMatch[1]).first();
    if (!target) throw new HttpError(404, "Akun tidak ditemukan.");
    if (target.id === admin.user.id || target.role === "admin") throw new HttpError(400, "Admin tidak dapat memblokir akun admin atau akunnya sendiri.");
    const status = body.blocked ? "blocked" : "active";
    await env.DB.prepare("UPDATE users SET status=? WHERE id=?").bind(status, target.id).run();
    if (status === "blocked") await env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(target.id).run();
    return json({ ok: true, status });
  }

  throw new HttpError(404, "Alamat API tidak ditemukan.");
}

function safeJson(value) { try { return JSON.parse(value || "{}"); } catch { return {}; } }

export default {
  async fetch(request, en
