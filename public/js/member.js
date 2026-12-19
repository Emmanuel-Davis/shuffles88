ready(async s => {
  if (!need(s)) return; if (s.user.role === 'admin') return location.replace('/admin.html');
  const info = await api('/public/info'), root = $('#app'), msg = $('#msg'), H = 36e5, now = () => Date.now();
  const dl = rows => h('dl', { class: 'facts' }, rows.map(([k, v]) => [h('dt', null, k), h('dd', null, v)]));
  const state = e => { const t = new Date(e.starts_at).getTime(); return e.checked_in ? 'done' : now() < t - info.checkin_opens_hours_before * H ? 'soon' : now() > t + info.checkin_closes_hours_after * H ? 'closed' : 'open'; };
  async function pay(kind, event_id, btn) { btn.disabled = true; try { location.href = (await api('/payments/initialize', { method: 'POST', body: { kind, event_id } })).authorization_url; } catch (e) { say(msg, e.message); btn.disabled = false; } }
  async function paint() {
    const [me, evs, nt] = await Promise.all([api('/me'), api('/events'), api('/notifications')]), u = me.user, m = me.membership;
    const sessions = evs.events.filter(e => ['open', 'soon'].includes(state(e)));
    const checklist = evs.events.filter(e => ['open', 'soon'].includes(state(e)) || (e.checked_in && now() - new Date(e.starts_at) < 3 * 864e5));
    const nameI = h('input', { value: u.full_name, required: true }), phoneI = h('input', { value: u.phone, type: 'tel', required: true }), picI = h('input', { type: 'file', accept: 'image/*' });
    const profile = h('section', { class: 'card' }, h('img', { class: 'avatar big', src: photoUrl(u.photo), alt: 'Your profile picture' }), h('h2', null, u.full_name),
      dl([['Member ID', u.member_id], ['Email', u.email], ['Phone', u.phone], ['Account status', chip(u.status)]]),
      h('details', null, h('summary', null, 'Edit profile'), h('form', { onsubmit: async e => { e.preventDefault();
        try { await api('/me', { method: 'PATCH', body: { full_name: nameI.value, phone: phoneI.value } }); if (picI.files[0]) await api('/me/photo', { method: 'POST', body: { photo: await shrink(picI.files[0]) } });
          say(msg, 'Profile updated.', 'ok'); paint(); } catch (er) { say(msg, er.message); } } },
        h('label', null, 'Full name', nameI), h('label', null, 'Phone number', phoneI), h('label', null, 'New profile picture (optional)', picI), h('p', null, h('button', { class: 'btn sm', type: 'submit' }, 'Save')))));
    const sel = h('select', { 'aria-label': 'Choose a session' }, sessions.map(e => h('option', { value: e.id }, `${e.name}, ${fdt(e.starts_at)}`)));
    const lp = m.last_payment;
    const plan = h('section', { class: 'card' }, h('div', { class: 'row-between' }, h('h2', null, m.premium_active ? 'Premium member' : 'Pay-as-you-go member'),
        m.premium_active ? chip('active', 'Subscription active') : m.overdue ? chip('expired') : chip('inactive', 'No subscription')),
      dl([['Last payment', lp ? `${fdate(lp.paid_at)}, ${naira(lp.amount_kobo)}` : 'None yet'], ['Next payment due', m.next_due ? fdate(m.next_due) : '—'], ['Subscription expires', m.expires_at ? fdate(m.expires_at) : '—'], ['Time left', m.premium_active ? m.days_left + ' days' : '—']]),
      h('progress', { max: 100, value: m.premium_active ? Math.min(100, Math.round(m.days_left / info.premium_period_days * 100)) : 0, 'aria-label': 'Membership validity remaining' }),
      h('p', null, h('button', { class: 'btn', disabled: !info.premium_price_kobo, onclick: e => pay('premium', null, e.target) }, info.premium_price_kobo ? `Pay monthly subscription, ${naira(info.premium_price_kobo)}` : 'Subscription price not set yet')),
      h('p', { class: 'muted' }, 'Or pay for a single session:'), sel,
      h('p', null, h('button', { class: 'btn out', disabled: !info.payg_price_kobo || !sessions.length, onclick: e => pay('payg', Number(sel.value), e.target) },
        !sessions.length ? 'No session open for payment' : info.payg_price_kobo ? `Pay ${naira(info.payg_price_kobo)} for this session` : 'Session price not set yet')));
    const checkin = h('section', { class: 'card' }, h('h2', null, 'Check in'), checklist.length ? h('ul', { class: 'list' }, checklist.map(e => { const st = state(e);
      return h('li', { class: 'row-between' }, h('div', null, h('strong', null, e.name), h('div', { class: 'muted' }, fdt(e.starts_at))),
        st === 'done' ? chip('success', 'Checked in') : st === 'open' ? h('button', { class: 'btn sm', onclick: async ev => { ev.target.disabled = true;
          try { await api('/checkin', { method: 'POST', body: { event_id: e.id } }); say(msg, 'You are checked in to ' + e.name + '.', 'ok'); paint(); } catch (er) { say(msg, er.message); ev.target.disabled = false; } } }, 'Check in')
          : chip('inactive', 'Opens ' + fdt(new Date(new Date(e.starts_at).getTime() - info.checkin_opens_hours_before * H)))); })) : h('p', { class: 'muted' }, 'No gaming session is open for check-in right now.'));
    const chat = h('section', { class: 'card' }, h('h2', null, 'Community chat'), h('p', null, 'Chat with other members, share photos and send voice notes.'), h('a', { class: 'btn out', href: '/chat.html' }, 'Open chat', me.chat_unread ? h('span', { class: 'badge' }, me.chat_unread) : null));
    const pays = h('section', { class: 'card' }, h('h2', null, 'Payment history'), tbl(['Date', 'Type', 'Amount', 'Reference', 'Status'],
      me.payments.map(p => [fdate(p.paid_at || p.created_at), p.source === 'admin_grant' ? 'Complimentary premium' : p.kind === 'premium' ? 'Monthly subscription' : 'Pay-as-you-go session', naira(p.amount_kobo), p.reference, chip(p.status)]), 'No payments yet.'));
    const notes = h('section', { class: 'card' }, h('div', { class: 'row-between' }, h('h2', null, 'Notifications'), nt.unread ? h('button', { class: 'btn sm out', onclick: async () => {
        for (const n of nt.notifications.filter(x => !x.read_at)) await api('/notifications/' + n.id + '/read', { method: 'POST' }); paint(); } }, 'Mark all as read') : null),
      nt.notifications.length ? h('ul', { class: 'list' }, nt.notifications.slice(0, 8).map(n => h('li', { class: n.read_at ? '' : 'unread' }, h('strong', null, n.title), h('div', { class: 'pre' }, n.body), h('div', { class: 'muted' }, fdt(n.created_at))))) : h('p', { class: 'muted' }, 'Nothing new.'));
    const pw = h('input', { type: 'password', autocomplete: 'current-password', required: true });
    const priv = h('section', { class: 'card' }, h('h2', null, 'Your data and privacy'), h('p', null, 'Download a copy of the personal information we hold about you, or delete your account.'),
      h('p', null, h('a', { class: 'btn sm out', href: '/api/me/export' }, 'Download my data')),
      h('details', null, h('summary', null, 'Delete my account'), h('p', null, 'This erases your name, contact details, picture and chat messages and ends your membership. We keep payment and attendance records without your name, because we must keep financial records. This cannot be undone.'),
        h('form', { onsubmit: async e => { e.preventDefault(); if (!confirm('Delete your account permanently?')) return; try { await api('/me/delete', { method: 'POST', body: { password: pw.value, confirm: 'DELETE' } }); location.href = '/'; } catch (er) { say(msg, er.message); } } },
          h('label', null, 'Enter your password to confirm', pw), h('p', null, h('button', { class: 'btn danger sm', type: 'submit' }, 'Delete my account')))));
    root.replaceChildren(h('div', { class: 'grid2' }, profile, plan), h('div', { class: 'grid2' }, checkin, chat), pays, h('br'), notes, h('br'), priv);
  }
  await paint();
});
