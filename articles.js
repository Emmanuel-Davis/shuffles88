'use strict';
// Articles: partnerships, news, announcements and events, written by admins.
const fs = require('node:fs'), path = require('node:path');
module.exports = ({ app, all, get, run, need, adminOnly, audit, savePhoto, UPLOAD_DIR }) => {
  const CATS = ['partnership', 'news', 'announcement', 'event'], FILE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;
  const rm = f => { if (f) fs.rmSync(path.join(UPLOAD_DIR, f), { force: true }); };
  const card = a => ({ id: a.id, title: a.title, category: a.category, summary: a.summary, image: a.image, partner_name: a.partner_name, pinned: !!a.pinned, visibility: a.visibility, status: a.status, published_at: a.published_at, updated_at: a.updated_at });

  app.get('/api/articles', (req, res) => {
    const cat = CATS.includes(req.query.category) ? req.query.category : null;
    res.json({ articles: all(`SELECT * FROM articles WHERE status='published' ${req.user ? '' : "AND visibility='public'"} ${cat ? 'AND category=?' : ''} ORDER BY pinned DESC, datetime(published_at) DESC, id DESC LIMIT 100`, ...(cat ? [cat] : [])).map(card) });
  });
  app.get('/api/articles/:id', (req, res) => {
    const a = get('SELECT * FROM articles WHERE id=?', req.params.id);
    if (!a || (a.status !== 'published' && req.user?.role !== 'admin')) return res.status(404).json({ error: 'Article not found.' });
    if (a.visibility === 'members' && !req.user) return res.status(401).json({ error: 'Please log in to read this article.' });
    res.json({ article: { ...card(a), body: a.body, partner_url: a.partner_url } });
  });
  app.get('/api/article-image/:file', (req, res) => { // cover pictures: public for published public articles, otherwise members or admins only
    const f = req.params.file; if (!FILE.test(f)) return res.sendStatus(404);
    const a = get('SELECT status,visibility FROM articles WHERE image=?', f), admin = req.user?.role === 'admin';
    const ok = a ? admin || (a.status === 'published' && (a.visibility === 'public' || !!req.user)) : admin && !!get('SELECT 1 x FROM uploads WHERE file=?', f);
    if (!ok) return res.sendStatus(404);
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': a?.status === 'published' && a.visibility === 'public' ? 'public, max-age=3600' : 'private, max-age=300' });
    res.sendFile(f, { root: UPLOAD_DIR, dotfiles: 'deny' }, err => { if (err && !res.headersSent) res.sendStatus(404); });
  });

  const clean = b => {
    b = b || {}; const t = s => typeof s === 'string' ? s.trim() : '';
    const o = { title: t(b.title), category: b.category, summary: t(b.summary), body: t(b.body), partner_name: t(b.partner_name), partner_url: t(b.partner_url),
      visibility: b.visibility === 'members' ? 'members' : 'public', status: b.status === 'published' ? 'published' : 'draft', pinned: b.pinned ? 1 : 0, image: b.image ? String(b.image) : null };
    if (o.title.length < 3 || o.title.length > 120) return { error: 'The title must be 3 to 120 characters.' };
    if (!CATS.includes(o.category)) return { error: 'Choose a category.' };
    if (!o.body || o.body.length > 10000) return { error: 'The article text must be 1 to 10,000 characters.' };
    if (o.summary.length > 280) return { error: 'The summary can be up to 280 characters.' };
    if (o.partner_name.length > 80) return { error: 'The partner name can be up to 80 characters.' };
    if (!o.summary) o.summary = o.body.replace(/\s+/g, ' ').slice(0, 160);
    if (o.partner_url) { let u = null; try { u = new URL(o.partner_url); } catch {}
      if (!u || !['http:', 'https:'].includes(u.protocol) || o.partner_url.length > 300) return { error: 'The website must be a full web address starting with http:// or https://' }; o.partner_url = u.href; }
    return o;
  };
  const save = (req, res, id) => {
    const o = clean(req.body); if (o.error) return res.status(400).json({ error: o.error });
    const cur = id ? get('SELECT * FROM articles WHERE id=?', id) : null; if (id && !cur) return res.status(404).json({ error: 'Article not found.' });
    let claimed = false; if (o.image && o.image !== cur?.image) { if (!FILE.test(o.image) || !get('SELECT 1 x FROM uploads WHERE file=? AND user_id=?', o.image, req.user.id)) return res.status(400).json({ error: 'Upload the picture again, then save.' }); claimed = true; }
    const now = new Date().toISOString(), pub = o.status === 'published', publishedAt = pub ? (cur?.published_at || now) : (cur?.published_at || null);
    const vals = [o.title, o.category, o.summary, o.body, o.image, o.partner_name || null, o.partner_url || null, o.visibility, o.status, o.pinned, publishedAt, now];
    let aid = id;
    if (cur) run('UPDATE articles SET title=?,category=?,summary=?,body=?,image=?,partner_name=?,partner_url=?,visibility=?,status=?,pinned=?,published_at=?,updated_at=? WHERE id=?', ...vals, id);
    else aid = Number(run('INSERT INTO articles(title,category,summary,body,image,partner_name,partner_url,visibility,status,pinned,published_at,updated_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', ...vals, req.user.id).lastInsertRowid);
    if (claimed) run('DELETE FROM uploads WHERE file=?', o.image);
    if (cur?.image && cur.image !== o.image) rm(cur.image);
    if (pub && req.body?.notify === true && !cur?.notified_at) { // tell active members once, in the app
      run("INSERT INTO notifications(user_id,category,title,body) SELECT id,'announcement',?,? FROM users WHERE role='member' AND status='active'", o.title, `${o.summary}\nRead it under Articles on the website.`);
      run('UPDATE articles SET notified_at=? WHERE id=?', now, aid); }
    audit(req.user.id, !cur ? (pub ? 'article_published' : 'article_created') : pub && cur.status !== 'published' ? 'article_published' : 'article_updated', `${aid}:${o.title.slice(0, 80)}`);
    res.status(cur ? 200 : 201).json({ id: aid });
  };
  app.get('/api/admin/articles', need, adminOnly, (_req, res) => res.json({ articles: all('SELECT * FROM articles ORDER BY id DESC LIMIT 300').map(card) }));
  app.get('/api/admin/articles/:id', need, adminOnly, (req, res) => { const a = get('SELECT * FROM articles WHERE id=?', req.params.id); a ? res.json({ article: a }) : res.status(404).json({ error: 'Article not found.' }); });
  app.post('/api/admin/articles', need, adminOnly, (req, res) => save(req, res, null));
  app.put('/api/admin/articles/:id', need, adminOnly, (req, res) => save(req, res, Number(req.params.id)));
  app.delete('/api/admin/articles/:id', need, adminOnly, (req, res) => {
    const a = get('SELECT * FROM articles WHERE id=?', req.params.id); if (!a) return res.status(404).json({ error: 'Article not found.' });
    run('DELETE FROM articles WHERE id=?', a.id); rm(a.image); audit(req.user.id, 'article_deleted', `${a.id}:${a.title.slice(0, 80)}`); res.json({ ok: true });
  });
  app.post('/api/admin/articles/image', need, adminOnly, (req, res) => {
    const f = savePhoto(req.body?.photo); if (!f) return res.status(400).json({ error: 'Please choose a JPG, PNG or WebP picture.' });
    run('INSERT INTO uploads(file,user_id,kind) VALUES(?,?,?)', f, req.user.id, 'image'); res.status(201).json({ file: f });
  });
};
