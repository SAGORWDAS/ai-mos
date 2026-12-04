# AI Marketing Team — Golden Lining Solution

Sells https://goldenliningsolution.com (website redesign, new sites, custom features, WordPress speed, content, UI design; Adelaide) on autopilot, using only an OpenAI key and the owner's Gmail.

**Live:** https://app.goldenliningsolution.com (Hostinger Node app, password login).
**Repo:** SAGORWDAS/ai-mos. Branch `app` = this folder = what is deployed. PR #2 adds it to `main` as `marketing-team/` (Auto-fix on). Never push to `main` directly.

## Flow (every day incl. weekends, Adelaide 9–5; daily report emailed 5:30pm — settings work_days, report_at)
Find leads (directories → OpenStreetMap (free) → web search, niche × city; Dec 2026 owner turned Web search + Buying signals OFF to save cost) → if we sell websites: audit their site, skip modern ones → score → short human email pitching the one service that fits + free website review → 2 follow-ups → read Gmail replies, answer, send booking link → alert owner when meeting-ready → daily report.
Also daily: "Buying signals" (public posts asking for what the brand sells; for web design: new site/redesign) → poster's business email found → emailed automatically. Never post on platforms.

## Code
- `server.js` opens the port first (Hostinger needs listen() < 3s), then loads `lib/app.js` (routes, login, background jobs, static files with hashed asset URLs).
- `lib/db.js` SQLite (`node:sqlite`) + settings defaults. Hosted data dir: `~/ai-marketing-data` (= `/home/u144242772/domains/app.goldenliningsolution.com/ai-marketing-data`), survives redeploys.
- `lib/ai.js` accepts an OpenAI key or an OpenRouter key (sk-or-…, owner uses this): base URL + "openai/" model prefix switch automatically; web search needs a real OpenAI key.
- `lib/engine.js` autopilot tick, send rules, signature, time zone clock. `lib/agents.js` all AI prompts (HUMAN writing rules). `lib/finder.js` web search + email finding. `lib/signals.js` buying signals. `lib/sources.js` directories. `lib/osm.js` OpenStreetMap leads (Nominatim + Overpass with 4 free mirrors, cached bbox/tags): with website → email lead (redesign); no website (or only a Facebook/Instagram page) → emailed if the map lists an email, else phone → "To call" list (new website; only when selling websites; both rare on the map). `lib/hunter.js` optional Hunter.io free plan (25/month) swaps info@ for a named decision-maker right before the first email. `lib/audit.js` deep site check (~25 weighted checks, top 6 exact reasons, so even modern sites get a redesign pitch; optional free Google PageSpeed key `psi_key` adds real scores). If tech checks find <2 issues, AI reads the homepage (~$0.001) and names 2-3 conversion problems (reviews, CTA, prices, trust). Daily target = N leads READY TO EMAIL (email + passed check + score), search loops max 6 rounds. Only `daily_first` new emails a day (best score first); the rest wait as a pool; follow-ups are extra (still within `daily_cap`). First emails always get a greeting line, em dashes removed. One-time migration `deep_audit_v2` re-queued leads skipped as "modern".
- Product type: `agents.sellsWebsites()` (brand.web_service yes/no, else guessed). Reading a website fills brand + roles, signal, niches, places.
- UI: Inter font (Google Fonts), indigo gradient theme, CSS animations (off with reduced motion).
- `presets/`: niche list (653 categories from riverlandlink.com.au, competitors/non-buyers removed, shuffled) and 79 cities in English-speaking first-world countries (AU, NZ, UK, IE, CA, US, SG). Loaded into live settings Dec 2026. Not in the deploy zip.
- `public/` vanilla JS SPA, no build.
- Test: `npm test` (OpenAI + Gmail mocked). Run locally: `npm start` → http://localhost:3000.

## Deploy (zip upload; GitHub deploy is disabled in admin-access mode)
1. `npm test`, commit, `git push origin master:app`
2. `git archive -o ai-marketing-team.zip HEAD package.json package-lock.json server.js lib public README.md`
3. hPanel → app.goldenliningsolution.com → Deployments → Settings and redeploy → "Upload new files". **The owner uploads the zip.**
   Or Claude does it (repo is public): owner logs in to hPanel in the browser pane → Claude selects "Upload new files" → runs page JS that fetches the same files from raw.githubusercontent.com/SAGORWDAS/ai-mos/<commit>/..., builds a stored (uncompressed) zip, and sets it on input[type=file][accept*=".zip"] via DataTransfer + change event. Worked Dec 2026.
   hPanel may show "Domain isn't pointing to your site": ignore if the app loads.
4. Click "Save and redeploy" (a Hostinger tip box often covers it: click the button via JS), wait ~20 s, verify `/api/state`.
Env on Hostinger: `HOST=0.0.0.0`, `APP_PASSWORD` (never write it down). Cron job: every 10 min `wget -q -O /dev/null https://app.goldenliningsolution.com/`.

## Live settings (Nov 2026)
gpt-4.1-mini, cap 30/day, Dec 2026 (migration `send_rules_v3`): 8 leads ready/day → best 5 emailed, 1 follow-up after 3 days, Australia/Adelaide, Autopilot on, signature set (uses `{name}`), 653 niches × 79 cities (presets/), Web search + Buying signals off, OpenStreetMap on. Dec 2026: every day 9–5 (work_days 0123456), report 5:30pm (report_at 17.5), opt-out footer `Not for you? Just reply "no"…` (migration `send_rules_v4`, Dec 2026; a "no" reply → lost, never emailed again), min score 60, unpicked leads dropped after 14 days (`lead_expiry_days`), subjects aim at an emotion about their business.
Owner still to add: their name, OpenAI key, Gmail App Password, booking link. Claude never types keys or passwords.

## Owner preferences
- Cost is the main concern (~$2/month now). Owner said (Dec 2026): never add anything that needs payment; prefer free/open-source tools.
- Answers short, flows as arrows (A → B → C).
- Emails must read human: short, specific, no clichés, signature added automatically. Owner (Dec 2026): first emails max 2-3 lines (greeting + 2 sentences, 20-40 words); follow-ups 1-2 sentences.
- Ask before big or risky changes; small fixes can just be done, then tested and deployed.

## Later (owner said "later")
Sell other products (e.g. a SaaS): best as a second copy on its own subdomain. The product-type setting is done (Dec 2026): paste the other site on the Brand page.

## Gotchas
- `String.replace` with `$$` in replacement strings eats a `$`; use split/join in patch scripts.
- hPanel File Manager opens as a popup (blocked in the browser pane); use Runtime logs or `/api/state` `storage`.
- Check in ~2 weeks: if Website requests rarely finds emails, turn it off to save ~$0.65/month; ramp leads 5 → 10 → 20 if no bounces.
