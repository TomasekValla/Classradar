// Dates are 'YYYY-MM-DD' strings in Prague time, like on the server.
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit' });
export const today = () => fmt.format(new Date());

const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const iso = t => t.toISOString().slice(0, 10);
export const addDays = (s, n) => { const t = parse(s); t.setUTCDate(t.getUTCDate() + n); return iso(t); };
export const weekday = s => { const w = parse(s).getUTCDay(); return w === 0 ? 7 : w; };
export const diff = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);
export const monday = s => addDays(s, 1 - weekday(s));
export function isoWeek(s) {
  const t = parse(s); const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
}

export const DAYS = ['', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota', 'neděle'];
export const DAYS_SHORT = ['', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];
const MONTHS = ['', 'ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

export const dm = s => { const [, m, d] = s.split('-'); return `${+d}. ${+m}.`; };
export const dayNum = s => +s.slice(8);
export function longDate(s) { const [, m, d] = s.split('-'); return `${cap(DAYS[weekday(s)])} ${+d}. ${MONTHS[+m]}`; }

// "Zítra, pátek 6. 11." / "Pondělí 9. 11." / "Dnes, čtvrtek 5. 11."
export function dayLabel(s) {
  const t = today(); const n = diff(t, s);
  const base = `${DAYS[weekday(s)]} ${dm(s)}`;
  if (n === 0) return 'Dnes, ' + base;
  if (n === 1) return 'Zítra, ' + base;
  if (n === -1) return 'Včera, ' + base;
  return cap(base);
}

export function weekParity(s, offset) { return (isoWeek(s) + (offset || 0)) % 2 === 1 ? 'odd' : 'even'; }
export const PARITY_LABEL = { all: 'Každý týden', odd: 'Lichý týden', even: 'Sudý týden' };

export function holidayOf(s, holidays) { return (holidays || []).find(h => s >= h.from && s <= h.to) || null; }
export const isSchoolDay = (s, holidays) => weekday(s) <= 5 && !holidayOf(s, holidays);

export function nextSchoolDays(from, n, holidays, includeFrom = false) {
  const out = []; let d = includeFrom ? addDays(from, -1) : from;
  for (let i = 0; out.length < n && i < 120; i++) { d = addDays(d, 1); if (isSchoolDay(d, holidays)) out.push(d); }
  return out;
}
