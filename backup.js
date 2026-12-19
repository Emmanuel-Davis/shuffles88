'use strict';
// Backups: a consistent copy of the database plus the uploaded files, with automatic nightly runs.
const fs = require('node:fs'), path = require('node:path');
module.exports = ({ app, db, run, get, setting, need, adminOnly, audit, UPLOAD_DIR, BACKUP_DIR }) => {
  const NAME = /^shuffles-\d{4}-\d{2}-\d{2}-\d{6}(-\d{3})?$/, tz = () => setting('timezone') || 'Africa/Lagos';
  const state = k => get('SELECT value FROM system_state WHERE key=?', k)?.value;
  const setState = (k, v) => run('INSERT INTO system_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, v);
  const list = () => !fs.existsSync(BACKUP_DIR) ? [] : fs.readdirSync(BACKUP_DIR).filter(n => NAME.test(n) && fs.existsSync(path.join(BACKUP_DIR, n, 'shuffles.db'))).sort().reverse()
    .map(n => ({ name: n, db_bytes: fs.statSync(path.join(BACKUP_DIR, n, 'shuffles.db')).size, created_at: `${n.slice(9, 19)}T${n.slice(20, 22)}:${n.slice(22, 24)}:${n.slice(24, 26)}Z` }));
  function create(adminId) {
    const mk = () => { const d = new Date().toISOString(); return `shuffles-${d.slice(0, 10)}-${d.slice(11, 19).replace(/:/g, '')}-${d.slice(20, 23)}`; };
    fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 }); let name = mk();
    while (fs.existsSync(path.join(BACKUP_DIR, name))) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3); name = mk(); }
    const dir = path.join(BACKUP_DIR, name); fs.mkdirSync(dir, { mode: 0o700 });
    db.exec(`VACUUM INTO '${path.join(dir, 'shuffles.db').replace(/'/g, "''")}'`); // safe snapshot even while the site is in use
    fs.cpSync(UPLOAD_DIR, path.join(dir, 'uploads'), { recursive: true });
    for (const old of list().slice(Math.max(1, Number(setting('backup_keep')) || 14))) fs.rmSync(path.join(BACKUP_DIR, old.name), { recursive: true, force: true });
    audit(adminId ?? null, 'backup_created', name); return name;
  }
  function auto(now = new Date()) {
    if (setting('backup_enabled') === '0') return { skipped: 'off' };
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(now), hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz(), hour: '2-digit', hourCycle: 'h23' }).format(now));
    if (hour < 2 || state('last_backup_date') === today) return { skipped: 'not due' };
    const name = create(null); setState('last_backup_date', today); return { created: name };
  }
  app.get('/api/admin/backups', need, adminOnly, (_req, res) => res.json({ backups: list(), keep: Number(setting('backup_keep')) }));
  app.post('/api/admin/backups', need, adminOnly, (req, res) => res.status(201).json({ name: create(req.user.id) }));
  app.get('/api/admin/backups/:name/database', need, adminOnly, (req, res) => {
    const f = NAME.test(req.params.name) && path.join(BACKUP_DIR, req.params.name, 'shuffles.db'); if (!f || !fs.existsSync(f)) return res.status(404).json({ error: 'Backup not found.' });
    audit(req.user.id, 'backup_downloaded', req.params.name); res.download(f, req.params.name + '.db');
  });
  return { create, list, auto };
};
