import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ui, inTurkish, english, setMenu, menuLang } from '../public/lang.js';
import { CATS, LEVELS, MODES } from '../public/logic.js';

const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const TR = new Function(`return ${read('lang.js').match(/const TR = (\{[^]*?\n\});/)[1]}`)();
const html = read('index.html'), code = ['app.js', 'account.js', 'cloud.js', 'logic.js', 'sync.js'].map(read);

// ui( … ) içindeki yazılar; === ile karşılaştırılanlar yazı değildir.
function calls(js) {
  const out = [];
  for (const m of js.matchAll(/\bui\(/g)) {
    let i = m.index + 3, depth = 1;
    while (depth && ++i < js.length) depth += js[i] === '(' ? 1 : js[i] === ')' ? -1 : 0;
    out.push(...[...js.slice(m.index + 3, i).matchAll(/(=== )?'([^']+)'/g)].filter((x) => !x[1]).map((x) => x[2]));
  }
  return out;
}

test('menülerin, kategorilerin ve konuların Türkçesi eksiksiz', () => {
  const need = new Set([...Object.values(CATS), ...Object.values(LEVELS).flatMap((l) => [l.tag, l.can]), ...Object.values(MODES).flatMap((m) => [m.title, m.desc, ...m.topics])]);
  for (const [tag] of html.matchAll(/<[^>]*\sdata-t[\s>][^<]*/g)) {
    const text = tag.slice(tag.indexOf('>') + 1).trim();
    if (text) need.add(text);
    for (const [, x] of tag.matchAll(/(?:aria-label|placeholder)="([^"]+)"/g)) need.add(x);
  }
  for (const js of code) for (const x of calls(js)) need.add(x);
  for (const [, x] of code[0].matchAll(/(?:label|listen)(?:: | = )'([^']+)'|(?:button\(|stat\(.*?, )'([^']+)'|show\('\w+', '([^']+)'/g)) need.add(x);
  need.delete(undefined);
  const same = ['Part 1', 'Part 2 (cue card)', 'Part 3', 'IELTS Speaking']; // iki dilde aynı
  assert.deepEqual([...need].filter((x) => !inTurkish(x) && !same.includes(x)), []);
  assert.ok(need.size > 120, String(need.size));
});
test('sözlükte kullanılmayan yazı yok', () => {
  const all = html + code.join('\n');
  assert.deepEqual(Object.keys(TR).filter((x) => !all.includes(x)), []);
});
test('menü dili: varsayılan İngilizce, olmayan yazı İngilizce kalır', () => {
  assert.equal(menuLang(), 'en');
  assert.equal(ui('Reading'), 'Reading');
  setMenu('tr');
  assert.equal(ui('Reading'), 'Okuma');
  assert.equal(ui('Not in the list'), 'Not in the list');
  assert.equal(ui(undefined), undefined);
  assert.equal(ui('constructor'), 'constructor');
  setMenu('de');
  assert.equal(menuLang(), 'en');
  assert.equal(english('Günüm nasıl geçti'), 'How my day went');
  assert.equal(english('My own idea'), 'My own idea');
});
test('Türkçe yalnızca sözlükte: arayüzün geri kalanı İngilizce', () => {
  const turkish = /[çğıöşüÇĞİÖŞÜ]/;
  for (const [i, f] of ['app.js', 'account.js', 'cloud.js', 'logic.js', 'sync.js', 'live.js', 'ai.js', 'dom.js'].entries()) {
    const left = (code[i] && f !== 'live.js' ? read(f) : read(f)).replace(/\/\*[^]*?\*\/|(^|[^:'"`])\/\/.*$/gm, '$1').split('\n').filter((l) => turkish.test(l.replaceAll('Türkiye', '').replaceAll("'Türkçe'", '')));
    assert.deepEqual(left, [], f);
  }
  assert.deepEqual(html.replaceAll('>Türkçe<', '').split('\n').filter((l) => turkish.test(l)), []);
});
