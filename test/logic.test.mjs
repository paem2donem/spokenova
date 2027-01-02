import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { partialString, partialJson, readyLength, sseParser, splitSentences, encodeWav, streak, systemPrompt, livePrompt, checkPrompt, readPrompt, MODES, SECTIONS, markWords, knownWords, meaning, splitParagraphs, STEPS, isComplete, upsertLesson, CATS, catOf, LEVELS, levelOf, lessonPrompt, reportPrompt, hintPrompt, slim, dailyPick, jsonSchema, REPORT_SCHEMA, LESSON_SCHEMA } from '../public/logic.js';
import { build } from '../tools/build-lessons.mjs';
test('partialString', () => {
  assert.deepEqual(partialString('{"reply":"He said \\"hi\\"', 'reply'), { text: 'He said "hi"', done: false });
  assert.deepEqual(partialString('{"reply":"a\\', 'reply'), { text: 'a', done: false });
  assert.deepEqual(partialString('{"reply":"a\\u00', 'reply'), { text: 'a', done: false });
  assert.deepEqual(partialString('{"reply":"x \\"transcript\\": \\"no\\"","transcript":"yes"', 'transcript'), { text: 'yes', done: true });
  assert.deepEqual(partialString('{"rep', 'reply'), { text: '', done: false });
});
test('partialJson: akıştaki yarım cevabın biten kısmı', () => {
  const full = { heard: 'He said "hi", {then} left', level: 'clear', words: [{ word: 'world', tip: 'Round your lips, then curl.' }, { word: 'thin', tip: 'x' }], skipped: [] };
  const text = JSON.stringify(full);
  let last = null;
  for (let i = 1; i <= text.length; i++) {
    const x = partialJson(text.slice(0, i));
    if (x?.heard) assert.equal(x.heard, full.heard);
    for (const w of x?.words ?? []) if (w.tip) assert.ok(full.words.some((y) => y.word === w.word && y.tip === w.tip));
    last = x;
  }
  assert.deepEqual(last, full);
  assert.deepEqual(partialJson(text.slice(0, text.indexOf('},{') + 1)).words, [full.words[0]]);
  assert.equal(partialJson('{"hea'), null);
});
test('readyLength yalnızca biten cümleleri verir', () => {
  const r = (text, done = false) => text.slice(0, readyLength({ text, done }));
  assert.equal(r('Oh nice! Version 3.'), 'Oh nice! ');
  assert.equal(r('Hello'), '');
  assert.equal(r('Hello', true), 'Hello');
});
test('sse parçalı gelir', () => {
  const p = sseParser(), ev = (t) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }] })}\r\n\r\n`;
  const s = ev('ab') + ev('cd'); let out = '';
  for (const c of s) out += p(c);
  assert.equal(out, 'abcd');
});
test('splitSentences metni kaybetmez', () => {
  assert.deepEqual(splitSentences('Hi there! Version 3.5 is out... Really? Yes'), ['Hi there!', 'Version 3.5 is out...', 'Really?', 'Yes']);
  assert.deepEqual(splitSentences('Node.js rocks.'), ['Node.js rocks.']);
  assert.deepEqual(splitSentences(''), []);
});
test('wav', () => { const w = encodeWav(new Float32Array(10), 16000); assert.equal(w.length, 64); assert.equal(String.fromCharCode(...w.slice(0, 4)), 'RIFF'); });
test('streak', () => {
  const t = new Date(2026, 11, 23);
  assert.equal(streak(['2026-12-22', '2026-12-21'], t), 2);
  assert.equal(streak(['2026-12-23', '2026-12-21'], t), 1);
  assert.equal(streak([], t), 0);
});
test('promptlar her kipte ve seviyede dolu', () => {
  for (const level in LEVELS) {
    for (const mode in MODES) if (mode !== 'reading') {
      const p = systemPrompt({ mode, topic: 'X', level });
      assert.ok( p.includes(`CEFR ${level === 'A2' ? 'A1-A2' : level}`) && !p.includes('undefined'), `${mode} ${level}`);
    }
    for (const p of [reportPrompt({ mode: 'ielts', level }), hintPrompt(level), checkPrompt({ mode: 'tech', level }), readPrompt({ level, long: true })]) assert.ok(p.includes('CEFR') && !p.includes('undefined'));
  }
});
test('açıklamalar Türkçe istenmez', () => {
  const all = [systemPrompt({ mode: 'tech', topic: 'X' }), livePrompt({ mode: 'daily', topic: 'X' }), checkPrompt({ mode: 'tech' }), readPrompt(), reportPrompt({ mode: 'tech' }), hintPrompt('B2'), lessonPrompt(false, 'B2'), lessonPrompt(true, 'B2')];
  for (const p of all) assert.doesNotMatch(p, /in Turkish|Turkish (?:meaning|translation|equivalent)|[ğışİ]/);
});
test('okuma dersi promptları soruları içerir', () => {
  const lesson = { title: 'T', article: ['Para.'], questions: ['Q1?'], discussion: ['Q2?'], further: ['Q3?'] };
  for (const section in SECTIONS) {
    const p = systemPrompt({ mode: 'reading', lesson, section });
    assert.ok(p.includes(lesson[section][0]) && p.includes('Para.') && !p.includes('undefined'));
  }
});
test('markWords', () => {
  const m = markWords("The world’s well-known thing, the end.", ['the', "World's", 'well-known']);
  assert.deepEqual(m.filter((x) => x.bad).map((x) => x.t), ['The', 'world’s', 'well-known', 'the']);
  assert.equal(m.map((x) => x.t).join(''), 'The world’s well-known thing, the end.');
});
test('splitParagraphs', () => {
  assert.deepEqual(splitParagraphs('A one.\n\nB  two.\r\n'), ['A one.', 'B two.']);
  const long = Array.from({ length: 60 }, (_, i) => `Sentence number ${i}.`).join(' ');
  const out = splitParagraphs(long);
  assert.ok(out.length > 1 && out.every((p) => p.length <= 701));
  assert.equal(out.join(' '), long);
});
test('knownWords çekimli ve araya söz girmiş hâlleri bulur', () => {
  // Yan yana gelen parçalar uygulamada tek işaret olur.
  const on = (text, word, pos) => knownWords(text, [{ word, pos }]).reduce((out, x, i, all) => { if (x.entry) all[i - 1]?.entry ? out.push(out.pop() + x.t) : out.push(x.t); return out; }, []).join('|');
  assert.equal(on('He carried two bags and carries more.', 'carry', 'verb'), 'carried|carries');
  assert.equal(on('The caterer has a cat; the cat’s asleep.', 'cat', 'noun'), 'cat|cat’s');
  assert.equal(on('They ruled it out. A rule is a rule.', 'rule out', 'phrasal verb'), 'ruled|out');
  assert.equal(on('She made up her mind.', 'make up your mind', 'phrase'), 'made up her mind');
  assert.equal(on('He looked. Up there it was dark.', 'look up', 'phrasal verb'), '');
  const text = '“Quoted”, well-known thing…';
  assert.deepEqual(knownWords(text, []).map((x) => x.t), markWords(text, []).map((x) => x.t));
});
test('kelimenin anlamı tek cümledir', () => {
  assert.deepEqual(meaning({ word: 'reveal', pos: 'verb', definition: 'to show something that was hidden' }), ['Reveal', 'means to show something that was hidden.']);
  assert.deepEqual(meaning({ word: 'cobbler', pos: 'noun', definition: 'A person who repairs shoes.' }), ['Cobbler', 'means a person who repairs shoes.']);
  assert.deepEqual(meaning({ word: 'no wonder', pos: 'phrase', definition: 'used to say that something is not surprising' }), ['No wonder', 'is used to say that something is not surprising.']);
  const pub = new URL('../public/lessons/', import.meta.url);
  for (const c in CATS) for (const l of Object.values(JSON.parse(readFileSync(new URL(`${c}.json`, pub), 'utf8')))) for (const [word, pos, , definition] of l.vocabulary) {
    const [w, text] = meaning({ word, pos, definition });
    assert.match(`${w} ${text}`, /^\S.* (?:means|is) [^.]+(?:\.[^. ][^.]*)*\.$/, `${word}: ${text}`);
  }
});
test('kategori: eski kayıttaki Türkçe ad da tanınır', () => {
  assert.equal(catOf({ topic: 'Siber güvenlik' }), 'cyber');
  assert.equal(catOf({ topic: 'Cyber security' }), 'cyber');
  assert.equal(catOf({ cat: 'mind', topic: 'Siber güvenlik' }), 'mind');
  assert.equal(catOf({ topic: 'Kendi konum' }), '');
  assert.equal(catOf({}), '');
});
test('Claude için standart şema', () => {
  const check = (s) => {
    assert.match(s.type, /^(object|array|string)$/);
    if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual(s.required, Object.keys(s.properties)); Object.values(s.properties).forEach(check); }
    if (s.items) check(s.items);
  };
  for (const s of [REPORT_SCHEMA, LESSON_SCHEMA]) check(jsonSchema(s));
  assert.equal(jsonSchema(LESSON_SCHEMA).properties.category.enum.length, Object.keys(CATS).length);
});
test('hazır dersler eksiksiz', () => {
  const pub = new URL('../public/', import.meta.url), { errors, notes, lessons, files } = build();
  assert.deepEqual([...errors, ...notes], []);
  for (const [name, text] of Object.entries(files)) assert.ok(readFileSync(new URL(`lessons/${name}`, pub), 'utf8') === text, `lessons/${name} eski; önce: node tools/build-lessons.mjs`);
  for (const c in CATS) for (const n in LEVELS) assert.ok(lessons.filter((l) => l.cat === c && l.level === n).length >= 5, `${c} ${n}`);
  const cached = new Function('self', `${readFileSync(new URL('sw.js', pub), 'utf8')}; return FILES;`)({ addEventListener() {} });
  for (const f of cached) assert.ok(existsSync(new URL(f, pub)), f);
  for (const name in files) assert.ok(cached.includes(`lessons/${name}`), name);
  for (const { pic } of lessons) assert.ok(cached.includes(`img/${pic}-s.webp`) && existsSync(new URL(`img/${pic}.webp`, pub)), pic);
});
test('günün dersleri: aynı gün aynı, kategorileri farklı', () => {
  const list = build().lessons.map((l) => ({ id: l.id, cat: l.cat })), ids = (day) => dailyPick(list, 4, day).map((l) => l.id);
  assert.deepEqual(ids('2026-12-23'), ids('2026-12-23'));
  assert.notDeepEqual(ids('2026-12-23'), ids('2026-12-24'));
  assert.equal(new Set(dailyPick(list, 4, 'x').map((l) => l.cat)).size, 4);
  assert.equal(dailyPick(list.slice(0, 2), 4, 'x').length, 2);
});
test('hazır dersin yalnızca ilerlemesi saklanır', () => {
  const l = { id: 'r-a', at: 1, title: 'T', cat: 'ai', level: 4, reads: {}, done: { article: true }, doneAt: {}, article: ['P'], vocabulary: [] };
  assert.ok(!('article' in slim(l)) && slim(l).done.article && slim(l).cat === 'ai');
  assert.equal(slim({ ...l, id: 'g-1' }).article[0], 'P');
});
test('her seviyenin promptu farklı', () => {
  assert.deepEqual(Object.values(LEVELS).map((l) => l.name), ['A1–A2', 'B1', 'B2', 'C1', 'C2']);
  assert.equal(new Set(Object.keys(LEVELS).map((n) => lessonPrompt(false, n))).size, 5);
  assert.deepEqual([4, 5, 6, 7, 8, 9, 10, '7', 'C1', '', undefined, 'toString'].map(levelOf), ['A2', 'B1', 'B1', 'B2', 'B2', 'C1', 'C2', 'B2', 'C1', '', '', '']);
});
test('upsertLesson ve tamamlanma', () => {
  const own = (id) => ({ id, own: true });
  assert.deepEqual(upsertLesson([own('g-1'), { id: 'r-a' }], own('g-2')).map((l) => l.id), ['g-2', 'r-a']);
  const many = Array.from({ length: 60 }, (_, i) => ({ id: `g-${i}` }));
  const out = upsertLesson([...many, { id: 'r-a' }], { id: 'g-new' });
  assert.ok(out.length === 61 && out.some((l) => l.id === 'r-a') && !out.some((l) => l.id === 'g-59'));
  assert.ok(isComplete({ done: Object.fromEntries(Object.keys(STEPS).map((k) => [k, true])) }) && !isComplete({ done: { article: true } }));
});
