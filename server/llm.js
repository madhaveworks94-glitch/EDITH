// OpenRouter client with automatic key rotation.
// The whole conversation is re-sent on every request, so when a key runs out the next
// key receives the FULL context (plus a handoff note) and continues exactly where the last one stopped.
import { OPENROUTER_URL } from './config.js';
import { pickKey, markKey, noteUse, nextUtcMidnight } from './keys.js';

export class NoKeysError extends Error {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function chatCompletion({ messages, tools, model, temperature = 0.4, maxTokens, onRotate }) {
  const tried = new Set();
  let previous = null;

  for (;;) {
    const key = pickKey(tried);
    if (!key) {
      throw new NoKeysError(
        tried.size
          ? 'All your API keys are used up or cooling down. Add a new key in Settings, then send your message again. Everything so far is saved.'
          : 'No API key yet. Open Settings and add your OpenRouter key.'
      );
    }
    if (previous) onRotate?.(previous, key);

    for (let attempt = 0; attempt < 2; attempt++) {
      let res, data;
      try {
        res = await fetch(`${OPENROUTER_URL}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key.key}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'http://localhost:3000',
            'X-Title': 'EDITH',
          },
          body: JSON.stringify({
            model,
            messages,
            temperature,
            ...(maxTokens ? { max_tokens: maxTokens } : {}),
            ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
          }),
        });
        data = await res.json().catch(() => ({}));
      } catch (e) {
        if (attempt === 0) { await sleep(1500); continue; }
        throw new Error('Network error talking to OpenRouter: ' + e.message);
      }

      const err = data?.error;
      if (res.ok && !err && data?.choices?.length) {
        noteUse(key.id);
        return { message: data.choices[0].message, usage: data.usage, key };
      }

      const status = Number(err?.code) || res.status;
      const text = `${err?.message || ''} ${JSON.stringify(err?.metadata || {})}`.trim() || `HTTP ${res.status}`;

      if (status === 401) {
        markKey(key.id, 'invalid', null, 'Key rejected (401). Check it was copied fully.');
        tried.add(key.id); previous = key; break;
      }
      if (status === 402) {
        markKey(key.id, 'exhausted', Date.now() + 24 * 3600e3, 'Out of credits (402).');
        tried.add(key.id); previous = key; break;
      }
      if (status === 403 && /key|limit|credit|quota/i.test(text)) {
        markKey(key.id, 'exhausted', Date.now() + 24 * 3600e3, 'Key limit reached (403).');
        tried.add(key.id); previous = key; break;
      }
      if (status === 429) {
        if (/per.?day|daily|free-models-per-day/i.test(text)) markKey(key.id, 'exhausted', nextUtcMidnight(), 'Daily limit reached (429).');
        else markKey(key.id, 'cooldown', Date.now() + 90e3, 'Rate limited (429), resting 90s.');
        tried.add(key.id); previous = key; break;
      }
      if (status >= 500 || status === 408) {
        if (attempt === 0) { await sleep(1500); continue; }
        throw new Error(`OpenRouter/provider error (${status}): ${text}`);
      }
      throw new Error(`OpenRouter error (${status}): ${text}`);
    }
  }
}

/** Handy single-shot helper. `content` can be a string or an array of content parts (text / image_url / input_audio). */
export async function ask({ model, system, content, onRotate }) {
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content });
  const { message } = await chatCompletion({ messages, model, temperature: 0.2, onRotate });
  return typeof message.content === 'string' ? message.content : JSON.stringify(message.content);
}
