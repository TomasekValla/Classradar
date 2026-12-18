// How entries are named, coloured and described. One place, so every view says the same thing.
import { S } from './store.js';
import { dayLabel, dm, DAYS, weekday } from './dates.js';

export const KINDS = [
  { id: 'test', label: 'Test' },
  { id: 'homework', label: 'Úkol' },
  { id: 'presentation', label: 'Prezentace' },
  { id: 'makeup', label: 'Dopisování' },
  { id: 'tip', label: 'Možná test', hint: 'Neohlášený, ale tipujeme' },
  { id: 'other', label: 'Jiné' }
];
export const SIZES = [{ id: 'small', label: 'Malý', full: 'Malý test' }, { id: 'normal', label: 'Běžný', full: 'Test' }, { id: 'big', label: 'Velký', full: 'Velký test' }];

export function kindLabel(e) {
  if (e.kind === 'test') return (SIZES.find(s => s.id === e.size) || SIZES[1]).full;
  return (KINDS.find(k => k.id === e.kind) || { label: 'Záznam' }).label;
}

export function subjectName(code, cls = S.cls) {
  const s = cls && cls.subjects.find(x => x.code === code);
  return s ? s.name : code;
}
export function groupCode(id, cls = S.cls) {
  const g = cls && cls.groups.find(x => x.id === id);
  return g ? g.code : '';
}

export function statusInfo(e) {
  if (e.status === 'cancelled') return { text: 'Zrušeno', cls: 'bad' };
  if (e.kind === 'tip') return { text: e.yes ? `Tipuje ${e.yes}` : '', cls: '' };
  if (e.teacherConfirmed) return { text: 'Potvrzeno vyučujícím', cls: 'ok' };
  if (e.disputed) return { text: 'Sporné, řeší správce', cls: 'bad' };
  if (e.yes >= 3) return { text: `Potvrzeno (${e.yes})`, cls: 'ok' };
  return { text: `Nahlášeno (${e.yes})`, cls: '' };
}

export function visual(e) {
  // one card, three signals: colour for who (class / group), size label, type
  if (e.status === 'cancelled') return 'cancel';
  if (e.kind === 'tip') return 'tip';
  if (e.kind === 'test' && e.size === 'big') return 'large';
  return e.groupId ? 'group' : 'class';
}
export const dotClass = e => e.kind === 'tip' ? 'tip' : e.kind === 'test' && e.size === 'big' ? 'large' : e.groupId ? 'group' : '';

export function myGroups() { return (S.cls && S.cls.myGroups) || []; }
export function visibleForMe(e) {
  if (S.filterAll || !e.groupId) return true;
  const mine = myGroups();
  return !mine.length || mine.includes(e.groupId);
}

export function scopeLabel(e, cls = S.cls) {
  if (e.kind === 'tip') return { text: 'Tip třídy', cls: 'tipmark' };
  return e.groupId ? { text: groupCode(e.groupId, cls), cls: 'group' } : { text: 'Celá třída', cls: 'class' };
}

export function whenLabel(e) {
  return `${dayLabel(e.date)}${e.hour !== null && e.hour !== undefined ? `, ${e.hour}. hodina` : ''}`;
}

export function shareText(e, cls = S.cls) {
  const subj = subjectName(e.subject, cls);
  const grp = e.groupId ? ` (${groupCode(e.groupId, cls)})` : '';
  const when = `${DAYS[weekday(e.date)]} ${dm(e.date)}${e.hour !== null && e.hour !== undefined ? `, ${e.hour}. hodina` : ''}`;
  const head = e.status === 'cancelled' ? `ZRUŠENO: ${kindLabel(e)}` : kindLabel(e);
  return `${head}: ${subj}${grp}, ${when}${e.topic ? `\n${e.topic}` : ''}\n${location.origin}/#/e/${e.id}`;
}

export function lessonsOn(date, cls = S.cls) {
  // timetable slots that happen on this date (respecting odd/even weeks)
  if (!cls) return [];
  const wd = weekday(date);
  if (wd > 5) return [];
  const par = weekParityOf(date);
  return cls.timetable.filter(t => t.day === wd && (t.parity === 'all' || t.parity === par));
}
import { weekParity } from './dates.js';
export function weekParityOf(date) { return weekParity(date, S.me && S.me.school ? S.me.school.parityOffset : 0); }
