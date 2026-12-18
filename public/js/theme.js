// Applies the saved look before the first paint, so the page never flashes.
// Mode: 'system' (default), 'light' or 'dark'. Accent: one of the colour presets.
(function () {
  var mode = 'system', accent = 'blue';
  try { mode = localStorage.getItem('classradar-theme') || 'system'; accent = localStorage.getItem('classradar-accent') || 'blue'; } catch (e) {}
  var root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function apply() {
    var dark = mode === 'dark' || (mode === 'system' && mq && mq.matches);
    root.classList.toggle('dark', !!dark);
  }
  root.setAttribute('data-accent', accent);
  apply();
  if (mq && mq.addEventListener) mq.addEventListener('change', function () { if (mode === 'system') apply(); });
  window.classradarTheme = {
    set: function (m) { mode = m; try { localStorage.setItem('classradar-theme', m); } catch (e) {} apply(); },
    setAccent: function (a) { accent = a; try { localStorage.setItem('classradar-accent', a); } catch (e) {} root.setAttribute('data-accent', a); },
    mode: function () { return mode; },
    accent: function () { return accent; }
  };
})();
