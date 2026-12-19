ready(async s => {
  if (!need(s)) return;
  const info = await api('/public/info'), log = $('#log'), msg = $('#msg'), input = $('#text'), form = $('#composer'), pendingBox = $('#pending');
  const EMOJI = '😀 😂 😅 😍 😎 🤔 😮 😢 😡 👍 👎 👏 🙌 🔥 🎉 🎲 🃏 ♟️ 🏆 🥂 ❤️ 💀 🤝 👀'.split(' ');
  const STICKERS = { gg: '🏆', dice: '🎲', cheers: '🥂', wow: '😮', fire: '🔥', laugh: '😂' };
  let me = s.user.id, ids = '', pending = null, rec = null, unseen = 0, first = true;
  const title = 'Community chat · Shuffles.88';

  function lightbox(file) { const d = $('#lb'); $('#lbimg').src = '/api/media/' + file; d.showModal ? d.showModal() : d.setAttribute('open', ''); }
  $('#lbx').addEventListener('click', () => { const d = $('#lb'); d.close ? d.close() : d.removeAttribute('open'); });
  const ask = async (fn, ok) => { try { await fn(); if (ok) say(msg, ok, 'ok'); await poll(); } catch (e) { say(msg, e.message); } };
  function item(m) {
    const mine = m.user.id === me, k = m.kind;
    const body = k === 'text' ? h('p', { class: 'pre' }, m.body)
      : k === 'sticker' ? h('div', { class: 'sticker', role: 'img', 'aria-label': 'Sticker ' + m.body }, STICKERS[m.body] || '?')
      : k === 'image' ? h('button', { class: 'thumb', type: 'button', 'aria-label': 'Open picture', onclick: () => lightbox(m.media) }, h('img', { src: '/api/media/' + m.media, alt: 'Shared picture', loading: 'lazy' }))
      : k === 'video' ? h('video', { src: '/api/media/' + m.media, controls: true, preload: 'metadata' }) : h('audio', { src: '/api/media/' + m.media, controls: true, preload: 'none' });
    const acts = [];
    if (mine || s.user.role === 'admin') acts.push(h('button', { class: 'link', type: 'button', onclick: () => confirm('Delete this message?') && ask(() => api('/chat/messages/' + m.id, { method: 'DELETE' })) }, 'Delete'));
    if (!mine) acts.push(h('button', { class: 'link', type: 'button', onclick: () => { const r = prompt('Why are you reporting this message? (optional)'); if (r !== null) ask(() => api(`/chat/messages/${m.id}/report`, { method: 'POST', body: { reason: r } }), 'Thanks, an admin will take a look.'); } }, 'Report'),
      h('button', { class: 'link', type: 'button', onclick: () => confirm(`Block ${m.user.name}? You will no longer see their messages.`) && ask(async () => { await api('/chat/block', { method: 'POST', body: { user_id: m.user.id } }); blocks(); }, 'Member blocked.') }, 'Block'));
    return h('article', { class: 'm' + (mine ? ' mine' : '') }, h('img', { class: 'avatar', src: photoUrl(m.user.photo), alt: '' }),
      h('div', { class: 'mbody' }, h('div', { class: 'meta' }, h('strong', null, m.user.name), m.user.admin ? h('span', { class: 'chip a' }, 'Admin') : null, h('time', { datetime: m.created_at }, fdt(m.created_at))),
        body, k !== 'text' && k !== 'sticker' && m.body ? h('p', { class: 'pre' }, m.body) : null, h('div', { class: 'acts' }, acts)));
  }
  async function poll() {
    try { const r = await api('/chat/messages'); me = r.me; const sig = r.messages.map(m => m.id).join(',');
      if (sig !== ids) { const old = new Set(ids.split(',')), atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
        const fresh = first ? 0 : r.messages.filter(m => !old.has(String(m.id)) && m.user.id !== me).length; ids = sig;
        log.replaceChildren(...(r.messages.length ? r.messages.map(item) : [h('p', { class: 'muted' }, 'No messages yet. Say hello!')]));
        if (atEnd || first) log.scrollTop = log.scrollHeight; if (fresh && document.hidden) { unseen += fresh; document.title = `(${unseen}) ${title}`; } }
      first = false; form.hidden = r.muted; $('#muted').hidden = !r.muted;
      if (!document.hidden && r.messages.length) api('/chat/read', { method: 'POST', body: { last_id: r.messages[r.messages.length - 1].id } }).catch(() => {});
    } catch (e) { if (e.status === 401) location.href = '/login.html?next=/chat.html'; }
  }
  async function blocks() { const r = await api('/chat/blocks');
    $('#blocks').replaceChildren(r.blocked.length ? h('ul', { class: 'list' }, r.blocked.map(b => h('li', { class: 'row-between' }, b.full_name, h('button', { class: 'btn sm out', type: 'button', onclick: () => ask(async () => { await api('/chat/block/' + b.id, { method: 'DELETE' }); blocks(); }) }, 'Unblock')))) : h('p', { class: 'muted' }, 'You have not blocked anyone.')); }
  const clearPending = () => { if (pending) URL.revokeObjectURL(pending.url); pending = null; pendingBox.hidden = true; pendingBox.replaceChildren(); };
  async function attach(blob, kind) {
    const max = info['chat_max_' + kind + '_mb']; if (blob.size > max * 1048576) return say(msg, `${kind[0].toUpperCase() + kind.slice(1)} files can be up to ${max} MB.`);
    say(msg, 'Uploading…', 'ok');
    try { const r = await api('/chat/upload', { method: 'POST', raw: blob, type: blob.type }); clearPending(); const url = URL.createObjectURL(blob); pending = { file: r.file, kind: r.kind, url };
      pendingBox.replaceChildren(kind === 'image' ? h('img', { src: url, alt: 'Picture to send', class: 'avatar big' }) : kind === 'video' ? h('video', { src: url, controls: true, class: 'avatar big' }) : h('audio', { src: url, controls: true }),
        h('button', { class: 'btn sm out', type: 'button', onclick: () => { clearPending(); say(msg, ''); } }, 'Remove'), h('span', { class: 'muted' }, 'Add a caption if you like, then press Send.')); pendingBox.hidden = false; say(msg, ''); }
    catch (e) { say(msg, e.message); }
  }
  form.addEventListener('submit', async e => { e.preventDefault(); const text = input.value.trim();
    if (pending) { await ask(() => api('/chat/messages', { method: 'POST', body: { kind: pending.kind, media: pending.file, body: text } })); clearPending(); input.value = ''; return; }
    if (text) { await ask(() => api('/chat/messages', { method: 'POST', body: { kind: 'text', body: text } })); input.value = ''; } });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  const emo = $('#emoji'), stk = $('#stickers');
  emo.replaceChildren(...EMOJI.map(x => h('button', { type: 'button', 'aria-label': 'Insert ' + x, onclick: () => { input.setRangeText(x, input.selectionStart, input.selectionEnd, 'end'); input.focus(); } }, x)));
  stk.replaceChildren(...Object.entries(STICKERS).map(([k, x]) => h('button', { type: 'button', 'aria-label': 'Send sticker ' + k, onclick: () => { stk.hidden = true; ask(() => api('/chat/messages', { method: 'POST', body: { kind: 'sticker', body: k } })); } }, x)));
  $('#emo').addEventListener('click', () => { emo.hidden = !emo.hidden; stk.hidden = true; }); $('#stk').addEventListener('click', () => { stk.hidden = !stk.hidden; emo.hidden = true; });
  $('#att').addEventListener('click', () => $('#file').click());
  $('#file').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) attach(f, f.type.startsWith('image/') ? 'image' : 'video'); });
  const mic = $('#mic'); if (!window.MediaRecorder || !navigator.mediaDevices) mic.hidden = true;
  mic.addEventListener('click', async () => {
    if (rec && rec.state === 'recording') return rec.stop();
    try { const stream = await navigator.mediaDevices.getUserMedia({ audio: true }), mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported(t)), chunks = [];
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); rec.ondataavailable = e => chunks.push(e.data);
      rec.onstop = () => { stream.getTracks().forEach(t => t.stop()); mic.textContent = '🎤'; mic.classList.remove('rec'); attach(new Blob(chunks, { type: rec.mimeType.split(';')[0] }), 'audio'); };
      rec.start(); mic.textContent = '⏹'; mic.classList.add('rec'); say(msg, 'Recording… press the button again to stop.', 'ok'); }
    catch { say(msg, 'We could not use your microphone. Check your browser permissions.'); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { unseen = 0; document.title = title; poll(); } });
  await poll(); await blocks(); setInterval(poll, 4000);
});
