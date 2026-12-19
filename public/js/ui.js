// Tiny DOM helpers: h() builds elements, toast() and modal() give feedback without page jumps.

export function h(tag, props, ...children) {
  const el = tag === 'svg' || tag === 'path' ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.setAttribute('class', Array.isArray(v) ? v.filter(Boolean).join(' ') : v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k === 'selected') el.selected = !!v;
      else if (k === 'disabled') el.disabled = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false || c === true) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

const PATHS = {
  plus: '<path d="M10 4v12M4 10h12"/>',
  terms: '<path d="M5.5 2.5h6.5l3.5 3.5v11.5h-10z"/><path d="M12 2.5V6h3.5M8 10h5M8 13h5"/>',
  shield: '<path d="M10 2.5 4 5v4.6c0 3.9 2.6 6.9 6 8 3.4-1.1 6-4.1 6-8V5z"/><path d="m7.4 10 1.9 1.9 3.4-3.6"/>',
  list: '<path d="M4 6h14M4 11h14M4 16h9"/>',
  grid: '<rect x="3.5" y="4.5" width="15" height="14" rx="2"/><path d="M3.5 9h15M8.5 9v9.5M13.5 9v9.5"/>',
  people: '<circle cx="8.5" cy="8" r="3.2"/><path d="M2.8 18c.6-3.2 2.8-5 5.7-5s5.1 1.8 5.7 5"/><path d="M14.5 5.2a3.2 3.2 0 0 1 0 5.7M16.5 13.5c1.5.8 2.4 2.3 2.7 4.5"/>',
  school: '<path d="M3 9l8-4.5L19 9l-8 4.5z"/><path d="M6.5 11v4.2c1.3 1.2 2.8 1.8 4.5 1.8s3.2-.6 4.5-1.8V11"/>',
  user: '<circle cx="11" cy="7.5" r="3.5"/><path d="M4 18.5c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
  back: '<path d="M12 4l-6 6 6 6"/>',
  check: '<path d="M4 10.5l4 4 8-9"/>',
  cross: '<path d="M5 5l10 10M15 5L5 15"/>',
  share: '<path d="M10 13V3M6 6.5L10 3l4 3.5M4 11v5.5h12V11"/>',
  bell: '<path d="M10 3.5a4.5 4.5 0 0 0-4.5 4.5c0 4-1.5 5.5-1.5 5.5h12s-1.5-1.5-1.5-5.5A4.5 4.5 0 0 0 10 3.5zM8.3 16.5a1.8 1.8 0 0 0 3.4 0"/>',
  edit: '<path d="M4 16l1-4 8-8 3 3-8 8zM11.5 5.5l3 3"/>',
  undo: '<path d="M7 7H4V4M4.5 7A6.5 6.5 0 1 1 4 12"/>',
  eye: '<path d="M2.5 10s3-5.5 7.5-5.5 7.5 5.5 7.5 5.5-3 5.5-7.5 5.5S2.5 10 2.5 10z"/><circle cx="10" cy="10" r="2.3"/>',
  eyeoff: '<path d="M3 3l14 14M8.3 5c.5-.1 1.1-.2 1.7-.2 4.5 0 7.5 5.2 7.5 5.2s-.8 1.4-2.2 2.8M5.2 6.6C3.5 8 2.5 10 2.5 10s3 5.2 7.5 5.2c1.3 0 2.5-.4 3.5-1"/>',
  trash: '<path d="M4.5 6h11M8 6V4h4v2M6 6l.7 10h6.6L14 6"/>',
  calendar: '<rect x="3.5" y="4.5" width="13" height="12" rx="2"/><path d="M3.5 8.5h13M7 3v3M13 3v3"/>',
  copy: '<rect x="7" y="7" width="9" height="9" rx="2"/><path d="M4 13V5a1 1 0 0 1 1-1h8"/>',
  move: '<path d="M10 3v14M6 13l4 4 4-4M6 7l4-4 4 4"/>',
  gear: '<path d="M17.36 9.24 L19.54 9.36 A8.7 8.7 0 0 1 19.54 12.64 L17.36 12.76 A6.6 6.6 0 0 1 16.74 14.25 L16.74 14.25 L18.20 15.88 A8.7 8.7 0 0 1 15.88 18.20 L14.25 16.74 A6.6 6.6 0 0 1 12.76 17.36 L12.76 17.36 L12.64 19.54 A8.7 8.7 0 0 1 9.36 19.54 L9.24 17.36 A6.6 6.6 0 0 1 7.75 16.74 L7.75 16.74 L6.12 18.20 A8.7 8.7 0 0 1 3.80 15.88 L5.26 14.25 A6.6 6.6 0 0 1 4.64 12.76 L4.64 12.76 L2.46 12.64 A8.7 8.7 0 0 1 2.46 9.36 L4.64 9.24 A6.6 6.6 0 0 1 5.26 7.75 L5.26 7.75 L3.80 6.12 A8.7 8.7 0 0 1 6.12 3.80 L7.75 5.26 A6.6 6.6 0 0 1 9.24 4.64 L9.24 4.64 L9.36 2.46 A8.7 8.7 0 0 1 12.64 2.46 L12.76 4.64 A6.6 6.6 0 0 1 14.25 5.26 L14.25 5.26 L15.88 3.80 A8.7 8.7 0 0 1 18.20 6.12 L16.74 7.75 A6.6 6.6 0 0 1 17.36 9.24Z"/><circle cx="11" cy="11" r="2.8"/>',
  chart: '<path d="M4 17V9M10 17V4M16 17v-6"/>',
  history: '<path d="M4 10a6 6 0 1 0 1.8-4.3M4 3.5v3h3"/><path d="M10 6.5V10l2.5 1.5"/>'
};
export function icon(name, size = 20, sw = 1.9) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('width', size); s.setAttribute('height', size);
  s.setAttribute('viewBox', ['list', 'grid', 'people', 'school', 'user', 'gear'].includes(name) ? '0 0 22 22' : '0 0 20 20');
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', sw);
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = PATHS[name] || '';
  return s;
}

const LOGO = '<circle cx="48" cy="48" r="47" fill="currentColor"/><path d="M48 48L76.3 19.7A40 40 0 0 0 41 8.6Z" fill="var(--ground)" opacity=".3"/><path d="M82.64 28A40 40 0 1 1 68 13.36M73.1 33.5A29 29 0 1 1 62.5 22.9M62 34L76 20" fill="none" stroke="var(--ground)" stroke-width="4.2" stroke-linecap="round"/><circle cx="15" cy="68" r="4.5" fill="var(--ground)"/><circle cx="74" cy="74" r="4.5" fill="var(--ground)"/><g fill="var(--ground)" transform="translate(48 48) scale(.7) translate(-48 -52)"><circle cx="48" cy="42" r="8.5"/><path d="M33 70v-3c0-8.3 6.5-13 15-13s15 4.7 15 13v3z"/><circle cx="28.5" cy="48" r="5.8"/><path d="M18 68v-2c0-5.7 4.3-9 10-9 1.1 0 2.1.1 3 .4-2.6 2.7-3.8 6.1-3.8 10.6z"/><circle cx="67.5" cy="48" r="5.8"/><path d="M78 68v-2c0-5.7-4.3-9-10-9-1.1 0-2.1.1-3 .4 2.6 2.7 3.8 6.1 3.8 10.6z"/></g>';
export function logo(size = 34) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('viewBox', '0 0 96 96'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = LOGO;
  return s;
}

// --- Toast with optional "Vrátit zpět" button ---
let toastTimer = null;
export function toast(text, action) {
  const el = document.getElementById('toast');
  el.replaceChildren(h('span', null, text));
  if (action) el.appendChild(h('button', { onClick: () => { hideToast(); action.run(); } }, action.label));
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 8000 : 3500);
}
export function hideToast() { document.getElementById('toast').classList.remove('show'); }

// --- Modal dialog. buttons: [{label, value, cls}] -> resolves with value (or null when dismissed) ---
export function modal({ title, text, body, buttons }) {
  return new Promise(resolve => {
    const close = v => { bg.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') close(null); };
    const bg = h('div', { class: 'modalbg', onClick: e => { if (e.target === bg) close(null); } },
      h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('h2', null, title),
        text ? h('p', null, text) : null,
        body || null,
        h('div', { class: 'actions' }, (buttons || [{ label: 'OK', value: true, cls: 'add' }]).map(b =>
          h('button', { class: b.cls || 'plain', onClick: () => close(typeof b.value === 'function' ? b.value() : b.value) }, b.label)))));
    document.body.appendChild(bg);
    document.addEventListener('keydown', onKey);
    const first = bg.querySelector('input, select, textarea, button');
    if (first) first.focus();
  });
}
export const confirmBox = (title, text, yes = 'Ano', no = 'Zpět', danger = false) =>
  modal({ title, text, buttons: [{ label: yes, value: true, cls: danger ? 'plain danger' : 'add' }, { label: no, value: false }] });

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Zkopírováno'); }
  catch { modal({ title: 'Zkopíruj si odkaz', body: h('input', { class: 'inp', value: text, readonly: true, onFocus: e => e.target.select() }) }); }
}

export function waLink(text) { return 'https://wa.me/?text=' + encodeURIComponent(text); }

export function plural(n, one, few, many) { return n === 1 ? one : n >= 2 && n <= 4 ? few : many; }
