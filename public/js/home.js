ready(async () => {
  try { const i = await api('/public/info'), f = (k, u) => k > 0 ? naira(k) + ' ' + u : 'Price coming soon';
    $('#prem').textContent = f(i.premium_price_kobo, 'per month'); $('#payg').textContent = f(i.payg_price_kobo, 'per session'); } catch {}
});
