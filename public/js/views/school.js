import { h, icon, toast, modal, confirmBox } from '../ui.js';
import { get, post, put, patch } from '../api.js';
import { S, rerender, go } from '../store.js';
import { manageSections, shareLink } from './classview.js';
import { credit } from './credit.js';
import { dm, weekParity, today } from '../dates.js';
import { peopleMain, personSide, historyMain, loadPeople } from './people.js';

async function load() {
  try { S.school = await get('/api/school'); } catch (e) { toast(e.message); S.school = { error: e.message }; }
  rerender();
}
const reload = async () => { S.school = await get('/api/school'); rerender(); };
const run = async (fn, msg) => { try { const r = await fn(); await reload(); if (msg) toast(msg); return r; } catch (e) { toast(e.message); } };


let managed = null; // class data of the class being managed

export function schoolView() {
  if (!S.school) { load(); return { main: h('div', { class: 'scroll' }, h('p', { class: 'empty' }, 'Načítám…')) }; }
  if (S.school.error) return { main: h('div', { class: 'scroll' }, h('p', { class: 'empty' }, S.school.error)) };
  const sc = S.school;
  const args = S.route.args;
  if (args[0] === 'trida' && args[1]) return classManage(+args[1]);
  const tab = args[0] === 'lide' ? 'lide' : args[0] === 'historie' ? 'historie' : 'prehled';
  const tabs = h('div', { class: 'filterbar', style: 'padding:0 0 12px' },
    [['prehled', 'Přehled', '#/skola'], ['lide', 'Lidé a role', '#/skola/lide'], ['historie', 'Historie správy', '#/skola/historie']]
      .map(([id, label, href]) => h('a', { class: ['chip', tab === id && 'on'], href, style: 'display:inline-flex;align-items:center;text-decoration:none' }, label)));
  const head = [h('div', { class: 'head' }, h('div', null, h('h1', { class: 'big' }, 'Škola'), h('p', { class: 'today' }, sc.info.name || 'Správa aplikace'))), backupNote(sc.backup)];
  if (tab === 'lide') {
    const pid = args[1] ? +args[1] : null;
    return { main: h('div', { class: 'scroll', 'data-scroll': 'skola-lide' }, head, tabs, peopleMain(), credit('foot')), defaultSide: pid ? () => personSide(pid) : null };
  }
  if (tab === 'historie') return { main: h('div', { class: 'scroll', 'data-scroll': 'skola-historie' }, head, tabs, historyMain(), credit('foot')) };
  const info = sc.info;
  const par = weekParity(today(), info.parityOffset);

  const classes = h('section', { class: 'tsec' }, h('h2', null, `Třídy (${sc.classes.filter(c => !c.archived).length})`),
    h('div', { class: 'tablewrap' }, h('table', { class: 'table' },
      h('thead', null, h('tr', null, ['Třída', 'Členové', 'Čeká', 'Správce', ''].map(x => h('th', null, x)))),
      h('tbody', null, sc.classes.map(c => h('tr', { style: c.archived ? 'opacity:.55' : null },
        h('td', null, h('b', null, c.name), c.archived ? ' (archiv)' : '', c.autoReject ? h('small', { class: 'steptext' }, ' uzavřená') : null),
        h('td', null, c.members), h('td', null, c.pending ? h('b', { style: 'color:var(--red)' }, c.pending) : 0),
        h('td', null, c.admins || h('span', { class: 'steptext' }, 'nikdo'), c.deputies ? h('small', { class: 'steptext' }, `, zást. ${c.deputies}`) : null),
        h('td', { style: 'text-align:right' }, h('a', { class: 'mini', href: `#/skola/trida/${c.id}` }, 'Spravovat'))))))),
    h('div', { class: 'reqbtns', style: 'margin-top:10px' },
      h('button', { class: 'mini yes', onClick: async () => {
        const inp = h('input', { class: 'inp', maxlength: 20, placeholder: 'Třeba 1.A', 'aria-label': 'Název třídy' });
        const v = await modal({ title: 'Nová třída', body: inp, buttons: [{ label: 'Přidat', value: () => inp.value.trim(), cls: 'add' }, { label: 'Zpět', value: null }] });
        if (v) run(() => post('/api/school/classes', { name: v }), `Třída ${v} přidána`);
      } }, icon('plus', 18, 2), 'Přidat třídu')),
    h('p', { class: 'hint' }, 'První student nové třídy čeká, až ho pustí školní admin. Pak ho jde v Spravovat udělat správcem třídy.'));

  const bellsBox = h('div', { class: 'tablewrap' }, h('table', { class: 'table' }, h('tbody', null, info.bells.map((b, i) => h('tr', null, h('td', null, `${i}. hodina`), h('td', null, `${b[0]} až ${b[1]}`))))));
  const settings = h('section', { class: 'tsec' }, h('h2', null, 'Nastavení školy'),
    h('div', { class: 'req' }, h('div', { class: 'who' }, 'Název školy', h('small', null, info.name || 'nevyplněno')),
      h('button', { class: 'mini', onClick: async () => {
        const inp = h('input', { class: 'inp', value: info.name, maxlength: 80, 'aria-label': 'Název školy' });
        const v = await modal({ title: 'Název školy', body: inp, buttons: [{ label: 'Uložit', value: () => inp.value, cls: 'add' }, { label: 'Zpět', value: null }] });
        if (v !== null) run(() => put('/api/school/settings', { name: v }), 'Uloženo');
      } }, 'Změnit')),
    h('div', { class: 'req' }, h('div', { class: 'who' }, 'Tento týden je', h('small', null, par === 'odd' ? 'lichý' : 'sudý')),
      h('button', { class: 'mini', onClick: () => run(() => put('/api/school/settings', { parityOffset: info.parityOffset ? 0 : 1 }), 'Přehozeno') }, `Přepnout na ${par === 'odd' ? 'sudý' : 'lichý'}`)),
    h('div', { class: 'req' }, h('div', { class: 'who' }, 'Večerní připomínka', h('small', null, `v ${info.reminderHour}:00`)),
      h('select', { class: 'mini', 'aria-label': 'Čas připomínky', onChange: e => run(() => put('/api/school/settings', { reminderHour: +e.target.value }), 'Uloženo') },
        [16, 17, 18, 19, 20, 21].map(x => h('option', { value: x, selected: info.reminderHour === x }, `${x}:00`)))),
    h('details', { class: 'sect' }, h('summary', { style: 'min-height:44px;cursor:pointer;font-weight:600' }, 'Zvonění'), bellsBox,
      h('button', { class: 'mini', style: 'margin-top:8px', onClick: editBells }, 'Upravit zvonění')));

  const holidays = h('section', { class: 'tsec' }, h('h2', null, 'Prázdniny a volné dny'),
    h('p', null, 'Opakované testy je přeskočí. Jarní prázdniny se liší podle okresu, doplňte je.'),
    info.holidays.map(x => h('div', { class: 'req' }, h('div', { class: 'who' }, x.name, h('small', null, x.from === x.to ? dm(x.from) + x.from.slice(0, 4) : `${dm(x.from)}${x.from.slice(0, 4)} až ${dm(x.to)}${x.to.slice(0, 4)}`)),
      h('button', { class: 'mini danger', onClick: () => run(() => put('/api/school/settings', { holidays: info.holidays.filter(y => y !== x) }), 'Odebráno') }, 'Odebrat'))),
    h('button', { class: 'mini yes', style: 'margin-top:10px', onClick: addHoliday }, icon('plus', 18, 2), 'Přidat volno'));

  const peopleBox = h('section', { class: 'tsec' }, h('h2', null, 'Lidé a role'),
    h('p', null, `Vyučující: ${sc.teachers.length}, školní admini a hlavní správci: ${sc.admins.length}. Všechny účty, jejich role ve škole i ve třídách a historie změn jsou v záložce Lidé a role.`),
    h('a', { class: 'mini', href: '#/skola/lide', style: 'margin-top:10px' }, 'Otevřít Lidé a role'));
  return { main: h('div', { class: 'scroll', 'data-scroll': 'skola' },
    head, tabs,
    classes, peopleBox, settings, holidays,
    !(S.me.memberships || []).some(m => m.status === 'approved') && S.me.user.role !== 'teacher' ? null : null,
    credit('foot')) };
}

async function addHoliday() {
  const name = h('input', { class: 'inp', placeholder: 'Třeba Jarní prázdniny', maxlength: 60, 'aria-label': 'Název' });
  const from = h('input', { class: 'inp', type: 'date', 'aria-label': 'Od' });
  const to = h('input', { class: 'inp', type: 'date', 'aria-label': 'Do (nepovinné)' });
  const v = await modal({ title: 'Přidat volno', body: h('div', { style: 'display:grid;gap:10px' }, name, h('label', null, 'Od', from), h('label', null, 'Do (u jednoho dne nech prázdné)', to)),
    buttons: [{ label: 'Přidat', value: () => ({ name: name.value, from: from.value, to: to.value || from.value }), cls: 'add' }, { label: 'Zpět', value: null }] });
  if (!v) return;
  run(() => put('/api/school/settings', { holidays: [...S.school.info.holidays, v] }), 'Přidáno');
}

async function editBells() {
  const rows = S.school.info.bells.map(b => [...b]);
  const box = h('div', null, rows.map((b, i) => h('div', { class: 'inline', style: 'margin-top:8px' }, h('span', { style: 'flex:0 0 70px' }, `${i}.`),
    h('input', { class: 'inp', type: 'time', value: b[0], 'aria-label': `${i}. hodina začátek`, onInput: e => { b[0] = e.target.value; } }),
    h('input', { class: 'inp', type: 'time', value: b[1], 'aria-label': `${i}. hodina konec`, onInput: e => { b[1] = e.target.value; } }))));
  if (!await modal({ title: 'Zvonění', text: 'Časy se používají pro kalendář.', body: box, buttons: [{ label: 'Uložit', value: true, cls: 'add' }, { label: 'Zpět', value: false }] })) return;
  run(() => put('/api/school/settings', { bells: rows }), 'Uloženo');
}

function classManage(id) {
  if (!managed || managed.class.id !== id) {
    managed = { loading: true, class: { id } };
    get('/api/classes/' + id).then(d => { managed = d; rerender(); }).catch(e => { toast(e.message); go('#/skola'); });
  }
  if (managed.loading) return { main: h('div', { class: 'scroll' }, h('p', { class: 'empty' }, 'Načítám…')) };
  const c = managed;
  const r = async () => { managed = await get('/api/classes/' + id); await reload(); loadPeople(true); };
  const sc = S.school.classes.find(x => x.id === id) || {};
  return { main: h('div', { class: 'scroll', 'data-scroll': 'skola-trida' },
    h('div', { class: 'head' }, h('div', null, h('a', { href: '#/skola', class: 'today' }, 'Škola'), h('h1', { class: 'big' }, `Třída ${c.class.name}`))),
    h('section', { class: 'tsec' }, h('h2', null, 'Správce třídy'),
      h('p', null, 'Správce pouští spolužáky dovnitř, vytváří skupiny a vyplňuje rozvrh. Každá třída by měla mít i zástupce.'),
      (() => {
        const email = h('input', { class: 'inp', type: 'email', placeholder: 'E-mail studenta', 'aria-label': 'E-mail' });
        const role = h('select', { class: 'inp', style: 'flex:0 0 130px', 'aria-label': 'Role' }, h('option', { value: 'admin' }, 'Správce'), h('option', { value: 'deputy' }, 'Zástupce'));
        return h('div', { class: 'copybox' }, email, role, h('button', { class: 'mini yes', onClick: () => {
          if (email.value) run(async () => { await post(`/api/school/classes/${id}/role`, { email: email.value, role: role.value }); await r(); }, 'Hotovo');
        } }, 'Nastavit'));
      })(),
      h('p', { class: 'hint' }, 'Student musí mít účet. Pokud ještě nemá, ať se zaregistruje a vy ho pak tady přijměte.')),
    manageSections(c, r),
    h('section', { class: 'tsec' }, h('h2', null, 'Třída'),
      h('div', { class: 'reqbtns' },
        h('button', { class: 'mini', onClick: async () => {
          const inp = h('input', { class: 'inp', value: c.class.name, maxlength: 20, 'aria-label': 'Název třídy' });
          const v = await modal({ title: 'Přejmenovat třídu', text: 'Třeba po postupu do dalšího ročníku.', body: inp, buttons: [{ label: 'Uložit', value: () => inp.value.trim(), cls: 'add' }, { label: 'Zpět', value: null }] });
          if (v) run(async () => { await patch(`/api/school/classes/${id}`, { name: v }); await r(); }, 'Přejmenováno');
        } }, 'Přejmenovat'),
        h('button', { class: 'mini danger', onClick: async () => {
          if (sc.archived || await confirmBox(`Archivovat ${c.class.name}?`, 'Třída zmizí z registrace. Data zůstanou.', 'Archivovat', 'Zpět', true)) run(async () => { await patch(`/api/school/classes/${id}`, { archived: !sc.archived }); await r(); }, 'Hotovo');
        } }, sc.archived ? 'Obnovit z archivu' : 'Archivovat'))),
    credit('foot')) };
}

// Only the owner gets this: are the nightly backups really being written?
function backupNote(b) {
  if (!b) return null;
  if (!b.enabled) return h('div', { class: 'banner warnb' }, h('span', null, 'Zálohy jsou vypnuté (backupDir v config.json). Při poruše nebude z čeho obnovit.'));
  const last = b.lastOk ? new Date(b.lastOk) : null;
  const old = !last || Date.now() - last.getTime() > 2 * 86400000;
  if (b.error || (last && old)) {
    return h('div', { class: 'banner warnb' }, h('span', null, `Noční záloha se nedaří${last ? ', poslední dobrá je z ' + last.toLocaleDateString('cs-CZ') : ''}. Zkontrolujte místo na disku a složku backups na serveru.`));
  }
  return last ? h('p', { class: 'hint' }, `Poslední záloha: ${last.toLocaleString('cs-CZ', { dateStyle: 'medium', timeStyle: 'short' })}.`) : null;
}
