// Runs before first paint (external file so a strict CSP can stay in place).
(function () {
  try {
    var pref = localStorage.getItem('pw-theme');
    var dark = pref === 'dark' || ((!pref || pref === 'system') && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
})();
