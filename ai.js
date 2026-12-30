// Yapay zekâ istekleri. Gemini sesi de yazıyı da alır; isteğe bağlı Claude yalnızca yazılı işleri (rapor, yeni ders) yapar, ses ona hiç gitmez.
import { sseParser, jsonSchema } from './logic.js';

export class ApiError extends Error {}

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models/', CLAUDE = 'https://api.anthropic.com/v1/';

// Ücretsiz günlük haklar Pasifik saatiyle gece yarısı yenilenir.
export function dayReset(now = Date.now()) {
  const [h, m, s] = new Date(now).toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles' }).split(':').map(Number);
  return now + (86400 - h * 3600 - m * 60 - s) * 1000;
}
// 429 yanıtından modelin yeniden ne zaman deneneceğini çıkarır.
export function freeAgain(error, now = Date.now()) {
  const d = error?.details ?? [];
  if (d.some((x) => x.violations?.some((v) => /PerDay/i.test(v.quotaId)))) return dayReset(now);
  return now + (parseFloat(d.find((x) => x.retryDelay)?.retryDelay) || 60) * 1000;
}

const packed = (p) => p.inlineData && p.inlineData.mimeType !== 'audio/wav';

// o: { key(), claude(), load(ad, yoksa), save(ad, değer), renewKey(): anahtar değiştiyse true, refused(): anahtar reddedildi yazısı, toWav(part) }
export function makeAI(o) {
  // Tek deneme: { out } ya da { status, error }.
  async function attempt({ id, thinking }, { system, contents, schema, signal, onText, patient }) {
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: system }] }, contents,
      generationConfig: { responseMimeType: 'application/json', responseSchema: schema, ...(thinking && { thinkingConfig: { thinkingLevel: thinking } }) },
    });
    const stop = new AbortController(), cancel = () => stop.abort();
    signal?.addEventListener('abort', cancel);
    if (signal?.aborted) cancel();
    // Cevap başlamazsa sıradaki modele geçilir. Yavaş bağlantıda sesin yüklenmesine de süre tanınır (saniyede 40 KB).
    let timer = setTimeout(cancel, (patient ? 45000 : 15000) + body.length / 40), full = '';
    try {
      const res = await fetch(`${GEMINI}${id}:streamGenerateContent?alt=sse`, {
        method: 'POST', signal: stop.signal, body, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': o.key() },
      });
      if (!res.ok) return { status: res.status, error: (await res.json().catch(() => null))?.error };
      const parse = sseParser(), reader = res.body.getReader(), dec = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        clearTimeout(timer);
        timer = setTimeout(cancel, 20000);
        full += parse(done ? '\n' : dec.decode(value, { stream: true }));
        onText?.(full);
        if (done) break;
      }
    } catch (e) {
      if (!stop.signal.aborted || signal?.aborted) throw e;
      if (!full) return { status: 504 }; // zaman aşımı
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
    try { return { out: JSON.parse(full) }; } catch { throw new ApiError('The answer was cut off. Try again.'); }
  }

  async function gemini(ask) {
    const { models } = ask, busy = o.load('busy', {});
    const free = models.filter((m) => !(busy[m.id] > Date.now()));
    // Hepsi doluysa yalnızca en erken açılacak olanı dene; aynı sesi hepsine yeniden yükleme.
    const tries = free.length ? free : [...models].sort((a, b) => busy[a.id] - busy[b.id]).slice(0, 1);
    let last;
    for (const m of tries) {
      last = await attempt(m, ask);
      const text = last.error?.message ?? '';
      if (last.status === 400 && /thinking/i.test(text)) last = await attempt({ id: m.id }, ask);
      else if (last.status === 400 && !/api key/i.test(text) && ask.contents.some((c) => c.parts.some(packed))) {
        // Sıkıştırılmış ses kabul edilmedi: aynı söz WAV olarak gider, bu tarayıcıda artık hep öyle.
        ask = { ...ask, contents: await Promise.all(ask.contents.map(async (c) => ({ ...c, parts: await Promise.all(c.parts.map((p) => (packed(p) ? o.toWav(p) : p))) }))) };
        last = await attempt(m, ask);
        if (last.out) o.save('wav', true);
      }
      if (last.out) return last.out;
      // Kota, yoğunluk ya da kaldırılmış modelde sıradaki ücretsiz modele geç; dolan modeli açılana kadar bir daha bekletme.
      if (![404, 429, 500, 503, 504].includes(last.status)) break;
      busy[m.id] = last.status === 429 ? freeAgain(last.error) : last.status === 404 ? dayReset() : Date.now() + 60000;
      o.save('busy', busy);
    }
    const text = last.error?.message ?? '';
    if (last.status === 429) {
      const at = Math.min(...models.map((m) => busy[m.id]));
      throw new ApiError(at - Date.now() > 600000
        ? `Today’s free limit is used up. It renews at ${new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.`
        : 'The free limit is full for the moment. Try again in a minute.');
    }
    if (/api key/i.test(text) || [401, 403].includes(last.status)) {
      if (await o.renewKey().catch(() => false)) return gemini(ask); // yönetici anahtarı yenilemiş
      throw new ApiError(o.refused());
    }
    if (last.status >= 500 || last.status === 404) throw new ApiError('Google is busy right now. Try again in a moment.');
    throw new ApiError(`The request failed (${last.status}). ${text}`);
  }

  /* ---------- Claude ---------- */

  // Anahtarı kişi kendi tarayıcısına, kendi hesabı için girer; istek doğrudan Anthropic'e gider.
  const call = (path, key, more) => fetch(CLAUDE + path, { ...more, headers: {
    'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true',
  } });

  async function claude({ system, contents, schema, signal, effort = 'medium' }) {
    const stop = new AbortController(), cancel = () => stop.abort(), timer = setTimeout(cancel, 120000);
    signal?.addEventListener('abort', cancel);
    if (signal?.aborted) cancel();
    try {
      const res = await call('messages', o.claude(), { method: 'POST', signal: stop.signal, body: JSON.stringify({
        model: 'claude-opus-5-6', max_tokens: 16000, system,
        messages: [{ role: 'user', content: contents.flatMap((c) => c.parts.map((p) => p.text)).join('\n') }],
        output_config: { effort, format: { type: 'json_schema', schema: jsonSchema(schema) } },
      }) });
      const a = await res.json().catch(() => null);
      if (!res.ok) throw new Error(a?.error?.message ?? `error ${res.status}`);
      if (a.stop_reason !== 'end_turn') throw new Error(`the answer stopped early (${a.stop_reason})`);
      return JSON.parse(a.content.findLast((b) => b.type === 'text').text);
    } catch (e) {
      throw stop.signal.aborted && !signal?.aborted ? new Error('it took too long') : e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }

  // Yazılı işler: anahtar varsa Claude, yoksa ya da aksarsa Gemini. by: işi kimin yaptığı.
  async function write(ask) {
    if (o.claude()) {
      try {
        const out = await claude(ask);
        o.save('claudeProblem', '');
        return { out, by: 'Claude' };
      } catch (e) {
        if (ask.signal?.aborted) throw e;
        o.save('claudeProblem', e.message);
      }
    }
    return { out: await gemini(ask), by: 'Gemini' };
  }

  // Yeni girilen Claude anahtarı geçerli mi? Ücretsiz bir istektir.
  async function claudeOk(key) {
    const res = await call('models?limit=1', key, { signal: AbortSignal.timeout?.(15000) });
    if (res.ok) return true;
    if ([401, 403].includes(res.status)) return false;
    const text = (await res.json().catch(() => null))?.error?.message;
    throw new ApiError(text && res.status < 500 ? `Claude did not accept this key: ${text}` : `Claude could not be reached (${res.status}). Try again in a moment.`);
  }

  return { gemini, write, claudeOk };
}
