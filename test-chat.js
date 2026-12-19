'use strict';
// Chat, media, moderation, admin tools, security headers (real API, in-memory database).
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
Object.assign(process.env, { DB_FILE: ':memory:', SESSION_SECRET: 't', ADMIN_EMAIL: 'admin@shuffles.test', ADMIN_PASSWORD: 'admin-pass-123', UPLOAD_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'sh88-')) });
const { app, db, outbox } = require('./server');
const PNG = require('./test-helpers'), PNGBUF = Buffer.from(PNG.split(',')[1], 'base64');
(async () => {
  const srv = app.listen(0); await new Promise(r => srv.on('listening', r)); const base = 'http://localhost:' + srv.address().port, jar = {};
  const call = async (who, method, p, body, raw) => { const headers = jar[who] ? { cookie: jar[who] } : {}; let b;
    if (raw) { headers['content-type'] = raw.type; b = raw.buf; } else if (body !== undefined) { headers['content-type'] = 'application/json'; b = JSON.stringify(body); }
    const r = await fetch(base + p, { method, headers, body: b }), sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0];
    const ct = r.headers.get('content-type') || ''; return { status: r.status, headers: r.headers, body: ct.includes('json') ? await r.json() : await r.text() }; };
  const join = async (who, name, email, dob = '1999-01-01') => { await call(who, 'POST', '/api/register', { full_name: name, email, phone: '08011112222', dob, password: 'goodpass123', photo: PNG, consent: true });
    await call(who, 'POST', '/api/verify', { token: outbox.filter(m => m.to === email).pop().text.match(/token=([a-f0-9]+)/)[1] }); await call(who, 'POST', '/api/login', { email, password: 'goodpass123' }); };
  let n = 0; const ok = (name, fn) => { fn(); n++; console.log('  pass -', name); };
  const mmdd = off => { const t = new Date(); return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + off)).toISOString().slice(5, 10); };
  await join('ada', 'Ada Obi', 'ada@example.com'); await join('bob', 'Bob Eze', 'bob@example.com'); await join('cake', '=1+1', 'cake@example.com', '1990-' + mmdd(3));
  await call('admin', 'POST', '/api/login', { email: 'admin@shuffles.test', password: 'admin-pass-123' });
  const id = e => db.prepare('SELECT id FROM users WHERE email=?').get(e).id, ada = id('ada@example.com'), bob = id('bob@example.com');

  let r = await call('ada', 'POST', '/api/chat/messages', { kind: 'text', body: 'Hello everyone 🎲' }); ok('member posts a text message with emoji', () => assert.equal(r.status, 201));
  r = await call('ada', 'POST', '/api/chat/messages', { kind: 'text', body: '   ' }); ok('empty message rejected', () => assert.equal(r.status, 400));
  r = await call('ada', 'POST', '/api/chat/messages', { kind: 'text', body: 'x'.repeat(1001) }); ok('over-long message rejected', () => assert.equal(r.status, 400));
  r = await call('bob', 'GET', '/api/chat/messages'); ok('other members see it with sender name and photo', () => { assert.equal(r.body.messages[0].user.name, 'Ada Obi'); assert.ok(r.body.messages[0].user.photo); });
  r = await call('anon', 'GET', '/api/chat/messages'); ok('logged-out visitors cannot read chat', () => assert.equal(r.status, 401));
  r = await call('ada', 'POST', '/api/chat/messages', { kind: 'sticker', body: 'fire' }); ok('sticker accepted', () => assert.equal(r.status, 201));
  r = await call('ada', 'POST', '/api/chat/messages', { kind: 'sticker', body: '<script>' }); ok('unknown sticker rejected', () => assert.equal(r.status, 400));

  r = await call('ada', 'POST', '/api/chat/upload', undefined, { type: 'image/png', buf: PNGBUF }); const f1 = r.body.file; ok('picture upload accepted', () => { assert.equal(r.status, 201); assert.equal(r.body.kind, 'image'); });
  r = await call('ada', 'POST', '/api/chat/upload', undefined, { type: 'image/png', buf: Buffer.from('<?php echo 1; ?>') }); ok('disguised file rejected (content does not match type)', () => assert.equal(r.status, 400));
  r = await call('ada', 'POST', '/api/chat/upload', undefined, { type: 'application/x-msdownload', buf: Buffer.from('MZ....') }); ok('program files rejected', () => assert.equal(r.status, 400));
  await call('admin', 'PUT', '/api/admin/settings', { chat_max_image_mb: 1 });
  r = await call('ada', 'POST', '/api/chat/upload', undefined, { type: 'image/png', buf: Buffer.concat([PNGBUF, Buffer.alloc(1.2e6)]) }); ok('picture over the admin-set size limit rejected', () => assert.equal(r.status, 413));
  await call('admin', 'PUT', '/api/admin/settings', { chat_max_image_mb: 5 });
  r = await call('ada', 'POST', '/api/chat/messages', { kind: 'image', media: f1, body: 'my table' }); ok('picture message with caption posted', () => assert.equal(r.status, 201));
  r = await call('ada', 'POST', '/api/chat/upload', undefined, { type: 'image/png', buf: PNGBUF }); const f2 = r.body.file;
  r = await call('bob', 'POST', '/api/chat/messages', { kind: 'image', media: f2 }); ok("members cannot send someone else's upload", () => assert.equal(r.status, 400));
  r = await call('bob', 'GET', '/api/media/' + f1); ok('members can preview shared media', () => { assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/png'); assert.equal(r.headers.get('x-content-type-options'), 'nosniff'); });
  r = await call('anon', 'GET', '/api/media/' + f1); ok('media is private to logged-in members', () => assert.equal(r.status, 401));
  r = await call('bob', 'GET', '/api/media/%2e%2e%2fserver.js'); ok('media route cannot read other files', () => assert.equal(r.status, 404));
  r = await call('ada', 'POST', '/api/chat/upload', undefined, { type: 'audio/webm;codecs=opus', buf: Buffer.concat([Buffer.from([0x1A, 0x45, 0xDF, 0xA3]), Buffer.alloc(200)]) }); const voice = r.body.file;
  ok('voice note upload accepted', () => { assert.equal(r.status, 201); assert.equal(r.body.kind, 'audio'); });
  r = await call('ada', 'POST', '/api/chat/messages', { kind: 'audio', media: voice }); ok('voice note posted', () => assert.equal(r.status, 201));

  r = await call('bob', 'GET', '/api/me'); const unread = r.body.chat_unread; ok('unread messages are counted for notifications', () => assert.ok(unread >= 4));
  const list = (await call('bob', 'GET', '/api/chat/messages')).body.messages; await call('bob', 'POST', '/api/chat/read', { last_id: list.at(-1).id });
  r = await call('bob', 'GET', '/api/me'); ok('reading clears the unread count', () => assert.equal(r.body.chat_unread, 0));

  const textId = list.find(m => m.kind === 'text').id, stickerId = list.find(m => m.kind === 'sticker').id, imageId = list.find(m => m.kind === 'image').id;
  r = await call('bob', 'DELETE', '/api/chat/messages/' + textId); ok("members cannot delete others' messages", () => assert.equal(r.status, 403));
  r = await call('ada', 'DELETE', '/api/chat/messages/' + textId); ok('members can delete their own messages', () => assert.equal(r.status, 200));
  r = await call('admin', 'DELETE', '/api/chat/messages/' + stickerId); ok('admin can delete any message', () => assert.equal(r.status, 200));
  ok('admin deletion is audit-logged', () => assert.ok(db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action='chat_message_deleted'").get().c >= 1));
  r = await call('bob', 'POST', `/api/chat/messages/${imageId}/report`, { reason: 'spam' }); ok('member can report a message', () => assert.equal(r.status, 201));
  r = await call('admin', 'GET', '/api/admin/chat/reports'); ok('admin sees the open report', () => { assert.equal(r.body.reports.length, 1); assert.equal(r.body.reports[0].reporter, 'Bob Eze'); });
  r = await call('bob', 'GET', '/api/admin/chat/reports'); ok('members cannot see reports', () => assert.equal(r.status, 403));
  await call('admin', 'POST', `/api/admin/chat/reports/${r.status === 403 ? (await call('admin', 'GET', '/api/admin/chat/reports')).body.reports[0].id : 0}/resolve`, { action: 'delete' });
  r = await call('bob', 'GET', '/api/chat/messages'); ok('actioned report removes the message', () => assert.ok(!r.body.messages.some(m => m.id === imageId)));

  await call('ada', 'POST', '/api/chat/messages', { kind: 'text', body: 'hi again' });
  await call('bob', 'POST', '/api/chat/block', { user_id: ada }); r = await call('bob', 'GET', '/api/chat/messages');
  ok('blocked member’s messages are hidden from the blocker', () => assert.ok(!r.body.messages.some(m => m.user.id === ada)));
  r = await call('ada', 'GET', '/api/chat/messages'); ok('blocking does not hide messages from anyone else', () => assert.ok(r.body.messages.some(m => m.user.id === ada)));
  await call('bob', 'DELETE', '/api/chat/block/' + ada); r = await call('bob', 'GET', '/api/chat/messages'); ok('unblocking brings them back', () => assert.ok(r.body.messages.some(m => m.user.id === ada)));
  await call('admin', 'POST', `/api/admin/members/${bob}/chat-mute`, { muted: true });
  r = await call('bob', 'POST', '/api/chat/messages', { kind: 'text', body: 'hi' }); ok('muted member cannot post', () => assert.equal(r.status, 403));
  r = await call('bob', 'GET', '/api/chat/messages'); ok('muted member can still read', () => { assert.equal(r.status, 200); assert.equal(r.body.muted, true); });
  await call('admin', 'POST', `/api/admin/members/${bob}/chat-mute`, { muted: false });

  const far = (await call('admin', 'POST', '/api/admin/events', { name: 'Next Month', starts_at: new Date(Date.now() + 30 * 864e5).toISOString() })).body.id;
  r = await call('ada', 'POST', '/api/checkin', { event_id: far }); ok('check-in is closed until the session is close', () => assert.equal(r.status, 403));
  const ev = (await call('admin', 'POST', '/api/admin/events', { name: 'Tonight', starts_at: new Date().toISOString() })).body.id;
  r = await call('ada', 'POST', '/api/checkin', { event_id: ev }); ok('check-in works inside the window', () => assert.equal(r.status, 201));
  await call('admin', 'POST', '/api/admin/checkins', { user_id: id('cake@example.com'), event_id: ev });
  r = await call('admin', 'GET', `/api/admin/events/${ev}/attendance.csv`); ok('attendance exports as CSV', () => { assert.match(r.headers.get('content-type'), /text\/csv/); assert.ok(r.body.startsWith('"Member ID","Name"')); });
  ok('CSV neutralises spreadsheet formulas', () => assert.ok(r.body.includes('"\'=1+1"')));
  r = await call('ada', 'GET', `/api/admin/events/${ev}/attendance.csv`); ok('members cannot export', () => assert.equal(r.status, 403));
  r = await call('admin', 'GET', '/api/admin/overview'); ok('overview has member counts and today’s check-ins', () => { assert.equal(r.body.total, 3); assert.equal(r.body.checkins_today, 2); });
  r = await call('admin', 'GET', '/api/admin/birthdays?days=30'); ok('birthdays list shows the one 3 days away', () => assert.ok(r.body.birthdays.some(b => b.full_name === '=1+1' && b.days === 3)));
  r = await call('admin', 'GET', '/api/admin/payments'); ok('payments list endpoint works', () => assert.ok(Array.isArray(r.body.payments)));
  r = await call('admin', 'GET', '/api/admin/members/' + ada); ok('admin can open a member record', () => { assert.equal(r.body.user.email, 'ada@example.com'); assert.equal(r.body.checkins.length, 1); });
  r = await call('anon', 'GET', '/'); ok('home page is served with strict security headers', () => { assert.equal(r.status, 200); assert.ok(r.body.includes('Your seat at the Shuffles.88 table.')); assert.match(r.headers.get('content-security-policy'), /script-src 'self'/); assert.equal(r.headers.get('x-frame-options'), 'DENY'); });
  r = await call('anon', 'GET', '/api/does-not-exist'); ok('unknown API routes return JSON 404', () => assert.equal(r.status, 404));
  r = await call('anon', 'POST', '/api/register', { full_name: 'No Photo', email: 'np@example.com', phone: '08011112222', dob: '1999-01-01', password: 'goodpass123', consent: true }); ok('registration requires a profile picture', () => assert.equal(r.status, 400));
  r = await call('anon', 'POST', '/api/register', { full_name: 'No Consent', email: 'nc@example.com', phone: '08011112222', dob: '1999-01-01', password: 'goodpass123', photo: PNG }); ok('registration requires consent', () => assert.equal(r.status, 400));
  console.log(`\n${n} checks passed`); srv.close(); process.exit(0);
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
