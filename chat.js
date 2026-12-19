'use strict';
// Community chat: messages, media, voice notes, reports, blocks and moderation.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
module.exports = ({ app, express, all, get, run, setting, need, adminOnly, wrap, limit, notifyAdmins, audit, sniffExt, UPLOAD_DIR }) => {
  const STICKERS = ['gg', 'dice', 'cheers', 'wow', 'fire', 'laugh'], MEDIA_KINDS = ['image', 'video', 'audio'];
  const TYPES = { 'image/jpeg': ['jpg', 'image'], 'image/png': ['png', 'image'], 'image/webp': ['webp', 'image'], 'image/gif': ['gif', 'image'],
    'video/mp4': ['mp4', 'video'], 'video/webm': ['webm', 'video'], 'video/quicktime': ['mp4', 'video'], 'audio/webm': ['webm', 'audio'], 'audio/ogg': ['ogg', 'audio'], 'audio/mp4': ['mp4', 'audio'], 'audio/mpeg': ['mp3', 'audio'] };
  const canPost = (req, res, next) => req.user.chat_muted ? res.status(403).json({ error: 'An admin has muted you in the chat.' }) : next();
  const live = id => get('SELECT * FROM chat_messages WHERE id=? AND deleted_at IS NULL', id);
  const hide = id => run('UPDATE chat_messages SET deleted_at=? WHERE id=?', new Date().toISOString(), id);

  app.get('/api/media/:file', need, (req, res) => {
    if (!/^[a-f0-9]{32}\.(jpg|png|webp|gif|mp4|webm|ogg|mp3)$/.test(req.params.file)) return res.sendStatus(404);
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400' });
    res.sendFile(req.params.file, { root: UPLOAD_DIR, dotfiles: 'deny' }, err => { if (err && !res.headersSent) res.sendStatus(404); });
  });
  app.post('/api/chat/upload', need, canPost, limit(15, 6e4), express.raw({ type: () => true, limit: '30mb' }), wrap(async (req, res) => {
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase(), t = TYPES[type], b = req.body;
    if (!t || !Buffer.isBuffer(b) || !b.length || sniffExt(b) !== t[0]) return res.status(400).json({ error: 'That file type is not allowed.' });
    const maxMb = Number(setting(`chat_max_${t[1]}_mb`));
    if (b.length > maxMb * 1048576) return res.status(413).json({ error: `${t[1]} files can be up to ${maxMb} MB.` });
    const file = crypto.randomBytes(16).toString('hex') + '.' + t[0]; fs.writeFileSync(path.join(UPLOAD_DIR, file), b);
    run('INSERT INTO uploads(file,user_id,kind) VALUES(?,?,?)', file, req.user.id, t[1]); res.status(201).json({ file, kind: t[1] });
  }));
  app.get('/api/chat/messages', need, (req, res) => {
    const rows = all(`SELECT m.id,m.kind,m.body,m.media,m.created_at,u.id uid,u.full_name,u.member_id,u.photo,u.role FROM chat_messages m JOIN users u ON u.id=m.user_id
      WHERE m.deleted_at IS NULL AND m.user_id NOT IN (SELECT blocked_id FROM chat_blocks WHERE blocker_id=?) ORDER BY m.id DESC LIMIT 60`, req.user.id).reverse();
    res.json({ me: req.user.id, muted: !!req.user.chat_muted, messages: rows.map(m => ({ id: m.id, kind: m.kind, body: m.body, media: m.media, created_at: m.created_at,
      user: { id: m.uid, name: m.full_name, member_id: m.member_id, photo: m.photo, admin: m.role === 'admin' } })) });
  });
  app.post('/api/chat/messages', need, canPost, limit(30, 6e4), wrap(async (req, res) => {
    const { kind, media } = req.body || {}, text = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    let file = null;
    if (kind === 'text') { if (!text || text.length > 1000) return res.status(400).json({ error: 'Messages can be 1 to 1000 characters.' }); }
    else if (kind === 'sticker') { if (!STICKERS.includes(text)) return res.status(400).json({ error: 'Unknown sticker.' }); }
    else if (MEDIA_KINDS.includes(kind)) {
      const u = get('SELECT kind FROM uploads WHERE file=? AND user_id=?', media, req.user.id);
      if (!u || u.kind !== kind || text.length > 300) return res.status(400).json({ error: 'Upload the file again, then send.' });
      file = media; run('DELETE FROM uploads WHERE file=?', file);
    } else return res.status(400).json({ error: 'Unknown message type.' });
    run('INSERT INTO chat_messages(user_id,kind,body,media,created_at) VALUES(?,?,?,?,?)', req.user.id, kind, text || null, file, new Date().toISOString());
    res.status(201).json({ ok: true });
  }));
  app.delete('/api/chat/messages/:id', need, (req, res) => {
    const m = live(req.params.id); if (!m) return res.status(404).json({ error: 'Message not found.' });
    if (m.user_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'You can only delete your own messages.' });
    hide(m.id); if (m.user_id !== req.user.id) audit(req.user.id, 'chat_message_deleted', String(m.id)); res.json({ ok: true });
  });
  app.post('/api/chat/messages/:id/report', need, limit(20, 36e5), (req, res) => {
    const m = live(req.params.id); if (!m || m.user_id === req.user.id) return res.status(404).json({ error: 'Message not found.' });
    try { run('INSERT INTO chat_reports(message_id,reporter_id,reason) VALUES(?,?,?)', m.id, req.user.id, String(req.body?.reason || '').slice(0, 300)); }
    catch { return res.json({ ok: true }); }
    notifyAdmins('chat', 'Chat message reported', 'A message in the community chat was reported. Open Admin > Chat to review it.'); res.status(201).json({ ok: true });
  });
  app.get('/api/chat/blocks', need, (req, res) => res.json({ blocked: all('SELECT u.id,u.full_name FROM chat_blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=?', req.user.id) }));
  app.post('/api/chat/block', need, (req, res) => {
    const id = Number(req.body?.user_id); if (!id || id === req.user.id || !get('SELECT id FROM users WHERE id=?', id)) return res.status(400).json({ error: 'Cannot block that member.' });
    run('INSERT OR IGNORE INTO chat_blocks(blocker_id,blocked_id) VALUES(?,?)', req.user.id, id); res.json({ ok: true });
  });
  app.delete('/api/chat/block/:id', need, (req, res) => { run('DELETE FROM chat_blocks WHERE blocker_id=? AND blocked_id=?', req.user.id, req.params.id); res.json({ ok: true }); });
  app.post('/api/chat/read', need, (req, res) => {
    run('INSERT INTO chat_reads(user_id,last_id) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET last_id=MAX(last_id, excluded.last_id)', req.user.id, Number(req.body?.last_id) || 0); res.json({ ok: true });
  });
  app.get('/api/admin/chat/reports', need, adminOnly, (_req, res) => res.json({ reports: all(`SELECT r.id,r.reason,r.created_at,m.id message_id,m.kind,m.body,m.media,u.id author_id,u.full_name author,u.member_id,u.chat_muted,rp.full_name reporter
    FROM chat_reports r JOIN chat_messages m ON m.id=r.message_id JOIN users u ON u.id=m.user_id JOIN users rp ON rp.id=r.reporter_id WHERE r.status='open' AND m.deleted_at IS NULL ORDER BY r.id DESC LIMIT 100`) }));
  app.post('/api/admin/chat/reports/:id/resolve', need, adminOnly, (req, res) => {
    const r = get("SELECT * FROM chat_reports WHERE id=? AND status='open'", req.params.id); if (!r) return res.status(404).json({ error: 'Report not found.' });
    const del = req.body?.action === 'delete'; if (del) hide(r.message_id);
    run('UPDATE chat_reports SET status=? WHERE message_id=?', del ? 'actioned' : 'dismissed', r.message_id);
    audit(req.user.id, del ? 'chat_report_actioned' : 'chat_report_dismissed', String(r.message_id)); res.json({ ok: true });
  });
  app.post('/api/admin/members/:id/chat-mute', need, adminOnly, (req, res) => {
    const muted = req.body?.muted ? 1 : 0; run('UPDATE users SET chat_muted=? WHERE id=? AND role=\'member\'', muted, req.params.id);
    audit(req.user.id, muted ? 'chat_mute' : 'chat_unmute', String(req.params.id)); res.json({ ok: true });
  });
};
