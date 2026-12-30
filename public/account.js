// Hesaplar: Google ile giriş, davetle üyelik ve bu cihazdaki eski profillerin hesaba taşınması.
// Modül, biri giriş yapana kadar bekler (top-level await); app.js ancak ondan sonra çalışır.
import { $, el, translate } from './dom.js';
import { LEVELS, levelOf } from './logic.js';
import { ui, setMenu, menuLang } from './lang.js';
import * as cloud from './cloud.js';

// TRIP: Google'a gidip dönerken bekleyen davet kodu ve giriş sayıları. LANG: bu cihazın menü dili (giriş sayfası ve yeni hesaplar için).
const HERE = 't2m.session', TRIP = 't2m.trip', OLD = 't2m.people', LANG = 't2m.lang';
const load = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
export const prefix = (p) => `t2m.u-${p.id}.`; // her hesabın kayıtları bu cihazda da ayrı adlarla durur

export function avatar(name) {
  const a = el('span', `avatar tone${[...name].reduce((n, c) => n + c.codePointAt(0), 0) % 4}`, [...name][0].toLocaleUpperCase('tr'));
  a.setAttribute('aria-hidden', 'true');
  return a;
}

export function rememberMenu(x) {
  setMenu(x);
  localStorage.setItem(LANG, menuLang());
  translate();
}

// Hesabın bu cihazdaki ayarlarına ekler.
const mine = (p) => load(`${prefix(p)}settings`);
const note = (p, x) => save(`${prefix(p)}settings`, { ...mine(p), ...x });
// Kayıtlar bu cihazda kalır, aynı hesapla girince yeniden görünür. Anahtarlar silinir; kişinin Claude anahtarı girişte hesabından geri gelir (at: 0).
function leave(p) {
  note(p, { key: '', ...(mine(p)?.claude && { claude: '', at: 0 }) });
  localStorage.removeItem(HERE);
}
export function signOut() {
  leave(me);
  location.reload(); // önceki kişiden bellekte bir şey kalmasın
}

/* ---------- Giriş ve üyelik ---------- */

function toGoogle(code) {
  const trip = { code, state: crypto.randomUUID(), nonce: crypto.randomUUID() };
  save(TRIP, trip);
  location.assign(cloud.googleUrl(new URL('.', location.href).href, trip.state, trip.nonce));
}
async function person(a, owner) {
  const p = { ...a, owner }, key = await cloud.sharedKey();
  if (key) note(p, { key });
  return p;
}
// Kurulum bağlantısını açan üye henüz yönetici değilse yeniden kaydolur.
const joined = (m, code) => m && (m.owner || !code.startsWith(cloud.SETUP));

// jwt: Google'dan dönüldüyse kimlik. Üye olan doğrudan girer, yeni gelen seviyesini seçip davetiyle üye olur.
function enter(code, jwt, nonce, error) {
  return new Promise((done) => {
    let who = null, level = '', last = []; // who: Google ile girmiş, henüz üye olmamış kişi
    const paint = (busy, error = '') => {
      last = [busy, error];
      $('enterTitle').textContent = who ? `${ui('Welcome')}, ${who.name}` : ui('Welcome to Spokenova');
      $('enterIntro').textContent = ui(!who ? 'Sign in with your Google account. Your records stay with you on your phone and your computer, and nobody else sees them in the app.'
        : code ? 'You are signed in. Choose your level to begin.' : 'This account is not a member yet. Enter an invite code or choose another account.');
      $('enterMail').textContent = who?.mail ?? '';
      $('newOnly').hidden = $('enterGo').hidden = $('enterSwap').hidden = !who;
      $('google').hidden = !!who;
      $('codeRow').hidden = !!code;
      $('google').disabled = $('enterGo').disabled = busy;
      $('googleText').textContent = ui(busy ? 'One moment…' : 'Continue with Google');
      $('enterGo').textContent = ui(busy ? 'One moment…' : 'Start');
      $('enterError').textContent = ui(error);
    };
    const run = async (job) => {
      paint(true);
      try { await job(); paint(false); } catch (e) { paint(false, e instanceof cloud.CloudError ? e.message : 'No connection. Check your internet.'); }
    };
    const arrive = async () => {
      const a = await cloud.signIn(jwt, nonce), m = await cloud.membership();
      if (joined(m, code)) done(await person(a, m.owner)); else who = a;
    };
    const create = async (c) => {
      let m = await cloud.membership(); // yarıda kesilen ilk deneme üye yapmış olabilir
      if (!joined(m, c)) {
        if (!c.startsWith(cloud.SETUP) && !(await cloud.inviteOk(c))) { code = ''; throw new cloud.CloudError('INVITE'); }
        await cloud.join(c);
        m = { owner: c.startsWith(cloud.SETUP) };
      }
      const p = await person(who, m.owner);
      note(p, { handsfree: true, ...(level === 'A2' && { rate: 0.85 }), me: level, level, lang: menuLang(), at: Date.now() });
      done(p);
    };
    const levels = () => $('levelPick').replaceChildren(...Object.entries(LEVELS).map(([id, v]) => {
      const l = el('label'), i = el('input'), t = el('span');
      i.type = 'radio'; i.name = 'levelPick'; i.value = id; i.checked = id === level;
      i.onchange = () => { level = id; };
      t.append(el('b', '', v.name), el('span', '', ui(v.tag)), el('small', '', ui(v.can)));
      l.append(i, t);
      return l;
    }));
    levels();
    repaint = () => { levels(); paint(...last); };
    $('google').onclick = $('enterSwap').onclick = () => { paint(true); toGoogle(code); };
    window.addEventListener('pageshow', (e) => { if (e.persisted) paint(false); }); // Google'dan geri tuşuyla dönüldü
    $('enter').onsubmit = (e) => {
      e.preventDefault();
      const c = code || $('code').value.split('=').pop().trim(); // bağlantının tamamı da yapıştırılabilir
      if (!level || !c) paint(false, level ? 'Enter the invite code. The person who invited you has it.' : 'Choose your level.');
      else run(() => create(c));
    };
    $('enter').hidden = false;
    if (jwt) { run(arrive); return; }
    paint(false, error);
    if (code && !code.startsWith(cloud.SETUP)) cloud.inviteOk(code).then((ok) => {
      if (ok) return;
      save(TRIP, {});
      code = '';
      paint(false, 'This invite was already used or has expired. If you joined before, you can still sign in. If not, ask for a new invite.');
    }, () => {});
  });
}

/* ---------- Hesaplardan önceki kayıtlar ---------- */

// İlk eski profil t2m.<ad>, sonrakiler t2m.<6 hane>.<ad> adlarını kullanırdı.
const oldPrefix = (p) => (p.id ? `t2m.${p.id}.` : 't2m.');
const oldKeys = (p) => Object.keys(localStorage).filter((k) => (p.id ? k.startsWith(oldPrefix(p)) : /^t2m\.[^.]+$/.test(k) && ![HERE, TRIP, OLD, LANG].includes(k)));
const oldPeople = () => load(OLD) ?? (oldKeys({}).some((k) => /\.(?:settings|days|lessons|current)$/.test(k)) ? [{ id: '', name: ui('Unnamed records') }] : []);
async function opens(p, pin) {
  if (!p.lock) return true;
  if (!pin) return false;
  if (pin === load(`${oldPrefix(p)}settings`)?.key) return true;
  const raw = (s) => new TextEncoder().encode(s), key = await crypto.subtle.importKey('raw', raw(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: raw(p.lock.salt), iterations: 200000 }, key, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits))) === p.lock.hash;
}

function adopt(old, p) {
  const at = `${prefix(p)}settings`, now = load(at);
  for (const k of oldKeys(old)) {
    const v = localStorage.getItem(k), to = prefix(p) + k.slice(oldPrefix(old).length);
    localStorage.removeItem(k); // önce yer açılsın
    try { localStorage.setItem(to, v); } catch (e) { localStorage.setItem(k, v); throw e; }
  }
  // Eski anahtar yalnızca yöneticiye önerilir; üyeler ortak anahtarı kullanır.
  const { key, syncRepo, syncToken, ...rest } = load(at) ?? {};
  save(at, { ...rest, ...(p.owner && key && { oldKey: key }), ...now });
  const left = oldPeople().filter((x) => x.id !== old.id);
  if (left.length) save(OLD, left); else localStorage.removeItem(OLD);
}

function bring(p, list) {
  return new Promise((done) => {
    const wrong = el('p', 'warn');
    wrong.setAttribute('role', 'alert');
    const row = (face, title, sub, go) => {
      const b = el('button', 'person'), t = el('span');
      t.append(el('strong', '', title), ...(sub ? [el('small', '', sub)] : []));
      b.append(...(face ? [face] : []), t);
      b.onclick = go;
      return b;
    };
    $('oldList').replaceChildren(...list.map((old) => row(avatar(old.name), old.name, LEVELS[levelOf(load(`${oldPrefix(old)}settings`)?.me)]?.name, async () => {
      if (old.lock && !(await opens(old, prompt(`${ui('Password of this profile')}: ${old.name}`) ?? ''))) { wrong.textContent = ui('Wrong password.'); return; }
      adopt(old, p);
      done();
    })), row(null, ui('These are not mine'), '', done), wrong);
    $('enter').hidden = true;
    $('old').hidden = false;
  });
}

async function open() {
  const sent = new URLSearchParams(location.hash.slice(1)), trip = load(TRIP) ?? {};
  const invited = sent.get('davet')?.match(/^[\w-]+$/)?.[0], back = sent.has('id_token') || sent.has('error');
  if (invited || back) history.replaceState(null, '', location.pathname + location.search); // kod ve kimlik adreste kalmasın
  let p = load(HERE);
  if (p && invited && confirm(ui('This link is for opening a new account. You are signed in now. Sign out?'))) {
    leave(p);
    p = null;
  }
  $('who').hidden = !!p;
  if (!p) {
    const code = invited ?? trip.code ?? '', ours = back && sent.get('state') === trip.state; // başka yerden gelen kimlik kabul edilmez
    save(TRIP, { code }); // giriş sayıları tek kullanımlıktır; davet, sayfa yenilense de kalır
    save(HERE, p = await enter(code, ours && sent.get('id_token'), trip.nonce, back ? new cloud.CloudError('GOOGLE').message : ''));
  }
  localStorage.removeItem(TRIP);
  cloud.resume(p, (refresh) => { if (load(HERE)?.id === p.id) save(HERE, { ...load(HERE), refresh }); });
  const old = oldPeople();
  // device kaydı yoksa bu hesap bu cihazda ilk kez açılıyordur.
  if (old.length && !localStorage.getItem(`${prefix(p)}device`)) { $('who').hidden = false; await bring(p, old); }
  $('who').hidden = true;
  return p;
}
// Giriş beklenmeden kurulur ki güncellemede eski ve yeni dosyalar karışmasın. Desteklenmezse uygulama çevrimiçi çalışır.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
window.addEventListener('hashchange', () => { if (location.hash.startsWith('#davet=')) location.reload(); });

// Giriş sayfasındaki dil düğmesi, dili öbür seçeneğin kendi diliyle yazar.
let repaint = () => {};
function switchMenu(x) {
  rememberMenu(x);
  $('menuLang').textContent = x === 'tr' ? 'English' : 'Türkçe';
  $('menuLang').lang = x === 'tr' ? 'en' : 'tr';
  repaint();
}
$('menuLang').onclick = () => switchMenu(menuLang() === 'tr' ? 'en' : 'tr');
switchMenu(localStorage.getItem(LANG) === 'tr' ? 'tr' : 'en');
export const me = await open();
