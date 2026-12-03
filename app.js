'use strict';

/* =========================================================
   Rozpočet – osobní rozpočet v telefonu
   Data jsou uložená jen v tomto zařízení (localStorage).
   ========================================================= */

const APP_VERSION = '1.38.0';   // při změně uprav i sw.js a ?v= v index.html
const KEY = 'rozpocet.v1';

/* Stavový řádek je ve stylu „default“ (ne black-translucent): iOS 26 jinak v aplikaci na ploše
   zkrátí stránku a pod ní nechá pruh, do kterého se nedá kreslit (WebKit 301108). Takhle stránka
   sahá až k fyzickému spodnímu okraji a lišta může sedět níž. */

const TYPES = ['Proměnlivé', 'Fixní', 'Zábava', 'Rezerva', 'Spoření'];
const TYPE_HINT = {
  'Proměnlivé': 'běžné útraty, které se mění měsíc od měsíce',
  'Fixní': 'pevná částka (předplatné, lekce)',
  'Zábava': 'koníčky, měsíční strop',
  'Rezerva': 'dárky, léky, nečekané',
  'Spoření': 'peníze stranou – výdaj v této kategorii se připíše na spořicí účet',
};
const DAY_MS = 86400000;

/* ---------- helpers ---------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const todayISO = () => iso(new Date());
const dayBefore = d => { const x = parseISO(d); x.setDate(x.getDate() - 1); return iso(x); };
const kc = n => Math.round(n).toLocaleString('cs-CZ') + ' Kč';
const kcx = n => n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 }) + ' Kč';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dayTxt = (dl, pre = 'dnes') => dl < 0 ? `<span class="bad">${pre} přes o ${kc(-dl)}</span>` : `${pre} ${dl === null ? '' : kc(dl)}`;
const PALETTE = ['#0d9488', '#b45309', '#7c3aed', '#be185d', '#1d4ed8', '#15803d', '#a16207', '#475569', '#c2410c', '#0e7490'];
const colorOf = c => { if (!c) return '#888'; if (c.color) return c.color; let h = 0; for (const ch of c.id + c.name) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
const badge = (c, cls = '') => `<span class="badge ${cls}" style="--c:${colorOf(c)}">${esc((c?.name || '?').trim().charAt(0).toUpperCase())}</span>`;
const round50 = n => Math.max(0, Math.ceil(n / 50) * 50);
const dayDiff = (a, b) => Math.round((parseISO(b) - parseISO(a)) / DAY_MS);
const DOW = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];
const fmtDate = s => { const d = parseISO(s); return `${d.getDate()}. ${d.getMonth() + 1}.`; };
const fmtDay = s => {
  if (s === todayISO()) return 'Dnes';
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (s === iso(y)) return 'Včera';
  const d = parseISO(s); return `${DOW[d.getDay()]} ${d.getDate()}. ${d.getMonth() + 1}.`;
};

/* ---------- měny a kurzy ---------- */
// Kurzy: kolik jednotek měny dostanu za 1 Kč. Ukládají se pro offline použití.
const RKEY = 'rozpocet.rates';
let RATES = (() => { try { return JSON.parse(localStorage.getItem(RKEY)); } catch { return null; } })();
const COMMON_CUR = ['CZK', 'EUR', 'USD', 'GBP', 'PLN', 'HUF', 'CHF', 'HRK', 'JPY'].filter(c => c !== 'HRK');
const CUR_ALIAS = { '€': 'EUR', 'eur': 'EUR', 'euro': 'EUR', 'eura': 'EUR', '$': 'USD', 'usd': 'USD', 'dolar': 'USD', 'dolarů': 'USD', '£': 'GBP', 'gbp': 'GBP',
  'zł': 'PLN', 'zl': 'PLN', 'pln': 'PLN', 'ft': 'HUF', 'huf': 'HUF', '¥': 'JPY', 'kč': 'CZK', 'kc': 'CZK', 'czk': 'CZK', ',-': 'CZK' };
const curName = (() => { try { const d = new Intl.DisplayNames(['cs'], { type: 'currency' }); return c => { try { return d.of(c); } catch { return c; } }; } catch { return c => c; } })();
const RATE_SOURCES = [
  async () => { const j = await (await fetch('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/czk.json')).json(); return { date: j.date, r: upKeys(j.czk) }; },
  async () => { const j = await (await fetch('https://latest.currency-api.pages.dev/v1/currencies/czk.json')).json(); return { date: j.date, r: upKeys(j.czk) }; },
  async () => { const j = await (await fetch('https://api.frankfurter.dev/v1/latest?base=CZK')).json(); return { date: j.date, r: j.rates }; },
];
function upKeys(o) { const r = {}; for (const [k, v] of Object.entries(o)) if (/^[a-z]{3}$/.test(k) && v > 0) r[k.toUpperCase()] = v; return r; }
let ratesPromise = null;
function fetchRates(force = false) {
  if (!force && RATES && Date.now() - RATES.fetched < 3600e3) return Promise.resolve(RATES);   // čerstvé = mladší než hodina
  if (ratesPromise) return ratesPromise;
  ratesPromise = (async () => {
    for (const src of RATE_SOURCES) {
      try { const x = await src(); if (x.r?.EUR) { RATES = { ...x, fetched: Date.now() }; localStorage.setItem(RKEY, JSON.stringify(RATES)); return RATES; } } catch {}
    }
    return RATES;   // offline → poslední známé kurzy
  })().finally(() => { ratesPromise = null; });
  return ratesPromise;
}
/* Převod do Kč. Vrací { czk, orig } nebo null, když kurz neznáme. */
function toCZK(amount, cur) {
  if (!cur || cur === 'CZK') return { czk: amount, orig: null };
  const r = RATES?.r?.[cur];
  if (!r) return null;
  return { czk: Math.round(amount / r * 100) / 100, orig: { amount, cur, rate: Math.round(1 / r * 10000) / 10000, rateDate: RATES.date } };
}
/* Přečte text typu „21,78 EUR“, „€15“, „1 500“ → { amount, cur } */
function parseMoney(str, defCur = 'CZK') {
  let t = String(str ?? '').trim().toLowerCase().replace(/(\d)[\s\u00a0]+(?=\d)/g, '$1');
  const m = t.match(/\d+(?:[.,]\d+)?/);
  if (!m) return null;
  const amount = parseFloat(m[0].replace(',', '.'));
  const rest = (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length)).trim();
  let cur = defCur;
  if (rest) {
    cur = CUR_ALIAS[rest] || (/^[a-z]{3}$/.test(rest) ? rest.toUpperCase() : null);
    if (!cur) return null;
  }
  return { amount, cur };
}
/* Text/částka + měna → Kč (dotáhne kurz, když chybí). */
async function moneyToCZK(str, defCur = 'CZK') {
  const p = parseMoney(str, defCur);
  if (!p || !(p.amount >= 0)) { toast('Nerozumím částce'); return null; }
  if (p.cur !== 'CZK') await fetchRates(!RATES?.r?.[p.cur]);
  const r = toCZK(p.amount, p.cur);
  if (!r) { toast(RATES ? `Neznámá měna ${esc(p.cur)}` : 'Kurz se nepodařilo načíst – jsi online?'); return null; }
  return r;
}
const origTxt = o => o ? `${o.amount.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} ${o.cur}` : '';
const curSelect = (name, sel = 'CZK') => `<select name="${name}" class="cur-sel">${[...new Set([sel, ...COMMON_CUR, ...Object.keys(RATES?.r || {}).sort()])].map(c => `<option ${c === sel ? 'selected' : ''}>${c}</option>`).join('')}</select>`;
const moneyField = (label, name, amount, cur = 'CZK', req = true) => `<label>${label}<span class="money"><input name="${name}" inputmode="decimal" value="${amount ?? ''}" ${req ? 'required' : ''}>${curSelect(name + 'Cur', cur)}</span></label>`;
const readField = (fd, name) => moneyToCZK(fd.get(name), fd.get(name + 'Cur') || 'CZK');
fetchRates();

/* ---------- state ---------- */
function defaults() {
  const c = (name, type, plan, note = '') => ({ id: uid(), name, type, plan, note, archived: false });
  return {
    version: 1,
    settings: { startDay: 1, autoMonths: 3, planMode: 'manual', lastAutoPeriod: null, cur: 'CZK' },
    incomes: [{ id: uid(), name: 'Výplata', amount: 20000 }],
    extraIncomes: [],
    periodIncomes: {},
    account: { balance: null, setAt: 0, setDate: null, endDate: null },
    expected: [],
    categories: [
      c('Jídlo', 'Proměnlivé', 5000),
      c('Doprava a drobnosti', 'Proměnlivé', 600),
      c('Zábava', 'Zábava', 1000),
      c('Předplatné', 'Fixní', 500),
      c('Rezerva', 'Rezerva', 2500),
      c('Spoření', 'Spoření', 10400),
    ],
    expenses: [],
  };
}

let S = load();
function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return migrate(JSON.parse(raw));
  } catch (e) { console.error(e); }
  return migrate(defaults());
}
function migrate(s) {
  if (s.settings && s.settings.wv !== 2) { for (const c of s.categories || []) if (c.type !== 'Fixní') c.w = c.plan; s.settings.wv = 2; }
  const d = defaults();
  s.settings = { ...d.settings, ...(s.settings || {}) };
  s.incomes ||= []; s.extraIncomes ||= []; s.categories ||= []; s.expenses ||= [];
  s.periodIncomes ||= {};
  s.account ||= { balance: null, setAt: 0, setDate: null, endDate: null };  // stav účtu
  s.expected ||= [];
  s.recurring ||= [];
  // každá kategorie má vlastní barvu (dřív se počítala z názvu a mohla se opakovat → koláč nešel číst)
  { const used = new Set();
    for (const c of s.categories) { if (c.color === '#0f766e') c.color = '#0d9488'; if (c.color && !c.archived) used.add(c.color); }
    for (const c of s.categories.filter(c => !c.color && !c.archived)) {
      const h = colorOf(c);
      c.color = !used.has(h) ? h : PALETTE.find(col => !used.has(col)) || h;
      used.add(c.color);
    } }   // předplatné a pravidelné platby: { id, name, amount, orig?, every, day, next, catId }
  s.fxCash ||= {};     // hotovost v cizí měně: { EUR: { balance, setAt, setDate } }
  s.cash ||= { balance: null, setAt: 0, setDate: null };      // hotovost
  s.savings ||= { balance: null, setAt: 0, setDate: null };   // spořicí účet
  s.transfers ||= [];      // přesuny mezi účty: { id, from, to, amount, date, ts }
  s.snapshots ||= [];
  s.deleted ||= {};      // denní stav účtů pro graf: { date, main, cash, savings }        // očekávané výdaje: { id, desc, amount, date, catId }   // ruční příjem pro konkrétní období: { '2026-12-01': 18500 }
  return s;
}
function save() {
  syncRecurring(); snapshot(); track();
  localStorage.setItem(KEY, JSON.stringify(S));
  scheduleSync();
}

/* ---------- sledování změn (kvůli slučování zálohy z více zařízení) ----------
   Každá upravená položka dostane čas změny `u`, smazané položky se pamatují v S.deleted,
   aby se při sloučení se zálohou znovu neobjevily. */
const COLLS = ['expenses', 'extraIncomes', 'expected', 'transfers', 'categories', 'incomes', 'recurring'];
let seen = null;   // id → JSON položky při posledním uložení
const itemSig = x => { const { u, ...rest } = x; return JSON.stringify(rest); };
function track() {
  const now = Date.now();
  S.deleted ||= {};
  const cur = new Map();
  for (const k of COLLS) for (const x of S[k] || []) {
    const sig = itemSig(x);
    cur.set(x.id, sig);
    if (seen && seen.get(x.id) !== sig) x.u = now;     // nová nebo upravená
    delete S.deleted[x.id];                             // vrácené „Zpět“
  }
  if (seen) for (const id of seen.keys()) if (!cur.has(id)) S.deleted[id] = now;   // smazané
  seen = cur;
  S.updatedAt = now;
}
function resetSeen() { seen = new Map(COLLS.flatMap(k => (S[k] || []).map(x => [x.id, itemSig(x)]))); }

/* Sloučí zálohu `r` do lokálních dat `l`. Novější úprava vyhrává, smazané zůstávají smazané. */
function mergeState(l, r) {
  r = migrate(r);
  const del = { ...(r.deleted || {}), ...(l.deleted || {}) };
  for (const [id, t] of Object.entries(r.deleted || {})) del[id] = Math.max(t, del[id] || 0);
  for (const k of COLLS) {
    const m = new Map();
    for (const x of r[k] || []) m.set(x.id, x);
    for (const x of l[k] || []) { const o = m.get(x.id); if (!o || (x.u || 0) >= (o.u || 0)) m.set(x.id, x); }
    l[k] = [...m.values()].filter(x => !(del[x.id] && del[x.id] >= (x.u || 0)));
  }
  l.deleted = del;
  // nastavení a stavy účtů: vyhrává novější zařízení
  if ((r.updatedAt || 0) > (l.updatedAt || 0)) for (const k of ['settings', 'account', 'cash', 'savings', 'periodIncomes', 'fxCash']) if (r[k] !== undefined) l[k] = r[k];
  const snaps = new Map((r.snapshots || []).map(x => [x.date, x]));
  for (const x of l.snapshots || []) snaps.set(x.date, x);
  l.snapshots = [...snaps.values()].sort((a, b) => a.date.localeCompare(b.date));
  l.updatedAt = Math.max(l.updatedAt || 0, r.updatedAt || 0);
  return l;
}

/* ---------- automatická záloha do soukromého GitHub repozitáře ---------- */
const SYNC_KEY = 'rozpocet.sync';
const SYNC_FILE = 'rozpocet.json';
let SYNC = (() => { try { return JSON.parse(localStorage.getItem(SYNC_KEY)); } catch { return null; } })();
const syncOn = () => !!(SYNC?.repo && SYNC?.token);
const saveSync = () => localStorage.setItem(SYNC_KEY, JSON.stringify(SYNC));
const b64enc = str => { const b = new TextEncoder().encode(str); let bin = ''; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(bin); };
const b64dec = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0)));
async function ghFile(method, body, cfg = SYNC) {
  return fetch(`https://api.github.com/repos/${cfg.repo}/contents/${SYNC_FILE}`, {
    method, cache: 'no-store',
    headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}
async function pullRemote(cfg = SYNC) {
  const r = await ghFile('GET', null, cfg);
  if (r.status === 404) return { data: null, sha: null };
  if (r.status === 401 || r.status === 403) throw new Error('Token nemá přístup k repozitáři');
  if (!r.ok) throw new Error('GitHub odpověděl ' + r.status);
  const j = await r.json();
  return { data: JSON.parse(b64dec(j.content)), sha: j.sha };
}
let syncTimer = null, syncing = null, syncAgain = false;
function scheduleSync(delay = 2500) {
  if (!syncOn()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay);
}
async function syncNow() {
  if (!syncOn()) return;
  if (syncing) { syncAgain = true; return syncing; }
  clearTimeout(syncTimer);
  syncing = (async () => {
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const { data, sha } = await pullRemote();
        const before = JSON.stringify(S);
        if (data) { mergeState(S, data); resetSeen(); }
        const changedLocal = JSON.stringify(S) !== before;
        if (changedLocal) { localStorage.setItem(KEY, JSON.stringify(S)); if (!sheet().open) render(); }
        if (data && JSON.stringify(S) === JSON.stringify(migrate(data))) { SYNC.sha = sha; break; }   // záloha už je aktuální
        const r = await ghFile('PUT', { message: `Záloha ${new Date().toLocaleString('cs-CZ')}`, content: b64enc(JSON.stringify(S)), ...(sha ? { sha } : {}) });
        if (r.ok) { SYNC.sha = (await r.json()).content.sha; break; }
        if (r.status !== 409 && r.status !== 422) throw new Error(r.status === 403 || r.status === 401 ? 'Token nemá právo zapisovat' : 'GitHub odpověděl ' + r.status);
      }
      Object.assign(SYNC, { lastSync: Date.now(), lastError: null });
    } catch (e) {
      SYNC.lastError = navigator.onLine ? String(e.message || e) : 'offline – zálohuje se, až budeš online';
    } finally {
      saveSync(); syncing = null;
      updateSyncBadge();
      if (syncAgain) { syncAgain = false; scheduleSync(500); }
    }
  })();
  return syncing;
}
function syncStatusText() {
  if (!syncOn()) return { cls: 'warn', t: 'Data jsou jen v tomto telefonu. Zapni zálohu v Nastavení.' };
  if (SYNC.lastError) return { cls: 'bad', t: 'Záloha selhala: ' + SYNC.lastError };
  if (!SYNC.lastSync) return { cls: 'muted', t: 'Zálohuji…' };
  const min = Math.round((Date.now() - SYNC.lastSync) / 60000);
  return { cls: 'good', t: `Zálohováno ${min < 1 ? 'právě teď' : min < 60 ? `před ${min} min` : new Date(SYNC.lastSync).toLocaleString('cs-CZ')}` };
}
function updateSyncBadge() { const el = $('#sync-status'); if (el) { const st = syncStatusText(); el.className = 'small ' + st.cls; el.textContent = st.t; } }
window.addEventListener('online', () => scheduleSync(500));
function snapshot() {
  if (typeof balanceOf !== 'function') return;
  const v = { date: todayISO(), main: balanceOf('main'), cash: balanceOf('cash'), savings: balanceOf('savings') };
  if (v.main == null && v.cash == null && v.savings == null) return;
  const last = S.snapshots.at(-1);
  if (last && last.date === v.date) Object.assign(last, v); else S.snapshots.push(v);
}
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

const cat = id => S.categories.find(c => c.id === id);
const activeCats = () => S.categories.filter(c => !c.archived);

/* ---------- periods (rozpočtové období od výplaty) ---------- */
function clampDay(y, m, d) { return Math.min(d, new Date(y, m + 1, 0).getDate()); }
function period(offset = 0) {
  const sd = S.settings.startDay;
  const now = new Date();
  let y = now.getFullYear(), m = now.getMonth();
  if (now.getDate() < clampDay(y, m, sd)) m--;
  const mk = mm => { const b = new Date(y, mm, 1); return new Date(b.getFullYear(), b.getMonth(), clampDay(b.getFullYear(), b.getMonth(), sd)); };
  const start = mk(m + offset);
  const next = mk(m + offset + 1);
  const end = new Date(next.getFullYear(), next.getMonth(), next.getDate() - 1);   // ne −24 h: přechod na letní čas
  const s = iso(start), e = iso(end);
  const label = sd === 1
    ? start.toLocaleDateString('cs-CZ', { month: 'long', year: 'numeric' })
    : `${fmtDate(s)} – ${fmtDate(e)}`;
  return { start: s, end: e, key: s, label, days: dayDiff(s, e) + 1, offset };
}
const inPeriod = (p, date) => date >= p.start && date <= p.end;
const expensesIn = p => S.expenses.filter(x => inPeriod(p, x.date));

const recurringIncome = () => S.incomes.reduce((a, i) => a + (+i.amount || 0), 0);
function periodIncome(p) {
  const manual = S.periodIncomes?.[p.key];
  const base = manual ?? recurringIncome();
  const extra = S.extraIncomes.filter(i => inPeriod(p, i.date) && i.src !== 'fx').reduce((a, i) => a + i.amount, 0);
  return { base, extra, total: base + extra, manual: manual != null };
}

function stats(p) {
  const ex = expensesIn(p);
  const byCat = {};
  for (const x of ex) byCat[x.catId] = (byCat[x.catId] || 0) + x.amount;
  const today = todayISO();
  let daysLeft, elapsedFrac;
  if (today < p.start) { daysLeft = p.days; elapsedFrac = 0; }
  else if (today > p.end) { daysLeft = 0; elapsedFrac = 1; }
  else { daysLeft = dayDiff(today, p.end) + 1; elapsedFrac = (dayDiff(p.start, today) + 1) / p.days; }
  const spent = ex.reduce((a, x) => a + x.amount, 0);
  // očekávané výdaje, které připadnou na toto období (bez data = aktuální období)
  const expByCat = {};
  for (const x of S.expected) if (x.date ? inPeriod(p, x.date) : p.offset === 0) expByCat[x.catId] = (expByCat[x.catId] || 0) + expAmount(x);
  const expected = Object.values(expByCat).reduce((a, v) => a + v, 0);
  return { ex, byCat, spent, daysLeft, elapsedFrac, expByCat, expected, cur: p.offset === 0 };
}

/* ---------- účty: běžný účet, hotovost, spořicí účet ---------- */
const ACC_NAMES = { main: 'Běžný účet', cash: 'Hotovost', savings: 'Spořicí účet' };
const accObj = k => k === 'main' ? S.account : S[k];
const isSaving = x => cat(x.catId)?.type === 'Spoření';
/* Do kdy musí peníze vystačit: ruční datum, nebo (když není / už prošlo) do dne před další výplatou. */
const payEnd = () => dayBefore(period(1).start);
const effEnd = a => a.endDate && a.endDate >= todayISO() ? a.endDate : payEnd();
/* Výplaty, které přišly od zadání stavu účtu (v den začátku období), když je zapnuté automatické připsání. */
function paydayCredits(a) {
  if (S.settings.payIn === false || !a.setDate) return 0;
  let t = 0;
  for (let o = 0; o > -24; o--) { const p = period(o); if (p.start <= a.setDate) break; t += periodIncome(p).base; }
  return t;
}
function balanceOf(k) {
  const a = accObj(k);
  if (!a || a.balance == null) return null;
  const after = x => (x.ts || 0) > a.setAt && x.date >= a.setDate;
  let b = a.balance;
  for (const x of S.expenses) if (after(x)) {
    if ((x.src || 'main') === k) b -= x.amount;            // zaplaceno z tohoto účtu
    if (k === 'savings' && isSaving(x)) b += x.amount;     // výdaj v kategorii Spoření = převod na spořák
  }
  for (const i of S.extraIncomes) if (after(i) && (i.src || 'main') === k) b += i.amount;   // mimořádný příjem na tento účet
  if (k === 'main') b += paydayCredits(a);
  for (const t of S.transfers) if (after(t)) { if (t.from === k) b -= t.amount; if (t.to === k) b += t.amount; }
  return b;
}
/* Hotovost v cizí měně (v té měně): stav − rozměněno − zaplaceno touto hotovostí. */
function fxBalance(cur) {
  const a = S.fxCash[cur]; if (!a) return null;
  const after = x => (x.ts || 0) > a.setAt && x.date >= a.setDate;
  let b = a.balance;
  for (const t of S.transfers) if (after(t) && t.from === 'fx:' + cur) b -= t.fxAmount;
  for (const x of S.expenses) if (after(x) && x.src === 'fx' && x.orig?.cur === cur) b -= x.orig.amount;
  for (const i of S.extraIncomes) if (after(i) && i.src === 'fx' && i.orig?.cur === cur) b += i.orig.amount;
  return Math.round(b * 100) / 100;
}
const fxTxt = (v, cur) => v.toLocaleString('cs-CZ', { maximumFractionDigits: 2 }) + ' ' + cur;
function setBalance(k, v) {
  Object.assign(accObj(k), v == null ? { balance: null } : { balance: v, setAt: Date.now(), setDate: todayISO() });
}

/* očekávaný výdaj v cizí měně se přepočítává vždy aktuálním kurzem */
const expAmount = x => (x.orig && toCZK(x.orig.amount, x.orig.cur)?.czk) || x.amount;

/* ---------- stav účtu: kolik mám, na kolik dní, co mě ještě čeká ---------- */
function accountStatus() {
  const a = S.account;
  if (!a || a.balance == null) return null;
  const endDate = effEnd(a), autoEnd = endDate !== a.endDate;
  const today = todayISO();
  const after = x => (x.ts || 0) > a.setAt && x.date >= a.setDate;   // jen to, co přibylo po zadání stavu
  const exAfter = S.expenses.filter(after);
  const main = balanceOf('main'), cash = balanceOf('cash') || 0;
  const current = main + cash;                                          // utratit můžu z účtu i z hotovosti
  const expected = S.expected.filter(x => !x.date || x.date <= endDate).reduce((s, x) => s + expAmount(x), 0);   // jen to, co přijde před koncem
  const free = current - expected;
  const ended = false;
  const daysLeft = dayDiff(today, endDate) + 1;
  const spentToday = exAfter.filter(x => x.date === today && !x.fromExpected && !isSaving(x)).reduce((s, x) => s + x.amount, 0);
  const perDay = daysLeft ? free / daysLeft : free;
  const todayLeft = daysLeft ? (free + spentToday) / daysLeft - spentToday : free;
  return { main, cash, savings: balanceOf('savings'), current, expected, free, daysLeft, perDay, todayLeft, spentToday, ended, endDate, autoEnd };
}

/* Kolik můžeš dnes utratit v kategorii (pro Proměnlivé: zbytek / zbývající dny). */
/* Na kolik dní se denní limity počítají: do konce období, nebo dřív, pokud peníze z účtu musí vystačit jen
   do dřívějšího data (např. výplaty). Když musí vystačit déle než do konce období, plán ze stavu účtu už na toto
   období dal jen poměrnou část, takže dělit zbývajícími dny období vychází stejně. */
function horizonDays(st) {
  if (!st.cur) return st.daysLeft;
  const acc = accountStatus();
  return acc && !acc.ended && acc.daysLeft < st.daysLeft ? acc.daysLeft : st.daysLeft;
}
/* Jak se kategorie utrácí v čase: day = denní příděl, week = týdenní příděl, once = jen strop na období. */
const SPREAD = { day: 'Každý den', week: 'Každý týden', once: 'Kdykoli' };
const SPREAD_HINT = { day: 'denní příděl – např. jídlo, doprava', week: 'týdenní příděl – např. velký nákup jednou týdně', once: 'jen strop na celé období – např. kartičky, oblečení, dárky' };
const spreadOf = c => c?.spread || (c?.type === 'Proměnlivé' ? 'day' : 'once');
/* Týdenní příděl: zbytek rozložený na zbývající týdny (od pondělí), minus co už tento týden padlo. */
function weekLeft(c, st) {
  if (spreadOf(c) !== 'week') return null;
  const days = horizonDays(st); if (!days) return null;
  const left = c.plan - (st.byCat[c.id] || 0) - (st.expByCat?.[c.id] || 0);
  const t = parseISO(todayISO()); const mon = new Date(t); mon.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  const from = iso(mon);
  const spentWeek = st.ex.filter(x => x.catId === c.id && x.date >= from).reduce((a, x) => a + x.amount, 0);
  const D = days + dayDiff(from, todayISO());
  return (left + spentWeek) * Math.min(1, 7 / Math.max(1, D)) - spentWeek;
}
/* Text pod kategorií: dnes / tento týden / zbývá. */
function allowTxt(c, st, left) {
  const d = dailyLeft(c, st); if (d !== null) return dayTxt(d);
  const w = weekLeft(c, st); if (w !== null) return w < 0 ? `<span class="bad">týden přes o ${kc(-w)}</span>` : `týden ${kc(w)}`;
  return left < 0 ? `<span class="bad">přes o ${kc(-left)}</span>` : `zbývá ${kc(left)}`;
}
function dailyLeft(c, st) {
  const left = c.plan - (st.byCat[c.id] || 0) - (st.expByCat?.[c.id] || 0);   // počítá i s očekávanými výdaji
  const days = horizonDays(st);
  if (spreadOf(c) !== 'day' || !days) return null;
  const today = todayISO();
  const spentToday = st.ex.filter(x => x.catId === c.id && x.date === today).reduce((a, x) => a + x.amount, 0);
  // limit na dnešek = (zbytek + co jsem dnes už utratil) / zbývající dny − dnešní útrata
  return (left + spentToday) / days - spentToday;
}

/* ---------- přeplánování podle stavu účtu ----------
   Peníze na účtu + v hotovosti musí pokrýt zbytek měsíce:
   fixní platby a očekávané výdaje zůstávají rezervované, proměnlivé kategorie (Proměnlivé, Zábava,
   Rezerva) se poměrně zmenší, když peníze nestačí, a spoření dostane, co zbude. */
function replanFromAccount(lock = null) {
  const acc = accountStatus();
  if (!acc || acc.ended) return null;
  const p = period(0), st = stats(p);
  const cats = activeCats();
  const used = c => (st.byCat[c.id] || 0) + (st.expByCat[c.id] || 0);
  const rem = c => Math.max(0, c.plan - used(c));
  const fixed = cats.filter(c => c.type === 'Fixní');
  let dist = cats.filter(c => c.type !== 'Fixní');            // tyto si dělí peníze v tvém poměru
  // pokud peníze musí vydržet déle než do konce měsíce, na tento měsíc připadne jen poměrná část
  const share = st.daysLeft && acc.daysLeft > st.daysLeft ? st.daysLeft / acc.daysLeft : 1;
  const expAll = Object.values(st.expByCat).reduce((a, v) => a + v, 0);
  let pool = (acc.current - expAll - fixed.reduce((a, c) => a + rem(c), 0)) * share;
  const short = pool < 0 ? -pool : 0;
  pool = Math.max(0, pool);
  const old = cats.map(c => [c.id, c.plan]);
  const setRem = (c, r) => { c.plan = Math.max(0, Math.round((used(c) + r) / 10) * 10); };
  // ručně posunutá kategorie zůstane, jak ji nastavíš; ostatní se dorovnají
  if (lock) {
    const c = cat(lock);
    if (c && c.type !== 'Fixní') { const r = Math.min(pool, rem(c)); setRem(c, r); pool -= r; dist = dist.filter(x => x.id !== c.id); }
  }
  // Tvůj poměr platí pro celé částky kategorií (tak, jak je vidíš v rozdělení), ne pro zbytky po útratě.
  // Kategorie nikdy nedostane méně, než kolik už je utracené + co v ní čeká k zaplacení.
  const w = c => Math.max(0, c.w ?? c.plan);
  const fb = restTarget() || dist.find(x => x.type === 'Spoření');
  let budget = pool + dist.reduce((a, c) => a + used(c), 0), free = dist.slice();
  for (let guard = 0; guard < 20 && free.length; guard++) {
    const W = free.reduce((a, c) => a + w(c), 0);
    const share = c => W ? budget * w(c) / W : (fb && c.id === fb.id ? budget : 0);
    const under = free.filter(c => share(c) < used(c));
    if (!under.length) { free.forEach(c => { c.plan = Math.max(0, Math.round(share(c) / 10) * 10); }); break; }
    under.forEach(c => { setRem(c, 0); budget -= used(c); });
    free = free.filter(c => !under.includes(c));
  }
  for (const c of cats) c.plan = Math.max(c.plan, expMin(c, st));   // zaokrouhlení nesmí spadnout pod očekávané výdaje
  save();
  const changed = old.filter(([id, v]) => cat(id).plan !== v).length;
  if (changed) labelPlan(recordPlan('', S.categories.map(c => { const o = old.find(([id]) => id === c.id); return [c.id, o ? o[1] : c.plan, c.w ?? null]; })), 'Přepočet podle stavu účtu');
  return { old, changed, short };
}

/* Tvůj poměr mezi kategoriemi (bez fixních). Pamatuje si ho každá ruční úprava částky;
   plánování ze stavu účtu pak peníze rozdělí přesně v tomto poměru. */
function captureWeights() {
  for (const c of activeCats()) {
    if (c.type === 'Fixní') { delete c.w; continue; }
    c.w = c.plan;
  }
}
/* Minimum kategorie = její očekávané výdaje v tomto období (zaplacené i nezaplacené). */
function expMin(c, st = stats(period(0))) {
  const paid = st.ex.filter(x => x.catId === c.id && x.fromExpected).reduce((a, x) => a + x.amount, 0);
  const v = (st.expByCat[c.id] || 0) + paid;
  return v > 0 ? Math.ceil(v / 10) * 10 : 0;
}
const restMsg = c => `${c.name} dostává, co zbyde – přímo snížit nejde. Přidej jiné kategorii a rozdíl se vezme odsud.`;
const minMsg = c => `${c.name}: míň než ${kc(expMin(c))} nejde – tolik v ní dělají očekávané výdaje.`;
/* Ruční nastavení částky kategorie. Se zadaným stavem účtu se ostatní kategorie poměrně dorovnají. */
/* Kategorie, která dostává, co zbyde z příjmu (výchozí: spoření). null = nechat nerozdělené. */
function restTarget() {
  const id = S.settings.restTo;
  if (id === 'none') return null;
  const c = id && cat(id);
  return c && !c.archived ? c : activeCats().find(x => x.type === 'Spoření') || null;
}
/* Bez stavu účtu: zbytková kategorie = příjem − ostatní kategorie. */
function absorbRest() {
  const acc = accountStatus();
  if (acc && !acc.ended) return;
  const t = restTarget(); if (!t) return;
  const others = activeCats().filter(c => c.id !== t.id).reduce((a, c) => a + c.plan, 0);
  t.plan = Math.max(expMin(t), Math.round((periodIncome(period(0)).total - others) / 10) * 10);
}
/* Rozpočet kategorie nesmí klesnout pod její očekávané výdaje (minimum). Když nový / dražší očekávaný výdaj
   minimum zvedne, kategorie se navýší a rozdíl se vezme stejně jako při ruční úpravě: z kategorie „Co zbyde, jde do“
   (bez stavu účtu se dopočítá z příjmu); když tam nestačí, přeplánuje se podle stavu účtu.
   Volá se při každém vykreslení, takže platí pro přidání, úpravu, zaplacení i pravidelné platby. */
function enforceMins() {
  const st = stats(period(0)), acc = accountStatus(), accMode = acc && !acc.ended, t = restTarget();
  const raised = [];
  let replan = false;
  for (const c of activeCats()) {
    const mn = expMin(c, st);
    if (c.plan >= mn) continue;
    const diff = mn - c.plan;
    c.plan = mn; raised.push(c);
    if (!accMode || (t && t.id === c.id)) continue;
    if (!t) { replan = true; continue; }
    const take = Math.max(0, Math.min(diff, t.plan - expMin(t, st)));
    t.plan -= take;
    if (take < diff) replan = true;
  }
  if (!raised.length) return null;
  if (!accMode) absorbRest(); else if (replan) replanFromAccount();
  save();
  const via = t && !raised.includes(t) ? ` · ${esc(t.name)} ${kc(t.plan)}` : '';
  return `Očekávané výdaje: ${raised.map(c => `${esc(c.name)} navýšeno na ${kc(c.plan)}`).join(', ')}${via}`;
}
/* zpráva počká, až zmizí jiný toast (např. „Zaplaceno … Zpět“), ať ho nepřepíše */
function toastWhenFree(msg) {
  if ($('#toast').classList.contains('show')) return setTimeout(() => toastWhenFree(msg), 600);
  toast(msg);
}
function setPlanManually(c, v) {
  const old = c.plan;
  if (restTarget()?.id === c.id && v < old) { setTimeout(() => toast(restMsg(c)), 0); return null; }
  const mn = expMin(c);
  if (v < mn) { v = mn; setTimeout(() => toast(minMsg(c)), 0); }
  c.plan = Math.max(0, v);
  const acc = accountStatus(), t = restTarget();
  let r = null;
  if (t && t.id !== c.id) {
    // rozdíl jde z / do kategorie „Co zbyde, jde do“
    if (acc && !acc.ended) { const tb = t.plan; t.plan = Math.max(expMin(t), t.plan - (c.plan - old)); r = { changed: t.plan !== tb ? 1 : 0, via: t }; }
    else absorbRest();
  } else if (acc && !acc.ended) r = replanFromAccount(c.type === 'Fixní' ? null : c.id);
  captureWeights(); save();
  return r;
}
/* ---------- historie změn rozpočtu (Vrátit) ---------- */
const HKEY = 'rozpocet.planUndo';
let planHist = (() => { try { return JSON.parse(localStorage.getItem(HKEY)) || []; } catch { return []; } })();
let histMuted = false;
const saveHist = () => { planHist = planHist.slice(-30); try { localStorage.setItem(HKEY, JSON.stringify(planHist)); } catch {} };
/* Zapamatuje stav PŘED změnou; popisek se doplní po změně. */
function recordPlan(label = 'Změna rozpočtu', snap = null) {
  if (histMuted) return null;
  const e = { at: Date.now(), label, restTo: S.settings.restTo ?? null, cats: snap || S.categories.map(c => [c.id, c.plan, c.w ?? null]) };
  planHist.push(e); saveHist(); return e;
}
function labelPlan(e, label) { if (e) { e.label = label; e.at = Date.now(); saveHist(); } }
function undoPlan() {
  const e = planHist.pop(); saveHist();
  if (!e) return toast('Není co vrátit');
  for (const [id, plan, w] of e.cats) { const c = cat(id); if (!c) continue; c.plan = plan; if (w == null) delete c.w; else c.w = w; }
  if (e.restTo === null) delete S.settings.restTo; else S.settings.restTo = e.restTo;
  save(); render(); toast('Vráceno: ' + e.label);
}
const hhmm = t => new Date(t).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });
function replanToast(r) {
  if (!r || !r.changed) return;
  toast(r.short ? `Peníze nestačí ani na fixní a očekávané výdaje – chybí ${kc(r.short)}` : r.msg || 'Rozpočet rozdělen podle stavu účtu ve tvém poměru', {
    label: 'Zpět', fn: undoPlan });
}

/* ---------- automatický plán z historie ---------- */
function suggestPlan() {
  const cur = period(0);
  const N = S.settings.autoMonths;
  const winStart = period(-N).start;
  // okno = posledních N období + aktuální až po dnešek
  const ex = S.expenses.filter(x => x.date >= winStart && x.date <= todayISO());
  const cats = activeCats();
  const inc = periodIncome(cur).total;
  if (!ex.length) return { ok: false, reason: 'Zatím nemáš žádné výdaje za posledních ' + N + ' měsíců.' };

  const dates = ex.map(x => x.date).sort();
  // počítáme jen dny, kdy jsi skutečně zapisoval/a (od prvního do posledního výdaje)
  const span = Math.max(1, dayDiff(dates[0], dates[dates.length - 1]) + 1);
  const scale = cur.days / span;
  const sums = {};
  for (const x of ex) sums[x.catId] = (sums[x.catId] || 0) + x.amount;

  const rows = cats.map(c => {
    const avg = (sums[c.id] || 0) * scale;
    let next;
    if (c.id === restTarget()?.id) next = null;      // „Co zbyde, jde do“ – dopočítá se
    else if (!sums[c.id]) next = c.plan;            // bez historie → necháme, jak je
    else if (c.type === 'Fixní' || c.type === 'Rezerva') next = Math.max(c.plan, round50(avg)); // polštář nesnižujeme
    else next = round50(avg);
    return { c, avg, old: c.plan, next };
  });

  let used = rows.filter(r => r.next !== null).reduce((a, r) => a + r.next, 0);
  let over = used - inc;
  const flex = ['Zábava', 'Rezerva', 'Proměnlivé'];
  // Pokud by historie přesáhla příjem, ořízneme proměnlivé položky (nejdřív zábavu)
  for (const t of flex) {
    if (over <= 0) break;
    for (const r of rows.filter(r => r.c.type === t && r.next > 0)) {
      if (over <= 0) break;
      const cut = Math.min(r.next, Math.ceil(over / 50) * 50);
      r.next -= cut; over -= cut;
    }
  }
  used = rows.filter(r => r.next !== null).reduce((a, r) => a + r.next, 0);
  const savings = rows.filter(r => r.next === null);
  const rest = Math.max(0, inc - used);
  savings.forEach((r, i) => { r.next = i === 0 ? rest : 0; });

  return { ok: true, rows, span, inc, overBy: Math.max(0, used - inc), fewData: span < 14 };
}

function applySuggestion(sg) {
  labelPlan(recordPlan(), 'Plán podle historie');
  for (const r of sg.rows) r.c.plan = r.next;
  absorbRest(); captureWeights();
  S.settings.lastAutoPeriod = period(0).key;
  save();
}

function autoRollover() {
  if (S.settings.planMode !== 'auto') return;
  const key = period(0).key;
  if (S.settings.lastAutoPeriod === key) return;
  const sg = suggestPlan();
  if (sg.ok) { applySuggestion(sg); toast('Nové období – rozpočet přepočítán z historie'); }
  else { S.settings.lastAutoPeriod = key; save(); }
}

/* =========================================================
   UI
   ========================================================= */
let view = 'add';
let viewOffset = 0;      // posun období v Přehledu/Historii
let histFilter = null;
const entry = { amount: '', date: null, src: 'main' };

function show(v) {
  flushSliders();
  if (document.activeElement?.matches?.('input, select, textarea')) document.activeElement.blur();   // uloží rozepsanou částku
  view = v;
  $$('.view').forEach(el => el.classList.toggle('active', el.id === 'view-' + v));
  $$('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  render();
  $('#app').scrollTop = 0;
}
function render() {
  const raised = enforceMins();
  if (raised) toastWhenFree(raised);
  ({ add: renderAdd, overview: renderOverview, history: renderHistory, stats: renderStats, plan: renderPlan })[view]();
}

/* ---------- toast ---------- */
let toastTimer;
function toast(msg, action) {
  const t = $('#toast');
  const host = sheet().open ? sheet() : document.body;     // otevřené okno leží nad vším – toast musí do něj
  if (t.parentNode !== host) host.appendChild(t);
  t.innerHTML = `<span>${msg}</span>` + (action ? `<button type="button">${esc(action.label)}</button>` : '');
  if (action) $('button', t).onclick = () => { action.fn(); t.classList.remove('show'); };
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), action ? 5000 : 2600);
}

/* ---------- ADD ---------- */
function quickPresets() {
  // časté kombinace popis + kategorie za posledních 90 dní → jedno ťuknutí
  const since = iso(new Date(Date.now() - 90 * DAY_MS));
  const groups = new Map();
  for (const x of S.expenses) {
    if (x.date < since || !x.desc || !cat(x.catId) || cat(x.catId).archived) continue;
    const k = x.desc.trim().toLowerCase() + '|' + x.catId;
    const g = groups.get(k) || { desc: x.desc.trim(), catId: x.catId, n: 0, last: x };
    g.n++; if ((x.ts || 0) >= (g.last.ts || 0) && x.date >= g.last.date) g.last = x;
    groups.set(k, g);
  }
  return [...groups.values()].filter(g => g.n >= 2).sort((a, b) => b.n - a.n).slice(0, 8)
    .map(g => ({ desc: g.desc, catId: g.catId, amount: g.last.amount }));
}

function mealName() {
  const h = new Date().getHours() + new Date().getMinutes() / 60;
  if (h < 10.5) return 'Snídaně';
  if (h < 15) return 'Oběd';
  if (h < 17.5) return 'Svačina';
  return 'Večeře';
}
function autoDesc(c) {
  return /jídl|jidl|food|restaur/i.test(c.name) ? mealName() : c.name;
}

function renderAdd() {
  const p = period(0);
  const st = stats(p);
  $('#amount-num').textContent = entry.amount ? entry.amount.replace('.', ',') : '0';
  syncClear();
  const d = entry.date || todayISO();
  const chip = $('#date-chip');
  chip.textContent = d === todayISO() ? 'Dnes' : fmtDay(d);
  chip.classList.toggle('on', d !== todayISO());
  const di = $('#date-input'); di.max = todayISO(); if (document.activeElement !== di) di.value = d;
  const cur = S.settings.cur || 'CZK';
  const cc = $('#cur-chip'); cc.textContent = cur; cc.classList.toggle('on', cur !== 'CZK');
  $('#amount .cur').textContent = cur === 'CZK' ? 'Kč' : cur;
  updateConv();
  const ecur = S.settings.cur || 'CZK';
  if (entry.src === 'fx' && !S.fxCash[ecur]) entry.src = 'main';
  const opts = [['main', 'Z účtu'], ['cash', 'Hotově'], ...(S.fxCash[ecur] && ecur !== 'CZK' ? [['fx', 'Hotově ' + ecur]] : [])];
  const seg = $('#src-seg');
  seg.style.gridTemplateColumns = `repeat(${opts.length}, 1fr)`;
  seg.innerHTML = opts.map(([v, t]) => `<button type="button" role="radio" aria-checked="${entry.src === v}" class="${entry.src === v ? 'on' : ''}" data-src="${v}">${t}</button>`).join('');
  seg.querySelectorAll('[data-src]').forEach(b => b.onclick = () => { entry.src = b.dataset.src; renderAdd(); });

  // dnešní limit pro všechny proměnlivé kategorie dohromady
  const daily = activeCats().map(c => dailyLeft(c, st)).filter(v => v !== null);
  const tl = $('#today-left');
  const acc = accountStatus();
  if (acc && !acc.ended) {
    // stejný základ jako tlačítka kategorií, ale nikdy víc, než dovolí stav účtu
    const sum = daily.length ? Math.min(daily.reduce((a, b) => a + b, 0), acc.todayLeft) : acc.todayLeft;
    tl.innerHTML = (sum < 0 ? `Dnes přes o <b class="bad">${kc(-sum)}</b>` : `Dnes ještě: <b>${kc(sum)}</b>`)
      + `<span class="tl-sub">vystačit do ${fmtDate(acc.endDate)} · ${daysTxt(acc.daysLeft)}</span>`;
  } else if (daily.length) {
    const sum = daily.reduce((a, b) => a + b, 0);
    tl.innerHTML = `Dnes ještě: <b class="${sum < 0 ? 'bad' : ''}">${kc(sum)}</b>`;
  } else tl.textContent = '';

  const food = activeCats().find(c => /jídl|jidl/i.test(c.name));
  $('#desc').placeholder = food ? `Popis (jinak „${mealName()}“ / název kategorie)` : 'Popis (nepovinné)';

  // očekávané výdaje – jedním ťuknutím zaplaceno (když je naťukaná částka, zapíše se ta)
  const today = todayISO();
  const due = [...S.expected].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  $('#due').innerHTML = due.length ? `<div class="due-head small muted">Čeká na zaplacení – ťukni po zaplacení</div><div class="quick">${due.map(x => {
    const cls = !x.date ? '' : x.date < today ? 'late' : x.date === today ? 'today' : '';
    return `<button type="button" class="due-btn ${cls}" data-due="${x.id}"><i class="dot" style="--c:${colorOf(cat(x.catId))}"></i>${esc(x.desc)} <b>${kc(expAmount(x))}</b>${x.date ? `<span class="when">${x.date < today ? 'po splatnosti' : x.date === today ? 'dnes' : fmtDate(x.date)}</span>` : ''}</button>`;
  }).join('')}</div>` : '';
  $$('#due [data-due]').forEach(b => b.onclick = () => {
    if (!parseAmount()) return payExpected(b.dataset.due);
    const m = entryMoney(); if (m) payExpected(b.dataset.due, m);
  });

  // rychlé volby
  const q = quickPresets();
  $('#quick').innerHTML = q.map((x, i) =>
    `<button type="button" data-q="${i}"><i class="dot" style="--c:${colorOf(cat(x.catId))}"></i>${esc(x.desc)} <b>${kcx(x.amount)}</b></button>`).join('');
  $$('#quick button').forEach(b => b.onclick = () => {
    const x = q[+b.dataset.q];
    // pokud je zadaná částka, použij ji místo uložené
    if (!parseAmount()) return addExpense({ czk: x.amount, orig: null }, x.catId, x.desc);
    const m = entryMoney(); if (m) addExpense(m, x.catId, x.desc);
  });

  // kategorie – pevně v pořadí jako v plánu (dlaždice neskáčou podle četnosti použití)
  $('#cat-grid').innerHTML = activeCats().map(c => {
    const spent = st.byCat[c.id] || 0;
    const left = c.plan - spent - (st.expByCat[c.id] || 0);
    const pct = c.plan ? Math.min(100, spent / c.plan * 100) : 0;
    const sub = c.plan ? allowTxt(c, st, left) : '';
    return `<button type="button" class="cat-btn ${left < 0 ? 'over' : ''}" data-cat="${c.id}">
      ${badge(c, 'em')}<span class="nm">${esc(c.name)}</span>
      <span class="lf">${sub}</span><span class="bar" style="width:${pct}%"></span></button>`;
  }).join('') + (() => {
    // mimořádný příjem – stejně jako výdaj: naťukat částku a ťuknout
    const got = S.extraIncomes.filter(i => inPeriod(p, i.date) && i.src !== 'fx').reduce((a, i) => a + i.amount, 0);
    return `<button type="button" class="cat-btn inc-btn" data-income><span class="badge em income">+</span><span class="nm">Příjem</span>
      <span class="lf">${got ? `tento měsíc +${kc(got)}` : 'brigáda, vratka, dárek'}</span></button>`;
  })();
  $('#cat-grid [data-income]').onclick = () => {
    if (!parseAmount()) { const a = $('#amount'); a.classList.remove('shake'); void a.offsetWidth; a.classList.add('shake'); return; }
    const m = entryMoney(); if (m) addIncome(m, $('#desc').value.trim() || 'Příjem');
  };
  $$('#cat-grid .cat-btn[data-cat]').forEach(b => b.onclick = () => {
    const amt = parseAmount();
    if (!amt) { const a = $('#amount'); a.classList.remove('shake'); void a.offsetWidth; a.classList.add('shake'); return; }
    const c = cat(b.dataset.cat);
    const m = entryMoney(); if (!m) return;
    addExpense(m, c.id, $('#desc').value.trim() || autoDesc(c));
  });
}

function parseAmount() { const n = parseFloat((entry.amount || '').replace(',', '.')); return n > 0 ? Math.round(n * 100) / 100 : 0; }

/* ---------- předplatné a pravidelné platby ---------- */
const FREQ = { w: 'týdně', m: 'měsíčně', q: 'čtvrtletně', y: 'ročně' };
const FREQ_M = { m: 1, q: 3, y: 12 };
/* nejbližší nezaplacený termín (čekající očekávaný výdaj), jinak další naplánovaný */
const nextDue = r => S.expected.filter(e => e.recurringId === r.id).map(e => e.date).sort()[0] || r.next;
const perMonth = r => r.every === 'w' ? expAmount(r) * 52 / 12 : expAmount(r) / FREQ_M[r.every];
function nextDate(d, r) {
  const dt = parseISO(d);
  if (r.every === 'w') { dt.setDate(dt.getDate() + 7); return iso(dt); }
  const b = new Date(dt.getFullYear(), dt.getMonth() + FREQ_M[r.every], 1);
  const dim = new Date(b.getFullYear(), b.getMonth() + 1, 0).getDate();
  return iso(new Date(b.getFullYear(), b.getMonth(), Math.min(r.day || dt.getDate(), dim)));
}
/* Každá platba, která spadne do aktuálního období nebo do data „musí vystačit“, se objeví v očekávaných výdajích.
   ID je odvozené z platby a data, takže se na dvou zařízeních nezdvojí a zaplacená se znovu nevytvoří. */
function syncRecurring() {
  if (!S.recurring) return;
  const hz = [period(0).end, S.account?.balance != null ? effEnd(S.account) : (S.account?.endDate || '')].sort().at(-1);
  for (const r of S.recurring) {
    let guard = 0;
    while (r.next && r.next <= hz && guard++ < 60) {
      const id = `r-${r.id}-${r.next}`;
      if (!S.expected.some(e => e.id === id) && !S.deleted?.[id])
        S.expected.push({ id, recurringId: r.id, desc: r.name, amount: r.amount, ...(r.orig ? { orig: { ...r.orig } } : {}), date: r.next, catId: r.catId });
      r.next = nextDate(r.next, r);
    }
  }
}

/* Očekávaný výdaj → zaplacený výdaj. `money` = skutečně zaplacená částka (jinak plánovaná). */
function payExpected(id, money = null) {
  const x = S.expected.find(e => e.id === id);
  if (!x) return;
  const c = cat(x.catId) || activeCats().find(c => c.type === 'Rezerva') || activeCats()[0];
  const planned = { czk: expAmount(x), orig: x.orig ? { ...x.orig, ...toCZK(x.orig.amount, x.orig.cur)?.orig } : null };
  const m = money || planned;
  const e = { id: uid(), amount: m.czk, ...(m.orig ? { orig: m.orig } : {}), catId: c.id, desc: x.desc, date: entry.date || todayISO(), ts: Date.now(), fromExpected: true, ...(x.recurringId ? { recurringId: x.recurringId } : {}),
    ...(entry.src === 'cash' || (entry.src === 'fx' && m.orig) ? { src: entry.src } : {}) };
  S.expenses.push(e); S.expected = S.expected.filter(y => y.id !== x.id);
  entry.amount = ''; entry.date = null; entry.src = 'main';
  save();
  if (navigator.vibrate) navigator.vibrate(15);
  const diff = Math.round(m.czk - planned.czk);
  toast(`Zaplaceno: ${esc(x.desc)} ${m.orig ? origTxt(m.orig) + ' = ' : ''}${kcx(m.czk)} → ${esc(c.name)}${diff ? ` (o ${kc(Math.abs(diff))} ${diff > 0 ? 'víc' : 'míň'} než plán)` : ''}`,
    { label: 'Zpět', fn: () => { S.expenses = S.expenses.filter(y => y.id !== e.id); S.expected.push(x); save(); render(); } });
  render();
}

/* zadaná částka v aktuální měně → Kč (synchronně z uložených kurzů) */
function entryMoney() {
  const cur = S.settings.cur || 'CZK';
  const r = toCZK(parseAmount(), cur);
  if (!r) { toast('Kurz pro ' + cur + ' zatím není načtený – zkus to za chvíli'); fetchRates(true).then(() => renderAdd()); return null; }
  return r;
}
function updateConv() {
  const cur = S.settings.cur || 'CZK', el = $('#conv');
  if (cur === 'CZK') { el.textContent = ''; return; }
  const r = toCZK(parseAmount() || 1, cur);
  el.textContent = !r ? 'načítám kurz…' : parseAmount() ? `≈ ${kcx(r.czk)} · kurz ${r.orig.rate.toLocaleString('cs-CZ')} (${fmtDate(r.orig.rateDate)})` : `1 ${cur} = ${kcx(r.czk)} (${fmtDate(r.orig.rateDate)})`;
}

function addExpense(money, catId, desc) {
  const amount = money.czk;
  const x = { id: uid(), amount, catId, desc, ...(money.orig ? { orig: money.orig } : {}), date: entry.date || todayISO(), ts: Date.now(), ...(entry.src === 'cash' || (entry.src === 'fx' && money.orig) ? { src: entry.src } : {}) };
  S.expenses.push(x); save();
  entry.amount = ''; entry.date = null; entry.src = 'main'; $('#desc').value = '';
  if (navigator.vibrate) navigator.vibrate(15);
  const c = cat(catId);
  const st = stats(period(0));
  const dl = dailyLeft(c, st);
  const acc = accountStatus();
  const info = acc && !acc.ended ? (acc.todayLeft < 0 ? ` · dnes přes o ${kc(-acc.todayLeft)}` : ` · dnes ještě ${kc(acc.todayLeft)}`) : dl !== null ? (dl < 0 ? ` · dnes přes o ${kc(-dl)}` : ` · dnes zbývá ${kc(dl)}`) : (c.plan ? ` · zbývá ${kc(c.plan - (st.byCat[c.id] || 0))}` : '');
  toast(`Uloženo: ${esc(desc)} ${money.orig ? origTxt(money.orig) + ' = ' : ''}${kcx(amount)} → ${esc(c.name)}${info}`, {
    label: 'Zpět', fn: () => { S.expenses = S.expenses.filter(e => e.id !== x.id); save(); render(); },
  });
  render();
}

/* Mimořádný příjem z obrazovky Přidat: připíše se na účet zvolený nahoře (účet / hotovost / cizí hotovost). */
function addIncome(money, desc) {
  const x = { id: uid(), amount: money.czk, desc, ...(money.orig ? { orig: money.orig } : {}), date: entry.date || todayISO(), ts: Date.now(),
    ...(entry.src === 'cash' || (entry.src === 'fx' && money.orig) ? { src: entry.src } : {}) };
  S.extraIncomes.push(x); save();
  entry.amount = ''; entry.date = null; entry.src = 'main'; $('#desc').value = '';
  if (navigator.vibrate) navigator.vibrate(15);
  const where = x.src === 'cash' ? 'hotovost' : x.src === 'fx' ? 'hotovost ' + money.orig.cur : 'účet';
  toast(`Příjem: ${esc(desc)} +${money.orig ? origTxt(money.orig) + ' = ' : ''}${kcx(x.amount)} → ${where}`, {
    label: 'Zpět', fn: () => { S.extraIncomes = S.extraIncomes.filter(e => e.id !== x.id); save(); render(); },
  });
  render();
}

/* ---------- posuvníky ---------- */
const niceMax = v => { const st = v <= 2000 ? 500 : v <= 20000 ? 1000 : 5000; return Math.max(st, Math.ceil(v / st) * st); };
const slStep = max => max > 40000 ? 500 : max > 10000 ? 100 : 50;
function slider(attrs, value, max, min = 0, step = slStep(max)) {
  const v = Math.min(max, Math.max(min, value || 0));
  return `<input type="range" class="slider" ${attrs} min="${min}" max="${max}" step="${step}" value="${v}" style="--p:${((v - min) / (max - min || 1)) * 100}%">`;
}
function slFill(el) { el.style.setProperty('--p', ((el.value - el.min) / (el.max - el.min || 1)) * 100 + '%'); }
/* oninput = živý náhled, onchange (puštění jezdce) = uložit */
/* Posuvník: ukládá se při puštění, při přerušeném tahu (iOS ho občas zruší ve prospěch posouvání),
   chvíli po posledním pohybu i před přepnutím obrazovky – rozpracovaná změna se nikdy neztratí. */
const pendingSliders = new Set();
function flushSliders() { for (const f of [...pendingSliders]) f(); }
function bindSlider(el, onInput, onCommit) {
  let dirty = false, down = false, timer = null;
  const commit = () => { clearTimeout(timer); pendingSliders.delete(commit); if (!dirty) return; dirty = false; onCommit(+el.value); };
  el.addEventListener('input', () => {
    slFill(el); onInput(+el.value); dirty = true; pendingSliders.add(commit);
    clearTimeout(timer); timer = setTimeout(() => { if (!down) commit(); }, 700);
  });
  el.addEventListener('pointerdown', () => { down = true; });
  el.addEventListener('touchstart', () => { down = true; }, { passive: true });
  for (const ev of ['change', 'pointerup', 'pointercancel', 'touchend', 'touchcancel', 'blur'])
    el.addEventListener(ev, () => { down = false; commit(); }, ev.startsWith('touch') ? { passive: true } : undefined);
}
const fmtNum = n => String(Math.round(n * 100) / 100).replace('.', ',');

function clearEntry() {
  entry.amount = ''; $('#desc').value = '';
  $('#amount-num').textContent = '0'; updateConv(); syncClear();
}
function syncClear() { if (typeof syncDesc === 'function') syncDesc(); $('#amount-clear').hidden = !entry.amount && !$('#desc').value; }

function keypadPress(k) {
  if (document.activeElement?.matches?.('input, textarea')) document.activeElement.blur();   // zavřít systémovou klávesnici
  let a = entry.amount;
  if (k === 'back') a = a.slice(0, -1);
  else if (k === ',') { if (!a.includes(',')) a = (a || '0') + ','; }
  else {
    if (a.includes(',') && a.split(',')[1].length >= 2) return;
    if (a === '0') a = '';
    if (a.replace(',', '').length >= 7) return;
    a += k;
  }
  entry.amount = a;
  $('#amount-num').textContent = a || '0';
  updateConv(); syncClear();
}

/* ---------- OVERVIEW ---------- */
function renderOverview() {
  const p = period(viewOffset);
  const st = stats(p);
  const inc = periodIncome(p);
  const cats = activeCats();
  const planned = cats.reduce((a, c) => a + c.plan, 0);
  const left = planned - st.spent - st.expected;
  $('#ov-title').textContent = p.label;

  const varCats = cats.filter(c => spreadOf(c) === 'day');
  const dailyTotal = varCats.map(c => dailyLeft(c, st)).filter(v => v !== null).reduce((a, b) => a + b, 0);
  const unplanned = inc.total - planned;

  const order = TYPES;
  const sorted = [...cats].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  // výdaje v archivovaných / smazaných kategoriích
  const orphan = Object.entries(st.byCat).filter(([id]) => !cats.find(c => c.id === id)).reduce((a, [, v]) => a + v, 0);

  const acc = viewOffset === 0 ? accountStatus() : null;
  $('#ov-body').innerHTML = (acc ? accountCard(acc) : '') + `
    <div class="card">
      <div class="row"><span class="muted">Zbývá z rozpočtu</span><span class="muted small">${st.daysLeft ? st.daysLeft + ' dní do konce' : 'období skončilo'}</span></div>
      <div class="big ${left < 0 ? 'bad' : ''}">${kc(left)}</div>
      ${st.expected ? `<div class="small muted">už po odečtení očekávaných výdajů ${kc(st.expected)}</div>` : ''}
      <div class="progress"><i class="${st.spent > planned ? 'over' : ''}" style="width:${planned ? Math.min(100, st.spent / planned * 100) : 0}%"></i>
        <span class="pace" style="left:${st.elapsedFrac * 100}%"></span></div>
      <div class="stat-grid">
        <div class="stat"><div class="muted small">Příjem</div><div class="v">${kc(inc.total)}</div></div>
        <div class="stat"><div class="muted small">Utraceno</div><div class="v">${kc(st.spent)}</div></div>
        ${viewOffset === 0 && varCats.length ? `<div class="stat"><div class="muted small">Dnes můžeš (běžné)</div><div class="v ${dailyTotal < 0 ? 'bad' : 'good'}">${kc(dailyTotal)}</div></div>` : ''}
        <div class="stat"><div class="muted small">${unplanned >= 0 ? 'Nerozplánováno' : 'Přeplánováno'}</div><div class="v ${unplanned < 0 ? 'bad' : ''}">${kc(Math.abs(unplanned))}</div></div>
      </div>
    </div>
    <div class="card">
      <h2>Kategorie <span class="muted small" style="font-weight:400">· svislá čárka = kde bys měl/a být podle dne</span></h2>
      ${sorted.map(c => catLine(c, st)).join('')}
      ${orphan ? `<div class="cat-line"><div class="row"><span class="t">Archivované kategorie</span><span>${kc(orphan)}</span></div></div>` : ''}
    </div>`;
}

function accountCard(a) {
  const up = [...S.expected].sort((x, y) => (x.date || '9999').localeCompare(y.date || '9999'));
  return `<div class="card">
    <div class="row"><span class="muted">Stav účtu</span><span class="muted small">${a.ended ? 'termín vypršel – nastav nový v Plánu' : `${a.daysLeft} ${a.daysLeft === 1 ? 'den' : a.daysLeft < 5 ? 'dny' : 'dní'} do ${fmtDate(a.endDate)}`}</span></div>
    <div class="big ${a.perDay < 0 ? 'bad' : ''}">${kc(a.perDay)} <span class="muted" style="font-size:16px;font-weight:500">na den</span></div>
    <div class="stat-grid">
      <div class="stat"><div class="muted small">Účet + hotovost</div><div class="v">${kc(a.current)}</div></div>
      <div class="stat"><div class="muted small">Očekávané výdaje</div><div class="v">${kc(a.expected)}</div></div>
      <div class="stat"><div class="muted small">Volně k utracení</div><div class="v ${a.free < 0 ? 'bad' : ''}">${kc(a.free)}</div></div>
      <div class="stat"><div class="muted small">Dnes ještě</div><div class="v ${a.todayLeft < 0 ? 'bad' : 'good'}">${kc(a.todayLeft)}</div></div>
    </div>
    <div class="row small muted" style="margin-top:10px"><span>Účet ${kc(a.main)}${S.cash.balance != null ? ' · hotovost ' + kc(a.cash) : ''}</span>${a.savings != null ? `<span>spořicí ${kc(a.savings)}</span>` : ''}</div>
    ${up.length ? `<div style="margin-top:10px">${up.map(x => `<div class="row small" style="padding:3px 0"><span>${x.date ? fmtDate(x.date) + ' · ' : ''}${esc(x.desc)}</span><span>${kc(expAmount(x))}</span></div>`).join('')}</div>` : ''}
  </div>`;
}

function catLine(c, st) {
  const spent = st.byCat[c.id] || 0;
  const exp = st.expByCat[c.id] || 0;
  const left = c.plan - spent - exp;
  const pct = c.plan ? spent / c.plan * 100 : (spent ? 100 : 0);
  const cls = pct > 100 ? 'over' : (pct > st.elapsedFrac * 100 + 10 && c.type !== 'Fixní' && c.type !== 'Spoření' ? 'warn' : '');
  const dl = viewOffset === 0 ? dailyLeft(c, st) : null;
  return `<div class="cat-line">
    <div class="row"><span class="t">${badge(c, 'sm')}${esc(c.name)}<span class="tag">${esc(c.type)}</span></span>
      <span class="${left < 0 ? 'bad' : ''}">${kc(left)}</span></div>
    <div class="progress"><i class="${cls}" style="width:${Math.min(100, pct)}%"></i>
      ${spreadOf(c) !== 'once' ? `<span class="pace" style="left:${st.elapsedFrac * 100}%"></span>` : ''}</div>
    <div class="row muted small"><span>${kc(spent)} z ${kc(c.plan)}${exp ? ` · čeká ${kc(exp)}` : ''}</span>${dl !== null ? `<span>${dl < 0 ? dayTxt(dl) : 'dnes max ' + kc(dl)}</span>` : viewOffset === 0 && weekLeft(c, st) !== null ? `<span>${allowTxt(c, st, left).replace('týden ', 'tento týden max ')}</span>` : ''}</div>
  </div>`;
}

/* ---------- HISTORY ---------- */
function renderHistory() {
  const p = period(viewOffset);
  $('#hi-title').textContent = p.label;
  const st = stats(p);
  const used = [...new Set(st.ex.map(x => x.catId))];
  $('#hi-filter').innerHTML = `<button type="button" class="chip ${!histFilter ? 'on' : ''}" data-f="">Vše</button>` +
    used.map(id => { const c = cat(id); return `<button type="button" class="chip ${histFilter === id ? 'on' : ''}" data-f="${id}">${esc(c?.name || 'Smazaná')}</button>`; }).join('') +
    `<button type="button" class="chip" data-f="+income">+ Příjem</button>`;
  $$('#hi-filter .chip').forEach(b => b.onclick = () => {
    if (b.dataset.f === '+income') return openIncomeSheet();
    histFilter = b.dataset.f || null; renderHistory();
  });

  let items = st.ex.filter(x => !histFilter || x.catId === histFilter).map(x => ({ ...x, kind: 'ex' }));
  if (!histFilter) items = items.concat(S.extraIncomes.filter(i => inPeriod(p, i.date)).map(i => ({ ...i, kind: 'in' })));
  items.sort((a, b) => b.date.localeCompare(a.date) || (b.ts || 0) - (a.ts || 0));
  if (!items.length) { $('#hi-body').innerHTML = '<div class="empty">Žádné záznamy v tomto období.</div>'; return; }

  const days = new Map();
  for (const x of items) { if (!days.has(x.date)) days.set(x.date, []); days.get(x.date).push(x); }
  const total = items.filter(x => x.kind === 'ex').reduce((a, x) => a + x.amount, 0);
  $('#hi-body').innerHTML = `<div class="row muted small" style="padding:0 4px 6px"><span>${items.length} záznamů</span><span>celkem ${kcx(total)}</span></div>` +
    [...days].map(([d, xs]) => `<div class="day">
      <div class="day-head"><span>${fmtDay(d)}</span><span>${kcx(xs.filter(x => x.kind === 'ex').reduce((a, x) => a + x.amount, 0))}</span></div>
      ${xs.map(x => x.kind === 'in'
        ? `<button type="button" class="tx income" data-in="${x.id}"><span class="badge em income">+</span><span class="mid"><div class="d">${esc(x.desc || 'Příjem')}</div><div class="c">Mimořádný příjem${x.orig ? ' · ' + origTxt(x.orig) : ''}${x.src === 'cash' ? ' · hotově' : x.src === 'fx' ? ' · cizí hotovost' : ''}</div></span><span class="a">+${kcx(x.amount)}</span></button>`
        : `<button type="button" class="tx" data-ex="${x.id}">${badge(cat(x.catId), 'em')}<span class="mid"><div class="d">${esc(x.desc)}</div><div class="c">${esc(cat(x.catId)?.name || 'Smazaná kategorie')}${x.orig ? ' · ' + origTxt(x.orig) : ''}${x.src === 'cash' ? ' · hotově' : ''}</div></span><span class="a">${kcx(x.amount)}</span></button>`).join('')}
    </div>`).join('');
  $$('#hi-body [data-ex]').forEach(b => b.onclick = () => openExpenseSheet(b.dataset.ex));
  $$('#hi-body [data-in]').forEach(b => b.onclick = () => openIncomeSheet(b.dataset.in));
}

/* ---------- PLAN ---------- */
let pendingSuggestion = null;
function renderPlan() {
  const p = period(0);
  const inc = periodIncome(p);
  const cats = activeCats();
  const planned = cats.reduce((a, c) => a + c.plan, 0);
  const rest = inc.total - planned;
  const mode = S.settings.planMode;
  const sorted = [...cats].sort((a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type));
  const sg = pendingSuggestion;

  const stP = stats(p);
  const PCT = S.settings.splitUnit === 'pct';
  const accA = accountStatus();
  // základ pro procenta: příjem, nebo se stavem účtu to, co plán na období rozděluje
  const accMode = !!(accA && !accA.ended);
  const pctBase = Math.max(1, accA && !accA.ended ? cats.reduce((t, c) => t + c.plan, 0) : inc.total);
  const toPct = v => Math.round(v / pctBase * 1000) / 10;
  const fromPct = v => Math.round(v * pctBase / 100 / 10) * 10;

  const hz = horizonDays(stP);
  const pdOf = (c, v) => Math.max(0, v - (stP.byCat[c.id] || 0) - (stP.expByCat[c.id] || 0)) / Math.max(1, hz);
  const pdTxt = (c, v) => spreadOf(c) === 'day' ? ` · <b>${kc(pdOf(c, v))} na den</b>` : spreadOf(c) === 'week' ? ` · <b>${kc(pdOf(c, v) * 7)} na týden</b>` : ' · kdykoli';
  const dayCats = cats.filter(c => spreadOf(c) === 'day');
  // kolik peněz je k dispozici navíc: zbytková kategorie, nebo nerozdělené peníze
  const pdAvail = () => { const t = restTarget(); return t ? (dayCats.some(c => c.id === t.id) ? 0 : t.plan) : (accA && !accA.ended ? 0 : Math.max(0, inc.total - cats.reduce((a, c) => a + c.plan, 0))); };
  const pdMax = () => pdTotal({}) + pdAvail() / Math.max(1, hz);
  /* Cílový denní rozpočet: denní kategorie se nastaví ve svém poměru tak, aby dohromady dávaly T Kč na den. */
  function setDailyTarget(T) {
    T = Math.max(0, Math.min(T, pdMax()));
    const cur = dayCats.map(c => [c, pdOf(c, c.plan)]), sum = cur.reduce((a, [, v]) => a + v, 0);
    const before = activeCats().map(x => [x.id, x.plan]), wBefore = activeCats().map(x => [x.id, x.w]);
    const t = restTarget(); let delta = 0;
    for (const [c, v] of cur) {
      const share = sum ? v / sum : 1 / cur.length;
      const used = (stP.byCat[c.id] || 0) + (stP.expByCat[c.id] || 0);
      const np = Math.max(expMin(c), Math.round((used + T * share * Math.max(1, hz)) / 10) * 10);
      delta += np - c.plan; c.plan = np;
    }
    if (t && !dayCats.some(c => c.id === t.id)) t.plan = Math.max(0, t.plan - delta);
    captureWeights(); save(); renderPlan();
    toast(`Denní rozpočet ${kc(T)}${t ? ` · ${esc(t.name)} ${kc(t.plan)}` : ''}`, { label: 'Zpět', fn: () => {
      before.forEach(([id, v]) => { const c = cat(id); if (c) c.plan = v; }); wBefore.forEach(([id, w]) => { const c = cat(id); if (c) { if (w == null) delete c.w; else c.w = w; } }); save(); render(); } });
  }
  const pdTotal = vals => cats.filter(c => spreadOf(c) === 'day').reduce((t, c) => t + pdOf(c, vals[c.id] ?? c.plan), 0);
  const a = S.account;
  const acc = accountStatus();
  const endE = effEnd(a), autoE = endE !== a.endDate;
  const daysVal = dayDiff(todayISO(), endE) + 1;
  const accountCard = `
    <div class="card">
      <h2>Stav účtu</h2>
      <p class="small muted" style="margin:0 0 6px">Výdaje se odečítají samy – přepiš, jen když se to rozejde s bankou.</p>
      ${['main', 'cash'].map(k => { const o = accObj(k), b = balanceOf(k); const mx = niceMax(Math.max(k === 'cash' ? 10000 : k === 'main' ? 50000 : 100000, (b || 0) * 1.5)); return `<div class="sl-row">
        <div class="sl-head"><span class="nm">${ACC_NAMES[k]}<div class="sub">${o.balance != null ? 'opraveno ' + fmtDay(o.setDate).toLowerCase() : 'nezadáno'}</div></span>
        <input class="num" inputmode="decimal" data-bal="${k}" value="${b == null ? '' : fmtNum(b)}" placeholder="Kč"></div>
        ${slider(`data-bal-sl="${k}" aria-label="${ACC_NAMES[k]}"`, Math.max(0, b || 0), mx)}</div>`; }).join('')}
      ${acc ? `<div class="row" style="margin-top:12px"><span>Účet + hotovost ${kc(acc.current)} − očekávané ${kc(acc.expected)}</span></div>
        <div class="row"><span>Všechny volné peníze na den<span class="sub" style="display:block;font-size:12px;color:var(--muted)">včetně spoření a rezervy</span></span><b id="acc-perday" class="${acc.perDay < 0 ? 'bad' : 'good'}">${kc(acc.perDay)}</b></div>
        <div class="btn-row"><button type="button" class="btn" id="replan">Přeplánovat rozpočet podle stavu účtu</button></div>` : ''}
    </div>`;
  const expectedCard = `
    <div class="card">
      <h2>Očekávané výdaje</h2>
      ${S.expected.length ? S.expected.map(x => `<div class="plan-row" style="grid-template-columns:1fr auto auto">
        <button type="button" class="nm" data-exp-edit="${x.id}">${esc(x.desc)}<div class="sub">${x.date === todayISO() ? '<span class="today-tag">dnes</span>' : `<span class="${x.date && x.date < todayISO() ? 'warn' : ''}">${x.date && x.date < todayISO() ? 'po splatnosti' : 'čeká na zaplacení'}</span>`}${x.date ? ' · ' + fmtDate(x.date) : ''} · ${x.orig ? origTxt(x.orig) + ' ≈ ' : ''}${kc(expAmount(x))}${x.recurringId ? ' · pravidelná' : ''}</div></button>
        <button type="button" class="chip" data-exp-paid="${x.id}">Zaplatit</button>
        <button type="button" class="icon-btn" style="font-size:20px" data-exp-del="${x.id}" aria-label="Odebrat">×</button></div>`).join('')
        : '<p class="small muted" style="margin:0">Nájem, předplatné, dárek… cokoli, co tě ještě čeká, než přijdou další peníze.</p>'}
      <div class="btn-row"><button type="button" class="btn ghost" id="exp-add">Přidat očekávaný výdaj</button></div>
    </div>`;
  const daysPart = `
      <h2>Musí to vystačit</h2>
      <div class="sl-row">
        <div class="sl-head"><span class="nm"><b id="days-lbl">${autoE ? 'Do výplaty · ' : ''}${daysTxt(daysVal)}</b><div class="sub" id="days-sub">do ${fmtDate(endE)} včetně${autoE ? ' – po výplatě se samo posune na další' : ''}</div></span>
        <label class="date-pick">Datum<input type="date" id="acc-end" value="${a.endDate || ''}"></label></div>
        ${!autoE ? `<button type="button" class="chip" id="acc-payday">Do výplaty (${fmtDate(payEnd())}), posouvat samo</button>` : ''}
        ${slider('id="acc-days-sl" aria-label="Počet dní"', daysVal, Math.max(62, daysVal), 1, 1)}</div>
      <label class="check-row"><input type="checkbox" id="pay-in" ${S.settings.payIn !== false ? 'checked' : ''}><span>V den výplaty připsat čistý příjem (${kc(recurringIncome())}) na běžný účet automaticky<span class="sub">Do té doby se denní rozpočet počítá jen z peněz, které teď opravdu máš.</span></span></label>
`;
  const otherMoneyCard = `
    <div class="card">
      <h2>Spoření a další peníze</h2>
      ${['savings'].map(k => { const o = accObj(k), b = balanceOf(k); const mx = niceMax(Math.max(k === 'cash' ? 10000 : k === 'main' ? 50000 : 100000, (b || 0) * 1.5)); return `<div class="sl-row">
        <div class="sl-head"><span class="nm">${ACC_NAMES[k]}<div class="sub">${o.balance != null ? 'opraveno ' + fmtDay(o.setDate).toLowerCase() : 'nezadáno'}</div></span>
        <input class="num" inputmode="decimal" data-bal="${k}" value="${b == null ? '' : fmtNum(b)}" placeholder="Kč"></div>
        ${slider(`data-bal-sl="${k}" aria-label="${ACC_NAMES[k]}"`, Math.max(0, b || 0), mx)}</div>`; }).join('')}
      <div class="btn-row"><button type="button" class="btn ghost" id="tr-atm">Výběr hotovosti</button><button type="button" class="btn ghost" id="tr-any">Přesun mezi účty</button></div>
      <h2 style="margin-top:14px">Hotovost v cizí měně</h2>
      ${Object.keys(S.fxCash).length ? Object.keys(S.fxCash).sort().map(cur => { const v = fxBalance(cur), cz = toCZK(v, cur); return `<div class="plan-row" style="grid-template-columns:1fr auto">
        <button type="button" class="nm" data-fx-edit="${cur}">${fxTxt(v, cur)}<div class="sub">${cz ? '≈ ' + kc(cz.czk) + ' podle dnešního kurzu' : esc(curName(cur))}</div></button>
        <button type="button" class="chip" data-fx-ex="${cur}" ${v > 0 ? '' : 'disabled'}>Rozměnit / vložit</button></div>`; }).join('')
        + `<p class="small muted" style="margin:2px 0 0">Do peněz na utrácení se nepočítá, dokud ji nerozměníš nebo nevložíš na účet.</p>`
        : '<p class="small muted" style="margin:0">Eura z dovolené, dolary v šuplíku… Evidují se zvlášť a do peněz na utrácení se započtou, až je rozměníš nebo vložíš do bankomatu.</p>'}
      <div class="btn-row"><button type="button" class="btn ghost" id="fx-add">Přidat cizí měnu</button></div>
    </div>`;
  $('#plan-body').innerHTML = `
    ${accountCard}

    <div class="card">
      <div class="row"><h2>Rozpočet kategorií</h2><div class="seg seg-mini"><button type="button" data-unit="kc" class="${PCT ? '' : 'on'}">Kč</button><button type="button" data-unit="pct" class="${PCT ? 'on' : ''}">%</button></div></div>
      <div class="save-line"><span>${planHist.length ? `Uloženo ${hhmm(planHist.at(-1).at)} · ${esc(planHist.at(-1).label)}` : 'Každá změna se ukládá hned'}</span>${planHist.length ? `<button type="button" class="chip" id="plan-undo">Vrátit</button>` : ''}</div>
      <div class="row small" style="padding:0 0 4px"><span class="muted">${PCT ? `100 % = ${kc(pctBase)}${accMode ? ' na období podle stavu účtu' : ' příjmu'}` : ''}</span><span id="rest-lbl" class="${rest < 0 && !accMode ? 'bad' : 'muted'}">${accMode ? (PCT ? '' : 'rozděleno podle stavu účtu') : restTxt(rest)}</span></div>
      <div class="donut-wrap" id="donut"></div>
      <div class="plan-row rest-to" style="grid-template-columns:1fr 150px">
        <span class="nm">Co zbyde, jde do<div class="sub">${accMode ? 'se stavem účtu se dělí vše v tvém poměru' : 'dopočítá se samo při každé změně'}</div></span>
        <select class="num" id="rest-to"><option value="none" ${!restTarget() ? 'selected' : ''}>nikam</option>${cats.filter(c => c.type !== 'Fixní').map(c => `<option value="${c.id}" ${restTarget()?.id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      </div>
      <p class="small muted" style="margin:6px 0 2px">Posuň jezdcem, nebo ťukni na částku a napiš ji přesně. Ťuknutím na název kategorii upravíš.</p>
      ${sorted.map(c => `<div class="sl-row">
        <div class="sl-head cat-head">
          <button type="button" class="em" data-edit-cat="${c.id}">${badge(c)}</button>
          <button type="button" class="nm" data-edit-cat="${c.id}">${esc(c.name)}<div class="sub">${esc(c.type)}${!accMode && restTarget()?.id === c.id ? ' · <b>dostává zbytek automaticky</b>' : ''}${PCT ? `<span data-kcv="${c.id}"> · ${kc(c.plan)}</span>` : ''}<span data-pd="${c.id}">${pdTxt(c, c.plan)}</span>${expMin(c) ? `<span class="min-note"> · min. ${kc(expMin(c))} (očekávané)</span>` : ''}</div></button>
          <span class="num-unit"><input class="num" inputmode="decimal" data-plan="${c.id}" value="${PCT ? fmtNum(toPct(c.plan)) : c.plan}" ${!accMode && restTarget()?.id === c.id ? 'readonly' : ''}>${PCT ? '<i>%</i>' : ''}</span></div>
        ${PCT ? slider(`data-plan-sl="${c.id}" data-c="${colorOf(c)}" aria-label="${esc(c.name)} v procentech"`, toPct(c.plan), 100, 0, 0.5)
              : slider(`data-plan-sl="${c.id}" data-c="${colorOf(c)}" aria-label="${esc(c.name)}"`, c.plan, niceMax(Math.max(inc.total, c.plan)))}
      </div>`).join('')}
      <div class="btn-row">
        <button type="button" class="btn ghost" id="add-cat">Nová kategorie</button>
        ${rest !== 0 && !accMode && !restTarget() && cats.some(c => c.type === 'Spoření') ? `<button type="button" class="btn ghost" id="rest-save">${rest > 0 ? 'Zbytek do spoření' : 'Srovnat spořením'}</button>` : ''}
      </div>
    </div>

    ${expectedCard}
    ${recurringCard()}

    <div class="card">
      <h2>Příjem v období ${esc(p.label)}</h2>
      <div class="plan-row" style="grid-template-columns:1fr 130px">
        <span class="nm">Výplata chodí<div class="sub">další ${fmtDate(period(1).start)} · od tohoto dne začíná každé období rozpočtu</div></span>
        <select class="num" id="pay-day" aria-label="Den výplaty v měsíci">${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}" ${S.settings.startDay === i + 1 ? 'selected' : ''}>${i + 1}. den${i >= 28 ? ' (nebo poslední)' : ''}</option>`).join('')}</select>
      </div>
      <div class="plan-row" style="grid-template-columns:1fr 130px">
        <span class="nm">Příjem tento měsíc<div class="sub">${inc.manual ? 'nastaveno ručně' : 'podle pravidelného příjmu'}</div></span>
        <input class="num" inputmode="decimal" id="period-inc" value="${inc.base}">
      </div>
      ${slider('id="period-inc-sl" aria-label="Příjem tento měsíc"', inc.base, niceMax(Math.max(40000, inc.base * 1.5)), 0, 500)}
      ${inc.manual ? `<button type="button" class="chip" id="period-inc-reset">Vrátit na pravidelný (${kc(recurringIncome())})</button>` : ''}
      ${inc.extra ? `<div class="row small muted" style="padding-top:6px"><span>+ jednorázové příjmy v tomto období</span><span>${kc(inc.extra)}</span></div>` : ''}
      <div class="row" style="margin-top:10px"><b>K rozdělení</b><b>${kc(inc.total)}</b></div>
      <details style="margin-top:10px"><summary class="small muted">Pravidelný příjem (výchozí pro každý měsíc): ${kc(recurringIncome())}</summary>
      ${S.incomes.map(i => `<div class="plan-row" style="grid-template-columns:1fr 120px 34px">
        <input class="num" style="text-align:left" data-inc-name="${i.id}" value="${esc(i.name)}">
        <input class="num" inputmode="decimal" data-inc-amt="${i.id}" value="${i.amount}">
        <button type="button" class="icon-btn" style="font-size:18px" data-inc-del="${i.id}" aria-label="Odebrat">×</button></div>`).join('')}
      <div class="btn-row"><button type="button" class="btn ghost" id="add-inc">Přidat pravidelný příjem</button></div>
      </details>
      <div class="btn-row"><button type="button" class="btn ghost" id="add-extra">Přidat jednorázový příjem</button></div>
      <button type="button" class="pc-open" id="pay-calc"><b>Kalkulačka čisté mzdy</b><span class="small muted">Kolik ti z hrubé mzdy opravdu přijde na účet? Provede tě daněmi a pojištěním krok po kroku.</span></button>
      <div style="margin-top:14px"></div>${daysPart}
    </div>

    ${otherMoneyCard}

    <div class="card">
      <h2>Jak plánovat</h2>
      <div class="seg">
        <button type="button" data-mode="manual" class="${mode === 'manual' ? 'on' : ''}">Ručně</button>
        <button type="button" data-mode="auto" class="${mode === 'auto' ? 'on' : ''}">Automaticky</button>
      </div>
      <p class="small muted" style="margin:8px 0 0">${mode === 'auto'
        ? `Na začátku každého období se plán sám přepočítá podle průměru tvých výdajů za poslední ${S.settings.autoMonths} měsíce. Fixní položky zůstanou, spoření dostane zbytek. Částky můžeš i tak upravit ručně níže.`
        : 'Částky nastavuješ sám/sama. Návrh z historie si můžeš kdykoli nechat spočítat tlačítkem.'}</p>
      <div class="btn-row"><button type="button" class="btn" id="suggest">Navrhnout z historie</button></div>
      ${sg ? suggestionTable(sg) : ''}
    </div>
    <p class="version"><span id="sync-status"></span><br>Rozpočet · verze ${APP_VERSION}<br><button type="button" class="chip" data-hard-reload style="margin-top:8px">Obnovit aplikaci</button></p>`;

  updateSyncBadge(); bindHardReload();
  $$('[data-inc-name]').forEach(i => i.onchange = () => { S.incomes.find(x => x.id === i.dataset.incName).name = i.value; save(); });
  $$('[data-inc-amt]').forEach(i => i.onchange = async () => { const m = await moneyToCZK(i.value); if (!m) return renderPlan(); S.incomes.find(x => x.id === i.dataset.incAmt).amount = m.czk; save(); renderPlan(); });
  $$('[data-inc-del]').forEach(b => b.onclick = () => { S.incomes = S.incomes.filter(x => x.id !== b.dataset.incDel); save(); renderPlan(); });
  $$('[data-bal]').forEach(i => i.onchange = async () => {
    const v = i.value.trim();
    let m = null;
    if (v !== '') { m = await moneyToCZK(v); if (!m) return renderPlan(); }
    setBalance(i.dataset.bal, m ? m.czk : null);
    save();
    const r = i.dataset.bal !== 'savings' ? replanFromAccount() : null;
    renderPlan(); replanToast(r);
  });
  $('#fx-add').onclick = () => openFxSheet(null);
  $$('[data-fx-edit]').forEach(b => b.onclick = () => openFxSheet(b.dataset.fxEdit));
  $$('[data-fx-ex]').forEach(b => b.onclick = () => openFxExchangeSheet(b.dataset.fxEx));
  $('#tr-atm').onclick = () => openTransferSheet('main', 'cash');
  $('#tr-any').onclick = () => openTransferSheet('main', 'savings');
  const endFor = n => { const d = new Date(); d.setDate(d.getDate() + n - 1); return iso(d); };
  const perDayEl = $('#acc-perday');
  const previewPerDay = (cur, end) => {
    if (!perDayEl || !acc) return;
    const n = dayDiff(todayISO(), end) + 1;
    const exp = S.expected.filter(x => !x.date || x.date <= end).reduce((t, x) => t + expAmount(x), 0);
    const v = (cur - exp) / Math.max(1, n);
    perDayEl.textContent = kc(v); perDayEl.className = v < 0 ? 'bad' : 'good';
  };
  bindSlider($('#acc-days-sl'), n => {
    const end = endFor(n);
    $('#days-lbl').textContent = daysTxt(n); $('#days-sub').textContent = 'do ' + fmtDate(end) + ' včetně';
    previewPerDay(acc ? acc.current : 0, end);
  }, n => { S.account.endDate = endFor(n); save(); const r = replanFromAccount(); renderPlan(); replanToast(r); });
  $$('[data-bal-sl]').forEach(el => {
    const k = el.dataset.balSl, field = $(`[data-bal="${k}"]`), old = balanceOf(k) || 0;
    bindSlider(el, v => { field.value = fmtNum(v); if (k !== 'savings' && acc) previewPerDay(acc.current - old + v, acc.endDate); },
      v => { setBalance(k, v); save(); const r = k !== 'savings' ? replanFromAccount() : null; renderPlan(); replanToast(r); });
  });
  $('#pay-in').onchange = e => { S.settings.payIn = e.target.checked; save(); const r = replanFromAccount(); renderPlan(); replanToast(r); };
  $('#acc-end').onchange = e => { S.account.endDate = e.target.value || null; save(); const r = replanFromAccount(); renderPlan(); replanToast(r); };
  $('#exp-add').onclick = () => openExpectedSheet();
  $('#rec-add').onclick = () => openRecurringSheet(null);
  $$('[data-rec]').forEach(b => b.onclick = () => openRecurringSheet(b.dataset.rec));
  $$('[data-rec-fit]').forEach(b => b.onclick = () => manualPlan(cat(b.dataset.recFit), +b.dataset.v));
  $('#replan')?.addEventListener('click', () => { const r = replanFromAccount(); renderPlan(); if (r && !r.changed) toast('Rozpočet už odpovídá stavu účtu'); else replanToast(r); });
  $$('[data-exp-edit]').forEach(b => b.onclick = () => openExpectedSheet(b.dataset.expEdit));
  $$('[data-exp-del]').forEach(b => b.onclick = () => { S.expected = S.expected.filter(x => x.id !== b.dataset.expDel); save(); renderPlan(); });
  $$('[data-exp-paid]').forEach(b => b.onclick = () => payExpected(b.dataset.expPaid));
  const incChanged = before => {
    const delta = periodIncome(p).total - before;
    const t = restTarget(), old = t?.plan;
    absorbRest(); captureWeights(); save(); renderPlan();
    if (delta && t && t.plan !== old) toast(`Příjem ${delta > 0 ? '+' : '−'}${kc(Math.abs(delta))} → ${esc(t.name)} ${kc(t.plan)}`, {
      label: 'Zpět', fn: () => { t.plan = old; save(); renderPlan(); } });
    else if (delta) toast(`Příjem ${delta > 0 ? '+' : '−'}${kc(Math.abs(delta))}`);
  };
  $('#period-inc').onchange = async e => {
    const before = inc.total;
    const m = await moneyToCZK(e.target.value); if (!m) return renderPlan();
    const v = Math.max(0, m.czk);
    if (v === recurringIncome()) delete S.periodIncomes[p.key]; else S.periodIncomes[p.key] = v;
    save(); incChanged(before);
  };
  bindSlider($('#period-inc-sl'), v => { $('#period-inc').value = v; }, v => {
    const before = inc.total;
    if (v === recurringIncome()) delete S.periodIncomes[p.key]; else S.periodIncomes[p.key] = v;
    save(); incChanged(before);
  });
  $('#pay-day').onchange = e => {
    S.settings.startDay = +e.target.value; save(); render();
    toast(`Výplata ${e.target.value}. dne – období teď ${esc(period(0).label)}`);
  };
  $('#acc-payday')?.addEventListener('click', () => {
    S.account.endDate = null; save();
    const r = replanFromAccount(); renderPlan(); replanToast(r);
  });
  $('#period-inc-reset')?.addEventListener('click', () => { const before = inc.total; delete S.periodIncomes[p.key]; save(); incChanged(before); });
  $('#add-inc').onclick = () => { S.incomes.push({ id: uid(), name: 'Příjem', amount: 0 }); save(); renderPlan(); };
  $('#add-extra').onclick = () => openIncomeSheet();
  $('#pay-calc').onclick = () => openPayCalc();
  $$('[data-mode]').forEach(b => b.onclick = () => {
    S.settings.planMode = b.dataset.mode; save();
    if (b.dataset.mode === 'auto') { pendingSuggestion = suggestPlan(); }
    renderPlan();
  });
  $('#suggest').onclick = () => { pendingSuggestion = suggestPlan(); renderPlan(); };
  $('#sg-apply')?.addEventListener('click', () => { applySuggestion(pendingSuggestion); pendingSuggestion = null; toast('Plán upraven podle historie'); renderPlan(); });
  $('#sg-cancel')?.addEventListener('click', () => { pendingSuggestion = null; renderPlan(); });
  $$('[data-plan]').forEach(i => i.onchange = async () => {
    const c = cat(i.dataset.plan);
    let want;
    if (PCT) { const v = parseFloat(i.value.replace(/\s|%/g, '').replace(',', '.')); if (!(v >= 0)) return renderPlan(); want = fromPct(Math.min(100, v)); }
    else { const m = await moneyToCZK(i.value); if (!m) return renderPlan(); want = m.czk; }
    const cap = capFor(c);
    if (cap != null && want > cap) { manualPlan(c, cap); toast(capMsg(c) + ` Nastaveno maximum ${kc(cap)}.`); return; }
    manualPlan(c, want);
  });
  $('#plan-undo')?.addEventListener('click', undoPlan);
  $('#rest-to').onchange = e => { const h = recordPlan(); S.settings.restTo = e.target.value; labelPlan(h, 'Zbytek jde do: ' + (restTarget()?.name || 'nikam')); absorbRest(); captureWeights(); save(); renderPlan(); };
  const tgt = restTarget();
  if (tgt && !accMode) { const sl = $(`[data-plan-sl="${tgt.id}"]`); if (sl) sl.disabled = true; }
  if ($('#pd-sl')) {
    let pdWarned = false;
    bindSlider($('#pd-sl'), v => {
      const mx = pdMax();
      if (v > mx) { v = Math.floor(mx); $('#pd-sl').value = v; slFill($('#pd-sl')); if (!pdWarned) { pdWarned = true; if (navigator.vibrate) navigator.vibrate(20); toast(restTarget() ? `Víc už nejde – ${esc(restTarget().name)} je na nule.` : 'Víc už nejde – nic dalšího nezbývá.'); } }
      $('#pd-target').value = v;
    }, v => setDailyTarget(Math.min(v, pdMax())));
    $('#pd-target').onchange = e => { const v = parseFloat(e.target.value.replace(/\s/g, '').replace(',', '.')); if (!(v >= 0)) return renderPlan(); if (v > pdMax()) toast(`Maximum je ${kc(pdMax())} na den – víc v rozpočtu nezbývá.`); setDailyTarget(v); };
  }
  $$('[data-unit]').forEach(b => b.onclick = () => { S.settings.splitUnit = b.dataset.unit; save(); renderPlan(); });
  // koláč rozdělení příjmu – během posouvání se překresluje živě
  const live = {}; let picked = null;
  const capSrc = restTarget();
  // kolik může kategorie maximálně mít: teď + to, co zbývá ve spoření (nebo nerozděleno, když zbytek nikam nejde)
  function capFor(c) {
    if (capSrc && capSrc.id === c.id) return null;
    const avail = capSrc ? capSrc.plan : Math.max(0, inc.total - planned);
    return c.plan + avail;
  }
  const capMsg = c => capSrc ? `Víc už nejde – ${esc(capSrc.name)} je na nule. Uber jiné kategorii.` : 'Víc už nejde – příjem je celý rozdělený. Uber jiné kategorii.';
  const drawDonut = () => {
    const items = sorted.map(c => ({ c, v: live[c.id] ?? c.plan })).filter(x => x.v > 0);
    const sum = items.reduce((a, x) => a + x.v, 0), restV = accMode ? 0 : Math.max(0, inc.total - sum);
    const total = Math.max(sum + restV, 1);
    const R = 15.9155, segs = [...items.map(x => ({ id: x.c.id, v: x.v, col: colorOf(x.c) })), ...(restV ? [{ id: 'rest', v: restV, col: 'var(--line)' }] : [])];
    let off = 0;
    const gap = segs.length > 1 ? 0.6 : 0;
    const arcs = segs.map(sg => { const pct = sg.v / total * 100; const a = `<circle class="arc ${picked === sg.id ? 'on' : ''}" data-arc="${sg.id}" cx="21" cy="21" r="${R}" fill="none" stroke="${sg.col}" stroke-width="${picked === sg.id ? 7 : 5.5}" pathLength="100" stroke-dasharray="${Math.max(0.01, pct - gap)} ${100 - Math.max(0.01, pct - gap)}" stroke-dashoffset="${25 - off}"/>`; off += pct; return a; }).join('');
    const pk = picked && picked !== 'rest' ? items.find(x => x.c.id === picked) : null;
    const over = sum - inc.total;
    const center = pk ? `<b>${Math.round(pk.v / total * 100)} %</b><span>${esc(pk.c.name)}</span><span>${kc(pk.v)}</span>`
      : picked === 'rest' ? `<b>${Math.round(restV / total * 100)} %</b><span>nerozděleno</span><span>${kc(restV)}</span>`
      : accMode ? `<b>${kc(sum)}</b><span>na období</span><span>podle stavu účtu</span>`
      : over > 0 ? `<b class="bad">+${kc(over)}</b><span>přes příjem</span>` : `<b>${kc(sum)}</b><span>z ${kc(inc.total)}</span>`;
    $('#donut').innerHTML = `<div class="donut"><svg viewBox="0 0 42 42" role="img" aria-label="Rozdělení příjmu mezi kategorie">${arcs}</svg><div class="donut-c">${center}</div></div>
      <ul class="donut-legend">${items.map(x => `<li data-arc="${x.c.id}" class="${picked === x.c.id ? 'on' : ''}"><i style="background:${colorOf(x.c)}"></i><span>${esc(x.c.name)}</span><b>${Math.round(x.v / total * 100)} %</b></li>`).join('')}
      ${restV ? `<li data-arc="rest" class="${picked === 'rest' ? 'on' : ''}"><i class="rest"></i><span>Nerozděleno</span><b>${Math.round(restV / total * 100)} %</b></li>` : ''}</ul>`;
    $$('#donut [data-arc]').forEach(el => el.onclick = () => { picked = picked === el.dataset.arc ? null : el.dataset.arc; drawDonut(); });
  };
  drawDonut();
  $$('[data-plan-sl]').forEach(el => {
    el.style.setProperty('--c', el.dataset.c);
    const c = cat(el.dataset.planSl), field = $(`[data-plan="${c.id}"]`);
    // strop: víc, než kolik zbývá ve spoření (zbytkové kategorii), přidat nejde
    const isRest = restTarget()?.id === c.id;
    const capKc = capFor(c), minKc = isRest ? Math.max(expMin(c), c.plan) : expMin(c);
    let warned = false;
    bindSlider(el, raw0 => {
      let raw = raw0;
      if (minKc && (PCT ? fromPct(raw) : raw) < minKc) {
        raw = PCT ? toPct(minKc) : minKc; el.value = raw; slFill(el);
        if (!warned) { warned = true; if (navigator.vibrate) navigator.vibrate(20); toast(isRest ? restMsg(c) : minMsg(c)); }
      }
      if (capKc != null && (PCT ? fromPct(raw) : raw) > capKc) {
        raw = PCT ? toPct(capKc) : capKc; el.value = raw; slFill(el);
        if (!warned) { warned = true; if (navigator.vibrate) navigator.vibrate(20); toast(capMsg(c)); }
      }
      const v = PCT ? fromPct(raw) : raw;
      field.value = PCT ? fmtNum(raw) : v; live[c.id] = v;
      if (tgt && tgt.id !== c.id) {
        const tv = Math.max(0, tgt.plan - (v - c.plan));
        live[tgt.id] = tv;
        const tf = $(`[data-plan="${tgt.id}"]`), ts = $(`[data-plan-sl="${tgt.id}"]`);
        if (tf) tf.value = PCT ? fmtNum(toPct(tv)) : tv;
        if (ts) { ts.value = PCT ? toPct(tv) : tv; slFill(ts); }
        const kv2 = $(`[data-kcv="${tgt.id}"]`); if (kv2) kv2.textContent = ' · ' + kc(tv);
      }
      drawDonut();
      const kv = $(`[data-kcv="${c.id}"]`); if (kv) kv.textContent = ' · ' + kc(v);
      const pd = $(`[data-pd="${c.id}"]`); if (pd) pd.innerHTML = pdTxt(c, v);
      const pdi = $('#pd-target'); if (pdi) pdi.value = Math.round(pdTotal(live));
      const r = inc.total - cats.reduce((a, x) => a + (live[x.id] ?? x.plan), 0);
      if (!accMode) { const lbl = $('#rest-lbl'); lbl.textContent = restTxt(r); lbl.className = r < 0 ? 'bad' : 'muted'; }
    }, raw => { warned = false; if (isRest && (PCT ? fromPct(+el.value) : +el.value) <= c.plan + 10) return renderPlan(); manualPlan(c, Math.max(minKc, Math.min(capKc ?? Infinity, PCT ? fromPct(+el.value) : +el.value))); });
  });
  $$('[data-edit-cat]').forEach(b => b.onclick = () => openCategorySheet(b.dataset.editCat));
  $('#add-cat').onclick = () => openCategorySheet(null);
  $('#rest-save')?.addEventListener('click', () => {
    const s = activeCats().find(c => c.type === 'Spoření');
    s.plan = Math.max(0, s.plan + rest); captureWeights(); save(); renderPlan();
  });
}

const restTxt = r => (r >= 0 ? 'nerozděleno ' : 'přes příjem o ') + kc(Math.abs(r));
const daysTxt = n => `${n} ${n === 1 ? 'den' : n < 5 ? 'dny' : 'dní'}`;

/* ruční změna částky z obrazovky Plán – se stavem účtu se ostatní dorovnají a jde to vrátit */
function manualPlan(c, v) {
  const before = activeCats().map(x => [x.id, x.plan]), wBefore = activeCats().map(x => [x.id, x.w]);
  const h = recordPlan(); histMuted = true;
  let r; try { r = setPlanManually(c, v); } finally { histMuted = false; }
  if (before.every(([id, p]) => cat(id).plan === p)) { planHist.pop(); saveHist(); }
  else labelPlan(h, `${c.name} ${kc(c.plan)}`);
  renderPlan();
  if (r && r.changed) { r.old = before; r.weights = wBefore; r.msg = r.via ? `${esc(c.name)} ${kc(c.plan)} · ${esc(r.via.name)} ${kc(r.via.plan)}` : `${esc(c.name)} ${kc(c.plan)}, ostatní kategorie dorovnány ve tvém poměru`; replanToast(r); }
}

/* ---------- kalkulačka čisté mzdy (ČR, sazby 2026) ---------- */
const PAY = { year: 2026, soc: 0.071, hea: 0.045, credit: 2570, high: 146901, minWage: 22400, dpp: 12000, dpc: 4500,
  kids: [1267, 1860, 2320], empSoc: 0.248, empHea: 0.09 };
function netPay({ type, gross, decl, student, kids }) {
  const g = Math.max(0, gross || 0);
  const insured = type === 'hpp' || (type === 'dpp' && g >= PAY.dpp) || (type === 'dpc' && g >= PAY.dpc);
  const soc = insured ? Math.ceil(g * PAY.soc) : 0;
  const topUp = insured && type === 'hpp' && !student && g < PAY.minWage ? Math.ceil((PAY.minWage - g) * 0.135) : 0;
  const hea = insured ? Math.ceil(g * PAY.hea) + topUp : 0;
  const withholding = !decl && ((type === 'dpp' && g < PAY.dpp) || (type === 'dpc' && g < PAY.dpc));
  let tax = 0, credit = 0, kidsCr = 0, bonus = 0, taxRaw;
  if (withholding) tax = taxRaw = Math.floor(g * 0.15);
  else {
    const base = g > 100 ? Math.ceil(g / 100) * 100 : g;
    taxRaw = Math.ceil(base * 0.15 + Math.max(0, base - PAY.high) * 0.08);
    credit = decl ? Math.min(taxRaw, PAY.credit) : 0;
    let t = taxRaw - credit;
    if (decl) for (let i = 0; i < kids; i++) kidsCr += PAY.kids[Math.min(i, 2)];
    t -= kidsCr;
    if (t < 0) { bonus = g >= PAY.minWage / 2 ? -t : 0; t = 0; }
    tax = t;
  }
  const net = g - soc - hea - tax + bonus;
  const employer = insured ? Math.ceil(g * PAY.empSoc) + Math.ceil(g * PAY.empHea) : 0;
  return { g, insured, soc, hea, topUp, withholding, taxRaw, credit, kidsCr, bonus, tax, net, employer };
}

function openPayCalc() {
  const last = S.settings.payCalc || { type: 'hpp', gross: '', decl: 'yes', student: 'yes', kids: 0 };
  const chips = (name, opts, val) => `<div class="type-pick">${opts.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}" ${String(val) === String(v) ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>`;
  openSheet(`<h3>Kalkulačka čisté mzdy</h3>
    <p class="small muted" style="margin:0">Provede tě tím, kolik ti z hrubé mzdy opravdu přijde na účet. Sazby pro rok ${PAY.year}.</p>
    <div class="pc-step"><b>1. Jak pracuješ?</b>
      ${chips('type', [['hpp', 'Pracovní smlouva'], ['dpp', 'DPP'], ['dpc', 'DPČ']], last.type)}
      <p class="small muted pc-help" id="pc-type-help"></p></div>
    <div class="pc-step"><b>2. Kolik vyděláš hrubého za měsíc?</b>
      ${chips('mode', [['month', 'Měsíční částka'], ['hours', 'Hodiny × hodinovka']], last.mode || 'month')}
      <div id="pc-month-in"><input class="num" name="gross" inputmode="decimal" value="${last.gross}" placeholder="např. 20000" style="text-align:left"></div>
      <div id="pc-hours-in" class="two">
        <label>Odpracované hodiny za měsíc<input class="num" name="hours" inputmode="decimal" value="${last.hours || ''}" placeholder="např. 80" style="text-align:left"></label>
        <label>Hodinovka (hrubá, Kč)<input class="num" name="rate" inputmode="decimal" value="${last.rate || ''}" placeholder="např. 250" style="text-align:left"></label>
      </div>
      <p class="small muted pc-help" id="pc-gross-help">Hrubá = částka ve smlouvě, než se z ní cokoli strhne. Na výplatní pásce bývá jako „hrubá mzda“ nebo „odměna“.</p></div>
    <div class="pc-step"><b>3. Podepsal(a) jsi u zaměstnavatele „Prohlášení poplatníka“?</b>
      ${chips('decl', [['yes', 'Ano'], ['no', 'Ne'], ['unk', 'Nevím']], last.decl)}
      <p class="small muted pc-help">Je to formulář, kterým si říkáš o slevu na dani ${kc(PAY.credit)} měsíčně (dřív „růžový papír“). Podepsat ho můžeš jen u jednoho zaměstnavatele za měsíc. Když si nejsi jistý/á, zeptej se mzdové účetní – obvykle se podepisuje při nástupu.</p></div>
    <div class="pc-step"><b>4. Studuješ (a je ti do 26 let)?</b>
      ${chips('student', [['yes', 'Ano'], ['no', 'Ne']], last.student)}
      <p class="small muted pc-help">Za studenty platí zdravotní pojištění stát. Speciální „sleva na studenta“ na dani už od roku 2024 neexistuje.</p></div>
    <div class="pc-step"><b>5. Kolik máš dětí?</b>
      ${chips('kids', [[0, 'Žádné'], [1, '1'], [2, '2'], [3, '3 a víc']], last.kids)}</div>
    <div id="pc-result"></div>`,
  fd => { const r = calc(); if (!r || !(r.net > 0)) return false; usePay(r.net, false); },
  null);
  const f = $('#sheet-form');
  $('[type=submit]', f).textContent = 'Použít jako pravidelný příjem';
  const num = x => parseFloat(String(x || '').replace(/\s/g, '').replace(',', '.'));
  const read = () => ({ type: f.type.value, mode: f.mode.value, gross: f.gross.value, hours: f.hours.value, rate: f.rate.value, decl: f.decl.value, student: f.student.value, kids: +f.kids.value });
  const help = { hpp: 'Klasická pracovní smlouva (plný i částečný úvazek). Platí se vždy sociální i zdravotní pojištění.',
    dpp: `Dohoda o provedení práce – brigády do 300 hodin ročně. Do ${kc(PAY.dpp - 1)} měsíčně se neplatí pojištění.`,
    dpc: `Dohoda o pracovní činnosti – max. polovina úvazku. Od ${kc(PAY.dpc)} měsíčně se platí pojištění.` };
  function calc() {
    const v = read(); S.settings.payCalc = v; localStorage.setItem(KEY, JSON.stringify(S));
    $('#pc-type-help').textContent = help[v.type];
    const byHours = v.mode === 'hours';
    $('#pc-month-in').hidden = byHours; $('#pc-hours-in').style.display = byHours ? '' : 'none';
    const gross = byHours ? Math.round(num(v.hours) * num(v.rate) * 100) / 100 : num(v.gross);
    $('#pc-gross-help').innerHTML = byHours
      ? (gross > 0 ? `${fmtNum(num(v.hours))} h × ${kcx(num(v.rate))} = <b>${kcx(gross)}</b> hrubého.` : 'Hodinovka je hrubá částka za hodinu ze smlouvy.') + (v.type === 'dpp' ? ' Na DPP můžeš u jednoho zaměstnavatele odpracovat max. 300 hodin za rok.' : '')
      : 'Hrubá = částka ve smlouvě, než se z ní cokoli strhne. Na výplatní pásce bývá jako „hrubá mzda“ nebo „odměna“.';
    if (!(gross > 0)) { $('#pc-result').innerHTML = ''; return null; }
    const unk = v.decl === 'unk';
    const r = netPay({ type: v.type, gross, decl: v.decl === 'yes' || unk, student: v.student === 'yes', kids: v.kids });
    const alt = unk ? netPay({ type: v.type, gross, decl: false, student: v.student === 'yes', kids: v.kids }) : null;
    const line = (t, val, why, cls = '') => `<div class="pc-line ${cls}"><div class="row"><span>${t}</span><b>${val}</b></div>${why ? `<p class="small muted">${why}</p>` : ''}</div>`;
    $('#pc-result').innerHTML = `<div class="pc-res">
      ${line('Hrubá mzda', kc(r.g), '')}
      ${line('Sociální pojištění (7,1 %)', r.soc ? '− ' + kc(r.soc) : '0 Kč', r.insured ? 'Jde na tvůj budoucí důchod a nemocenskou (peníze, když jsi dlouho nemocný/á).' : `U ${v.type === 'dpp' ? 'DPP do ' + kc(PAY.dpp - 1) : 'DPČ do ' + kc(PAY.dpc - 1)} se pojištění neplatí – ale ta doba se ti ani nepočítá do důchodu.`)}
      ${line('Zdravotní pojištění (4,5 %)', r.hea ? '− ' + kc(r.hea) : '0 Kč', r.insured ? 'Platí lékaře, nemocnice a léky.' + (r.topUp ? ` Protože vyděláváš míň než minimální mzdu (${kc(PAY.minWage)}) a nejsi student, doplácíš pojištění do minima (${kc(r.topUp)}).` : v.type === 'hpp' && v.student === 'yes' && r.g < PAY.minWage ? ' Jako student nemusíš doplácet do minima – za tebe platí stát.' : '') : (v.student === 'yes' ? 'Za studenty platí zdravotní pojištění stát.' : 'Z této dohody se neplatí – ale pokud nemáš jiný příjem ani nejsi student, musíš si zdravotní pojištění platit sám/sama jako „osoba bez zdanitelných příjmů“.'))}
      ${r.withholding
        ? line('Srážková daň (15 %)', '− ' + kc(r.tax), 'Bez podepsaného prohlášení se u malé dohody strhne 15 % a hotovo. Můžeš si ji ale vrátit: po skončení roku podáš daňové přiznání a uplatníš slevu na poplatníka.')
        : line('Daň z příjmu (15 %)', r.tax ? '− ' + kc(r.tax) : '0 Kč', `Daň vychází ${kc(r.taxRaw)}${r.credit ? `, sleva na poplatníka ji sníží o ${kc(r.credit)}` : ''}${r.kidsCr ? ` a sleva na děti o ${kc(Math.min(r.kidsCr, r.taxRaw - r.credit + r.bonus))}` : ''}.${r.credit && !r.tax ? ' Proto nic neplatíš – do cca ' + kc(Math.floor(PAY.credit / 0.15 / 100) * 100) + ' hrubého je díky slevě daň nulová.' : ''}${!r.credit && v.decl === 'no' ? ' Bez prohlášení nedostaneš slevu ' + kc(PAY.credit) + ' – podepiš ho, nebo si slevu vrať v daňovém přiznání.' : ''}`)}
      ${r.bonus ? line('Daňový bonus na děti', '+ ' + kc(r.bonus), 'Sleva na děti je vyšší než daň, rozdíl ti stát doplatí.') : ''}
      ${line('Čistá mzda – přijde ti na účet', kc(r.net), '', 'pc-net')}
      ${alt ? `<p class="small warn" style="margin:6px 0 0">Nevíš, jestli máš prohlášení podepsané: s ním dostaneš ${kc(r.net)}, bez něj ${kc(alt.net)}. Zkontroluj první výplatní pásku nebo se zeptej mzdové účetní.</p>` : ''}
      ${r.employer ? `<p class="small muted" style="margin:8px 0 0">Zaměstnavatel za tebe navíc platí ${kc(r.employer)} pojištění (33,8 %) – stojíš ho tedy ${kc(r.g + r.employer)} měsíčně.</p>` : ''}
      <p class="small muted" style="margin:6px 0 0">Orientační výpočet podle pravidel pro rok ${PAY.year}. Nezahrnuje stravenky, srážky ze mzdy, exekuce ani přesčasy.</p>
      <button type="button" class="btn ghost" id="pc-month" style="margin-top:8px">Použít jen pro tento měsíc</button>
    </div>`;
    $('#pc-month').onclick = () => { usePay(r.net, true); sheet().close(); render(); };
    return r;
  }
  function usePay(net, onlyMonth) {
    const p = period(0), before = periodIncome(p).total;
    const v = Math.round(net);
    if (onlyMonth) S.periodIncomes[p.key] = v;
    else {
      if (S.incomes.length) { S.incomes[0].amount = v; if (/^Příjem$/.test(S.incomes[0].name)) S.incomes[0].name = 'Výplata (čistá)'; }
      else S.incomes.push({ id: uid(), name: 'Výplata (čistá)', amount: v });
      if (S.periodIncomes[p.key] === v) delete S.periodIncomes[p.key];
    }
    absorbRest(); captureWeights(); save();
    toast(`${onlyMonth ? 'Příjem tento měsíc' : 'Pravidelný příjem'}: ${kc(v)}${before !== periodIncome(p).total ? ` (dřív ${kc(before)})` : ''}`);
  }
  f.addEventListener('input', calc); f.addEventListener('change', calc);
  calc();
}

function recurringCard() {
  const list = [...S.recurring].sort((a, b) => nextDue(a).localeCompare(nextDue(b)));
  const month = list.reduce((t, r) => t + perMonth(r), 0);
  // fixní kategorie, jejichž rozpočet nesedí se součtem plateb
  const byCat = {};
  for (const r of list) byCat[r.catId] = (byCat[r.catId] || 0) + perMonth(r);
  const fits = Object.entries(byCat).map(([id, v]) => [cat(id), Math.round(v / 10) * 10]).filter(([c, v]) => c && !c.archived && c.type === 'Fixní' && c.plan !== v);
  return `<div class="card">
    <div class="row"><h2>Předplatné a pravidelné platby</h2>${list.length ? `<span class="small muted">měsíčně ≈ ${kc(month)}</span>` : ''}</div>
    ${list.length ? list.map(r => { const c = cat(r.catId); return `<button type="button" class="rec-row" data-rec="${r.id}">
      ${badge({ ...(c || {}), name: r.name })}
      <span class="nm">${esc(r.name)}<span class="sub">${FREQ[r.every]} · další ${fmtDate(nextDue(r))}${nextDue(r) < todayISO() ? ' (po splatnosti)' : ''}${c ? ' · ' + esc(c.name) : ''}</span></span>
      <span class="amt">${r.orig ? origTxt(r.orig) : kc(r.amount)}${r.orig ? `<span class="sub">≈ ${kc(expAmount(r))}</span>` : ''}</span></button>`; }).join('')
      : '<p class="small muted" style="margin:0">Spotify, telefon, nájem, taneční… Zadej je jednou a každá platba se sama objeví v očekávaných výdajích.</p>'}
    ${list.length ? `<div class="row small muted" style="padding-top:8px"><span>Za rok celkem</span><span>${kc(month * 12)}</span></div>` : ''}
    ${fits.map(([c, v]) => `<button type="button" class="chip" style="margin-top:8px" data-rec-fit="${c.id}" data-v="${v}">Nastavit rozpočet ${esc(c.name)} na ${kc(v)} (teď ${kc(c.plan)})</button>`).join('')}
    <div class="btn-row"><button type="button" class="btn ghost" id="rec-add">Přidat pravidelnou platbu</button></div>
  </div>`;
}

function openRecurringSheet(id) {
  const fixed = activeCats().find(c => c.type === 'Fixní') || activeCats()[0];
  const r = id ? S.recurring.find(x => x.id === id) : { name: '', amount: '', every: 'm', next: todayISO(), catId: fixed?.id };
  const due = id ? nextDue(r) : r.next;
  const paid = id ? S.expenses.filter(e => e.recurringId === id).sort((a, b) => b.date.localeCompare(a.date)) : [];
  openSheet(`<h3>${id ? 'Upravit' : 'Nová'} pravidelná platba</h3>
    <label>Název<input name="name" value="${esc(r.name)}" placeholder="např. Spotify, telefon, nájem" required></label>
    ${moneyField('Částka', 'amount', r.orig ? r.orig.amount : r.amount, r.orig ? r.orig.cur : 'CZK')}
    <label>Jak často</label>
    <div class="type-pick">${Object.entries(FREQ).map(([k, t]) => `<label><input type="radio" name="every" value="${k}" ${k === r.every ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
    <div class="two"><label>Další platba<input name="next" type="date" value="${due}" required></label>
    <label>Kategorie<select name="cat">${catOptions(r.catId)}</select></label></div>
    <p class="small muted" style="margin:0">Platba se sama přidá do očekávaných výdajů, jakmile spadne do aktuálního období nebo do data, kdy ti peníze musí vystačit. Po zaplacení ji ťukneš na obrazovce Přidat a další termín se naplánuje sám.</p>
    ${paid.length ? `<p class="small muted" style="margin:0">Naposledy zaplaceno ${fmtDate(paid[0].date)} (${kc(paid[0].amount)}), celkem ${paid.length}×.</p>` : ''}`,
  async fd => {
    const name = fd.get('name').trim(); if (!name) return false;
    const m = await readField(fd, 'amount'); if (!m || !(m.czk > 0)) return false;
    const next = fd.get('next') || todayISO();
    const v = { name, amount: m.czk, orig: m.orig || undefined, every: fd.get('every') || 'm', next, day: parseISO(next).getDate(), catId: fd.get('cat') };
    if (!v.orig) delete v.orig;
    if (id) {
      // čekající (nezaplacené) výskyty se vytvoří znovu podle nových údajů
      S.expected = S.expected.filter(e => e.recurringId !== id);
      Object.assign(r, v); if (!v.orig) delete r.orig;
    } else S.recurring.push({ id: uid(), ...v });
    save();
    toast(id ? 'Pravidelná platba upravena' : `${esc(name)} přidáno – ${FREQ[v.every]}, další ${fmtDate(next)}`);
  },
  id ? () => {
    S.recurring = S.recurring.filter(x => x.id !== id);
    S.expected = S.expected.filter(e => e.recurringId !== id);
    save(); toast('Pravidelná platba smazána');
  } : null);
}

function suggestionTable(sg) {
  if (!sg.ok) return `<p class="small warn">${esc(sg.reason)}</p>`;
  return `<table class="suggest" style="margin-top:12px">
    <tr><th>Kategorie</th><th>Průměr</th><th>Teď</th><th>Návrh</th></tr>
    ${sg.rows.map(r => `<tr><td>${esc(r.c.name)}</td><td class="muted">${r.c.id === restTarget()?.id ? 'zbytek' : kc(r.avg)}</td><td>${kc(r.old)}</td>
      <td class="${r.next > r.old ? (r.c.id === restTarget()?.id ? 'down' : 'up') : r.next < r.old ? (r.c.id === restTarget()?.id ? 'up' : 'down') : ''}"><b>${kc(r.next)}</b></td></tr>`).join('')}
  </table>
  <p class="small muted">Spočítáno z ${sg.span} dní zápisů, přepočteno na délku období.${sg.fewData ? ' <span class="warn">Málo dat – návrh je jen orientační.</span>' : ''}${sg.overBy ? ` <span class="bad">Fixní položky přesahují příjem o ${kc(sg.overBy)}.</span>` : ''}</p>
  <div class="btn-row"><button type="button" class="btn" id="sg-apply">Použít návrh</button><button type="button" class="btn ghost" id="sg-cancel">Zrušit</button></div>`;
}

/* ---------- sheets (dialogy) ---------- */
const sheet = () => $('#sheet');
$('#sheet').addEventListener('close', () => { const t = $('#toast'); if (t.parentNode !== document.body) document.body.appendChild(t); });
function openSheet(html, onSubmit, onDelete) {
  const f = $('#sheet-form');
  f.innerHTML = html + `<div class="btn-row"><button type="submit" class="btn" value="ok">Uložit</button><button type="button" class="btn ghost" data-close>Zavřít</button></div>`
    + (onDelete ? `<button type="button" class="btn danger" data-del>Smazat</button>` : '');
  f.onsubmit = async e => { e.preventDefault(); if (await onSubmit(new FormData(f)) !== false) { sheet().close(); render(); } };
  $('[data-close]', f).onclick = () => sheet().close();
  if (onDelete) $('[data-del]', f).onclick = () => { onDelete(); sheet().close(); render(); };
  sheet().showModal();
  const h = $('h3', f); if (h) { h.tabIndex = -1; h.focus(); }   // ať hned nevyskočí klávesnice
}
const catOptions = sel => S.categories.filter(c => !c.archived || c.id === sel)
  .map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('');

function openExpenseSheet(id) {
  const x = S.expenses.find(e => e.id === id);
  openSheet(`<h3>Upravit výdaj</h3>
    <label>Popis<input name="desc" value="${esc(x.desc)}"></label>
    <div class="two">${moneyField('Částka', 'amount', x.orig ? x.orig.amount : x.amount, x.orig ? x.orig.cur : 'CZK')}
    <label>Datum<input name="date" type="date" value="${x.date}"></label></div>
    ${x.orig ? `<p class="small muted" style="margin:0">= ${kcx(x.amount)} podle kurzu ${x.orig.rate.toLocaleString('cs-CZ')} ze dne ${fmtDate(x.orig.rateDate || x.date)}. Když změníš částku nebo měnu, přepočítá se aktuálním kurzem.</p>` : ''}
    <label>Kategorie<select name="cat">${catOptions(x.catId)}</select></label>
    <label>Placeno</label>
    <div class="type-pick">${[['main', 'Z účtu'], ['cash', 'Hotově'], ...(x.orig && (S.fxCash[x.orig.cur] || x.src === 'fx') ? [['fx', 'Hotově ' + x.orig.cur]] : [])].map(([v, t]) => `<label><input type="radio" name="src" value="${v}" ${(x.src || 'main') === v ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>`,
  async fd => {
    if (fd.get('src') === 'cash' || fd.get('src') === 'fx') x.src = fd.get('src'); else delete x.src;
    const newAmt = parseFloat(String(fd.get('amount')).replace(/\s/g, '').replace(',', '.')), newCur = fd.get('amountCur');
    const unchanged = x.orig ? newAmt === x.orig.amount && newCur === x.orig.cur : newAmt === x.amount && newCur === 'CZK';
    if (!unchanged) {
      const m = await readField(fd, 'amount'); if (!m || !(m.czk > 0)) return false;
      x.amount = m.czk; if (m.orig) x.orig = m.orig; else delete x.orig;
    }
    Object.assign(x, { desc: fd.get('desc').trim() || x.desc, date: fd.get('date') || x.date, catId: fd.get('cat') }); save();
  },
  () => {
    S.expenses = S.expenses.filter(e => e.id !== id); save();
    toast('Výdaj smazán', { label: 'Zpět', fn: () => { S.expenses.push(x); save(); render(); } });
  });
}

function openTransferSheet(from, to) {
  const opt = sel => Object.entries(ACC_NAMES).map(([k, n]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${n}</option>`).join('');
  openSheet(`<h3>Přesun peněz</h3>
    <p class="small muted" style="margin:0">Výběr z bankomatu, převod na spořicí účet a zpět. Nejde o výdaj – jen se přesouvají peníze.</p>
    <div class="two"><label>Odkud<select name="from">${opt(from)}</select></label><label>Kam<select name="to">${opt(to)}</select></label></div>
    <div class="two">${moneyField('Částka', 'amount', '', S.settings.cur || 'CZK')}<label>Datum<input name="date" type="date" value="${todayISO()}"></label></div>`,
  async fd => {
    if (fd.get('from') === fd.get('to')) return false;
    const m = await readField(fd, 'amount'); if (!m || !(m.czk > 0)) return false;
    const a = m.czk;
    S.transfers.push({ id: uid(), from: fd.get('from'), to: fd.get('to'), amount: a, ...(m.orig ? { orig: m.orig } : {}), date: fd.get('date') || todayISO(), ts: Date.now() });
    save(); toast(`Přesunuto ${kc(a)}: ${ACC_NAMES[fd.get('from')]} → ${ACC_NAMES[fd.get('to')]}`);
  });
}

function openFxSheet(cur) {
  const all = [...new Set(['EUR', 'USD', 'GBP', 'PLN', 'HUF', 'CHF', ...Object.keys(RATES?.r || {}).sort()])].filter(c => c !== 'CZK');
  const v = cur ? fxBalance(cur) : '';
  openSheet(`<h3>${cur ? 'Hotovost ' + cur : 'Přidat hotovost v cizí měně'}</h3>
    <p class="small muted" style="margin:0">Napiš, kolik bankovek a mincí v té měně máš. Když se stav rozejde se skutečností, prostě ho přepiš.</p>
    <div class="two"><label>Měna<select name="cur" ${cur ? 'disabled' : ''}>${all.map(c => `<option value="${c}" ${c === (cur || 'EUR') ? 'selected' : ''}>${c} – ${esc(curName(c))}</option>`).join('')}</select></label>
    <label>Kolik máš<input name="amount" inputmode="decimal" value="${v === '' ? '' : fmtNum(v)}" placeholder="např. 50" required></label></div>`,
  fd => {
    const c = cur || fd.get('cur');
    const a = parseFloat(String(fd.get('amount')).replace(/\s/g, '').replace(',', '.'));
    if (!(a >= 0)) return false;
    S.fxCash[c] = { balance: a, setAt: Date.now(), setDate: todayISO() };
    save(); toast(`Hotovost ${fxTxt(a, c)}`);
  },
  cur ? () => { delete S.fxCash[cur]; save(); toast(`Hotovost ${cur} odebrána`); } : null);
}

function openFxExchangeSheet(cur) {
  const have = fxBalance(cur);
  const czkOf = a => toCZK(a, cur)?.czk || 0;
  openSheet(`<h3>Rozměnit / vložit ${cur}</h3>
    <p class="small muted" style="margin:0">Bankomat nebo směnárna obvykle dá o něco míň než oficiální kurz – napiš, kolik jsi opravdu dostal(a).</p>
    <div class="two"><label>Kolik ${cur} (máš ${fxTxt(have, cur)})<input name="fx" inputmode="decimal" value="${fmtNum(have)}"></label>
    <label>Dostal(a) jsi Kč<input name="czk" inputmode="decimal" value="${Math.floor(czkOf(have))}"></label></div>
    <label>Kam</label>
    <div class="type-pick"><label><input type="radio" name="to" value="main" checked><span>Vklad na účet</span></label><label><input type="radio" name="to" value="cash"><span>Do hotovosti v Kč</span></label></div>
    <div class="two"><label>Datum<input name="date" type="date" value="${todayISO()}"></label><span></span></div>
    <p class="small muted" id="fx-rate" style="margin:0"></p>`,
  fd => {
    const fx = parseFloat(String(fd.get('fx')).replace(/\s/g, '').replace(',', '.'));
    const czk = parseFloat(String(fd.get('czk')).replace(/\s/g, '').replace(',', '.'));
    if (!(fx > 0) || !(czk >= 0) || fx > have + 0.001) return false;
    const to = fd.get('to');
    S.transfers.push({ id: uid(), from: 'fx:' + cur, to, amount: czk, fxAmount: fx, cur, date: fd.get('date') || todayISO(), ts: Date.now() });
    save();
    const r = accountStatus() ? replanFromAccount() : null;
    toast(`${fxTxt(fx, cur)} → ${kc(czk)} ${to === 'main' ? 'na účet' : 'do hotovosti'}`);
    if (r) replanToast(r);
  });
  const f = $('#sheet-form');
  const upd = e => {
    const fx = parseFloat(String(f.fx.value).replace(',', '.')) || 0;
    if (e?.target === f.fx) f.czk.value = Math.floor(czkOf(fx));
    const czk = parseFloat(String(f.czk.value).replace(',', '.')) || 0;
    const off = czkOf(fx);
    $('#fx-rate').textContent = fx > have + 0.001 ? `Máš jen ${fxTxt(have, cur)}.` : fx && off ? `Kurz ${(czk / fx).toLocaleString('cs-CZ', { maximumFractionDigits: 3 })} Kč/${cur} (oficiální ${(off / fx).toLocaleString('cs-CZ', { maximumFractionDigits: 3 })})${czk < off ? `, poplatek ≈ ${kc(off - czk)}` : ''}.` : '';
  };
  f.fx.addEventListener('input', upd); f.czk.addEventListener('input', upd); upd();
}

function openCurrencySheet() {
  const cur = S.settings.cur || 'CZK';
  const all = Object.keys(RATES?.r || {}).sort();
  const btn = c => `<button type="button" class="chip ${c === cur ? 'on' : ''}" data-cur="${c}" title="${esc(curName(c))}">${c}</button>`;
  openSheet(`<h3>Měna</h3>
    <p class="small muted" style="margin:0">Částka se převede na Kč aktuálním kurzem v okamžiku zápisu. Původní částka zůstane vidět v historii.${RATES ? ` Kurzy ze dne ${fmtDate(RATES.date)}.` : ''}</p>
    <div class="cur-list">${COMMON_CUR.map(btn).join('')}</div>
    <input id="cur-search" placeholder="Hledat měnu (např. NOK, THB, Kanada)" autocomplete="off">
    <div class="cur-list" id="cur-all"></div>`, () => {});
  $('#sheet-form [type=submit]').remove();
  const list = q => all.filter(c => !q || c.toLowerCase().includes(q) || curName(c).toLowerCase().includes(q)).slice(0, 60).map(btn).join('');
  const bind = () => $$('#sheet-form [data-cur]').forEach(b => b.onclick = () => {
    S.settings.cur = b.dataset.cur; save(); sheet().close(); fetchRates().then(renderAdd); renderAdd();
  });
  $('#cur-all').innerHTML = list(''); bind();
  $('#cur-search').oninput = e => { $('#cur-all').innerHTML = list(e.target.value.trim().toLowerCase()); bind(); };
  if (!all.length) fetchRates(true).then(() => { $('#cur-all').innerHTML = list(''); bind(); });
}

function openExpectedSheet(id) {
  const x = id ? S.expected.find(e => e.id === id) : { desc: '', amount: '', date: '', catId: (activeCats().find(c => c.type === 'Rezerva') || activeCats()[0])?.id };
  openSheet(`<h3>${id ? 'Upravit' : 'Přidat'} očekávaný výdaj</h3>
    <p class="small muted" style="margin:0">Odečte se dopředu z volných peněz i z rozpočtu kategorie, takže denní a měsíční limity s ním už počítají. Částku můžeš zadat i v cizí měně – přepočítává se vždy aktuálním kurzem. Až ho zaplatíš, ťukni na „Zaplaceno“ a zapíše se jako výdaj.</p>
    <label>Popis<input name="desc" value="${esc(x.desc)}" placeholder="např. Nájem" required></label>
    <div class="two">${moneyField('Částka', 'amount', x.orig ? x.orig.amount : x.amount, x.orig ? x.orig.cur : 'CZK')}
    <label>Kdy (nepovinné)<input name="date" type="date" value="${x.date || ''}"></label></div>
    <label>Kategorie (sníží její zbytek v daném měsíci)<select name="cat">${catOptions(x.catId)}</select></label>`,
  async fd => {
    const desc = fd.get('desc').trim();
    if (!desc) return false;
    const m = await readField(fd, 'amount'); if (!m || !(m.czk > 0)) return false;
    // cizí měna: částka se drží v původní měně a do Kč se přepočítává vždy aktuálním kurzem
    const v = { desc, amount: m.czk, orig: m.orig || undefined, date: fd.get('date') || '', catId: fd.get('cat') };
    if (id) Object.assign(x, v); else S.expected.push({ id: uid(), ...v });
    save();
  },
  id ? () => { S.expected = S.expected.filter(e => e.id !== id); save(); } : null);
}

function openIncomeSheet(id) {
  const x = id ? S.extraIncomes.find(e => e.id === id) : { desc: '', amount: '', date: todayISO() };
  openSheet(`<h3>${id ? 'Upravit' : 'Přidat'} jednorázový příjem</h3>
    <p class="small muted" style="margin:0">Přičte se k rozpočtu období, do kterého spadá datum (např. dárek, brigáda, vratka).</p>
    <label>Popis<input name="desc" value="${esc(x.desc)}" placeholder="např. Brigáda"></label>
    <div class="two">${moneyField('Částka', 'amount', x.orig ? x.orig.amount : x.amount, x.orig ? x.orig.cur : 'CZK')}
    <label>Datum<input name="date" type="date" value="${x.date}"></label></div>`,
  async fd => {
    const m = await readField(fd, 'amount'); if (!m || !(m.czk > 0)) return false;
    const v = { desc: fd.get('desc').trim() || 'Příjem', amount: m.czk, orig: m.orig || undefined, date: fd.get('date') || todayISO() };
    if (id) Object.assign(x, v); else S.extraIncomes.push({ id: uid(), ts: Date.now(), ...v });
    save();
  },
  id ? () => { S.extraIncomes = S.extraIncomes.filter(e => e.id !== id); save(); } : null);
}

function openCategorySheet(id) {
  const c = id ? cat(id) : { name: '', type: 'Proměnlivé', plan: 0, note: '' };
  const used = id && S.expenses.some(x => x.catId === id);
  const inc = periodIncome(period(0)).total;
  const cur = id ? colorOf(c) : PALETTE.find(col => !activeCats().some(x => colorOf(x) === col)) || PALETTE[0];
  const mx = niceMax(Math.max(inc, c.plan));
  openSheet(`<h3>${id ? 'Upravit kategorii' : 'Nová kategorie'}</h3>
    <label>Název<input name="name" value="${esc(c.name)}" placeholder="např. Kavárny, Doprava, Dárky" required></label>
    <label>Typ</label>
    <div class="type-pick">${TYPES.map(t => `<label><input type="radio" name="type" value="${t}" ${t === c.type ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
    <p class="small muted" id="type-hint" style="margin:0">${TYPE_HINT[c.type]}</p>
    <label>Jak se utrácí</label>
    <div class="type-pick">${Object.entries(SPREAD).map(([k, t]) => `<label><input type="radio" name="spread" value="${k}" ${k === spreadOf(c) ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
    <p class="small muted" id="spread-hint" style="margin:0">${SPREAD_HINT[spreadOf(c)]}</p>
    <div class="sl-head"><span class="nm">Rozpočet na měsíc</span><input class="num" name="plan" inputmode="decimal" value="${c.plan}" id="cat-plan"></div>
    ${slider('id="cat-plan-sl" aria-label="Rozpočet na měsíc"', c.plan, mx)}
    <label>Barva<span class="swatches">${PALETTE.map(col => `<label class="sw" style="--c:${col}"><input type="radio" name="color" value="${col}" ${col === cur ? 'checked' : ''}><i></i></label>`).join('')}</span></label>
    <label>Poznámka (nepovinné)<input name="note" value="${esc(c.note || '')}"></label>`,
  fd => {
    const v = { name: fd.get('name').trim(), color: fd.get('color') || undefined, type: fd.get('type'), spread: fd.get('spread') || undefined, plan: Math.max(0, parseFloat(String(fd.get('plan')).replace(/\s/g, '').replace(',', '.')) || 0), note: fd.get('note').trim() };
    if (!v.name) return false;
    const planBefore = id ? c.plan : null;
    const { plan, ...rest } = v;
    let obj = c;
    if (id) Object.assign(c, rest); else { obj = { id: uid(), archived: false, ...rest, plan: 0 }; S.categories.push(obj); }
    if (plan !== planBefore) { const h = recordPlan(); histMuted = true; try { setPlanManually(obj, plan); } finally { histMuted = false; } labelPlan(h, `${obj.name} ${kc(obj.plan)}`); } else { absorbRest(); captureWeights(); }
    save();
    if (!id) toast(`Kategorie ${esc(v.name)} přidána – najdeš ji i na obrazovce Přidat`);
  },
  id ? () => {
    if (used) { c.archived = true; toast('Kategorie archivována (výdaje zůstaly v historii)'); }
    else S.categories = S.categories.filter(x => x.id !== id);
    save();
  } : null);
  const f = $('#sheet-form');
  $$('input[name="type"]', f).forEach(r => r.onchange = () => {
    $('#type-hint').textContent = TYPE_HINT[r.value];
    if (!c.spread) { const d = r.value === 'Proměnlivé' ? 'day' : 'once'; $(`input[name="spread"][value="${d}"]`, f).checked = true; $('#spread-hint').textContent = SPREAD_HINT[d]; }
  });
  $$('input[name="spread"]', f).forEach(r => r.onchange = () => { $('#spread-hint').textContent = SPREAD_HINT[r.value]; });
  const sl = $('#cat-plan-sl'), fld = $('#cat-plan');
  sl.addEventListener('input', () => { slFill(sl); fld.value = sl.value; });
  fld.addEventListener('input', () => { const v = parseFloat(fld.value.replace(/\s/g, '').replace(',', '.')) || 0; if (v > +sl.max) sl.max = niceMax(v); sl.value = v; slFill(sl); });
  if (!id) setTimeout(() => $('input[name="name"]', f).focus(), 50);
}

/* uživatel/rozpocet-data podle adresy aplikace (uzivatel.github.io) */
const defaultRepo = () => { const m = location.hostname.match(/^([\w-]+)\.github\.io$/); return m ? m[1] + '/rozpocet-data' : ''; };

function openSettings() {
  const s = S.settings;
  openSheet(`<h3>Nastavení</h3>
    <div class="two"><label>Období začíná dnem (výplata)<input name="startDay" type="number" min="1" max="31" value="${s.startDay}"></label>
    <label>Auto-plán z posledních (měsíců)<input name="autoMonths" type="number" min="1" max="12" value="${s.autoMonths}"></label></div>
    <h3 style="margin-top:6px">Záloha do cloudu</h3>
    <p class="small" id="sync-status"></p>
    <p class="small muted" style="margin:0">Data se po každé změně automaticky uloží do tvého <b>soukromého</b> GitHub repozitáře a při otevření aplikace se z něj stáhnou. Když aplikaci smažeš nebo otevřeš na jiném zařízení, po připojení se vše obnoví.</p>
    <label>Repozitář<input id="sync-repo" value="${esc(SYNC?.repo || defaultRepo())}" placeholder="uživatel/rozpocet-data" autocapitalize="off" autocorrect="off"></label>
    <label>Token<input id="sync-token" type="password" value="${esc(SYNC?.token || '')}" placeholder="github_pat_…" autocapitalize="off" autocorrect="off"></label>
    <p class="small muted" style="margin:0"><a href="https://github.com/settings/personal-access-tokens/new?name=Rozpocet%20app&description=Zaloha%20dat%20aplikace%20Rozpocet&expires_in=none&contents=write" target="_blank" rel="noopener">Vytvořit token na GitHubu</a> – u „Repository access“ vyber jen svůj datový repozitář, oprávnění <i>Contents: Read and write</i>.</p>
    <div class="btn-row"><button type="button" class="btn" id="sync-connect">${syncOn() ? 'Zálohovat teď' : 'Připojit'}</button>${syncOn() ? '<button type="button" class="btn ghost" id="sync-off">Odpojit</button>' : ''}</div>
    <p class="small" id="sync-msg" style="margin:0" role="alert"></p>
    <h3 style="margin-top:6px">Soubor</h3>
    <div class="btn-row"><button type="button" class="btn ghost" id="exp-json">Záloha (JSON)</button><button type="button" class="btn ghost" id="exp-csv">Export CSV</button></div>
    <label class="btn ghost" style="text-align:center;flex-direction:row;justify-content:center;color:var(--accent)">Načíst zálohu / import<input id="imp" type="file" accept="application/json,.json" class="visually-hidden"></label>
    ${S.categories.some(c => c.archived) ? `<details><summary class="small muted">Archivované kategorie</summary>${S.categories.filter(c => c.archived).map(c => `<div class="row small" style="padding:4px 0">${esc(c.name)}<button type="button" class="chip" data-unarch="${c.id}">Obnovit</button></div>`).join('')}</details>` : ''}
    <button type="button" class="btn danger" id="wipe">Smazat všechna data</button>
    <button type="button" class="btn ghost" data-hard-reload>Obnovit aplikaci (načíst nejnovější verzi)</button>
    <p class="version" style="margin:4px 0 0">Verze ${APP_VERSION}${RATES ? ` · kurzy ze dne ${fmtDate(RATES.date)}` : ''}</p>`,
  fd => {
    s.startDay = Math.min(31, Math.max(1, parseInt(fd.get('startDay')) || 1));
    s.autoMonths = Math.min(12, Math.max(1, parseInt(fd.get('autoMonths')) || 3));
    save();
  });
  updateSyncBadge(); bindHardReload();
  $('#sync-connect').onclick = async () => {
    const cfg = { repo: $('#sync-repo').value.trim().replace(/^https:\/\/github.com\//, '').replace(/\/$/, ''), token: $('#sync-token').value.trim() };
    const msg = t => { const m = $('#sync-msg'); m.textContent = t; m.className = 'small' + (t ? ' bad' : ''); };
    if (!/^[\w.-]+\/[\w.-]+$/.test(cfg.repo)) return msg('Vyplň repozitář ve tvaru uživatel/název, např. ' + (defaultRepo() || 'uzivatel/rozpocet-data') + '.');
    if (!cfg.token) return msg('Vlož token (začíná github_pat_).');
    msg('');
    const btn = $('#sync-connect'); btn.disabled = true; btn.textContent = 'Připojuji…';
    try {
      const { data } = await pullRemote(cfg);
      const fresh = !SYNC?.repo || SYNC.repo !== cfg.repo;
      SYNC = { ...(fresh ? {} : SYNC), ...cfg, lastError: null }; saveSync();
      const restore = !!(data && fresh && !S.expenses.length);   // prázdný telefon → vezmi celou zálohu
      if (restore) { S = migrate(data); resetSeen(); localStorage.setItem(KEY, JSON.stringify(S)); }
      await syncNow();
      if (!SYNC.lastError) toast(restore ? `Obnoveno ze zálohy: ${S.expenses.length} výdajů` : data ? 'Spojeno se zálohou a sloučeno' : 'Záloha zapnutá');
      sheet().close(); render();
    } catch (e) { msg(String(e.message || e)); btn.disabled = false; btn.textContent = 'Připojit'; }
  };
  $('#sync-off')?.addEventListener('click', () => { SYNC = null; localStorage.removeItem(SYNC_KEY); sheet().close(); render(); toast('Záloha vypnutá (data v telefonu zůstala)'); });
  $('#exp-json').onclick = () => download(`rozpocet-${todayISO()}.json`, JSON.stringify(S, null, 1), 'application/json');
  $('#exp-csv').onclick = () => {
    const rows = [['Datum', 'Popis', 'Částka (Kč)', 'Kategorie']].concat(
      [...S.expenses].sort((a, b) => a.date.localeCompare(b.date)).map(x => [x.date, x.desc, String(x.amount).replace('.', ','), cat(x.catId)?.name || '']));
    download(`vydaje-${todayISO()}.csv`, '﻿' + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\n'), 'text/csv');
  };
  $('#imp').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = migrate(JSON.parse(await f.text()));
      if (!Array.isArray(data.categories) || !Array.isArray(data.expenses)) throw new Error('bad');
      const merge = S.expenses.length && confirm(`Sloučit s existujícími daty?\n\nOK = přidat (${data.expenses.length} výdajů)\nZrušit = nahradit vše`);
      if (merge) {
        const ids = new Set(S.expenses.map(x => x.id));
        for (const c of data.categories) if (!cat(c.id)) S.categories.push(c);
        for (const x of data.expenses) if (!ids.has(x.id)) S.expenses.push(x);
        const iids = new Set(S.extraIncomes.map(x => x.id));
        for (const x of data.extraIncomes) if (!iids.has(x.id)) S.extraIncomes.push(x);
        S.periodIncomes = { ...data.periodIncomes, ...S.periodIncomes };
        const eids = new Set(S.expected.map(x => x.id));
        for (const x of data.expected) if (!eids.has(x.id)) S.expected.push(x);
        if (S.account.balance == null) S.account = data.account;
        for (const k of ['cash', 'savings']) if (S[k].balance == null) S[k] = data[k];
        const tids = new Set(S.transfers.map(x => x.id));
        for (const x of data.transfers) if (!tids.has(x.id)) S.transfers.push(x);
      } else { S = data; resetSeen(); }
      save(); sheet().close(); toast(`Načteno: ${data.expenses.length} výdajů`); render();
    } catch { toast('Soubor se nepodařilo načíst'); }
  };
  $$('[data-unarch]').forEach(b => b.onclick = () => { cat(b.dataset.unarch).archived = false; save(); sheet().close(); render(); });
  $('#wipe').onclick = () => {
    if (confirm('Opravdu smazat všechny výdaje, kategorie a nastavení v tomto telefonu?' + (syncOn() ? ' Záloha v cloudu se tím smaže taky.' : ' Tohle nejde vrátit.'))) { S = migrate(defaults()); save(); sheet().close(); render(); }
  };
}

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* =========================================================
   STATISTIKY – dlouhodobé trendy a grafy (vlastní SVG, funguje offline)
   ========================================================= */
let statsRange = 6;
const spendOnly = x => !isSaving(x);              // převody na spořák nejsou útrata
const sum = a => a.reduce((s, v) => s + v, 0);
const pct = (a, b) => b ? (a - b) / b * 100 : null;
const pctTxt = p => p == null ? '' : `${p > 0 ? '+' : '−'}${Math.abs(Math.round(p))} %`;
const shortK = n => Math.abs(n) >= 1000 ? (n / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: 1 }) + ' tis.' : Math.round(n).toLocaleString('cs-CZ');

/* sloupcový graf: items [{label, value, tip}], volitelně referenční čára (příjem) a klouzavý průměr */
function svgBars(items, { h = 150, ref = null, refLabel = '', ma = null, every = 1, unitTip = kc } = {}) {
  const W = 340, padL = 34, padB = 18, padT = 8, ph = h - padB - padT;
  const max = Math.max(1, ...items.map(i => i.value), ...(ma || []).filter(v => v != null), ref || 0) * 1.08;
  const y = v => padT + ph - v / max * ph;
  const bw = (W - padL) / items.length;
  const gap = Math.min(2, bw * .2);
  const grid = [0, .5, 1].map(f => { const v = max / 1.08 * f; return `<line x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${padL - 4}" y="${y(v) + 3}" class="ax" text-anchor="end">${shortK(v)}</text>`; }).join('');
  const bars = items.map((it, i) => {
    const x = padL + i * bw + gap / 2, w = Math.max(1, bw - gap), top = y(it.value);
    return `<g data-tip="${esc(it.tip || it.label + ': ' + unitTip(it.value))}"><rect x="${padL + i * bw}" y="${padT}" width="${bw}" height="${ph}" fill="transparent"/>
      ${it.value > 0 ? `<rect x="${x}" y="${top}" width="${w}" height="${padT + ph - top + 4}" rx="${Math.min(4, w / 2)}" class="bar" clip-path="url(#plot${h})"/>` : ''}</g>`;
  }).join('');
  const labels = items.map((it, i) => (i % every === 0 || i === items.length - 1) ? `<text x="${padL + i * bw + bw / 2}" y="${h - 4}" class="ax" text-anchor="middle">${esc(it.label)}</text>` : '').join('');
  const refLine = ref ? `<line x1="${padL}" x2="${W}" y1="${y(ref)}" y2="${y(ref)}" class="ref"/><text x="${W}" y="${y(ref) - 4}" class="ax" text-anchor="end">${esc(refLabel)}</text>` : '';
  const maLine = ma ? `<polyline class="ma" points="${ma.map((v, i) => v == null ? null : `${padL + i * bw + bw / 2},${y(v)}`).filter(Boolean).join(' ')}"/>` : '';
  return `<svg viewBox="0 0 ${W} ${h}" class="chart-svg" role="img"><defs><clipPath id="plot${h}"><rect x="0" y="0" width="${W}" height="${padT + ph}"/></clipPath></defs>${grid}${bars}${refLine}${maLine}${labels}</svg>`;
}

/* spojnicový graf pro zůstatky: series [{name, cls, pts:[{date, v}]}] */
function svgLines(series, h = 160) {
  const W = 340, padL = 38, padR = 8, padB = 18, padT = 10, ph = h - padB - padT;
  const all = series.flatMap(s => s.pts);
  const dates = [...new Set(all.map(p => p.date))].sort();
  const d0 = parseISO(dates[0]), d1 = parseISO(dates.at(-1));
  const span = Math.max(1, (d1 - d0) / DAY_MS);
  const vals = all.map(p => p.v);
  const lo = Math.min(0, ...vals), hi = Math.max(...vals) * 1.08 || 1;
  const x = d => padL + (parseISO(d) - d0) / DAY_MS / span * (W - padL - padR);
  const y = v => padT + ph - (v - lo) / (hi - lo) * ph;
  const grid = [lo, (lo + hi) / 2, hi / 1.08].map(v => `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${padL - 4}" y="${y(v) + 3}" class="ax" text-anchor="end">${shortK(v)}</text>`).join('');
  const lines = series.map(s => `<polyline class="ln ${s.cls}" points="${s.pts.map(p => `${x(p.date)},${y(p.v)}`).join(' ')}"/>` +
    (s.pts.length ? `<circle cx="${x(s.pts.at(-1).date)}" cy="${y(s.pts.at(-1).v)}" r="4" class="pt ${s.cls}"/>` : '')).join('');
  const hits = dates.map(d => `<rect data-tip="${esc(fmtDate(d) + ': ' + series.map(s => { const p = s.pts.find(p => p.date === d); return p ? s.name + ' ' + kc(p.v) : null; }).filter(Boolean).join(', '))}" x="${x(d) - 6}" y="${padT}" width="12" height="${ph}" fill="transparent"/>`).join('');
  return `<svg viewBox="0 0 ${W} ${h}" class="chart-svg" role="img">${grid}${lines}${hits}
    <text x="${padL}" y="${h - 4}" class="ax">${fmtDate(dates[0])}</text><text x="${W - padR}" y="${h - 4}" class="ax" text-anchor="end">${fmtDate(dates.at(-1))}</text></svg>`;
}

const chartCard = (title, sub, svg, legend = '') =>
  `<div class="card chart"><h2>${title}</h2>${sub ? `<p class="small muted" style="margin:-4px 0 6px">${sub}</p>` : ''}${legend}${svg}<div class="cap small muted">Ťukni na graf pro detail</div></div>`;

function renderStats() {
  const body = $('#stats-body');
  const ex = S.expenses.filter(spendOnly);
  $('#stats-range').innerHTML = [3, 6, 12].map(n => `<button type="button" class="chip ${statsRange === n ? 'on' : ''}" data-range="${n}">${n} měsíců</button>`).join('');
  $$('#stats-range .chip').forEach(b => b.onclick = () => { statsRange = +b.dataset.range; renderStats(); });
  if (!ex.length) { body.innerHTML = '<div class="empty">Zatím tu nic není. Statistiky se ukážou, jakmile zapíšeš pár výdajů.</div>'; return; }

  const today = todayISO();
  const daysAgo = n => iso(new Date(Date.now() - n * DAY_MS));
  const inRange = (a, b) => ex.filter(x => x.date > a && x.date <= b);
  // KPI: posledních 30 dní vs 30 dní předtím
  const last30 = sum(inRange(daysAgo(30), today).map(x => x.amount));
  const prev30 = sum(inRange(daysAgo(60), daysAgo(30)).map(x => x.amount));
  const ch30 = pct(last30, prev30);

  // měsíce (rozpočtová období)
  const periods = [];
  for (let i = statsRange - 1; i >= 0; i--) periods.push(period(-i));
  const firstDate = ex.map(x => x.date).sort()[0];
  const per = periods.filter(p => p.end >= firstDate).map(p => {
    const e = ex.filter(x => inPeriod(p, x.date));
    const spent = sum(e.map(x => x.amount));
    const inc = periodIncome(p).total;
    const label = parseISO(p.start).toLocaleDateString('cs-CZ', { month: 'short' }).replace('.', '');
    return { p, spent, inc, label, rate: inc ? (inc - spent) / inc * 100 : null };
  });
  const complete = per.filter(r => r.p.end < today);
  const avgMonth = complete.length ? sum(complete.map(r => r.spent)) / complete.length : null;
  const rates = complete.filter(r => r.rate != null);
  const avgRate = rates.length ? sum(rates.map(r => r.rate)) / rates.length : null;

  // dny v týdnu (průměr na den za zvolené období)
  const since = periods[0].start;
  const exR = ex.filter(x => x.date >= since);
  const wdSum = Array(7).fill(0), wdCnt = Array(7).fill(0);
  const startD = parseISO(firstDate > since ? firstDate : since);
  for (let d = new Date(startD); iso(d) <= today; d.setDate(d.getDate() + 1)) wdCnt[d.getDay()]++;
  for (const x of exR) wdSum[parseISO(x.date).getDay()] += x.amount;
  const wdOrder = [1, 2, 3, 4, 5, 6, 0], wdName = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];
  const wd = wdOrder.map(i => ({ label: wdName[i], value: wdCnt[i] ? wdSum[i] / wdCnt[i] : 0, tip: `${DOW[i]}: průměrně ${kc(wdCnt[i] ? wdSum[i] / wdCnt[i] : 0)}` }));
  const topWd = [...wd].sort((a, b) => b.value - a.value)[0];

  // posledních 60 dní po dnech + 7denní průměr
  const days = [];
  for (let i = 59; i >= 0; i--) { const d = daysAgo(i); days.push({ d, value: sum(ex.filter(x => x.date === d).map(x => x.amount)) }); }
  const ma = days.map((_, i) => i < 6 ? null : sum(days.slice(i - 6, i + 1).map(x => x.value)) / 7);

  // kategorie: průměr na měsíc + trend (poslední polovina vs první polovina období)
  const half = periods[Math.floor(periods.length / 2)].start;
  const spanDays = Math.max(1, dayDiff(firstDate > since ? firstDate : since, today) + 1);
  const cats = S.categories.filter(c => c.type !== 'Spoření').map(c => {
    const e = exR.filter(x => x.catId === c.id);
    const a1 = sum(e.filter(x => x.date < half).map(x => x.amount)), a2 = sum(e.filter(x => x.date >= half).map(x => x.amount));
    const d1 = Math.max(1, dayDiff(firstDate > since ? firstDate : since, half)), d2 = Math.max(1, dayDiff(half, today) + 1);
    return { c, monthly: sum(e.map(x => x.amount)) / spanDays * 30.44, trend: firstDate < half ? pct(a2 / d2, a1 / d1) : null };
  }).filter(r => r.monthly > 0).sort((a, b) => b.monthly - a.monthly);
  const catMax = Math.max(...cats.map(r => r.monthly), 1);

  // nejčastější položky
  const groups = new Map();
  for (const x of exR) {
    const d = String(x.desc || '').trim(); if (!d) continue;
    const k = d.toLowerCase();
    const g = groups.get(k) || { desc: d, n: 0, total: 0, recent: [], old: [] };
    g.n++; g.total += x.amount; (x.date >= half ? g.recent : g.old).push(x.amount);
    groups.set(k, g);
  }
  const top = [...groups.values()].filter(g => g.n >= 2).sort((a, b) => b.total - a.total).slice(0, 8);

  // zůstatky
  const snaps = S.snapshots;
  const balSeries = [
    { name: 'Účet + hotovost', cls: 's1', pts: snaps.filter(s => s.main != null || s.cash != null).map(s => ({ date: s.date, v: (s.main || 0) + (s.cash || 0) })) },
    { name: 'Spořicí účet', cls: 's2', pts: snaps.filter(s => s.savings != null).map(s => ({ date: s.date, v: s.savings })) },
  ].filter(s => s.pts.length);

  body.innerHTML = `
    <div class="stat-grid" style="margin:0 0 12px">
      <div class="stat card-ish"><div class="muted small">Průměrně za den (30 dní)</div><div class="v big2">${kc(last30 / 30)}</div><div class="small ${ch30 > 0 ? 'bad' : 'good'}">${ch30 == null ? '' : pctTxt(ch30) + ' oproti předchozím 30 dnům'}</div></div>
      <div class="stat card-ish"><div class="muted small">Průměrně za měsíc</div><div class="v big2">${avgMonth == null ? '–' : kc(avgMonth)}</div><div class="small muted">${complete.length} ${complete.length === 1 ? 'celý měsíc' : complete.length < 5 ? 'celé měsíce' : 'celých měsíců'}, bez spoření</div></div>
      <div class="stat card-ish"><div class="muted small">Ušetříš z příjmu</div><div class="v big2 ${avgRate < 0 ? 'bad' : ''}">${avgRate == null ? '–' : Math.round(avgRate) + ' %'}</div><div class="small muted">průměr dokončených měsíců</div></div>
      <div class="stat card-ish"><div class="muted small">Nejdražší den v týdnu</div><div class="v big2">${topWd.value ? DOW[wdOrder[wd.indexOf(topWd)]] : '–'}</div><div class="small muted">${topWd.value ? 'průměrně ' + kc(topWd.value) : ''}</div></div>
    </div>
    ${chartCard('Výdaje po měsících', 'Bez převodů na spoření. Čárkovaně příjem.', svgBars(per.map(r => ({ label: r.label, value: r.spent, tip: `${r.p.label}: utraceno ${kc(r.spent)} z příjmu ${kc(r.inc)}${r.rate != null ? ` (ušetřeno ${Math.round(r.rate)} %)` : ''}` })), { ref: per.length ? Math.max(...per.map(r => r.inc)) : null, refLabel: 'příjem' }))}
    ${chartCard('Posledních 60 dní', 'Sloupce = útrata za den, čára = průměr za posledních 7 dní.', svgBars(days.map(x => ({ label: fmtDate(x.d), value: x.value, tip: `${fmtDay(x.d)}: ${kc(x.value)}` })), { ma, every: 14, h: 140 }))}
    <div class="card"><h2>Kategorie – průměr za měsíc</h2><p class="small muted" style="margin:-4px 0 8px">Změna = druhá polovina zvoleného období proti první.</p>
      ${cats.map(r => `<div class="hbar"><div class="row small"><span>${badge(r.c, 'sm')}${esc(r.c.name)}</span><span><b>${kc(r.monthly)}</b>${r.trend != null && Math.abs(r.trend) >= 5 ? ` <span class="${r.trend > 0 ? 'bad' : 'good'}">${pctTxt(r.trend)}</span>` : ''}</span></div>
        <div class="progress"><i style="width:${r.monthly / catMax * 100}%;background:var(--s1)"></i>${r.c.plan ? `<span class="pace" style="left:${Math.min(100, r.c.plan / catMax * 100)}%" title="plán"></span>` : ''}</div></div>`).join('')}
      <p class="small muted" style="margin:6px 0 0">Svislá čárka = tvůj plán.</p></div>
    ${chartCard('Podle dne v týdnu', 'Průměrná útrata za jeden den.', svgBars(wd, { h: 130 }))}
    ${balSeries.length && snaps.length >= 2 ? chartCard('Vývoj zůstatků', 'Zaznamenává se automaticky každý den, kdy aplikaci otevřeš.',
      svgLines(balSeries), `<div class="legend small">${balSeries.map(s => `<span><i class="${s.cls}"></i>${s.name}</span>`).join('')}</div>`)
      : `<div class="card"><h2>Vývoj zůstatků</h2><p class="small muted" style="margin:0">${S.account.balance == null && S.savings.balance == null ? 'Zadej stav účtů v Plánu a aplikace začne každý den zaznamenávat jejich vývoj.' : 'Graf se ukáže od zítřka – stav se zaznamenává jednou denně.'}</p></div>`}
    ${top.length ? `<div class="card"><h2>Na co nejčastěji utrácíš</h2>
      <table class="suggest"><tr><th>Položka</th><th>Kolikrát</th><th>Průměr</th><th>Celkem</th></tr>
      ${top.map(g => { const r = g.recent.length ? sum(g.recent) / g.recent.length : null, o = g.old.length ? sum(g.old) / g.old.length : null, t = r != null && o != null ? pct(r, o) : null;
        return `<tr><td>${esc(g.desc)}</td><td>${g.n}×</td><td>${kc(g.total / g.n)}${t != null && Math.abs(t) >= 5 ? ` <span class="small ${t > 0 ? 'bad' : 'good'}">${pctTxt(t)}</span>` : ''}</td><td><b>${kc(g.total)}</b></td></tr>`; }).join('')}
      </table></div>` : ''}`;

  // ťuknutí / najetí na graf → detail pod grafem
  $$('#stats-body .chart').forEach(card => {
    const cap = $('.cap', card);
    const showTip = e => { const t = e.target.closest('[data-tip]'); if (t) { cap.textContent = t.dataset.tip; cap.classList.remove('muted'); $$('.on', card).forEach(x => x.classList.remove('on')); t.classList.add('on'); } };
    card.addEventListener('pointerdown', showTip);
    card.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') showTip(e); });
  });
}

/* ---------- aktualizace aplikace ---------- */
/* Zjistí verzi na serveru (obchází všechny cache). */
async function latestVersion() {
  const t = await (await fetch('app.js?check=' + Date.now(), { cache: 'no-store' })).text();
  return t.match(/APP_VERSION = '([\d.]+)'/)?.[1] || null;
}
async function checkUpdate() {
  try {
    const v = await latestVersion();
    const bar = $('#update-bar');
    if (v && v !== APP_VERSION) {
      bar.innerHTML = `<span>Je dostupná nová verze ${esc(v)}</span><button type="button" data-hard-reload>Obnovit</button>`;
      bar.hidden = false; bindHardReload();
    } else bar.hidden = true;
  } catch {}
}
/* Natvrdo načte nejnovější verzi: zazálohuje, smaže cache aplikace a service worker, znovu načte.
   Data (localStorage) zůstávají. */
async function hardReload() {
  toast('Načítám nejnovější verzi…');
  try { if (syncOn()) await Promise.race([syncNow(), new Promise(r => setTimeout(r, 4000))]); } catch {}
  try { for (const r of await navigator.serviceWorker?.getRegistrations?.() || []) await r.unregister(); } catch {}
  try { for (const k of await caches.keys()) await caches.delete(k); } catch {}
  location.replace(location.pathname + '?r=' + Date.now());
}
function bindHardReload() { $$('[data-hard-reload]').forEach(b => b.onclick = hardReload); }

/* ---------- wiring ---------- */
// sevření prsty (zoom) na iPhonu – aplikace se nemá přibližovat
document.addEventListener('gesturestart', e => e.preventDefault(), { passive: false });
document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });
$$('.tabbar button').forEach(b => b.onclick = () => { viewOffset = 0; show(b.dataset.view); });
$$('#keypad button').forEach(b => b.addEventListener('click', () => keypadPress(b.dataset.k)));
$$('[data-period]').forEach(b => b.onclick = () => { viewOffset = Math.min(0, viewOffset + +b.dataset.period); render(); });
$('#open-settings').onclick = openSettings;
$('#cur-chip').onclick = openCurrencySheet;
/* Pole pro datum leží neviditelně přes čip „Dnes“ – klepnutí ho trefí přímo a otevře systémový výběr data
   (na iPhonu showPicker() u skrytého pole nic neudělá). Na počítači kliknutí do pole kalendář samo neotevře. */
$('#date-input').addEventListener('click', e => {
  if (matchMedia('(pointer: coarse)').matches) return;
  try { e.target.showPicker?.(); } catch {}
});
$('#date-input').onchange = e => { entry.date = e.target.value && e.target.value !== todayISO() ? e.target.value : null; renderAdd(); };
$('#desc').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
$('#desc').addEventListener('input', syncClear);
/* popis je schovaný za tlačítkem, aby se omylem neotevírala systémová klávesnice */
const syncDesc = () => { const has = !!$('#desc').value; $('#desc').classList.toggle('desc-hidden', !has && document.activeElement !== $('#desc')); $('#desc-chip').classList.toggle('on', has); $('#desc-chip').textContent = has ? $('#desc').value : 'Popis'; };
$('#desc-chip').onclick = () => { const d = $('#desc'); d.classList.remove('desc-hidden'); d.focus(); };
$('#desc').addEventListener('blur', syncDesc);
$('#desc').addEventListener('input', syncDesc);
$('#keypad').addEventListener('pointerdown', e => { if (document.activeElement === $('#desc')) e.preventDefault(); }, true);
$('#amount-clear').addEventListener('click', clearEntry);
/* dlouhé podržení mazací klávesy taky vymaže vše */
{ let t; const bk = $('[data-k="back"]');
  bk.addEventListener('touchstart', () => { t = setTimeout(() => { clearEntry(); t = 'done'; if (navigator.vibrate) navigator.vibrate(20); }, 550); }, { passive: true });
  bk.addEventListener('touchend', e => { if (t === 'done') e.preventDefault(); clearTimeout(t); t = null; }); }
// fyzická klávesnice (desktop)
document.addEventListener('keydown', e => {
  if (view !== 'add' || e.target.matches('input, select, textarea') || sheet().open) return;
  if (/^[0-9]$/.test(e.key)) keypadPress(e.key);
  else if (e.key === ',' || e.key === '.') keypadPress(',');
  else if (e.key === 'Backspace') keypadPress('back');
});
// při návratu do aplikace (z pozadí) obnov data – mohl se změnit den
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { flushSliders(); if (syncOn()) syncNow(); return; }                 // odchod z aplikace → hned zálohuj
  S = load(); resetSeen(); autoRollover(); absorbRest();
{ const a = S.account, k = period(0).key;   // po výplatě jednou přepočítat rozpočet z nového stavu účtu
  if (a.balance != null && a.setDate && k > a.setDate && a.replannedFor !== k) { a.replannedFor = k; replanFromAccount(); } } render(); fetchRates().then(() => view === 'add' && updateConv());
  if (syncOn()) syncNow();                                                   // návrat → stáhni změny z jiných zařízení
  checkUpdate();
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

resetSeen();
autoRollover();
save();   // zapíše dnešní stav účtů pro graf vývoje
if (syncOn()) syncNow();
checkUpdate();
if (location.search.includes('r=')) history.replaceState(null, '', location.pathname);   // uklidit adresu po obnovení
const startView = new URLSearchParams(location.search).get('v');
show(['overview', 'history', 'stats', 'plan'].includes(startView) ? startView : 'add');
