import { h, icon, toast, modal } from '../ui.js';
import { get, post, put, del } from '../api.js';
import { S, rerender, go, reloadClass } from '../store.js';
import { today, addDays, monday, weekday, dm, DAYS, DAYS_SHORT, holidayOf, isoWeek, PARITY_LABEL } from '../dates.js';
import { kindLabel, subjectName, groupCode, visual, visibleForMe, lessonsOn, weekParityOf } from '../model.js';
import { eventRow } from './overview.js';
import { startAdd } from './add.js';
import { closeSide } from '../app.js';
import { credit } from './credit.js';

const oralCache = new Map(); // monday -> items
async function loadOral(week) {
  if (!S.cls || !S.cls.access.member) return;
  try { const r = await get(`/api/classes/${S.cls.class.id}/oral?from=${week}&to=${addDays(week, 6)}`); oralCache.set(S.cls.class.id + ':' + week, r.items); rerender(); }
  catch (e) { toast(e.message); }
}
function oralFor(date) {
  const w = monday(date);
  const key = S.cls.class.id + ':' + w;
  if (!oralCache.has(key)) { oralCache.set(key, []); loadOral(w); }
  return oralCache.get(key).filter(o => o.date === date);
}
export function invalidateOral() { oralCache.clear(); }

function currentWeek() {
  if (!S.week) { const t = today(); S.week = weekday(t) >= 6 ? monday(addDays(t, 7)) : monday(t); }
  return S.week;
}
function weekName(w) { return `${dm(w)} až ${dm(addDays(w, 4))}`; }

function hoursRange(cls) {
  const hs = cls.timetable.map(t => t.hour);
  const evHours = S.events.filter(e => e.hour !== null).map(e => e.hour);
  const min = Math.min(1, ...hs, ...evHours.filter(x => x === 0));
  const max = Math.max(6, ...hs);
  return Array.from({ length: max - min + 1 }, (_, i) => min + i);
}

function eventsAt(date, hour) { return S.events.filter(e => e.date === date && e.hour === hour && visibleForMe(e)); }

export function timetableView() {
  if (!S.cls) return { main: h('div', { class: 'scroll' }, h('p', { class: 'empty' }, 'Načítám…')) };
  if (S.ttEdit) return timetableEditor();
  const cls = S.cls;
  const w = currentWeek();
  const days = [0, 1, 2, 3, 4].map(i => addDays(w, i));
  const t = today();
  const par = weekParityOf(w);
  const hours = hoursRange(cls);
  const holidays = S.me.school.holidays;
  if (!S.ttDay) S.ttDay = Math.min(weekday(t), 5);
  const hasParity = cls.timetable.some(x => x.parity !== 'all');
  const lessonHash = (d, hr) => `#/rozvrh/hodina/${d}/${hr}`;

  const pills = (d, hr) => {
    const evs = eventsAt(d, hr);
    const out = evs.map(e => h('span', { class: ['pill', visual(e)] }, kindLabel(e) + (e.groupId ? ' ' + groupCode(e.groupId) : '')));
    if (cls.access.member) {
      const o = oralFor(d).filter(x => x.hour === hr);
      if (o.some(x => x.kind === 'noexam')) out.push(h('span', { class: 'pill oral' }, 'Nezkouší se'));
      const v = o.filter(x => x.kind === 'volunteer').length;
      if (v) out.push(h('span', { class: 'pill oral' }, `Hlásí se ${v}`));
    }
    return out;
  };

  // Phone: one day at a time
  const day = days[S.ttDay - 1];
  const hol = holidayOf(day, holidays);
  const dayLessons = hours.map(hr => {
    const slots = lessonsOn(day, cls).filter(x => x.hour === hr);
    const evs = eventsAt(day, hr);
    if (!slots.length && !evs.length) return null;
    const name = slots.length ? slots.map(s => subjectName(s.subject) + (s.groupId ? ' ' + groupCode(s.groupId) : '')).join(' / ') : subjectName(evs[0].subject);
    const teacher = slots.map(s => s.teacherName).filter(Boolean).join(', ');
    return h('a', { class: 'lesson', href: lessonHash(day, hr) },
      h('span', { class: 'num' }, hr + '.'),
      h('span', { class: 'nm' }, name, teacher ? h('small', null, teacher) : null),
      h('span', { class: 'badges2' }, pills(day, hr)));
  }).filter(Boolean);
  const dayEventsNoHour = S.events.filter(e => e.date === day && e.hour === null && visibleForMe(e));

  // Tablet / desktop: the whole week
  const bells = S.me.school.bells || [];
  const grid = h('table', { class: 'tt ttrows' },
    h('thead', null, h('tr', null, h('th', null, h('span', { class: 'sr' }, 'Den')),
      hours.map(hr => h('th', null, `${hr}.`, bells[hr] ? h('small', null, bells[hr][0]) : null)))),
    h('tbody', null, days.map(d => h('tr', { class: d === t ? 'now' : null }, h('th', { class: ['daycell', d === t && 'now'], scope: 'row' }, DAYS_SHORT[weekday(d)], h('small', null, dm(d))), hours.map(hr => {
      if (holidayOf(d, holidays)) return h('td', null, h('div', { class: 'cell holiday' }, hr === hours[0] ? h('span', null, holidayOf(d, holidays).name) : null));
      const slots = lessonsOn(d, cls).filter(x => x.hour === hr);
      const evs = eventsAt(d, hr);
      if (!slots.length && !evs.length) return h('td', null, h('a', { class: 'cell empty', href: lessonHash(d, hr), 'aria-label': `${DAYS[weekday(d)]} ${hr}. hodina, volno` }));
      const first = evs[0];
      const cellCls = first ? visual(first) : '';
      const code = slots.length ? slots.map(s => s.groupId ? groupCode(s.groupId) : s.subject).join(' / ') : first.subject;
      const label = evs.length ? evs.map(e => kindLabel(e)).join(', ') : slots.map(s => s.teacherName).filter(Boolean).join(', ');
      const o = cls.access.member ? oralFor(d).filter(x => x.hour === hr) : [];
      return h('td', null, h('a', { class: ['cell', cellCls], href: lessonHash(d, hr), style: 'text-decoration:none' },
        h('b', null, code), label ? h('span', null, label) : null,
        o.some(x => x.kind === 'noexam') ? h('span', null, 'Nezkouší se') : o.some(x => x.kind === 'volunteer') ? h('span', null, 'Někdo se hlásí') : null));
    })))));

  const manage = cls.access.manage;
  const main = [
    h('div', { class: 'scroll', 'data-scroll': 'rozvrh' },
      h('div', { class: 'head' }, h('div', null, h('h1', { class: 'big' }, 'Rozvrh'), h('p', { class: 'today' }, `Třída ${cls.class.name}`)),
        manage ? h('button', { class: 'mini', onClick: () => { S.ttEdit = true; S.ttDraft = null; rerender(); } }, icon('edit', 18), 'Upravit rozvrh') : null),
      h('div', { class: 'weekbar' },
        h('button', { class: 'mini', onClick: async () => { S.week = addDays(w, -7); if (S.eventsFrom && S.week < S.eventsFrom) { try { await reloadClass(); } catch {} } rerender(); }, 'aria-label': 'Předchozí týden' }, 'Předchozí'),
        h('span', { class: 'weekname' }, weekName(w), h('small', null, (hasParity ? (par === 'odd' ? 'lichý týden' : 'sudý týden') : `${isoWeek(w)}. týden`) + (monday(t) !== w && !(weekday(t) >= 6 && addDays(monday(t), 7) === w) ? '' : ', tento'))),
        h('button', { class: 'mini', onClick: () => { S.week = addDays(w, 7); rerender(); }, 'aria-label': 'Další týden' }, 'Další')),
      cls.timetable.length ? null : h('div', { class: 'empty' }, h('b', null, 'Rozvrh zatím není vyplněný'), manage ? 'Vyplň ho přes Upravit rozvrh. Pak půjde přidávat testy jedním klepnutím.' : 'Správce třídy ho brzy vyplní. Testy jde přidávat i bez něj.'),
      h('div', { class: 'dayview' },
        h('div', { class: 'daytabs' }, days.map((d, i) => h('button', { class: ['daytab', S.ttDay === i + 1 && 'on', d === t && 'now'], onClick: () => { S.ttDay = i + 1; rerender(); } }, DAYS_SHORT[i + 1], h('small', null, dm(d))))),
        hol ? h('div', { class: 'empty' }, h('b', null, hol.name), 'Volno.') :
          h('div', { class: 'lessons' }, dayLessons.length ? dayLessons : h('p', { class: 'lesson steptext' }, 'Tento den nic.')),
        dayEventsNoHour.length ? h('div', { class: 'daycard', style: 'margin-bottom:16px' }, dayEventsNoHour.map(e => eventRow(e, { base: '#/rozvrh' }))) : null),
      h('div', { class: 'gridwrap' }, grid),
      credit('foot')),
    h('div', { class: 'addbar' }, h('button', { class: 'add', onClick: () => go('#/rozvrh/pridat') }, icon('plus', 20, 2), 'Přidat test nebo úkol'))
  ];
  return { main, wide: S.layout !== 'phone' };
}

// ---------- One lesson: entries, oral examination notes, quick add ----------
export function lessonSide(date, hour) {
  const cls = S.cls;
  if (!cls) return null;
  const slots = lessonsOn(date, cls).filter(x => x.hour === hour);
  const evs = S.events.filter(e => e.date === date && e.hour === hour);
  const bell = S.me.school.bells[hour];
  const member = cls.access.member;
  const notes = member ? oralFor(date).filter(o => o.hour === hour) : [];
  const me = S.me.user.id;
  const subj = slots[0] ? slots[0].subject : evs[0] ? evs[0].subject : null;
  const oral = async (kind, text) => {
    try { await post(`/api/classes/${cls.class.id}/oral`, { date, hour, subject: subj || '-', kind, text: text || '' }); oralCache.clear(); loadOral(monday(date)); }
    catch (e) { toast(e.message); }
  };
  const vol = notes.filter(n => n.kind === 'volunteer');
  const noexam = notes.filter(n => n.kind === 'noexam');
  const free = notes.filter(n => n.kind === 'note');
  const noteInput = h('input', { class: 'inp', type: 'text', maxlength: 300, placeholder: 'Třeba: zkouší jen z minulé látky', 'aria-label': 'Poznámka ke zkoušení' });

  return h('aside', { class: 'side', 'aria-label': 'Hodina' },
    h('div', { class: 'sidetop' }, h('button', { class: 'iconbtn', onClick: closeSide }, icon('back', 20, 2), S.layout === 'phone' ? 'Zpět' : 'Zavřít')),
    h('div', { class: 'scroll', 'data-scroll': 'side' }, h('div', { class: 'pad' },
      h('h2', { class: 'dtitle' }, slots.length ? slots.map(s => subjectName(s.subject) + (s.groupId ? ' ' + groupCode(s.groupId) : '')).join(' / ') : `${hour}. hodina`),
      h('p', { class: 'dwhen' }, `${DAYS[weekday(date)]} ${dm(date)}, ${hour}. hodina${bell ? `, ${bell[0]} až ${bell[1]}` : ''}`),
      slots.some(s => s.teacherName) ? h('p', { class: 'dwhen' }, slots.map(s => s.teacherName).filter(Boolean).join(', ')) : null,
      h('div', { class: 'sect' }, h('h3', null, 'Zapsané'),
        evs.length ? h('div', { class: 'daycard', style: 'margin:0;border:1px solid var(--line)' }, evs.map(e => eventRow(e, { base: '#/rozvrh' }))) : h('p', { class: 'steptext' }, 'Nic. Žádný test ani úkol.')),
      member ? h('div', { class: 'sect actions' },
        (slots.length ? slots : [null]).map(s => h('button', { class: 'plain blue', onClick: () => startAdd({ date, hour, subject: s ? s.subject : subj, groupId: s ? s.groupId : null }, '#/rozvrh') },
          icon('plus', 20, 2), `Přidat sem${s && s.groupId ? ' pro ' + groupCode(s.groupId) : ''}`))) : null,
      member && subj ? h('div', { class: 'sect' }, h('h3', null, 'Zkoušení'),
        h('div', { class: 'twocol' },
          h('button', { class: ['vote', vol.some(v => v.userId === me) && 'yes on'], onClick: () => oral('volunteer') }, vol.some(v => v.userId === me) ? 'Hlásím se' : 'Přihlásit se'),
          h('button', { class: ['vote', noexam.some(v => v.userId === me) && 'yes on'], onClick: () => oral('noexam') }, 'Nezkouší se')),
        vol.length ? h('p', { class: 'voters' }, `Dobrovolně se hlásí: ${vol.map(v => v.name).join(', ')}`) : h('p', { class: 'voters' }, 'Zatím se nikdo nehlásí.'),
        noexam.length ? h('p', { class: 'voters' }, `Nezkouší se, píše ${noexam.map(v => v.name).join(', ')}${noexam.filter(n => n.text).map(n => `: „${n.text}“`).join(' ')}`) : null,
        free.length ? h('div', { class: 'log', style: 'margin-top:10px' }, free.map(n => h('p', null, h('time', null, n.name), n.text,
          n.userId === me || cls.access.classAdmin ? [' ', h('button', { onClick: async () => { await del('/api/oral/' + n.id); oralCache.clear(); loadOral(monday(date)); } }, 'Smazat')] : null))) : null,
        h('div', { class: 'copybox' }, noteInput, h('button', { class: 'mini', onClick: () => { if (noteInput.value.trim()) oral('note', noteInput.value.trim()); } }, 'Přidat'))) : null
    )));
}

// ---------- Timetable editor (class admins) ----------
function timetableEditor() {
  const cls = S.cls;
  if (!S.ttDraft) S.ttDraft = cls.timetable.map(t => ({ ...t }));
  const draft = S.ttDraft;
  const maxH = Math.max(6, ...draft.map(t => t.hour), S.ttMaxHour || 0);
  const minH = draft.some(t => t.hour === 0) || S.ttZero ? 0 : 1;
  const hours = Array.from({ length: maxH - minH + 1 }, (_, i) => minH + i);
  const teachers = cls.allTeachers || [];

  const editCell = async (day, hour) => {
    let rows = draft.filter(t => t.day === day && t.hour === hour).map(t => ({ ...t }));
    if (!rows.length) rows.push({ day, hour, subject: cls.subjects[0] ? cls.subjects[0].code : '', groupId: null, teacherId: null, teacherName: '', parity: 'all' });
    const box = h('div');
    const draw = () => box.replaceChildren(...rows.map((r, i) => h('div', { class: 'tsec', style: 'margin:10px 0 0;padding:12px;border:1px solid var(--line)' },
      h('div', { class: 'field' }, h('label', null, 'Předmět'), h('select', { onChange: e => { r.subject = e.target.value; } }, cls.subjects.map(s => h('option', { value: s.code, selected: r.subject === s.code }, `${s.name} (${s.code})`)))),
      cls.groups.length ? h('div', { class: 'field' }, h('label', null, 'Skupina'), h('select', { onChange: e => { r.groupId = e.target.value ? +e.target.value : null; } },
        h('option', { value: '' }, 'Celá třída'), cls.groups.map(g => h('option', { value: g.id, selected: r.groupId === g.id }, g.code)))) : null,
      h('div', { class: 'field' }, h('label', null, 'Vyučující'), h('select', { onChange: e => { r.teacherId = e.target.value ? +e.target.value : null; } },
        h('option', { value: '' }, 'Bez účtu (napsat jméno níže)'), teachers.map(t => h('option', { value: t.id, selected: r.teacherId === t.id }, t.name)))),
      h('div', { class: 'field' }, h('input', { type: 'text', placeholder: 'Jméno vyučujícího (nepovinné)', 'aria-label': 'Jméno vyučujícího', value: r.teacherId ? '' : r.teacherName || '', onInput: e => { r.teacherName = e.target.value; } })),
      h('div', { class: 'field' }, h('label', null, 'Kdy'), h('select', { onChange: e => { r.parity = e.target.value; } }, ['all', 'odd', 'even'].map(p => h('option', { value: p, selected: r.parity === p }, PARITY_LABEL[p])))),
      h('button', { class: 'mini danger', style: 'margin-top:8px', onClick: () => { rows.splice(i, 1); draw(); } }, 'Odebrat hodinu'))),
      h('button', { class: 'plain', style: 'margin-top:10px', onClick: () => { rows.push({ day, hour, subject: cls.subjects[0].code, groupId: null, teacherId: null, teacherName: '', parity: 'all' }); draw(); } }, icon('plus', 18, 2), 'Další hodina ve stejném čase (skupiny, lichý/sudý)'));
    draw();
    const ok = await modal({ title: `${DAYS[day]}, ${hour}. hodina`, body: box, buttons: [{ label: 'Hotovo', value: true, cls: 'add' }, { label: 'Zrušit', value: false }] });
    if (!ok) return;
    S.ttDraft = draft.filter(t => !(t.day === day && t.hour === hour)).concat(rows.filter(r => r.subject));
    rerender();
  };

  const save = async btn => {
    btn.disabled = true;
    try {
      await put(`/api/classes/${cls.class.id}/timetable`, { slots: S.ttDraft });
      await reloadClass(); S.ttEdit = false; S.ttDraft = null; toast('Rozvrh uložen'); rerender();
    } catch (e) { toast(e.message); btn.disabled = false; }
  };

  return { wide: true, main: h('div', { class: 'scroll ttedit', 'data-scroll': 'ttedit' },
    h('div', { class: 'head' }, h('div', null, h('h1', { class: 'big' }, 'Upravit rozvrh'), h('p', { class: 'today' }, 'Klepni na políčko a vyber předmět. Skupiny a liché/sudé týdny jdou dát do jednoho políčka.'))),
    h('div', { class: 'gridwrap', style: 'display:block' }, h('table', { class: 'tt ttrows' },
      h('thead', null, h('tr', null, h('th', null), hours.map(hr => h('th', null, `${hr}.`)))),
      h('tbody', null, [1, 2, 3, 4, 5].map(d => h('tr', null, h('th', { class: 'daycell', scope: 'row' }, DAYS_SHORT[d]), hours.map(hr => {
        const rows = draft.filter(t => t.day === d && t.hour === hr);
        return h('td', null, h('button', { class: ['cell', !rows.length && 'emptyedit'], onClick: () => editCell(d, hr), 'aria-label': `${DAYS[d]} ${hr}. hodina` },
          rows.length ? rows.map(r => h('span', null, h('b', null, r.subject + (r.groupId ? ' ' + groupCode(r.groupId) : '')), r.parity !== 'all' ? (r.parity === 'odd' ? 'lichý' : 'sudý') : '')) : '+'));
      })))))),
    h('div', { class: 'filterbar', style: 'padding:0 16px 8px' },
      h('button', { class: 'chip', onClick: () => { S.ttMaxHour = maxH + 1; rerender(); } }, `Přidat ${maxH + 1}. hodinu`),
      minH === 1 ? h('button', { class: 'chip', onClick: () => { S.ttZero = true; rerender(); } }, 'Přidat nultou hodinu') : null),
    h('div', { class: 'tsec' }, h('div', { class: 'actions' },
      h('button', { class: 'add', onClick: e => save(e.currentTarget) }, 'Uložit rozvrh'),
      h('button', { class: 'plain', onClick: () => { S.ttEdit = false; S.ttDraft = null; rerender(); } }, 'Zahodit změny'))))
  };
}
