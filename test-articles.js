'use strict';
// Articles: who can write, who can read, pictures, notifications and safety.
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const UP = fs.mkdtempSync(path.join(os.tmpdir(), 'sh88-'));
Object.assign(process.env, { DB_FILE: ':memory:', SESSION_SECRET: 't', ADMIN_EMAIL: 'admin@shuffles.test', ADMIN_PASSWORD: 'admin-pass-123', UPLOAD_DIR: UP });
const { app, db, outbox } = require('./server'), PNG = require('./test-helpers');
(async () => {
  const srv = app.listen(0); await new Promise(r => srv.on('listening', r)); const base = 'http://localhost:' + srv.address().port, jar = {};
  const call = async (who, method, p, body) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(jar[who] ? { cookie: jar[who] } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0]; const ct = r.headers.get('content-type') || ''; return { status: r.status, headers: r.headers, body: ct.includes('json') ? await r.json() : await r.text() }; };
  let n = 0; const ok = (name, fn) => { fn(); n++; console.log('  pass -', name); };
  await call('ada', 'POST', '/api/register', { full_name: 'Ada Obi', email: 'ada@example.com', phone: '08011112222', dob: '1999-01-01', password: 'goodpass123', photo: PNG, consent: true });
  await call('ada', 'POST', '/api/verify', { token: outbox.find(m => m.to === 'ada@example.com').text.match(/token=([a-f0-9]+)/)[1] }); await call('ada', 'POST', '/api/login', { email: 'ada@example.com', password: 'goodpass123' });
  await call('admin', 'POST', '/api/login', { email: 'admin@shuffles.test', password: 'admin-pass-123' });
  const A = { title: 'Partnership with Acme Games', category: 'partnership', body: 'First paragraph about the deal.\n\nSecond paragraph with details.', partner_name: 'Acme Games', partner_url: 'https://acme.example/play', status: 'draft' };

  let r = await call('ada', 'POST', '/api/admin/articles', A); ok('members cannot write articles', () => assert.equal(r.status, 403));
  r = await call('anon', 'POST', '/api/admin/articles', A); ok('visitors cannot write articles', () => assert.equal(r.status, 401));
  r = await call('admin', 'POST', '/api/admin/articles', A); const id = r.body.id; ok('admin saves a draft', () => assert.equal(r.status, 201));
  r = await call('anon', 'GET', '/api/articles'); ok('drafts are hidden from the public list', () => assert.equal(r.body.articles.length, 0));
  r = await call('anon', 'GET', '/api/articles/' + id); ok('drafts cannot be opened by visitors', () => assert.equal(r.status, 404));
  r = await call('admin', 'GET', '/api/articles/' + id); ok('admin can preview a draft', () => assert.equal(r.status, 200));
  r = await call('admin', 'PUT', '/api/admin/articles/' + id, { ...A, status: 'published', notify: true }); ok('admin publishes it', () => assert.equal(r.status, 200));
  r = await call('anon', 'GET', '/api/articles'); ok('now visitors see it in the list', () => { assert.equal(r.body.articles.length, 1); assert.equal(r.body.articles[0].partner_name, 'Acme Games'); });
  ok('a blank summary is made from the start of the text', () => assert.ok(r.body.articles[0].summary.startsWith('First paragraph')));
  r = await call('anon', 'GET', '/api/articles/' + id); ok('visitors can read the full article and partner link', () => { assert.ok(r.body.article.body.includes('Second paragraph')); assert.equal(r.body.article.partner_url, 'https://acme.example/play'); });
  r = await call('ada', 'GET', '/api/notifications'); ok('members are told once when it is published', () => assert.equal(r.body.notifications.filter(x => x.title === A.title).length, 1));
  await call('admin', 'PUT', '/api/admin/articles/' + id, { ...A, status: 'published', notify: true }); r = await call('ada', 'GET', '/api/notifications');
  ok('saving again does not notify again', () => assert.equal(r.body.notifications.filter(x => x.title === A.title).length, 1));

  r = await call('admin', 'POST', '/api/admin/articles', { ...A, title: 'Hi' }); ok('too-short title rejected', () => assert.equal(r.status, 400));
  r = await call('admin', 'POST', '/api/admin/articles', { ...A, category: 'gossip' }); ok('unknown category rejected', () => assert.equal(r.status, 400));
  r = await call('admin', 'POST', '/api/admin/articles', { ...A, partner_url: 'javascript:alert(1)' }); ok('script links rejected', () => assert.equal(r.status, 400));
  r = await call('admin', 'POST', '/api/admin/articles', { ...A, partner_url: 'ftp://files.example' }); ok('only web addresses accepted', () => assert.equal(r.status, 400));
  r = await call('admin', 'POST', '/api/admin/articles', { ...A, body: 'x'.repeat(10001) }); ok('over-long text rejected', () => assert.equal(r.status, 400));
  r = await call('admin', 'POST', '/api/admin/articles', { ...A, title: '<script>alert(1)</script>', status: 'published', category: 'news', partner_url: '' }); const xss = r.body.id;
  r = await call('anon', 'GET', '/api/articles/' + xss); ok('markup in titles is stored as plain text, never as HTML', () => assert.equal(r.body.article.title, '<script>alert(1)</script>'));

  await call('admin', 'POST', '/api/admin/articles', { title: 'Members update', category: 'announcement', body: 'For members only.', visibility: 'members', status: 'published' });
  r = await call('anon', 'GET', '/api/articles'); ok('members-only articles are hidden from visitors', () => assert.ok(!r.body.articles.some(a => a.title === 'Members update')));
  r = await call('ada', 'GET', '/api/articles'); ok('but shown to members', () => assert.ok(r.body.articles.some(a => a.title === 'Members update')));
  const mid = r.body.articles.find(a => a.title === 'Members update').id;
  r = await call('anon', 'GET', '/api/articles/' + mid); ok('visitors are asked to log in for them', () => assert.equal(r.status, 401));
  r = await call('ada', 'GET', '/api/articles/' + mid); ok('members can read them', () => assert.equal(r.status, 200));
  await call('admin', 'POST', '/api/admin/articles', { title: 'Pinned news item', category: 'news', body: 'Important.', status: 'published', pinned: true });
  r = await call('anon', 'GET', '/api/articles'); ok('pinned articles come first', () => assert.equal(r.body.articles[0].title, 'Pinned news item'));
  r = await call('anon', 'GET', '/api/articles?category=partnership'); ok('the list can be filtered by category', () => { assert.equal(r.body.articles.length, 1); assert.equal(r.body.articles[0].category, 'partnership'); });

  r = await call('admin', 'POST', '/api/admin/articles/image', { photo: PNG }); const img = r.body.file; ok('admin uploads a cover picture', () => assert.equal(r.status, 201));
  r = await call('anon', 'GET', '/api/article-image/' + img); ok('an unattached picture is not public', () => assert.equal(r.status, 404));
  r = await call('admin', 'PUT', '/api/admin/articles/' + id, { ...A, status: 'published', image: img }); ok('the picture is attached to the article', () => assert.equal(r.status, 200));
  r = await call('anon', 'GET', '/api/article-image/' + img); ok('visitors can see the picture of a published public article', () => { assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/png'); });
  r = await call('admin', 'PUT', '/api/admin/articles/' + id, { ...A, status: 'published', image: 'a'.repeat(32) + '.png' }); ok('pictures that were not uploaded by the admin are refused', () => assert.equal(r.status, 400));
  await call('admin', 'PUT', '/api/admin/articles/' + id, { ...A, status: 'draft', image: img }); r = await call('anon', 'GET', '/api/article-image/' + img); ok('a draft’s picture is hidden again', () => assert.equal(r.status, 404));
  r = await call('anon', 'GET', '/api/article-image/..%2Fserver.js'); ok('the picture route cannot read other files', () => assert.equal(r.status, 404));
  const img2 = (await call('admin', 'POST', '/api/admin/articles/image', { photo: PNG })).body.file; await call('admin', 'PUT', '/api/admin/articles/' + id, { ...A, status: 'published', image: img2 });
  ok('replacing a picture removes the old file', () => { assert.equal(fs.existsSync(path.join(UP, img)), false); assert.equal(fs.existsSync(path.join(UP, img2)), true); });
  r = await call('admin', 'DELETE', '/api/admin/articles/' + id); ok('admin deletes an article', () => assert.equal(r.status, 200));
  ok('its picture is removed too', () => assert.equal(fs.existsSync(path.join(UP, img2)), false));
  r = await call('anon', 'GET', '/api/articles/' + id); ok('and it is gone for everyone', () => assert.equal(r.status, 404));
  r = await call('ada', 'DELETE', '/api/admin/articles/' + xss); ok('members cannot delete articles', () => assert.equal(r.status, 403));
  ok('article changes are in the audit log', () => assert.ok(db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action LIKE 'article_%'").get().c >= 6));
  console.log(`\n${n} checks passed`); srv.close(); process.exit(0);
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
