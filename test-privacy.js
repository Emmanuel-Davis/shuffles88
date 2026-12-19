'use strict';
// Free premium, backups, data export, erasure and retention clean-up.
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sh88-')), UP = path.join(tmp, 'uploads'), BK = path.join(tmp, 'backups');
Object.assign(process.env, { DB_FILE: ':memory:', SESSION_SECRET: 't', ADMIN_EMAIL: 'admin@shuffles.test', ADMIN_PASSWORD: 'admin-pass-123', UPLOAD_DIR: UP, BACKUP_DIR: BK });
const { DatabaseSync } = require('node:sqlite'), { app, db, outbox, privacy, backup } = require('./server'), PNG = require('./test-helpers'), PNGBUF = Buffer.from(PNG.split(',')[1], 'base64');
(async () => {
  const srv = app.listen(0); await new Promise(r => srv.on('listening', r)); const base = 'http://localhost:' + srv.address().port, jar = {};
  const call = async (who, method, p, body, raw) => { const headers = jar[who] ? { cookie: jar[who] } : {}; let b;
    if (raw) { headers['content-type'] = raw.type; b = raw.buf; } else if (body !== undefined) { headers['content-type'] = 'application/json'; b = JSON.stringify(body); }
    const r = await fetch(base + p, { method, headers, body: b }), sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0];
    const ct = r.headers.get('content-type') || ''; return { status: r.status, headers: r.headers, body: ct.includes('json') ? await r.json() : await r.text() }; };
  const join = async (who, name, email) => { await call(who, 'POST', '/api/register', { full_name: name, email, phone: '08011112222', dob: '1999-01-01', password: 'goodpass123', photo: PNG, consent: true });
    await call(who, 'POST', '/api/verify', { token: outbox.filter(m => m.to === email).pop().text.match(/token=([a-f0-9]+)/)[1] }); await call(who, 'POST', '/api/login', { email, password: 'goodpass123' }); };
  let n = 0; const ok = (name, fn) => { fn(); n++; console.log('  pass -', name); };
  const q = (s, ...a) => db.prepare(s).run(...a), g = (s, ...a) => db.prepare(s).get(...a), uid = e => g('SELECT id FROM users WHERE email=?', e).id;
  await join('ada', 'Ada Obi', 'ada@example.com'); await join('bob', 'Bob Eze', 'bob@example.com'); await join('carl', 'Carl Uba', 'carl@example.com');
  await call('admin', 'POST', '/api/login', { email: 'admin@shuffles.test', password: 'admin-pass-123' }); const ada = uid('ada@example.com'), bob = uid('bob@example.com'), adminId = g("SELECT id FROM users WHERE role='admin'").id;

  // ----- free premium
  let r = await call('admin', 'POST', `/api/admin/members/${ada}/grant-premium`, { days: 10, reason: 'Founding member' }); ok('admin gives a member 10 days of free premium', () => assert.equal(r.status, 201));
  r = await call('ada', 'GET', '/api/me'); ok('member is premium with the days left', () => { assert.equal(r.body.membership.premium_active, true); assert.equal(r.body.membership.days_left, 10); });
  ok('it is recorded as a ₦0 complimentary payment', () => { assert.equal(r.body.payments[0].source, 'admin_grant'); assert.equal(r.body.payments[0].amount_kobo, 0); });
  await call('admin', 'POST', `/api/admin/members/${ada}/grant-premium`, { days: 10 }); r = await call('ada', 'GET', '/api/me'); ok('a second grant adds on after the first', () => assert.equal(r.body.membership.days_left, 20));
  r = await call('admin', 'POST', `/api/admin/members/${ada}/grant-premium`, { days: 0 }); ok('invalid number of days rejected', () => assert.equal(r.status, 400));
  r = await call('bob', 'POST', `/api/admin/members/${ada}/grant-premium`, { days: 5 }); ok('members cannot give themselves premium', () => assert.equal(r.status, 403));
  r = await call('ada', 'GET', '/api/notifications'); ok('member is told about it', () => assert.ok(r.body.notifications.some(x => x.title === 'Premium membership granted')));
  r = await call('admin', 'GET', '/api/admin/overview'); ok('free premium does not count as revenue', () => assert.equal(r.body.received_total_kobo, 0));
  ok('grants are audit-logged', () => assert.equal(g("SELECT COUNT(*) c FROM audit_log WHERE action='premium_granted'").c, 2));
  r = await call('admin', 'POST', `/api/admin/members/${ada}/revoke-premium`); ok('admin can end free premium', () => assert.equal(r.status, 200));
  r = await call('ada', 'GET', '/api/me'); ok('member is no longer premium', () => assert.equal(r.body.membership.premium_active, false));
  r = await call('admin', 'POST', `/api/admin/members/${ada}/revoke-premium`); ok('ending twice is refused', () => assert.equal(r.status, 400));

  // ----- export and erasure
  const up = (await call('ada', 'POST', '/api/chat/upload', undefined, { type: 'image/png', buf: PNGBUF })).body.file; await call('ada', 'POST', '/api/chat/messages', { kind: 'image', media: up, body: 'my table' });
  const ev = (await call('admin', 'POST', '/api/admin/events', { name: 'Tonight', starts_at: new Date().toISOString() })).body.id; await call('ada', 'POST', '/api/checkin', { event_id: ev });
  q("INSERT INTO payments(user_id,reference,kind,amount_kobo,status,paid_at,period_start,period_end) VALUES(?,?,?,?,?,?,?,?)", ada, 'PAID1', 'premium', 500000, 'success', new Date().toISOString(), new Date().toISOString(), new Date(Date.now() + 864e5).toISOString());
  const photo = g('SELECT photo FROM users WHERE id=?', ada).photo;
  r = await call('ada', 'GET', '/api/me/export'); const mine = r.body, raw = JSON.stringify(r.body);
  ok('member can download all their data', () => { assert.match(r.headers.get('content-disposition'), /attachment/); assert.equal(mine.profile.email, 'ada@example.com'); assert.ok(mine.payments.length >= 2); assert.equal(mine.chat_messages.length, 1); assert.equal(mine.attendance.length, 1); });
  ok('the export contains no password data', () => assert.ok(!raw.includes('pass_hash') && !raw.includes('scrypt')));
  r = await call('bob', 'GET', `/api/admin/members/${ada}/export`); ok('members cannot export other people', () => assert.equal(r.status, 403));
  r = await call('admin', 'GET', `/api/admin/members/${ada}/export`); ok('admin can export a member’s data on request', () => assert.equal(r.status, 200));
  r = await call('admin', 'POST', `/api/admin/members/${ada}/erase`, { confirm: 'wrong' }); ok('erasure needs the member ID typed exactly', () => assert.equal(r.status, 400));
  r = await call('admin', 'POST', `/api/admin/members/${adminId}/erase`, { confirm: 'x' }); ok('admin accounts cannot be erased', () => assert.equal(r.status, 400));
  r = await call('admin', 'POST', `/api/admin/members/${ada}/erase`, { confirm: g('SELECT member_id FROM users WHERE id=?', ada).member_id }); ok('admin erases a member', () => assert.equal(r.status, 200));
  const row = g('SELECT * FROM users WHERE id=?', ada);
  ok('name, email, phone, birth date and picture are gone', () => { assert.equal(row.full_name, 'Deleted member'); assert.match(row.email, /^deleted-\d+@deleted\.invalid$/); assert.equal(row.phone, ''); assert.equal(row.dob, '1900-01-01'); assert.equal(row.photo, null); assert.equal(row.status, 'deleted'); });
  ok('their picture and chat files are removed from disk', () => { assert.equal(fs.existsSync(path.join(UP, photo)), false); assert.equal(fs.existsSync(path.join(UP, up)), false); });
  ok('their chat messages are gone', () => assert.equal(g('SELECT COUNT(*) c FROM chat_messages WHERE user_id=?', ada).c, 0));
  ok('payment and attendance records are kept', () => { assert.ok(g('SELECT COUNT(*) c FROM payments WHERE user_id=?', ada).c >= 2); assert.equal(g('SELECT COUNT(*) c FROM checkins WHERE user_id=?', ada).c, 1); });
  r = await call('x', 'POST', '/api/login', { email: 'ada@example.com', password: 'goodpass123' }); ok('they can no longer log in', () => assert.equal(r.status, 401));
  r = await call('ada', 'GET', '/api/me'); ok('their open session stops working', () => assert.equal(r.status, 401));
  r = await call('admin', 'GET', '/api/admin/members'); ok('erased members disappear from the member list', () => assert.ok(!r.body.members.some(m => m.id === ada)));
  r = await call('bob', 'POST', '/api/me/delete', { password: 'nope', confirm: 'DELETE' }); ok('self-delete needs the right password', () => assert.equal(r.status, 401));
  r = await call('bob', 'POST', '/api/me/delete', { password: 'goodpass123' }); ok('self-delete needs the DELETE confirmation', () => assert.equal(r.status, 401));
  r = await call('bob', 'POST', '/api/me/delete', { password: 'goodpass123', confirm: 'DELETE' }); ok('member can delete their own account', () => assert.equal(r.status, 200));
  r = await call('bob', 'GET', '/api/me'); ok('and is logged out straight away', () => assert.equal(r.status, 401));
  r = await call('admin', 'POST', '/api/me/delete', { password: 'admin-pass-123', confirm: 'DELETE' }); ok('the admin account cannot be deleted by self-service', () => assert.equal(r.status, 403));

  // ----- retention
  const old = d => new Date(Date.now() - d * 864e5).toISOString(), file = n => { fs.writeFileSync(path.join(UP, n), 'x'); return n; };
  const oldMsg = q('INSERT INTO chat_messages(user_id,kind,body,media,created_at) VALUES(?,?,?,?,?)', adminId, 'image', null, file('old-media.png'), old(400)).lastInsertRowid;
  q('INSERT INTO chat_messages(user_id,kind,body,created_at) VALUES(?,?,?,?)', adminId, 'text', 'recent', old(1));
  q('INSERT INTO notifications(user_id,category,title,body,created_at) VALUES(?,?,?,?,?)', adminId, 'x', 'old note', 'b', old(100).slice(0, 19).replace('T', ' '));
  q("INSERT INTO users(email,full_name,phone,dob,pass_hash,status,created_at) VALUES('stale@x.co','Stale','1','2000-01-01','x:y','unverified',?)", old(10).slice(0, 19).replace('T', ' '));
  q("INSERT INTO audit_log(action,created_at) VALUES('ancient',?)", old(1500).slice(0, 19).replace('T', ' '));
  q('INSERT INTO uploads(file,user_id,kind,created_at) VALUES(?,?,?,?)', file('unused.png'), adminId, 'image', old(2).slice(0, 19).replace('T', ' '));
  const out = privacy.purge();
  ok('old chat messages and their media are removed', () => { assert.equal(out.chat_messages, 1); assert.equal(fs.existsSync(path.join(UP, 'old-media.png')), false); assert.equal(g('SELECT COUNT(*) c FROM chat_messages WHERE body=?', 'recent').c, 1); });
  ok('old notifications, stale sign-ups, old logs and unused uploads are removed', () => { assert.ok(out.notifications >= 1); assert.equal(out.unverified_signups, 1); assert.ok(out.audit_entries >= 1); assert.equal(out.unused_uploads, 1); assert.equal(fs.existsSync(path.join(UP, 'unused.png')), false); });
  q('INSERT INTO chat_messages(user_id,kind,body,created_at) VALUES(?,?,?,?)', adminId, 'text', 'ancient chat', old(900)); await call('admin', 'PUT', '/api/admin/settings', { retention_chat_days: 0 }); privacy.purge();
  ok('setting a limit to 0 keeps that data forever', () => assert.equal(g('SELECT COUNT(*) c FROM chat_messages WHERE body=?', 'ancient chat').c, 1));
  const first = privacy.auto(), second = privacy.auto(); ok('the daily clean-up runs only once a day', () => { assert.ok(!first.skipped); assert.equal(second.skipped, 'done today'); });
  await call('admin', 'PUT', '/api/admin/settings', { retention_enabled: 0 }); ok('the daily clean-up can be switched off', () => assert.equal(privacy.auto().skipped, 'off')); await call('admin', 'PUT', '/api/admin/settings', { retention_enabled: 1 });
  q("INSERT INTO users(email,full_name,phone,dob,pass_hash,status,member_id,created_at) VALUES('dormant@x.co','Dormant Dan','1','2000-01-01','x:y','active','SH88-9001',?)", new Date(Date.now() - 900 * 864e5).toISOString().slice(0, 19).replace('T', ' '));
  r = await call('admin', 'GET', '/api/admin/privacy/inactive'); ok('members inactive for 24+ months are listed for review', () => { assert.ok(r.body.members.some(m => m.member_id === 'SH88-9001')); assert.ok(!r.body.members.some(m => m.full_name === 'Carl Uba')); });
  r = await call('carl', 'GET', '/api/admin/privacy/inactive'); ok('members cannot open privacy tools', () => assert.equal(r.status, 403));

  // ----- backups
  r = await call('admin', 'POST', '/api/admin/backups'); const name = r.body.name; ok('admin makes a backup on demand', () => assert.equal(r.status, 201));
  const copy = new DatabaseSync(path.join(BK, name, 'shuffles.db'));
  ok('the backup contains the same data as the live database', () => assert.equal(copy.prepare('SELECT COUNT(*) c FROM users').get().c, g('SELECT COUNT(*) c FROM users').c));
  ok('uploaded files are copied too', () => assert.ok(fs.existsSync(path.join(BK, name, 'uploads')))); copy.close();
  r = await call('admin', 'GET', '/api/admin/backups'); ok('backups are listed', () => assert.equal(r.body.backups[0].name, name));
  r = await call('admin', 'GET', `/api/admin/backups/${name}/database`); ok('admin can download a backup database', () => assert.equal(r.status, 200));
  r = await call('carl', 'GET', `/api/admin/backups/${name}/database`); ok('members cannot download backups', () => assert.equal(r.status, 403));
  r = await call('admin', 'GET', '/api/admin/backups/..%2Fserver.js/database'); ok('backup downloads cannot reach other files', () => assert.equal(r.status, 404));
  await call('admin', 'PUT', '/api/admin/settings', { backup_keep: 2 }); await call('admin', 'POST', '/api/admin/backups'); await call('admin', 'POST', '/api/admin/backups');
  ok('only the newest backups are kept', () => assert.equal(backup.list().length, 2));
  fs.rmSync(BK, { recursive: true, force: true }); const noon = new Date('2026-12-18T10:00:00Z');
  ok('automatic backup is skipped before 2am', () => assert.equal(backup.auto(new Date('2026-12-18T00:30:00Z')).skipped, 'not due'));
  ok('automatic backup runs after 2am', () => assert.ok(backup.auto(noon).created));
  ok('and only once per day', () => assert.equal(backup.auto(noon).skipped, 'not due'));
  console.log(`\n${n} checks passed`); srv.close(); process.exit(0);
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
