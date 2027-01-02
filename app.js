import {
  FAST_MODELS, SMART_MODELS, GOOD_MODELS, MODES, SECTIONS, STEPS, systemPrompt, reportPrompt, hintPrompt, TURN_SCHEMA, HINT_SCHEMA, REPORT_SCHEMA,
  livePrompt, checkPrompt, CHECK_SCHEMA, LIVE_OPENING, CUE_CARDS,
  LESSON_SCHEMA, READ_SCHEMA, lessonPrompt, readPrompt, markWords, knownWords, meaning, splitParagraphs,
  doneCount, isComplete, upsertLesson, slim, isReady, dailyPick, CATS, catOf, LEVELS, levelOf,
  partialString, partialJson, readyLength, splitSentences, encodeWav, joinPcm, base64, dayKey, streak,
} from './logic.js';
import { makeAI, ApiError } from './ai.js';
import { EMPTY, LIST_KEYS, canonical, mergeState, sumDays, syncOnce, SyncError } from './sync.js';
import * as cloud from './cloud.js';
import { $, el, icon, face } from './dom.js';
import { ui, english, menuLang, locale } from './lang.js';
import { liveSupported, wakeAudio, restAudio, micContext, tapMic, player, openLive, LiveError } from './live.js';
import { me, prefix, avatar, signOut, rememberMenu } from './account.js';

const ns = prefix(me); // bu hesabın kayıt adlarının başı
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(ns + k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem(ns + k, JSON.stringify(v)); if (k in EMPTY && k !== 'v') queueSync(); },
  del(k) { localStorage.removeItem(ns + k); },
};

// reply: 'live' canlı ses, 'fast' ve 'smart' normal istek (canlı aksarsa da kullanılır). lang: yalnızca menülerin dili.
const settings = { key: '', claude: '', voice: '', liveVoice: 'Kore', rate: 1, handsfree: false, lang: menuLang(), reply: store.get('settings', {}).speed === 'smart' ? 'smart' : 'live', showText: true, cat: '', me: '', level: '', at: 0, ...store.get('settings', {}) };
// me: kişinin seviyesi (sohbet ve düzeltmeler). level: kitaplıktaki seçim, '' hepsi.
if (settings.level) settings.level = levelOf(settings.level);
settings.me = levelOf(settings.me) || settings.level || 'B2';
// Kaldırılan açıklama dili seçimi buluttan da silinsin diye tercihler bir kez yeniden yazılır.
function dropOld() { if ('explain' in settings) { delete settings.explain; if (settings.at) settings.at++; } }
dropOld();
let syncTimer = 0, syncing = false, again = false, applying = false, syncedAt = null, keyAt = 0, barred = false; // eşitleme durumu; keyAt: ortak anahtara son bakış, barred: üyelikten çıkarıldı

// Eski kayıt biçimlerini eşitlenebilir hâle getirir.
let device = store.get('device', '');
if (!device) store.set('device', device = crypto.randomUUID().slice(0, 8));
{
  const days = store.get('days', {});
  if (Object.values(days).some((v) => typeof v === 'number')) store.set('days', { [device]: days });
  for (const [k, key] of Object.entries(LIST_KEYS)) {
    const list = store.get(k, []);
    if (list.some((x) => typeof x === 'string')) store.set(k, list.map((x) => (typeof x === 'string' ? { [key]: x, at: 0 } : x)));
  }
}

let session = null;      // { mode, topic, messages: [{role, text, card, corrections, better}], seconds }
let lesson = null;       // açık okuma dersi
let state = 'idle';      // idle | recording | thinking | speaking
let abort = null;        // süren istek
let turn = null;         // süren konuşma turu (düzeltmeler ses başladıktan sonra gelir)
let retry = null;        // başarısız isteği yeniden deneme

/* ---------- Yapay zekâ ---------- */

const ai = makeAI({
  key: () => settings.key, claude: () => settings.claude, load: store.get, save: store.set, renewKey: () => refreshKey(), toWav,
  refused: () => (me.owner ? 'The Gemini key was not accepted. Enter a new one in Settings.' : 'The shared key no longer works. Tell the person who invited you.'),
});

const errorText = (e) => e instanceof ApiError || e instanceof cloud.CloudError ? e.message
  : e instanceof TypeError || e.name === 'TimeoutError' ? 'No connection. Check your internet.' : `Something went wrong: ${e.message}`;

/* ---------- Ses çıkışı ---------- */

const synth = window.speechSynthesis;
let speakId = 0;

function voices() {
  const score = (v) => (/natural/i.test(v.name) ? 4 : 0) + (/google|premium|enhanced|siri/i.test(v.name) ? 2 : 0) + (/ava|andrew|aria|jenny|samantha/i.test(v.name) ? 1 : 0);
  return (synth?.getVoices() ?? []).filter((v) => /^en[-_]US/i.test(v.lang)).sort((a, b) => score(b) - score(a));
}

// Parça parça gelen metni sırayla okur. done: sonuna kadar okunduysa true, kesildiyse false.
function speaker(opts = {}) {
  const id = ++speakId;
  synth?.cancel();
  const list = voices();
  const voice = list.find((v) => v.voiceURI === (opts.voice ?? settings.voice)) ?? list[0];
  let queue = Promise.resolve(), finish;
  const done = new Promise((r) => { finish = r; });
  const say = (part) => id !== speakId ? null : new Promise((next) => {
    const u = new SpeechSynthesisUtterance(part);
    u.lang = 'en-US'; u.rate = opts.rate ?? settings.rate;
    if (voice) u.voice = voice;
    const timer = setTimeout(next, 5000 + part.length * 150); // onend hiç gelmezse kilitlenme
    u.onend = u.onerror = () => { clearTimeout(timer); next(); };
    speaker.current = u; // Chrome'un nesneyi erken silmesini önler
    synth.speak(u);
  });
  return {
    done,
    push(text) { if (synth) for (const part of splitSentences(text)) queue = queue.then(() => say(part)); },
    end() { queue.then(() => finish(id === speakId)); },
  };
}
function speak(text, opts) {
  const sp = speaker(opts);
  sp.push(text); sp.end();
  return sp.done;
}
let sound = null; // çalan canlı ses
function hush() {
  speakId++;
  synth?.cancel();
  playing?.stopped?.();
  sound?.stop();
  sound = null;
  if (now?.out) settle(now); // canlı cevap yarıda kesildi: gelen kadarı kayda geçsin
}

async function afterSpeech(done) {
  setState('speaking');
  if (!await done || state !== 'speaking') return;
  setState('idle');
  takeTurn();
}
// Eller serbest: sıra kullanıcıya gelince mikrofon kendiliğinden açılır. Ayarlar açıksa kapanmasını bekler.
function takeTurn() {
  if (settings.handsfree && session && !document.hidden && !$('settings').open) startRecording();
}
const sayReply = (text) => afterSpeech(speak(text));

/* ---------- Mikrofon ---------- */

const MAX_SECONDS = 300, MIN_SECONDS = 0.6;
let rec = null;

// Kaydın nereye gideceği: durum gösterimi, ses seviyesi ve bitince yapılacak iş.
const chatTarget = {
  // Eller serbest: kaç ms susunca gönderilsin, hiç konuşulmazsa kaç saniyede kapansın. IELTS kartında hazırlık ve uzun cevap payı var.
  auto: () => settings.handsfree && (session?.messages.at(-1)?.card ? { pause: 3500, wait: 75 } : { pause: LEVELS[settings.me].pause, wait: 20 }),
  alive: (r) => !!session && session === r.s,
  state: (s, note) => setState(s, note),
  tick(time) { $('status').textContent = `Listening ${time} · ${settings.handsfree ? 'it sends when you stop' : 'tap when you finish'}`; },
  level: (v) => $('mic').style.setProperty('--level', v),
  ctx: () => (liveOn() && micContext()?.state === 'running' ? micContext() : null),
  // Mikrofon açıldı: canlıysa ses hemen akmaya başlar.
  async begin(r) {
    const t = newTurn(session, { role: 'user', text: '' });
    t.conn.begin();
    t.rec = r;
    r.turn = t;
    try {
      r.tap = await tapMic(r.source, (chunk) => { if (!t.failed) t.conn.audio(chunk); });
    } catch { dropTurn(t); }
  },
  end(r) {
    const t = r.turn;
    if (!t || t.failed) return;
    if (r.discard || r.seconds < MIN_SECONDS || !r.tap) return dropTurn(t); // yarım söz bağlantıda kalmasın
    waitReply(t);
    addMessage(t.user);
    r.tap.finish().then(() => { if (!t.failed) t.conn.end(); });
  },
  onAudio(part, seconds, r) {
    if (!r.turn || r.turn.failed) return sendTurn(part, seconds);
    Object.assign(r.turn, { part, seconds });
  },
};

function startRecording() {
  if (rec || state === 'thinking') return;
  if (liveOn()) wakeAudio();
  $('hints').replaceChildren();
  record(chatTarget);
}

// Sıkıştırılmış ses: 2,5 dakikalık okuma WAV olarak 6 MB, böyle 0,6 MB.
const FORMAT = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((x) => globalThis.MediaRecorder?.isTypeSupported?.(x));

// Ses hiçbir yere yazılmaz: yalnızca bellekte durur, isteği bitince atılır.
async function record(target) {
  if (rec) return;
  hush();
  const r = rec = { target, s: session, chunks: [], start: 0, spoke: false, discard: false };
  r.part = new Promise((done) => { r.done = done; }); // gönderilecek ses; söylenmediyse null
  target.state('recording', 'Opening the microphone…');
  try {
    r.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    if (rec !== r) return;
    rec = null;
    target.state('idle', e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it in your browser settings.' : 'No microphone was found.');
    return;
  }
  if (rec !== r) return closeMic(r); // beklerken vazgeçildi
  const shared = target.ctx?.();
  r.ctx = shared ?? new AudioContext();
  r.ownCtx = !shared;
  r.source = r.ctx.createMediaStreamSource(r.stream);
  const analyser = r.ctx.createAnalyser();
  r.source.connect(analyser);
  if (shared) await target.begin(r);
  if (rec !== r) return closeMic(r);
  r.recorder = new MediaRecorder(r.stream, { ...(FORMAT && { mimeType: FORMAT }), audioBitsPerSecond: /opus/.test(FORMAT) ? 32000 : 64000 });
  r.recorder.ondataavailable = (e) => e.data.size && r.chunks.push(e.data);
  r.recorder.onstop = () => finishRecording(r);
  const data = new Float32Array(analyser.fftSize);
  r.start = Date.now();
  let lastLoud = r.start, noise = 0.01;
  r.recorder.start();
  r.timer = setInterval(() => {
    analyser.getFloatTimeDomainData(data);
    const rms = Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length);
    noise = rms < noise ? rms * 0.5 + noise * 0.5 : noise * 0.995 + rms * 0.005;
    const at = Date.now(), sec = (at - r.start) / 1000;
    if (rms > Math.max(0.012, noise * 2.5) && sec > 0.3) { lastLoud = at; r.spoke = true; } // ilk an botun sesinin kuyruğu olabilir
    target.level?.(Math.min(1, rms * 8));
    target.tick(`${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`);
    const auto = target.auto?.();
    if (sec >= MAX_SECONDS) stopRecording();
    else if (auto) {
      if (r.spoke && at - lastLoud > auto.pause) stopRecording();
      else if (!r.spoke && sec > auto.wait) stopRecording(true);
    }
  }, 80);
}

// Mikrofon "Eller serbest"te de her sözden sonra kapanır: açık kalırsa telefon arama moduna geçer, botun sesi kısılabilir.
function closeMic(r) {
  clearInterval(r.timer);
  r.stream?.getTracks().forEach((t) => t.stop());
  r.source?.disconnect();
  if (r.ownCtx) r.ctx.close();
  r.target.level?.(0);
}

function stopRecording(discard = false) {
  const r = rec;
  if (!r) return;
  r.discard = discard;
  r.seconds = r.start ? (Date.now() - r.start) / 1000 : 0;
  r.ended = performance.now();
  rec = null;
  clearInterval(r.timer);
  if (r.recorder?.state === 'recording') r.recorder.stop();
  r.target.state('idle');
  r.target.end?.(r);
}

async function finishRecording(r) {
  closeMic(r);
  const t = r.target;
  let part = null;
  try {
    if (r.discard) return;
    if (r.seconds < MIN_SECONDS) { if (t.alive(r)) t.state('idle', 'That was too short. Try again?'); return; }
    if (t.alive(r) && (!r.turn || r.turn.failed)) t.state('thinking'); // canlıda cevap çoktan başlamış olabilir
    part = await soundPart(new Blob(r.chunks, { type: r.recorder.mimeType }));
    if (t.alive(r)) t.onAudio(part, r.seconds, r);
  } catch (e) {
    if (t.alive(r)) t.state('idle', `The recording could not be processed: ${e.message}`);
  } finally {
    r.chunks = [];
    r.done(part);
  }
}

// Kaydı istek parçasına çevirir. Google bu tarayıcının sıkıştırılmış sesini açamadıysa WAV gider.
async function soundPart(blob) {
  const part = { inlineData: { mimeType: blob.type.split(';')[0].replace('audio/mp4', 'audio/m4a'), data: base64(new Uint8Array(await blob.arrayBuffer())) } };
  return store.get('wav', false) ? toWav(part) : part;
}
async function toWav({ inlineData }) {
  const ctx = new AudioContext();
  const audio = await ctx.decodeAudioData(Uint8Array.from(atob(inlineData.data), (c) => c.charCodeAt(0)).buffer).finally(() => ctx.close());
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(audio.duration * 16000)), 16000);
  const src = off.createBufferSource();
  src.buffer = audio; src.connect(off.destination); src.start();
  return { inlineData: { mimeType: 'audio/wav', data: base64(encodeWav((await off.startRendering()).getChannelData(0), 16000)) } };
}
// Sıkıştırılmış ses kabul edilip duyulmadıysa aynı söz bir kez de WAV olarak gider; duyulursa bu tarayıcıda artık hep öyle.
async function listenTo(part, ask, heard) {
  const out = await ask(part);
  if (heard(out) || !part.inlineData || part.inlineData.mimeType === 'audio/wav') return out;
  const again = await ask(await toWav(part));
  if (heard(again)) store.set('wav', true);
  return again;
}

/* ---------- Sohbet ---------- */

function addSeconds(seconds) {
  const all = store.get('days', {}), d = (all[device] ??= {});
  d[dayKey()] = (d[dayKey()] ?? 0) + seconds;
  store.set('days', all);
}

const OPENING = { role: 'user', parts: [{ text: '(The session starts now. Open the conversation in "reply". Leave transcript and corrections empty.)' }] };
const history = (s) => [OPENING, ...s.messages.filter((m) => m.text).slice(-40).map((m) => ({ role: m.role, parts: [{ text: m.text }] }))];

function setState(s, note) {
  state = s;
  const labels = { idle: 'Tap to speak', recording: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking · tap to jump in' };
  $('status').textContent = note ?? labels[s];
  face($('mic'), s === 'recording' ? 'stop' : 'mic').classList.toggle('live', s === 'recording');
  $('mic').setAttribute('aria-label', ui(s === 'recording' ? 'Finish and send' : 'Speak'));
  $('mic').disabled = s === 'thinking';
  $('cancel').hidden = s !== 'recording';
  for (const id of ['hint', 'replay', 'typeInput']) $(id).disabled = s === 'thinking' || s === 'recording';
}

const recurring = () => store.get('mistakes', []).slice(0, 8).map((m) => `"${m.wrong}" → "${m.right}"`);
const realFixes = (list) => (list ?? []).filter((c) => c.wrong && c.right && c.wrong !== c.right);
const keep = (s) => { if (session === s) store.set('current', s); };

// part: null ise sohbeti bot açar.
async function sendTurn(part, seconds = 0) {
  const s = session;
  if (liveOn()) wakeAudio();
  setState('thinking');
  retry = null;
  $('hints').replaceChildren();
  await turn; // bot konuşurken araya girildiyse önceki turun kaydı tamamlansın
  if (session !== s) return;
  if (!part?.inlineData && liveOn()) return sayLive(s, part); // sesli söz canlıda zaten akmıştır
  turn = runTurn(s, part, seconds);
}

async function runTurn(s, part, seconds) {
  const ctrl = abort = new AbortController(), here = () => session === s; // sohbet bitirildiyse (s.over) ekrana dokunmadan yalnızca kaydı tamamlar
  const user = part && { role: 'user', text: part.text ?? '…' };
  const bot = { role: 'model', text: '' };
  let userNode, botNode, sp = null, said = 0, reply = { text: '', done: false }, heard = part?.text ?? '';
  if (user) userNode = addMessage(user);
  const commit = () => {
    if (user && heard) {
      user.text = heard;
      s.messages.push(user);
      s.seconds += seconds;
      addSeconds(seconds);
    }
    if (heard || !part) { s.messages.push(bot); keep(s); }
    if (!here()) return;
    if (user && !heard) userNode.remove(); else if (user) userNode = redraw(userNode, user);
    botNode = redraw(botNode, bot);
  };
  try {
    const out = await ai.gemini({
      system: systemPrompt({ ...s, level: settings.me, recurring: recurring() }),
      contents: part ? [...history(s), { role: 'user', parts: [part] }] : history(s),
      schema: TURN_SCHEMA, signal: ctrl.signal,
      models: settings.reply === 'smart' ? SMART_MODELS : FAST_MODELS,
      onText(buf) { // ilk cümle hazır olunca konuş, dökümü ve düzeltmeleri bekleme
        if (!here()) return;
        if (!reply.done) {
          reply = partialString(buf, 'reply');
          if (reply.text) {
            bot.text = reply.text;
            botNode = botNode ? redraw(botNode, bot) : addMessage(bot);
          }
          const ready = readyLength(reply);
          if (ready > said) {
            if (!sp) { sp = speaker(); afterSpeech(sp.done); }
            sp.push(reply.text.slice(said, ready));
            said = ready;
          }
          if (reply.done) sp?.end();
        }
        if (user && !heard) {
          const t = partialString(buf, 'transcript');
          if (t.done && t.text) { user.text = heard = t.text; userNode = redraw(userNode, user); }
        }
      },
    });
    if (!here()) {
      if (!s.over) return;
      bot.text = out.reply ?? '';
      heard ||= out.transcript ?? '';
    } else if (!reply.text) throw new ApiError('The answer was empty. Try again.');
    bot.card = out.card || '';
    if (user) {
      user.corrections = realFixes(out.corrections);
      user.better = out.better || '';
    }
    commit();
  } catch (e) {
    if (ctrl.signal.aborted) return;
    if (reply.done && reply.text && (heard || !part)) return commit(); // yalnızca düzeltmeler eksik kaldı
    if (!here()) return;
    if (sp) hush();
    userNode?.remove(); botNode?.remove();
    if (state === 'recording') return; // kullanıcı çoktan yeni söze başladı
    retry = () => sendTurn(part, seconds);
    setState('idle', errorText(e));
    const b = el('button', 'pill', ui('Try again'));
    b.onclick = () => retry?.();
    $('hints').replaceChildren(b);
  } finally {
    if (abort === ctrl) abort = null;
  }
}

/* ---------- Canlı sohbet ---------- */

// Tur: { s, conn, before, say, user, bot, out, pcm, rec, part, seconds, sentAt, timer, saved, failed }. pcm: botun sesi.
// say: null sohbeti bot açar, { text } yazılı söz, undefined sesli söz.
let live = null;      // açık bağlantı
let now = null;       // süren ya da son canlı tur
let liveAfter = 0;    // sorun çıktıysa bu ana kadar normal yoldan git
let liveFails = 0;    // üst üste kaç kez; her seferinde daha uzun ara verilir
let liveProblem = ''; // Ayarlar'da gösterilen son sorun
let clip = null;      // son cevabın sesi, "Tekrarla" için
const REPLY_WAIT = 7000;
function liveOn() { return settings.reply === 'live' && liveSupported && Date.now() >= liveAfter; }

function connectLive(s) {
  if (live?.usable) return live;
  live?.close();
  const mine = (f) => (...a) => { if (now?.conn === c) f(now, ...a); };
  const c = live = openLive({
    key: settings.key, voice: settings.liveVoice,
    system: livePrompt({ ...s, level: settings.me, rate: settings.rate, recurring: recurring() }),
    on: {
      heard: mine((t, x) => { if (t.user && !t.say) { t.user.text = (t.user.text + x).trimStart(); paint(t.user); } }),
      text: mine((t, x) => {
        t.bot.text = (t.bot.text + x).trimStart();
        if (s.card && !s.cardShown && /here(?:['’]s| is) (?:your|the) (?:cue )?card|minute to (?:prepare|think|plan)/i.test(t.bot.text)) { t.bot.card = s.card; s.cardShown = true; }
        if (nodeOf.has(t.bot)) paint(t.bot); else addMessage(t.bot);
      }),
      audio: mine(liveAudio),
      done: mine(liveDone),
      close(e) { if (live === c) live = null; mine(failLive)(e); },
    },
  });
  return c;
}
const dropLive = () => { live?.close(); live = null; };

function newTurn(s, user, say) {
  settle(now);
  const before = s.messages.findLast((m) => m.role === 'model')?.text ?? '';
  return now = { s, conn: connectLive(s), before, say, user, bot: { role: 'model', text: '' }, out: null, pcm: [], seconds: 0 };
}
function dropTurn(t) {
  clearTimeout(t.timer);
  t.failed = true;
  if (now === t) now = null;
  dropLive();
}

// Yazılı söz ya da açılış.
function sayLive(s, part) {
  const t = newTurn(s, part && { role: 'user', text: part.text }, part);
  t.conn.text(part ? part.text : LIVE_OPENING);
  if (t.user) addMessage(t.user);
  waitReply(t);
}
function waitReply(t) {
  setState('thinking');
  t.sentAt = performance.now();
  t.timer = setTimeout(() => failLive(t, new LiveError(0, 'the answer was late')), REPLY_WAIT);
}

function liveAudio(t, pcm, rate) {
  if (t.saved) return; // araya girildi
  if (!t.out) {
    clearTimeout(t.timer);
    store.set('lag', [Math.round(performance.now() - t.sentAt), ...store.get('lag', [])].slice(0, 10));
    liveFails = 0;
    t.out = sound = player();
    t.out.done.then(() => settle(t));
    afterSpeech(t.out.done);
  }
  t.pcm.push(pcm);
  t.out.push(pcm, rate);
}
function liveDone(t) {
  if (t.out) { t.out.end(); review(t); }
  else if (t.sentAt && !t.saved) { // sessiz kaldıysa uzun bekletme
    clearTimeout(t.timer);
    t.timer = setTimeout(() => failLive(t, new LiveError(0, 'empty answer')), 2500);
  }
}

// Canlı yol tıkandı: aynı söz normal istekle gider, canlı bir süre denenmez.
function failLive(t, e) {
  if (t.saved || t.failed) return;
  if (t.out) return liveDone(t); // cevap başlamıştı: gelen kadarı çalınır
  dropTurn(t);
  liveProblem = e.message;
  liveAfter = e.again ? 0 : Date.now() + 120000 * ++liveFails;
  nodeOf.get(t.user)?.remove();
  nodeOf.get(t.bot)?.remove();
  if (session !== t.s) return;
  if (!e.again) $('log').append(el('p', 'note', 'The live connection did not work, so we go on at normal speed.'));
  if (t.part) sendTurn(t.part, t.seconds);
  else if (t.say !== undefined) sendTurn(t.say); // sesli sözün kaydı hazır olunca onAudio gönderir
}

// Biten ya da yarıda kesilen turu kayda geçirir.
function settle(t) {
  if (!t || t.saved || t.failed || !t.out) return;
  t.saved = true;
  if (t.user) {
    t.s.messages.push(t.user);
    t.s.seconds += t.seconds;
    addSeconds(t.seconds);
  }
  t.s.messages.push(t.bot);
  clip = { m: t.bot, pcm: t.pcm };
  keep(t.s);
  review(t);
}

// Düzeltmeler cevap geldikten sonra, arka planda istenir. İleti → süren iş ya da yeniden deneme işlevi.
const reviews = new Map();
function review(t) {
  const { s, user } = t, part = t.part ?? t.say;
  if (!user || !part || t.reviewed) return;
  t.reviewed = true;
  const ask = (p) => ai.gemini({
    system: checkPrompt({ mode: s.mode, level: settings.me }), schema: CHECK_SCHEMA, models: FAST_MODELS,
    contents: [{ role: 'user', parts: [{ text: `Partner: ${t.before}\nThe user's answer:` }, p] }],
  });
  const job = (async () => {
    try {
      const out = await listenTo(part, ask, (x) => x.transcript || !user.text);
      reviews.delete(user);
      if (t.part && out.transcript) user.text = out.transcript; // hataları olduğu gibi yazan döküm
      user.corrections = realFixes(out.corrections);
      user.better = out.better || '';
      t.part = t.rec = null; // ses artık gerekmez
    } catch {
      if (session === s) reviews.set(user, () => { t.reviewed = false; review(t); });
      else reviews.delete(user); // sohbet kapandı, ses bellekte kalmasın
    }
    paint(user);
    keep(s);
  })();
  reviews.set(user, job);
  paint(user);
  return job;
}

function pair(c) {
  const d = el('div', 'pair');
  d.append(el('span', 'wrong', c.wrong), ' → ', el('span', 'right', c.right));
  if (c.type === 'pronunciation') d.append(' ', el('span', 'tag', 'pronunciation'));
  if (c.why) d.append(el('p', 'muted', c.why));
  return d;
}

function messageNode(m) {
  const w = el('div', `msg ${m.role}`);
  const b = el('div', 'bubble', m.text || '…');
  b.lang = 'en';
  b.onclick = () => b.classList.toggle('peek');
  w.append(b);
  if (m.card) { const c = el('div', 'card cue', m.card); c.lang = 'en'; w.append(c); }
  const n = m.corrections?.length ?? 0, job = reviews.get(m);
  if (job instanceof Promise) w.append(el('p', 'fix muted', 'Checking your English…'));
  else if (job) {
    const again = el('button', 'link', 'The corrections did not arrive. Try again');
    again.onclick = job;
    w.append(again);
  } else if (n || m.better) {
    const d = el('details', 'fix');
    d.open = settings.showText;
    d.append(face(el('summary'), 'pen', n ? `${n} correction${n > 1 ? 's' : ''}` : 'A more natural way'));
    m.corrections?.forEach((c) => d.append(pair(c)));
    if (m.better) { const p = el('div', 'pair'); p.append(el('span', 'tag', 'more natural'), ' ', el('span', 'right', m.better)); d.append(p); }
    w.append(d);
  } else if (m.corrections) w.append(face(el('div', 'fix ok'), 'check', 'No mistakes'));
  return w;
}
const nodeOf = new WeakMap(); // ileti → ekrandaki hâli
const atEnd = () => { const l = $('log'); return l.scrollHeight - l.scrollTop - l.clientHeight < 90; };
const scrollLog = () => { $('log').scrollTop = $('log').scrollHeight; };
function addMessage(m) {
  const w = messageNode(m);
  nodeOf.set(m, w);
  $('log').append(w);
  scrollLog();
  return w;
}
function redraw(old, m) {
  const w = messageNode(m), follow = atEnd(); // yukarı kaydırıp okuyanı aşağı çekme
  if (old.querySelector('.peek')) w.querySelector('.bubble').classList.add('peek');
  old.replaceWith(w);
  nodeOf.set(m, w);
  if (follow) scrollLog();
  return w;
}
function paint(m) {
  const w = nodeOf.get(m);
  if (w?.isConnected) redraw(w, m);
}
function renderLog() { $('log').replaceChildren(); session?.messages.forEach(addMessage); }

let heading = ''; // başlığın İngilizcesi; menü dili değişince yeniden yazılır
function paintTitle() {
  const title = ui(heading);
  $('title').textContent = title;
  document.title = title ? `${title} · Spokenova` : 'Spokenova';
}
function show(view, title = '') {
  for (const v of ['home', 'chat', 'library', 'lesson', 'report']) $(v).hidden = v !== view;
  document.body.dataset.view = view;
  $('back').hidden = $('title').hidden = view === 'home';
  $('toggleText').hidden = view !== 'chat';
  heading = title;
  paintTitle();
  hideTip();
  if (view === 'chat' || view === 'report') $('toast').replaceChildren(); // sohbette araya girmesin, raporu örtmesin
}

let opening = 0; // en son açılmak istenen ders; geri çıkılırsa yükleneni yok say
function stopAll() {
  opening++;
  abort?.abort();
  stopRecording(true);
  hush();
  if (now) dropTurn(now);
  endLive();
  session = turn = retry = clip = null; // sesler de bellekten çıkar
  reviews.clear();
  state = 'idle';
}
function endLive() {
  dropLive();
  restAudio();
}
// Ders kapanınca sayfası da boşalır; yeniden denenmeyi bekleyen ses bellekte kalmasın.
function closeLesson() {
  stopAll();
  lesson = null;
  $('lesson').replaceChildren();
}
function leave() { closeLesson(); renderHome(); }
// Dersin sohbeti veya özeti → ders → kitaplık → ana sayfa.
function goBack() {
  if (!$('lesson').hidden) { closeLesson(); renderLibrary(); }
  else if (lesson) { const at = session?.section ?? lesson.last; stopAll(); renderLesson(at); }
  else leave();
}

function start(mode, topic, extra = {}) {
  $('topicDialog').close();
  if (needKey()) return;
  synth?.speak(new SpeechSynthesisUtterance('')); // iOS: sesi dokunuşla aç
  session = { mode, topic, messages: [], seconds: 0, ...extra };
  if (mode === 'ielts') {
    const n = store.get('cards', 0);
    session.card = CUE_CARDS[n % CUE_CARDS.length];
    store.set('cards', n + 1);
  }
  store.del('current');
  openChat();
  sendTurn(null);
}
function openChat() {
  show('chat', session.topic);
  $('hints').replaceChildren();
  renderLog();
  setState('idle');
}

async function hint() {
  hush();
  const s = session;
  setState('thinking', 'Looking for ideas…');
  await turn;
  if (session !== s) return;
  const ctrl = abort = new AbortController();
  try {
    const out = await ai.gemini({
      system: hintPrompt(settings.me), models: FAST_MODELS, schema: HINT_SCHEMA, signal: ctrl.signal,
      contents: [{ role: 'user', parts: [{ text: transcriptText(s) }] }],
    });
    if (session !== s) return;
    $('hints').replaceChildren(...out.hints.map((h) => { const c = el('div', 'card', h); c.lang = 'en'; return c; }));
    setState('idle', 'Pick one and go on in your own words');
  } catch (e) {
    if (!ctrl.signal.aborted && session === s) setState('idle', errorText(e));
  }
}

const transcriptText = (s) => s.messages.filter((m) => m.text).map((m) => `${m.role === 'user' ? 'USER' : 'PARTNER'}: ${m.text}`).join('\n');

/* ---------- Raporlar ---------- */

// Bekleyen rapor, konuşmanın yazısıyla bu cihazda durur; uygulama kapansa da sonraki açılışta tamamlanır.
// Hazır olanlar hesapla eşitlenir, yapıştırılan metinle açılan derslerinkiler hariç.
const waiting = () => store.get('waiting', []), reports = () => store.get('reports', []);
const saveJob = (job) => store.set('waiting', [...waiting().filter((x) => x.id !== job.id), job].slice(-10));
const working = new Set(); // şu an hazırlananlar

// Kullanıcı hiç beklemeden çıkar; yoldaki son söz, düzeltmeler ve rapor arkada tamamlanır.
function finish() {
  const s = session, l = lesson, last = turn;
  hush(); // çalan canlı cevap buraya kadar kayda geçer
  const t = now?.s === s && !now.saved && !now.failed ? now : null; // canlıda henüz cevaplanmamış söz
  const r = rec ?? t?.rec, said = r?.spoke ? r : null, typed = t?.say;
  if (rec) stopRecording(!said);
  const checks = s.messages.map((m) => reviews.get(m)), before = s.messages.findLast((m) => m.role === 'model')?.text ?? '';
  s.over = true;
  abort = null; // süren cevap kesilmesin
  stopAll();
  store.del('current');

  const job = { id: `s-${Date.now()}`, at: Date.now(), mode: s.mode, topic: s.topic, section: s.section, lessonId: s.lessonId, own: s.own, level: settings.me };
  const save = () => {
    const mine = s.messages.filter((m) => m.role === 'user' && m.text);
    if (mine.length) saveJob(Object.assign(job, { count: mine.length, seconds: Math.round(s.seconds), text: transcriptText(s) }));
    return mine.length > 0;
  };
  const tick = () => {
    if (l && s.section) { l.last = s.section; setDone(l, s.section, true); }
    toast('Your report is being prepared. You can go on, we will tell you when it is ready.');
  };
  const known = save();
  working.add(job.id);
  tried.add(job.id);
  if (known) tick();
  if (l) renderLesson(s.section); else renderHome();

  (async () => {
    await last;
    const part = said ? await said.part : typed;
    if (part) {
      const user = { role: 'user', text: t?.user?.text ?? '' };
      s.messages.push(user);
      if (said) { s.seconds += said.seconds; addSeconds(said.seconds); }
      checks.push(review({ s, user, before, [said ? 'part' : 'say']: part }));
    }
    await Promise.race([Promise.allSettled(checks), new Promise((done) => { setTimeout(done, 25000); })]);
    if (!save()) return working.delete(job.id);
    if (!known) tick();
    makeReport(job);
  })();
}

async function makeReport(job) {
  working.add(job.id);
  paintReports();
  try {
    const { out, by } = await ai.write({
      system: reportPrompt({ mode: job.mode, level: job.level }), schema: REPORT_SCHEMA, models: SMART_MODELS, patient: true,
      contents: [{ role: 'user', parts: [{ text: job.text }] }],
    });
    const { text, problem, ...about } = job;
    store.set('reports', [{ ...about, ...out, by }, ...reports().filter((x) => x.id !== job.id)].slice(0, 20));
    store.set('waiting', waiting().filter((x) => x.id !== job.id));
    const seen = new Set(out.mistakes.map((m) => m.right.toLowerCase()));
    store.set('mistakes', [...out.mistakes.map((m) => ({ ...m, at: Date.now() })), ...store.get('mistakes', []).filter((m) => !seen.has(m.right.toLowerCase()))].slice(0, 50));
    if (!session) toast('Your report is ready.', ui('See the report'), () => openReport(job.id));
  } catch (e) {
    saveJob({ ...job, problem: errorText(e) });
  } finally {
    working.delete(job.id);
    if (!$('home').hidden) renderHome(); else paintReports();
  }
}
// Yarım kalanlar her açılışta bir kez kendiliğinden denenir; sonrası "Try again" iledir.
const tried = new Set();
function resumeReports() {
  if (settings.key) for (const x of waiting()) if (!working.has(x.id) && !tried.has(x.id)) { tried.add(x.id); makeReport(x); }
}

// Raporun ana sayfadaki satırı ya da (inLesson) ders bölümündeki hâli.
function reportNode(x, inLesson) {
  const ready = 'summary' in x, busy = working.has(x.id);
  const n = el(ready && !inLesson ? 'button' : 'div', 'rep'), info = el('span'), name = el('strong', '', x.topic);
  name.lang = 'en';
  if (!inLesson) info.append(name);
  info.append(el('small', '', ready ? [new Date(x.at).toLocaleDateString('en-US', { day: 'numeric', month: 'short' }), x.seconds && `${Math.max(1, Math.round(x.seconds / 60))} min`, `${x.count} answer${x.count > 1 ? 's' : ''}`].filter(Boolean).join(' · ')
    : busy ? 'Your report is being prepared…' : `The report could not be prepared. ${x.problem ?? ''}`));
  const button = (label, go) => { const b = el('button', 'pill', ui(label)); b.onclick = go; return b; };
  if (ready && inLesson) n.append(button('See the report', () => openReport(x.id)));
  n.append(info);
  if (ready && !inLesson) n.onclick = () => openReport(x.id);
  if (!ready && !busy) n.append(button('Try again', () => makeReport(x)));
  return n;
}
let everyReport = false;
function paintReports() {
  const list = [...[...waiting()].reverse(), ...reports()];
  if (!$('home').hidden) {
    $('reports').hidden = !list.length;
    $('reportList').replaceChildren(...list.slice(0, everyReport ? list.length : 4).map((x) => reportNode(x)));
    if (!everyReport && list.length > 4) {
      const b = el('button', 'link', `${ui('Show all')} (${list.length})`);
      b.onclick = () => { everyReport = true; paintReports(); };
      $('reportList').append(b);
    }
  }
  if (lesson && !$('lesson').hidden) for (const box of $('lesson').querySelectorAll('[data-report]')) {
    const x = list.find((y) => y.lessonId === lesson.id && y.section === box.dataset.report);
    box.replaceChildren(...(x ? [reportNode(x, true)] : []));
  }
}

function openReport(id) {
  const x = reports().find((y) => y.id === id);
  if (!x) return;
  stopRecording(true);
  hush();
  if (lesson && lesson.id === x.lessonId) lesson.last = x.section;
  const root = $('report');
  root.replaceChildren();
  const section = (title, nodes) => {
    if (!nodes.length) return;
    const c = el('section', 'panel');
    c.append(el('h2', '', title), ...nodes);
    root.append(c);
  };
  root.append(el('p', 'eyebrow', x.topic), el('p', 'meta', [new Date(x.at).toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' }), x.seconds && `about ${Math.max(1, Math.round(x.seconds / 60))} min of speaking`,
    `${x.count} answer${x.count > 1 ? 's' : ''}`, `written by ${x.by}`].filter(Boolean).join(' · ')), el('p', 'lead', x.summary));
  if (x.band) section('Estimated IELTS band', [el('p', '', x.band)]);
  section('What you did well', x.strengths.map((y) => face(el('p', 'point ok'), 'check', y)));
  section('Work on this', x.focus.map((y) => face(el('p', 'point'), 'target', y)));
  section('Corrections', x.mistakes.map(pair));
  section('Useful phrases', x.phrases.map((p) => { const d = el('div', 'pair'); d.append(el('b', '', p.phrase), el('p', 'muted', p.meaning)); return d; }));
  const tools = el('div', 'tools'), back = el('button', 'primary', ui(lesson ? 'Back to the lesson' : 'New conversation')), del = el('button', 'link', ui('Delete this report'));
  back.onclick = goBack;
  del.onclick = () => {
    if (!confirm('Delete this report? This cannot be undone.')) return;
    store.set('deleted', { ...store.get('deleted', {}), [id]: Date.now() });
    store.set('reports', reports().filter((y) => y.id !== id));
    goBack();
  };
  tools.append(back, del);
  root.append(tools);
  show('report', 'Conversation report');
  root.scrollTop = 0;
}

let toastTimer = 0;
function toast(text, label, go) {
  const n = $('toast');
  n.replaceChildren(el('span', '', text));
  if (label) {
    const b = el('button', 'link', label);
    b.onclick = () => { n.replaceChildren(); go(); };
    n.append(b);
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => n.replaceChildren(), label ? 15000 : 7000);
}

/* ---------- Okuma dersi ---------- */

const myLessons = () => store.get('lessons', []);
const saveLesson = (l) => { l.at = Date.now(); store.set('lessons', upsertLesson(myLessons(), slim(l))); };

// Eski kayıtlar: tek ders kitaplığa taşınır, hazır derslerin cihazdaki metni ve eski çizimler atılır, seçili kategori kimliğiyle durur.
{
  const old = store.get('lesson', null);
  if (old) {
    store.set('lessons', upsertLesson(myLessons(), { id: `g-${Date.now()}`, topic: 'Reading', at: Date.now(), ...old }));
    store.del('lesson');
  }
  if (myLessons().some((l) => l.svg || (isReady(l.id) && l.article))) store.set('lessons', myLessons().map(({ svg, ...l }) => slim(l)));
  if (!CATS[settings.cat]) settings.cat = catOf({ topic: settings.cat });
}

let ready = null, readyJob = null, pics = {}; // hazır derslerin listesi ve görsel açıklamaları
const readyLessons = () => (readyJob ??= (async () => {
  const res = await fetch('lessons/index.json');
  if (!res.ok) throw new Error(`lessons ${res.status}`);
  const data = await res.json();
  pics = data.pics;
  return ready = data.lessons.map((r) => ({ ...r, reads: {}, done: {} }));
})().catch((e) => { readyJob = null; throw e; }));

const meta = (id) => ready?.find((r) => r.id === id);
// Kayıtlı ilerlemeyi dersin güncel başlık bilgisiyle birleştirir.
const withMeta = (l) => { const m = meta(l.id); return m ? { ...m, at: l.at, reads: l.reads, done: l.done, doneAt: l.doneAt, last: l.last } : l; };

const texts = {}; // kategori → metinler; ilk ders açılınca iner
async function fullLesson(l) {
  l = structuredClone(myLessons().find((x) => x.id === l.id) ?? l);
  if (!isReady(l.id)) return l;
  await readyLessons();
  const m = meta(l.id);
  if (!m) throw new Error('not in this version');
  texts[m.cat] ??= fetch(`lessons/${m.cat}.json`).then((r) => { if (!r.ok) throw new Error(`lessons ${r.status}`); return r.json(); })
    .catch((e) => { delete texts[m.cat]; throw e; });
  const t = structuredClone((await texts[m.cat])[l.id]);
  return { ...withMeta(l), ...t, vocabulary: t.vocabulary.map(([word, pos, ipa, definition, , example]) => ({ word, pos, ipa, definition, example })) };
}

const CAT_ICON = { ai: 'chip', cyber: 'lock', space: 'orbit', science: 'flask', work: 'briefcase', protocol: 'globe', history: 'column', mind: 'spiral', green: 'leaf', society: 'people' };
const iconOf = (l) => (l.own ? 'doc' : CAT_ICON[catOf(l)] ?? 'book');
const catName = (l) => ui(CATS[catOf(l)] ?? 'Reading');

function picture(l, large) {
  if (!l.pic) { const c = el('span', 'cover'); c.append(icon(iconOf(l))); return c; } // üretilen derslerin kapağı
  const i = el('img');
  i.alt = large ? pics[l.pic] ?? '' : '';
  i.loading = large ? 'eager' : 'lazy';
  i.decoding = 'async';
  i.width = large ? 1200 : 600; i.height = large ? 800 : 400;
  if (large) i.onerror = () => { i.onerror = null; i.src = `img/${l.pic}-s.webp`; }; // çevrimdışında yalnızca küçüğü hazırdır
  i.src = `img/${l.pic}${large ? '' : '-s'}.webp`;
  return i;
}

const levelText = (l) => LEVELS[levelOf(l.level)]?.name ?? '';

async function openLesson(l) {
  stopAll();
  const my = opening, root = $('lesson');
  lesson = null;
  root.replaceChildren(el('p', 'muted wait', 'Opening the lesson…'));
  show('lesson', 'Reading');
  try {
    const full = await fullLesson(l);
    if (my !== opening) return;
    lesson = full;
    renderLesson();
  } catch {
    if (my !== opening) return;
    const b = el('button', 'primary', ui('Try again'));
    b.onclick = () => openLesson(l);
    root.replaceChildren(el('p', 'wait', 'The lesson could not be opened. Check your internet.'), b);
  }
}

function lessonCard(l, cls = '') {
  const w = el('article', `tile ${cls}`), b = el('button'), ph = el('span', 'ph'), info = el('span', 'info'), n = doneCount(l);
  ph.append(picture(l, cls === 'big'));
  ph.classList.toggle('close', !!l.close);
  if (n) { const p = el('span', 'progress'); p.style.setProperty('--n', n); ph.append(p); }
  const name = el('strong', '', l.title), state = isComplete(l) ? 'Completed' : n ? `${n}/5 parts` : l.words ? `${l.words} words` : '';
  name.lang = 'en';
  info.append(el('span', 'eyebrow', catName(l)), name, el('span', 'meta', [levelText(l), state].filter(Boolean).join(' · ')));
  b.append(ph, info);
  b.onclick = () => openLesson(l);
  w.append(b);
  if (!isReady(l.id)) {
    const d = face(el('button', 'del'), 'trash');
    d.setAttribute('aria-label', `Delete: ${l.title}`);
    d.onclick = () => {
      if (!confirm(`Delete the lesson “${l.title}”? This cannot be undone.`)) return;
      store.set('deleted', { ...store.get('deleted', {}), [l.id]: Date.now() });
      store.set('lessons', myLessons().filter((x) => x.id !== l.id));
      renderLibrary();
    };
    w.append(d);
  }
  return w;
}

const PAGE = 24;
let shown = PAGE;
function choices(box, name, items, value, pick) {
  box.replaceChildren(...items.map(([v, text]) => {
    const l = el('label'), i = el('input');
    i.type = 'radio'; i.name = name; i.value = v; i.checked = v === value;
    i.onchange = () => { pick(v); shown = PAGE; store.set('settings', settings); renderLibrary(); };
    l.append(i, el('span', '', text));
    return l;
  }));
}
function paintFilters() {
  choices($('fCat'), 'cat', [['', ui('All')], ...Object.entries(CATS).map(([id, name]) => [id, ui(name)])], settings.cat, (v) => { settings.cat = v; });
  choices($('fLevel'), 'level', [['', ui('All')], ...Object.entries(LEVELS).map(([id, { name }]) => [id, name])], settings.level, (v) => { settings.level = v; });
}
const makeLevel = () => settings.level || settings.me;
$('makeLesson').onclick = () => { if (!needKey()) newLesson({ cat: settings.cat }); };

async function renderLibrary() {
  show('library', 'Reading');
  $('makeInfo').textContent = `The AI writes a new ${LEVELS[makeLevel()].name} lesson for you about ${settings.cat ? CATS[settings.cat].toLowerCase() : 'a surprise topic'}.`;
  let all = [], problem = '';
  try { all = await readyLessons(); } catch { problem = 'The lessons could not be loaded. Check your internet.'; }
  if ($('library').hidden) return;
  // Düzeyi bilinmeyen dersler (kendi metinlerin, ilk sürümden kalanlar) her seviyede görünür.
  const fits = (l) => (!settings.cat || catOf(l) === settings.cat) && (!settings.level || ['', settings.level].includes(levelOf(l.level)));
  const saved = myLessons(), have = new Set(saved.map((l) => l.id));
  const mine = saved.map(withMeta).filter(fits), fresh = all.filter((l) => !have.has(l.id) && fits(l));
  const root = $('shelves');
  root.replaceChildren();
  const shelf = (title, list, closed) => {
    if (!list.length) return;
    const grid = el('div', 'shelf');
    grid.append(...list.map((l) => lessonCard(l)));
    if (!closed) return root.append(el('h2', '', title), grid);
    const d = el('details');
    d.append(el('summary', '', title), grid);
    root.append(d);
  };
  if (problem) root.append(el('p', 'muted', problem));
  shelf(ui('In progress'), mine.filter((l) => !isComplete(l)));
  shelf(`${ui('New lessons')} (${fresh.length})`, fresh.slice(0, shown));
  if (fresh.length > shown) {
    const more = el('button', 'pill more', ui('Show more'));
    more.onclick = () => { shown += PAGE; renderLibrary(); };
    root.append(more);
  }
  if (!fresh.length && !problem) root.append(el('p', 'muted', 'There are no new lessons left here. Choose another category or level, or have a new lesson written.'));
  const finished = mine.filter(isComplete);
  shelf(`${ui('Completed')} (${finished.length})`, finished, true);
}

// cat: kategori kimliği ('' ise rastgele), about: kişinin yazdığı konu, text: yapıştırdığı metin.
async function newLesson({ cat = '', about = '', text = '', level = makeLevel() }) {
  $('topicDialog').close();
  stopAll();
  const root = $('lesson'), ctrl = abort = new AbortController();
  lesson = null;
  root.replaceChildren(el('p', 'muted wait', 'Writing your lesson. This can take up to a minute…'));
  show('lesson', 'Reading');
  try {
    const ids = Object.keys(CATS), pick = about || text ? '' : cat || ids[Math.floor(Math.random() * ids.length)];
    // Aynı konu tekrar gelmesin: bu kategorideki hazır başlıklar ve daha önce üretilenler.
    const known = pick ? (await readyLessons().catch(() => [])).filter((l) => l.cat === pick) : [];
    const recent = [...new Set([...store.get('titles', []).map((x) => x.t), ...known.map((l) => l.title)])];
    const { out } = await ai.write({
      system: lessonPrompt(!!text, level), schema: LESSON_SCHEMA, models: GOOD_MODELS, effort: 'low', patient: true, signal: ctrl.signal,
      contents: [{ role: 'user', parts: [{ text: text ? `<text>\n${text}\n</text>` : `Topic: ${about || CATS[pick]}. Choose a different subject from all of these: ${recent.join('; ')}` }] }],
    });
    if (ctrl.signal.aborted) return;
    if (text) out.article = splitParagraphs(text);
    if (!out.article?.length) throw new ApiError('The text came back empty. Try again.');
    if (!text) store.set('titles', [{ t: out.title, at: Date.now() }, ...store.get('titles', []).filter((x) => x.t !== out.title)].slice(0, 80)); // yapıştırılan metnin başlığı hesaba gitmez
    const { category, ...rest } = out;
    lesson = { ...rest, id: `g-${Date.now()}`, cat: pick || catOf({ topic: category }), level: text ? undefined : level, own: !!text, reads: {}, done: {} };
    saveLesson(lesson);
    renderLesson();
  } catch (e) {
    if (ctrl.signal.aborted) return;
    const b = el('button', 'primary', ui('Try again'));
    b.onclick = () => newLesson({ cat, about, text, level });
    root.replaceChildren(el('p', 'wait', errorText(e)), b);
  }
}

let playing = null; // o an okunan metnin düğmesi
function listenButton(text, label = ui('Listen'), cls = 'pill') {
  const b = face(el('button', cls), 'sound', label);
  if (!label) b.setAttribute('aria-label', `Listen: ${text}`);
  b.onclick = async () => {
    if (rec) return;
    if (playing === b) return hush();
    playing = b;
    face(b, 'stop', label);
    await Promise.race([speak(text), new Promise((r) => { b.stopped = r; })]);
    face(b, 'sound', label);
    if (playing === b) playing = null;
  };
  return b;
}

/* Kelimenin anlamı: altı çizili kelimenin üstüne gelince, dokununca ya da klavyeyle seçilince tek cümleyle görünür. */
let tipOn = null;
function hideTip() { tipOn = null; $('tip').hidden = true; }
function placeTip() {
  const a = tipOn.getClientRects()[0], n = $('tip'), w = n.offsetWidth, h = n.offsetHeight; // satır sonunda bölünen ifadede ilk parça
  if (!a || a.bottom < 0 || a.top > innerHeight) return hideTip();
  n.style.left = `${Math.max(10, Math.min(a.left + a.width / 2 - w / 2, document.documentElement.clientWidth - w - 10))}px`;
  n.style.top = `${a.top - h - 8 > 10 ? a.top - h - 8 : a.bottom + 8}px`;
}
function withTip(node, entry) {
  const [word, text] = meaning(entry), show = () => {
    tipOn = node;
    $('tip').replaceChildren(el('b', '', word), ` ${text}`);
    $('tip').hidden = false;
    placeTip();
  };
  node.tabIndex = 0;
  node.setAttribute('aria-describedby', 'tip');
  node.onmouseenter = node.onfocus = node.onclick = show;
  node.onmouseleave = node.onblur = () => { if (tipOn === node) hideTip(); };
  return node;
}
document.addEventListener('scroll', () => { if (tipOn) placeTip(); }, { capture: true, passive: true });
document.addEventListener('pointerdown', (e) => { if (tipOn && !tipOn.contains(e.target)) hideTip(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });

const CLARITY = { clear: 'Clear and easy to understand', mostly_clear: 'Mostly easy to understand', needs_practice: 'Needs a little more practice' };

function resultNode(r) {
  const d = el('div', 'result');
  d.append(el('p', `clarity ${r.level}`, CLARITY[r.level] ?? ''));
  for (const w of r.words) {
    const row = el('div', 'pair');
    row.append(el('span', 'right', w.word), ` ${w.ipa} `, listenButton(w.word, '', 'say'));
    if (w.said) row.append(el('span', 'muted', `it sounded like: ${w.said}`));
    row.append(el('p', 'muted', w.tip));
    d.append(row);
  }
  if (r.skipped?.length) d.append(el('p', 'muted', `Skipped or changed: ${r.skipped.join(', ')}`));
  if (r.comment) d.append(el('p', 'muted', r.comment));
  return d;
}

// Okuma sonucu, ders bu arada kapanmış ya da yeniden açılmış olsa da kendi dersine yazılır.
function saveRead(l, key, r) {
  const saved = myLessons().find((x) => x.id === l.id);
  if (!saved && !isReady(l.id)) return; // silinmiş
  const to = lesson?.id === l.id ? lesson : { ...l, ...saved };
  to.reads[key] = r;
  if (key === 'all' && !to.done.article) setDone(to, 'article', true); else saveLesson(to);
}
const checks = new WeakMap(); // açık ders → { parça: 'busy' ya da { problem, again } }: ders yeniden çizilince kontrolün durumu kaybolmasın

// Dinle + Oku düğmeleri ve telaffuz sonucu. onResult metindeki işaretleri ve tikleri günceller.
function readTools(key, text, { label = 'Read aloud', listen = 'Listen', max, onResult } = {}) {
  const l = lesson, jobs = checks.get(l) ?? checks.set(l, {}).get(l);
  const box = el('div'), tools = el('div', 'tools'), note = el('span', 'muted'), out = el('div'), mic = el('button', 'pill');
  box.dataset.read = key;
  note.setAttribute('role', 'status');
  const same = (w) => w.toLowerCase().replace(/’/g, "'");
  const clean = (r) => { // metinde geçmeyen ya da ipucu henüz gelmemiş kelimeler gösterilmez
    const words = (r.words ?? []).filter((w) => w.tip), inText = new Set(markWords(text, words.map((w) => w.word)).filter((x) => x.bad).map((x) => same(x.t)));
    return { ...r, words: words.filter((w) => inText.has(same(w.word))) };
  };
  const target = {
    alive: () => true, // okuma bittiyse kontrol, dersten çıkılsa da yapılır
    state(s, msg) {
      face(mic, s === 'recording' ? 'stop' : 'mic', ui(s === 'recording' ? 'Done' : l.reads[key] ? 'Read again' : label));
      mic.classList.toggle('live', s === 'recording');
      mic.disabled = s === 'thinking';
      note.textContent = msg ?? (s === 'thinking' ? 'Checking your pronunciation. You can go on, the result will appear here.' : '');
    },
    tick(time) { note.textContent = `Listening ${time}`; },
    onAudio: check,
  };
  box.paint = () => {
    const job = jobs[key], r = l.reads[key];
    if (rec?.target !== target) target.state(job === 'busy' ? 'thinking' : 'idle', job?.problem);
    if (job?.again) {
      const b = el('button', 'link', ui('Try again'));
      b.onclick = job.again;
      note.append(' ', b);
    }
    out.replaceChildren(...(r ? [resultNode(r)] : []));
  };
  // Beklemek gerekmez: kontrol sürerken başka yere geçilebilir, sonuç gelince derse yazılır.
  async function check(part, seconds, r, from = r.ended) {
    jobs[key] = 'busy';
    box.paint();
    try {
      const res = clean(await listenTo(part, (p) => ai.gemini({
        system: readPrompt({ level: settings.me, max, long: text.length > 200 }), schema: READ_SCHEMA, models: GOOD_MODELS,
        contents: [{ role: 'user', parts: [{ text: `<TARGET>${text}</TARGET>` }, p] }],
        onText(buf) { // ilk bulgular gelir gelmez görünsün
          const x = partialJson(buf);
          if (x?.heard?.trim() && x.level) out.replaceChildren(resultNode(clean(x)));
        },
      }), (x) => x.heard?.trim() || !r.spoke));
      if (!res.heard?.trim()) jobs[key] = { problem: 'I could not hear you clearly. Please read it again.' };
      else {
        delete jobs[key];
        res.at = Date.now();
        store.set('checks', [Math.round(performance.now() - from), ...store.get('checks', [])].slice(0, 10));
        saveRead(l, key, res);
        addSeconds(seconds);
        const names = new Set(res.words.map((w) => w.word.toLowerCase()));
        store.set('words', [...[...names].map((w) => ({ w, at: Date.now() })), ...store.get('words', []).filter((x) => !names.has(x.w))].slice(0, 40));
      }
    } catch (e) {
      jobs[key] = { problem: errorText(e), again: () => check(part, seconds, r, performance.now()) }; // ses yalnızca bellekte, ders kapanana kadar
    }
    if (lesson?.id !== l.id) return;
    const seen = box.isConnected ? box : $('lesson').querySelector(`[data-read="${key}"]`);
    seen?.paint();
    if (l.reads[key] || lesson.reads[key]) (seen?.done ?? onResult)?.();
  }
  box.done = onResult;
  mic.onclick = () => {
    if (rec) { if (rec.target === target) stopRecording(); return; }
    if (needKey()) return;
    delete jobs[key];
    record(target);
  };
  tools.append(listenButton(text, ui(listen)), mic, note);
  box.append(tools, out);
  box.paint();
  return box;
}

function setDone(l, id, value) {
  const before = isComplete(l);
  l.done[id] = value;
  (l.doneAt ??= {})[id] = Date.now();
  saveLesson(l);
  if (lesson === l) paintSteps(!before && isComplete(l));
}

// Üstteki bölüm şeridini, numaraları/tikleri ve düğmeleri günceller.
function paintSteps(justFinished) {
  const l = lesson, root = $('lesson');
  if (!root.querySelector('#steps')) return;
  Object.entries(STEPS).forEach(([id, st], i) => {
    const done = !!l.done[id], box = root.querySelector(`[data-step=${id}]`), chip = root.querySelector(`[data-chip=${id}]`);
    const mark = (n) => n.replaceChildren(done ? icon('check') : String(i + 1));
    box.classList.toggle('done', done);
    chip.classList.toggle('done', done);
    mark(box.querySelector('.badge'));
    mark(chip.firstChild);
    chip.setAttribute('aria-label', `${st.title}${done ? ', completed' : ''}`);
    face(box.querySelector('.finish'), 'check', ui(done ? 'Completed, undo' : 'I finished this part'));
  });
  const all = isComplete(l);
  $('cheer').hidden = !all;
  if (justFinished && all) $('cheer').scrollIntoView({ block: 'center' });
}

function renderLesson(focus) {
  const l = lesson, root = $('lesson');
  show('lesson', 'Reading');
  const strip = el('nav'); strip.id = 'steps'; strip.setAttribute('aria-label', ui('Parts'));
  root.replaceChildren(strip);
  const boxes = {};
  Object.entries(STEPS).forEach(([id, st]) => {
    const box = el('section', 'step'), head = el('header'), h = el('h2', '', st.title);
    box.dataset.step = id;
    h.append(el('small', '', st.desc));
    head.append(el('span', 'badge'), h);
    const body = el('div'), foot = el('footer'), fin = el('button', 'pill finish');
    fin.onclick = () => setDone(l, id, !l.done[id]);
    foot.append(fin);
    box.append(head, body, foot);
    root.append(box);
    boxes[id] = body;
    const chip = el('button');
    chip.dataset.chip = id;
    chip.append(el('span', 'n'), el('span', '', st.title));
    chip.onclick = () => box.scrollIntoView();
    strip.append(chip);
  });

  // Makale: tek parça metin, yanında görsel.
  const title = el('h1', 'headline', l.title); title.lang = 'en';
  const size = l.words ?? l.article.join(' ').split(/\s+/).length, fig = el('figure', 'figure');
  fig.append(picture(l, true));
  if (l.pic) fig.append(el('figcaption', '', 'Picture made with AI'));
  boxes.article.append(fig, el('p', 'eyebrow', catName(l)), title,
    el('p', 'meta', [levelText(l), `${size} words`, `about ${Math.max(1, Math.round(size / 110))} min to read aloud`].filter(Boolean).join(' · ')));
  const paras = l.article.map((text, i) => {
    const p = el('p', 'para'); p.lang = 'en';
    return { text, p, paint() {
      const r = [l.reads.all, l.reads[`p${i}`]].filter(Boolean).sort((a, b) => b.at - a.at)[0]; // son okuma geçerli
      const known = knownWords(text, l.vocabulary), nodes = [];
      markWords(text, r?.words.map((w) => w.word) ?? []).forEach((x, j) => {
        const piece = x.bad ? el('mark', '', x.t) : x.t, { entry } = known[j];
        if (entry && entry === known[j - 1]?.entry) return nodes.at(-1).append(piece); // aynı ifadenin devamı
        const b = entry && withTip(el('b'), entry);
        b?.append(piece);
        nodes.push(b ?? piece);
      });
      p.replaceChildren(...nodes);
    } };
  });
  const onRead = () => {
    paras.forEach((x) => x.paint());
    if (!l.done.article && (l.reads.all || paras.every((_, i) => l.reads[`p${i}`]))) setDone(l, 'article', true);
  };
  const small = [];
  paras.forEach((x, i) => {
    x.paint();
    const t = el('div', 'ptools'); t.hidden = true;
    t.append(readTools(`p${i}`, x.text, { label: 'Read this paragraph', onResult: onRead }));
    small.push(t);
    boxes.article.append(x.p, t);
  });
  const reader = el('div', 'reader'), split = el('label', 'check'), box = el('input');
  box.type = 'checkbox';
  box.onchange = () => { if (rec) stopRecording(true); hush(); small.forEach((t) => { t.hidden = !box.checked; }); };
  split.append(box, ui('Practice paragraph by paragraph'));
  reader.append(readTools('all', l.article.join(' '), { label: 'Read the text', listen: 'Listen to the text', max: 10, onResult: onRead }), split);
  boxes.article.append(reader);

  const grid = el('div', 'vocab');
  l.vocabulary.forEach((v, i) => {
    const c = el('div', 'word'), top = el('div', 'head'), name = el('strong', '', v.word);
    name.lang = 'en';
    top.append(name, el('span', 'muted', `${v.ipa} ${v.pos}`), listenButton(v.word, '', 'say'));
    const def = el('p', '', v.definition), ex = el('p', 'example', v.example); def.lang = ex.lang = 'en';
    c.append(top, def, ex, readTools(`v${i}`, v.example, {
      onResult: () => { if (!l.done.vocabulary && l.vocabulary.every((_, j) => l.reads[`v${j}`])) setDone(l, 'vocabulary', true); },
    }));
    grid.append(c);
  });
  boxes.vocabulary.append(grid);

  for (const [id, sec] of Object.entries(SECTIONS)) {
    const ol = el('ol');
    ol.lang = 'en';
    l[id].forEach((q) => ol.append(el('li', '', q)));
    const b = face(el('button', 'primary'), 'mic', ui('Answer by speaking')), report = el('div');
    report.dataset.report = id;
    b.onclick = () => {
      stopAll();
      const { title: name, article } = l;
      start('reading', `${sec.title}: ${name}`, { section: id, lessonId: l.id, own: l.own, lesson: { title: name, article, [id]: l[id] } });
    };
    boxes[id].append(ol, b, report);
  }

  const cheer = el('section', 'panel'); cheer.id = 'cheer';
  const have = new Set([l.id, ...myLessons().map((x) => x.id)]), rest = (ready ?? []).filter((r) => r.level === (levelOf(l.level) || makeLevel()) && !have.has(r.id));
  const next = rest.find((r) => r.cat === catOf(l)) ?? rest[0], all = el('button', 'pill', ui('All lessons'));
  all.onclick = goBack;
  cheer.append(el('h2', '', 'You finished the lesson'), el('p', 'muted', `You can find it under “${ui('Completed')}” in the library.${next ? ' Here is the next one:' : ''}`), ...(next ? [lessonCard(next, 'row')] : []), all);
  root.append(cheer, el('p', 'fine', 'The pronunciation feedback is an estimate by AI and can be wrong.'));
  paintSteps();
  paintReports();
  root.scrollTop = 0;
  if (focus) (isComplete(l) ? cheer : root.querySelector(`[data-step=${focus}]`)).scrollIntoView();
}

/* ---------- Eşitleme ---------- */

function queueSync(ms = 15000) {
  if (applying) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, ms);
}
// Hesapla her cihaza giden tercihler. at: son kaydedilme zamanı.
const prefs = () => Object.fromEntries(['at', 'me', 'lang', 'liveVoice', 'rate', 'handsfree', 'reply', 'claude'].map((k) => [k, settings[k]]));

// Yapıştırılan metinler ve onların raporları gönderilmez; hazır derslerin yalnızca ilerlemesi gönderilir.
function packState() {
  const lessons = {};
  for (const l of myLessons()) {
    if (l.own) continue;
    const { id, at, reads, done, doneAt } = l;
    lessons[id] = isReady(id) ? { id, at, reads, done, doneAt: doneAt ?? {} } : l;
  }
  const out = { v: EMPTY.v, days: store.get('days', {}), deleted: store.get('deleted', {}), lessons, prefs: prefs() };
  for (const k of Object.keys(LIST_KEYS)) out[k] = store.get(k, []).filter((x) => !x.own);
  return JSON.parse(JSON.stringify(out));
}

function applyState(state) {
  if (canonical(mergeState(packState(), EMPTY)) === canonical(state)) return;
  if (state.prefs.at > settings.at) {
    const { me: old, lang } = settings;
    Object.assign(settings, state.prefs);
    dropOld();
    if (settings.me !== old) pickLevel(settings.me);
    store.set('settings', settings);
    if (settings.lang !== lang) paintMenu();
  }
  const list = myLessons().filter((l) => l.own);
  for (const l of Object.values(state.lessons)) {
    if (!isReady(l.id)) { list.push(l); continue; }
    const m = meta(l.id); // daha yeni sürümün dersi olabilir: burada atla, bulutta kalır
    if (m) list.push(slim({ ...m, ...l }));
  }
  applying = true;
  try {
    const own = reports().filter((x) => x.own);
    for (const k of ['days', 'deleted', ...Object.keys(LIST_KEYS)]) store.set(k, state[k]);
    if (own.length) store.set('reports', [...own, ...state.reports].sort((a, b) => b.at - a.at));
    store.set('lessons', list.sort((a, b) => b.at - a.at));
  } finally { applying = false; }
  const open = lesson && list.find((l) => l.id === lesson.id);
  if (open) {
    const { at, reads, done, doneAt } = open;
    Object.assign(lesson, { at, reads, done, doneAt });
    if (!$('lesson').hidden) { paintSteps(); paintReports(); }
  }
  if (!$('home').hidden) renderHome();
  if (!$('library').hidden) renderLibrary();
}

// Ortak anahtarı alır; değiştiyse true. Yönetici henüz eklemediyse eskisi kalır.
async function refreshKey() {
  const key = await cloud.sharedKey();
  if (!key || key === settings.key) return false;
  setKey(key);
  return true;
}
function setKey(key) {
  settings.key = key;
  delete settings.oldKey;
  store.set('settings', settings);
  store.del('busy'); // dolan haklar eski anahtarındı
  if (live) live.usable = false;
  liveAfter = liveFails = 0;
  if (!$('home').hidden) renderHome();
  resumeReports();
}

async function syncNow() {
  if (syncing) { again = true; return; }
  clearTimeout(syncTimer);
  syncTimer = 0;
  syncing = true;
  const info = $('syncInfo');
  try {
    if (Date.now() - keyAt > 3600000) { await refreshKey(); keyAt = Date.now(); }
    await readyLessons();
    await syncOnce({ load: cloud.loadRecords, save: cloud.saveRecords, read: packState, write: applyState });
    syncedAt = new Date();
    info.replaceChildren();
  } catch (e) {
    const known = e instanceof SyncError || e instanceof cloud.CloudError;
    info.replaceChildren(known ? ui(e.message) : 'Your records could not be synced. We will try again when you are online.');
    info.classList.toggle('warn', known);
    if (e.code === 'SESSION') {
      const b = el('button', 'link', ui('Sign in'));
      b.onclick = signOut;
      info.append(' ', b);
    }
    if (barred = e.code === 'PERMISSION_DENIED') setKey('');
  } finally {
    syncing = false;
    if (again) { again = false; queueSync(1000); }
  }
}
// Uygulamaya dönünce öbür cihazın değişikliklerini al, çıkarken bekleyenleri gönder.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !rec && live) live.usable = false; // telefon arka planda bağlantıyı koparır; dönünce yenisi açılsın
  if (!document.hidden || syncTimer) syncNow();
});
window.addEventListener('online', () => { syncNow(); tried.clear(); resumeReports(); });

/* ---------- Ana sayfa ve ayarlar ---------- */

function renderHome() {
  show('home');
  $('today').textContent = new Date().toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
  $('setup').hidden = !!settings.key || barred;
  $('setupTitle').textContent = me.owner ? 'Last step: add the Gemini key' : 'Conversations are not open yet';
  $('setupText').textContent = me.owner ? 'Add it once and everyone you invite can use it. You get it free from Google AI Studio, without a credit card.' : 'They open when the person who invited you adds the Gemini key. The reading texts are ready now.';
  $('setupBtn').hidden = !me.owner;
  const days = sumDays(store.get('days', {}));
  const total = Object.values(days).reduce((a, b) => a + b, 0);
  const stat = (n, t) => { const d = el('div'); d.append(el('dt', '', ui(t)), el('dd', '', n)); return d; };
  $('stats').replaceChildren(stat(streak(Object.keys(days)), 'day streak'), stat(Math.round((days[dayKey()] ?? 0) / 60), 'min today'),
    stat(Math.round(total / 60), 'min total'), stat(myLessons().filter(isComplete).length, 'lessons done'));
  const go = (b, on, name, kicker, title) => {
    b.hidden = !on;
    if (!on) return;
    const t = el('span');
    t.append(el('small', '', kicker), el('strong', '', title));
    b.replaceChildren(icon(name), t);
  };
  const cur = store.get('current', null), last = myLessons().find((l) => !isComplete(l));
  go($('resume'), cur, 'play', ui('Unfinished conversation'), ui(english(cur?.topic)));
  go($('resumeLesson'), last, 'book', `${ui('Unfinished lesson')} · ${last && doneCount(last)}/5`, last?.title);
  const words = store.get('words', []);
  $('wordbook').hidden = !words.length;
  $('wordbookList').replaceChildren(...words.slice(0, 20).map(({ w }) => listenButton(w, w)));
  const list = store.get('mistakes', []);
  $('notebook').hidden = !list.length;
  $('notebookList').replaceChildren(...list.slice(0, 15).map(pair));
  paintReports();
  renderPicks();
}

// Bugünün okumaları: seçili seviyede, başlanmamış, her gün değişen dört ders.
async function renderPicks() {
  const all = await readyLessons().catch(() => []);
  if ($('home').hidden) return;
  const have = new Set(myLessons().map((l) => l.id));
  const list = dailyPick(all.filter((l) => l.level === makeLevel() && !have.has(l.id)), 4, dayKey());
  $('picks').hidden = !list.length;
  $('pickList').replaceChildren(...list.map((l, i) => lessonCard(l, i ? 'row' : 'big')));
}

// Sohbet için ortak anahtar şart; yoksa yöneticiyi ayarlara, üyeyi açıklamaya götürür.
function needKey() {
  if (settings.key) return false;
  if (me.owner) openSettings(); else leave();
  return true;
}

const openLibrary = () => { closeLesson(); renderLibrary(); };

function choose(id) {
  if (needKey()) return;
  const m = MODES[id], begin = (topic) => (id === 'reading' ? newLesson({ about: topic }) : start(id, topic));
  $('topicTitle').textContent = ui(id === 'reading' ? 'My own topic or text' : m.title);
  $('topics').replaceChildren(...m.topics.map((topic) => {
    const p = el('button', 'pill', ui(topic)); p.onclick = () => begin(topic); return p;
  }));
  $('customInput').value = '';
  $('customTopic').onsubmit = (e) => { e.preventDefault(); const v = $('customInput').value.trim(); if (v) begin(v); };
  $('ownText').hidden = id !== 'reading';
  $('ownInput').value = '';
  $('topicDialog').showModal();
}
$('ownLesson').onclick = () => choose('reading');

// Menü dili: sabit yazılar index.html'den, buradakiler kodla kurulur.
function paintMenu() {
  rememberMenu(settings.lang);
  $('modes').replaceChildren(...Object.entries(MODES).filter(([id]) => id !== 'reading').map(([id, m]) => {
    const b = el('button', 'mode'), t = el('span');
    t.append(el('strong', '', ui(m.title)), el('small', '', ui(m.desc)));
    b.append(icon(m.icon), t);
    b.onclick = () => choose(id);
    return b;
  }));
  paintFilters();
  $('myLevel').replaceChildren(...Object.entries(LEVELS).map(([id, v]) => new Option(`${v.name} · ${ui(v.tag)}`, id)));
  $('me').setAttribute('aria-label', `${ui('Account')}: ${me.name}`);
  applyText();
  paintTitle();
  if (session) setState(state);
  if (lesson && !$('lesson').hidden) { const y = $('lesson').scrollTop; renderLesson(); $('lesson').scrollTop = y; }
}

function fillVoices() {
  const list = voices();
  $('voice').replaceChildren(...(list.length ? list.map((v) => new Option(v.name, v.voiceURI)) : [new Option('No English voice was found. Open Spokenova in Edge or Chrome.', '')]));
  $('voice').value = list.some((v) => v.voiceURI === settings.voice) ? settings.voice : (list[0]?.voiceURI ?? '');
}
const showRate = () => { $('rateVal').textContent = `${Number($('rate').value).toFixed(2)}×`; };
function openSettings() {
  stopRecording(true);
  if (!session) hush(); // dersteki okuma sussun; sohbette bot sözünü bitirsin
  $('myFace').replaceChildren(avatar(me.name));
  $('myName').textContent = me.name;
  $('myRole').replaceChildren(...(me.owner ? [ui('Owner'), el('br')] : []), ...me.mail.split(/(?=@)/).flatMap((x) => [x, el('wbr')])); // dar ekranda @ işaretinden bölünsün
  $('lang').value = settings.lang;
  $('myLevel').value = settings.me;
  $('settingsError').textContent = '';
  $('ownerBox').hidden = !me.owner;
  $('key').value = settings.key || settings.oldKey || '';
  $('inviteBox').replaceChildren();
  $('syncTime').textContent = syncedAt ? `Last synced at ${syncedAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.` : '';
  if (me.owner) paintMembers();
  $('rate').value = settings.rate;
  $('handsfree').checked = settings.handsfree;
  $('liveVoice').value = settings.liveVoice;
  $('reply').value = settings.reply;
  $('claude').value = settings.claude;
  const mean = (list) => (list.reduce((a, b) => a + b, 0) / list.length / 1000).toFixed(1), lag = store.get('lag', []), took = store.get('checks', []), problem = store.get('claudeProblem', '');
  $('replyInfo').textContent = [lag.length && `Your last live replies started in ${mean(lag)} seconds on average.`, took.length && `Your last pronunciation checks took ${mean(took)} seconds on average.`,
    liveProblem && `Last live connection problem: ${liveProblem.replace(/\.$/, '')}.`].filter(Boolean).join(' ');
  $('claudeInfo').textContent = settings.claude && problem ? `Last problem: ${problem.replace(/\.$/, '')}.` : '';
  fillVoices(); showRate();
  $('settings').showModal();
}
$('saveSettings').onclick = async () => {
  const problem = (t) => { $('settingsError').textContent = t; $('settingsError').scrollIntoView({ block: 'center' }); };
  const key = $('key').value.trim(), claude = $('claude').value.trim(), old = prefs();
  const wait = async (job) => { $('saveSettings').disabled = true; try { return await job(); } finally { $('saveSettings').disabled = false; } };
  try {
    if (claude && claude !== settings.claude) {
      if (!/^sk-ant-[\w-]{20,}$/.test(claude)) return problem('This does not look like a Claude API key. Paste the whole key. It starts with “sk-ant-”.');
      if (!await wait(() => ai.claudeOk(claude))) return problem('Claude did not accept this key. Copy it again or create a new one in the Claude Console.');
    }
    if (me.owner && key && key !== settings.key) {
      if (!/^[\w.-]{30,}$/.test(key)) return problem('This does not look like a Gemini key. Paste the whole key from AI Studio.');
      await wait(() => cloud.shareKey(key));
      setKey(key);
    }
  } catch (e) { return problem(errorText(e)); }
  if (claude !== settings.claude) store.del('claudeProblem');
  if (settings.me !== $('myLevel').value) pickLevel(settings.me = $('myLevel').value);
  Object.assign(settings, {
    voice: $('voice').value, liveVoice: $('liveVoice').value, rate: Number($('rate').value), lang: $('lang').value,
    handsfree: $('handsfree').checked, reply: $('reply').value, claude,
  });
  if (settings.lang !== old.lang) paintMenu();
  if (canonical(prefs()) !== canonical(old)) settings.at = Date.now();
  store.set('settings', settings);
  $('settings').close();
  if (live && ['me', 'rate', 'reply', 'liveVoice'].some((k) => settings[k] !== old[k])) live.usable = false; // sonraki turda yeni ayarlarla bağlan
  liveAfter = liveFails = 0;
  if (!$('home').hidden) renderHome(); else if (!$('library').hidden) renderLibrary();
  syncNow();
};
$('settings').onclose = () => {
  if (state !== 'speaking') hush(); // denenen ses sussun, konuşan bot sürdürsün
  if (state === 'idle' && !$('hints').children.length) takeTurn(); // bekleyen "Try again" ya da fikirler silinmesin
};
// Seviye değişince kitaplık da o seviyeyi gösterir.
function pickLevel(id) {
  settings.level = id;
  document.querySelector(`[name=level][value="${id}"]`).checked = true;
}
$('me').replaceChildren(avatar(me.name));

$('logout').onclick = async () => {
  $('logout').disabled = true;
  $('logout').textContent = ui('One moment…');
  await Promise.race([syncNow(), new Promise((r) => { setTimeout(r, 4000); })]); // son değişiklikler gitsin
  signOut();
};

/* Yönetici: davet ve üyeler */
$('invite').onclick = async () => {
  $('invite').disabled = true;
  try {
    const url = `${location.origin}${location.pathname}#davet=${await cloud.invite()}`;
    const share = navigator.share && matchMedia('(pointer: coarse)').matches;
    const row = el('div'), link = el('input'), b = el('button', 'pill', ui(share ? 'Share' : 'Copy'));
    link.value = url;
    link.readOnly = true;
    link.setAttribute('aria-label', ui('Invite link'));
    b.type = 'button';
    b.onclick = async () => {
      try {
        if (share) await navigator.share({ title: 'Spokenova', text: 'You are invited to practice English with Spokenova.', url });
        else { await navigator.clipboard.writeText(url); b.textContent = ui('Copied'); }
      } catch { link.select(); }
    };
    row.append(link, b);
    $('inviteBox').replaceChildren(row, el('p', 'muted', 'It is for one person and works for 7 days. They open it, sign in with Google and start right away.'));
  } catch (e) { $('inviteBox').replaceChildren(el('p', 'warn', errorText(e))); } finally { $('invite').disabled = false; }
};
async function paintMembers() {
  let list;
  try { list = (await cloud.members()).filter((m) => m.id !== me.id); } catch (e) { return $('members').replaceChildren(el('p', 'muted', errorText(e))); }
  $('members').replaceChildren(...list.map((m) => {
    const when = new Date(m.since).toLocaleString(locale(), { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const row = el('div'), b = el('button', 'link', ui('Remove'));
    b.type = 'button';
    b.onclick = async () => {
      if (!confirm(`Remove this member? (Joined: ${when}) They will not be able to chat or open their records. The key may still be on their device; to close it completely, change the shared key too.`)) return;
      b.disabled = true;
      await cloud.removeMember(m.id).catch((e) => alert(errorText(e)));
      paintMembers();
    };
    row.append(el('span', '', `${ui('Joined')}: ${when}`), b);
    return row;
  }));
  if (list.length) $('members').append(el('p', 'muted', 'Names and e-mails are not kept in the records. You can tell members apart by when they joined.'));
}
$('rate').oninput = showRate;
$('testVoice').onclick = () => {
  hush(); // botla üst üste konuşmasın
  if (state === 'speaking') setState('idle');
  speak("Hey! So, what have you been up to lately?", { voice: $('voice').value, rate: Number($('rate').value) });
};
if (synth) synth.onvoiceschanged = () => { if ($('settings').open) fillVoices(); };

function applyText() {
  document.body.classList.toggle('hide-text', !settings.showText);
  face($('toggleText'), settings.showText ? 'eye' : 'eyeoff', ui(settings.showText ? 'Text on' : 'Text off'));
  $('toggleText').setAttribute('aria-pressed', settings.showText);
}
$('toggleText').onclick = () => {
  settings.showText = !settings.showText;
  store.set('settings', settings);
  applyText();
  document.querySelectorAll('.fix').forEach((d) => { if (d.tagName === 'DETAILS') d.open = settings.showText; });
};

document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });
$('openSettings').onclick = $('setupBtn').onclick = $('me').onclick = openSettings;
$('ownText').onsubmit = (e) => { e.preventDefault(); const v = $('ownInput').value.trim(); if (v) newLesson({ text: v }); };
$('back').onclick = goBack;
$('brand').onclick = leave;
$('navRead').onclick = $('allLessons').onclick = openLibrary;
$('resumeLesson').onclick = () => { const l = myLessons().find((x) => !isComplete(x)); if (l) openLesson(l); };
$('resume').onclick = async () => {
  if (needKey()) return;
  const s = store.get('current', null), id = s?.lessonId;
  if (!s) return;
  stopAll();
  if (liveOn()) wakeAudio();
  const my = opening;
  const saved = id && (isReady(id) || myLessons().some((l) => l.id === id));
  const l = saved ? await fullLesson({ id, reads: {}, done: {} }).catch(() => null) : null;
  if (my !== opening) return;
  lesson = l;
  session = { ...s, topic: english(s.topic) };
  openChat();
};
$('mic').onclick = () => (state === 'recording' ? stopRecording() : startRecording());
$('cancel').onclick = () => stopRecording(true);
$('hint').onclick = hint;
$('finish').onclick = finish;
$('replay').onclick = () => {
  hush();
  const m = session.messages.findLast((x) => x.role === 'model');
  if (!m) return;
  if (clip?.m !== m) return sayReply(m.text);
  wakeAudio();
  sound = player();
  sound.push(joinPcm(clip.pcm));
  sound.end();
  afterSpeech(sound.done);
};
$('typeForm').onsubmit = (e) => {
  e.preventDefault();
  const text = $('typeInput').value.trim();
  if (!text || state === 'thinking' || state === 'recording') return;
  $('typeInput').value = '';
  hush();
  sendTurn({ text });
};

paintMenu();
renderHome();
syncNow();
resumeReports();
