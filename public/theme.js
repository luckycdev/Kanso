(function () {
  try {
    var t = localStorage.getItem('kanso-theme') || 'system';
    var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    var f = localStorage.getItem('kanso-font');
    if (f && /^[a-z]{1,12}$/.test(f)) document.documentElement.dataset.font = f;
  } catch (e) {}
})();
