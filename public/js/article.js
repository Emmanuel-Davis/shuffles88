ready(async () => {
  const id = new URLSearchParams(location.search).get('id'), box = $('#article'), LABEL = { partnership: 'Partnership', news: 'News', announcement: 'Announcement', event: 'Event' };
  try { const a = (await api('/articles/' + encodeURIComponent(id))).article; document.title = a.title + ' · Shuffles.88';
    box.replaceChildren(h('p', null, h('a', { href: '/articles.html' }, '← All articles')), h('div', { class: 'row' }, h('span', { class: 'cat' }, LABEL[a.category]), a.visibility === 'members' ? h('span', { class: 'cat' }, 'Members only') : null, a.status === 'draft' ? h('span', { class: 'pin' }, 'Draft preview') : null),
      h('h1', null, a.title), h('p', { class: 'muted' }, fdate(a.published_at) + (a.partner_name ? ' · ' + a.partner_name : '')), a.image ? h('img', { class: 'cover big', src: '/api/article-image/' + a.image, alt: '' }) : null,
      ...a.body.split(/\n{2,}/).map(p => h('p', { class: 'pre body' }, p)),
      a.partner_url && /^https?:\/\//.test(a.partner_url) ? h('p', null, h('a', { class: 'btn', href: a.partner_url, target: '_blank', rel: 'noopener noreferrer' }, 'Visit ' + (a.partner_name || 'their website'))) : null);
  } catch (e) { if (e.status === 401) return need(null); say($('#msg'), e.message); }
});
