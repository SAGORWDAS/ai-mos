// Website check used to personalise the first email with EXACT, verifiable reasons.
// Free only: our own page checks, plus Google PageSpeed Insights when a free API key is set (Settings).
// Facts are ordered by how much they cost the business (speed/mobile/leads first), max 6.
const { getSetting } = require('./db');
const { ask } = require('./ai');

// Well-built sites pass every technical check. Then the AI reads the homepage (~$0.001)
// and names what a visitor-to-customer review would flag, using only what is on the page.
async function conversionReview(html) {
  try {
    const heads = [...html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 15);
    const text = html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&amp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 3500);
    const r = await ask({
      task: 'audit', json: true, maxTokens: 250,
      system: 'You review a small business homepage like a website conversion expert. Name the 2-3 most important, SPECIFIC things on THIS page that lose them customers, e.g. no customer reviews or testimonials shown, no clear call to action near the top, headline says nothing about what they do or where, no prices/packages or service areas, no photos of their team or work, no trust signals (licences, years, guarantees), wall of text, booking/quote hidden. Only flag what is clearly evident from the text below; never invent. Each issue max 16 words, plain words, kind tone. Return JSON {"issues":["..."]}.',
      user: `Headings: ${heads.join(' | ')}\n\nPage text: ${text}`,
    });
    return (Array.isArray(r.issues) ? r.issues : []).filter((x) => typeof x === 'string' && x.trim()).slice(0, 3).map((t) => ({ w: 5, t: t.trim().replace(/\.$/, '') }));
  } catch { return []; }
}

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36' };

async function pageSpeed(url) {
  const key = getSetting('psi_key');
  if (!key) return [];
  try {
    const q = `url=${encodeURIComponent(url)}&strategy=mobile&category=performance&category=seo&category=accessibility&key=${encodeURIComponent(key)}`;
    const r = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`, { signal: AbortSignal.timeout(90000) });
    if (!r.ok) return [];
    const { categories: c = {}, audits: a = {} } = (await r.json()).lighthouseResult || {};
    const out = [];
    const perf = Math.round((c.performance?.score ?? 1) * 100), lcp = a['largest-contentful-paint'];
    if (perf < 80) out.push({ w: 10, t: `Google PageSpeed (mobile) scores the site ${perf}/100${lcp?.displayValue ? `; the main content takes ${lcp.displayValue.replace(/\s/g, ' ')} to appear on a phone` : ''}` });
    const cls = a['cumulative-layout-shift']?.numericValue;
    if (cls > 0.25) out.push({ w: 5, t: `Content jumps around while the page loads on mobile (layout shift ${cls.toFixed(2)}, Google's limit is 0.1)` });
    const seo = Math.round((c.seo?.score ?? 1) * 100);
    if (seo < 90) out.push({ w: 6, t: `Google's own SEO check scores the homepage ${seo}/100` });
    const acc = Math.round((c.accessibility?.score ?? 1) * 100);
    if (acc < 85) out.push({ w: 3, t: `Accessibility score ${acc}/100 (harder to use for older visitors and screen readers)` });
    return out;
  } catch { return []; }
}

async function auditSite(website) {
  if (!website) return 'They have NO website of their own (customers can only find them on maps, directories or social media).';
  const url = /^https?:/.test(website) ? website : 'https://' + website;
  const t0 = Date.now();
  let res, html;
  try {
    res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000), redirect: 'follow' });
    html = await res.text();
  } catch {
    return 'Their website did not load when we checked it.';
  }
  const ms = Date.now() - t0, f = [];
  const add = (w, t) => f.push({ w, t });
  const year = new Date().getFullYear();
  const origin = new URL(res.url || url).origin;

  // Lost customers: errors, security, phones, speed, enquiries.
  if (!res.ok) add(10, `Homepage returned an error (${res.status})`);
  if (res.url.startsWith('http:')) add(9, 'Site is not on HTTPS, so browsers label it "Not secure"');
  if (!/<meta[^>]+name=["']viewport/i.test(html)) add(9, 'No mobile viewport tag, so the site is hard to use on phones');
  if (ms > 3500) add(8, `Homepage took ${(ms / 1000).toFixed(1)}s to respond when we tested it`);
  if (!/<form/i.test(html) && !/calendly|book(ing)?|appointment|schedule|enquir|quote/i.test(html)) add(7, 'No contact form, quote request or online booking on the homepage');
  if (!/href=["']tel:/i.test(html)) add(5, 'Phone number is not tap-to-call on mobile');
  if (res.url.startsWith('https:') && /(src|href)=["']http:\/\/(?!www\.w3\.org)/i.test(html)) add(5, 'Page loads some files over insecure http://, which can trigger browser warnings');
  const kb = html.length / 1024, scripts = (html.match(/<script\b[^>]*\bsrc=/gi) || []).length;
  if (kb > 1500) add(6, `Homepage HTML alone is ${Math.round(kb)} KB (slow on mobile data)`);
  if (scripts > 25) add(4, `Homepage loads ${scripts} separate scripts, which slows it down`);

  // Dated / unmaintained.
  const cy = [...html.matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?(\d{4})/gi)].map((m) => +m[1]).filter((y) => y > 1995 && y <= year);
  if (cy.length && Math.max(...cy) < year - 1) add(6, `Footer copyright says ${Math.max(...cy)}, so the site looks unmaintained`);
  const wp = html.match(/<meta[^>]+generator[^>]+WordPress\s*([\d.]+)/i)?.[1];
  if (wp && parseFloat(wp) < 6.2) add(6, `Runs an old WordPress version (${wp}), a security and speed risk`);
  const jq = html.match(/jquery[.-]?(\d+)\.(\d+)(?:\.\d+)?(?:\.min)?\.js/i);
  if (jq && +jq[1] < 3) add(4, `Uses an outdated jQuery library (${jq[1]}.${jq[2]}) with known security issues`);
  const builder = html.match(/wix\.com|squarespace|weebly|godaddy|jimdo|site123/i)?.[0];
  if (builder) add(4, `Built with ${builder.replace(/\..*/, '')}, which limits speed and SEO control`);
  if (/<table[^>]*>\s*<tr/i.test(html) && (html.match(/<table/gi) || []).length > 3) add(4, 'Layout is built with old-style tables');
  if (/<marquee|<font\b|<center>|\.swf\b/i.test(html)) add(5, 'Uses outdated HTML (font/center tags or Flash)');

  // Found on Google / shared well.
  if (!/<meta[^>]+name=["']description["'][^>]+content=["'][^"']{20,}/i.test(html)) add(5, 'No meta description, so Google writes its own search snippet');
  const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || '').trim();
  if (!title) add(5, 'Homepage has no page title');
  else if (title.length < 15 || /^(home|homepage|welcome)$/i.test(title)) add(5, `Page title is just "${title}", which says nothing to Google`);
  if (!/<h1\b/i.test(html)) add(4, 'No main heading (H1) on the homepage, which weakens SEO');
  if (!/application\/ld\+json/i.test(html)) add(4, 'No structured business data (schema), so Google shows less about them in search');
  if (!/property=["']og:image/i.test(html)) add(2, 'No social preview image: links shared on Facebook or LinkedIn show no picture');
  const imgs = html.match(/<img\b[^>]*>/gi) || [], noAlt = imgs.filter((i) => !/\balt=["'][^"']+/i.test(i)).length;
  if (noAlt >= 3) add(3, `${noAlt} of ${imgs.length} homepage images have no alt text (SEO and accessibility)`);
  if (!/rel=["'](shortcut )?icon/i.test(html)) add(2, 'No favicon (blank icon in browser tabs and bookmarks)');
  try {
    const sm = await fetch(origin + '/sitemap.xml', { headers: UA, signal: AbortSignal.timeout(8000) });
    if (!sm.ok || !/<(urlset|sitemapindex)/i.test((await sm.text()).slice(0, 2000))) add(3, 'No sitemap.xml, so Google finds new pages more slowly');
  } catch { /* skip */ }

  f.push(...(await pageSpeed(res.url || url)));
  if (f.length < 2) f.push(...(await conversionReview(html)));
  if (!f.length) return 'Site looks modern; no obvious issues.';
  return f.sort((a, b) => b.w - a.w).slice(0, 6).map((x) => x.t).join('; ');
}

module.exports = { auditSite };
