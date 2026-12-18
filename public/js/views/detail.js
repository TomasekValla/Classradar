import { h, icon, toast, modal, confirmBox, waLink } from '../ui.js';
import { get, post } from '../api.js';
import { S, rerender, go, reloadClass, reloadMe } from '../store.js';
import { kindLabel, subjectName, groupCode, statusInfo, scopeLabel, whenLabel, shareText } from '../model.js';
import { closeSide, baseHash } from '../app.js';

const cache = new Map();      // event id -> detail
const classCache = new Map(); // class id -> structure for entries of other classes (teachers)

export function invalidate(id) { if (id) cache.delete(id); else cache.clear(); }

async function load(id) {
  try {
    const d = await get('/api/events/' + id);
    const cid = d.item.classId;
    if (S.cls && S.cls.class.id === cid) d.cls = S.cls;
    else { if (!classCache.has(cid)) classCache.set(cid, await get('/api/classes/' + cid)); d.cls = classCache.get(cid); }
    cache.set(id, d);
  } catch (e) { cache.set(id, { error: e.message }); }
  rerender();
}

export async function refreshAfterChange(id, msg, batch) {
  invalidate(id);
  S.teacher = null;
  await reloadClass();
  if (msg) toast(msg, batch ? { label: 'Vrátit zpět', run: () => undoBatch(batch, id) } : null);
  rerender();
}
async function undoBatch(batch, id) {
  try { await post(`/api/batch/${batch}/undo`); await refreshAfterChange(id, 'Vráceno zpět'); }
  catch (e) { toast(e.message); }
}

// "Only this one, or the following too?" for entries in a series.
export async function askScope(d, what) {
  if (!d.item.seriesId || d.seriesCount <= 1) return 'one';
  return modal({ title: `${what}: jen tenhle, nebo i další?`, text: `Záznam se opakuje. Od tohoto dne jich je v řadě ${d.seriesCount}.`,
    buttons: [{ label: 'Jen tenhle', value: 'one', cls: 'add' }, { label: 'Tenhle i všechny další', value: 'following', cls: 'plain blue' }, { label: 'Zpět', value: null }] });
}

function sideShell(children) {
  return h('aside', { class: 'side', 'aria-label': 'Detail' },
    h('div', { class: 'sidetop' }, h('button', { class: 'iconbtn', onClick: closeSide }, icon('back', 20, 2), S.layout === 'phone' ? 'Zpět' : 'Zavřít')),
    h('div', { class: 'scroll', 'data-scroll': 'side' }, h('div', { class: 'pad' }, children)));
}

export function detailSide(id) {
  const d = cache.get(id);
  if (!d) { load(id); return sideShell(h('p', { class: 'steptext' }, 'Načítám…')); }
  if (d.error) return sideShell(h('p', { class: 'err' }, d.error));
  const e = d.item, cls = d.cls, can = d.can;
  const st = statusInfo(e);
  const sc = scopeLabel(e, cls);
  const act = async (fn, msg) => {
    try { const r = await fn(); await refreshAfterChange(id, msg, r && r.batch); }
    catch (err) { toast(err.message); }
  };
  const vote = v => act(() => post(`/api/events/${id}/vote`, { value: e.myVote === v ? 0 : v }));

  const memberView = !!(cls.access && cls.access.member);
  const isTeacherView = !memberView;
  const voteTitle = e.kind === 'tip' ? 'Myslíš si to taky?' : 'Platí to?';

  return sideShell([
    h('h2', { class: 'dtitle' }, subjectName(e.subject, cls)),
    h('p', { class: 'dwhen' }, whenLabel(e) + (isTeacherView ? `, třída ${cls.class.name}` : '')),
    h('div', { class: 'l1', style: 'margin-top:10px' },
      h('span', { class: ['type', e.kind === 'test' && e.size === 'big' && 'large'] }, kindLabel(e)),
      h('span', { class: ['tag', sc.cls] }, sc.text),
      e.hidden ? h('span', { class: 'st' }, 'skryté před vyučujícími') : null),
    e.deleted ? h('div', { class: 'banner' }, h('span', null, 'Smazáno'), can.remove || memberView ? h('button', { onClick: () => act(() => post(`/api/events/${id}/restore`), 'Obnoveno') }, 'Obnovit') : null) : null,
    e.status === 'cancelled' ? h('div', { class: 'banner' }, h('span', null, 'Zrušeno'), can.edit ? h('button', { onClick: () => act(() => post(`/api/events/${id}/restore`), 'Zrušení vráceno') }, 'Vrátit zpět') : null) : null,
    e.disputed && e.status === 'active' ? h('div', { class: 'banner warnb' }, h('span', null, 'Sporné: víc lidí nesouhlasí. Správce třídy to prověří.')) : null,
    e.teacherConfirmed ? h('div', { class: 'banner okb' }, h('span', null, `Potvrdil(a) ${e.teacherName || 'vyučující'}. Slovo vyučujícího platí.`)) : null,
    h('div', { class: 'sect' }, h('h3', null, e.kind === 'homework' ? 'Co je potřeba' : e.kind === 'presentation' ? 'Téma' : 'Z čeho to je'), h('p', null, e.topic || h('span', { class: 'steptext' }, 'Zatím bez popisu. Doplň ho přes Upravit.'))),
    e.note ? h('div', { class: 'sect' }, h('h3', null, 'Poznámka'), h('p', { style: 'white-space:pre-wrap' }, e.note)) : null,

    e.kind === 'tip' ? h('div', { class: 'sect' }, h('h3', null, 'Tip třídy'),
      h('p', { class: 'steptext' }, 'Test není ohlášený. Třída si jen tipuje, že přijde. Vyučující tipy v aplikaci nevidí.'),
      can.edit ? h('button', { class: 'plain blue', style: 'margin-top:10px', onClick: () => act(() => post(`/api/events/${id}/tip-to-test`), 'Z tipu je test') }, 'Test je ohlášený, změnit na test') : null) : null,

    e.kind === 'presentation' && e.participants.length ? h('div', { class: 'sect' }, h('h3', null, 'Prezentují'), h('div', { class: 'people' }, e.participants.map(p => h('span', { class: 'person' }, p.name)))) : null,
    e.kind === 'makeup' ? h('div', { class: 'sect' }, h('h3', null, e.participantCount === null ? 'Jde dopisovat' : `Jde dopisovat (${e.participantCount})`),
      e.participants.length ? h('div', { class: 'people' }, e.participants.map(p => h('span', { class: 'person' }, p.name)))
        : h('p', { class: 'steptext' }, e.participantCount === null ? 'Kolik lidí přijde, uvidíte, až dopisování potvrdíte.' : e.participantCount ? 'Jména vidí jen třída.' : 'Zatím nikdo.'),
      can.join ? h('button', { class: ['plain', !e.joined && 'blue'], style: 'margin-top:10px', onClick: () => act(() => post(`/api/events/${id}/join`, { join: !e.joined }), e.joined ? 'Odhlášeno' : 'Jdeš taky') }, e.joined ? 'Nakonec nejdu' : 'Jdu taky') : null) : null,

    can.vote ? h('div', { class: 'sect' }, h('h3', null, voteTitle),
      h('div', { class: 'votes' },
        h('button', { class: ['vote', 'yes', e.myVote === 1 && 'on'], 'aria-pressed': e.myVote === 1 ? 'true' : 'false', onClick: () => vote(1) }, icon('check', 20, 2.2), `Ano (${e.yes})`),
        h('button', { class: ['vote', 'no', e.myVote === -1 && 'on'], 'aria-pressed': e.myVote === -1 ? 'true' : 'false', onClick: () => vote(-1) }, icon('cross', 20, 2.2), `Ne (${e.no})`)),
      st.text ? h('p', { class: ['st', st.cls], style: 'margin-top:8px' }, st.text) : null,
      d.voters.yes.length || d.voters.no.length ? h('p', { class: 'voters' },
        d.voters.yes.length ? `Ano: ${d.voters.yes.join(', ')}` : '', d.voters.yes.length && d.voters.no.length ? '. ' : '', d.voters.no.length ? `Ne: ${d.voters.no.join(', ')}` : '') : null) : null,

    can.confirm ? h('div', { class: 'sect' }, h('button', { class: 'add', onClick: () => act(() => post(`/api/events/${id}/confirm`), 'Potvrzeno. Třída uvidí, že to platí.') }, icon('check', 20, 2.2), 'Potvrdit, že to platí')) : null,

    h('div', { class: 'sect' }, h('h3', null, 'Historie'),
      d.logMore ? h('button', { class: 'mini', style: 'margin-bottom:8px', onClick: async () => {
        try {
          const older = await get(`/api/events/${id}?before=${d.log[0].id}`);
          d.log = [...older.log.map(l => ({ ...l, canUndo: false })), ...d.log];
          d.logMore = older.logMore;
          rerender();
        } catch (err) { toast(err.message); }
      } }, 'Ukázat starší historii') : null,
      h('div', { class: 'log' }, d.log.map(l => h('p', null, h('time', null, fmtTime(l.at)), h('span', { class: l.undone && 'undone' }, l.text),
        l.canUndo ? [' ', h('button', { onClick: () => act(() => post(`/api/log/${l.id}/undo`), 'Vráceno zpět') }, 'Vrátit zpět')] : null)))),

    can.hide ? h('div', { class: 'sect' }, h('h3', null, 'Vyučující'),
      h('label', { class: 'check spread' }, h('span', null, 'Skrýt před vyučujícími'),
        h('input', { class: 'sw', type: 'checkbox', checked: e.hidden, onChange: ev => act(() => post(`/api/events/${id}/hide`, { hidden: ev.target.checked }), ev.target.checked ? 'Skryto před vyučujícími' : 'Vyučující to zase uvidí') })),
      h('p', { class: 'hint' }, cls.allowedTeachers && cls.allowedTeachers.length ? `Třída povolila: ${cls.allowedTeachers.map(t => t.name).join(', ')}.` : 'Třída zatím žádnému vyučujícímu nic nepovolila.',
        ' Skryté je jen v aplikaci. Kdo spravuje server, databázi vidí.')) : null,

    h('div', { class: 'sect actions' },
      memberView ? h('a', { class: 'plain', href: waLink(shareText(e, cls)), target: '_blank', rel: 'noopener noreferrer' }, icon('share', 20), 'Poslat do WhatsAppu') : null,
      can.edit ? h('button', { class: 'plain', onClick: () => go(baseHash() + '/upravit/' + id) }, icon('edit', 20), 'Upravit nebo přesunout') : null,
      can.edit && e.status === 'active' ? h('button', { class: 'plain danger', onClick: async () => {
        const scope = await askScope(d, 'Zrušit');
        if (!scope) return;
        act(() => post(`/api/events/${id}/cancel`, { scope }), scope === 'following' ? 'Zrušeno i všechno další v řadě' : 'Zrušeno');
      } }, 'Zrušit') : null,
      can.remove && !e.deleted ? h('button', { class: 'plain danger', onClick: async () => {
        const scope = await askScope(d, 'Smazat');
        if (!scope) return;
        if (!await confirmBox('Smazat záznam?', 'Zmizí z přehledu. Správce ho může vrátit v Třídě > Smazané. Pokud se test jen nekoná, použij raději Zrušit.', 'Smazat', 'Zpět', true)) return;
        try { const r = await post(`/api/events/${id}/delete`, { scope }); closeSide(); await refreshAfterChange(id, 'Smazáno', r.batch); }
        catch (err) { toast(err.message); }
      } }, icon('trash', 20), 'Smazat') : null)
  ]);
}

function fmtTime(at) {
  // server stores UTC "YYYY-MM-DD HH:MM:SS"
  const t = new Date(at.replace(' ', 'T') + 'Z');
  return t.toLocaleString('cs-CZ', { timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export { fmtTime };
