'use strict';
// Runs the API against an in-memory database and a fake Paystack server (no real money, no internet).
const http = require('node:http'), crypto = require('node:crypto'), assert = require('node:assert');
const KEY = 'sk_test_dummy', store = {};
const mock = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => {
  res.setHeader('content-type', 'application/json');
  if (req.method === 'POST' && req.url === '/transaction/initialize') { const j = JSON.parse(b); store[j.reference] = j;
    return res.end(JSON.stringify({ status: true, data: { authorization_url: 'https://checkout.mock/' + j.reference, reference: j.reference } })); }
  const m = req.url.match(/^\/transaction\/verify\/(.+)$/);
  if (m && store[m[1]]) return res.end(JSON.stringify({ status: true, data: { status: 'success', reference: m[1], amount: store[m[1]].amount, currency: 'NGN' } }));
  res.end(JSON.stringify({ status: false })); }); });
(async () => {
  await new Promise(r => mock.listen(0, r));
  Object.assign(process.env, { UPLOAD_DIR: require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'sh88-')), DB_FILE: ':memory:', PAYSTACK_SECRET_KEY: KEY, PAYSTACK_BASE: 'http://localhost:' + mock.address().port,
    SESSION_SECRET: 'test-secret', ADMIN_EMAIL: 'admin@shuffles.test', ADMIN_PASSWORD: 'admin-pass-123' });
  const { app, db, outbox } = require('./server');
  const srv = app.listen(0); await new Promise(r => srv.on('listening', r));
  const base = 'http://localhost:' + srv.address().port, jar = {};
  const call = async (who, method, path, body, headers = {}) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(jar[who] ? { cookie: jar[who] } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null) }; };
  const webhook = (data, key = KEY) => { const body = JSON.stringify({ event: 'charge.success', data });
    return call('x', 'POST', '/api/paystack/webhook', body, { 'x-paystack-signature': crypto.createHmac('sha512', key).update(body).digest('hex') }); };
  let n = 0; const ok = (name, fn) => { fn(); n++; console.log('  pass -', name); };

  const reg = { full_name: 'Ada Obi', email: 'ada@example.com', phone: '08012345678', dob: '1995-06-15', password: 'goodpass123', photo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', consent: true };
  ok('registers a member', () => {}); let r = await call('ada', 'POST', '/api/register', reg); assert.equal(r.status, 201);
  r = await call('ada', 'POST', '/api/register', { ...reg, email: 'ADA@example.com' }); ok('blocks duplicate email (any letter case)', () => assert.equal(r.status, 409));
  r = await call('ada', 'POST', '/api/register', { ...reg, email: 'b@example.com', password: 'short' }); ok('rejects weak password server-side', () => assert.equal(r.status, 400));
  r = await call('ada', 'POST', '/api/login', { email: reg.email, password: reg.password }); ok('blocks login before email verification', () => assert.equal(r.status, 403));
  const token = outbox.find(m => m.to === reg.email).text.match(/token=([a-f0-9]+)/)[1];
  r = await call('ada', 'POST', '/api/verify', { token }); ok('verifies email', () => assert.equal(r.status, 200));
  r = await call('ada', 'POST', '/api/verify', { token }); ok('verification link works only once', () => assert.equal(r.status, 400));
  r = await call('ada', 'POST', '/api/login', { email: reg.email, password: 'wrong-password' }); ok('rejects wrong password', () => assert.equal(r.status, 401));
  r = await call('ada', 'POST', '/api/login', { email: reg.email, password: reg.password }); ok('logs in', () => assert.equal(r.status, 200));
  r = await call('ada', 'GET', '/api/me'); ok('member sees profile with unique member ID', () => assert.match(r.body.user.member_id, /^SH88-\d{4}$/));
  ok('profile hides password data', () => assert.equal(JSON.stringify(r.body).includes('pass_hash'), false));
  r = await call('anon', 'GET', '/api/me'); ok('logged-out visitor gets 401', () => assert.equal(r.status, 401));
  r = await call('ada', 'GET', '/api/admin/members'); ok('member cannot open admin area', () => assert.equal(r.status, 403));

  await call('admin', 'POST', '/api/login', { email: 'admin@shuffles.test', password: 'admin-pass-123' });
  r = await call('admin', 'GET', '/api/admin/members?q=ada'); ok('admin can search members', () => assert.equal(r.body.members.length, 1));
  const ev = (await call('admin', 'POST', '/api/admin/events', { name: 'Friday Game Night', starts_at: new Date().toISOString() })).body.id;
  r = await call('ada', 'POST', '/api/payments/initialize', { kind: 'premium' }); ok('refuses payment while prices are unset', () => assert.equal(r.status, 503));
  await call('admin', 'PUT', '/api/admin/settings', { premium_price_kobo: 500000, payg_price_kobo: 100000 });

  r = await call('ada', 'POST', '/api/payments/initialize', { kind: 'premium' }); const ref = r.body.reference;
  ok('starts a premium payment (pending)', () => assert.equal(db.prepare('SELECT status FROM payments WHERE reference=?').get(ref).status, 'pending'));
  r = await webhook({ reference: ref, status: 'success', amount: 500000, currency: 'NGN' }, 'sk_test_WRONG');
  ok('forged webhook is rejected', () => assert.equal(r.status, 401));
  ok('forged webhook changes nothing', () => assert.equal(db.prepare('SELECT status FROM payments WHERE reference=?').get(ref).status, 'pending'));
  r = await webhook({ reference: ref, status: 'success', amount: 500000, currency: 'NGN' });
  ok('signed webhook marks payment successful', () => assert.equal(db.prepare('SELECT status FROM payments WHERE reference=?').get(ref).status, 'success'));
  let me = (await call('ada', 'GET', '/api/me')).body.membership;
  ok('premium active with next due date ~30 days out', () => { assert.equal(me.premium_active, true); assert.ok(me.days_left >= 29 && me.days_left <= 30); });
  const end1 = me.expires_at; await webhook({ reference: ref, status: 'success', amount: 500000, currency: 'NGN' });
  me = (await call('ada', 'GET', '/api/me')).body.membership; ok('replayed webhook does not extend membership twice', () => assert.equal(me.expires_at, end1));
  const ref2 = (await call('ada', 'POST', '/api/payments/initialize', { kind: 'premium' })).body.reference;
  await webhook({ reference: ref2, status: 'success', amount: 100, currency: 'NGN' });
  ok('wrong-amount payment is marked failed, not credited', () => assert.equal(db.prepare('SELECT status FROM payments WHERE reference=?').get(ref2).status, 'failed'));
  const ref3 = (await call('ada', 'POST', '/api/payments/initialize', { kind: 'payg', event_id: ev })).body.reference;
  r = await call('ada', 'GET', '/api/payments/verify/' + ref3);
  ok('server-side verify confirms pay-as-you-go payment', () => assert.equal(r.body.status, 'success'));

  r = await call('ada', 'POST', '/api/checkin', { event_id: ev }); ok('member checks in', () => assert.equal(r.status, 201));
  r = await call('ada', 'POST', '/api/checkin', { event_id: ev }); ok('duplicate check-in blocked', () => assert.equal(r.status, 409));
  r = await call('admin', 'GET', `/api/admin/events/${ev}/attendance`);
  ok('admin sees attendance split by plan', () => { assert.equal(r.body.total, 1); assert.equal(r.body.premium, 1); });
  const adaId = r.body.attendees[0].id;
  r = await call('admin', 'POST', `/api/admin/members/${adaId}/status`, { status: 'suspended' });
  r = await call('ada', 'GET', '/api/me'); ok('suspended member loses access immediately', () => assert.equal(r.status, 401));
  ok('admin actions are written to the audit log', () => assert.ok(db.prepare('SELECT COUNT(*) c FROM audit_log').get().c >= 4));
  console.log(`\n${n} checks passed`); srv.close(); mock.close(); process.exit(0);
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
