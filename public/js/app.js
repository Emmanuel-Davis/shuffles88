'use strict';
(() => {
  const Q = [], TZ = 'Africa/Lagos';
  window.ready = fn => Q.push(fn);
  window.$ = (s, r = document) => r.querySelector(s);
  window.$$ = (s, r = document) => [...r.querySelectorAll(s)];
  window.h = (tag, attrs, ...kids) => { // builds elements safely: text is never treated as HTML
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v); }
    for (const c of kids.flat(3)) if (c != null && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return e;
  };
  window.api = async (path, o = {}) => {
    const init = { method: o.method || 'GET', credentials: 'same-origin', headers: {} };
    if (o.raw) { init.body = o.raw; init.headers['Content-Type'] = o.type; } else if (o.body !== undefined) { init.body = JSON.stringify(o.body); init.headers['Content-Type'] = 'application/json'; }
    const r = await fetch('/api' + path, init), j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Something went wrong. Please try again.'); e.status = r.status; throw e; }
    return j;
  };
  window.utc = s => new Date(/[TZ]/.test(String(s)) ? s : String(s).replace(' ', 'T') + 'Z');
  window.naira = k => '₦' + (k / 100).toLocaleString('en-NG');
  window.fdate = d => d ? utc(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ }) : '—';
  window.fdt = d => d ? utc(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: TZ }) : '—';
  const ST = { success: ['g', 'Successful'], active: ['g', 'Active'], pending: ['a', 'Pending'], failed: ['r', 'Failed'], overdue: ['r', 'Overdue'], expired: ['r', 'Expired'],
    suspended: ['n', 'Suspended'], deactivated: ['n', 'Deactivated'], unverified: ['a', 'Unverified'], inactive: ['n', 'Inactive'], deleted: ['n', 'Deleted'], revoked: ['n', 'Ended'] };
  window.chip = (key, text) => { const [c, t] = ST[key] || ['n', key]; return h('span', { class: 'chip ' + c }, text || t); };
  window.say = (el, msg, kind = 'err') => { el.textContent = msg || ''; el.className = 'msg ' + (msg ? kind : ''); };
  window.photoUrl = f => f ? '/api/media/' + f : '/img/avatar.svg';
  window.need = (s, role) => {
    if (!s) { location.href = '/login.html?next=' + encodeURIComponent(location.pathname + location.search); return false; }
    if (role && s.user.role !== role) { location.href = s.user.role === 'admin' ? '/admin.html' : '/member.html'; return false; } return true;
  };
  window.logout = async () => { await api('/logout', { method: 'POST' }).catch(() => {}); location.href = '/'; };
  window.tbl = (heads, rows, empty = 'Nothing here yet.') => h('div', { class: 'tblwrap' }, h('table', null, h('thead', null, h('tr', null, heads.map(x => h('th', { scope: 'col' }, x)))),
    h('tbody', null, rows.length ? rows.map(r => h('tr', null, r.map(c => h('td', null, c)))) : h('tr', null, h('td', { colspan: heads.length, class: 'muted' }, empty)))));
  window.shrink = (file, max = 512) => new Promise((ok, no) => { // resize a picture to 512px before upload
    const img = new Image(), u = URL.createObjectURL(file);
    img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', 0.85)); };
    img.onerror = () => no(new Error('That picture could not be read. Try a JPG or PNG.')); img.src = u;
  });
  function chrome(s) {
    const user = s?.user, page = document.body.dataset.page, cur = k => (page === k ? 'page' : null);
    const links = [h('a', { href: '/', 'aria-current': cur('home') }, 'Home'), h('a', { href: '/about.html', 'aria-current': cur('about') }, 'About'), h('a', { href: '/articles.html', 'aria-current': cur('articles') }, 'Articles')];
    if (user) links.push(h('a', { href: user.role === 'admin' ? '/admin.html' : '/member.html', 'aria-current': cur(user.role === 'admin' ? 'admin' : 'member') }, user.role === 'admin' ? 'Admin' : 'Dashboard'),
      h('a', { href: '/chat.html', 'aria-current': cur('chat') }, 'Chat', s.chat_unread ? h('span', { class: 'badge', 'aria-label': s.chat_unread + ' unread' }, s.chat_unread) : null),
      h('button', { class: 'btn sm light', onclick: logout }, 'Log out'));
    else links.push(h('a', { href: '/login.html', 'aria-current': cur('login') }, 'Log in'), h('a', { class: 'btn sm', href: '/register.html' }, 'Join Shuffles.88'));
    $('#chrome-top').replaceChildren(h('div', { class: 'wrap bar' }, h('a', { href: '/', class: 'logo', 'aria-label': 'Shuffles.88 home' }, h('img', { src: '/img/logo.png', alt: 'Shuffles' }), h('span', { class: 'tag' }, '.88')), h('nav', { 'aria-label': 'Main' }, links)));
    $('#chrome-foot').replaceChildren(h('div', { class: 'wrap bar' }, h('div', { class: 'dots' }, ['#FBBF2B', '#81C62D', '#F74B25', '#8A91A0'].map(c => { const d = h('span'); d.style.background = c; return d; }), '© 2026 Shuffles.88'),
      h('div', null, h('a', { href: '/' }, 'Home'), ' · ', h('a', { href: '/about.html' }, 'About'), ' · ', h('a', { href: '/articles.html' }, 'Articles'))));
  }
  document.addEventListener('error', e => { const t = e.target; if (t.tagName === 'IMG' && t.classList.contains('avatar') && !t.src.endsWith('avatar.svg')) t.src = '/img/avatar.svg'; }, true);
  document.addEventListener('DOMContentLoaded', async () => {
    let s = null; try { s = await api('/me'); } catch {}
    chrome(s);
    $$('img[data-slot]').forEach(img => { const swap = () => img.replaceWith(h('div', { class: 'ph' }, img.dataset.slot)); if (img.complete && img.naturalWidth === 0) swap(); else img.addEventListener('error', swap, { once: true }); });
    for (const fn of Q) { try { await fn(s); } catch (e) { console.error(e); } }
  });
})();
