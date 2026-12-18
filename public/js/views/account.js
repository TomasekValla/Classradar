import { h, icon, toast, copyText, modal } from '../ui.js';
import { get, post, patch } from '../api.js';
import { S, rerender, reloadMe } from '../store.js';
import { whereData } from './beta.js';
import { setThemeMode, setAccent } from '../app.js';
import { consentState, openConsentSettings } from './consent.js';
import { fmtTime } from './detail.js';
import { credit } from './credit.js';

export const ACCENTS = [
  ['blue', 'Modrá', '#2547B5'], ['green', 'Zelená', '#1E7A46'], ['purple', 'Fialová', '#6A3FB5'],
  ['wine', 'Vínová', '#A3264D'], ['teal', 'Tyrkysová', '#0F7480'], ['graphite', 'Grafitová', '#3A4250']
];

// Settings: everything about you and this device, apart from the class.
function settingsSections() {
  const me = S.me;
  const mode = window.classradarTheme.mode(), accent = window.classradarTheme.accent();
  const consent = consentState();
  return [
    h('section', { class: 'tsec' }, h('h2', null, 'Vzhled'),
      h('h3', { style: 'margin-top:6px;font-size:15px' }, 'Režim'),
      h('div', { class: 'segbtn', role: 'group', 'aria-label': 'Režim' },
        [['system', 'Podle systému'], ['light', 'Světlý'], ['dark', 'Tmavý']].map(([id, label]) =>
          h('button', { class: mode === id && 'on', 'aria-pressed': mode === id ? 'true' : 'false', onClick: () => setThemeMode(id) }, label))),
      h('h3', { style: 'margin-top:16px;font-size:15px' }, 'Barva'),
      h('div', { class: 'swatches', role: 'group', 'aria-label': 'Barva' },
        ACCENTS.map(([id, label, color]) => h('button', { class: ['swatch', accent === id && 'on'], 'aria-pressed': accent === id ? 'true' : 'false', onClick: () => setAccent(id) },
          h('i', { style: `background:${color}` }), label))),
      h('p', { class: 'hint' }, 'Vzhled se ukládá jen v tomhle zařízení.')),
    h('section', { class: 'tsec' }, h('h2', null, 'Připomínky'),
      h('p', null, 'Večer před testem ti Classradar připomene, co tě čeká. Vyber si, jak:'),
      h('h3', { style: 'margin-top:14px;font-size:15px' }, '1. Do kalendáře v mobilu'),
      h('p', { class: 'hint' }, 'Testy a úkoly se samy objeví v tvém kalendáři (Google, Apple, Outlook) i s připomínkou večer předem. Odkaz je jen tvůj, nikomu ho neposílej.'),
      h('div', { class: 'copybox' }, h('input', { value: me.calUrl, readonly: true, 'aria-label': 'Odkaz na kalendář', onFocus: e => e.target.select() }),
        h('button', { class: 'mini', onClick: () => copyText(me.calUrl) }, icon('copy', 18), 'Kopírovat')),
      h('div', { class: 'reqbtns', style: 'margin-top:8px' },
        h('a', { class: 'mini', href: me.calUrl.replace(/^https?:/, 'webcal:') }, icon('calendar', 18), 'Otevřít v kalendáři'),
        h('button', { class: 'mini', onClick: () => modal({ title: 'Kalendář Google', text: 'Na počítači otevři calendar.google.com, vlevo u „Další kalendáře“ klikni na +, vyber „Z adresy URL“ a vlož odkaz. V mobilu se pak kalendář objeví sám.' }) }, 'Návod pro Google')),
      h('h3', { style: 'margin-top:16px;font-size:15px' }, '2. Upozornění v tomto zařízení'),
      pushControls()),
    h('section', { class: 'tsec' }, h('h2', null, 'Soukromí'),
      h('p', null, `Ukládáme jen to, co appka potřebuje. ${whereData()}`),
      h('label', { class: 'check spread', style: 'margin-top:8px' }, h('span', null, 'Nezbytné (přihlášení a bezpečnost)'), h('input', { class: 'sw', type: 'checkbox', checked: true, disabled: true })),
      h('label', { class: 'check spread' }, h('span', null, 'Anonymní statistiky (čas v appce, typ zařízení a prohlížeče)'),
        h('input', { class: 'sw', type: 'checkbox', checked: consent.stats, onChange: e => openConsentSettings({ stats: e.target.checked }) })),
      h('div', { class: 'actions', style: 'margin-top:12px' },
        h('a', { class: 'plain', href: '/api/me/export', download: true }, 'Stáhnout moje data'),
        h('a', { class: 'plain', href: '#/statistiky' }, 'Statistiky školy'),
        h('button', { class: 'plain danger', onClick: deleteAccount }, 'Smazat můj účet'))),
    h('section', { class: 'tsec' }, h('h2', null, 'Účet'),
      h('p', null, `${me.user.name}, ${me.user.email}`),
      h('div', { class: 'actions', style: 'margin-top:10px' },
        h('button', { class: 'plain', onClick: changeName }, 'Změnit jméno'),
        h('button', { class: 'plain', onClick: changePassword }, 'Změnit heslo'),
        h('button', { class: 'plain', onClick: async () => { await post('/api/me/logout-all'); toast('Odhlášeno ze všech ostatních zařízení. Jestli máš Classradar v kalendáři, přidej si ho znovu: adresa se změnila.'); } }, 'Odhlásit ostatní zařízení'),
        h('button', { class: 'plain danger', onClick: logout }, 'Odhlásit se')))
  ];
}

async function deleteAccount() {
  const pw = h('input', { class: 'inp', type: 'password', autocomplete: 'current-password', 'aria-label': 'Heslo', placeholder: 'Tvoje heslo' });
  const v = await modal({ title: 'Smazat účet?',
    text: 'Účet se hned zablokuje a za 14 dní se smaže i se jménem, e-mailem, hlasy a poznámkami. Do té doby to zrušíš tím, že se přihlásíš. Testy, které jsi přidal, zůstanou třídě bez tvého jména. Data si můžeš předtím stáhnout.',
    body: pw, buttons: [{ label: 'Smazat účet', value: () => pw.value, cls: 'plain danger' }, { label: 'Zpět', value: null }] });
  if (v === null) return;
  try {
    await post('/api/me/delete', { password: v });
    try { const reg = await navigator.serviceWorker?.getRegistration(); const sub = await reg?.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch {}
    await modal({ title: 'Účet čeká na smazání', text: 'Za 14 dní bude smazaný. Když si to rozmyslíš, stačí se do té doby přihlásit a smazání zrušit.' });
    location.hash = '#/prihlaseni'; location.reload();
  } catch (e) { toast(e.message); }
}

// Shown after logging in to an account that waits for deletion.
export function pendingDeletionView() {
  const at = S.me.user.pendingDeletion;
  const until = new Date(new Date(at.replace(' ', 'T') + 'Z').getTime() + 14 * 86400000).toLocaleDateString('cs-CZ');
  return [h('div', { class: 'authwrap' }, h('div', { class: 'authcard' },
    h('h2', { class: 'dtitle' }, 'Účet čeká na smazání'),
    h('p', { class: 'lead', style: 'margin-top:6px' }, `Smaže se ${until}. Do té doby ho můžeš obnovit.`),
    h('div', { class: 'actions' },
      h('button', { class: 'add', onClick: async () => { try { await post('/api/me/cancel-delete'); toast('Smazání zrušeno. Vítej zpět.'); location.hash = '#/'; location.reload(); } catch (e) { toast(e.message); } } }, 'Zrušit smazání a pokračovat'),
      h('a', { class: 'plain', href: '/api/me/export', download: true }, 'Stáhnout moje data'),
      h('button', { class: 'plain', onClick: logout }, 'Odhlásit se'))))];
}

export async function logout() {
  // This device's push subscription is forgotten on the server and in the browser.
  let endpoint = null;
  try { const reg = await navigator.serviceWorker?.getRegistration(); const sub = await reg?.pushManager.getSubscription(); if (sub) { endpoint = sub.endpoint; await sub.unsubscribe(); } } catch {}
  try { await post('/api/logout', endpoint ? { endpoint } : {}); } catch {}
  location.hash = '#/prihlaseni';
  location.reload();
}

async function changeName() {
  const inp = h('input', { class: 'inp', value: S.me.user.name, maxlength: 60, 'aria-label': 'Jméno' });
  const v = await modal({ title: 'Změnit jméno', body: inp, buttons: [{ label: 'Uložit', value: () => inp.value, cls: 'add' }, { label: 'Zpět', value: null }] });
  if (v === null) return;
  try { await patch('/api/me', { name: v }); await reloadMe(); toast('Uloženo'); rerender(); } catch (e) { toast(e.message); }
}
async function changePassword() {
  const old = h('input', { class: 'inp', type: 'password', autocomplete: 'current-password', 'aria-label': 'Současné heslo', placeholder: 'Současné heslo' });
  const nw = h('input', { class: 'inp', type: 'password', autocomplete: 'new-password', 'aria-label': 'Nové heslo', placeholder: 'Nové heslo, aspoň 8 znaků', style: 'margin-top:10px' });
  const v = await modal({ title: 'Změnit heslo', body: h('div', null, old, nw), buttons: [{ label: 'Uložit', value: () => ({ oldPassword: old.value, newPassword: nw.value }), cls: 'add' }, { label: 'Zpět', value: null }] });
  if (!v) return;
  try { await patch('/api/me', v); toast('Heslo změněno, ostatní zařízení jsou odhlášená. Jestli máš Classradar v kalendáři, přidej si ho znovu: adresa se změnila.'); } catch (e) { toast(e.message); }
}

// ---------- Push notifications ----------
let pushState = null; // 'unsupported' | 'denied' | 'on' | 'off'
async function checkPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !S.me.vapidKey) { pushState = 'unsupported'; rerender(); return; }
  if (Notification.permission === 'denied') { pushState = 'denied'; rerender(); return; }
  try { const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription(); pushState = sub ? 'on' : 'off'; }
  catch { pushState = 'off'; }
  rerender();
}
function keyBytes(b64) { const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - b64.length % 4) % 4)); return Uint8Array.from(s, c => c.charCodeAt(0)); }
async function enablePush() {
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Upozornění nejsou povolená. Povol je v nastavení prohlížeče.'); pushState = perm === 'denied' ? 'denied' : 'off'; rerender(); return; }
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(S.me.vapidKey) });
    await post('/api/push/subscribe', sub.toJSON());
    pushState = 'on'; toast('Upozornění zapnutá'); rerender();
  } catch (e) { toast('Upozornění se nepodařilo zapnout: ' + (e.message || e)); }
}
async function disablePush() {
  try {
    const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription();
    if (sub) { await post('/api/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
    pushState = 'off'; toast('Upozornění vypnutá'); rerender();
  } catch (e) { toast(e.message); }
}
function pushControls() {
  if (pushState === null) { checkPush(); return h('p', { class: 'hint' }, 'Zjišťuji…'); }
  const ios = /iPhone|iPad/.test(navigator.userAgent) && !window.navigator.standalone;
  if (pushState === 'unsupported') return h('p', { class: 'hint' }, ios ? 'Na iPhonu nejdřív přidej Classradar na plochu: Sdílet, Přidat na plochu. Pak ho otevři z plochy a zapni upozornění tady.' : 'Tento prohlížeč upozornění neumí. Použij odkaz do kalendáře.');
  if (pushState === 'denied') return h('p', { class: 'hint' }, 'Upozornění jsou v prohlížeči zakázaná. Povol je v nastavení webu (ikonka vedle adresy).');
  if (pushState === 'on') return h('div', { class: 'reqbtns', style: 'margin-top:6px' },
    h('button', { class: 'mini', onClick: async () => { try { const r = await post('/api/push/test'); toast(r.sent ? 'Zkušební upozornění odesláno' : 'Nic se neodeslalo. Zkus upozornění vypnout a zapnout.'); } catch (e) { toast(e.message); } } }, 'Poslat zkušební'),
    h('button', { class: 'mini danger', onClick: disablePush }, 'Vypnout'));
  return h('div', null, h('p', { class: 'hint' }, 'Upozornění přijdou večer před testem a když tě správce pustí do třídy.'),
    h('button', { class: 'mini yes', style: 'margin-top:8px', onClick: enablePush }, icon('bell', 18), 'Zapnout upozornění'));
}

export function settingsView() {
  return { main: h('div', { class: 'scroll', 'data-scroll': 'nastaveni' },
    h('div', { class: 'head' }, h('div', null, h('h1', { class: 'big' }, 'Nastavení'), h('p', { class: 'today' }, S.me.user.name))),
    notificationsLink(),
    settingsSections(),
    credit('foot')) };
}

export function notificationsLink() {
  const n = S.me.unread || 0;
  return h('a', { class: 'tsec', href: '#/upozorneni', style: 'display:flex;align-items:center;gap:10px;text-decoration:none;color:var(--ink);min-height:56px' },
    icon('bell', 20), h('span', { style: 'flex:1;font-weight:600' }, 'Upozornění'), n ? h('span', { class: 'rolechip', style: 'background:var(--red);color:#fff' }, String(n)) : h('span', { class: 'steptext' }, 'nic nového'));
}

let notes = null, notesAt = 0;
export function notificationsView() {
  if (Date.now() - notesAt > 15000) {
    notesAt = Date.now();
    get('/api/notifications').then(async r => { notes = r.items; rerender(); if (r.items.some(x => !x.read)) { await post('/api/notifications/read'); S.me.unread = 0; } })
      .catch(e => toast(e.message));
  }
  const items = notes || [];
  return { main: h('div', { class: 'scroll', 'data-scroll': 'upozorneni' },
    h('div', { class: 'head' }, h('div', null, h('h1', { class: 'big' }, 'Upozornění'))),
    items.length ? h('div', { class: 'daycard' }, items.map(n => h('a', { class: 'row', href: /^#\//.test(n.link || '') ? n.link : '#/', style: 'text-decoration:none;color:var(--ink)' },
      h('span', { class: 'rowbody' }, h('span', { class: n.read ? null : 'subj' }, n.text), h('span', { class: 'st' }, fmtTime(n.at)))))) :
      h('div', { class: 'empty' }, notes ? 'Žádná upozornění.' : 'Načítám…')) };
}
