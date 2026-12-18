// Pilot stage (config "beta": "closed" or "open"): the badge beside the logo and the texts about where data lives.
import { h } from '../ui.js';
import { S } from '../store.js';

const site = () => (S.me && S.me.site) || {};

export function betaBadge() {
  const b = site().beta;
  return b ? h('span', { class: 'betabadge', title: b === 'closed' ? 'Uzavřená beta verze' : 'Otevřená beta verze' }, b === 'closed' ? 'CLOSED BETA' : 'OPEN BETA') : null;
}

// Where the data lives, for the privacy texts (tykání, like the rest of the app).
export function whereData() {
  return site().hosting === 'private'
    ? 'Data leží na soukromém serveru autora Classradaru, ne na serveru školy. Nic z nich neprodáváme ani nesdílíme, technicky k nim ale má přístup i správce toho serveru.'
    : 'Data zůstávají na serveru školy a nic z nich nesdílíme.';
}

// The notice every account confirms once per stage (vykání on purpose: it reads like a formal notice).
export function betaPoints() {
  const s = site();
  const closed = s.beta === 'closed';
  return [
    'Jde o pilotní provoz. Aplikace se ještě vyvíjí, může obsahovat chyby a některé věci se mohou bez upozornění změnit.',
    s.hosting === 'private'
      ? 'Classradar neběží na serveru školy, ale na soukromém serveru autora. K tomuto serveru má technicky přístup i jeho správce, tedy třetí strana mimo školu.'
      : 'Classradar běží na serveru školy.',
    `Server může mít výpadky. V krajním případě se mohou ztratit data zadaná od poslední zálohy${s.backupHour !== null && s.backupHour !== undefined ? ' (zálohuje se jednou denně)' : ''}.`,
    'Classradar nenahrazuje informace od vyučujících ani ze školního systému. Důležité termíny si ověřujte i tam.',
    closed ? 'Přístup mají jen pozvaní. Odkaz ani obsah aplikace prosím nešiřte dál.' : null,
    'Chyby a nápady prosím hlaste správci své třídy.'
  ].filter(Boolean);
}
