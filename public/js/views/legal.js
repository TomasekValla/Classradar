// The risk notice, the terms of use (#/podminky) and the privacy page (#/soukromi).
// The full notice is accepted by every account before its first use and again whenever U.TERMS_VERSION changes
// on the server; a short version sits on the login and registration screens, and one line in every footer.
// Vykání on purpose, like the beta notice: these read as formal texts.
// Keep the privacy page true to the code: when what is stored or for how long changes, change it here too.
import { h } from '../ui.js';
import { S } from '../store.js';

const site = () => (S.me && S.me.site) || {};

function dateCz(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${Number(m[3])}. ${Number(m[2])}. ${m[1]}` : '';
}

// The person or group running this copy, from the server config ("operator").
function operatorNode() {
  const o = site().operator || {};
  const contact = o.contact || '';
  const link = !contact ? null
    : /^[^\s@]+@[^\s@]+$/.test(contact) ? h('a', { href: 'mailto:' + contact }, contact)
    : /^https:\/\//.test(contact) ? h('a', { href: contact, target: '_blank', rel: 'noopener noreferrer' }, contact)
    : contact;
  return h('span', null, o.name ? h('b', null, o.name) : 'provozovatel tohoto serveru', link ? [' (kontakt: ', link, ')'] : null);
}

const privateHosting = () => site().hosting === 'private';

// --- The notice itself: [headline, text] pairs ---
export function riskPoints() {
  return [
    ['Hobby projekt.', 'Classradar je soukromý projekt vytvořený ve volném čase, pro zábavu a z velké části s pomocí umělé inteligence. Nejde o profesionální ani komerční službu a nikdo za jeho provoz nedostává zaplaceno.'],
    privateHosting()
      ? ['Žádné spojení se školou.', 'Classradar není aplikací žádné školy. Není nijak spojen se žádnou školou, se školními systémy (například Bakaláři) ani s žádným jiným projektem, firmou nebo úřadem. Škola za něj neodpovídá a nic v něm neschvaluje.']
      : ['Kdo za ním stojí.', 'Classradar je volně dostupný program (open source). Tuto kopii provozuje provozovatel uvedený v podmínkách. Autoři programu nejsou spojeni se školními systémy (například Bakaláři) ani s jinými projekty a za provoz této kopie neodpovídají.'],
    ['Bez bezpečnostního auditu.', 'Projekt neprošel žádnou nezávislou bezpečnostní kontrolou. Může obsahovat chyby, i v zabezpečení. Zadaná data se mohou ztratit, nebo v nejhorším případě uniknout.'],
    ['Heslo jen pro Classradar.', 'Zvolte heslo, které nikde jinde nepoužíváte a které se nepodobá žádnému jinému vašemu heslu (ani heslu do Bakalářů či e-mailu).'],
    ['Žádné citlivé údaje.', 'Zadávejte jen školní věci: testy, úkoly, rozvrh. Nikdy ne zdravotní informace, známky, osobní problémy, hesla ani údaje o jiných lidech.'],
    ['Kde jsou data.', privateHosting()
      ? 'Data leží na soukromém serveru, ne na serveru školy. Technicky k nim má přístup i správce toho serveru, tedy další osoba mimo školu.'
      : 'Data leží na serveru, který spravuje provozovatel této kopie Classradaru.'],
    ['Na vlastní riziko.', 'Classradar se poskytuje tak, jak je, bez jakékoli záruky správnosti, dostupnosti nebo bezpečnosti. Používáte ho dobrovolně a na vlastní riziko. V rozsahu, který dovoluje zákon, provozovatel ani autoři neodpovídají za škody vzniklé jeho používáním.'],
    ['Ověřujte si termíny.', 'Classradar nenahrazuje informace od vyučujících ani ze školního systému. Na jeho údaje se nespoléhejte.']
  ];
}

export const RISK_TITLE = 'Classradar je hobby projekt bez záruky. Používáte ho na vlastní riziko.';
export const TERMS_LABEL = 'Přečetl(a) jsem toto upozornění, rozumím mu a Classradar používám dobrovolně a na vlastní riziko.';
export const ADULT_LABEL = 'Je mi alespoň 18 let, nebo s mou registrací a používáním Classradaru souhlasí můj zákonný zástupce.';

// Big warning box. compact = the login and registration screens: the first points and a link to the rest.
export function riskBox({ compact = false } = {}) {
  const pts = riskPoints();
  const shown = compact ? [pts[0], pts[1], pts[2], pts[3]] : pts;
  return h('section', { class: ['riskbox', compact && 'compact'], 'aria-labelledby': 'risk-title' },
    h('div', { class: 'riskhead' }, h('span', { class: 'riskicon', 'aria-hidden': 'true' }, '!'), h('h2', { id: 'risk-title' }, RISK_TITLE)),
    h('ul', null, shown.map(([b, t]) => h('li', null, h('b', null, b), ' ', t))),
    compact ? h('p', { class: 'risklinks' }, h('a', { href: '#/podminky' }, 'Celé upozornění a podmínky'), ' • ', h('a', { href: '#/soukromi' }, 'Soukromí a osobní údaje')) : null);
}

// One line for every footer.
export function legalLine() {
  return h('p', { class: 'legalline' }, privateHosting() ? 'Hobby projekt bez záruky, nespojený s žádnou školou. Používáte na vlastní riziko. ' : 'Open-source projekt bez záruky. Používáte na vlastní riziko. ',
    h('a', { href: '#/podminky' }, 'Podmínky'), ' • ', h('a', { href: '#/soukromi' }, 'Soukromí'));
}

// The two statements every account makes. Returns the elements and a check of both.
export function acceptChecks(names) {
  const terms = h('input', { type: 'checkbox', name: names ? 'terms' : null, value: 'true' });
  const adult = h('input', { type: 'checkbox', name: names ? 'adult' : null, value: 'true' });
  const box = h('div', { class: 'acceptchecks' },
    h('label', { class: 'check betacheck' }, terms, h('span', null, TERMS_LABEL)),
    h('label', { class: 'check betacheck' }, adult, h('span', null, ADULT_LABEL)));
  return { box, terms, adult, ok: () => terms.checked && adult.checked };
}

// --- Pages ---
function section(title, ...body) { return h('section', { class: 'docsec' }, h('h2', null, title), ...body); }
function table(rows) {
  return h('table', { class: 'doctable' }, h('tbody', null, rows.map(([a, b]) => h('tr', null, h('th', { scope: 'row' }, a), h('td', null, b)))));
}

export function termsDoc() {
  const v = dateCz(site().termsVersion);
  return [
    h('h1', { class: 'big' }, 'Upozornění a podmínky používání'),
    v ? h('p', { class: 'docmeta' }, `Platí od ${v}.`) : null,
    riskBox(),
    section('Kdo může Classradar používat',
      h('p', null, 'Classradar mohou používat lidé starší 18 let. Mladší jen se souhlasem svého zákonného zástupce (rodiče). Při registraci, a znovu při každé podstatné změně těchto podmínek, to každý potvrzuje zaškrtnutím. Datum a verzi souhlasu si server ukládá k účtu.')),
    section('Pravidla',
      h('ul', null,
        h('li', null, 'Zadávejte jen věci, které se týkají školy: testy, úkoly, rozvrh, zkoušení.'),
        h('li', null, 'Nezadávejte nic urážlivého, nepravdivého naschvál ani údaje o jiných lidech, které tam nepatří.'),
        h('li', null, 'Svůj účet nikomu nepůjčujte a heslo nikomu neříkejte.'),
        h('li', null, 'Správce třídy a provozovatel mohou záznamy upravit nebo smazat a účet zablokovat, když pravidla porušuje.'))),
    section('Žádná záruka',
      h('p', null, 'Classradar může kdykoliv přestat fungovat, změnit se nebo skončit, i bez upozornění. Data se mohou ztratit. Kód je otevřený (licence AGPL-3.0), kdokoliv si ho může prohlédnout. Ani to ale neznamená, že je bez chyb.')),
    section('Kdo Classradar provozuje',
      h('p', null, 'Tuto kopii Classradaru provozuje ', operatorNode(), privateHosting() ? '. Provozovatel je soukromá osoba, ne škola.' : '.')),
    section('Změny podmínek',
      h('p', null, 'Když se tyto podmínky podstatně změní, Classradar vás po přihlášení požádá o nový souhlas. Bez něj ho dál používat nejde. Účet můžete kdykoliv smazat v Nastavení.')),
    h('p', { class: 'docmeta' }, h('a', { href: '#/soukromi' }, 'Jak zacházíme s osobními údaji →'))
  ];
}

export function privacyDoc() {
  const s = site();
  const keep = s.backupKeep;
  const thirdParties = [
    h('li', null, h('b', null, 'Cloudflare'), ' stojí před celým webem kvůli bezpečnosti a spojení. Vidí běžné síťové údaje, například vaši IP adresu, a zpracovává je samostatně podle svých pravidel.'),
    s.mailProvider !== null && s.mailProvider !== undefined
      ? h('li', null, h('b', null, 'E-mailová služba' + (s.mailProvider ? ' ' + s.mailProvider : '')), ' doručuje e-maily od Classradaru (potvrzení adresy, nové heslo). Vidí adresu příjemce a text toho e-mailu.')
      : null,
    s.push ? h('li', null, h('b', null, 'Služba oznámení vašeho prohlížeče'), ' (podle prohlížeče Google, Apple, Mozilla nebo Microsoft) doručuje oznámení, když si je zapnete. Obsah oznámení je šifrovaný, takže ho tato služba nepřečte.') : null,
    h('li', null, 'Písma a skripty se načítají jen z tohoto serveru. Žádná reklama, žádné sledovací skripty, žádná cizí analytika.')
  ];
  return [
    h('h1', { class: 'big' }, 'Soukromí a osobní údaje'),
    s.termsVersion ? h('p', { class: 'docmeta' }, `Aktualizováno ${dateCz(s.termsVersion)}.`) : null,
    h('div', { class: 'docshort' },
      h('p', null, h('b', null, 'Krátce: '), 'Classradar ukládá jen to, co potřebuje, aby fungoval: váš účet a to, co do své třídy zadáte. Nic neprodáváme, nepoužíváme na reklamu ani profilování. IP adresy neukládáme do databáze. Účet i s osobními údaji můžete kdykoliv smazat.'),
      h('p', null, 'Classradar je hobby projekt bez bezpečnostního auditu (viz ', h('a', { href: '#/podminky' }, 'upozornění'), '). Nemůžeme slíbit, že data nikdy neuniknou. Proto zadávejte jen školní věci a heslo, které jinde nepoužíváte.')),
    section('Kdo za data odpovídá',
      h('p', null, 'Správcem osobních údajů je ', operatorNode(), privateHosting() ? '. Není to škola a škola k datům nemá přístup, pokud ho někomu z ní provozovatel nedá. ' : '. ',
        privateHosting() ? 'Data leží na soukromém serveru. Technicky k nim má přístup i správce toho serveru a v teorii i firma, které patří hardware.' : '')),
    section('Co ukládáme',
      table([
        ['Účet', 'Jméno, e-mail, role (žák, vyučující, správce), datum registrace a posledního přihlášení. Heslo neukládáme, jen jeho otisk (scrypt), ze kterého se zpátky zjistit nedá.'],
        ['Souhlasy', 'Kdy a s jakou verzí upozornění a podmínek jste souhlasili (včetně potvrzení věku), a jestli souhlasíte se statistikami.'],
        ['Třídy', 'Ve kterých třídách a skupinách jste, žádosti o přijetí a kdo je schválil.'],
        ['Co zadáte', 'Testy, úkoly, poznámky, potvrzení a rozporování záznamů, přihlášky ke zkoušení a historie změn s tím, kdo je udělal.'],
        ['Oznámení', 'Upozornění v aplikaci. Pokud si zapnete oznámení v prohlížeči, i adresu pro jejich doručení.'],
        ['Přihlášení', 'Jen otisk přihlašovacího klíče, ne klíč samotný.'],
        ['Historie správy', 'Kdo komu změnil práva, přijal ho do třídy nebo smazal účet. Slouží k dohledání zneužití.'],
        ['Statistiky', 'Jen s vaším souhlasem: kolik minut denně je aplikace otevřená a jaký systém a prohlížeč používáte. Po nejvýš dvou dnech zůstanou jen denní součty za celou školu, bez vazby na vás.'],
        ['IP adresy', 'Do databáze se neukládají. Server je drží jen krátce v paměti kvůli ochraně proti zneužití (omezení počtu pokusů).']
      ])),
    section('Kdo co vidí',
      h('ul', null,
        h('li', null, h('b', null, 'Spolužáci ve třídě: '), 'vaše jméno, co jste zadali nebo potvrdili, přihlášky ke zkoušení.'),
        h('li', null, h('b', null, 'Správce třídy: '), 'navíc váš e-mail a žádosti o přijetí.'),
        h('li', null, h('b', null, 'Vyučující, které třída pozve: '), 'záznamy třídy kromě těch, které třída před vyučujícími skryla.'),
        h('li', null, h('b', null, 'Provozovatel a hlavní správci: '), 'všechno, kvůli správě a řešení problémů. Neprohlížejí si data bez důvodu.'),
        h('li', null, h('b', null, 'Kalendář: '), 'adresa vašeho kalendáře je tajná. Kdo ji zná, vidí vaše testy a úkoly. Nesdílejte ji. Když unikne, použijte v Nastavení Odhlásit ostatní zařízení, tím se adresa změní.'))),
    section('Jak dlouho',
      table([
        ['Účet a co jste zadali', 'Dokud účet nesmažete. Po žádosti o smazání máte 14 dní na rozmyšlenou, pak se jméno a e-mail nevratně odstraní. Záznamy, které jste přidali, zůstanou třídě bez vašeho jména.'],
        ['Nepotvrzený účet', 'Pokud e-mail nepotvrdíte do 7 dní, účet se sám smaže.'],
        ['Přihlášení', 'Nejvýš 180 dní. Když se 60 dní nepřihlásíte, skončí dřív.'],
        ['Upozornění v aplikaci', '120 dní.'],
        ['Zálohy', keep ? `Celá databáze se zálohuje jednou denně a zálohy se mažou po ${keep} dnech. Smazané údaje tak zmizí i ze záloh nejpozději po ${keep} dnech.` : 'Tento server zálohy nedělá.']
      ])),
    section('Cookies a úložiště v prohlížeči',
      h('p', null, 'Classradar používá jen nezbytné cookies: ', h('code', null, 'cr_s'), ' (přihlášení, nejvýš 180 dní) a ', h('code', null, 'cr_d'),
        ' (tento prohlížeč už se do účtu přihlásil, kvůli ochraně proti hádání hesel, 400 dní). V úložišti prohlížeče si pamatuje vzhled, barvu, naposledy otevřenou třídu a to, že jste viděli oznámení o cookies. Žádné reklamní ani sledovací cookies.')),
    section('Další služby', h('ul', null, thirdParties)),
    section('Proč údaje zpracováváme',
      h('p', null, 'Účet a to, co zadáte, potřebujeme, abyste mohli Classradar používat, když jste o to požádali registrací. Historii správy vedeme z oprávněného zájmu na bezpečnosti a dohledání zneužití. Statistiky jen s vaším souhlasem, který můžete kdykoliv odvolat v Nastavení.')),
    section('Vaše práva',
      h('ul', null,
        h('li', null, 'Stáhnout si všechna svá data (Nastavení, Stáhnout moje data).'),
        h('li', null, 'Opravit své údaje: jméno si změníte v Nastavení, e-mail opraví provozovatel.'),
        h('li', null, 'Smazat účet (Nastavení), odvolat souhlas se statistikami.'),
        h('li', null, 'Ptát se nebo si stěžovat u provozovatele: ', operatorNode(), '.'),
        h('li', null, 'Podat stížnost u Úřadu pro ochranu osobních údajů (', h('a', { href: 'https://uoou.gov.cz', target: '_blank', rel: 'noopener noreferrer' }, 'uoou.gov.cz'), ').'))),
    section('Kdyby data unikla',
      h('p', null, 'Pokud provozovatel zjistí únik osobních údajů, oznámí to dotčeným uživatelům a v případech, kdy to zákon vyžaduje, i Úřadu pro ochranu osobních údajů.'))
  ];
}
