'use strict';
// Scheduled work: payment reminders, birthday alerts, 24-hour activity reports.
module.exports = ({ all, get, run, setting, notify, notifyAdmins }) => {
  const on = k => setting(k) !== '0';
  const tz = () => setting('timezone') || 'Africa/Lagos';
  const ymd = d => new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(new Date(d));
  const dateStr = d => new Intl.DateTimeFormat('en-GB', { timeZone: tz(), day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(d));
  const naira = k => '₦' + (k / 100).toLocaleString('en-NG');
  const once = (uid, kind, ref) => run('INSERT OR IGNORE INTO reminders(user_id,kind,ref) VALUES(?,?,?)', uid, kind, String(ref)).changes === 1;
  const lines = (title, items) => [`${title} (${items.length})`, ...(items.length ? items.map(i => '- ' + i) : ['- None'])];

  function paymentReminders(now) {
    const days = Number(setting('payment_reminder_days')), up = [], over = [];
    const rows = all("SELECT u.id,u.full_name,u.member_id,MAX(p.period_end) AS e FROM users u JOIN payments p ON p.user_id=u.id AND p.kind='premium' AND p.status='success' WHERE u.status='active' GROUP BY u.id");
    for (const r of rows) {
      const left = (new Date(r.e) - now) / 864e5;
      if (left > 0 && left <= days && once(r.id, 'renewal_due', r.e)) {
        notify(r.id, 'payment', 'Your membership renews soon', `Your Premium membership ends on ${dateStr(r.e)}. Pay before then to stay active.`, true);
        up.push(`${r.full_name} (${r.member_id}), due ${dateStr(r.e)}`);
      } else if (left <= 0 && once(r.id, 'expired', r.e)) {
        notify(r.id, 'payment', 'Your membership has expired', `Your Premium membership ended on ${dateStr(r.e)}. Pay to reactivate it.`, true);
        over.push(`${r.full_name} (${r.member_id}), expired ${dateStr(r.e)}`);
      }
    }
    if (up.length || over.length) notifyAdmins('payment', 'Renewals and overdue payments', [...lines('Renewals due soon', up), '', ...lines('Newly expired', over)].join('\n'), true);
    return { upcoming: up.length, overdue: over.length };
  }

  function birthdays(now) {
    const days = Number(setting('birthday_notice_days')), [Y, M, D] = ymd(now).split('-').map(Number), today = Date.UTC(Y, M - 1, D), found = [];
    const leap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    for (const u of all("SELECT id,full_name,member_id,dob FROM users WHERE status='active' AND role='member'")) {
      const [by, bm, bd] = u.dob.split('-').map(Number);
      const at = y => Date.UTC(y, bm - 1, bm === 2 && bd === 29 && !leap(y) ? 28 : bd);
      let y = Y; if (at(y) < today) y++;
      const left = Math.round((at(y) - today) / 864e5);
      if (left <= days && once(u.id, 'birthday', y)) found.push({ left, text: `${u.full_name} (${u.member_id}) turns ${y - by} on ${dateStr(at(y))} (${left === 0 ? 'today' : left === 1 ? 'tomorrow' : 'in ' + left + ' days'})` });
    }
    if (found.length) notifyAdmins('birthday', 'Upcoming birthdays', found.sort((a, b) => a.left - b.left).map(f => '- ' + f.text).join('\n'), true);
    return { birthdays: found.length };
  }

  function buildReport(ev) {
    const start = new Date(ev.starts_at), hrs = Number(setting('report_delay_hours'));
    const F = new Date(+start - 864e5).toISOString(), U = new Date(+start + hrs * 36e5).toISOString(), S = start.toISOString(), S12 = new Date(+start + 432e5).toISOString();
    const attendees = all('SELECT u.id,u.member_id,u.full_name,c.by_admin FROM checkins c JOIN users u ON u.id=c.user_id WHERE c.event_id=? ORDER BY c.checked_in_at', ev.id).map(a => ({ ...a,
      plan: get("SELECT 1 x FROM payments WHERE user_id=? AND kind='premium' AND status='success' AND datetime(period_start)<=datetime(?) AND datetime(period_end)>datetime(?)", a.id, S12, S) ? 'premium' : 'pay_as_you_go' }));
    const paid = all("SELECT p.kind,p.source,p.amount_kobo,u.full_name,u.member_id FROM payments p JOIN users u ON u.id=p.user_id WHERE p.status='success' AND ((p.kind='payg' AND p.event_id=?) OR (p.kind='premium' AND datetime(p.paid_at) BETWEEN datetime(?) AND datetime(?)))", ev.id, F, U);
    const problems = all("SELECT p.kind,p.status,p.amount_kobo,u.full_name,u.member_id FROM payments p JOIN users u ON u.id=p.user_id WHERE p.status IN ('failed','pending') AND datetime(p.created_at) BETWEEN datetime(?) AND datetime(?)", F, U);
    const joined = all("SELECT full_name,member_id FROM users WHERE role='member' AND datetime(created_at) BETWEEN datetime(?) AND datetime(?)", F, U);
    const paidPayg = new Set(all("SELECT user_id FROM payments WHERE kind='payg' AND event_id=? AND status='success'", ev.id).map(r => r.user_id));
    const irregular = [
      ...attendees.filter(a => a.plan === 'pay_as_you_go' && !paidPayg.has(a.id)).map(a => `${a.full_name} (${a.member_id}) checked in with no recorded payment for this session`),
      ...attendees.filter(a => a.by_admin).map(a => `${a.full_name} (${a.member_id}) was checked in manually by an admin`),
      ...all("SELECT detail FROM audit_log WHERE action='payment_mismatch' AND datetime(created_at) BETWEEN datetime(?) AND datetime(?)", F, U).map(r => `Payment ${r.detail} was rejected: amount did not match`)];
    const prem = attendees.filter(a => a.plan === 'premium').length, total = paid.reduce((s, p) => s + p.amount_kobo, 0);
    const data = { event: { id: ev.id, name: ev.name, starts_at: ev.starts_at }, total: attendees.length, premium: prem, pay_as_you_go: attendees.length - prem,
      attendees: attendees.map(a => ({ member_id: a.member_id, full_name: a.full_name, plan: a.plan })), payments: paid, payments_total_kobo: total, outstanding: problems, new_members: joined, irregularities: irregular };
    const text = [`Activity report: ${ev.name}`, dateStr(ev.starts_at), '',
      `Attendance: ${attendees.length} (Premium ${prem}, Pay-as-you-go ${attendees.length - prem})`, ...attendees.map(a => `- ${a.full_name} (${a.member_id}), ${a.plan === 'premium' ? 'Premium' : 'Pay-as-you-go'}`), '',
      ...lines(`Payments recorded, total ${naira(total)}`, paid.map(p => `${p.full_name} (${p.member_id}), ${naira(p.amount_kobo)}, ${p.source === 'admin_grant' ? 'complimentary premium' : p.kind === 'premium' ? 'monthly' : 'session'}`)), '',
      ...lines('Failed or pending payments', problems.map(p => `${p.full_name} (${p.member_id}), ${naira(p.amount_kobo)}, ${p.status}`)), '',
      ...lines('New members', joined.map(j => `${j.full_name} (${j.member_id})`)), '', ...lines('To review', irregular)].join('\n');
    return { data, text };
  }

  function reports(now) {
    const hrs = Number(setting('report_delay_hours')); let made = 0;
    const due = all("SELECT * FROM events WHERE report_sent_at IS NULL AND datetime(starts_at) > datetime(?) AND datetime(starts_at) <= datetime(?)", new Date(+now - 7 * 864e5).toISOString(), new Date(+now - hrs * 36e5).toISOString());
    for (const ev of due) {
      const { data, text } = buildReport(ev);
      run('INSERT INTO reports(event_id,data,text) VALUES(?,?,?)', ev.id, JSON.stringify(data), text);
      run('UPDATE events SET report_sent_at=? WHERE id=?', now.toISOString(), ev.id);
      notifyAdmins('report', `Activity report: ${ev.name}`, text, true); made++;
    }
    return { reports: made };
  }

  async function runAll(now = new Date()) {
    const out = {}, steps = [['payment_reminders_enabled', 'payments', paymentReminders], ['birthday_alerts_enabled', 'birthdays', birthdays], ['reports_enabled', 'reports', reports]];
    for (const [flag, name, fn] of steps) if (on(flag)) { try { out[name] = fn(now); } catch (e) { console.error(name + ' job failed', e); out[name] = 'error'; } }
    return out;
  }
  return { runAll };
};
