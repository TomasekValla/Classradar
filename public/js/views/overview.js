import { h, icon, plural } from '../ui.js';
import { S, rerender, go, reloadClass, approvedClasses } from '../store.js';
import { today, addDays, dayLabel, longDate, nextSchoolDays, holidayOf, weekday, DAYS_SHORT, dayNum, monday } from '../dates.js';
import { kindLabel, subjectName, statusInfo, visual, dotClass, visibleForMe, scopeLabel } from '../model.js';
import { credit } from './credit.js';
import { baseHash } from '../app.js';

export function eventRow(e, opts = {}) {
  const st = statusInfo(e);
  const sc = opts.scope || scopeLabel(e);
  const selected = S.route.side && S.route.side.type === 'event' && S.route.side.id === e.id;
  return h('button', { class: ['row', visual(e), selected && 'sel', opts.cls], 'aria-description': opts.cls === 'other' ? 'Předmět jiného vyučujícího' : null, onClick: () => go((opts.base || baseHash()) + '/e/' + e.id) },
    h('span', { class: 'hr' }, e.hour !== null && e.hour !== undefined ? [h('b', null, e.hour + '.'), h('small', null, 'hod')] : h('small', null, 'den')),
    h('span', { class: 'rowbody' },
      h('span', { class: 'l1' }, h('span', { class: 'subj' }, opts.subject || subjectName(e.subject)), h('span', { class: ['type', e.kind === 'test' && e.size === 'big' && e.status !== 'cancelled' && 'large'] }, kindLabel(e))),
      e.topic ? h('span', { class: 'topic' }, e.topic) : null,
      h('span', { class: 'l3' },
        opts.className ? h('span', { class: 'tag cls' }, opts.className) : null,
        h('span', { class: ['tag', sc.cls] }, sc.text),
        st.text ? h('span', { class: ['st', st.cls] }, st.text) : null,
        e.seriesId ? h('span', { class: 'st' }, 'opakuje se') : null,
        e.hidden ? h('span', { class: 'st hiddenmark' }, 'skryté před vyučujícími') : null)));
}

function headline(events, holidays) {
  const t = today();
  const next = nextSchoolDays(t, 1, holidays)[0];
  const tests = events.filter(e => e.date === next && e.status === 'active' && e.kind === 'test');
  const hw = events.filter(e => e.date === next && e.status === 'active' && e.kind === 'homework');
  const when = addDays(t, 1) === next ? 'Zítra' : weekday(next) === 1 ? 'V pondělí' : dayLabel(next).split(',')[0];
  if (tests.length) return `${when} máš ${tests.length} ${plural(tests.length, 'test', 'testy', 'testů')}`;
  if (hw.length) return `${when} odevzdáváš ${hw.length} ${plural(hw.length, 'úkol', 'úkoly', 'úkolů')}`;
  return `${when} žádný test`;
}

export function overviewView() {
  if (!S.cls) return { main: h('div', { class: 'scroll' }, h('p', { class: 'empty' }, 'Načítám…')) };
  const holidays = S.me.school.holidays;
  const t = today();
  const all = S.events.filter(visibleForMe);
  const from = S.showPast ? S.eventsFrom : t;
  const list = all.filter(e => e.date >= from);
  const hidden = S.events.length - all.length;

  const strip = nextSchoolDays(t, 5, holidays, true).map(d => {
    const items = all.filter(e => e.date === d && e.status !== 'cancelled');
    return h('button', { class: 'stripday', 'aria-label': `${dayLabel(d)}, záznamů: ${items.length}`, onClick: () => { S.week = monday(d); S.ttDay = weekday(d); go('#/rozvrh'); } },
      h('span', { class: 'sd' }, d === t ? 'Dnes' : DAYS_SHORT[weekday(d)]), h('span', { class: 'sn' }, dayNum(d)),
      h('span', { class: 'dots' }, items.slice(0, 4).map(e => h('span', { class: ['dot', dotClass(e)] }))));
  });

  // Group by day; holidays get their own quiet row.
  const groups = [];
  for (const e of list) {
    let g = groups[groups.length - 1];
    if (!g || g.date !== e.date) { g = { date: e.date, items: [] }; groups.push(g); }
    g.items.push(e);
  }
  const shownHolidays = holidays.filter(hd => hd.to >= t && hd.from <= addDays(t, 60));
  const blocks = [];
  let hi = 0;
  const holidayBlock = hd => h('section', null, h('h2', { class: 'dayhead' }, hd.from === hd.to ? dayLabel(hd.from) : `${dayLabel(hd.from)} až ${dayLabel(hd.to).toLowerCase()}`),
    h('div', { class: 'daycard' }, h('div', { class: 'row holiday' }, h('span', { class: 'hr' }, h('small', null, 'volno')), h('span', { class: 'rowbody' }, h('span', { class: 'subj' }, hd.name)))));
  for (const g of groups) {
    while (hi < shownHolidays.length && shownHolidays[hi].from <= g.date) blocks.push(holidayBlock(shownHolidays[hi++]));
    blocks.push(h('section', null, h('h2', { class: 'dayhead' }, h('span', null, dayLabel(g.date))), h('div', { class: 'daycard' }, g.items.map(e => eventRow(e)))));
  }
  while (hi < shownHolidays.length) blocks.push(holidayBlock(shownHolidays[hi++]));

  const myClasses = approvedClasses();
  const unread = S.me.unread || 0;
  const main = [
    h('div', { class: 'scroll', 'data-scroll': 'prehled' },
      h('div', { class: 'head' },
        h('div', null,
          h('p', { class: 'today' }, `${longDate(t)}, ${S.cls.class.name}`),
          h('h1', { class: 'big' }, headline(all, holidays))),
        h('a', { class: ['bell', unread && 'has'], href: '#/upozorneni', 'aria-label': unread ? `Upozornění, ${unread} nových` : 'Upozornění' }, icon('bell', 20), unread ? String(unread) : null)),
      h('div', { class: 'strip' }, strip),
      (S.cls.myGroups || []).length || hidden ? h('div', { class: 'filterbar' },
        h('button', { class: ['chip', !S.filterAll && 'on'], onClick: () => { S.filterAll = false; rerender(); } }, 'Moje skupiny'),
        h('button', { class: ['chip', S.filterAll && 'on'], onClick: () => { S.filterAll = true; rerender(); } }, 'Všechny skupiny')) : null,
      !(S.cls.myGroups || []).length && S.cls.groups.length ? h('p', { class: 'hint', style: 'padding:0 20px' }, 'Tip: ve Třídě si zaškrtni svoje skupiny, uvidíš jen to, co se tě týká.') : null,
      blocks.length ? blocks : h('div', { class: 'empty' }, h('b', null, 'Zatím tu nic není'), 'Až někdo přidá test nebo úkol, objeví se tady. Klidně buď první.'),
      h('button', { class: 'more', onClick: async () => { S.showPast = !S.showPast; await reloadClass(); rerender(); } }, S.showPast ? 'Skrýt starší' : 'Ukázat i starší'),
      myClasses.length > 1 ? h('p', { class: 'hint', style: 'text-align:center' }, 'Další třídy přepneš v sekci Třída.') : null,
      credit('foot')),
    h('div', { class: 'addbar' }, h('button', { class: 'add', onClick: () => go(baseHash() + '/pridat') }, icon('plus', 20, 2), 'Přidat test nebo úkol'))
  ];
  return {
    main,
    // On wide screens the design shows the first upcoming entry next to the list.
    defaultSide: null
  };
}
