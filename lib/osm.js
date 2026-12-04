// Free lead source: OpenStreetMap (open data, no key, no cost).
// niche × place → map tags (asked once, cached) → businesses with their own website → public email.
// Nominatim and Overpass are free community services: we make a few small requests a day and cache results.
const { getSetting, getJSON, setJSON, get, run, log } = require('./db');
const { ask } = require('./ai');
const { nextMarket, findEmail, domainOf, hasMx } = require('./finder');

const UA = 'ai-marketing-team/1.0 (small business lead finder)';
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

// Bounding box of a city/region, cached forever.
async function bbox(place) {
  const cache = getJSON('osm_bbox', {});
  if (cache[place]) return cache[place];
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(place)}`,
    { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  const [hit] = await r.json().catch(() => []);
  if (!hit?.boundingbox) throw new Error(`Could not find "${place}" on the map`);
  let [s, n, w, e] = hit.boundingbox.map(Number);
  if (n - s < 0.05) { const lat = (s + n) / 2, lon = (w + e) / 2; [s, n, w, e] = [lat - 0.15, lat + 0.15, lon - 0.15, lon + 0.15]; } // matched a single building: widen to ~30 km
  cache[place] = [s, w, n, e];
  setJSON('osm_bbox', cache);
  return cache[place];
}

// Which OpenStreetMap tags mark this kind of business? One tiny AI call per niche, cached.
async function tagsFor(niche) {
  const cache = getJSON('osm_tags', {});
  if (cache[niche]) return cache[niche];
  const r = await ask({
    task: 'osm-tags', json: true, maxTokens: 150,
    system: 'You know OpenStreetMap tagging. Give the 1-4 most common OSM key/value tags used for this type of business (e.g. dentists → amenity=dentist, healthcare=dentist). Use only real, widely used tags. Return JSON {"tags":[["amenity","dentist"]]}; {"tags":[]} if businesses of this type are rarely on maps (e.g. online-only).',
    user: niche,
  });
  const tags = (r.tags || []).filter((t) => Array.isArray(t) && t.length === 2 && /^[a-z:_]+$/.test(t[0]) && /^[\w:;. -]+$/.test(t[1])).slice(0, 4);
  cache[niche] = tags;
  setJSON('osm_tags', cache);
  return tags;
}

async function overpass(tags, [s, w, n, e]) {
  const box = `(${s},${w},${n},${e})`;
  const q = `[out:json][timeout:60];(${tags.map(([k, v]) => `nwr["${k}"="${v}"]["name"]${box};`).join('')});out tags 400;`;
  let last;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(90000) });
      if (!r.ok) throw new Error(`map server busy (${r.status})`);
      return (await r.json()).elements || [];
    } catch (err) { last = err; }
  }
  throw last;
}

// A Facebook/Instagram/Linktree page is not a website of their own: treat it as "no website".
const SOCIAL = /facebook|instagram|linktr|google\.|business\.site|wa\.me|tiktok/i;
const siteOf = (t) => { const s = t.website || t['contact:website'] || ''; return SOCIAL.test(s) ? '' : s; };
const phoneOf = (t) => t.phone || t['contact:phone'] || t['contact:mobile'] || '';
const emailOf = (t) => (t.email || t['contact:email'] || '').split(/[;,\s]/)[0].trim().toLowerCase();
const addrOf = (t, place) => [t['addr:suburb'] || t['addr:city'], t['addr:state']].filter(Boolean).join(' ') || place;
const VALID = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

// Businesses with NO website (new-website clients). Email listed on the map → emailed like any lead (the email
// pitches a new website). No email but a phone → your "To call" list. Returns { emails, calls }.
async function addNoWebsite(places, m, maxEmails, maxCalls) {
  let emails = 0, calls = 0;
  for (const p of places) {
    if (emails >= maxEmails && calls >= maxCalls) break;
    if (siteOf(p.t) || get('SELECT 1 FROM seen WHERE url=?', p.key)) continue;
    const email = emailOf(p.t), phone = phoneOf(p.t);
    const note = `${m.niche} in ${addrOf(p.t, m.place)} · has NO website (found on OpenStreetMap)`;
    if (email && emails < maxEmails && VALID.test(email) && !get('SELECT 1 FROM leads WHERE email=?', email) && (await hasMx(email.split('@')[1]))) {
      run('INSERT OR IGNORE INTO seen(url) VALUES(?)', p.key);
      if (run("INSERT OR IGNORE INTO leads(name,email,company,website,notes,source,phone) VALUES('',?,?,'',?,'osm',?)", email, p.t.name, note, phone).changes) emails++;
    } else if (!email && phone && calls < maxCalls && !get('SELECT 1 FROM leads WHERE phone=?', phone)) {
      run('INSERT OR IGNORE INTO seen(url) VALUES(?)', p.key);
      run("INSERT INTO leads(company,notes,source,phone,status) VALUES(?,?,'osm',?,'call')", p.t.name, note, phone);
      calls++;
    }
  }
  return { emails, calls };
}

// Find up to `want` new email leads: businesses with a website (redesign/fix clients) and, when we sell websites,
// businesses with no website (new-website clients; emailed if the map lists an email, else added to the call list).
// Tries up to 3 niche × place combinations.
async function findLeads(want = 5) {
  if (!getSetting('niches').trim()) return 0;
  const web = require('./agents').sellsWebsites();
  let added = 0, calls = 0;
  for (let tries = 0; tries < 3 && added < want; tries++) {
    const m = nextMarket();
    if (!m?.place) return added; // map search needs a city or region
    const tags = await tagsFor(m.niche);
    if (!tags.length) continue;
    const all = (await overpass(tags, await bbox(m.place)))
      .map((x) => ({ key: `osm:${x.type}/${x.id}`, t: x.tags || {} }))
      .filter((p) => p.t.name && !p.t.brand && !p.t['brand:wikidata']) // skip chains and franchises
      .sort(() => Math.random() - 0.5);
    if (web) { const r = await addNoWebsite(all, m, want - added, want - calls); added += r.emails; calls += r.calls; }
    const places = all.filter((p) => siteOf(p.t));
    let checked = 0;
    for (const p of places) {
      if (added >= want || checked >= want * 4) break;
      if (get('SELECT 1 FROM seen WHERE url=?', p.key)) continue;
      run('INSERT OR IGNORE INTO seen(url) VALUES(?)', p.key);
      const domain = domainOf(siteOf(p.t));
      if (!domain || get('SELECT 1 FROM leads WHERE website LIKE ?', `%${domain}%`)) continue;
      checked++;
      const listed = (p.t.email || p.t['contact:email'] || '').toLowerCase();
      const email = await findEmail(domain, listed, '');
      if (!email || get('SELECT 1 FROM leads WHERE email=?', email) || !(await hasMx(email.split('@')[1]))) continue;
      if (run('INSERT OR IGNORE INTO leads(name,email,company,website,notes,source,phone) VALUES(?,?,?,?,?,?,?)',
        '', email, p.t.name, 'https://' + domain, `${m.niche} in ${addrOf(p.t, m.place)} (found on OpenStreetMap)`, 'osm', phoneOf(p.t)).changes) added++;
    }
    log('find', `OpenStreetMap: ${m.niche} in ${m.place} → ${places.length} with a website, ${all.length - places.length} without; ${added} new email lead${added === 1 ? '' : 's'}${web ? `, ${calls} to call (no website)` : ''} so far`);
  }
  return added;
}

module.exports = { findLeads, tagsFor, bbox };
