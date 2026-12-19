ready(async () => {
  const CATS = [['', 'All'], ['partnership', 'Partnerships'], ['news', 'News'], ['announcement', 'Announcements'], ['event', 'Events']], LABEL = { partnership: 'Partnership', news: 'News', announcement: 'Announcement', event: 'Event' };
  let cat = new URLSearchParams(location.search).get('category') || '';
  async function load() {
    $('#cats').replaceChildren(...CATS.map(([v, t]) => h('a', { href: v ? '?category=' + v : location.pathname, 'aria-current': v === cat ? 'page' : null, onclick: e => { e.preventDefault(); cat = v; history.replaceState(null, '', v ? '?category=' + v : location.pathname); load(); } }, t)));
    const r = await api('/articles' + (cat ? '?category=' + encodeURIComponent(cat) : ''));
    $('#grid').replaceChildren(...(r.articles.length ? r.articles.map(a => h('article', { class: 'card art' }, a.image ? h('img', { class: 'cover', src: '/api/article-image/' + a.image, alt: '', loading: 'lazy' }) : null,
      h('div', { class: 'row' }, h('span', { class: 'cat' }, LABEL[a.category]), a.pinned ? h('span', { class: 'pin' }, 'Pinned') : null, a.visibility === 'members' ? h('span', { class: 'cat' }, 'Members only') : null),
      h('h3', null, h('a', { href: '/article.html?id=' + a.id }, a.title)), h('p', { class: 'muted' }, fdate(a.published_at) + (a.partner_name ? ' · ' + a.partner_name : '')), h('p', null, a.summary), h('a', { href: '/article.html?id=' + a.id }, 'Read more')))
      : [h('p', { class: 'muted' }, 'Nothing has been published here yet.')]));
  }
  await load();
});
