import { h, icon, toast, modal, confirmBox, copyText, waLink } from '../ui.js';
import { get, post, put, patch } from '../api.js';
import { S, rerender, go, reloadClass, approvedClasses } from '../store.js';
import { switchClass } from '../app.js';
import { notificationsLink } from './account.js';
import { credit } from './credit.js';
import { kindLabel, subjectName } from '../model.js';
import { dm } from '../dates.js';

const ROLE = { admin: 'správce', deputy: 'zástupce', member: '' };

async function shareLink(url, name, kind = 'reset', mailed = false) {
  const text = kind === 'setup'
    ? `Ahoj, tady je odkaz na nastavení hesla do Classradaru: ${url}`
    : `Ahoj ${name.split(' ')[0]}, tady je odkaz na nové heslo do Classradaru (platí 3 dny): ${url}`;
  await modal({ title: kind === 'setup' ? 'Odkaz na nastavení účtu' : 'Odkaz na nové heslo', text: mailed
    ? `Odkaz odešel e-mailem na adresu účtu (${name}). Kdyby nedorazil, pošli ho sám, ale jen ${name}: kdo má odkaz, nastaví si heslo k účtu.`
    : `Pošli ho jen ${name}. Kdo má odkaz, nastaví si heslo k účtu.`,
    body: h('div', { class: 'copybox' }, h('input', { value: url, readonly: true, 'aria-label': 'Odkaz', onFocus: e => e.target.select() }), h('button', { class: 'mini', onClick: () => copyText(url) }, 'Kopírovat')),
    buttons: [{ label: 'Poslat přes WhatsApp', value: () => { window.open(waLink(text), '_blank', 'noopener'); return true; }, cls: 'add' }, { label: 'Hotovo', value: true }] });
}
export { shareLink };

// Management sections for class admins (and school admins managing any class).
export function manageSections(c, reload) {
  const cid = c.class.id;
  const run = async (fn, msg) => { try { await fn(); await reload(); if (msg) toast(msg); } catch (e) { toast(e.message); } };
  const me = S.me.user.id;
  const isAdmin = c.access.role === 'admin' || c.access.school;
  const RANK = { member: 0, deputy: 1, admin: 2 };
  const classHasAdmin = c.members.some(m => m.role === 'admin');
  // School admin (not a member): structure only; requests are decided by the class once it has an admin.
  const above = m => c.access.classAdmin ? RANK[c.access.role] > RANK[m.role] : c.access.school;
  const canDecide = c.access.classAdmin || !classHasAdmin;

  const requests = h('section', { class: 'tsec' }, h('h2', null, 'Žádosti o připojení'),
    c.requests.length ? c.requests.map(q => h('div', { class: 'req' },
      h('div', { class: 'who' }, q.name, h('small', null, q.email)),
      canDecide ? h('div', { class: 'reqbtns' },
        h('button', { class: 'mini yes', onClick: () => run(() => post(`/api/classes/${cid}/members/${q.id}/approve`), `${q.name} je ve třídě`) }, 'Přijmout'),
        h('button', { class: 'mini', onClick: () => run(() => post(`/api/classes/${cid}/members/${q.id}/reject`), 'Odmítnuto') }, 'Odmítnout'))
        : h('small', { class: 'steptext' }, 'Rozhoduje správce třídy'))) :
      h('p', { class: 'steptext' }, c.class.autoReject ? 'Třída je uzavřená, další žádosti se zamítají.' : 'Žádné další žádosti.'),
    h('p', { class: 'hint' }, 'Přijímej jen lidi, které znáš. E-mail sám nic nedokazuje.'),
    h('label', { class: 'check', style: 'margin-top:6px' }, h('input', { type: 'checkbox', checked: c.class.autoReject, onChange: e => run(() => patch(`/api/classes/${cid}`, { autoReject: e.target.checked }), e.target.checked ? 'Třída je uzavřená' : 'Třída zase přijímá žádosti') }),
      h('span', null, 'Automaticky zamítnout další žádosti o připojení')));

  const memberRow = m => {
    const self = m.id === me;
    const down = !self && above(m);
    // Role options: a class admin can raise members, but never touch other admins; stepping down yourself is allowed.
    const roleSelect = isAdmin && (down || (self && m.role === 'admin' && c.access.classAdmin)) ? h('select', { class: 'mini', 'aria-label': `Role: ${m.name}`, onChange: async e => {
      const role = e.target.value;
      const label = { member: 'člen', deputy: 'zástupce', admin: 'správce třídy' }[role];
      if (!await confirmBox(self ? 'Změnit svoji roli?' : `Změnit roli: ${m.name}`, self ? `Budeš ${label}. Zpátky tě může vrátit jen jiný správce nebo školní admin.` : `${m.name} bude ${label}.`, 'Změnit', 'Zpět')) { rerender(); return; }
      run(() => post(`/api/classes/${cid}/members/${m.id}/role`, { role }), 'Role změněna');
    } }, ['member', 'deputy', 'admin'].filter(r => self ? RANK[r] <= RANK[m.role] : true).map(r => h('option', { value: r, selected: m.role === r }, { member: 'Člen', deputy: 'Zástupce', admin: 'Správce' }[r]))) : null;
    return h('div', { class: 'req' },
      h('div', { class: 'who' }, m.name, ROLE[m.role] ? h('span', { class: 'rolechip' }, ROLE[m.role]) : null, self ? h('span', { class: 'rolechip' }, 'ty') : null, h('small', null, m.email)),
      h('div', { class: 'reqbtns' },
        down ? h('button', { class: 'mini', onClick: async () => {
          try { const r = await post(`/api/classes/${cid}/members/${m.id}/reset-link`); await shareLink(r.url, r.name, 'reset', r.mailed); } catch (e) { toast(e.message); }
        } }, 'Nové heslo') : null,
        roleSelect,
        down ? h('button', { class: 'mini danger', onClick: async () => {
          if (await confirmBox(`Odebrat ${m.name} ze třídy?`, 'Přestane vidět testy a úkoly. Jeho záznamy zůstanou.', 'Odebrat', 'Zpět', true)) run(() => post(`/api/classes/${cid}/members/${m.id}/remove`), 'Odebráno');
        } }, 'Odebrat') : null));
  };

  const groups = h('section', { class: 'tsec' }, h('h2', null, 'Skupiny'),
    h('p', null, 'Třeba ANJ1, ANJ2, FRJ. Každý si pak zaškrtne svoje.'),
    c.groups.map(g => h('div', { class: 'req' }, h('div', { class: 'who' }, g.code, g.subject ? h('small', null, subjectName(g.subject, c)) : null),
      h('div', { class: 'reqbtns' },
        h('button', { class: 'mini', onClick: async () => {
          const inp = h('input', { class: 'inp', value: g.code, maxlength: 12, 'aria-label': 'Název skupiny' });
          const v = await modal({ title: 'Přejmenovat skupinu', body: inp, buttons: [{ label: 'Uložit', value: () => inp.value, cls: 'add' }, { label: 'Zpět', value: null }] });
          if (v) run(() => patch(`/api/classes/${cid}/groups/${g.id}`, { code: v }), 'Uloženo');
        } }, 'Přejmenovat'),
        h('button', { class: 'mini danger', onClick: async () => {
          if (await confirmBox(`Schovat skupinu ${g.code}?`, 'Záznamy skupiny zůstanou. Skupina zmizí z výběru.', 'Schovat', 'Zpět', true)) run(() => patch(`/api/classes/${cid}/groups/${g.id}`, { archived: true }), 'Skupina schovaná');
        } }, 'Schovat')))),
    (() => {
      const code = h('input', { class: 'inp', maxlength: 12, placeholder: 'Nová skupina, třeba ANJ1', 'aria-label': 'Název nové skupiny' });
      const subj = h('select', { class: 'inp', 'aria-label': 'Předmět skupiny' }, h('option', { value: '' }, 'Předmět (nepovinné)'), c.subjects.map(s => h('option', { value: s.code }, s.name)));
      return h('div', { style: 'display:grid;gap:8px;margin-top:10px' }, code, subj,
        h('button', { class: 'mini yes', onClick: () => { if (code.value.trim()) run(() => post(`/api/classes/${cid}/groups`, { code: code.value.trim(), subject: subj.value || null }), 'Skupina přidána'); } }, icon('plus', 18, 2), 'Přidat skupinu'));
    })());

  const subjects = h('section', { class: 'tsec' }, h('h2', null, 'Předměty a vyučující'),
    h('p', null, 'U každého předmětu vyberte, kdo ho učí. Vyučující pak své předměty uvidí zvýrazněné a ostatní šedě.'),
    h('div', { style: 'margin-top:8px' }, c.subjects.map(s => h('div', { class: 'req' }, h('div', { class: 'who' }, s.name, h('small', null, s.code)), h('span', { class: 'steptext' }, s.teacherName || 'vyučující nevybrán')))),
    h('button', { class: 'mini', style: 'margin-top:10px', onClick: () => editSubjects(c, reload) }, icon('edit', 18), 'Upravit předměty'));

  const teacherSet = new Set(c.allowedTeachers.map(t => t.id));
  const teachers = h('section', { class: 'tsec' }, h('h2', null, 'Vyučující'),
    h('p', null, 'Komu třída ukazuje své testy. Vyučující pak vidí nové testy a může je potvrdit. Tipy a skryté záznamy nevidí nikdy.'),
    (c.allTeachers || []).length ? c.allTeachers.map(t => h('label', { class: 'check spread' }, h('span', null, t.name),
      h('input', { class: 'sw', type: 'checkbox', checked: teacherSet.has(t.id), onChange: e => run(() => post(`/api/classes/${cid}/teachers`, { teacherId: t.id, allowed: e.target.checked }), e.target.checked ? `${t.name} teď vidí testy třídy` : `${t.name} už testy třídy nevidí`) }))) :
      h('p', { class: 'steptext', style: 'margin-top:6px' }, 'Zatím tu nejsou žádné účty vyučujících. Zakládá je školní admin.'));

  return [
    requests,
    h('section', { class: 'tsec' }, h('h2', null, `Členové (${c.members.length})`), c.members.map(memberRow),
      h('p', { class: 'hint' }, c.access.classAdmin ? 'Zapomenuté heslo: klepni na Nové heslo a pošli odkaz přes WhatsApp. Jiného správce třídy spravuje školní admin.' : 'Nové heslo pro studenta pošlete přes Škola > Lidé a role.')),
    // Who of the teachers sees the class's tests is decided by the class admin alone (the server enforces it).
    groups, subjects, c.access.role === 'admin' ? teachers : null,
    deletedSection(c)
  ];
}

async function editSubjects(c, reload) {
  const rows = c.subjects.map(s => ({ ...s }));
  const box = h('div');
  const teachers = c.allTeachers || [];
  const draw = () => box.replaceChildren(...rows.map((s, i) => h('div', { style: 'margin-top:10px;padding-bottom:10px;border-bottom:1px solid var(--line)' },
    h('div', { class: 'inline' },
      h('input', { class: 'inp', value: s.code, maxlength: 12, 'aria-label': 'Zkratka', style: 'flex:0 0 90px', onInput: e => { s.code = e.target.value.trim(); } }),
      h('input', { class: 'inp', value: s.name, maxlength: 40, 'aria-label': 'Název', onInput: e => { s.name = e.target.value; } }),
      h('button', { class: 'mini danger', 'aria-label': 'Odebrat ' + s.name, onClick: () => { rows.splice(i, 1); draw(); } }, icon('cross', 16, 2))),
    teachers.length ? h('select', { class: 'inp', style: 'margin-top:6px', 'aria-label': 'Vyučující předmětu ' + s.name, onChange: e => { s.teacherId = e.target.value ? +e.target.value : null; } },
      h('option', { value: '' }, 'Vyučující nevybrán'), teachers.map(t => h('option', { value: t.id, selected: s.teacherId === t.id }, t.name))) : null)),
    h('button', { class: 'plain', style: 'margin-top:10px', onClick: () => { rows.push({ code: '', name: '' }); draw(); } }, icon('plus', 18, 2), 'Přidat předmět'));
  draw();
  const ok = await modal({ title: 'Předměty', text: 'Zkratka se ukazuje v rozvrhu, název v přehledu.', body: box, buttons: [{ label: 'Uložit', value: true, cls: 'add' }, { label: 'Zpět', value: false }] });
  if (!ok) return;
  try { await put(`/api/classes/${c.class.id}/subjects`, { subjects: rows.filter(r => r.code && r.name) }); await reload(); toast('Předměty uloženy'); }
  catch (e) { toast(e.message); }
}

let deleted = null;
function deletedSection(c) {
  if (!c.access.member) return null;
  return h('section', { class: 'tsec' }, h('h2', null, 'Smazané záznamy'),
    h('p', null, 'Nic se nemaže doopravdy. Smazané jde vrátit.'),
    deleted && deleted.cid === c.class.id ? (deleted.items.length ? deleted.items.map(e => h('div', { class: 'req' },
      h('div', { class: 'who' }, `${kindLabel(e)}: ${subjectName(e.subject, c)}`, h('small', null, `${dm(e.date)}${e.topic ? ', ' + e.topic : ''}`)),
      h('button', { class: 'mini', onClick: async () => { try { await post(`/api/events/${e.id}/restore`); deleted = null; await reloadClass(); toast('Obnoveno'); rerender(); } catch (er) { toast(er.message); } } }, 'Obnovit'))) :
      h('p', { class: 'steptext', style: 'margin-top:6px' }, 'Nic smazaného.')) :
      h('button', { class: 'mini', style: 'margin-top:10px', onClick: async () => { deleted = { cid: c.class.id, items: (await get(`/api/classes/${c.class.id}/deleted`)).items }; rerender(); } }, 'Ukázat smazané'));
}

export function classView() {
  const c = S.cls;
  if (!c) return { main: h('div', { class: 'scroll' }, h('p', { class: 'empty' }, 'Načítám…')) };
  const myClasses = approvedClasses();
  const mine = new Set(c.myGroups || []);
  const saveGroups = async () => {
    try { await put(`/api/classes/${c.class.id}/my-groups`, { groupIds: [...mine] }); await reloadClass(); rerender(); toast('Skupiny uloženy'); } catch (e) { toast(e.message); }
  };
  const roleText = c.access.role === 'admin' ? 'Jsi správce třídy' : c.access.role === 'deputy' ? 'Jsi zástupce správce' : null;
  return { main: h('div', { class: 'scroll', 'data-scroll': 'trida' },
    h('div', { class: 'head' }, h('div', null, h('h1', { class: 'big' }, `Třída ${c.class.name}`),
      h('p', { class: 'today' }, `${c.memberCount} ${c.memberCount === 1 ? 'člen' : c.memberCount < 5 ? 'členové' : 'členů'}${roleText ? ', ' + roleText.toLowerCase() : ''}`))),
    myClasses.length > 1 ? h('section', { class: 'tsec' }, h('h2', null, 'Moje třídy'),
      h('div', { class: 'reqbtns' }, myClasses.map(m => h('button', { class: ['mini', m.classId === c.class.id && 'yes'], onClick: () => switchClass(m.classId) }, m.className)))) : null,
    notificationsLink(),
    c.groups.length ? h('section', { class: 'tsec' }, h('h2', null, 'Moje skupiny'),
      h('p', null, 'Zaškrtni, kam chodíš. V přehledu pak uvidíš jen svoje testy.'),
      c.groups.map(g => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: mine.has(g.id), onChange: e => { e.target.checked ? mine.add(g.id) : mine.delete(g.id); saveGroups(); } }),
        h('span', null, g.code, g.subject ? h('span', { class: 'steptext' }, ' ' + subjectName(g.subject)) : null)))) : null,
    c.access.manage ? manageSections(c, async () => { await reloadClass(); rerender(); }) : null,
    c.access.manage ? h('section', { class: 'tsec' }, h('h2', null, 'Rozvrh'), h('p', null, 'Rozvrh je pomůcka, ne pravda. Suplování nic nerozbije, termín jde vždycky zadat ručně.'),
      h('button', { class: 'mini', style: 'margin-top:10px', onClick: () => { S.ttEdit = true; S.ttDraft = null; go('#/rozvrh'); } }, icon('edit', 18), 'Upravit rozvrh')) : null,
    h('section', { class: 'tsec' }, h('h2', null, 'Přehledy'),
      h('div', { class: 'actions', style: 'margin-top:6px' },
        h('a', { class: 'plain', href: '#/trida/historie' }, icon('history', 20), 'Historie třídy: všechno, co se stalo'),
        h('a', { class: 'plain', href: '#/statistiky' }, icon('chart', 20), 'Statistiky třídy a školy'))),
    h('section', { class: 'tsec' }, h('h2', null, 'Kdo co vidí'),
      h('p', null, c.allowedTeachers.length ? `Testy třídy vidí: ${c.allowedTeachers.map(t => t.name).join(', ')}. Tipy a skryté záznamy ne.` : 'Žádný vyučující testy třídy nevidí.',
        c.access.role === 'admin' ? ' Nastavíš to výš v části Vyučující.' : ' Komu je třída ukáže, rozhoduje jen správce třídy.'),
      h('p', null, 'Skryté záznamy jsou skryté jen v aplikaci. Kdo spravuje server, databázi technicky vidí.')),
    h('p', { class: 'hint', style: 'text-align:center' }, 'Vzhled, připomínky, soukromí a účet najdeš v Nastavení.'),
    credit('foot')) };
}
