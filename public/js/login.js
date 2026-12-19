ready(async s => {
  if (s) return location.replace(s.user.role === 'admin' ? '/admin.html' : '/member.html');
  $('#f').addEventListener('submit', async e => {
    e.preventDefault(); const msg = $('#msg'); say(msg, '');
    try { const r = await api('/login', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }), n = new URLSearchParams(location.search).get('next');
      location.href = n && /^\/[^/\\]/.test(n) ? n : (r.user.role === 'admin' ? '/admin.html' : '/member.html'); } catch (er) { say(msg, er.message); }
  });
});
