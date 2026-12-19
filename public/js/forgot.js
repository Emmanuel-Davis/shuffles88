ready(async () => {
  const t = new URLSearchParams(location.search).get('token'), msg = $('#msg');
  if (t) { $('#ask').hidden = true; $('#reset').hidden = false;
    $('#reset').addEventListener('submit', async e => { e.preventDefault();
      try { await api('/reset', { method: 'POST', body: { token: t, password: $('#pw').value } }); say(msg, 'Password changed. You can log in now.', 'ok'); $('#reset').hidden = true; $('#login').hidden = false; } catch (er) { say(msg, er.message); } }); }
  else $('#ask').addEventListener('submit', async e => { e.preventDefault();
    try { say(msg, (await api('/forgot', { method: 'POST', body: { email: $('#email').value } })).message, 'ok'); } catch (er) { say(msg, er.message); } });
});
