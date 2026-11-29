#!/usr/bin/env node
// Production smoke test for the deployed chat Worker.
// Usage: npm run smoke            (from worker/)
//        BASE_URL=https://... SMOKE_SLUG=bandido-2016 npm run smoke
// Makes real LLM calls (DeepSeek/Gemini/Workers AI): run on demand, not per-PR.
const BASE = (process.env.BASE_URL || 'https://bgg.cardila.com').replace(/\/$/, '');
const SLUG = process.env.SMOKE_SLUG || 'bandido-2016';
const TIMEOUT_MS = 120_000;

async function chat(body) {
  const res = await fetch(`${BASE}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ language: 'es', ...body }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const raw = await res.text();
  let text = '';
  let done = false;
  const errors = [];
  for (const line of raw.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    const payload = line.slice(6).trim();
    if (payload === '[DONE]') { done = true; continue; }
    try {
      const d = JSON.parse(payload);
      if (d.token) text += d.token;
      if (d.error) errors.push(d.error);
    } catch { errors.push(`unparseable SSE line: ${payload.slice(0, 80)}`); }
  }
  if (errors.length) throw new Error(`stream errors: ${errors.join('; ')}`);
  if (!done) throw new Error('stream ended without [DONE]');
  if (/DSML/.test(text)) throw new Error('DSML leak in answer');
  if (text.trim().length < 80) throw new Error(`answer too short: "${text}"`);
  return text;
}

const checks = [
  ['health', async () => {
    const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(15_000) });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  }],
  ['wiki content in KV', async () => {
    const res = await fetch(`${BASE}/api/debug/context?game=${encodeURIComponent(SLUG)}`, { signal: AbortSignal.timeout(15_000) });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const d = await res.json();
    if (!d.has_wiki) throw new Error(`no wiki for slug "${SLUG}" (renamed/deleted, or KV sync broken)`);
    if (!d.sections?.rules || !d.sections?.teaching) throw new Error(`missing rules/teaching sections: ${JSON.stringify(d.sections)}`);
  }],
  ['discovery', async () => {
    await chat({ message: 'Recomiéndame un juego cooperativo corto', mode: 'discovery' });
  }],
  ['deep_dive (wiki read)', async () => {
    const t = await chat({ message: '¿Cómo se prepara el juego y cuál es el objetivo?', mode: 'deep_dive', game: SLUG });
    if (/solo la ficha|only the (BGG )?(sheet|metadata)/i.test(t)) throw new Error('answer says only BGG metadata is available (wiki not loaded into context)');
  }],
  ['teach', async () => {
    const t = await chat({ message: 'Enséñame a jugar', mode: 'teach', game: SLUG });
    if (!/5 minutos/i.test(t)) throw new Error('missing "Explicación de 5 minutos" (teaching.md not loaded?)');
  }],
];

let failed = 0;
for (const [name, fn] of checks) {
  const t0 = Date.now();
  try {
    await fn();
    console.log(`PASS  ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}: ${e.message}`);
  }
}
console.log(failed ? `\n${failed} check(s) failed against ${BASE}` : `\nAll checks passed against ${BASE}`);
process.exit(failed ? 1 : 0);
