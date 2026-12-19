ready(async s => {
  if (!need(s, 'admin')) return;
  const panel = $('#panel'), msg = $('#msg'), views = {};
  const LABELS = { overview: 'Overview', members: 'Members', attendance: 'Attendance', payments: 'Payments', birthdays: 'Birthdays', reports: 'Reports', chat: 'Chat moderation', articles: 'Articles', privacy: 'Data & privacy', settings: 'Settings' };
  const card = (t, ...k) => h('section', { class: 'card' }, h('h3', null, t), ...k);
  const sel = (opts, label) => h('select', { 'aria-label': label }, opts.map(([v, t]) => h('option', { value: v }, t)));
  const stat = (l, v, c) => h('div', { class: 'card stat' }, h('div', { class: 'muted' }, c ? h('span', { class: 'dot ' + c }) : null, l), h('div', { class: 'big' }, v));
  const items = (a, empty) => a.length ? h('ul', { class: 'list' }, a.map(x => h('li', null, x))) : h('p', { class: 'muted' }, empty);
  const who = m => h('div', { class: 'who' }, h('img', { class: 'avatar', src: photoUrl(m.photo), alt: '' }), h('div', null, h('strong', null, m.full_name), h('div', { class: 'muted' }, [m.member_id, m.email].filter(Boolean).join(' · '))));
  const ptype = p => p.source === 'admin_grant' ? 'Complimentary' : p.kind === 'premium' ? 'Monthly' : 'Session';
  const act = (label, fn, cls = 'btn sm out') => h('button', { class: cls, type: 'button', onclick: async e => { e.target.disabled = true; try { await fn(); } catch (er) { say(msg, er.message); } e.target.disabled = false; } }, label);
  const show = () => { const t = LABELS[location.hash.slice(1)] ? location.hash.slice(1) : 'overview';
    $('#tabs').replaceChildren(...Object.keys(LABELS).map(k => h('a', { href: '#' + k, 'aria-current': k === t ? 'page' : null }, LABELS[k])));
    say(msg, ''); panel.replaceChildren(h('p', { class: 'muted' }, 'Loading…')); views[t]().catch(e => say(msg, e.message)); };
  window.addEventListener('hashchange', show);

  views.overview = async () => { const o = await api('/admin/overview');
    panel.replaceChildren(h('div', { class: 'stats' }, stat('Total members', o.total), stat('Active members', o.active, 'g'), stat('Premium subscribers', o.premium), stat('Pay-as-you-go members', o.pay_as_you_go),
      stat('Inactive or suspended', o.inactive, 'n'), stat('Today’s check-ins', o.checkins_today), stat('Payments, last 30 days', naira(o.received_30d_kobo)), stat('Overdue payments', o.overdue.length, 'r'), stat('Renewals due soon', o.renewals.length, 'a')),
      h('div', { class: 'grid2' }, card('Overdue', items(o.overdue.map(x => [h('strong', null, x.full_name), ` (${x.member_id}), expired ${fdate(x.expired)}`]), 'No overdue payments.')),
        card('Upcoming renewals', items(o.renewals.map(x => [h('strong', null, x.full_name), ` (${x.member_id}), due ${fdate(x.due)}, ${x.days_left} days left`]), 'No renewals due soon.')),
        card('Upcoming birthdays', items(o.birthdays.map(b => [h('strong', null, b.full_name), `, ${b.days === 0 ? 'today' : 'in ' + b.days + ' days'}`]), 'None in the next 30 days.'))));
  };
  views.members = async () => {
    const q = h('input', { type: 'search', placeholder: 'Search name, email, phone or member ID', 'aria-label': 'Search members' });
    const cat = sel([['', 'All categories'], ['premium', 'Premium'], ['pay_as_you_go', 'Pay-as-you-go']], 'Category');
    const st = sel([['', 'All statuses'], ['active', 'Active'], ['unverified', 'Unverified'], ['suspended', 'Suspended'], ['deactivated', 'Deactivated']], 'Status'), out = h('div'), detail = h('div');
    const setStatus = (id, status) => act(status === 'active' ? 'Activate' : status === 'suspended' ? 'Suspend' : 'Deactivate', async () => { await api(`/admin/members/${id}/status`, { method: 'POST', body: { status } }); load(); });
    async function load() { const r = await api(`/admin/members?q=${encodeURIComponent(q.value)}&status=${st.value}&category=${cat.value}`);
      out.replaceChildren(tbl(['Member', 'Plan', 'Last payment', 'Next due', 'Status', 'Actions'], r.members.map(m => { const ms = m.membership, lp = ms.last_payment;
        return [who(m), ms.premium_active ? chip('success', 'Premium') : ms.overdue ? chip('expired') : chip('inactive', 'Pay-as-you-go'), lp ? `${fdate(lp.paid_at)}, ${naira(lp.amount_kobo)}` : '—', ms.next_due ? fdate(ms.next_due) : '—', chip(m.status),
          h('div', { class: 'row' }, act('View', () => view(m.id)), ...(m.role === 'admin' ? [] : [m.status === 'active' ? [setStatus(m.id, 'suspended'), setStatus(m.id, 'deactivated')] : setStatus(m.id, 'active'),
            act(m.chat_muted ? 'Unmute chat' : 'Mute chat', async () => { await api(`/admin/members/${m.id}/chat-mute`, { method: 'POST', body: { muted: !m.chat_muted } }); load(); })]))]; }), 'No members match.')); }
    const actions = d => { const id = d.user.id, days = h('input', { type: 'number', min: 1, max: 366, value: 30, 'aria-label': 'Days of free premium' }), why = h('input', { placeholder: 'Reason (optional)', 'aria-label': 'Reason' });
      const live = d.payments.some(p => p.source === 'admin_grant' && p.status === 'success' && new Date(p.period_end) > new Date());
      return h('div', null, d.user.role === 'member' ? h('div', { class: 'filters' }, days, why, act('Give free premium', async () => { await api(`/admin/members/${id}/grant-premium`, { method: 'POST', body: { days: Number(days.value), reason: why.value } }); say(msg, 'Free premium granted.', 'ok'); view(id); load(); }, 'btn sm'),
          live ? act('End free premium', async () => { await api(`/admin/members/${id}/revoke-premium`, { method: 'POST' }); say(msg, 'Free premium ended.', 'ok'); view(id); load(); }) : null) : null,
        h('div', { class: 'row' }, h('a', { class: 'btn sm out', href: `/api/admin/members/${id}/export` }, 'Download their data'), d.user.role === 'admin' ? null : act('Erase personal data', async () => {
          const t = prompt(`This permanently erases ${d.user.full_name}'s personal data. Payment records are kept without their name. Type ${d.user.member_id} to confirm.`); if (t === null) return;
          await api(`/admin/members/${id}/erase`, { method: 'POST', body: { confirm: t } }); say(msg, 'Personal data erased.', 'ok'); detail.replaceChildren(); load(); }, 'btn sm danger')));
    };
    async function view(id) { const d = await api('/admin/members/' + id);
      detail.replaceChildren(card(d.user.full_name + ' (' + d.user.member_id + ')', h('p', { class: 'muted' }, `Joined ${fdate(d.user.created_at)}. Consent recorded ${d.user.consent_at ? fdate(d.user.consent_at) : 'n/a'}.`),
        actions(d), h('h3', null, 'Payments'), tbl(['Date', 'Type', 'Amount', 'Status', 'Reference'], d.payments.map(p => [fdate(p.paid_at || p.created_at), ptype(p), naira(p.amount_kobo), chip(p.status), p.reference]), 'No payments.'),
        h('h3', null, 'Attendance'), tbl(['Session', 'Checked in', 'How'], d.checkins.map(c => [c.name, fdt(c.checked_in_at), c.by_admin ? 'Manual' : 'Self']), 'No check-ins.'))); detail.scrollIntoView?.(); }
    panel.replaceChildren(h('form', { class: 'filters', onsubmit: e => { e.preventDefault(); load(); } }, q, cat, st, h('button', { class: 'btn sm', type: 'submit' }, 'Search')), out, h('br'), detail); await load();
  };
  views.attendance = async () => {
    const evs = (await api('/events')).events, mem = (await api('/admin/members?status=active')).members.filter(m => m.role === 'member');
    const ev = sel(evs.map(e => [e.id, `${e.name}, ${fdt(e.starts_at)}`]), 'Gaming night'), out = h('div');
    const nameI = h('input', { required: true, placeholder: 'e.g. Friday Game Night' }), whenI = h('input', { type: 'datetime-local', required: true }), who2 = sel(mem.map(m => [m.id, `${m.full_name} (${m.member_id})`]), 'Member');
    async function load() { if (!ev.value) return out.replaceChildren(h('p', { class: 'muted' }, 'No gaming sessions yet. Create one below.'));
      const a = await api(`/admin/events/${ev.value}/attendance`);
      out.replaceChildren(h('div', { class: 'stats' }, stat('Attended', a.total), stat('Premium', a.premium), stat('Pay-as-you-go', a.pay_as_you_go)), h('p', null, h('a', { class: 'btn sm out', href: `/api/admin/events/${ev.value}/attendance.csv` }, 'Export CSV')),
        tbl(['Member', 'Plan', 'Checked in', 'How'], a.attendees.map(x => [h('div', null, h('strong', null, x.full_name), h('div', { class: 'muted' }, x.member_id)), x.plan === 'premium' ? chip('success', 'Premium') : chip('inactive', 'Pay-as-you-go'), fdt(x.checked_in_at), x.by_admin ? 'Manual' : 'Self']), 'Nobody has checked in yet.')); }
    ev.addEventListener('change', load);
    panel.replaceChildren(card('Gaming night', ev, h('br'), out),
      h('div', { class: 'grid2' }, card('Check a member in manually', who2, h('p', null, act('Check in', async () => { await api('/admin/checkins', { method: 'POST', body: { user_id: Number(who2.value), event_id: Number(ev.value) } }); say(msg, 'Checked in.', 'ok'); load(); }, 'btn sm')), ),
        card('Create a gaming night', h('form', { onsubmit: async e => { e.preventDefault(); try { await api('/admin/events', { method: 'POST', body: { name: nameI.value, starts_at: new Date(whenI.value).toISOString() } }); say(msg, 'Gaming night created.', 'ok'); show(); } catch (er) { say(msg, er.message); } } },
          h('label', null, 'Name', nameI), h('label', null, 'Starts (your local time)', whenI), h('p', null, h('button', { class: 'btn sm', type: 'submit' }, 'Create'))))));
    await load();
  };
  views.payments = async () => {
    const q = h('input', { type: 'search', placeholder: 'Search member, ID or reference', 'aria-label': 'Search payments' }), st = sel([['', 'All statuses'], ['success', 'Successful'], ['pending', 'Pending'], ['failed', 'Failed']], 'Status'), kd = sel([['', 'All types'], ['premium', 'Monthly'], ['payg', 'Pay-as-you-go']], 'Type'), out = h('div');
    async function load() { const r = await api(`/admin/payments?q=${encodeURIComponent(q.value)}&status=${st.value}&kind=${kd.value}`);
      out.replaceChildren(tbl(['Member', 'Type', 'Amount', 'Status', 'Paid', 'Next due', 'Reference'], r.payments.map(p => [h('div', null, h('strong', null, p.full_name), h('div', { class: 'muted' }, p.member_id)), ptype(p), naira(p.amount_kobo), chip(p.status), fdate(p.paid_at), p.period_end ? fdate(p.period_end) : '—', p.reference]), 'No payments match.')); }
    panel.replaceChildren(h('form', { class: 'filters', onsubmit: e => { e.preventDefault(); load(); } }, q, st, kd, h('button', { class: 'btn sm', type: 'submit' }, 'Search')), out); await load();
  };
  views.birthdays = async () => { const r = await api('/admin/birthdays?days=90');
    panel.replaceChildren(card('Upcoming birthdays (next 90 days)', tbl(['Member', 'Date of birth', 'Next birthday', 'Turning', 'Days left'], r.birthdays.map(b => [who(b), fdate(b.dob), fdate(b.next), b.turns, b.days <= 5 ? chip('pending', b.days === 0 ? 'Today' : b.days + ' days') : chip('inactive', b.days + ' days')]), 'No birthdays in the next 90 days.'))); };
  views.reports = async () => { const r = await api('/admin/reports'), out = h('div');
    panel.replaceChildren(card('Activity reports', tbl(['Gaming night', 'Created', ''], r.reports.map(x => [x.name, fdt(x.created_at), act('Open', async () => { const d = await api('/admin/reports/' + x.id); out.replaceChildren(card(x.name, h('pre', { class: 'pre' }, d.text))); })]),
      'Reports appear here 24 hours after each gaming night.')), h('br'), out); };
  views.chat = async () => { const r = await api('/admin/chat/reports'), what = x => x.kind === 'text' ? x.body : x.kind === 'sticker' ? '[sticker]' : `[${x.kind === 'audio' ? 'voice note' : x.kind}]`;
    panel.replaceChildren(card('Reported chat messages', tbl(['Message', 'Author', 'Reported by', 'Actions'], r.reports.map(x => [h('div', null, h('div', { class: 'pre' }, what(x)), x.media ? h('a', { href: '/api/media/' + x.media, target: '_blank', rel: 'noopener' }, 'Open file') : null, x.reason ? h('div', { class: 'muted' }, 'Reason: ' + x.reason) : null),
      `${x.author} (${x.member_id})`, x.reporter, h('div', { class: 'row' }, act('Delete message', async () => { await api(`/admin/chat/reports/${x.id}/resolve`, { method: 'POST', body: { action: 'delete' } }); views.chat(); }, 'btn sm danger'),
        act('Dismiss', async () => { await api(`/admin/chat/reports/${x.id}/resolve`, { method: 'POST', body: { action: 'dismiss' } }); views.chat(); }), act(x.chat_muted ? 'Unmute author' : 'Mute author', async () => { await api(`/admin/members/${x.author_id}/chat-mute`, { method: 'POST', body: { muted: !x.chat_muted } }); views.chat(); }))]), 'No open reports.'))); };
  views.articles = async () => {
    const r = await api('/admin/articles'), form = h('div'), CATS = [['partnership', 'Partnership'], ['news', 'News'], ['announcement', 'Announcement'], ['event', 'Event']];
    const edit = async id => {
      const a = id ? (await api('/admin/articles/' + id)).article : { title: '', category: 'partnership', summary: '', body: '', partner_name: '', partner_url: '', visibility: 'public', status: 'draft', pinned: 0, image: null };
      let image = a.image; const img = h('img', { class: 'cover', alt: 'Cover picture preview', hidden: !a.image, src: a.image ? '/api/article-image/' + a.image : undefined });
      const f = { title: h('input', { value: a.title, required: true, maxlength: 120 }), category: sel(CATS, 'Category'), summary: h('textarea', { rows: 2, maxlength: 280 }), body: h('textarea', { rows: 10, maxlength: 10000, required: true }),
        pn: h('input', { value: a.partner_name || '', maxlength: 80 }), pu: h('input', { type: 'url', value: a.partner_url || '', placeholder: 'https://' }), vis: sel([['public', 'Public: anyone can read it'], ['members', 'Members only']], 'Who can read it'),
        st: sel([['draft', 'Draft (hidden)'], ['published', 'Published']], 'Status'), pin: h('input', { type: 'checkbox', checked: !!a.pinned }), nt: h('input', { type: 'checkbox' }), pic: h('input', { type: 'file', accept: 'image/*' }) };
      f.category.value = a.category; f.summary.value = a.summary; f.body.value = a.body; f.vis.value = a.visibility; f.st.value = a.status;
      f.pic.addEventListener('change', async () => { const file = f.pic.files[0]; if (!file) return;
        try { const data = await shrink(file, 1280); image = (await api('/admin/articles/image', { method: 'POST', body: { photo: data } })).file; img.src = data; img.hidden = false; } catch (e) { say(msg, e.message); } });
      form.replaceChildren(card(id ? 'Edit article' : 'New article', h('form', { onsubmit: async e => { e.preventDefault();
          const body = { title: f.title.value, category: f.category.value, summary: f.summary.value, body: f.body.value, partner_name: f.pn.value, partner_url: f.pu.value, visibility: f.vis.value, status: f.st.value, pinned: f.pin.checked, image, notify: f.nt.checked };
          try { await api(id ? '/admin/articles/' + id : '/admin/articles', { method: id ? 'PUT' : 'POST', body }); say(msg, 'Article saved.', 'ok'); views.articles(); } catch (er) { say(msg, er.message); } } },
        h('label', null, 'Title', f.title), h('label', null, 'Category', f.category), h('label', null, 'Short summary (shown in the list, up to 280 characters; leave blank to use the start of the text)', f.summary),
        h('label', null, 'Article text (a blank line starts a new paragraph)', f.body), h('label', null, 'Partner name (for partnerships)', f.pn), h('label', null, 'Partner website', f.pu),
        h('label', null, 'Cover picture (optional)', f.pic), img, h('label', null, 'Who can read it', f.vis), h('label', null, 'Status', f.st),
        h('label', { class: 'check' }, f.pin, 'Pin to the top of the list'), h('label', { class: 'check' }, f.nt, 'Notify members in the app when this is published (only the first time)'),
        h('p', null, h('button', { class: 'btn', type: 'submit' }, 'Save article'), ' ', h('button', { class: 'btn out', type: 'button', onclick: () => form.replaceChildren() }, 'Cancel')))));
      form.scrollIntoView?.();
    };
    panel.replaceChildren(h('p', null, act('New article', () => edit(null), 'btn')), tbl(['Title', 'Category', 'Status', 'Who can read', 'Updated', ''], r.articles.map(a => [h('strong', null, a.title), a.category, a.status === 'published' ? chip('success', 'Published') : chip('pending', 'Draft'),
      a.visibility === 'members' ? 'Members only' : 'Public', fdate(a.updated_at), h('div', { class: 'row' }, act('Edit', () => edit(a.id)), h('a', { class: 'btn sm out', href: '/article.html?id=' + a.id }, 'View'),
        act('Delete', async () => { if (!confirm('Delete this article permanently?')) return; await api('/admin/articles/' + a.id, { method: 'DELETE' }); say(msg, 'Article deleted.', 'ok'); views.articles(); }, 'btn sm danger'))]), 'No articles yet.'), h('br'), form);
  };
  views.privacy = async () => {
    const [b, inact] = await Promise.all([api('/admin/backups'), api('/admin/privacy/inactive')]), out = h('pre', { class: 'pre' });
    panel.replaceChildren(card('Backups', h('p', { class: 'muted' }, `A backup of the database and uploaded files is made automatically every night after 2am. The newest ${b.keep} are kept on the server. Download one regularly and keep it somewhere else, because a backup on the same server will not survive losing the server. Backups contain personal data, so store them safely.`),
        h('p', null, act('Back up now', async () => { await api('/admin/backups', { method: 'POST' }); say(msg, 'Backup created.', 'ok'); views.privacy(); }, 'btn sm')),
        tbl(['Backup', 'Created', 'Database size', ''], b.backups.map(x => [x.name, fdt(x.created_at), (x.db_bytes / 1048576).toFixed(2) + ' MB', h('a', { class: 'btn sm out', href: `/api/admin/backups/${x.name}/database` }, 'Download database')]), 'No backups yet.')),
      h('br'), card('Clean-up', h('p', { class: 'muted' }, 'Old chat messages, notifications, never-verified sign-ups, unused uploads and old log entries are removed automatically each day, following the limits in Settings. Payment and attendance records are never removed by this.'),
        h('p', null, act('Run clean-up now', async () => { out.textContent = JSON.stringify(await api('/admin/privacy/run', { method: 'POST' }), null, 2); }, 'btn sm')), out),
      h('br'), card('Members to review', h('p', { class: 'muted' }, inact.months ? `Members with no check-in or payment for ${inact.months} months. Review them and erase their personal data if they no longer need an account.` : 'Switched off in Settings.'),
        tbl(['Member', 'Last activity', ''], inact.members.map(m => [who(m), fdate(m.last_active), act('Erase personal data', async () => {
          const t = prompt(`This permanently erases ${m.full_name}'s personal data. Type ${m.member_id} to confirm.`); if (t === null) return;
          await api(`/admin/members/${m.id}/erase`, { method: 'POST', body: { confirm: t } }); say(msg, 'Personal data erased.', 'ok'); views.privacy(); }, 'btn sm danger')]), 'Nobody to review.')));
  };
  views.settings = async () => { const v = await api('/admin/settings'), money = ['premium_price_kobo', 'payg_price_kobo'], inputs = {};
    const F = [['premium_price_kobo', 'Monthly premium price (₦)'], ['payg_price_kobo', 'Pay-as-you-go price per session (₦)'], ['premium_period_days', 'Subscription length (days)'], ['payment_reminder_days', 'Payment reminder (days before due)'], ['birthday_notice_days', 'Birthday notice (days before)'],
      ['report_delay_hours', 'Activity report (hours after session start)'], ['checkin_opens_hours_before', 'Check-in opens (hours before start)'], ['checkin_closes_hours_after', 'Check-in closes (hours after start)'],
      ['chat_max_image_mb', 'Max chat picture size (MB)'], ['chat_max_video_mb', 'Max chat video size (MB)'], ['chat_max_audio_mb', 'Max voice note size (MB)'],
      ['retention_chat_days', 'Delete chat messages older than (days, 0 = never)'], ['retention_notifications_days', 'Delete notifications older than (days, 0 = never)'], ['retention_unverified_days', 'Delete never-verified sign-ups after (days, 0 = never)'],
      ['retention_audit_days', 'Delete log entries older than (days, 0 = never)'], ['retention_inactive_months', 'Flag members inactive for (months, 0 = off)'], ['backup_keep', 'Backups to keep']], T = [['payment_reminders_enabled', 'Send payment reminders'], ['birthday_alerts_enabled', 'Send birthday alerts'], ['reports_enabled', 'Create activity reports'], ['retention_enabled', 'Run the daily clean-up automatically'], ['backup_enabled', 'Make an automatic backup every night']];
    const out = h('pre', { class: 'pre' });
    panel.replaceChildren(card('Settings', h('form', { onsubmit: async e => { e.preventDefault(); const body = {};
        for (const [k] of F) body[k] = money.includes(k) ? Math.round(Number(inputs[k].value) * 100) : Number(inputs[k].value); for (const [k] of T) body[k] = inputs[k].checked ? 1 : 0;
        try { await api('/admin/settings', { method: 'PUT', body }); say(msg, 'Settings saved.', 'ok'); } catch (er) { say(msg, er.message); } } },
      F.map(([k, l]) => h('label', null, l, inputs[k] = h('input', { type: 'number', min: 0, step: money.includes(k) ? '0.01' : '1', required: true, value: money.includes(k) ? Number(v[k]) / 100 : v[k] }))),
      T.map(([k, l]) => h('label', { class: 'check' }, inputs[k] = h('input', { type: 'checkbox', checked: v[k] !== '0' }), l)), h('p', null, h('button', { class: 'btn', type: 'submit' }, 'Save settings'))),
      h('h3', null, 'Run now'), h('p', { class: 'muted' }, 'Checks for reminders, birthdays and reports right away. This also runs automatically every hour.'),
      h('p', null, act('Run reminders and reports now', async () => { out.textContent = JSON.stringify(await api('/admin/jobs/run', { method: 'POST' }), null, 2); })), out)); };
  show();
});
