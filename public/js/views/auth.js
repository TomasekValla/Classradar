import { h, logo, toast } from '../ui.js';
import { get, post } from '../api.js';
import { S, rerender, reloadMe } from '../store.js';
import { credit } from './credit.js';
import { boot } from '../app.js';
import { logout } from './account.js';
import { betaBadge, betaPoints } from './beta.js';
import { initConsent } from './consent.js';
import { riskBox, acceptChecks, termsDoc, privacyDoc } from './legal.js';

let publicInfo = null;
let regChecks = null;   // kept across re-renders, so a ticked box does not untick itself
let regDone = null;     // after a sign-up that did not log us in (address already registered), show the mailbox screen
async function loadPublic() { if (!publicInfo) { publicInfo = await get('/api/public'); rerender(); } }

function card(...children) {
  return [h('div', { class: 'authwrap' },
    h('div', { class: 'authcard' }, h('div', { class: 'authbrand' }, logo(40), 'Classradar', betaBadge()), ...children),
    credit('foot'))];
}

function field(label, attrs, hint) {
  const id = 'f-' + (attrs.name || Math.random().toString(36).slice(2));
  return h('div', { class: 'field' }, h('label', { for: id }, label), h('input', { id, ...attrs }), hint ? h('small', null, hint) : null);
}

function formHandler(form, errBox, send) {
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true; errBox.replaceChildren();
    try { await send(Object.fromEntries(new FormData(form))); }
    catch (e) { errBox.replaceChildren(h('p', { class: 'err', role: 'alert' }, e.message)); btn.disabled = false; }
  });
}

export function authView(mode) {
  if (mode === 'register') {
    // After a sign-up with e-mail on, a brand-new account is logged in and shown the "verify your e-mail"
    // screen; an address that already has an account gets no session and lands here instead, with the same
    // wording, so the page never reveals whether the e-mail was already registered.
    if (regDone) {
      return card(h('h2', { class: 'dtitle' }, 'Mrkni do pošty'),
        h('p', { class: 'lead', style: 'margin-top:6px' }, `Jestli ${regDone} ještě účet nemá, právě na něj dorazil odkaz pro potvrzení. Když nepřijde do pár minut, mrkni i do spamu. Pokud účet už existuje, přišel na něj odkaz na přihlášení.`),
        h('p', { class: 'authalt' }, h('a', { href: '#/prihlaseni', onClick: () => { regDone = null; } }, 'Zpět na přihlášení')));
    }
    loadPublic();
    const err = h('div');
    const classes = publicInfo ? publicInfo.classes : [];
    const checks = regChecks || (regChecks = acceptChecks(false));
    const form = h('form', { novalidate: true },
      field('Jméno a příjmení', { name: 'name', autocomplete: 'name', required: true, maxlength: 60 }, 'Tak, jak tě znají spolužáci.'),
      field('Školní e-mail', { name: 'email', type: 'email', autocomplete: 'email', required: true }, publicInfo && publicInfo.domainHint),
      field('Heslo', { name: 'password', type: 'password', autocomplete: 'new-password', required: true, minlength: 8 }, 'Aspoň 8 znaků. Heslo, které nikde jinde nepoužíváš a které se nepodobá žádnému jinému.'),
      h('div', { class: 'field' }, h('label', { for: 'f-class' }, 'Třída'),
        h('select', { id: 'f-class', name: 'classId', required: true },
          h('option', { value: '' }, publicInfo ? 'Vyber svou třídu' : 'Načítám…'),
          classes.map(c => h('option', { value: c.id }, c.name)))),
      checks.box,
      err,
      h('button', { class: 'add', type: 'submit' }, 'Požádat o přístup'));
    formHandler(form, err, async d => {
      if (!checks.ok()) throw new Error('Zaškrtni obě políčka nahoře. Bez nich se zaregistrovat nejde.');
      await post('/api/register', { ...d, terms: true, adult: true });
      await reloadMe();
      regChecks = null;
      if (S.me && S.me.user) { location.hash = '#/'; rerender(); }   // new account: logged in, verify screen
      else { regDone = String(d.email || '').trim(); rerender(); }   // address already had an account: mailbox screen
    });
    return card(riskBox({ compact: true }), h('p', { class: 'lead' }, 'Správce tvé třídy tě potom pustí dovnitř.'), form,
      h('p', { class: 'authalt' }, 'Už účet máš? ', h('a', { href: '#/prihlaseni' }, 'Přihlas se')));
  }
  loadPublic();
  const err = h('div');
  const form = h('form', { novalidate: true },
    field('E-mail', { name: 'email', type: 'email', autocomplete: 'username', required: true }),
    field('Heslo', { name: 'password', type: 'password', autocomplete: 'current-password', required: true }),
    err,
    h('button', { class: 'add', type: 'submit' }, 'Přihlásit se'));
  formHandler(form, err, async d => {
    await post('/api/login', d);
    location.hash = '#/';
    await boot();
  });
  return card(h('p', { class: 'lead' }, 'Testy a úkoly tvé třídy na jednom místě.'), riskBox({ compact: true }), form,
    h('p', { class: 'authalt' }, 'Nemáš účet? ', h('a', { href: '#/registrace' }, 'Zaregistruj se')),
    publicInfo && publicInfo.mail
      ? h('p', { class: 'authalt' }, h('a', { href: '#/zapomenute-heslo' }, 'Zapomněl jsi heslo?'))
      : h('p', { class: 'authalt' }, 'Zapomněl jsi heslo? Napiš správci třídy, pošle ti odkaz.'));
}

let forgotSent = null;
export function forgotView() {
  if (forgotSent) {
    return card(h('h2', { class: 'dtitle' }, 'Mrkni do pošty'),
      h('p', { class: 'lead', style: 'margin-top:6px' }, `Pokud k adrese ${forgotSent} existuje účet, právě na ni odešel odkaz na nové heslo. Platí 2 hodiny. Když nedorazí do pár minut, podívej se i do spamu.`),
      h('p', { class: 'authalt' }, h('a', { href: '#/prihlaseni', onClick: () => { forgotSent = null; } }, 'Zpět na přihlášení')));
  }
  const err = h('div');
  const form = h('form', { novalidate: true },
    field('Školní e-mail', { name: 'email', type: 'email', autocomplete: 'username', required: true }),
    err,
    h('button', { class: 'add', type: 'submit' }, 'Poslat odkaz na nové heslo'));
  formHandler(form, err, async d => {
    await post('/api/forgot', { email: d.email });
    forgotSent = String(d.email || '').trim();
    rerender();
  });
  return card(h('p', { class: 'lead' }, 'Pošleme ti e-mailem odkaz, přes který si nastavíš nové heslo.'), form,
    h('p', { class: 'authalt' }, h('a', { href: '#/prihlaseni' }, 'Zpět na přihlášení')));
}

// Opening the link from the verification e-mail. A click is needed, so a mail scanner that opens links
// does not confirm the address on its own.
const verifyDone = {};
export function verifyLinkView(token) {
  const done = verifyDone[token];
  if (done && done.error) return card(h('p', { class: 'err' }, done.error), h('p', { class: 'authalt' }, h('a', { href: '#/' }, 'Pokračovat')));
  if (done) {
    return card(h('h2', { class: 'dtitle' }, 'E-mail je potvrzený'),
      h('p', { class: 'lead', style: 'margin-top:6px' }, done.className
        ? `Žádost do třídy ${done.className} teď uvidí správce třídy. Jakmile tě pustí dovnitř, uvidíš testy a úkoly.`
        : 'Hotovo. Teď si vyber třídu.'),
      h('button', { class: 'add', onClick: async () => { location.hash = '#/'; await boot(); } }, done.loggedIn ? 'Pokračovat' : 'Přihlásit se'));
  }
  const err = h('div');
  const btn = h('button', { class: 'add', onClick: async () => {
    btn.disabled = true; err.replaceChildren();
    try { verifyDone[token] = await post('/api/verify/' + encodeURIComponent(token || ''), {}); rerender(); }
    catch (e) { verifyDone[token] = { error: e.message }; rerender(); }
  } }, 'Potvrdit e-mail');
  return card(h('h2', { class: 'dtitle' }, 'Potvrzení e-mailu'),
    h('p', { class: 'lead', style: 'margin-top:6px' }, 'Klikni a potvrdíš, že adresa patří tobě.'), err, btn);
}

// Logged in, but the address is not confirmed yet (only while e-mail sending is on).
export function verifyPendingView() {
  const u = S.me.user;
  const err = h('div');
  const say = (text, cls = 'lead') => err.replaceChildren(h('p', { class: cls, role: cls === 'err' ? 'alert' : null }, text));
  const fix = h('form', { novalidate: true, hidden: true },
    field('Správný e-mail', { name: 'email', type: 'email', autocomplete: 'email', required: true, value: u.email }),
    h('button', { class: 'add', type: 'submit' }, 'Uložit a poslat odkaz znovu'));
  formHandler(fix, err, async d => { await post('/api/me/email', { email: d.email }); await reloadMe(); toast('Odkaz odešel na novou adresu.'); rerender(); });
  return card(
    h('h2', { class: 'dtitle' }, 'Potvrď svůj e-mail'),
    h('p', { class: 'lead', style: 'margin-top:6px' }, `Na ${u.email} jsme poslali odkaz. Otevři ho (klidně v mobilu) a tvoje žádost o přístup do třídy dorazí správci. Když mail nevidíš, mrkni do spamu.`),
    err,
    h('button', { class: 'add', onClick: async () => { await boot(); if (S.me.user && S.me.user.emailUnverified) say('E-mail ještě není potvrzený.'); } }, 'Už jsem potvrdil'),
    h('p', { class: 'authalt' },
      h('button', { onClick: async () => { try { await post('/api/me/verify-resend', {}); say('Odkaz odešel znovu.'); } catch (e) { say(e.message, 'err'); } } }, 'Poslat odkaz znovu'),
      ' · ',
      h('button', { onClick: () => { fix.hidden = !fix.hidden; } }, 'Překlep v adrese?')),
    fix,
    h('p', { class: 'authalt' }, h('button', { onClick: logout }, 'Odhlásit se')));
}

const linkCache = {};
export function linkView(token) {
  const info = linkCache[token];
  if (!info) {
    get('/api/link/' + encodeURIComponent(token || '')).then(d => { linkCache[token] = d; rerender(); })
      .catch(e => { linkCache[token] = { error: e.message }; rerender(); });
    return card(h('p', { class: 'lead' }, 'Načítám odkaz…'));
  }
  if (info.error) return card(h('p', { class: 'err' }, info.error), h('p', { class: 'authalt' }, h('a', { href: '#/' }, 'Na přihlášení')));
  const err = h('div');
  const form = h('form', { novalidate: true },
    h('input', { type: 'hidden', name: 'username', value: info.email, autocomplete: 'username' }),
    field('Nové heslo', { name: 'password', type: 'password', autocomplete: 'new-password', required: true, minlength: 8 }, 'Aspoň 8 znaků.'),
    err,
    h('button', { class: 'add', type: 'submit' }, 'Uložit heslo a přihlásit se'));
  formHandler(form, err, async d => {
    await post('/api/link/' + encodeURIComponent(token), { password: d.password });
    toast('Heslo uložené. Jsi přihlášený.');
    location.hash = '#/';
    await boot();
  });
  return card(h('p', { class: 'lead' }, `${info.kind === 'setup' ? 'Vítej' : 'Ahoj'}, ${info.name}. ${info.kind === 'setup' ? 'Nastav si heslo k účtu' : 'Nastav si nové heslo'} ${info.email}.`), form);
}

export function waitingView() {
  loadPublic();
  const pending = (S.me.memberships || []).filter(m => m.status === 'pending');
  const refresh = async () => { await boot(); if (!(S.me.memberships || []).some(m => m.status === 'approved')) toast('Ještě tě nikdo nepustil. Zkus to za chvíli.'); };
  if (pending.length) {
    return card(
      h('h2', { class: 'dtitle' }, 'Čekáš na schválení'),
      h('p', { class: 'lead', style: 'margin-top:6px' }, `Žádost do třídy ${pending.map(p => p.className).join(', ')} je odeslaná. Jakmile tě správce třídy pustí dovnitř, uvidíš tady testy a úkoly.`),
      h('button', { class: 'add', onClick: refresh }, 'Zkontrolovat znovu'),
      h('p', { class: 'authalt' }, h('button', { onClick: logout }, 'Odhlásit se')));
  }
  const err = h('div');
  const sel = h('select', { id: 'f-class' }, h('option', { value: '' }, 'Vyber svou třídu'), (publicInfo ? publicInfo.classes : []).map(c => h('option', { value: c.id }, c.name)));
  return card(
    h('h2', { class: 'dtitle' }, 'Do které třídy chodíš?'),
    h('p', { class: 'lead', style: 'margin-top:6px' }, 'Pošleme žádost správci třídy.'),
    h('div', { class: 'field' }, h('label', { for: 'f-class' }, 'Třída'), sel), err,
    h('button', { class: 'add', onClick: async () => {
      try { await post('/api/me/request', { classId: sel.value }); await boot(); }
      catch (e) { err.replaceChildren(h('p', { class: 'err' }, e.message)); }
    } }, 'Požádat o přístup'),
    h('p', { class: 'authalt' }, h('button', { onClick: logout }, 'Odhlásit se')));
}

// Full screen notice before using the app: the risk notice and terms (again whenever they change) and,
// during a pilot, the beta notice. Both statements must be ticked; the server stores the version and time.
let noticeChecks = null;
export function noticeView() {
  const beta = S.me.site.beta;
  const err = h('p', { class: 'err', hidden: true });
  const checks = noticeChecks || (noticeChecks = acceptChecks(false));
  const go = h('button', { class: 'add', disabled: !checks.ok(), onClick: async () => {
    go.disabled = true;
    try { await post('/api/me/accept', { terms: true, adult: true }); S.me.user.betaPending = false; S.me.user.termsPending = false; noticeChecks = null; rerender(); initConsent(); }
    catch (e) { err.textContent = e.message; err.hidden = false; go.disabled = false; }
  } }, 'Souhlasím a chci pokračovat');
  const sync = () => { go.disabled = !checks.ok(); };
  checks.terms.onchange = sync; checks.adult.onchange = sync;
  return card(
    h('h2', { class: 'dtitle betatitle' }, 'Než budete pokračovat, přečtěte si prosím celé upozornění.'),
    riskBox(),
    beta ? h('div', { class: 'betablock' },
      h('h3', null, `Navíc jde o ${beta === 'closed' ? 'uzavřenou' : 'otevřenou'} beta verzi`),
      h('ul', { class: 'betalist' }, betaPoints().map(t => h('li', null, t)))) : null,
    h('p', { class: 'risklinks' }, h('a', { href: '#/podminky' }, 'Podmínky používání'), ' • ', h('a', { href: '#/soukromi' }, 'Soukromí a osobní údaje')),
    checks.box,
    err,
    go,
    h('p', { class: 'authalt' }, h('button', { onClick: logout }, 'Odhlásit se')));
}

// Terms and privacy for someone not logged in (or still before the notice): inside the plain card.
export function legalCardView(kind) {
  const back = S.me && S.me.user ? '#/' : '#/prihlaseni';
  return card(h('div', { class: 'doc' }, kind === 'soukromi' ? privacyDoc() : termsDoc()),
    h('p', { class: 'authalt' }, h('a', { href: back }, 'Zpět')));
}
