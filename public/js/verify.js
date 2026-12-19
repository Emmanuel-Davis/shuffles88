ready(async () => {
  const t = new URLSearchParams(location.search).get('token'), msg = $('#msg'); if (!t) return say(msg, 'This link is missing its code.');
  try { await api('/verify', { method: 'POST', body: { token: t } }); say(msg, 'Your email is verified and your account is active.', 'ok'); $('#go').hidden = false; } catch (e) { say(msg, e.message); }
});
