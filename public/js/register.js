ready(async s => {
  if (s) return location.replace('/member.html');
  let photo = null; const msg = $('#msg'); $('#dob').max = new Date().toISOString().slice(0, 10);
  $('#photo').addEventListener('change', async e => { const f = e.target.files[0]; if (!f) return;
    try { photo = await shrink(f); $('#preview').src = photo; $('#preview').hidden = false; say(msg, ''); } catch (er) { photo = null; say(msg, er.message); } });
  $('#f').addEventListener('submit', async e => {
    e.preventDefault(); if (!photo) return say(msg, 'Please add a profile picture.');
    const d = Object.fromEntries(new FormData(e.target)), btn = $('button[type=submit]'); btn.disabled = true;
    try { await api('/register', { method: 'POST', body: { full_name: d.full_name, email: d.email, phone: d.phone, dob: d.dob, password: d.password, photo, consent: $('#consent').checked } });
      $('#f').replaceWith(h('div', { class: 'card' }, h('h2', null, 'Check your email'), h('p', null, 'We sent a verification link to ' + d.email + '. Open it to activate your account.'))); }
    catch (er) { say(msg, er.message); btn.disabled = false; }
  });
});
