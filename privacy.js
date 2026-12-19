'use strict';
// Data protection: export, erasure, retention clean-up, and inactive-member review.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
module.exports = ({ app, all, get, run, setting, need, adminOnly, audit, checkPw, UPLOAD_DIR }) => {
  const num = k => Number(setting(k)), rm = f => { if (f) fs.rmSync(path.join(UPLOAD_DIR, f), { force: true }); };
  const utc = s => new Date(/[TZ]/.test(s) ? s : s.replace(' ', 'T') + 'Z'), tz = () => setting('timezone') || 'Africa/Lagos';
  const ymd = d => new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(d);
  const state = k => get('SELECT value FROM system_state WHERE key=?', k)?.value;
  const setState = (k, v) => run('INSERT INTO system_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, v);

  const exportData = uid => ({ exported_at: new Date().toISOString(), note: 'Pictures, videos and voice notes you shared are not included in this file. Ask an admin if you need them.',
    profile: get('SELECT member_id,email,full_name,phone,dob,role,status,consent_at,created_at FROM users WHERE id=?', uid),
    payments: all('SELECT reference,kind,source,amount_kobo,status,paid_at,period_start,period_end,created_at FROM payments WHERE user_id=?', uid),
    attendance: all('SELECT e.name,e.starts_at,c.checked_in_at,c.by_admin FROM checkins c JOIN events e ON e.id=c.event_id WHERE c.user_id=?', uid),
    notifications: all('SELECT category,title,body,read_at,created_at FROM notifications WHERE user_id=?', uid),
    chat_messages: all('SELECT kind,body,created_at FROM chat_messages WHERE user_id=? AND deleted_at IS NULL', uid) });

  function erase(uid, adminId) { // removes personal data; keeps payment and attendance records without a name
    const u = get('SELECT * FROM users WHERE id=?', uid); if (!u || u.role === 'admin') return false; if (u.status === 'deleted') return true;
    const files = [u.photo, ...all('SELECT media FROM chat_messages WHERE user_id=? AND media IS NOT NULL', uid).map(r => r.media), ...all('SELECT file FROM uploads WHERE user_id=?', uid).map(r => r.file)];
    run('BEGIN');
    try {
      run('DELETE FROM chat_reports WHERE reporter_id=? OR message_id IN (SELECT id FROM chat_messages WHERE user_id=?)', uid, uid);
      for (const t of ['chat_messages', 'uploads', 'notifications', 'reminders', 'chat_reads']) run(`DELETE FROM ${t} WHERE user_id=?`, uid);
      run('DELETE FROM chat_blocks WHERE blocker_id=? OR blocked_id=?', uid, uid);
      run(`UPDATE users SET full_name='Deleted member', email='deleted-'||id||'@deleted.invalid', phone='', dob='1900-01-01', photo=NULL, consent_at=NULL, chat_muted=0, status='deleted',
        pass_hash=?, verify_hash=NULL, reset_hash=NULL, reset_expires=NULL WHERE id=?`, crypto.randomBytes(16).toString('hex') + ':' + crypto.randomBytes(64).toString('hex'), uid);
      run('COMMIT');
    } catch (e) { run('ROLLBACK'); throw e; }
    files.forEach(rm); audit(adminId ?? null, 'member_erased', u.member_id); return true;
  }

  function purge(now = new Date()) {
    const iso = d => new Date(+now - d * 864e5).toISOString(), out = {};
    const cd = num('retention_chat_days');
    if (cd > 0) { const old = all('SELECT id,media FROM chat_messages WHERE datetime(created_at) < datetime(?)', iso(cd));
      for (const m of old) { run('DELETE FROM chat_reports WHERE message_id=?', m.id); run('DELETE FROM chat_messages WHERE id=?', m.id); rm(m.media); } out.chat_messages = old.length; }
    const nd = num('retention_notifications_days'); if (nd > 0) out.notifications = run('DELETE FROM notifications WHERE datetime(created_at) < datetime(?)', iso(nd)).changes;
    const ud = num('retention_unverified_days');
    if (ud > 0) { const un = all("SELECT id,photo FROM users WHERE status='unverified' AND datetime(created_at) < datetime(?)", iso(ud)); for (const u of un) { run('DELETE FROM users WHERE id=?', u.id); rm(u.photo); } out.unverified_signups = un.length; }
    const ad = num('retention_audit_days'); if (ad > 0) out.audit_entries = run('DELETE FROM audit_log WHERE datetime(created_at) < datetime(?)', iso(ad)).changes;
    const stale = all('SELECT file FROM uploads WHERE datetime(created_at) < datetime(?)', iso(1)); for (const f of stale) { rm(f.file); run('DELETE FROM uploads WHERE file=?', f.file); } out.unused_uploads = stale.length;
    run('UPDATE users SET reset_hash=NULL, reset_expires=NULL WHERE reset_expires IS NOT NULL AND datetime(reset_expires) < datetime(?)', now.toISOString());
    return out;
  }
  function auto(now = new Date()) {
    if (setting('retention_enabled') === '0') return { skipped: 'off' };
    const today = ymd(now); if (state('last_retention_date') === today) return { skipped: 'done today' };
    const out = purge(now); setState('last_retention_date', today); if (Object.values(out).some(Boolean)) audit(null, 'retention_purge', JSON.stringify(out)); return out;
  }
  function inactive() {
    const months = num('retention_inactive_months'); if (!months) return { months, members: [] };
    const cut = new Date(); cut.setMonth(cut.getMonth() - months);
    return { months, members: all("SELECT id,member_id,full_name,email,photo,created_at FROM users WHERE role='member' AND status IN ('active','suspended','deactivated')").map(u => {
      const ci = get('SELECT MAX(checked_in_at) m FROM checkins WHERE user_id=?', u.id).m, pa = get("SELECT MAX(paid_at) m FROM payments WHERE user_id=? AND status='success'", u.id).m;
      return { ...u, last_active: new Date(Math.max(...[u.created_at, ci, pa].filter(Boolean).map(utc))).toISOString() }; }).filter(u => new Date(u.last_active) < cut) };
  }

  const download = (res, name, data) => res.set({ 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${name}"` }).send(JSON.stringify(data, null, 2));
  app.get('/api/me/export', need, (req, res) => download(res, 'my-shuffles88-data.json', exportData(req.user.id)));
  app.post('/api/me/delete', need, (req, res) => {
    if (req.user.role === 'admin') return res.status(403).json({ error: 'Admin accounts cannot be deleted here.' });
    if (req.body?.confirm !== 'DELETE' || !checkPw(String(req.body?.password || ''), req.user.pass_hash)) return res.status(401).json({ error: 'Your password is not correct.' });
    erase(req.user.id, null); res.set('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0').json({ ok: true });
  });
  app.get('/api/admin/members/:id/export', need, adminOnly, (req, res) => { const u = get('SELECT member_id FROM users WHERE id=?', req.params.id); if (!u) return res.status(404).json({ error: 'Member not found.' });
    audit(req.user.id, 'member_data_exported', u.member_id); download(res, `${u.member_id}-data.json`, exportData(Number(req.params.id))); });
  app.post('/api/admin/members/:id/erase', need, adminOnly, (req, res) => {
    const u = get('SELECT member_id,role FROM users WHERE id=?', req.params.id); if (!u || u.role === 'admin') return res.status(400).json({ error: 'This account cannot be erased here.' });
    if (req.body?.confirm !== u.member_id) return res.status(400).json({ error: 'Type the member ID exactly to confirm.' });
    erase(Number(req.params.id), req.user.id); res.json({ ok: true });
  });
  app.get('/api/admin/privacy/inactive', need, adminOnly, (_req, res) => res.json(inactive()));
  app.post('/api/admin/privacy/run', need, adminOnly, (req, res) => { const out = purge(); audit(req.user.id, 'retention_run_manually', JSON.stringify(out)); res.json(out); });
  return { exportData, erase, purge, auto, inactive };
};
