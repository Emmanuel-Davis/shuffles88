'use strict';
// Reminders, birthday alerts and activity reports, using a fake email provider and made-up dates.
const http = require('node:http'), assert = require('node:assert');
const sent = [];
const mock = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { sent.push(JSON.parse(b)); res.setHeader('content-type', 'application/json'); res.end('{"id":"x"}'); }); });
(async () => {
  await new Promise(r => mock.listen(0, r));
  Object.assign(process.env, { UPLOAD_DIR: require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'sh88-')), DB_FILE: ':memory:', SESSION_SECRET: 't', RESEND_API_KEY: 're_test', MAIL_FROM: 'Shuffles.88 <hello@example.com>',
    RESEND_BASE: 'http://localhost:' + mock.address().port, ADMIN_EMAIL: 'admin@shuffles.test', ADMIN_PASSWORD: 'admin-pass-123' });
  const { app, db, outbox, jobs } = require('./server');
  const q = (s, ...a) => db.prepare(s).run(...a), g = (s, ...a) => db.prepare(s).get(...a), all = (s, ...a) => db.prepare(s).all(...a);
  const now = new Date(), H = 36e5, D = 864e5, iso = ms => new Date(+now + ms).toISOString(), sqlt = ms => iso(ms).slice(0, 19).replace('T', ' ');
  const lagos = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(now).split('-').map(Number);
  const mmdd = off => new Date(Date.UTC(lagos[0], lagos[1] - 1, lagos[2] + off)).toISOString().slice(5, 10);
  let seq = 100;
  const mk = (name, dob = '1990-' + mmdd(100), created = null) => Number(q("INSERT INTO users(email,full_name,phone,dob,pass_hash,status,member_id,created_at) VALUES(?,?,?,?,'x:y','active',?,COALESCE(?,CURRENT_TIMESTAMP))",
    name.toLowerCase().replace(/\W/g, '') + '@ex.com', name, '0801234567', dob, 'SH88-' + (++seq), created).lastInsertRowid);
  const pay = (uid, kind, status, o = {}) => q('INSERT INTO payments(user_id,reference,kind,event_id,amount_kobo,status,paid_at,period_start,period_end,created_at) VALUES(?,?,?,?,?,?,?,?,?,COALESCE(?,CURRENT_TIMESTAMP))',
    uid, 'ref' + (++seq), kind, o.event || null, o.amt || 500000, status, o.paid || null, o.ps || null, o.pe || null, o.created || null);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let n = 0; const ok = (name, fn) => { fn(); n++; console.log('  pass -', name); };

  const A = mk('Ada Premium'), B = mk('Bola Expired'), C = mk('Chi Later');
  pay(A, 'premium', 'success', { paid: iso(-25 * D), ps: iso(-25 * D), pe: iso(5 * D) });
  pay(B, 'premium', 'success', { paid: iso(-32 * D), ps: iso(-32 * D), pe: iso(-2 * D) });
  pay(C, 'premium', 'success', { paid: iso(-10 * D), ps: iso(-10 * D), pe: iso(20 * D) });
  mk('Dayo Birthday', '1990-' + mmdd(4)); mk('Efe Birthday', '1991-' + mmdd(30));
  const ev = Number(q('INSERT INTO events(name,starts_at) VALUES(?,?)', 'Friday Game Night', iso(-30 * H)).lastInsertRowid);
  const F = mk('Femi Unpaid'), G = mk('Gold Payg'), M = mk('Hassan Manual'); mk('Newbie Joiner', '1990-' + mmdd(100), sqlt(-40 * H));
  pay(G, 'payg', 'success', { event: ev, amt: 100000, paid: iso(-31 * H) });
  pay(F, 'payg', 'failed', { event: ev, amt: 100000, created: sqlt(-35 * H) });
  for (const [u, adm] of [[A, 0], [F, 0], [G, 0], [M, 1]]) q('INSERT INTO checkins(user_id,event_id,by_admin) VALUES(?,?,?)', u, ev, adm);
  const adminId = g("SELECT id FROM users WHERE role='admin'").id;
  const note = (uid, cat) => all('SELECT * FROM notifications WHERE user_id=? AND category=?', uid, cat);

  const out = await jobs.runAll(now); await sleep(300);
  ok('finds 1 upcoming renewal and 1 overdue', () => { assert.equal(out.payments.upcoming, 1); assert.equal(out.payments.overdue, 1); });
  ok('member 7 days out is reminded (in-app and email)', () => { assert.equal(note(A, 'payment').length, 1); assert.ok(sent.some(m => m.to[0] === 'adapremium@ex.com' && /renews soon/.test(m.subject))); });
  ok('expired member is told once', () => assert.equal(note(B, 'payment').length, 1));
  ok('member renewing in 20 days is left alone', () => assert.equal(note(C, 'payment').length, 0));
  const digest = note(adminId, 'payment')[0].body;
  ok('admin gets one digest naming the right people', () => { assert.ok(digest.includes('Ada Premium') && digest.includes('Bola Expired')); assert.ok(!digest.includes('Chi Later')); });
  const bday = note(adminId, 'birthday')[0].body;
  ok('admin told about the birthday 4 days away, not the one 30 days away', () => { assert.ok(bday.includes('Dayo Birthday') && bday.includes('turns')); assert.ok(!bday.includes('Efe Birthday')); });
  const rep = g('SELECT * FROM reports'), data = JSON.parse(rep.data);
  ok('24-hour report generated for the past gaming night', () => assert.equal(data.event.name, 'Friday Game Night'));
  ok('report counts attendance by plan', () => { assert.equal(data.total, 4); assert.equal(data.premium, 1); assert.equal(data.pay_as_you_go, 3); });
  ok('report lists session payment total', () => assert.equal(data.payments_total_kobo, 100000));
  ok('report lists failed payment and new member', () => { assert.equal(data.outstanding.length, 1); assert.ok(data.new_members.some(m => m.full_name === 'Newbie Joiner')); });
  ok('report flags unpaid and manual check-ins', () => { assert.ok(data.irregularities.some(i => i.includes('Femi Unpaid'))); assert.ok(data.irregularities.some(i => i.includes('manually'))); assert.ok(!data.irregularities.some(i => i.includes('Gold Payg'))); });
  ok('report is emailed to the admin', () => assert.ok(sent.some(m => m.to[0] === 'admin@shuffles.test' && m.subject === 'Activity report: Friday Game Night')));
  const before = g('SELECT COUNT(*) c FROM notifications').c; await jobs.runAll(now);
  ok('running again sends nothing twice', () => { assert.equal(g('SELECT COUNT(*) c FROM notifications').c, before); assert.equal(g('SELECT COUNT(*) c FROM reports').c, 1); });
  q("UPDATE settings SET value='0' WHERE key='birthday_alerts_enabled'"); mk('Zed Birthday', '1990-' + mmdd(3)); await jobs.runAll(now);
  ok('admin can switch birthday alerts off', () => assert.ok(!note(adminId, 'birthday').some(x => x.body.includes('Zed Birthday'))));

  const srv = app.listen(0); await new Promise(r => srv.on('listening', r)); const base = 'http://localhost:' + srv.address().port; const jar = {};
  const call = async (who, method, path, body) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(jar[who] ? { cookie: jar[who] } : {}) }, body: body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0]; return { status: r.status, body: await r.json().catch(() => null) }; };
  await call('m', 'POST', '/api/register', { full_name: 'Mia Member', email: 'mia@example.com', phone: '08011112222', dob: '1999-01-01', password: 'goodpass123', photo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', consent: true });
  await call('m', 'POST', '/api/verify', { token: outbox.find(x => x.to === 'mia@example.com').text.match(/token=([a-f0-9]+)/)[1] });
  await call('m', 'POST', '/api/login', { email: 'mia@example.com', password: 'goodpass123' });
  let r = await call('m', 'GET', '/api/notifications');
  ok('new member sees a welcome notification', () => { assert.equal(r.body.unread, 1); assert.equal(r.body.notifications[0].title, 'Welcome to Shuffles.88'); });
  await call('m', 'POST', `/api/notifications/${r.body.notifications[0].id}/read`); r = await call('m', 'GET', '/api/notifications');
  ok('marking read updates the unread count', () => assert.equal(r.body.unread, 0));
  r = await call('m', 'GET', '/api/admin/reports'); ok('members cannot open reports', () => assert.equal(r.status, 403));
  await call('a', 'POST', '/api/login', { email: 'admin@shuffles.test', password: 'admin-pass-123' }); r = await call('a', 'GET', '/api/admin/reports');
  ok('admin can open the report list and a report', async () => {}); assert.equal(r.body.reports.length, 1);
  r = await call('a', 'GET', '/api/admin/reports/' + r.body.reports[0].id); assert.ok(r.body.text.startsWith('Activity report'));
  console.log(`\n${n} checks passed`); srv.close(); mock.close(); process.exit(0);
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
