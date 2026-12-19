'use strict';
const express = require('express');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const env = process.env;
const SECRET = env.SESSION_SECRET || 'dev-only-change-me';
const PS_KEY = env.PAYSTACK_SECRET_KEY || '';
const PS_BASE = env.PAYSTACK_BASE || 'https://api.paystack.co';
const APP_URL = env.APP_URL || 'http://localhost:3000';
const PROD = env.NODE_ENV === 'production';
if (PROD && SECRET === 'dev-only-change-me') throw new Error('Set SESSION_SECRET');

if ((env.DB_FILE || '') !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(env.DB_FILE || 'shuffles.db')), { recursive: true }); // create the data folder on first run
const db = new DatabaseSync(env.DB_FILE || 'shuffles.db');
db.exec(fs.readFileSync(__dirname + '/schema.sql', 'utf8'));
const get = (q, ...a) => db.prepare(q).get(...a);
const all = (q, ...a) => db.prepare(q).all(...a);
const run = (q, ...a) => db.prepare(q).run(...a);
const setting = k => get('SELECT value FROM settings WHERE key=?', k)?.value;
const DEFAULTS = { currency: 'NGN', timezone: 'Africa/Lagos', premium_price_kobo: '0', payg_price_kobo: '0',
  premium_period_days: '30', payment_reminder_days: '7', birthday_notice_days: '5', report_delay_hours: '24',
  payment_reminders_enabled: '1', birthday_alerts_enabled: '1', reports_enabled: '1',
  chat_max_image_mb: '5', chat_max_video_mb: '25', chat_max_audio_mb: '5', checkin_opens_hours_before: '6', checkin_closes_hours_after: '18',
  retention_enabled: '1', retention_chat_days: '365', retention_notifications_days: '90', retention_unverified_days: '7', retention_audit_days: '1095', retention_inactive_months: '24', backup_enabled: '1', backup_keep: '14' };
for (const [k, v] of Object.entries(DEFAULTS)) run('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)', k, v);

// ---- helpers
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const rnd = () => crypto.randomBytes(32).toString('hex');
const hashPw = pw => { const s = crypto.randomBytes(16); return s.toString('hex') + ':' + crypto.scryptSync(pw, s, 64).toString('hex'); };
const checkPw = (pw, h) => { const [s, k] = h.split(':'); return crypto.timingSafeEqual(crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64), Buffer.from(k, 'hex')); };
const mac = b => crypto.createHmac('sha256', SECRET).update(b).digest('base64url');
const sign = o => { const b = Buffer.from(JSON.stringify(o)).toString('base64url'); return b + '.' + mac(b); };
const unsign = t => { const [b, m] = (t || '').split('.'); if (!b || !m || m.length !== mac(b).length || !crypto.timingSafeEqual(Buffer.from(m), Buffer.from(mac(b)))) return null;
  try { const o = JSON.parse(Buffer.from(b, 'base64url')); return o.exp > Date.now() ? o : null; } catch { return null; } };
const outbox = [];
const MAIL_KEY = env.RESEND_API_KEY || '', MAIL_FROM = env.MAIL_FROM || '', MAIL_BASE = env.RESEND_BASE || 'https://api.resend.com';
async function mail(to, subject, text) {
  if (!PROD) { outbox.push({ to, subject, text }); if (outbox.length > 200) outbox.shift(); }
  if (!MAIL_KEY || !MAIL_FROM) { console.log(`[email NOT sent: no email provider configured] to=${to} subject=${subject}` + (PROD ? '' : `\n${text}\n`)); return false; }
  try {
    const r = await fetch(MAIL_BASE + '/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + MAIL_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: MAIL_FROM, to: [to], subject, text }) });
    if (!r.ok) throw new Error('provider replied ' + r.status); return true;
  } catch (e) { console.error(`[email FAILED] subject=${subject}: ${e.message}`); return false; }
}
const audit = (adminId, action, detail) => run('INSERT INTO audit_log(admin_id,action,detail) VALUES(?,?,?)', adminId ?? null, action, detail ?? null);
function notify(uid, category, title, body, email = false) { // in-app notification, plus an email when email=true
  run('INSERT INTO notifications(user_id,category,title,body) VALUES(?,?,?,?)', uid, category, title, body);
  if (email) { const u = get('SELECT email FROM users WHERE id=?', uid); if (u) mail(u.email, title, body); }
}
const notifyAdmins = (category, title, body, email = false) => all("SELECT id FROM users WHERE role='admin' AND status='active'").forEach(a => notify(a.id, category, title, body, email));
const failNote = (p, why) => { const u = get('SELECT full_name,member_id FROM users WHERE id=?', p.user_id); notifyAdmins('payment', 'Payment failed', `${u.full_name} (${u.member_id}): ${why} (${p.reference}).`, true); };
const hits = new Map();
const limit = (max, win = 9e5) => (req, res, next) => { const k = req.ip + req.path, now = Date.now(); const a = (hits.get(k) || []).filter(t => now - t < win);
  if (a.length >= max) return res.status(429).json({ error: 'Too many attempts. Try again later.' }); a.push(now); hits.set(k, a); next(); };
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const publicUser = u => ({ id: u.id, member_id: u.member_id, full_name: u.full_name, email: u.email, phone: u.phone, dob: u.dob, photo: u.photo, role: u.role, status: u.status, chat_muted: !!u.chat_muted });

const UPLOAD_DIR = env.UPLOAD_DIR || path.join(__dirname, 'data', 'uploads');
const BACKUP_DIR = env.BACKUP_DIR || path.join(__dirname, 'backups');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
function sniffExt(b) { // identify a file by its first bytes, never by its name or declared type
  const s = (o, t) => b.subarray(o, o + t.length).toString('latin1') === t;
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
  if (b[0] === 0x89 && s(1, 'PNG')) return 'png';
  if (s(0, 'GIF8')) return 'gif';
  if (s(0, 'RIFF') && s(8, 'WEBP')) return 'webp';
  if (b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3) return 'webm';
  if (s(4, 'ftyp')) return 'mp4';
  if (s(0, 'OggS')) return 'ogg';
  if (s(0, 'ID3') || (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0)) return 'mp3';
  return null;
}
function savePhoto(str) {
  const i = String(str || '').indexOf(',');
  if (i < 0 || !/^data:image\/(jpeg|png|webp);base64$/.test(str.slice(0, i))) return null;
  const buf = Buffer.from(str.slice(i + 1), 'base64'), ext = sniffExt(buf);
  if (!buf.length || buf.length > 1.5e6 || !['jpg', 'png', 'webp'].includes(ext)) return null;
  const f = crypto.randomBytes(16).toString('hex') + '.' + ext; fs.writeFileSync(path.join(UPLOAD_DIR, f), buf); return f;
}
const chatUnread = uid => get(`SELECT COUNT(*) c FROM chat_messages m WHERE m.deleted_at IS NULL AND m.user_id<>? AND m.id > COALESCE((SELECT last_id FROM chat_reads WHERE user_id=?),0)
  AND m.user_id NOT IN (SELECT blocked_id FROM chat_blocks WHERE blocker_id=?)`, uid, uid, uid).c;
function membership(uid) {
  const prem = get("SELECT MAX(period_end) AS e FROM payments WHERE user_id=? AND kind='premium' AND status='success'", uid)?.e;
  const last = get("SELECT paid_at, amount_kobo, kind FROM payments WHERE user_id=? AND status='success' ORDER BY paid_at DESC LIMIT 1", uid) || null;
  const now = new Date(), end = prem ? new Date(prem) : null, active = !!end && end > now;
  return { plan: active ? 'premium' : 'pay_as_you_go', premium_active: active, expires_at: prem || null, next_due: prem || null,
    days_left: active ? Math.ceil((end - now) / 864e5) : 0, overdue: !!end && !active, last_payment: last };
}

// ---- payments
async function paystack(path, opts = {}) {
  const r = await fetch(PS_BASE + path, { ...opts, headers: { Authorization: 'Bearer ' + PS_KEY, 'Content-Type': 'application/json' } });
  return r.json();
}
function settle(ref, tx) { // only called with data from Paystack (verified webhook or server-side verify)
  const p = get('SELECT * FROM payments WHERE reference=?', ref);
  if (!p) return 'unknown';
  if (p.status !== 'pending') return p.status;
  if (tx.status === 'failed') { run("UPDATE payments SET status='failed' WHERE id=?", p.id); failNote(p, 'the payment failed'); return 'failed'; }
  if (tx.status !== 'success') return 'pending';
  if (tx.amount !== p.amount_kobo || tx.currency !== 'NGN') {
    run("UPDATE payments SET status='failed' WHERE id=?", p.id); audit(null, 'payment_mismatch', ref); failNote(p, 'the amount did not match what was expected'); return 'failed'; }
  const now = new Date(); let start = null, end = null;
  if (p.kind === 'premium') {
    const last = get("SELECT MAX(period_end) AS e FROM payments WHERE user_id=? AND kind='premium' AND status='success'", p.user_id)?.e;
    start = last && new Date(last) > now ? new Date(last) : now;
    end = new Date(start.getTime() + Number(setting('premium_period_days')) * 864e5);
  }
  run("UPDATE payments SET status='success', paid_at=?, period_start=?, period_end=? WHERE id=? AND status='pending'",
    now.toISOString(), start && start.toISOString(), end && end.toISOString(), p.id);
  notify(p.user_id, 'payment', 'Payment received', `We received ₦${(p.amount_kobo / 100).toLocaleString('en-NG')} (${p.kind === 'premium' ? 'monthly membership' : 'session payment'}). Reference: ${ref}.`, true);
  return 'success';
}

// ---- app
const app = express();
app.disable('x-powered-by');
if (PROD) app.set('trust proxy', 1); // behind HTTPS proxy (Caddy/Nginx): use each visitor's real IP for rate limits
app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'" });
  if (PROD) res.set('Strict-Transport-Security', 'max-age=31536000'); next();
});
const jsonSmall = express.json({ limit: '100kb', verify: (req, _res, buf) => { req.rawBody = buf; } }), jsonBig = express.json({ limit: '2mb' });
app.use((req, res, next) => (['/api/register', '/api/me/photo', '/api/admin/articles/image'].includes(req.path) ? jsonBig : jsonSmall)(req, res, next));
app.use((req, _res, next) => { const c = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('sid='));
  const s = c && unsign(c.slice(4)); req.user = s ? get('SELECT * FROM users WHERE id=?', s.uid) : null;
  if (req.user && ['suspended', 'deactivated', 'deleted'].includes(req.user.status)) req.user = null; next(); });
const need = (req, res, next) => req.user ? next() : res.status(401).json({ error: 'Please log in.' });
const adminOnly = (req, res, next) => req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Admins only.' });

app.post('/api/register', limit(20), wrap(async (req, res) => {
  const { full_name, email, phone, dob, password, photo: photoData, consent } = req.body || {};
  const d = new Date(dob);
  if (!full_name?.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email || '') || String(phone || '').replace(/\D/g, '').length < 7 ||
      isNaN(d) || d >= new Date() || (password || '').length < 8) return res.status(400).json({ error: 'Please check your details. Password needs 8+ characters.' });
  if (consent !== true) return res.status(400).json({ error: 'Please agree to how we use your personal information.' });
  const photo = savePhoto(photoData); if (!photo) return res.status(400).json({ error: 'Please add a profile picture (JPG, PNG or WebP).' });
  const token = rnd();
  try {
    const r = run('INSERT INTO users(email,full_name,phone,dob,photo,consent_at,pass_hash,verify_hash) VALUES(?,?,?,?,?,?,?,?)',
      email.trim(), full_name.trim(), String(phone).trim(), dob, photo, new Date().toISOString(), hashPw(password), sha(token));
    run('UPDATE users SET member_id=? WHERE id=?', 'SH88-' + String(r.lastInsertRowid).padStart(4, '0'), r.lastInsertRowid);
  } catch (e) { fs.rm(path.join(UPLOAD_DIR, photo), () => {}); if (/UNIQUE/.test(e.message)) return res.status(409).json({ error: 'That email is already registered.' }); throw e; }
  mail(email.trim(), 'Verify your Shuffles.88 account', `${APP_URL}/verify?token=${token}`);
  res.status(201).json({ ok: true, message: 'Check your email to verify your account.' });
}));
app.post('/api/verify', wrap(async (req, res) => {
  const u = req.body?.token && get("SELECT id FROM users WHERE verify_hash=? AND status='unverified'", sha(req.body.token));
  if (!u) return res.status(400).json({ error: 'Invalid or used link.' });
  run("UPDATE users SET status='active', verify_hash=NULL WHERE id=?", u.id);
  const m = get('SELECT full_name,member_id FROM users WHERE id=?', u.id);
  notify(u.id, 'account', 'Welcome to Shuffles.88', `Your account is verified. Your member ID is ${m.member_id}.`);
  notifyAdmins('members', 'New member', `${m.full_name} (${m.member_id}) just joined.`);
  res.json({ ok: true });
}));
app.post('/api/login', limit(10), wrap(async (req, res) => {
  const { email, password } = req.body || {};
  const u = email && get('SELECT * FROM users WHERE email=?', email);
  if (!u || !checkPw(password || '', u.pass_hash)) return res.status(401).json({ error: 'Wrong email or password.' });
  if (u.status === 'unverified') return res.status(403).json({ error: 'Please verify your email first.' });
  if (u.status !== 'active') return res.status(403).json({ error: 'This account is not active. Contact Shuffles.88.' });
  res.setHeader('Set-Cookie', `sid=${sign({ uid: u.id, exp: Date.now() + 6048e5 })}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${PROD ? '; Secure' : ''}`);
  res.json({ user: publicUser(u) });
}));
app.post('/api/logout', (_req, res) => { res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0'); res.json({ ok: true }); });
app.post('/api/forgot', limit(10), wrap(async (req, res) => {
  const u = req.body?.email && get("SELECT id,email FROM users WHERE email=? AND status='active'", req.body.email);
  if (u) { const t = rnd(); run('UPDATE users SET reset_hash=?, reset_expires=? WHERE id=?', sha(t), new Date(Date.now() + 36e5).toISOString(), u.id);
    mail(u.email, 'Reset your Shuffles.88 password', `${APP_URL}/reset?token=${t}`); }
  res.json({ ok: true, message: 'If that email is registered, a reset link is on its way.' });
}));
app.post('/api/reset', limit(10), wrap(async (req, res) => {
  const { token, password } = req.body || {};
  const u = token && get('SELECT id,reset_expires FROM users WHERE reset_hash=?', sha(token));
  if (!u || new Date(u.reset_expires) < new Date() || (password || '').length < 8) return res.status(400).json({ error: 'Invalid or expired link.' });
  run('UPDATE users SET pass_hash=?, reset_hash=NULL, reset_expires=NULL WHERE id=?', hashPw(password), u.id); res.json({ ok: true });
}));
app.get('/api/me', need, (req, res) => res.json({ user: publicUser(req.user), membership: membership(req.user.id), chat_unread: chatUnread(req.user.id),
  payments: all('SELECT reference,kind,source,amount_kobo,status,paid_at,period_start,period_end,created_at FROM payments WHERE user_id=? ORDER BY id DESC LIMIT 50', req.user.id) }));
app.get('/api/events', need, (req, res) => res.json({ events: all('SELECT e.*, EXISTS(SELECT 1 FROM checkins c WHERE c.event_id=e.id AND c.user_id=?) AS checked_in FROM events e ORDER BY e.starts_at DESC LIMIT 20', req.user.id) }));

app.post('/api/payments/initialize', need, wrap(async (req, res) => {
  const { kind, event_id } = req.body || {};
  if (!['premium', 'payg'].includes(kind)) return res.status(400).json({ error: 'Unknown payment type.' });
  if (kind === 'payg' && !get('SELECT id FROM events WHERE id=?', event_id)) return res.status(400).json({ error: 'Choose a gaming session.' });
  const amount = Number(setting(kind === 'premium' ? 'premium_price_kobo' : 'payg_price_kobo'));
  if (!amount) return res.status(503).json({ error: 'Prices are not set yet.' });
  if (!PS_KEY) return res.status(503).json({ error: 'Payments are not configured yet.' });
  const reference = `SH88-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  run('INSERT INTO payments(user_id,reference,kind,event_id,amount_kobo) VALUES(?,?,?,?,?)', req.user.id, reference, kind, kind === 'payg' ? event_id : null, amount);
  const r = await paystack('/transaction/initialize', { method: 'POST', body: JSON.stringify({ email: req.user.email, amount, currency: 'NGN', reference, callback_url: APP_URL + '/payment-return.html' }) });
  if (!r.status) return res.status(502).json({ error: 'Could not start payment. Try again.' });
  res.json({ reference, authorization_url: r.data.authorization_url });
}));
app.post('/api/paystack/webhook', (req, res) => { // the trusted way a payment becomes successful
  if (!PS_KEY) return res.sendStatus(503);
  const sig = String(req.headers['x-paystack-signature'] || ''), exp = crypto.createHmac('sha512', PS_KEY).update(req.rawBody || '').digest('hex');
  if (sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) return res.sendStatus(401);
  if (req.body.event === 'charge.success' && req.body.data?.reference) settle(req.body.data.reference, req.body.data);
  res.sendStatus(200);
});
app.get('/api/payments/verify/:ref', need, wrap(async (req, res) => { // fallback after the redirect; still checked with Paystack server-side
  const p = get('SELECT * FROM payments WHERE reference=? AND user_id=?', req.params.ref, req.user.id);
  if (!p) return res.status(404).json({ error: 'Payment not found.' });
  if (p.status === 'pending') { const r = await paystack('/transaction/verify/' + encodeURIComponent(p.reference)); if (r.status && r.data) settle(p.reference, r.data); }
  res.json({ status: get('SELECT status FROM payments WHERE id=?', p.id).status });
}));

app.post('/api/checkin', need, wrap(async (req, res) => {
  if (req.user.status !== 'active') return res.status(403).json({ error: 'Account not active.' });
  const ev = get('SELECT * FROM events WHERE id=?', req.body?.event_id); if (!ev) return res.status(400).json({ error: 'Unknown session.' });
  const t0 = new Date(ev.starts_at).getTime(), t = Date.now();
  if (t < t0 - Number(setting('checkin_opens_hours_before')) * 36e5 || t > t0 + Number(setting('checkin_closes_hours_after')) * 36e5) return res.status(403).json({ error: 'Check-in is not open for this session.' });
  try { run('INSERT INTO checkins(user_id,event_id) VALUES(?,?)', req.user.id, req.body.event_id); }
  catch (e) { if (/UNIQUE/.test(e.message)) return res.status(409).json({ error: 'You are already checked in.' }); throw e; }
  notify(req.user.id, 'checkin', 'Checked in', `You are checked in to ${get('SELECT name FROM events WHERE id=?', req.body.event_id).name}.`);
  res.status(201).json({ ok: true });
}));

// ---- admin
app.get('/api/admin/members', need, adminOnly, (req, res) => {
  const { q = '', status, category } = req.query, like = `%${q}%`;
  let rows = all(`SELECT * FROM users WHERE (full_name LIKE ? OR email LIKE ? OR phone LIKE ? OR member_id LIKE ?) AND status<>'deleted' ${status ? 'AND status=?' : ''} ORDER BY id DESC LIMIT 500`,
    ...[like, like, like, like, ...(status ? [status] : [])]).map(u => ({ ...publicUser(u), membership: membership(u.id) }));
  if (category) rows = rows.filter(r => r.membership.plan === category);
  res.json({ members: rows });
});
app.post('/api/admin/members/:id/status', need, adminOnly, (req, res) => {
  if (!['active', 'suspended', 'deactivated'].includes(req.body?.status)) return res.status(400).json({ error: 'Invalid status.' });
  if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: 'You cannot change your own status.' });
  run('UPDATE users SET status=? WHERE id=?', req.body.status, req.params.id); audit(req.user.id, 'member_status', `${req.params.id}:${req.body.status}`); res.json({ ok: true });
});
app.post('/api/admin/events', need, adminOnly, (req, res) => {
  if (!req.body?.name?.trim() || isNaN(new Date(req.body.starts_at))) return res.status(400).json({ error: 'Name and start time required.' });
  const r = run('INSERT INTO events(name,starts_at) VALUES(?,?)', req.body.name.trim(), new Date(req.body.starts_at).toISOString());
  audit(req.user.id, 'event_created', req.body.name); res.status(201).json({ id: Number(r.lastInsertRowid) });
});
app.post('/api/admin/checkins', need, adminOnly, (req, res) => {
  const { user_id, event_id } = req.body || {};
  if (!get('SELECT id FROM users WHERE id=?', user_id) || !get('SELECT id FROM events WHERE id=?', event_id)) return res.status(400).json({ error: 'Unknown member or session.' });
  try { run('INSERT INTO checkins(user_id,event_id,by_admin) VALUES(?,?,1)', user_id, event_id); } catch { return res.status(409).json({ error: 'Already checked in.' }); }
  audit(req.user.id, 'manual_checkin', `${user_id}:${event_id}`); res.status(201).json({ ok: true });
});
app.get('/api/admin/events/:id/attendance', need, adminOnly, (req, res) => {
  const list = all(`SELECT u.id,u.member_id,u.full_name,c.checked_in_at,c.by_admin FROM checkins c JOIN users u ON u.id=c.user_id WHERE c.event_id=? ORDER BY c.checked_in_at`, req.params.id)
    .map(r => ({ ...r, plan: membership(r.id).plan }));
  res.json({ total: list.length, premium: list.filter(r => r.plan === 'premium').length, pay_as_you_go: list.filter(r => r.plan !== 'premium').length, attendees: list });
});
app.get('/api/admin/settings', need, adminOnly, (_req, res) => res.json(Object.fromEntries(all('SELECT key,value FROM settings').map(r => [r.key, r.value]))));
app.put('/api/admin/settings', need, adminOnly, (req, res) => {
  for (const [k, v] of Object.entries(req.body || {})) { if (!(k in DEFAULTS) || String(v).length > 40) return res.status(400).json({ error: 'Unknown setting: ' + k }); }
  for (const [k, v] of Object.entries(req.body || {})) run('UPDATE settings SET value=? WHERE key=?', String(v), k);
  audit(req.user.id, 'settings_changed', Object.keys(req.body || {}).join(',')); res.json({ ok: true });
});

const jobs = require('./jobs')({ all, get, run, setting, notify, notifyAdmins });
app.get('/api/notifications', need, (req, res) => res.json({ unread: get('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND read_at IS NULL', req.user.id).c,
  notifications: all('SELECT id,category,title,body,read_at,created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50', req.user.id) }));
app.post('/api/notifications/:id/read', need, (req, res) => { run('UPDATE notifications SET read_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=?', req.params.id, req.user.id); res.json({ ok: true }); });
app.get('/api/admin/reports', need, adminOnly, (_req, res) => res.json({ reports: all('SELECT r.id,r.event_id,e.name,r.created_at FROM reports r JOIN events e ON e.id=r.event_id ORDER BY r.id DESC LIMIT 100') }));
app.get('/api/admin/reports/:id', need, adminOnly, (req, res) => { const r = get('SELECT id,event_id,data,text,created_at FROM reports WHERE id=?', req.params.id);
  r ? res.json({ ...r, data: JSON.parse(r.data) }) : res.status(404).json({ error: 'Report not found.' }); });
app.post('/api/admin/jobs/run', need, adminOnly, wrap(async (req, res) => { audit(req.user.id, 'jobs_run_manually'); res.json(await jobs.runAll()); }));
const ctx = { app, express, all, get, run, setting, need, adminOnly, wrap, limit, notify, notifyAdmins, audit, membership, publicUser, savePhoto, sniffExt, UPLOAD_DIR, BACKUP_DIR, db, checkPw };
require('./extra')(ctx); require('./chat')(ctx);
require('./articles')(ctx);
const backup = require('./backup')(ctx), privacy = require('./privacy')(ctx);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], index: 'index.html' }));
app.use((err, _req, res, _next) => { const s = err.status >= 400 && err.status < 500 ? err.status : 500; if (s === 500) console.error(err);
  res.status(s).json({ error: s === 413 ? 'That file is too large.' : s === 500 ? 'Something went wrong.' : 'Bad request.' }); });

if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD && !get("SELECT id FROM users WHERE role='admin'")) {
  const r = run("INSERT INTO users(email,full_name,phone,dob,pass_hash,role,status) VALUES(?,?,?,?,?,'admin','active')", env.ADMIN_EMAIL, 'Administrator', '0000000', '1990-01-01', hashPw(env.ADMIN_PASSWORD));
  run('UPDATE users SET member_id=? WHERE id=?', 'SH88-' + String(r.lastInsertRowid).padStart(4, '0'), r.lastInsertRowid);
}
if (require.main === module) {
  const port = env.PORT || 3000; app.listen(port, () => console.log('Shuffles.88 API on :' + `http://localhost:${port}`));
  const tick = () => { jobs.runAll().catch(e => console.error('jobs failed', e)); try { backup.auto(); privacy.auto(); } catch (e) { console.error('backup or clean-up failed', e); } }; setTimeout(tick, 10000); setInterval(tick, 36e5); // checks hourly
}
module.exports = { app, db, outbox, jobs, backup, privacy };
