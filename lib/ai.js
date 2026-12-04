// Thin AI client: one function, usage + cost logged per call.
// Works with an OpenAI key (sk-...) or an OpenRouter key (sk-or-...): OpenRouter serves the same OpenAI models
// at the same per-token price, through the same chat API.
const { getSetting, run } = require('./db');

const isReasoning = (m) => /^(openai\/)?(o\d|gpt-5)/i.test(m);
const isRouter = (key) => /^sk-or-/i.test(key || '');
const baseUrl = (key) => (isRouter(key) ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1');
// OpenRouter names models "provider/model": gpt-4.1-mini → openai/gpt-4.1-mini.
const modelFor = (key, m) => (isRouter(key) && !m.includes('/') ? 'openai/' + m : m);

async function ask({ task, system, user, json = false, maxTokens = 1200 }) {
  const key = getSetting('openai_key');
  if (!key) throw new Error('Add your OpenAI API key in Settings first.');
  const model = modelFor(key, getSetting('model') || 'gpt-4o-mini');
  const body = {
    model,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    [isRouter(key) ? 'max_tokens' : 'max_completion_tokens']: isReasoning(model) ? maxTokens + 2000 : maxTokens,
  };
  if (json) body.response_format = { type: 'json_object' };
  if (isReasoning(model)) body.reasoning_effort = 'low';

  const res = await fetch(`${baseUrl(key)}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(isRouter(key) ? { 'X-Title': 'AI Marketing Team' } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(`${isRouter(key) ? 'OpenRouter' : 'OpenAI'}: ${data.error?.message || res.statusText}`);

  const u = data.usage || {};
  const cost = ((u.prompt_tokens || 0) * +getSetting('price_in') + (u.completion_tokens || 0) * +getSetting('price_out')) / 1e6;
  run('INSERT INTO usage(task,model,tin,tout,cost) VALUES(?,?,?,?,?)', task, model, u.prompt_tokens || 0, u.completion_tokens || 0, cost);

  const text = (data.choices?.[0]?.message?.content || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  if (!json) return text;
  try { return JSON.parse(text); } catch { throw new Error('AI returned an unreadable answer. Please try again.'); }
}

async function testKey(key, model) {
  if (isRouter(key)) {
    const k = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
    const kd = await k.json().catch(() => ({}));
    if (!k.ok) throw new Error(kd.error?.message || 'OpenRouter key rejected');
    const m = await (await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(20000) })).json().catch(() => ({}));
    if (!(m.data || []).some((x) => x.id === modelFor(key, model))) throw new Error(`Key works, but OpenRouter has no model "${modelFor(key, model)}".`);
    // A real 1-token call proves the account can pay for this model (free accounts need credit for paid models).
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelFor(key, model), messages: [{ role: 'user', content: 'Say OK' }], max_tokens: 16 }), signal: AbortSignal.timeout(30000),
    });
    const rd = await r.json().catch(() => ({}));
    if (!r.ok || rd.error) throw new Error(`OpenRouter: ${rd.error?.message || r.statusText}`);
    return true;
  }
  const res = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || 'Key rejected');
  const ids = (data.data || []).map((m) => m.id);
  if (!ids.includes(model)) {
    const hint = ids.filter((i) => /mini|nano/.test(i) && !/audio|realtime|tts|transcribe|search/.test(i)).slice(0, 6).join(', ');
    throw new Error(`Key works, but model "${model}" is not available to it. Try: ${hint}`);
  }
  return true;
}

module.exports = { ask, testKey, isRouter };
