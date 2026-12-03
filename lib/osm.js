// Free lead source: OpenStreetMap (open data, no key, no cost).
// niche × place → map tags (asked once, cached) → businesses with their own website → public email.
// Nominatim and Overpass are free community services: we make a few small requests a day and cache results.
const { getSetting, getJSON, setJSON, get, run, log } = require('./db');
const { ask } = require('./ai');
const { nextMarket, findEmail, domainOf, hasMx } = require('./finder');

const UA = 'ai-marketing-team/1.0 (small business lead finder)';
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

// Bounding box of a city/region, cached forever.
async function bbox(place) {
  const cache = getJSON('osm_bbox', {});
  if (cache[place]) return cache[place];
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(place)}`,
    { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  const [hit] = await r.json().catch(() => []);
  if (!hit?.boundingbox) throw new Error(`Could not find "${place}" on the map`);
  const [s, n, w, e] = hit.boundingbox.map(Number);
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
  const q = `[out:json][timeout:60];(${tags.flatMap(([k, v]) => ['website', 'contact:website'].map((site) => `nwr["${k}"="${v}"]["${site}"]${box};`)).join('')});out tags 200;`;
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

// Find up to `want` new email leads. Tries up to 3 niche × place combinations. Returns number added.
async function findLeads(want = 5) {
  if (!getSetting('niches').trim()) return 0;
  let added = 0;
  for (let tries = 0; tries < 3 && added < want; tries++) {
    const m = nextMarket();
    if (!m?.place) return added; // map search needs a city or region
    const tags = await tagsFor(m.niche);
    if (!tags.length) continue;
    const places = (await overpass(tags, await bbox(m.place)))
      .map((x) => ({ key: `osm:${x.type}/${x.id}`, t: x.tags || {} }))
      .filter((p) => p.t.name && !p.t.brand && !p.t['brand:wikidata']) // skip chains and franchises
      .sort(() => Math.random() - 0.5);
    let checked = 0;
    for (const p of places) {
      if (added >= want || checked >= want * 4) break;
      if (get('SELECT 1 FROM seen WHERE url=?', p.key)) continue;
      run('INSERT OR IGNORE INTO seen(url) VALUES(?)', p.key);
      const site = p.t.website || p.t['contact:website'];
      const domain = domainOf(site);
      if (!domain || /facebook|instagram|linktr|google\./.test(domain) || get('SELECT 1 FROM leads WHERE website LIKE ?', `%${domain}%`)) continue;
      checked++;
      const listed = (p.t.email || p.t['contact:email'] || '').toLowerCase();
      const email = await findEmail(domain, listed, '');
      if (!email || get('SELECT 1 FROM leads WHERE email=?', email) || !(await hasMx(email.split('@')[1]))) continue;
      const addr = [p.t['addr:suburb'] || p.t['addr:city'], p.t['addr:state']].filter(Boolean).join(' ');
      const phone = p.t.phone || p.t['contact:phone'] || '';
      if (run('INSERT OR IGNORE INTO leads(name,email,company,website,notes,source,phone) VALUES(?,?,?,?,?,?,?)',
        '', email, p.t.name, 'https://' + domain, `${m.niche} in ${addr || m.place} (found on OpenStreetMap)`, 'osm', phone).changes) added++;
    }
    log('find', `OpenStreetMap: ${m.niche} in ${m.place} → ${places.length} independent businesses with a website, ${added} new email lead${added === 1 ? '' : 's'} so far`);
  }
  return added;
}

module.exports = { findLeads, tagsFor, bbox };
