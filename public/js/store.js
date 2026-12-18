// Shared app state. Views read from S and call rerender() / go() / reloadClass() after changes.
import { get } from './api.js';
import { today, addDays } from './dates.js';

export const S = {
  me: null,             // /api/me
  classId: null,        // current class
  cls: null,            // /api/classes/:id
  events: [],           // events of the current class
  eventsFrom: null,
  route: { view: '', side: null, args: [] },
  layout: 'desktop',
  filterAll: false,     // show other groups' entries too
  showPast: false,
  week: null,           // Monday of the shown timetable week
  ttDay: null,          // weekday on the phone timetable
  detail: null,         // loaded event detail
  sideState: {},        // per side panel scratch state (wizard steps etc.)
  teacher: null,        // /api/teacher/events
  school: null          // /api/school
};

let renderFn = () => {};
export function setRender(fn) { renderFn = fn; }
export function rerender() { renderFn(); }

export function go(hash) {
  if (location.hash === hash) rerender();
  else location.hash = hash;
}

export async function reloadClass() {
  if (!S.classId) { S.cls = null; S.events = []; return; }
  // From a week back (or 60 days with "Ukázat i starší"), and further back when the timetable shows an older
  // week, so what was written while someone was away can still be looked up (the server allows ~200 days back).
  let from = addDays(today(), S.showPast ? -60 : -7);
  if (S.week && S.week < from) from = S.week < addDays(today(), -199) ? addDays(today(), -199) : S.week;
  const [cls, ev] = await Promise.all([get(`/api/classes/${S.classId}`), get(`/api/classes/${S.classId}/events?from=${from}&to=${addDays(today(), 200)}`)]);
  S.cls = cls; S.events = ev.items; S.eventsFrom = from;
}

export async function reloadMe() { S.me = await get('/api/me'); }

export const approvedClasses = () => (S.me && S.me.memberships || []).filter(m => m.status === 'approved');
export const isSchoolAdmin = () => S.me && S.me.user && (S.me.user.role === 'owner' || S.me.user.role === 'school_admin');
export const isTeacher = () => S.me && S.me.user && S.me.user.role === 'teacher';
