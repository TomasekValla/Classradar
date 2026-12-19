import { h } from '../ui.js';
import { legalLine } from './legal.js';

// Footer credit: plain text that crossfades into three badges when the mouse comes near.
// Pointer movement only toggles a class on the credit elements, it never re-renders the app.
const CLAUDE_PATH = 'M4.7 15.96 9.4 13.3l.08-.23-.08-.13h-.23l-.79-.05-2.69-.07-2.33-.1-2.26-.12-.57-.12L0 11.77l.05-.35.48-.32.69.06 1.51.1 2.27.16 1.64.1 2.44.25h.39l.05-.16-.13-.1-.1-.1-2.35-1.59-2.54-1.68-1.33-.97-.72-.49-.36-.46-.16-1 .65-.72.88.06.22.06.89.69 1.9 1.47 2.49 1.83.36.3.15-.1.02-.07-.17-.27-1.35-2.44-1.44-2.49-.64-1.03-.17-.62a3 3 0 0 1-.1-.73L6.5.13 6.9 0l1 .13.42.36.62 1.42 1 2.23 1.56 3.04.46.9.24.83.09.25h.16v-.14l.13-1.72.24-2.1.23-2.72.08-.76.38-.92.75-.5.59.28.48.69-.07.44-.29 1.86-.56 2.9-.36 1.95h.21l.24-.24.98-1.3 1.65-2.07.73-.82.85-.9.55-.44h1.03l.76 1.13-.34 1.17-1.06 1.35-.88 1.14-1.26 1.7-.79 1.36.07.11.19-.02 2.85-.6 1.54-.28 1.84-.32.83.39.09.39-.33.81-1.97.49-2.3.46-3.44.81-.04.03.05.06 1.55.15.66.03h1.62l3.02.23.79.52.47.64-.08.49-1.21.62-1.64-.39-3.82-.91-1.31-.33h-.18v.11l1.09 1.07 2 1.81 2.51 2.33.13.58-.32.45-.34-.05-2.2-1.66-.85-.74-1.92-1.62h-.13v.17l.44.65 2.34 3.51.12 1.08-.17.35-.61.21-.66-.12-1.37-1.92-1.41-2.16-1.14-1.94-.14.08-.67 7.24-.31.37-.73.28-.61-.46-.32-.75.32-1.47.39-1.92.31-1.53.29-1.9.17-.63-.01-.04-.14.02-1.44 1.97-2.18 2.95-1.73 1.85-.41.16-.72-.37.07-.66.4-.59 2.4-3.05 1.44-1.89.93-1.09-.01-.16h-.06l-6.36 4.13-1.13.15-.49-.46.06-.75.23-.24 1.92-1.32z';
const GH_PATH = 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z';
// Scales of justice, drawn with strokes (the svg() helper fills, so the stroke is set on the path below).
const SCALE_PATH = 'M12 3v18M7 21h10M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0zM12 3a1 1 0 1 0 0 .01';
export const SOURCE_URL = 'https://github.com/TomasekValla/Classradar';

function svg(path, size, view, fill) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('viewBox', view); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = fill === 'none'
    ? `<path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="${path}"/>`
    : `<path fill="${fill}" d="${path}"/>`;
  return s;
}

// Footers ('foot') get the one-line risk notice above the credit; the side navigation adds its own.
export function credit(extraClass) {
  const ext = { target: '_blank', rel: 'noopener noreferrer' };
  const line = extraClass === 'foot' ? legalLine() : null;
  return [line, h('div', { class: ['credit', extraClass] },
    h('p', { class: 'creditline' }, 'Made by ', h('a', { href: 'https://tomasekvalla.cz', ...ext }, 'TomasekValla'), ' with ',
      h('a', { href: 'https://claude.ai', ...ext }, 'Claude Code'), ' • ', h('a', { href: SOURCE_URL, ...ext }, 'Check the source code on GitHub'),
      ' • ', h('a', { href: SOURCE_URL + '/blob/main/LICENSE', ...ext }, 'AGPL-3.0')),
    h('div', { class: 'badges' },
      h('a', { class: 'vibe-badge', href: 'https://tomasekvalla.cz', ...ext, 'aria-label': 'Made by TomasekValla.cz' },
        h('span', { class: 'vibe-left' }, 'Made by'),
        h('span', { class: 'vibe-right vibe-tv' }, h('img', { src: '/img/tv-logo.webp', alt: '' }), h('b', { class: 'g-purple' }, 'Tomasek'), h('b', { class: 'g-cyan' }, 'Valla'), h('b', { class: 'g-white' }, '.cz'))),
      h('a', { class: 'vibe-badge', href: 'https://claude.ai', ...ext, 'aria-label': 'Vibecoded with Claude' },
        h('span', { class: 'vibe-left' }, 'Vibecoded with'),
        h('span', { class: 'vibe-right vibe-claude' }, svg(CLAUDE_PATH, 14, '0 0 24 24', '#fff'), 'Claude')),
      h('a', { class: 'vibe-badge', href: SOURCE_URL, ...ext, 'aria-label': 'Check the source code on GitHub' },
        h('span', { class: 'vibe-left' }, 'Check the source code on'),
        h('span', { class: 'vibe-right vibe-gh' }, svg(GH_PATH, 15, '0 0 16 16', 'currentColor'), 'GitHub')),
      h('a', { class: 'vibe-badge', href: SOURCE_URL + '/blob/main/LICENSE', ...ext, 'aria-label': 'Licensed under AGPL-3.0' },
        h('span', { class: 'vibe-left' }, 'Licensed under'),
        h('span', { class: 'vibe-right vibe-lic' }, svg(SCALE_PATH, 15, '0 0 24 24', 'none'), 'AGPL-3.0')))
  )];
}

export function initCredit() {
  let near = false;
  const setNear = v => {
    if (v === near) return;
    near = v;
    document.querySelectorAll('.credit').forEach(el => el.classList.toggle('near', v));
  };
  window.addEventListener('mousemove', ev => {
    const reach = near ? 180 : 80;
    let n = false;
    document.querySelectorAll('.credit').forEach(el => {
      if (!el.offsetParent) return;
      const r = el.getBoundingClientRect();
      const dx = Math.max(r.left - ev.clientX, 0, ev.clientX - r.right);
      const dy = Math.max(r.top - ev.clientY, 0, ev.clientY - r.bottom);
      if (Math.hypot(dx, dy) < reach) n = true;
    });
    setNear(n);
  }, { passive: true });
  document.documentElement.addEventListener('mouseleave', () => setNear(false));
  // After a re-render, new credit elements must get the current state.
  new MutationObserver(() => { if (near) document.querySelectorAll('.credit:not(.near)').forEach(el => el.classList.add('near')); })
    .observe(document.getElementById('app'), { childList: true });
}
