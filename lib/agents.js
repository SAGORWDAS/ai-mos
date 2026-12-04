// The "team": each role is a short prompt over a compact brand brief (keeps tokens low).
const { ask } = require('./ai');
const { getJSON } = require('./db');

const RULES = 'Never invent facts, prices, stats, clients or testimonials not in the brief. Plain, human, specific language. No hype words (revolutionary, game-changer, unlock, leverage, synergy).';

function brief() {
  const b = getJSON('brand', {});
  if (!b.name) throw new Error('Fill in your Brand first (Brand page) so the team knows what you sell.');
  return [
    `Business: ${b.name}${b.website ? ` (${b.website})` : ''}`,
    b.offer && `Offer: ${b.offer}`,
    b.services && `Services we sell (pitch the ONE that best fits this lead):\n${b.services}`,
    b.audience && `Ideal customer: ${b.audience}`,
    b.usp && `Why us: ${b.usp}`,
    b.pricing && `Pricing: ${b.pricing}`,
    b.proof && `Proof we can mention: ${b.proof}`,
    b.tone && `Voice: ${b.tone}`,
    b.avoid && `Never say: ${b.avoid}`,
    b.cta && `Main call to action: ${b.cta}`,
    b.hook && `Free value we can offer: ${b.hook}`,
    b.roles && `Who decides to buy: ${b.roles}`,
  ].filter(Boolean).join('\n');
}

// True when we sell websites / web work: a lead's own website is then the thing we improve,
// so we check it and skip leads whose site is already modern. Older briefs have no flag: guess from the text.
function sellsWebsites(b = getJSON('brand', {})) {
  if (b.web_service === 'yes' || b.web_service === true) return true;
  if (b.web_service === 'no' || b.web_service === false) return false;
  return /web ?(site|design|develop)|redesign|wordpress|landing page/i.test(`${b.offer || ''} ${b.services || ''}`);
}

const pageText = (html) => html
  .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();

async function brandFromWebsite(url) {
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Could not open ${url} (${res.status})`);
  const html = await res.text();
  let text = pageText(html).slice(0, 5000);
  // Also read the services/about pages (free: no AI call), so the brief covers everything they sell.
  const origin = new URL(res.url || url).origin;
  const more = [...new Set([...html.matchAll(/href=["']([^"'#?]+)["']/gi)].map((m) => { try { return new URL(m[1], origin).href; } catch { return ''; } })
    .filter((u) => u.startsWith(origin) && /\/(services?|solutions?|what-we-do|about(-us)?|industries|who-we-help|pricing)\/?$/i.test(u)))].slice(0, 2);
  for (const u of more) {
    try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) }); if (r.ok) text += `\n\n[${u}]\n` + pageText(await r.text()).slice(0, 2500); } catch { /* skip */ }
  }
  const r = await ask({
    task: 'brand', json: true, maxTokens: 1400,
    system: `You extract a marketing brief from website text. Return JSON with keys: name, offer, services (every service they sell, one per line as "Service: who needs it / the sign they need it"), audience, usp, pricing, proof, tone, cta, hook (a free, low-effort offer that gets a first yes, e.g. free audit/mockup/trial; "" if none fits), search_hint (where to find buyers on the web: types of companies, industries, regions), roles (job titles of the person who decides to buy, e.g. "owner, practice manager"), signal (what a public post from a ready buyer looks like, e.g. "a business asking to hire someone to build or redesign their website"), web_service ("yes" if they sell website design/development/redesign/speed work, else "no"), niches (array of 8-12 specific business types that buy this and can pay well, plural, e.g. "Dental clinics"), places (array of 3-6 cities or regions where they sell, their own city first; [] if they sell online worldwide). Each text value is one or two short sentences, or "" if the text does not say. ${RULES}`,
    user: `URL: ${url}\n\n${text}`,
  });
  for (const k of ['niches', 'places']) r[k] = (Array.isArray(r[k]) ? r[k] : String(r[k] || '').split('\n')).map((x) => String(x).trim()).filter(Boolean);
  r.web_service = /^y/i.test(String(r.web_service)) ? 'yes' : 'no';
  return { ...r, website: url };
}

const plan = (goal) => ask({
  task: 'strategy', maxTokens: 1800,
  system: `You are a senior CMO for a small business with a tiny budget. Write a practical 30-day marketing plan in Markdown. Sections: ## Goal & target, ## Best 3 channels (and why), ## Weekly plan (Week 1-4, concrete tasks), ## Email outreach angle (who to contact, 2 subject line ideas), ## Content ideas (8 bullets), ## What to measure. Keep it under 600 words. ${RULES}`,
  user: `${brief()}\n\nGoal for the next 30 days: ${goal || 'Get first paying customers'}`,
});

const CHANNEL_GUIDE = {
  LinkedIn: 'LinkedIn post, 80-180 words, strong first line, short paragraphs, 1 question at the end, max 3 hashtags.',
  'X / Twitter': 'Single tweet under 270 characters, punchy, max 1 hashtag.',
  Facebook: 'Facebook post, 40-120 words, friendly, clear call to action.',
  Instagram: 'Instagram caption, 50-120 words, line breaks, 5-8 relevant hashtags at the end, plus a one-line image idea in [brackets] at the top.',
  'Blog post': 'Blog post in Markdown, 500-700 words, SEO-friendly H1 and H2s, meta description on the first line as "Meta: ...".',
  Newsletter: 'Email newsletter: Subject line, preview text, then a 150-250 word body with one call to action.',
  'Google / Meta ad': 'Ad copy: 3 headlines (max 30 chars), 2 descriptions (max 90 chars), 1 primary text (max 125 chars).',
};

async function content(channel, topic, count = 3) {
  const guide = CHANNEL_GUIDE[channel] || channel;
  const r = await ask({
    task: 'content', json: true, maxTokens: channel === 'Blog post' ? 1600 : 1200,
    system: `You are a marketing copywriter. Write ${count} distinct variations. Format: ${guide} ${RULES} Return JSON: {"items": ["...", "..."]}.`,
    user: `${brief()}\n\nTopic / angle: ${topic || 'Introduce what we do and who it helps'}`,
  });
  return (r.items || []).filter(Boolean).slice(0, count);
}

async function scoreLeads(leads) {
  const r = await ask({
    task: 'score', json: true, maxTokens: 60 + leads.length * 60,
    system: 'You qualify B2B/B2C leads against the ideal customer. Score 0-100 (fit + likely need + ability to pay: established businesses with high-value customers score higher). Return JSON {"scores":[{"id":1,"score":80,"reason":"max 12 words"}]}. If info is thin, score around 50 and say so.',
    user: `${brief()}\n\nLeads:\n${leads.map((l) => `${l.id}. ${l.name || '?'} | ${l.role || ''} | ${l.company || ''} | ${l.website || ''} | ${l.notes || ''}${l.audit ? ' | site check: ' + l.audit : ''}`).join('\n')}`,
  });
  return r.scores || [];
}

function lead(l) {
  return `Name: ${l.name || 'unknown'}\nRole: ${l.role || ''}\nCompany: ${l.company || ''}\nWebsite: ${l.website || ''}\nNotes: ${l.notes || ''}${l.audit ? `\nWebsite check (verified facts): ${l.audit}` : ''}`;
}

const HUMAN = 'Write like a real person typing a quick note to one person, not marketing copy. Short sentences, everyday words, Australian English, contractions are fine. Plain text only: no bullet points, no bold, no emojis, at most one exclamation mark. Every sentence must be specific to THIS person or say something useful; cut anything that could be sent to anyone. Never use: "I hope this email finds you well", "I wanted to reach out", "I came across", "touch base", "just checking in", "elevate", "boost your online presence", "take your business to the next level", "in today\'s digital world", "seamless", "cutting-edge", "stunning", "game-changer", "leverage", "synergy", "don\'t hesitate to". Do NOT add any sign-off, closing words or name: end with your last sentence (a signature with the sign-off is added automatically).';
const EMAIL_RULES = `${HUMAN} Cold email: VERY short. ALWAYS start the body with the greeting line (e.g. "Hi Sarah," or "Hi there,") on its own line. Never use em dashes. After the greeting line, write 2 sentences at most, 20-40 words in total, as ONE short paragraph: sentence 1 is one real, specific detail about THEM and what we would do about it; sentence 2 is one easy yes/no question (the free offer if we have one). Nothing else: no intro about us, no second paragraph. No links. Subject: 3-7 words that hit an emotion the owner already feels about THEIR business, built on the exact issue found: lost customers, missed calls/bookings, being overtaken by competitors, looking dated, pride in their work not showing online (e.g. "customers leaving before your page loads", "your work deserves a better first impression", "is your site sending jobs to competitors?", "{Business} is invisible on phones"). Use their business name or trade when it fits. Eye-catching but honest: never clickbait, fake urgency, ALL CAPS, emojis, "Re:" or "quick note/question". Do not add an unsubscribe line (one is added automatically).`;

const firstEmail = (l, sender) => ask({
  task: 'outreach', json: true, maxTokens: 400,
  system: `You write first-touch sales emails. ${EMAIL_RULES} Opening: if a "Website check" fact relates to what we sell, open with ONE of them as a kind, specific, helpful observation (never insulting, never more than one). Otherwise personalise from their business/category. If the lead's name is unknown, greet with "Hi there" or the business name. If the notes say they posted publicly asking for help, open by saying you saw their post on that platform and speak directly to what they asked for. Otherwise pick the ONE service from our list that best fits this lead (${sellsWebsites() ? 'from the website check and their type of business: e.g. slow site → speed work; no form/booking → custom features like booking or quote forms; dated or not mobile-friendly → redesign; no website → new website' : 'from their type of business, size and the notes'}) and pitch only that one, briefly. If we have a free offer, make it the easy ask. ${RULES} Return JSON {"subject":"...","body":"..."}.`,
  user: `${brief()}\nSender: ${sender || 'the founder'}\n\nLead:\n${lead(l)}`,
});

const followUp = (l, thread, n, sender) => ask({
  task: 'followup', json: true, maxTokens: 300,
  system: `You write follow-up #${n} to a cold email that got no reply. ${HUMAN} 1-2 sentences, 15-30 words, reads like a quick nudge between people, never "just following up"; add one new useful point or angle (you may mention a different service from our list that also fits them), polite, easy yes/no ask. ${n >= 2 ? 'This is the last follow-up: say so kindly.' : ''} ${RULES} Return JSON {"body":"..."}.`,
  user: `${brief()}\nSender: ${sender || 'the founder'}\n\nLead:\n${lead(l)}\n\nPrevious emails:\n${thread}`,
});

const triage = (l, thread, incoming, sender, booking) => ask({
  task: 'reply', json: true, maxTokens: 500,
  system: `You are a sales rep handling a reply to our outreach, working on your own. Classify intent as one of: interested (wants a call/demo/meeting/trial/pricing to buy), question, not_now, not_interested, unsubscribe, out_of_office, other.
Write a 1-line summary. Then write our reply (20-60 words, short and direct, answer their actual words first; ${HUMAN}):
- interested: thank them, answer anything they asked, and invite them to book ${booking ? `using this link: ${booking}` : 'a call (ask for 2-3 times that suit them)'}.
- question: answer only with facts from the brief (any service in our list is fair to explain), then suggest a short call${booking ? ` (${booking})` : ''}.
- not_now: gracious, offer to check back later. no pressure.
- not_interested / unsubscribe / out_of_office: reply "".
Set needs_human true if: they ask something the brief cannot answer, ask for a custom deal/discount/contract/legal/security detail, are upset, or anything feels risky. ${RULES}
Return JSON {"intent":"...","summary":"...","reply":"...","needs_human":false}.`,
  user: `${brief()}\nSender: ${sender || 'the founder'}\n\nLead:\n${lead(l)}\n\nThread so far:\n${thread}\n\nTheir new message:\n${incoming}`,
});

module.exports = { sellsWebsites, brandFromWebsite, plan, content, scoreLeads, firstEmail, followUp, triage, CHANNELS: Object.keys(CHANNEL_GUIDE) };
