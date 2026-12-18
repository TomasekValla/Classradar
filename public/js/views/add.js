import { h, icon, toast } from '../ui.js';
import { get, post, patch } from '../api.js';
import { S, rerender, go, reloadClass } from '../store.js';
import { today, addDays, dayLabel, isSchoolDay } from '../dates.js';
import { KINDS, SIZES, kindLabel, subjectName, groupCode, lessonsOn } from '../model.js';
import { closeSide, baseHash } from '../app.js';
import { invalidate, askScope, refreshAfterChange } from './detail.js';

let prefill = null;
// Open the add panel with values already chosen (from a timetable lesson).
export function startAdd(values, hash) { prefill = values; go((hash || baseHash()) + '/pridat'); }

const teacherMode = () => !(S.cls && S.cls.access.member) || S.route.view === 'ucitel';

function shell(title, step, total, back, children) {
  return h('aside', { class: 'side', 'aria-label': title },
    h('div', { class: 'sidetop' },
      h('button', { class: 'iconbtn', onClick: back }, icon('back', 20, 2), step > 1 ? 'Zpět' : 'Zavřít'),
      total ? h('span', { class: 'steptext' }, `Krok ${step} z ${total}`) : null),
    h('div', { class: 'scroll', 'data-scroll': 'side' }, h('div', { class: 'pad' }, children)));
}

function hourSelect(value, onChange, id) {
  return h('select', { id, onChange: e => onChange(e.target.value === '' ? null : +e.target.value) },
    h('option', { value: '', selected: value === null || value === undefined }, 'Bez hodiny (celý den)'),
    Array.from({ length: 11 }, (_, i) => h('option', { value: i, selected: value === i }, `${i}. hodina`)));
}

function subjectOptions(cls) {
  // Subject + group pairs from the timetable first, then the rest of the subjects.
  const seen = new Set(), out = [];
  const mine = cls.myGroups || [];
  cls.timetable.forEach(t => {
    const k = t.subject + ':' + (t.groupId || '');
    if (seen.has(k)) return; seen.add(k);
    out.push({ subject: t.subject, groupId: t.groupId || null, label: subjectName(t.subject, cls) + (t.groupId ? ` (${groupCode(t.groupId, cls)})` : ''), mine: !t.groupId || mine.includes(t.groupId) });
  });
  out.sort((a, b) => (b.mine - a.mine) || a.label.localeCompare(b.label, 'cs'));
  const rest = cls.subjects.filter(s => !out.some(o => o.subject === s.code)).map(s => ({ subject: s.code, groupId: null, label: s.name, mine: true, extra: true }));
  return [...out, ...rest];
}

function upcomingLessons(cls, subject, groupId, n = 3) {
  const out = [];
  const holidays = S.me.school.holidays;
  for (let i = 0, d = today(); i < 42 && out.length < n; i++, d = addDays(d, 1)) {
    if (!isSchoolDay(d, holidays)) continue;
    lessonsOn(d, cls).filter(t => t.subject === subject && (t.groupId || null) === (groupId || null))
      .forEach(t => { if (out.length < n && !out.some(o => o.date === d && o.hour === t.hour)) out.push({ date: d, hour: t.hour }); });
  }
  return out;
}

function duplicates(st) {
  if (!st.date || !st.cls || st.cls.class.id !== (S.cls && S.cls.class.id)) return [];
  return S.events.filter(e => e.status === 'active' && e.date === st.date && e.subject === st.subject &&
    (e.hour === null || st.hour === null || e.hour === st.hour));
}

function semesterEnd(d) { const y = +d.slice(0, 4), m = +d.slice(5, 7); return m <= 1 ? `${y}-01-31` : m <= 6 ? `${y}-06-30` : `${y + 1}-01-31`; }

export function addSide() {
  const st = S.sideState;
  if (!st.step) {
    Object.assign(st, { step: 1, kind: null, subject: null, groupId: null, date: null, hour: null, size: 'normal', topic: '', note: '', repeat: 0, until: null, participants: [], join: true, manual: false, dupOk: false });
    if (teacherMode()) { st.teacher = true; st.step = 0; st.classId = null; }
    else st.cls = S.cls;
    if (prefill) {
      Object.assign(st, prefill);
      if (prefill.subject && prefill.date) st.step = 1; // still choose the type first
      prefill = null;
    }
  }
  const back = () => {
    if (st.step <= (st.teacher ? 0 : 1)) { closeSide(); return; }
    st.step--; if (st.step === 2) st.dupOk = false; rerender();
  };
  const total = st.teacher ? 4 : 3;
  const stepNo = st.teacher ? st.step + 1 : st.step;

  // Step 0 (teachers): which class
  if (st.step === 0) {
    if (!st.classList) {
      get('/api/teacher/events').then(r => { st.classList = r.classes; st.allowed = r.allowed; rerender(); }).catch(e => toast(e.message));
      return shell('Přidat', 1, total, back, h('p', { class: 'steptext' }, 'Načítám třídy…'));
    }
    return shell('Přidat', 1, total, back, [
      h('h2', { class: 'dtitle' }, 'Do které třídy?'),
      h('div', { class: 'subjects', style: 'margin-top:16px' }, st.classList.map(c => h('button', { class: ['choice', st.classId === c.id && 'on'], onClick: async () => {
        st.classId = c.id;
        try { st.cls = await get('/api/classes/' + c.id); st.step = 1; rerender(); } catch (e) { toast(e.message); }
      } }, c.name))),
      h('p', { class: 'hint', style: 'margin-top:14px' }, 'Test můžete přidat do jakékoliv třídy. Když ho tam studenti už mají, záznamy se spojí a třída uvidí, že ho potvrzujete.')
    ]);
  }

  const cls = st.cls;
  // Step 1: what
  if (st.step === 1) {
    const kinds = st.teacher ? KINDS.filter(k => k.id !== 'tip') : KINDS;
    return shell('Přidat', stepNo, total, back, [
      h('h2', { class: 'dtitle' }, 'Co přidáváš?'),
      st.teacher ? h('p', { class: 'dwhen' }, `Třída ${cls.class.name}`) : null,
      h('div', { class: 'choices', style: 'margin-top:16px' }, kinds.map(k => h('button', { class: ['choice', st.kind === k.id && 'on'], onClick: () => {
        st.kind = k.id; st.step = st.subject && st.date !== null && st.date ? 3 : 2; rerender();
      } }, k.label, k.hint ? h('small', null, k.hint) : null)))
    ]);
  }

  // Step 2: subject and when
  if (st.step === 2) {
    const opts = subjectOptions(cls);
    const slots = st.subject ? upcomingLessons(cls, st.subject, st.groupId) : [];
    const dups = st.date ? duplicates(st) : [];
    const pick = o => { st.subject = o.subject; st.groupId = o.groupId; st.date = null; st.hour = null; st.manual = !upcomingLessons(cls, o.subject, o.groupId, 1).length; st.dupOk = false; st.reveal = 'slots'; rerender(); };
    const choose = (date, hour) => { st.date = date; st.hour = hour; st.dupOk = false; if (!duplicates(st).length) st.step = 3; else st.reveal = 'warn'; rerender(); };
    const mainOpts = opts.filter(o => !o.extra), extra = opts.filter(o => o.extra);
    queueMicrotask(() => { st.reveal = null; });
    return shell('Přidat', stepNo, total, back, [
      h('h2', { class: 'dtitle' }, 'Z jakého předmětu?'),
      h('div', { class: 'subjects', style: 'margin-top:16px' }, mainOpts.map(o => h('button', { class: ['choice', st.subject === o.subject && st.groupId === o.groupId && 'on'], onClick: () => pick(o) }, o.label))),
      extra.length ? h('details', { class: 'sect', open: extra.some(o => o.subject === st.subject) || !mainOpts.length },
        h('summary', { class: 'steptext', style: 'min-height:44px;cursor:pointer' }, mainOpts.length ? 'Další předměty' : 'Předměty (rozvrh zatím není vyplněný)'),
        h('div', { class: 'subjects', style: 'margin-top:8px' }, extra.map(o => h('button', { class: ['choice', st.subject === o.subject && st.groupId === o.groupId && 'on'], onClick: () => pick(o) }, o.label)))) : null,
      st.subject ? h('div', { class: 'sect', 'data-reveal': st.reveal === 'slots' ? '1' : null }, h('h3', null, 'Kdy?'),
        h('div', { class: 'slots' },
          slots.map((o, i) => h('button', { class: ['choice', 'slot', st.date === o.date && st.hour === o.hour && 'on'], onClick: () => choose(o.date, o.hour) },
            dayLabel(o.date), h('small', null, `${o.hour}. hodina${i === 0 ? ', příští hodina' : ''}`))),
          h('button', { class: ['choice', st.manual && 'on'], onClick: () => { st.manual = !st.manual; rerender(); } }, 'Jiný den', h('small', null, 'Vybrat datum a hodinu ručně'))),
        st.manual ? h('div', { class: 'sect' },
          h('div', { class: 'field' }, h('label', { for: 'a-date' }, 'Datum'), h('input', { id: 'a-date', type: 'date', value: st.mDate || '', min: addDays(today(), -60), onChange: e => { st.mDate = e.target.value; } })),
          h('div', { class: 'field' }, h('label', { for: 'a-hour' }, 'Hodina'), hourSelect(st.mHour ?? null, v => { st.mHour = v; }, 'a-hour')),
          h('button', { class: 'add', style: 'margin-top:14px', onClick: () => { if (!st.mDate) { toast('Vyber datum'); return; } choose(st.mDate, st.mHour ?? null); } }, 'Pokračovat')) : null) : null,
      dups.length && !st.dupOk ? h('div', { class: 'sect warn', 'data-reveal': st.reveal === 'warn' ? '1' : null },
        h('span', null, `Tady už je zapsané: ${dups.map(e => `${kindLabel(e)}${e.groupId ? ' ' + groupCode(e.groupId) : ''}${e.topic ? ', ' + e.topic : ''}`).join('; ')}. Je to ono?`),
        h('button', { onClick: () => go(baseHash() + '/e/' + dups[0].id) }, 'Ano, otevřít'),
        h('button', { onClick: () => { st.dupOk = true; st.step = 3; rerender(); } }, 'Ne, přidat další')) : null
    ]);
  }

  // Step 3: details
  const isTest = st.kind === 'test' || st.kind === 'tip';
  const save = async btn => {
    btn.disabled = true;
    const body = { kind: st.kind, size: isTest ? st.size : 'normal', subject: st.subject, groupId: st.groupId, date: st.date, hour: st.hour, topic: st.topic, note: st.note };
    if (st.repeat) body.repeat = { every: st.repeat, until: st.until || semesterEnd(st.date) };
    if (st.kind === 'presentation') body.participants = st.participants;
    if (st.kind === 'makeup') body.join = st.join;
    try {
      const r = await post(`/api/classes/${cls.class.id}/events`, body);
      invalidate();
      S.teacher = null;
      if (!st.teacher || (S.cls && S.cls.class.id === cls.class.id)) await reloadClass();
      toast(r.merged ? 'Třída už ho měla zapsaný. Záznamy jsou spojené a test je potvrzený.' : r.count > 1 ? `Přidáno ${r.count} termínů` : 'Přidáno. Spolužáci to teď uvidí.',
        r.batch ? { label: 'Vrátit zpět', run: async () => { try { await post(`/api/batch/${r.batch}/undo`); await refreshAfterChange(r.id, 'Vráceno zpět'); go(baseHash()); } catch (e) { toast(e.message); } } } : null);
      go(baseHash() + '/e/' + r.id);
    } catch (e) { toast(e.message); btn.disabled = false; }
  };
  const people = cls.people || [];
  return shell('Přidat', stepNo, total, back, [
    h('h2', { class: 'dtitle' }, `${(KINDS.find(k => k.id === st.kind) || {}).label}: ${subjectName(st.subject, cls)}`),
    h('p', { class: 'dwhen' }, `${dayLabel(st.date)}${st.hour !== null ? `, ${st.hour}. hodina` : ''}${st.teacher ? `, třída ${cls.class.name}` : ''}`),
    isTest ? h('div', { class: 'sect' }, h('h3', null, 'Jak velký?'),
      h('div', { class: 'seg' }, SIZES.map(z => h('button', { class: ['choice', st.size === z.id && 'on'], onClick: () => { st.size = z.id; rerender(); } }, z.label)))) : null,
    h('div', { class: 'sect field' }, h('label', { for: 'a-topic' }, st.kind === 'homework' ? 'Co je potřeba udělat?' : st.kind === 'presentation' ? 'Téma' : 'Z čeho to je?'),
      h('input', { id: 'a-topic', type: 'text', maxlength: 200, value: st.topic, placeholder: st.kind === 'test' ? 'Třeba: Unit 4, slovíčka' : '', onInput: e => { st.topic = e.target.value; } })),
    cls.groups.length ? h('div', { class: 'sect field' }, h('label', { for: 'a-group' }, 'Pro koho'),
      h('select', { id: 'a-group', onChange: e => { st.groupId = e.target.value ? +e.target.value : null; } },
        h('option', { value: '', selected: !st.groupId }, 'Celá třída'),
        cls.groups.map(g => h('option', { value: g.id, selected: st.groupId === g.id }, `Skupina ${g.code}`)))) : null,
    st.kind === 'presentation' && people.length ? h('div', { class: 'sect' }, h('h3', null, 'Kdo prezentuje'),
      people.map(p => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.participants.includes(p.id), onChange: e => {
        st.participants = e.target.checked ? [...st.participants, p.id] : st.participants.filter(x => x !== p.id);
      } }), h('span', null, p.name)))) : null,
    st.kind === 'makeup' && !st.teacher ? h('label', { class: 'check sect' }, h('input', { type: 'checkbox', checked: st.join, onChange: e => { st.join = e.target.checked; } }), h('span', null, 'Jdu taky')) : null,
    h('div', { class: 'sect' }, h('h3', null, 'Opakuje se?'),
      h('div', { class: 'seg' }, [[0, 'Ne'], [1, 'Každý týden'], [2, 'Ob týden']].map(([v, l]) => h('button', { class: ['choice', st.repeat === v && 'on'], onClick: () => { st.repeat = v; if (v && !st.until) st.until = semesterEnd(st.date); rerender(); } }, l))),
      st.repeat ? h('div', { class: 'field', style: 'margin-top:10px' }, h('label', { for: 'a-until' }, 'Až do'),
        h('input', { id: 'a-until', type: 'date', value: st.until, min: addDays(st.date, 7), onChange: e => { st.until = e.target.value; } }),
        h('small', null, 'Prázdniny se přeskočí samy.')) : null),
    h('details', { class: 'sect' }, h('summary', { class: 'steptext', style: 'min-height:44px;cursor:pointer' }, 'Přidat poznámku'),
      h('div', { class: 'field' }, h('textarea', { 'aria-label': 'Poznámka', maxlength: 1000, onInput: e => { st.note = e.target.value; } }, st.note))),
    h('div', { class: 'sect' }, h('button', { class: 'add', onClick: e => save(e.currentTarget) }, 'Přidat'))
  ]);
}

// ---------- Edit / move ----------
export function editSide(id) {
  const st = S.sideState;
  if (!st.loaded) {
    if (!st.loading) {
      st.loading = true;
      get('/api/events/' + id).then(async d => {
        const cls = S.cls && S.cls.class.id === d.item.classId ? S.cls : await get('/api/classes/' + d.item.classId);
        Object.assign(st, { loaded: true, d, cls, f: { ...d.item } });
        rerender();
      }).catch(e => toast(e.message));
    }
    return shell('Upravit', 0, 0, () => go(baseHash() + '/e/' + id), h('p', { class: 'steptext' }, 'Načítám…'));
  }
  const { d, cls, f } = st;
  const isTest = f.kind === 'test' || f.kind === 'tip';
  const save = async btn => {
    const o = d.item;
    const body = {};
    for (const k of ['kind', 'size', 'subject', 'groupId', 'date', 'hour', 'topic', 'note']) if (f[k] !== o[k]) body[k] = f[k];
    if (f.kind === 'presentation') body.participants = f.participants.map(p => p.id);
    if (!Object.keys(body).length) { go(baseHash() + '/e/' + id); return; }
    const scope = await askScope(d, 'Upravit');
    if (!scope) return;
    btn.disabled = true;
    try {
      const r = await patch('/api/events/' + id, { ...body, scope });
      go(baseHash() + '/e/' + id);
      await refreshAfterChange(id, 'Uloženo', r.batch);
    } catch (e) { toast(e.message); btn.disabled = false; }
  };
  const people = cls.people || [];
  return shell('Upravit', 0, 0, () => go(baseHash() + '/e/' + id), [
    h('h2', { class: 'dtitle' }, 'Upravit nebo přesunout'),
    h('p', { class: 'dwhen' }, 'Každá změna se zapíše do historie a jde vrátit zpět.'),
    h('div', { class: 'sect field' }, h('label', { for: 'e-kind' }, 'Druh'),
      h('select', { id: 'e-kind', onChange: e => { f.kind = e.target.value; rerender(); } }, KINDS.map(k => h('option', { value: k.id, selected: f.kind === k.id }, k.label)))),
    isTest ? h('div', { class: 'sect' }, h('h3', null, 'Velikost'), h('div', { class: 'seg' }, SIZES.map(z => h('button', { class: ['choice', f.size === z.id && 'on'], onClick: () => { f.size = z.id; rerender(); } }, z.label)))) : null,
    h('div', { class: 'sect field' }, h('label', { for: 'e-subj' }, 'Předmět'),
      h('select', { id: 'e-subj', onChange: e => { f.subject = e.target.value; } }, cls.subjects.map(s => h('option', { value: s.code, selected: f.subject === s.code }, s.name)))),
    cls.groups.length ? h('div', { class: 'sect field' }, h('label', { for: 'e-group' }, 'Pro koho'),
      h('select', { id: 'e-group', onChange: e => { f.groupId = e.target.value ? +e.target.value : null; } },
        h('option', { value: '', selected: !f.groupId }, 'Celá třída'), cls.groups.map(g => h('option', { value: g.id, selected: f.groupId === g.id }, `Skupina ${g.code}`)))) : null,
    h('div', { class: 'sect twocol' },
      h('div', { class: 'field' }, h('label', { for: 'e-date' }, 'Datum'), h('input', { id: 'e-date', type: 'date', value: f.date, onChange: e => { if (e.target.value) f.date = e.target.value; } })),
      h('div', { class: 'field', style: 'margin-top:0' }, h('label', { for: 'e-hour' }, 'Hodina'), hourSelect(f.hour, v => { f.hour = v; }, 'e-hour'))),
    h('div', { class: 'sect field' }, h('label', { for: 'e-topic' }, 'Popis'), h('input', { id: 'e-topic', type: 'text', maxlength: 200, value: f.topic, onInput: e => { f.topic = e.target.value; } })),
    h('div', { class: 'sect field' }, h('label', { for: 'e-note' }, 'Poznámka'), h('textarea', { id: 'e-note', maxlength: 1000, onInput: e => { f.note = e.target.value; } }, f.note)),
    f.kind === 'presentation' && people.length ? h('div', { class: 'sect' }, h('h3', null, 'Kdo prezentuje'),
      people.map(p => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.participants.some(x => x.id === p.id), onChange: e => {
        f.participants = e.target.checked ? [...f.participants, p] : f.participants.filter(x => x.id !== p.id);
      } }), h('span', null, p.name)))) : null,
    h('div', { class: 'sect actions' },
      h('button', { class: 'add', onClick: e => save(e.currentTarget) }, 'Uložit'),
      h('button', { class: 'plain', onClick: () => go(baseHash() + '/e/' + id) }, 'Zpět bez uložení'))
  ]);
}
