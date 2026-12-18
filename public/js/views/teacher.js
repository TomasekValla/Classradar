import { h, icon, toast, plural } from '../ui.js';
import { get } from '../api.js';
import { S, rerender, go } from '../store.js';
import { today, dayLabel, longDate, monday, addDays } from '../dates.js';
import { eventRow } from './overview.js';
import { credit } from './credit.js';

let loading = false;
let onlyMine = false;
async function load() {
  if (loading) return; loading = true;
  try { S.teacher = await get(`/api/teacher/events?from=${addDays(today(), -14)}&to=${addDays(today(), 90)}`); }
  catch (e) { toast(e.message); S.teacher = { items: [], allowed: [], classes: [] }; }
  loading = false; rerender();
}

export function teacherView() {
  if (!S.teacher) { load(); return { main: h('div', { class: 'scroll' }, h('p', { class: 'empty' }, 'Načítám…')) }; }
  const t = today();
  const hasMine = S.teacher.items.some(e => e.mine);
  const items = S.teacher.items.filter(e => e.date >= t && (!onlyMine || e.mine));
  const weekend = new Date().getDay() % 6 === 0;
  const weekStart = weekend ? addDays(monday(t), 7) : monday(t);
  const weekEnd = addDays(weekStart, 6);
  const thisWeek = items.filter(e => e.date >= weekStart && e.date <= weekEnd && e.status === 'active' && e.kind === 'test').length;
  const weekWord = weekend ? 'Příští týden' : 'Tento týden';
  const groups = [];
  for (const e of items) {
    let g = groups[groups.length - 1];
    if (!g || g.date !== e.date) { g = { date: e.date, items: [] }; groups.push(g); }
    g.items.push(e);
  }
  const scopeOf = e => e.groupCode ? { text: e.groupCode, cls: 'group' } : { text: 'Celá třída', cls: 'class' };
  return { main: [h('div', { class: 'scroll', 'data-scroll': 'ucitel' },
    h('div', { class: 'head' }, h('div', null,
      h('p', { class: 'today' }, longDate(t)),
      h('h1', { class: 'big' }, thisWeek ? `${weekWord} ${thisWeek} ${plural(thisWeek, 'test', 'testy', 'testů')} ve vašich třídách` : `${weekWord} žádný test`))),
    h('section', { class: 'tsec' }, h('h2', null, 'Vaše třídy'),
      S.teacher.allowed.length ? h('p', null, S.teacher.allowed.map(c => c.name).join(', ')) :
        h('p', null, 'Zatím vám žádná třída nezpřístupnila své testy. Třídy si to povolují samy. Testy můžete přidávat i tak.'),
      h('p', { class: 'hint' }, 'Vidíte testy, úkoly a prezentace, které třída nepřidala jako skryté. Když test potvrdíte, třída uvidí, že platí.'),
      h('p', { class: 'hint' }, hasMine ? 'Vaše předměty jsou zvýrazněné, ostatní jsou šedě, abyste o nich věděli při plánování.' : 'Až vám třídy u předmětů vyberou vás jako vyučujícího, budou vaše předměty zvýrazněné a ostatní šedě.')),
    hasMine ? h('div', { class: 'filterbar', style: 'padding-bottom:4px' },
      h('button', { class: ['chip', !onlyMine && 'on'], onClick: () => { onlyMine = false; rerender(); } }, 'Všechno ve třídách'),
      h('button', { class: ['chip', onlyMine && 'on'], onClick: () => { onlyMine = true; rerender(); } }, 'Jen moje předměty')) : null,
    groups.length ? groups.map(g => h('section', null, h('h2', { class: 'dayhead' }, dayLabel(g.date)),
      h('div', { class: 'daycard' }, g.items.map(e => eventRow(e, { base: '#/ucitel', className: e.className, subject: e.subjectName, scope: scopeOf(e), cls: hasMine && !e.mine ? 'other' : null }))))) :
      h('div', { class: 'empty' }, h('b', null, 'Nic naplánovaného'), 'Až třídy přidají testy, objeví se tady.'),
    credit('foot')),
    h('div', { class: 'addbar' }, h('button', { class: 'add', onClick: () => go('#/ucitel/pridat') }, icon('plus', 20, 2), 'Přidat test'))] };
}
