// Třída > Historie třídy: every creation, change, cancellation and membership change, newest first.
import { h, icon, toast } from '../ui.js';
import { get } from '../api.js';
import { S, rerender } from '../store.js';
import { fmtTime } from './detail.js';
import { subjectName, KINDS } from '../model.js';
import { dm } from '../dates.js';
import { credit } from './credit.js';

const L = { classId: null, items: null, more: false, loading: false, filter: 'all' };

async function load(more) {
  if (L.loading) return;
  L.loading = true;
  try {
    const before = more && L.items.length ? `&before=${encodeURIComponent(L.items[L.items.length - 1].at)}` : '';
    const r = await get(`/api/classes/${S.classId}/log?x=1${before}`);
    L.items = more ? [...L.items, ...r.items] : r.items;
    L.more = r.more; L.classId = S.classId;
  } catch (e) { toast(e.message); L.items = L.items || []; }
  L.loading = false;
  rerender();
}

export function classLogView() {
  if (!S.cls) return { main: h('div', { class: 'scroll' }, h('p', { class: 'empty' }, 'Načítám…')) };
  if (L.classId !== S.classId || !L.items) { L.items = null; load(false); }
  const items = (L.items || []).filter(x => L.filter === 'all' || (L.filter === 'members' ? x.admin : !x.admin));
  const kind = k => (KINDS.find(x => x.id === k) || { label: '' }).label;
  // Group by day for easier reading
  const days = [];
  for (const it of items) {
    const d = fmtTime(it.at).split(' ').slice(0, 3).join(' ');
    let g = days[days.length - 1];
    if (!g || g.d !== d) { g = { d, items: [] }; days.push(g); }
    g.items.push(it);
  }
  return { main: h('div', { class: 'scroll', 'data-scroll': 'trida-historie' },
    h('div', { class: 'head' }, h('div', null, h('a', { class: 'today', href: '#/trida' }, `Třída ${S.cls.class.name}`), h('h1', { class: 'big' }, 'Historie třídy'))),
    h('div', { class: 'filterbar', style: 'padding-bottom:8px' },
      [['all', 'Všechno'], ['entries', 'Testy a úkoly'], ['members', 'Členové a role']].map(([id, label]) =>
        h('button', { class: ['chip', L.filter === id && 'on'], onClick: () => { L.filter = id; rerender(); } }, label))),
    L.items === null ? h('p', { class: 'empty' }, 'Načítám…') :
      days.length ? days.map(g => h('section', null, h('h2', { class: 'dayhead' }, g.d),
        h('div', { class: 'daycard' }, g.items.map(it => h(it.eventId ? 'a' : 'div', { class: 'row', href: it.eventId ? `#/prehled/e/${it.eventId}` : null, style: 'text-decoration:none;color:var(--ink)' },
          h('span', { class: 'rowbody' },
            h('span', { class: it.undone ? 'undone' : null, style: it.undone ? 'text-decoration:line-through;color:var(--soft)' : null }, it.text),
            h('span', { class: 'l3' },
              h('span', { class: 'st' }, fmtTime(it.at).split(' ').slice(3).join(' ')),
              it.eventId ? h('span', { class: 'st' }, `${kind(it.kind)} ${subjectName(it.subject)}, ${dm(it.date)}`) : h('span', { class: 'tag class' }, 'členové')))))))) :
        h('div', { class: 'empty' }, 'Zatím se tu nic nestalo.'),
    L.more ? h('button', { class: 'more', onClick: () => load(true) }, 'Načíst starší') : null,
    credit('foot')) };
}
