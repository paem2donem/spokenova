import test from 'node:test';
import assert from 'node:assert/strict';
import { makeAI, freeAgain, dayReset } from '../public/ai.js';

const M = [{ id: 'orta', thinking: 'minimal' }, { id: 'akilli', thinking: 'low' }, { id: 'hafif', thinking: 'minimal' }];
const S = { type: 'OBJECT', properties: { a: { type: 'STRING' } }, required: ['a'] };
const text = [{ role: 'user', parts: [{ text: 'Hi' }] }];
const voice = (mimeType = 'audio/webm') => [{ role: 'user', parts: [{ text: 'T' }, { inlineData: { mimeType, data: 'AAAA' } }] }];
const sse = (x) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(x) }] } }] })}\n\n`);
const fail = (status, error) => new Response(JSON.stringify({ error }), { status });
const daily = { message: 'quota', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] };

// answer(model, istek) → Response. Sahte Google ve Claude; hiçbir istek dışarı çıkmaz.
function setup(answer, { claude = '', renew = false } = {}) {
  const box = {}, sent = [];
  globalThis.fetch = async (url, o) => {
    const u = new URL(url), m = u.host === 'api.anthropic.com' ? `claude${u.pathname.slice(3)}` : u.pathname.match(/models\/([^:]+)/)[1];
    sent.push({ m, headers: o.headers, body: o.body && JSON.parse(o.body), raw: o.body ?? '' });
    if (o.signal?.aborted) throw o.signal.reason;
    return Promise.race([answer(m, sent.at(-1)), new Promise((_, no) => { o.signal?.addEventListener('abort', () => no(o.signal.reason)); })]);
  };
  const ai = makeAI({
    key: () => 'G', claude: () => claude, load: (k, d) => box[k] ?? d, save: (k, v) => { box[k] = structuredClone(v); },
    renewKey: async () => { const x = renew; renew = false; return x; }, refused: () => 'refused', toWav: async () => ({ inlineData: { mimeType: 'audio/wav', data: 'WAVE' } }),
  });
  return { ai, box, sent, tried: () => sent.splice(0).map((x) => x.m) };
}
const ask = (x = {}) => ({ system: 'S', contents: text, schema: S, models: M, ...x });

test('dolan modele hakkı yenilenene kadar yeniden gidilmez', async () => {
  const { ai, box, tried } = setup((m) => (m === 'orta' ? fail(429, daily) : sse({ a: m })));
  assert.deepEqual(await ai.gemini(ask()), { a: 'akilli' });
  assert.deepEqual(tried(), ['orta', 'akilli']);
  await ai.gemini(ask());
  assert.deepEqual(tried(), ['akilli'], 'aynı ses dolu modele ikinci kez yüklenmez');
  assert.ok(box.busy.orta > Date.now() && box.busy.orta <= Date.now() + 25 * 3600000);
  box.busy.orta = Date.now() - 1;
  await ai.gemini(ask());
  assert.deepEqual(tried(), ['orta', 'akilli']);
});
test('hepsi dolunca tek deneme yapılır, ne zaman açılacağı söylenir', async () => {
  const { ai, tried } = setup(() => fail(429, daily));
  await assert.rejects(ai.gemini(ask()), /free limit is used up\. It renews at \d+:\d\d [AP]M/);
  assert.equal(tried().length, 3);
  await assert.rejects(ai.gemini(ask()), /used up/);
  assert.equal(tried().length, 1);
  const minute = setup(() => fail(429, { details: [{ retryDelay: '20s' }] }));
  await assert.rejects(minute.ai.gemini(ask()), /full for the moment/);
});
test('hakların yenilenme anı', () => {
  const now = Date.UTC(2026, 11, 30, 20, 0, 0); // Pasifik'te 12.00
  assert.equal(dayReset(now) - now, 12 * 3600000);
  assert.equal(freeAgain(daily, now), dayReset(now));
  assert.equal(freeAgain({ details: [{ retryDelay: '7.5s' }] }, now) - now, 7500);
  assert.equal(freeAgain(undefined, now) - now, 60000);
});
test('cevap başlamazsa sıradaki modele geçilir', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ai, tried } = setup((m) => (m === 'orta' ? new Promise(() => {}) : sse({ a: m })));
  const job = ai.gemini(ask());
  await new Promise(setImmediate);
  t.mock.timers.tick(20000);
  assert.deepEqual(await job, { a: 'akilli' });
  assert.deepEqual(tried(), ['orta', 'akilli']);
});
test('vazgeçilen istek öbür modelde yeniden başlamaz', async () => {
  const stop = new AbortController(), { ai, tried } = setup(() => new Promise(() => {}));
  const job = ai.gemini(ask({ signal: stop.signal }));
  setImmediate(() => stop.abort());
  await assert.rejects(job, (e) => e.name === 'AbortError');
  assert.deepEqual(tried(), ['orta']);
});
test('sıkıştırılmış ses kabul edilmezse WAV gider ve hatırlanır', async () => {
  const { ai, box, sent } = setup((m, r) => (r.raw.includes('audio/webm') ? fail(400, { message: 'Unsupported MIME type' }) : sse({ a: 'ok' })));
  assert.deepEqual(await ai.gemini(ask({ contents: voice() })), { a: 'ok' });
  assert.deepEqual(sent.map((x) => [x.m, x.body.contents[0].parts[1].inlineData.mimeType]), [['orta', 'audio/webm'], ['orta', 'audio/wav']]);
  assert.equal(box.wav, true);
  const other = setup(() => fail(400, { message: 'Bad schema' }));
  await assert.rejects(other.ai.gemini(ask()), /Bad schema/);
  assert.equal(other.tried().length, 1);
});
test('yönetici anahtarı yenilediyse istek kendiliğinden yinelenir', async () => {
  let n = 0;
  const { ai } = setup(() => (n++ ? sse({ a: 'ok' }) : fail(400, { message: 'API key not valid.' })), { renew: true });
  assert.deepEqual(await ai.gemini(ask()), { a: 'ok' });
  const no = setup(() => fail(400, { message: 'API key not valid.' }));
  await assert.rejects(no.ai.gemini(ask()), /refused/);
});
test('yazılı işi Claude yapar; aksarsa Gemini tamamlar', async () => {
  const good = () => new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '{"a":"c"}' }] }));
  const a = setup((m) => (m === 'claude/messages' ? good() : sse({ a: 'g' })), { claude: 'sk-ant-x' });
  assert.deepEqual(await a.ai.write(ask()), { out: { a: 'c' }, by: 'Claude' });
  const [{ body, headers }] = a.sent;
  assert.equal(a.sent.length, 1);
  assert.equal(headers['x-api-key'], 'sk-ant-x');
  assert.deepEqual([body.model, body.messages[0].content, body.output_config.format.schema.additionalProperties], ['claude-opus-5-6', 'Hi', false]);
  for (const bad of [() => fail(400, { message: 'Your credit balance is too low' }), () => new Response('{"stop_reason":"refusal","content":[]}'), () => { throw new TypeError('ağ yok'); }]) {
    const b = setup((m) => (m === 'claude/messages' ? bad() : sse({ a: 'g' })), { claude: 'sk-ant-x' });
    assert.deepEqual(await b.ai.write(ask()), { out: { a: 'g' }, by: 'Gemini' });
    assert.ok(b.box.claudeProblem);
  }
  const c = setup(() => sse({ a: 'g' }));
  assert.equal((await c.ai.write(ask())).by, 'Gemini');
  assert.deepEqual(c.tried(), ['orta']);
});
test('ses Claude’a gitmez', async () => {
  const { ai, sent } = setup((m) => (m.startsWith('claude') ? fail(500) : sse({ a: 'g' })), { claude: 'sk-ant-x' });
  await ai.gemini(ask({ contents: voice() }));
  assert.ok(sent.every((x) => !x.m.startsWith('claude')));
});
test('Claude anahtarının denenmesi', async () => {
  const ok = async (r) => setup(() => r).ai.claudeOk('sk-ant-yeni');
  assert.equal(await ok(new Response('{"data":[]}')), true);
  assert.equal(await ok(fail(401, { message: 'invalid x-api-key' })), false);
  await assert.rejects(ok(fail(400, { message: 'workspace header is required' })), /workspace header/);
  await assert.rejects(ok(fail(529)), /could not be reached/);
});
