// Škola > Lidé: every account with its roles in one list, a detail panel to change them, and the admin history.
import { h, icon, toast, modal, confirmBox } from '../ui.js';
import { get, post } from '../api.js';
import { S, rerender, go } from '../store.js';
import { fmtTime } from './detail.js';
import { shareLink } from './classview.js';

export const ROLE = { owner: 'Hlavní správce', school_admin: 'Školní admin', teacher: 'Vyučující', student: 'Student' };
const CLASS_ROLE = { admin: 'správce', deputy: 'zástupce', member: 'člen' };

const P = { data: null, loading: false, filter: 'all', q: '', classId: '', log: null, personLog: {} };

export async function loadPeople(force) {
  if (P.loading || (P.data && !force)) return;
  P.loading = true;
  try { P.data = await get('/api/school/people'); } catch (e) { toast(e.message); P.data = { items: [], classes: [], me: {} }; }
  P.loading = false; P.personLog = {}; P.log = null;
  rerender();
}
const run = async (fn, msg) => { try { const r = await fn(); await loadPeople(true); if (msg) toast(msg); return r; } catch (e) { toast(e.message); return null; } };

const FILTERS = [
  ['all', 'Všichni', () => true],
  ['owner', 'Hlavní správci', u => u.role === 'owner'],
  ['school_admin', 'Školní admini', u => u.role === 'school_admin'],
  ['teacher', 'Vyučující', u => u.role === 'teacher'],
  ['classadmin', 'Správci tříd', u => u.classes.some(c => c.status === 'approved' && c.role !== 'member')],
  ['student', 'Studenti', u => u.role === 'student'],
  ['pending', 'Čekají', u => u.classes.some(c => c.status === 'pending')],
  ['nopw', 'Bez hesla', u => !u.hasPassword],
  ['disabled', 'Vypnutí', u => u.disabled]
];

function roleLine(u) {
  const parts = [ROLE[u.role]];
  u.classes.forEach(c => parts.push(c.status === 'pending' ? `${c.name} (čeká)` : `${c.name}${c.role !== 'member' ? ' ' + CLASS_ROLE[c.role] : ''}`));
  if (u.sees.length) parts.push(`vidí ${u.sees.join(', ')}`);
  return parts.join(' · ');
}
function lastSeen(u) { return u.lastLogin ? fmtTime(u.lastLogin) : u.hasPassword ? 'ještě se nepřihlásil' : 'nemá heslo'; }

export function peopleMain() {
  if (!P.data) { loadPeople(); return h('p', { class: 'empty' }, 'Načítám…'); }
  const items = P.data.items;
  const f = FILTERS.find(x => x[0] === P.filter) || FILTERS[0];
  const q = P.q.trim().toLowerCase();
  const list = items.filter(f[2])
    .filter(u => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
    .filter(u => !P.classId || u.classes.some(c => String(c.id) === P.classId));
  const selected = S.route.args[1] ? +S.route.args[1] : null;
  const search = h('input', { class: 'inp', type: 'search', placeholder: 'Hledat jméno nebo e-mail', value: P.q, 'aria-label': 'Hledat', onInput: e => { P.q = e.target.value; clearTimeout(P.t); P.t = setTimeout(() => { rerender(); const el = document.querySelector('[data-focus="people-search"]'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 200); }, 'data-focus': 'people-search' });
  return [
    h('div', { class: 'filterbar', style: 'padding-bottom:8px' }, FILTERS.map(([id, label, fn]) => {
      const n = items.filter(fn).length;
      return id === 'all' || n ? h('button', { class: ['chip', P.filter === id && 'on'], onClick: () => { P.filter = id; rerender(); } }, `${label} ${n}`) : null;
    })),
    h('div', { class: 'tsec', style: 'display:grid;grid-template-columns:1fr auto;gap:8px;padding:10px' }, search,
      h('select', { class: 'inp', 'aria-label': 'Třída', onChange: e => { P.classId = e.target.value; rerender(); } },
        h('option', { value: '' }, 'Všechny třídy'), P.data.classes.map(c => h('option', { value: c.id, selected: P.classId === String(c.id) }, c.name)))),
    list.length ? h('div', { class: 'daycard' }, list.map(u => h('a', { class: ['row', selected === u.id && 'sel'], href: `#/skola/lide/${u.id}`, style: 'text-decoration:none;color:var(--ink)' },
      h('span', { class: 'rowbody' },
        h('span', { class: 'l1' }, h('span', { class: 'subj' }, u.name), u.disabled ? h('span', { class: 'tag group' }, 'vypnutý') : null, u.pendingDeletion ? h('span', { class: 'tag group' }, 'čeká na smazání') : null, !u.hasPassword ? h('span', { class: 'tag group' }, 'nemá heslo') : null),
        h('span', { class: 'topic' }, roleLine(u)),
        h('span', { class: 'l3' }, h('span', { class: 'st' }, u.email), h('span', { class: 'st' }, lastSeen(u))))))) :
      h('div', { class: 'empty' }, 'Nikdo neodpovídá filtru.'),
    h('div', { class: 'tsec', style: 'margin-top:12px' }, h('h2', null, 'Přidat'),
      h('p', null, 'Studenti se registrují sami, do třídy je pouští správce třídy. Vyučující zakládáte vy. Hlavního správce jde přidat nebo předat jen příkazem na serveru (INSTALLATION.md).'),
      h('button', { class: 'mini yes', style: 'margin-top:10px', onClick: addTeacher }, icon('plus', 18, 2), 'Přidat vyučujícího'))
  ];
}

async function addTeacher() {
  const name = h('input', { class: 'inp', placeholder: 'Jméno a příjmení', maxlength: 60, 'aria-label': 'Jméno' });
  const email = h('input', { class: 'inp', type: 'email', placeholder: 'E-mail', 'aria-label': 'E-mail', style: 'margin-top:10px' });
  const v = await modal({ title: 'Přidat vyučujícího', body: h('div', null, name, email), buttons: [{ label: 'Vytvořit účet', value: () => ({ name: name.value, email: email.value }), cls: 'add' }, { label: 'Zpět', value: null }] });
  if (!v) return;
  const r = await run(() => post('/api/school/teachers', v), 'Účet vytvořen');
  if (r) shareLink(r.url, v.name, 'setup', r.mailed);
}

// ---------- Detail panel of one person ----------
export function personSide(id) {
  const close = () => go('#/skola/lide');
  const shell = children => h('aside', { class: 'side', 'aria-label': 'Detail účtu' },
    h('div', { class: 'sidetop' }, h('button', { class: 'iconbtn', onClick: close }, icon('back', 20, 2), S.layout === 'phone' ? 'Zpět' : 'Zavřít')),
    h('div', { class: 'scroll', 'data-scroll': 'side' }, h('div', { class: 'pad' }, children)));
  if (!P.data) { loadPeople(); return shell(h('p', { class: 'steptext' }, 'Načítám…')); }
  const u = P.data.items.find(x => x.id === id);
  if (!u) return shell(h('p', { class: 'err' }, 'Účet nenalezen.'));
  const me = P.data.me;
  if (!P.personLog[id]) {
    P.personLog[id] = { items: null };
    get('/api/school/log?target=' + id + '&limit=50').then(r => { P.personLog[id] = r; rerender(); }).catch(() => {});
  }
  const log = P.personLog[id].items;
  const can = u.manageable;
  const why = u.id === me.id ? 'Vlastní účet tady měnit nejde, požádejte jiného správce.' : u.role === 'owner' ? 'Hlavního správce jde měnit jen příkazem na serveru.' : u.role === 'school_admin' ? 'Školní adminy spravuje jen hlavní správce.' : '';

  const roleOptions = ['student', 'teacher', ...(me.role === 'owner' ? ['school_admin'] : [])];
  const changeRole = async role => {
    if (role === u.role) return;
    const extra = role === 'school_admin' ? ' Bude spravovat třídy, vyučující, prázdniny a posílat odkazy na hesla.' : role === 'teacher' ? ' Uvidí testy tříd, které mu to povolí.' : '';
    if (!await confirmBox(`Změnit roli: ${u.name}`, `${ROLE[u.role]} na ${ROLE[role]}.${extra} Dostane o tom upozornění a změna se zapíše do historie.`, 'Změnit', 'Zpět')) { rerender(); return; }
    const r = await run(() => post(`/api/school/people/${id}/role`, { role }), 'Role změněna');
    if (r && r.url) shareLink(r.url, r.name, 'setup', r.mailed);
  };
  const classRole = async (classId, role, className) => {
    const text = role === 'remove' ? `Odebrat ${u.name} ze třídy ${className}? Přestane vidět její testy, jeho záznamy zůstanou.` : `${u.name} bude ve třídě ${className}: ${CLASS_ROLE[role]}.`;
    if (!await confirmBox('Role ve třídě', text, role === 'remove' ? 'Odebrat' : 'Potvrdit', 'Zpět', role === 'remove')) { rerender(); return; }
    run(() => post(`/api/school/people/${id}/class`, { classId, role }), 'Uloženo');
  };
  const addSel = h('select', { class: 'inp', 'aria-label': 'Přidat do třídy' }, h('option', { value: '' }, 'Vyber třídu'),
    P.data.classes.filter(c => !u.classes.some(x => x.id === c.id && x.status === 'approved')).map(c => h('option', { value: c.id }, c.name)));
  const addRole = h('select', { class: 'inp', style: 'flex:0 0 130px', 'aria-label': 'Role ve třídě' }, ['member', 'deputy', 'admin'].map(r => h('option', { value: r }, CLASS_ROLE[r])));

  return shell([
    h('h2', { class: 'dtitle' }, u.name),
    h('p', { class: 'dwhen' }, u.email),
    h('p', { class: 'dwhen' }, `Poslední přihlášení: ${lastSeen(u)}`),
    u.disabled ? h('div', { class: 'banner' }, h('span', null, 'Účet je vypnutý, nejde se přihlásit.')) : null,
    u.pendingDeletion ? h('div', { class: 'banner' }, h('span', null, 'Účet čeká na smazání (dá se ještě zrušit). Ostatním se jeho jméno už neukazuje.')) : null,
    !can ? h('div', { class: 'banner info' }, h('span', null, why)) : null,

    h('div', { class: 'sect' }, h('h3', null, 'Role ve škole'),
      can ? h('select', { class: 'inp', 'aria-label': 'Role ve škole', onChange: e => changeRole(e.target.value) },
        roleOptions.includes(u.role) ? null : h('option', { value: u.role, selected: true }, ROLE[u.role]),
        roleOptions.map(r => h('option', { value: r, selected: u.role === r }, ROLE[r]))) : h('p', null, ROLE[u.role]),
      h('p', { class: 'hint' }, u.role === 'teacher' ? (u.sees.length ? `Testy mu povolily třídy: ${u.sees.join(', ')}. To řídí správci tříd.` : 'Žádná třída mu zatím nepovolila své testy. To řídí správci tříd.')
        : u.role === 'school_admin' ? 'Spravuje školu, testy tříd nevidí.' : u.role === 'owner' ? 'Všechna práva. Mění se jen na serveru.' : '')),

    u.role === 'student' ? h('div', { class: 'sect' }, h('h3', null, 'Třídy'),
      u.classes.length ? u.classes.map(c => h('div', { class: 'req' },
        h('div', { class: 'who' }, c.name, h('small', null, c.status === 'pending' ? 'čeká na schválení' : CLASS_ROLE[c.role])),
        can ? h('div', { class: 'reqbtns' },
          h('select', { class: 'mini', 'aria-label': `Role ve třídě ${c.name}`, onChange: e => classRole(c.id, e.target.value, c.name) },
            c.status === 'pending' ? h('option', { value: '', selected: true }, 'Čeká') : null,
            ['member', 'deputy', 'admin'].map(r => h('option', { value: r, selected: c.status === 'approved' && c.role === r }, CLASS_ROLE[r]))),
          h('button', { class: 'mini danger', onClick: () => classRole(c.id, 'remove', c.name) }, 'Odebrat')) : null)) :
        h('p', { class: 'steptext' }, 'Není v žádné třídě.'),
      can ? h('div', { class: 'copybox' }, addSel, addRole, h('button', { class: 'mini yes', onClick: () => {
        if (!addSel.value) { toast('Vyber třídu'); return; }
        const c = P.data.classes.find(x => String(x.id) === addSel.value);
        classRole(c.id, addRole.value, c.name);
      } }, 'Přidat')) : null) : null,

    can ? h('div', { class: 'sect actions' }, h('h3', null, 'Účet'),
      h('button', { class: 'plain', onClick: async () => { const r = await run(() => post(`/api/school/people/${id}/reset-link`)); if (r) shareLink(r.url, r.name, r.kind, r.mailed); } }, u.hasPassword ? 'Poslat odkaz na nové heslo' : 'Poslat odkaz na nastavení účtu'),
      h('button', { class: 'plain', onClick: async () => { if (await confirmBox(`Odhlásit ${u.name} ze všech zařízení?`, 'Bude se muset znovu přihlásit.', 'Odhlásit', 'Zpět')) run(() => post(`/api/school/people/${id}/logout-all`), 'Odhlášeno'); } }, 'Odhlásit ze všech zařízení'),
      u.disabled ? h('button', { class: 'plain blue', onClick: () => run(() => post(`/api/school/people/${id}/enable`), 'Účet zapnutý') }, 'Zapnout účet')
        : h('button', { class: 'plain danger', onClick: async () => { if (await confirmBox(`Vypnout účet ${u.name}?`, 'Nepůjde se přihlásit a odhlásí se ze všech zařízení. Data zůstanou, účet jde zase zapnout.', 'Vypnout', 'Zpět', true)) run(() => post(`/api/school/people/${id}/disable`), 'Účet vypnutý'); } }, 'Vypnout účet')) : null,

    h('div', { class: 'sect' }, h('h3', null, 'Historie správy'),
      log === null ? h('p', { class: 'steptext' }, 'Načítám…') : log.length ? h('div', { class: 'log' }, log.map(l => h('p', null, h('time', null, `${fmtTime(l.at)}, ${l.actor}`), l.text, l.className && !l.text.includes(l.className) ? ` (${l.className})` : ''))) :
        h('p', { class: 'steptext' }, 'Zatím žádné změny.'))
  ]);
}

// ---------- Whole admin history ----------
export function historyMain() {
  if (!P.log) {
    P.log = { items: null };
    get('/api/school/log?limit=200').then(r => { P.log = r; rerender(); }).catch(e => toast(e.message));
  }
  const items = P.log.items;
  if (!items) return h('p', { class: 'empty' }, 'Načítám…');
  return [
    h('p', { class: 'hint', style: 'padding:0 4px 8px' }, 'Každá změna rolí, účtů, tříd a nastavení školy. Zápisy nejdou smazat.'),
    items.length ? h('div', { class: 'daycard' }, items.map(l => h(l.targetId ? 'a' : 'div', { class: 'row', href: l.targetId ? `#/skola/lide/${l.targetId}` : null, style: 'text-decoration:none;color:var(--ink)' },
      h('span', { class: 'rowbody' },
        h('span', null, h('b', null, l.actor), ' ', l.text, l.target ? [' ', h('b', null, `(${l.target})`)] : null),
        h('span', { class: 'st' }, fmtTime(l.at)))))) : h('div', { class: 'empty' }, 'Zatím žádné záznamy.')
  ];
}
