ready(async s => {
  const q = new URLSearchParams(location.search), ref = q.get('reference') || q.get('trxref'), box = $('#result'), msg = $('#msg');
  if (!need(s)) return; if (!ref) return say(msg, 'No payment reference was found.');
  let st = 'pending';
  for (let i = 0; i < 5 && st === 'pending'; i++) { try { st = (await api('/payments/verify/' + encodeURIComponent(ref))).status; } catch (e) { return say(msg, e.message); }
    box.replaceChildren(chip(st)); if (st === 'pending') await new Promise(r => setTimeout(r, 3000)); }
  say(msg, st === 'success' ? 'Payment received. Thank you!' : st === 'failed' ? 'The payment did not go through. You can try again from your dashboard.' : 'We are still waiting for confirmation. Check your dashboard in a few minutes.', st === 'success' ? 'ok' : 'err');
});
