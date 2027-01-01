// Groq denemesi: uygulamadan ayrı, bağlantısı verilmeyen sayfa. Ses ve konuşma yalnızca bellekte durur, anahtar sekme kapanınca silinir.
import { $, el, face } from './dom.js';
import { splitSentences, readyLength } from './logic.js';

/* ---------- Hatalı cümleler ---------- */

// {yanlış|doğrusu}: okunacak cümlede soldaki yazar.
export const SETS = [
  ['She {don’t|doesn’t} like early meetings.', 'Yesterday I {go|went} to the dentist.', 'We {discussed about|discussed} the budget on Monday.', 'He {can speaks|can speak} French and German.'],
  ['I {am agree|agree} with your idea.', 'They have {many problem|many problems} with the new system.', 'I {bought new|bought a new} phone last month.', 'How {I can|can I} help you with this?'],
  ['She is married {with|to} a doctor.', 'He {didn’t went|didn’t go} to the party.', 'My English is not {enough good|good enough}.', 'I look forward {to meet|to meeting} you.'],
  ['If I {will have|have} time, I will call you.', 'This way is {more easy|easier} than the old one.', 'He {is very|is a very} good engineer.', 'I have lived here {since|for} five years.'],
  ['I {did|made} a mistake in the report.', 'The news {are|is} good today.', 'She {told to me|told me} the whole story.', 'My brother {work|works} at a small bank.'],
];
const MARK = /\{([^|]*)\|([^}]*)\}/;
export const variant = (line, side) => line.replace(MARK, (_, wrong, right) => (side ? right : wrong));

// Karşılaştırma için: küçük harf, kısaltmalar açık, noktalama yok.
export const words = (text) => text.toLowerCase().replace(/[’‘`]/g, "'")
  .replace(/\b(?:can't|cannot)\b/g, 'can not').replace(/\bwon't\b/g, 'will not').replace(/n't\b/g, ' not')
  .replace(/'ve\b/g, ' have').replace(/'m\b/g, ' am').replace(/'re\b/g, ' are').replace(/'ll\b/g, ' will')
  .replace(/\b(it|he|she|that|there|what|who|how|where)'s\b/g, '$1 is').match(/[a-z0-9]+/g) ?? [];

// Cümlenin, yazıya dökülen metnin en çok benzeyen yerine uzaklığı (kelime sayısı).
function distance(line, heard) {
  let row = Array(heard.length + 1).fill(0);
  line.forEach((w, i) => {
    const up = row;
    row = [i + 1];
    heard.forEach((h, j) => row.push(Math.min(up[j] + (w !== h), up[j + 1] + 1, row[j] + 1)));
  });
  return Math.min(...row);
}
// kept: hata yazıda kaldı, fixed: düzeltildi, lost: cümle anlaşılmadı.
export function grade(line, text) {
  const heard = words(text), wrong = words(variant(line, 0)), a = distance(wrong, heard), b = distance(words(variant(line, 1)), heard);
  return a === b || Math.min(a, b) > wrong.length / 2 ? 'lost' : a < b ? 'kept' : 'fixed';
}

/* ---------- Groq ---------- */

const API = 'https://api.groq.com/openai/v1', KEY = 'deneme.groq';
const WRITERS = { fast: 'whisper-large-v3-turbo', big: 'whisper-large-v3' }, TALKER = 'openai/gpt-oss-120b';
// Yazıya dökerken düzeltmeye kaymasın diye öğrenci ağzıyla bir örnek; deneme cümleleriyle ortak yanı yok.
const HINT = 'Um, so, my sister have two dog, and, uh, we was walking in park this morning. It is not so much expensive, I think.';
const MANNER = `You are a friendly American conversation partner for an adult who is practising spoken English at B2 level.
React naturally to what they said, then ask one easy question about it. Say 1 or 2 short sentences, 30 words at most.
Plain spoken text only: no lists, no markdown, no emoji. Do not correct their English.`;
const OPENING = 'Hi! Tell me about something you enjoyed this week. What was it?';
const OFFLINE = 'Groq’a ulaşılamadı. VPN açıksa kapat, değilse internetini kontrol et; sonra yeniden dene.'; // Groq VPN’i geri çevirir, tarayıcı nedenini göstermez

let key = '', asked = 0;
async function ask(path, body) {
  const headers = { Authorization: `Bearer ${key}`, ...(typeof body === 'string' && { 'Content-Type': 'application/json' }) };
  const res = await fetch(API + path, { method: body ? 'POST' : 'GET', headers, body, signal: AbortSignal.timeout(20000) }).catch(() => { throw new Error(OFFLINE); });
  asked = performance.now();
  if (res.ok) return res;
  const said = (await res.json().catch(() => null))?.error?.message ?? '';
  throw new Error({ 401: 'Groq anahtarı kabul etmedi. Baştan sona kopyaladığından emin ol.', 429: 'Groq’un sınırı doldu (dakikada 10, günde 100 istek). Bir dakika bekleyip yeniden dene.' }[res.status] ?? `Groq hata verdi (${res.status}). ${said}`);
}

async function write(sound, model) {
  const body = new FormData(), start = performance.now();
  body.append('file', sound, `ses.${sound.type.split('/')[1]}`);
  for (const [k, v] of Object.entries({ model, language: 'en', temperature: 0, response_format: 'json', prompt: HINT })) body.append(k, v);
  const { text } = await (await ask('/audio/transcriptions', body)).json();
  return { text: text.trim(), ms: performance.now() - start };
}

async function* reply(messages) {
  const res = await ask('/chat/completions', JSON.stringify({
    model: TALKER, stream: true, reasoning_effort: 'low', include_reasoning: false, max_completion_tokens: 500, messages: [{ role: 'system', content: MANNER }, ...messages],
  }));
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let rest = ''; ;) {
    const { value, done } = await reader.read().catch(() => { throw new Error(OFFLINE); });
    if (done) return;
    const lines = (rest + value).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data: {')) continue;
      const d = JSON.parse(line.slice(6)), part = d.choices?.[0]?.delta?.content;
      if (d.error) throw new Error(`Groq hata verdi. ${d.error.message ?? ''}`);
      if (part) yield part;
    }
  }
}

/* ---------- Ses ---------- */

const synth = globalThis.speechSynthesis;
let speakId = 0;
// Uygulamadaki sıralamayla aynı ses seçilir. started: ilk sesin başladığı an, ses çıkmazsa null.
function speaker() {
  const id = ++speakId, score = (v) => (/natural/i.test(v.name) ? 4 : 0) + (/google|premium|enhanced|siri/i.test(v.name) ? 2 : 0) + (/ava|andrew|aria|jenny|samantha/i.test(v.name) ? 1 : 0);
  const voice = (synth?.getVoices() ?? []).filter((v) => /^en[-_]US/i.test(v.lang)).sort((a, b) => score(b) - score(a))[0];
  let queue = Promise.resolve(), first;
  const started = new Promise((r) => { first = r; });
  const say = (part) => id === speakId && new Promise((next) => {
    const u = new SpeechSynthesisUtterance(part), silent = setTimeout(() => first(null), 4000), timer = setTimeout(next, 5000 + part.length * 150);
    u.lang = 'en-US';
    if (voice) u.voice = voice;
    u.onstart = () => { clearTimeout(silent); first(performance.now()); };
    u.onend = u.onerror = () => { clearTimeout(timer); first(null); next(); };
    speaker.current = u; // Chrome'un nesneyi erken silmesini önler
    synth.speak(u);
  });
  return {
    id, started,
    push(text) { for (const part of splitSentences(text)) queue = synth ? queue.then(() => say(part)) : queue; },
    end() { return queue.then(() => { first(null); return id === speakId; }); },
  };
}
function hush() { speakId++; synth?.cancel(); }

const FORMAT = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((x) => globalThis.MediaRecorder?.isTypeSupported?.(x));
let rec = null;
async function open() {
  if (rec) return;
  hush();
  const r = rec = { chunks: [], spoke: false };
  setState('opening', 'Mikrofon açılıyor…');
  if (performance.now() - asked > 15000) ask('/models').catch(() => {}); // bağlantı, konuşma bitmeden hazır olsun
  let analyser;
  try {
    r.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (rec !== r) return close(r);
    r.ctx = new AudioContext();
    analyser = r.ctx.createAnalyser();
    r.ctx.createMediaStreamSource(r.stream).connect(analyser);
    r.recorder = new MediaRecorder(r.stream, { ...(FORMAT && { mimeType: FORMAT }), audioBitsPerSecond: /opus/.test(FORMAT) ? 32000 : 64000 });
    r.recorder.ondataavailable = (e) => e.data.size && r.chunks.push(e.data);
    r.recorder.start();
  } catch (e) {
    close(r);
    if (rec === r) { rec = null; setState('idle', e.name === 'NotAllowedError' ? 'Mikrofon kapalı. Tarayıcı ayarından izin ver.' : 'Mikrofon açılamadı.', true); }
    return;
  }
  const data = new Float32Array(analyser.fftSize);
  r.start = performance.now();
  setState('recording', 'Dinliyorum');
  r.timer = setInterval(() => {
    analyser.getFloatTimeDomainData(data);
    const rms = Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length), sec = Math.floor((performance.now() - r.start) / 1000);
    if (rms > 0.012) r.spoke = true;
    $('mic').style.setProperty('--level', Math.min(1, rms * 8));
    $('status').textContent = `Dinliyorum ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} · bitince dokun`;
    if (sec >= 60) stop();
  }, 80);
}
function close(r) {
  clearInterval(r.timer);
  r.stream?.getTracks().forEach((t) => t.stop());
  r.ctx?.close();
  $('mic').style.setProperty('--level', 0);
}
function stop(discard = false) {
  const r = rec;
  if (!r) return;
  rec = null;
  r.ended = performance.now();
  r.seconds = r.start ? (r.ended - r.start) / 1000 : 0;
  if (!r.recorder) return setState('idle');
  r.recorder.onstop = () => {
    const sound = new Blob(r.chunks, { type: r.recorder.mimeType.split(';')[0] });
    if (discard) setState('idle');
    else if (r.seconds < 0.6 || (!r.spoke && r.ctx.state === 'running')) setState('idle', 'Ses duyulmadı. Mikrofona yakın konuşup yeniden dene.', true);
    else (step === 'speed' ? talk : check)(sound, r).catch((e) => setState('idle', e.message, true));
    close(r);
  };
  r.recorder.stop();
}

/* ---------- Sayfa ---------- */

const TURNS = 5, NAMES = { fast: 'Hızlı model', big: 'Büyük model' }, VERDICTS = { kept: 'kaldı', fixed: 'düzeltildi', lost: 'anlaşılmadı' };
let step = 'key', state = 'idle', turns = [], chat = [], results = [], at = 0;
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const sec = (ms) => (ms / 1000).toLocaleString('tr', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function setState(next, note, bad = false) {
  state = next;
  const recording = next === 'recording', mic = $('mic'), done = step === 'speed' ? turns.length >= TURNS : !!results[at];
  mic.disabled = next === 'opening' || next === 'waiting';
  mic.classList.toggle('live', recording);
  mic.setAttribute('aria-label', recording ? 'Bitir' : 'Konuşmaya başla');
  face(mic, recording ? 'stop' : 'mic');
  $('status').textContent = note ?? (step === 'speed' ? (done ? 'Bu kadar yeter. İstersen devam et.' : 'Konuşmak için dokun') : done ? 'Yeniden okumak için dokun' : 'Dokun, dört cümleyi sırayla oku');
  $('status').classList.toggle('warn', bad);
  $('next').className = done ? 'primary' : 'link';
  $('next').textContent = !done ? 'Bu bölümü geç' : step === 'speed' ? 'Hatalar bölümüne geç' : at < SETS.length - 1 ? 'Sonraki dört cümle' : 'Sonucu göster';
  $('next').disabled = next === 'recording' || mic.disabled;
  $('place').textContent = step === 'speed' ? `${Math.min(turns.length + !done, TURNS)}/${TURNS}` : step === 'error' ? `${at + 1}/${SETS.length}` : '';
}

function show(next) {
  step = next;
  hush();
  for (const s of ['key', 'speed', 'error', 'result']) $(`${s}Step`).hidden = s !== next;
  $('talk').hidden = next === 'key' || next === 'result';
  setState('idle');
  document.querySelector('main').scrollTop = 0;
}

function begin() {
  turns = []; results = []; at = 0;
  chat = [{ role: 'assistant', content: OPENING }];
  $('log').replaceChildren();
  bubble('bot', OPENING);
  show('speed');
  const voice = speaker();
  voice.push(OPENING); voice.end();
}
function bubble(who, text) {
  const n = el('div', 'bubble', text), box = el('div', `msg ${who}`);
  n.lang = 'en';
  box.append(n);
  $('log').append(box);
  down();
  return n;
}
const down = () => { const m = document.querySelector('main'); m.scrollTop = m.scrollHeight; };

// Hız: söz → yazı → cevap → ses. Süreler, dokunulan andan sayılır.
async function talk(sound, r) {
  setState('waiting', 'Cevap bekleniyor…');
  const heard = await write(sound, WRITERS.fast), t1 = performance.now();
  if (!heard.text) throw new Error('Söylediğin yazıya dökülemedi. Yeniden dene.');
  bubble('user', heard.text);
  const box = bubble('bot', '…'), voice = speaker(), ask = { role: 'user', content: heard.text };
  let text = '', said = 0, t2;
  const push = (end) => { if (end > said) { t2 ??= performance.now(); voice.push(text.slice(said, end)); said = end; } };
  voice.started.then((t3) => {
    if (!t2 || voice.id !== speakId) return;
    const t = { total: (t3 ?? t2) - r.ended, write: t1 - r.ended, reply: t2 - t1, voice: t3 && t3 - t2, seconds: r.seconds };
    turns.push(t);
    $('log').append(el('p', 'note', `${sec(t.total)} sn · yazı ${sec(t.write)}, cevap ${sec(t.reply)}, ses ${t3 ? sec(t.voice) : 'çıkmadı'}`));
    down();
    setState('speaking', 'Konuşuyor… Araya girmek için dokun');
  });
  try {
    for await (const part of reply([...chat, ask])) { box.textContent = text += part; push(readyLength({ text, done: false })); down(); }
    if (!text.trim()) throw new Error('Groq boş cevap verdi. Yeniden dene.');
  } catch (e) {
    if (voice.id === speakId) hush();
    if (!text) box.parentNode.remove();
    throw e;
  }
  chat.push(ask, { role: 'assistant', content: text });
  push(text.length);
  if (await voice.end() || state === 'waiting') setState('idle');
}

function lines() {
  $('lines').start = at * 4 + 1;
  $('lines').replaceChildren(...SETS[at].map((line, i) => {
    const [before, after] = line.split(MARK).filter((_, k) => k === 0 || k === 3), li = el('li'), p = el('p');
    p.lang = 'en';
    p.append(before, el('b', '', line.match(MARK)[1]), after);
    li.append(p);
    for (const m of results[at] ? Object.keys(WRITERS) : []) li.append(el('span', `tag ${results[at][m].grades[i]}`, `${NAMES[m]}: ${VERDICTS[results[at][m].grades[i]]}`));
    return li;
  }));
  $('heard').replaceChildren(...(results[at] ? Object.keys(WRITERS) : []).flatMap((m) => {
    const p = el('p', '', results[at][m].text);
    p.lang = 'en';
    return [el('p', 'meta', `${NAMES[m]} şöyle yazdı (${sec(results[at][m].ms)} sn):`), p];
  }));
}
// Hatalar: aynı kayıt iki modele birden gider.
async function check(sound, r) {
  setState('waiting', 'Yazıya dökülüyor…');
  const list = await Promise.all(Object.entries(WRITERS).map(async ([m, model]) => {
    const { text, ms } = await write(sound, model);
    return [m, { text, ms, grades: SETS[at].map((line) => grade(line, text)) }];
  }));
  results[at] = { ...Object.fromEntries(list), seconds: r.seconds };
  lines();
  setState('idle');
}

const SAME = 300, SLOW = 2000, ENOUGH = 15; // ms, ms, 20 cümlede
// Karşılaştırma için uygulamanın bu cihazda tuttuğu son cevap süreleri; başka hiçbir kayda bakılmaz.
const appTimes = () => Object.keys(localStorage).filter((k) => /^t2m\.u-[^.]+\.lag$/.test(k)).flatMap((k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return []; } }).filter(Number.isFinite);

export function report({ turns, results, app, device, day }) {
  const text = [`Groq denemesi · ${day} · ${device}`], verdict = [], done = results.filter(Boolean);
  if (turns.length) {
    const all = mean(turns.map((t) => t.total)), heard = turns.filter((t) => t.voice != null), limit = app.length ? mean(app) + SAME : SLOW, fine = all <= limit;
    text.push(`Cevap (${turns.length} konuşma): ortalama ${sec(all)} sn, en uzun ${sec(Math.max(...turns.map((t) => t.total)))} sn`,
      `  yazıya dökme ${sec(mean(turns.map((t) => t.write)))} · cevap ${sec(mean(turns.map((t) => t.reply)))} · ses ${heard.length ? sec(mean(heard.map((t) => t.voice))) : 'çıkmadı'}`,
      `Uygulama: ${app.length ? `ortalama ${sec(mean(app))} sn (son ${app.length} canlı cevap)` : 'bu cihazda ölçüm yok'}`);
    verdict.push([fine, `Hız: Groq ${sec(all)} sn, ${app.length ? `uygulama ${sec(mean(app))} sn` : `hedef en çok ${sec(SLOW)} sn`}. ${fine ? 'Yavaşlatmıyor.' : 'Yavaşlatıyor.'}`]);
  } else verdict.push([null, 'Hız ölçülmedi.']);
  if (done.length) {
    const total = done.length * 4, count = (m, g) => results.flatMap((r, s) => (r ? r[m].grades.flatMap((x, i) => (x === g ? [s * 4 + i + 1] : [])) : []));
    for (const m of Object.keys(WRITERS)) {
      const [fixed, lost] = ['fixed', 'lost'].map((g) => count(m, g).join(', '));
      text.push(`${NAMES[m]}: ${count(m, 'kept').length}/${total} hata yazıda kaldı, ${sec(mean(done.map((r) => r[m].ms)))} sn`, ...[fixed && `  düzelttikleri: ${fixed}`, lost && `  anlaşılmayan: ${lost}`].filter(Boolean));
    }
    text.push(`Kayıtlar ortalama ${sec(mean(done.map((r) => r.seconds)) * 1000)} sn`);
    const [best, n] = Object.keys(WRITERS).map((m) => [m, count(m, 'kept').length]).sort((a, b) => b[1] - a[1])[0], fine = n / total >= ENOUGH / 20;
    verdict.push([fine, `Hatalar: ${total} cümlenin ${n} tanesinde hata yazıda kaldı (${NAMES[best].toLowerCase()}). ${fine ? 'Yeterli.' : 'Yetersiz.'}`]);
  } else verdict.push([null, 'Hatalar ölçülmedi.']);
  return { text: text.join('\n'), verdict };
}
function finish() {
  const { text, verdict } = report({ turns, results, app: appTimes(), device: navigator.userAgentData?.platform || navigator.platform, day: new Date().toLocaleDateString('tr') });
  $('verdict').replaceChildren(...verdict.map(([fine, line]) => el('p', fine === null ? 'muted' : fine ? 'ok' : 'warn', line)));
  $('summary').textContent = text;
  $('copy').textContent = 'Sonucu kopyala';
  show('result');
}

function init() {
  $('mic').onclick = () => (state === 'recording' ? stop() : open());
  $('next').onclick = () => {
    if (step === 'speed') { show('error'); lines(); }
    else if (results[at] && at < SETS.length - 1) { at++; lines(); setState('idle'); document.querySelector('main').scrollTop = 0; }
    else finish();
  };
  $('keyForm').onsubmit = async (e) => {
    e.preventDefault();
    key = $('key').value.trim();
    synth?.speak(new SpeechSynthesisUtterance('')); // iOS: sesi dokunuşla aç
    $('keyNote').textContent = '';
    $('keyGo').disabled = true;
    try {
      const { data } = await (await ask('/models')).json(), missing = [...Object.values(WRITERS), TALKER].filter((m) => !data.some((d) => d.id === m));
      if (missing.length) throw new Error(`Bu hesapta gereken model yok: ${missing.join(', ')}`);
      sessionStorage.setItem(KEY, key);
      $('key').value = '';
      begin();
    } catch (e) { $('keyNote').textContent = e.message; }
    $('keyGo').disabled = false;
  };
  $('copy').onclick = () => navigator.clipboard.writeText($('summary').textContent).then(() => { $('copy').textContent = 'Kopyalandı'; }, () => getSelection().selectAllChildren($('summary')));
  $('again').onclick = begin;
  $('forget').onclick = () => { sessionStorage.removeItem(KEY); key = ''; show('key'); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) { stop(true); hush(); if (state === 'speaking') setState('idle'); } });
  $('key').value = sessionStorage.getItem(KEY) ?? '';
}
if (globalThis.document) init();
