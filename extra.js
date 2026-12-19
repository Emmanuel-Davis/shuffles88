'use strict';
// Profile, public info and admin dashboard endpoints.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
module.exports = ({ app, all, get, run, setting, need, adminOnly, membership, publicUser, savePhoto, notify, audit, UPLOAD_DIR }) => {
  const num = k => Number(setting(k)), tzName = () => setting('timezone') || 'Africa/Lagos';
  const ymd = d => new Intl.DateTimeFormat('en-CA', { timeZone: tzName() }).format(d);
  const utc = s => new Date(/[TZ]/.test(s) ? s : s.replace(' ', 'T') + 'Z');
  const leap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const nextBirthdays = within => {
    const [Y, M, D] = ymd(new Date()).split('-').map(Number), today = Date.UTC(Y, M - 1, D);
    return all("SELECT id,full_name,member_id,dob,photo FROM users WHERE status='active' AND role='member'").map(u => {
      const [by, bm, bd] = u.dob.split('-').map(Number), at = y => Date.UTC(y, bm - 1, bm === 2 && bd === 29 && !leap(y) ? 28 : bd);
      let y = Y; if (at(y) < today) y++;
      return { ...u, next: new Date(at(y)).toISOString().slice(0, 10), days: Math.round((at(y) - today) / 864e5), turns: y - by };
    }).filter(u => u.days <= within).sort((a, b) => a.days - b.days);
  };
  app.get('/api/public/info', (_req, res) => res.json(Object.fromEntries(['premium_price_kobo', 'payg_price_kobo', 'premium_period_days', 'chat_max_image_mb', 'chat_max_video_mb', 'chat_max_audio_mb', 'checkin_opens_hours_before', 'checkin_closes_hours_after'].map(k => [k, num(k)]))));
  app.patch('/api/me', need, (req, res) => {
    const { full_name, phone } = req.body || {};
    if (!full_name?.trim() || String(phone || '').replace(/\D/g, '').length < 7) return res.status(400).json({ error: 'Please check your name and phone number.' });
    run('UPDATE users SET full_name=?, phone=? WHERE id=?', full_name.trim(), String(phone).trim(), req.user.id); res.json({ ok: true });
  });
  app.post('/api/me/photo', need, (req, res) => {
    const f = savePhoto(req.body?.photo); if (!f) return res.status(400).json({ error: 'Please choose a JPG, PNG or WebP picture.' });
    if (req.user.photo) fs.rm(path.join(UPLOAD_DIR, req.user.photo), () => {});
    run('UPDATE users SET photo=? WHERE id=?', f, req.user.id); res.json({ photo: f });
  });
  app.get('/api/admin/overview', need, adminOnly, (_req, res) => {
    const days = num('payment_reminder_days'), today = ymd(new Date());
    const mem = all("SELECT id,full_name,member_id,status FROM users WHERE role='member' AND status<>'deleted'").map(u => ({ ...u, m: membership(u.id) })), active = mem.filter(u => u.status === 'active');
    const sum = q => all(q).reduce((s, r) => s + r.amount_kobo, 0);
    res.json({ total: mem.length, active: active.length, premium: active.filter(u => u.m.premium_active).length, pay_as_you_go: active.filter(u => !u.m.premium_active).length, inactive: mem.length - active.length,
      checkins_today: all("SELECT checked_in_at FROM checkins WHERE datetime(checked_in_at) > datetime('now','-2 day')").filter(c => ymd(utc(c.checked_in_at)) === today).length,
      received_total_kobo: sum("SELECT amount_kobo FROM payments WHERE status='success'"), received_30d_kobo: sum("SELECT amount_kobo FROM payments WHERE status='success' AND datetime(paid_at) > datetime('now','-30 day')"),
      overdue: active.filter(u => u.m.overdue).map(u => ({ full_name: u.full_name, member_id: u.member_id, expired: u.m.expires_at })),
      renewals: active.filter(u => u.m.premium_active && u.m.days_left <= days).map(u => ({ full_name: u.full_name, member_id: u.member_id, due: u.m.next_due, days_left: u.m.days_left })),
      birthdays: nextBirthdays(30).slice(0, 5) });
  });
  app.get('/api/admin/birthdays', need, adminOnly, (req, res) => res.json({ birthdays: nextBirthdays(Math.min(Number(req.query.days) || 60, 366)) }));
  app.get('/api/admin/payments', need, adminOnly, (req, res) => {
    const like = `%${String(req.query.q || '')}%`, where = ['(u.full_name LIKE ? OR u.member_id LIKE ? OR p.reference LIKE ?)'], args = [like, like, like];
    if (req.query.status) { where.push('p.status=?'); args.push(String(req.query.status)); } if (req.query.kind) { where.push('p.kind=?'); args.push(String(req.query.kind)); }
    res.json({ payments: all(`SELECT p.reference,p.kind,p.source,p.amount_kobo,p.status,p.paid_at,p.period_end,p.created_at,u.id uid,u.full_name,u.member_id FROM payments p JOIN users u ON u.id=p.user_id WHERE ${where.join(' AND ')} ORDER BY p.id DESC LIMIT 200`, ...args) });
  });
  app.get('/api/admin/members/:id', need, adminOnly, (req, res) => {
    const u = get('SELECT * FROM users WHERE id=?', req.params.id); if (!u) return res.status(404).json({ error: 'Member not found.' });
    res.json({ user: { ...publicUser(u), created_at: u.created_at, consent_at: u.consent_at }, membership: membership(u.id),
      payments: all('SELECT reference,kind,source,amount_kobo,status,paid_at,period_end,created_at FROM payments WHERE user_id=? ORDER BY id DESC LIMIT 100', u.id),
      checkins: all('SELECT e.name,e.starts_at,c.checked_in_at,c.by_admin FROM checkins c JOIN events e ON e.id=c.event_id WHERE c.user_id=? ORDER BY c.id DESC LIMIT 100', u.id) });
  });
  app.get('/api/admin/events/:id/attendance.csv', need, adminOnly, (req, res) => {
    const ev = get('SELECT * FROM events WHERE id=?', req.params.id); if (!ev) return res.status(404).json({ error: 'Session not found.' });
    const rows = all('SELECT u.id,u.member_id,u.full_name,u.email,u.phone,c.checked_in_at,c.by_admin FROM checkins c JOIN users u ON u.id=c.user_id WHERE c.event_id=? ORDER BY c.checked_in_at', ev.id)
      .map(r => [r.member_id, r.full_name, r.email, r.phone, membership(r.id).plan, r.checked_in_at, r.by_admin ? 'manual' : 'self']);
    const cell = v => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    const csv = [['Member ID', 'Name', 'Email', 'Phone', 'Plan', 'Checked in (UTC)', 'How'], ...rows].map(r => r.map(cell).join(',')).join('\r\n');
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="attendance-${ev.id}.csv"` }).send(csv);
  });
  app.post('/api/admin/members/:id/grant-premium', need, adminOnly, (req, res) => { // free (complimentary) premium, recorded like a ₦0 payment
    const u = get("SELECT * FROM users WHERE id=? AND role='member' AND status='active'", req.params.id), days = Math.floor(Number(req.body?.days));
    if (!u) return res.status(404).json({ error: 'Active member not found.' }); if (!(days >= 1 && days <= 366)) return res.status(400).json({ error: 'Choose between 1 and 366 days.' });
    const last = get("SELECT MAX(period_end) AS e FROM payments WHERE user_id=? AND kind='premium' AND status='success'", u.id)?.e, now = new Date();
    const start = last && new Date(last) > now ? new Date(last) : now, end = new Date(+start + days * 864e5);
    run("INSERT INTO payments(user_id,reference,kind,source,amount_kobo,status,paid_at,period_start,period_end) VALUES(?,?,'premium','admin_grant',0,'success',?,?,?)",
      u.id, `GRANT-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`, now.toISOString(), start.toISOString(), end.toISOString());
    audit(req.user.id, 'premium_granted', `${u.member_id}:${days}d:${String(req.body?.reason || '').slice(0, 200)}`);
    notify(u.id, 'payment', 'Premium membership granted', `An admin has given you ${days} days of Premium membership. It runs until ${new Intl.DateTimeFormat('en-GB', { timeZone: tzName(), day: 'numeric', month: 'long', year: 'numeric' }).format(end)}.`, true);
    res.status(201).json({ ok: true, until: end.toISOString() });
  });
  app.post('/api/admin/members/:id/revoke-premium', need, adminOnly, (req, res) => {
    const now = new Date().toISOString(), u = get('SELECT member_id FROM users WHERE id=?', req.params.id);
    const r = u && run("UPDATE payments SET status='revoked', period_end=? WHERE user_id=? AND source='admin_grant' AND status='success' AND datetime(period_end) > datetime(?)", now, req.params.id, now);
    if (!r || !r.changes) return res.status(400).json({ error: 'This member has no active free premium.' });
    audit(req.user.id, 'premium_revoked', u.member_id); res.json({ ok: true });
  });
};
