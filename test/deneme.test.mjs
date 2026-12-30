// Groq deneme sayfasının değerlendirmesi: hata yazıda kaldı mı, düzeltildi mi?
import test from 'node:test';
import assert from 'node:assert/strict';
import { SETS, variant, words, grade, report } from '../public/deneme.js';

const all = SETS.flat();

test('her cümle hem yanlış hem düzeltilmiş haliyle doğru tanınır', () => {
  assert.equal(all.length, 20);
  for (const line of all) {
    assert.equal(grade(line, variant(line, 0)), 'kept', variant(line, 0));
    assert.equal(grade(line, variant(line, 1)), 'fixed', variant(line, 1));
    assert.equal(grade(line, ''), 'lost');
    assert.equal(grade(line, 'Thank you for watching.'), 'lost');
  }
});

test('dört cümle tek kayıtta okununca her biri kendi yerinde aranır', () => {
  for (const set of SETS) {
    for (let mask = 0; mask < 16; mask++) {
      const text = set.map((line, i) => variant(line, (mask >> i) & 1)).join(' ');
      assert.deepEqual(set.map((line) => grade(line, text)), set.map((_, i) => ((mask >> i) & 1 ? 'fixed' : 'kept')), text);
    }
  }
});

test('yazım farkları, kısaltmalar ve yanlış duyulan komşu kelime sonucu değiştirmez', () => {
  const find = (part) => all.find((line) => line.includes(part));
  assert.equal(grade(find('agree'), 'I\'m agree with your idea'), 'kept');
  assert.equal(grade(find('since'), 'I’ve lived here since 5 years'), 'kept');
  assert.equal(grade(find('since'), 'I\'ve lived here for 5 years.'), 'fixed');
  assert.equal(grade(find('engineer'), 'He\'s very good engineer.'), 'kept');
  assert.equal(grade(find('engineer'), 'He\'s a very good engineer.'), 'fixed');
  assert.equal(grade(find('dentist'), 'yesterday, i go to the dentists'), 'kept');
  assert.equal(grade(find('early'), 'She do not like early meeting'), 'kept');
  assert.equal(grade(find('dentist'), 'Yesterday I was going to the dentist'), 'lost');
  assert.deepEqual(words('I can’t, won’t and didn’t. There’s Ali’s cat!'), ['i', 'can', 'not', 'will', 'not', 'and', 'did', 'not', 'there', 'is', 'ali', 's', 'cat']);
});

const turn = (total, voice = 300) => ({ total, write: 500, reply: total - 500 - (voice ?? 0), voice, seconds: 5 });
const result = (...g) => ({ fast: { ms: 600, text: 'gizli kalmalı', grades: g }, big: { ms: 900, text: 'gizli kalmalı', grades: ['kept', 'kept', 'kept', 'kept'] }, seconds: 14 });
const base = { device: 'Android', day: '30.12.2026' };

test('sonuç: hız uygulamadakiyle, yoksa iki saniyeyle karşılaştırılır', () => {
  const fine = (app, ...times) => report({ ...base, app, results: [], turns: times.map((t) => turn(t)) }).verdict[0][0];
  assert.equal(fine([1400, 1400], 1500, 1700), true); // 0,3 saniyeye kadar fark hissedilmez
  assert.equal(fine([1000], 1500), false);
  assert.equal(fine([], 1900), true);
  assert.equal(fine([], 2100), false);
  assert.match(report({ ...base, app: [], results: [], turns: [turn(1200, null)] }).text, /ses çıkmadı/);
});

test('sonuç metni yalnızca süreleri ve cümle numaralarını taşır', () => {
  const { text, verdict } = report({ ...base, app: [1400], turns: [turn(1234)], results: [result('kept', 'fixed', 'lost', 'kept'), , result('kept', 'kept', 'fixed', 'kept')] });
  assert.match(text, /Hızlı model: 5\/8 hata yazıda kaldı, 0,6 sn\n {2}düzelttikleri: 2, 11\n {2}anlaşılmayan: 3\nBüyük model: 8\/8/);
  assert.match(text, /ortalama 1,2 sn/);
  assert.doesNotMatch(text, /gizli/);
  assert.deepEqual(verdict.map(([v]) => v), [true, true]);
  assert.deepEqual(report({ ...base, app: [], turns: [], results: [] }).verdict.map(([v]) => v), [null, null]);
});
