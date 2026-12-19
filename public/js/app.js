import { h, icon, logo, toast } from './ui.js';
import { S, setRender, rerender, go, reloadClass, reloadMe, approvedClasses, isSchoolAdmin, isTeacher } from './store.js';
import { authView, linkView, waitingView, forgotView, verifyLinkView, verifyPendingView, noticeView, legalCardView } from './views/auth.js';
import { termsDoc, privacyDoc } from './views/legal.js';
import { betaBadge } from './views/beta.js';
import { overviewView } from './views/overview.js';
import { timetableView, lessonSide } from './views/timetable.js';
import { detailSide } from './views/detail.js';
import { addSide, editSide } from './views/add.js';
import { classView } from './views/classview.js';
import { teacherView } from './views/teacher.js';
import { schoolView } from './views/school.js';
import { settingsView, notificationsView, pendingDeletionView } from './views/account.js';
import { statsView } from './views/stats.js';
import { classLogView } from './views/classlog.js';
import { initConsent } from './views/consent.js';
import { credit, initCredit } from './views/credit.js';

const root = document.getElementById('app');

// ---------- Layout mode ----------
function layoutMode() { const w = window.innerWidth; return w < 700 ? 'phone' : w < 1100 ? 'tablet' : 'desktop'; }
window.addEventListener('resize', () => { const m = layoutMode(); if (m !== S.layout) { S.layout = m; rerender(); } });

// ---------- Theme (see js/theme.js): mode light / dark / system, accent colour preset ----------
export function setThemeMode(m) { window.classradarTheme.set(m); rerender(); }
export function setAccent(a) { window.classradarTheme.setAccent(a); rerender(); }

// ---------- Routing ----------
function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(p => { try { return decodeURIComponent(p); } catch { return p; } });
  let view = parts[0] || '';
  let rest = parts.slice(1);
  if (view === 'e') { view = ''; rest = ['e', ...rest]; }
  let side = null, args = rest;
  if (rest[0] === 'e' && rest[1]) side = { type: 'event', id: +rest[1] };
  else if (rest[0] === 'pridat') side = { type: 'add' };
  else if (rest[0] === 'upravit' && rest[1]) side = { type: 'edit', id: +rest[1] };
  else if (rest[0] === 'hodina' && rest[1]) side = { type: 'lesson', date: rest[1], hour: +rest[2] };
  return { view, side, args };
}

function navItems() {
  const items = [];
  const member = approvedClasses().length > 0;
  if (member) {
    items.push({ view: 'prehled', label: 'Přehled', icon: 'list' }, { view: 'rozvrh', label: 'Rozvrh', icon: 'grid' }, { view: 'trida', label: 'Třída', icon: 'people' });
  }
  if (isTeacher()) items.push({ view: 'ucitel', label: member ? 'Výuka' : 'Přehled', icon: 'list' });
  if (isSchoolAdmin()) items.push({ view: 'skola', label: 'Škola', icon: 'school' });
  items.push({ view: 'nastaveni', label: 'Nastavení', icon: 'gear' });
  return items;
}
function defaultView() { return navItems()[0] ? navItems()[0].view : 'nastaveni'; }
export function baseHash() { return '#/' + (S.route.view || defaultView()); }
export function openSide(spec) { go(baseHash() + '/' + spec); }
export function closeSide() { go(baseHash()); }

// ---------- Shell ----------
function nav() {
  const items = navItems();
  const unread = S.me.unread || 0;
  const addTarget = ['prehled', 'rozvrh', 'ucitel'].includes(S.route.view) ? S.route.view : approvedClasses().length ? 'prehled' : isTeacher() ? 'ucitel' : null;
  return h('nav', { class: 'nav', 'aria-label': 'Hlavní navigace' },
    h('a', { class: 'brand', href: '#/' + defaultView(), 'aria-label': 'Classradar, na přehled' }, logo(34), h('span', null, 'Classradar'), betaBadge()),
    addTarget ? h('button', { class: 'add', onClick: () => go('#/' + addTarget + '/pridat') }, icon('plus', 20, 2), 'Přidat') : null,
    h('div', { class: 'navlinks' }, items.map(it => h('a', { class: ['navbtn', S.route.view === it.view && 'on'], href: '#/' + it.view, 'aria-current': S.route.view === it.view ? 'page' : null },
      icon(it.icon, 22, 1.8), it.label,
      it.view === 'nastaveni' && unread ? h('span', { class: 'count', 'aria-label': `${unread} nových upozornění` }, unread > 9 ? '9+' : unread) : null))),
    // Terms and privacy as their own items (desktop and tablet); phones have them in every page footer.
    h('div', { class: 'navlinks navlegal' }, [{ view: 'podminky', label: 'Podmínky', icon: 'terms' }, { view: 'soukromi', label: 'Soukromí', icon: 'shield' }].map(it =>
      h('a', { class: ['navbtn', S.route.view === it.view && 'on'], href: '#/' + it.view, 'aria-current': S.route.view === it.view ? 'page' : null }, icon(it.icon, 20, 1.8), it.label))),
    credit()
  );
}

let lastSideKey = '';
const scrollMemory = new Map();
function rememberScroll() {
  root.querySelectorAll('[data-scroll]').forEach(el => scrollMemory.set(el.dataset.scroll, el.scrollTop));
}
function restoreScroll() {
  root.querySelectorAll('[data-scroll]').forEach(el => { const v = scrollMemory.get(el.dataset.scroll); if (v) el.scrollTop = v; });
}

function render() {
  rememberScroll();
  const r = S.route;
  root.className = 'app ' + S.layout;
  if (!S.me || !S.me.user) {
    root.replaceChildren(...(r.view === 'odkaz' ? linkView(r.args[0])
      : r.view === 'overit' ? verifyLinkView(r.args[0])
      : r.view === 'zapomenute-heslo' ? forgotView()
      : r.view === 'podminky' || r.view === 'soukromi' ? legalCardView(r.view)
      : authView(r.view === 'registrace' ? 'register' : 'login')));
    root.classList.add('nonav');
    return;
  }
  if (r.view === 'odkaz') { root.replaceChildren(...linkView(r.args[0])); root.classList.add('nonav'); return; }
  if (r.view === 'overit') { root.replaceChildren(...verifyLinkView(r.args[0])); root.classList.add('nonav'); return; }
  if (S.me.user.emailUnverified) { root.replaceChildren(...verifyPendingView()); root.classList.add('nonav'); return; }
  if (S.me.user.pendingDeletion) { root.replaceChildren(...pendingDeletionView()); root.classList.add('nonav'); return; }
  const legal = r.view === 'podminky' || r.view === 'soukromi';
  if (S.me.user.betaPending || S.me.user.termsPending) { root.replaceChildren(...(legal ? legalCardView(r.view) : noticeView())); root.classList.add('nonav'); return; }
  const member = approvedClasses().length > 0;
  if (!member && !isTeacher() && !isSchoolAdmin()) { root.replaceChildren(...(legal ? legalCardView(r.view) : waitingView())); root.classList.add('nonav'); return; }

  let out;
  switch (r.view) {
    case 'prehled': out = overviewView(); break;
    case 'rozvrh': out = timetableView(); break;
    case 'trida': out = r.args[0] === 'historie' ? classLogView() : classView(); break;
    case 'ucitel': out = teacherView(); break;
    case 'skola': out = schoolView(); break;
    case 'nastaveni': case 'ucet': out = settingsView(); break;
    case 'statistiky': out = statsView(); break;
    case 'podminky': case 'soukromi': out = { main: h('div', { class: 'scroll', 'data-scroll': r.view }, h('div', { class: 'doc docpage' }, r.view === 'soukromi' ? privacyDoc() : termsDoc()), credit('foot')) }; break;
    case 'upozorneni': out = notificationsView(); break;
    default: out = { main: h('div', { class: 'scroll' }, h('p', { class: 'empty' }, 'Tahle stránka neexistuje.')) };
  }
  let side = null;
  if (r.side) {
    if (r.side.type === 'event') side = detailSide(r.side.id);
    else if (r.side.type === 'add') side = addSide();
    else if (r.side.type === 'edit') side = editSide(r.side.id);
    else if (r.side.type === 'lesson') side = lessonSide(r.side.date, r.side.hour);
  } else if (out.defaultSide) side = out.defaultSide();
  if (out.wide) root.classList.add('wide-main');
  // Animate the side panel only when it opens, not on every refresh.
  const sideKey = JSON.stringify(r.side) + r.view;
  if (side && sideKey !== lastSideKey) side.classList.add('anim');
  lastSideKey = side ? sideKey : '';
  root.replaceChildren(...[nav(), h('main', { class: 'main' }, out.main), side].filter(Boolean));
  // On a phone the navigation has no logo, so the pilot badge goes above the page title.
  const badge = S.layout === 'phone' && betaBadge();
  const head = badge && root.querySelector('.main .head');
  if (head) head.before(h('div', { class: 'phonebrand' }, logo(20), h('span', null, 'Classradar'), badge));
  restoreScroll();
  // A view can ask to bring a freshly shown section into sight (e.g. the lesson choice after a subject).
  const reveal = root.querySelector('[data-reveal]');
  if (reveal) requestAnimationFrame(() => reveal.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
}
setRender(render);

async function onRoute() {
  const prev = S.route;
  S.route = parseRoute();
  if (S.me && S.me.user && (!S.route.view || S.route.view === 'prihlaseni' || S.route.view === 'registrace' || S.route.view === 'zapomenute-heslo')) {
    S.route.view = defaultView();
  }
  // Leaving a side panel resets its scratch state.
  const sideKey = s => s ? JSON.stringify(s) : '';
  if (sideKey(prev.side) !== sideKey(S.route.side)) S.sideState = {};
  // Deep link to an entry in another class the user is in.
  if (S.route.side && S.route.side.type === 'event' && !S.route.view) S.route.view = defaultView();
  render();
}
window.addEventListener('hashchange', onRoute);

export async function switchClass(id) {
  S.classId = id;
  try { localStorage.setItem('classradar-class', String(id)); } catch {}
  await reloadClass();
  rerender();
}

export async function boot() {
  S.layout = layoutMode();
  try { await reloadMe(); }
  catch (e) { root.replaceChildren(h('div', { class: 'boot' }, e.message)); return; }
  if (S.me.user) {
    const cls = approvedClasses();
    let saved = null; try { saved = +localStorage.getItem('classradar-class'); } catch {}
    S.classId = cls.find(c => c.classId === saved) ? saved : cls[0] ? cls[0].classId : null;
    try { await reloadClass(); } catch (e) { toast(e.message); }
  }
  initCredit();
  initConsent();
  await onRoute();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

// Refresh data when the user comes back to the tab (the class may have added things meanwhile).
let lastRefresh = Date.now();
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !S.me || !S.me.user || Date.now() - lastRefresh < 30000) return;
  lastRefresh = Date.now();
  try { await reloadMe(); await reloadClass(); if (S.route.view === 'ucitel') S.teacher = null; rerender(); } catch {}
});

boot();
