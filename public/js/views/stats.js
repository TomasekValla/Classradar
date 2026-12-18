// Statistiky: plain totals for the whole school and your class. Never individuals, never tips.
// Forms: stat tiles for single numbers, a one-series bar list (with values printed) for rankings and shares.
import { h, toast, plural } from '../ui.js';
import { get } from '../api.js';
import { S, rerender } from '../store.js';
import { credit } from './credit.js';
import { DAYS } from '../dates.js';

let data = null, loadedFor = null, loading = false;
async function load() {
  if (loading) return; loading = true;
  try { data = await get('/api/stats' + (S.classId ? `?classId=${S.classId}` : '')); loadedFor = S.classId; }
  catch (e) { toast(e.message); data = { error: e.message }; }
  loading = false; rerender();
}

const fmt = n => new Intl.NumberFormat('cs-CZ').format(n);
const tile = (value, label) => h('div', { class: 'stat' }, h('b', null, value), h('span', null, label));

function barList(rows, unit = '') {
  const max = Math.max(1, ...rows.map(r => r.value));
  return h('div', { class: 'bars', role: 'table' }, rows.map(r => h('div', { class: 'bar', role: 'row', title: `${r.name}: ${r.value}${unit}` },
    h('span', { role: 'cell' }, r.name),
    h('span', { class: 'track', 'aria-hidden': 'true' }, h('span', { class: 'fill', style: `width:${Math.max(2, Math.round(100 * r.value / max))}%` })),
    h('span', { class: 'val', role: 'cell' }, `${String(r.value).replace('.', ',')}${unit}`))));
}

function countTiles(c) {
  return h('div', { class: 'statgrid' },
    tile(fmt(c.tests), plural(c.tests, 'test', 'testy', 'testů')),
    tile(fmt(c.bigTests), 'z toho velkých'),
    tile(fmt(c.homework), plural(c.homework, 'úkol', 'úkoly', 'úkolů')),
    tile(fmt(c.presentations), plural(c.presentations, 'prezentace', 'prezentace', 'prezentací')),
    tile(fmt(c.makeups), 'dopisování'),
    tile(fmt(c.votes), plural(c.votes, 'hlas', 'hlasy', 'hlasů')),
    tile(fmt(c.confirmedByTeacher), 'potvrdili vyučující'),
    tile(fmt(c.cancelled), 'zrušeno'));
}

function extras(c) {
  return [
    c.busiestWeekday !== null && c.busiestWeekday !== undefined ? h('p', { style: 'margin-top:12px' }, 'Nejvíc testů se píše ', h('b', null, `${DAYS[c.busiestWeekday === 0 ? 7 : c.busiestWeekday]}`), '.') : null,
    c.topSubjects && c.topSubjects.length ? [h('h3', { style: 'margin-top:14px;font-size:15px' }, 'Nejvíc testů z předmětů'), barList(c.topSubjects.map(s => ({ name: s.name, value: s.n })))] : null
  ];
}

export function statsView() {
  if (!data || loadedFor !== S.classId) { if (!loading) load(); return { main: h('div', { class: 'scroll' }, h('p', { class: 'empty' }, 'Počítám…')) }; }
  if (data.error) return { main: h('div', { class: 'scroll' }, h('p', { class: 'empty' }, data.error)) };
  const sc = data.school, cl = data.class;
  const since = new Date(sc.since).toLocaleDateString('cs-CZ');
  return { main: h('div', { class: 'scroll', 'data-scroll': 'statistiky' },
    h('div', { class: 'head' }, h('div', null, h('h1', { class: 'big' }, 'Statistiky'), h('p', { class: 'today' }, `Od ${since}. Jen součty, nikdy jednotlivci. Tipy na testy se nepočítají.`))),
    cl ? h('section', { class: 'tsec' }, h('h2', null, `Třída ${cl.name}`), h('p', null, `${cl.members} ${plural(cl.members, 'člen', 'členové', 'členů')}`), countTiles(cl), extras(cl)) : null,
    h('section', { class: 'tsec' }, h('h2', null, 'Celá škola'),
      h('p', null, `${sc.classes} ${plural(sc.classes, 'třída', 'třídy', 'tříd')}, ${sc.students} ${plural(sc.students, 'student', 'studenti', 'studentů')}, ${sc.teachers} ${plural(sc.teachers, 'vyučující', 'vyučující', 'vyučujících')}`),
      countTiles(sc), extras(sc)),
    h('section', { class: 'tsec' }, h('h2', null, 'Čas v appce'),
      sc.time ? h('div', { class: 'statgrid' },
        tile(`${String(sc.time.totalHours).replace('.', ',')} h`, 'celkem všichni dohromady'),
        tile(`${String(sc.time.avgMinutesPerDay).replace('.', ',')} min`, 'průměrně za den na člověka'),
        tile(fmt(sc.time.days), plural(sc.time.days, 'den měření', 'dny měření', 'dní měření'))) :
        h('p', { class: 'steptext' }, `Zatím málo dat. Počítají se jen dny, kdy appku použilo aspoň ${data.minGroup} lidí se souhlasem se statistikami.`),
      h('p', { class: 'hint' }, `Počítá se jen u lidí, kteří souhlasili se statistikami (Nastavení > Soukromí), a jen když je appka otevřená a používaná. Den s méně než ${data.minGroup} takovými lidmi se nezapočítá vůbec, dnešek se přičte až zítra.`)),
    h('section', { class: 'tsec' }, h('h2', null, 'Zařízení za posledních 90 dní'),
      sc.os.items.length ? [h('h3', { style: 'margin-top:6px;font-size:15px' }, 'Operační systémy'), barList(sc.os.items.map(x => ({ name: x.name, value: x.pct })), ' %'),
        h('h3', { style: 'margin-top:14px;font-size:15px' }, 'Prohlížeče'), barList(sc.browsers.items.map(x => ({ name: x.name, value: x.pct })), ' %'),
        h('p', { class: 'hint' }, `Systém nebo prohlížeč, který ten den použilo méně než ${data.minGroup} lidí, je schovaný pod „Jiný“.`)] :
        h('p', { class: 'steptext' }, `Zatím málo dat (počítají se jen dny s aspoň ${data.minGroup} lidmi se souhlasem).`)),
    sc.perClass && sc.perClass.some(x => x.n) ? h('section', { class: 'tsec' }, h('h2', null, 'Záznamy podle tříd'), barList(sc.perClass.filter(x => x.n).map(x => ({ name: x.name, value: x.n })))) : null,
    credit('foot')) };
}
