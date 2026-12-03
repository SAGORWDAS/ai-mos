// Optional: Hunter.io finds the named decision-maker's email for a company domain.
// Free plan = 25 searches a month, no card. We only use it on a lead we are about to email whose
// address is generic (info@, hello@…), and never go over the monthly limit set in Settings.
const { getSetting, setSetting, getJSON, get, run, log } = require('./db');

const GENERIC = /^(info|hello|hi|contact|enquiries|enquiry|admin|office|team|sales|reception|mail|support|bookings?|studio|general)@/i;

function quota() {
  const month = new Date().toISOString().slice(0, 7);
  const u = getJSON('hunter_used', {});
  return { month, used: u.month === month ? +u.n || 0 : 0, limit: +getSetting('hunter_monthly') || 25 };
}

async function enrich(lead) {
  const key = getSetting('hunter_key');
  if (!key || !lead.email || !GENERIC.test(lead.email) || !lead.website) return false;
  const domain = lead.email.split('@')[1];
  if (get('SELECT 1 FROM seen WHERE url=?', 'hunter:' + domain)) return false;
  const q = quota();
  if (q.used >= q.limit) return false;
  run('INSERT OR IGNORE INTO seen(url) VALUES(?)', 'hunter:' + domain);
  const r = await fetch(`https://api.hunter.io/v2/domain-search?domain=${encodeURIComponent(domain)}&type=personal&limit=10&api_key=${encodeURIComponent(key)}`,
    { signal: AbortSignal.timeout(20000) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.errors?.[0]?.details || r.statusText);
  setSetting('hunter_used', JSON.stringify({ month: q.month, n: q.used + 1 }));

  const roles = (getJSON('brand', {}).roles || 'owner founder director manager principal').toLowerCase().match(/[a-z]{4,}/g) || [];
  const rank = (e) => (roles.some((w) => (e.position || '').toLowerCase().includes(w)) ? 0 : 2)
    + ({ executive: 0, senior: 1 }[e.seniority] ?? 2) - (e.confidence || 0) / 100;
  const best = (data.data?.emails || [])
    .filter((e) => e.value && e.first_name && (e.confidence || 0) >= 70 && e.verification?.status !== 'invalid')
    .sort((a, b) => rank(a) - rank(b))[0];
  if (!best || get('SELECT 1 FROM leads WHERE email=? AND id!=?', best.value, lead.id)) return false;
  const old = lead.email;
  const name = [best.first_name, best.last_name].filter(Boolean).join(' ');
  run('UPDATE leads SET email=?, name=?, role=?, notes=? WHERE id=?', best.value.toLowerCase(), name, best.position || lead.role || '',
    `${lead.notes || ''}${lead.notes ? ' · ' : ''}general inbox: ${lead.email}`, lead.id);
  Object.assign(lead, { email: best.value.toLowerCase(), name, role: best.position || lead.role });
  log('find', `Hunter: emailing ${name}${best.position ? ` (${best.position})` : ''} at ${lead.company} instead of ${old}`);
  return true;
}

module.exports = { enrich, quota };
