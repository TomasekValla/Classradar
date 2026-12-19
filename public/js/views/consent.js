// Consent and the anonymous usage counter.
// Necessary: login cookies and settings stored in this browser (always on).
// Statistics (optional): time the app is open and in use, operating system and browser family.
// The choice belongs to the ACCOUNT and is stored on the server. It is asked after the first login of each
// account and never copied from the browser, because several people may share one computer.
// Nothing goes to third parties (except the e-mails the app sends, through the configured mail service);
// statistics are rolled up into daily totals on the server.
import { h, modal, toast } from '../ui.js';
import { post } from '../api.js';
import { S, rerender } from '../store.js';
import { whereData } from './beta.js';

const NOTICE = 'classradar-notice';   // this browser has seen the plain notice shown before login
try { localStorage.removeItem('classradar-consent'); } catch {}   // choice of an older version, kept per browser

export function consentState() {
  const u = S.me && S.me.user;
  return { decided: !!(u && u.consentDecided), stats: !!(u && u.consentStats) };
}

// What leaves the server. With e-mail on, the mail service sees the address and the text of those e-mails.
function sharing() {
  const m = S.me && S.me.mail;
  if (!m) return whereData();
  return `${whereData()} Jen e-maily od appky (potvrzení adresy, nové heslo) odcházejí přes poštovní službu${m.provider ? ' ' + m.provider : ''}, která vidí adresu a text toho e-mailu.`;
}

const closeBanner = () => { const el = document.querySelector('.consent'); if (el) el.remove(); };

async function save(stats) {
  const u = S.me && S.me.user;
  if (!u) return;
  try { await post('/api/me/consent', { stats: !!stats }); u.consentStats = !!stats; u.consentDecided = true; }
  catch (e) { toast(e.message); return; }
  closeBanner();
  rerender();
}

export async function openConsentSettings(preset) {
  if (preset) { await save(preset.stats); return; }
  const stats = h('input', { class: 'sw', type: 'checkbox', checked: consentState().stats });
  const body = h('div', null,
    h('label', { class: 'check spread', style: 'margin-top:8px' }, h('span', null, h('b', null, 'Nezbytné'), h('br'), h('small', { class: 'steptext' }, 'Přihlášení, bezpečnost, tvoje nastavení vzhledu a naposledy otevřená třída. Bez nich appka nefunguje.')), h('input', { class: 'sw', type: 'checkbox', checked: true, disabled: true })),
    h('label', { class: 'check spread', style: 'margin-top:8px' }, h('span', null, h('b', null, 'Statistiky'), h('br'), h('small', { class: 'steptext' }, 'Kolik času je appka otevřená a jaký systém a prohlížeč používáš. Ukládá se jen jako denní součty za celou školu.')), stats));
  // The banner sits above everything else, so it steps aside while the dialog is open.
  const bannerEl = document.querySelector('.consent');
  if (bannerEl) bannerEl.hidden = true;
  const v = await modal({ title: 'Co ukládáme', text: sharing(), body,
    buttons: [{ label: 'Uložit volby', value: () => ({ stats: stats.checked }), cls: 'add' }, { label: 'Zpět', value: null }] });
  if (bannerEl) bannerEl.hidden = false;
  if (v) save(v.stats);
}

function show(kind, children) {
  const old = document.querySelector('.consent');
  if (old && old.dataset.kind === kind) return;
  if (old) old.remove();
  document.body.appendChild(h('div', { class: 'consent', role: 'dialog', 'aria-label': 'Co ukládáme', 'data-kind': kind }, children));
}

function banner() {
  const u = S.me && S.me.user;
  if (u) {
    // Logged in: this account is asked once. An account waiting for deletion is not asked anything.
    if (u.consentDecided || u.pendingDeletion || u.betaPending || u.termsPending) { closeBanner(); return; }   // the risk and beta notice comes first
    show('choice', [
      h('h2', null, 'Co ukládáme'),
      h('p', null, `Cookies používáme na přihlášení. S tvým souhlasem i na anonymní statistiky (čas v appce, typ zařízení). ${sharing()} Volba platí pro tvůj účet a kdykoliv ji změníš v Nastavení.`),
      h('div', { class: 'reqbtns' },
        h('button', { class: 'mini yes', onClick: () => save(true) }, 'Přijmout vše'),
        h('button', { class: 'mini', onClick: () => save(false) }, 'Jen nezbytné'),
        h('button', { class: 'mini', onClick: () => openConsentSettings() }, 'Upravit volby'))]);
    return;
  }
  // Not logged in: nothing optional happens yet, so this is only a notice.
  let seen = false;
  try { seen = !!localStorage.getItem(NOTICE); } catch {}
  if (seen) { closeBanner(); return; }
  show('notice', [
    h('h2', null, 'Co ukládáme'),
    h('p', null, `Na přihlášení používáme nezbytné cookies a v prohlížeči si pamatujeme vzhled, naposledy otevřenou třídu a to, že jsi tohle oznámení viděl. ${sharing()} Na volitelné anonymní statistiky se zeptáme každého zvlášť, až po přihlášení.`),
    h('div', { class: 'reqbtns' },
      h('button', { class: 'mini yes', onClick: () => { try { localStorage.setItem(NOTICE, '1'); } catch {} closeBanner(); } }, 'Rozumím'))]);
}

// --- Device family, sent only with consent ---
function device() {
  const ua = navigator.userAgent || '';
  const brands = (navigator.userAgentData && navigator.userAgentData.brands || []).map(b => b.brand).join(' ');
  let os = 'Jiný';
  if (/Windows/.test(ua)) os = 'Windows';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/iPhone|iPod/.test(ua)) os = 'iOS';
  else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) os = 'iPadOS';
  else if (/Mac OS X|Macintosh/.test(ua)) os = 'macOS';
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Linux/.test(ua)) os = 'Linux';
  let browser = 'Jiný';
  if (navigator.brave) browser = 'Brave';
  else if (/Edg\//.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/.test(ua)) browser = 'Opera';
  else if (/Vivaldi/.test(ua) || /Vivaldi/.test(brands)) browser = 'Vivaldi';
  else if (/SamsungBrowser/.test(ua)) browser = 'Samsung Internet';
  else if (/Firefox\/|FxiOS/.test(ua)) browser = 'Firefox';
  else if (/Chrome\/|CriOS/.test(ua)) browser = 'Chrome';
  else if (/Safari\//.test(ua)) browser = 'Safari';
  return { os, browser };
}

// --- Usage counter: once a minute while the page is visible and someone used it in the last 2 minutes ---
let lastActivity = Date.now();
let counterStarted = false;
function startCounter() {
  if (counterStarted) return; // boot() runs again after login
  counterStarted = true;
  ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach(ev => window.addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true, capture: true }));
  setInterval(() => {
    if (document.visibilityState !== 'visible' || Date.now() - lastActivity > 120000) return;
    // Decided by the account that is logged in right now, not by anything stored in this browser.
    const u = S.me && S.me.user;
    if (!u || !u.consentStats || u.pendingDeletion) return;
    post('/api/stats/ping', device()).catch(() => {});
  }, 60000);
}

export function initConsent() {
  banner();
  startCounter();
}
