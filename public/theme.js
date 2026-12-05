(function () {
  try {
    var t = localStorage.getItem('kanso-theme') || 'system';
    var dark = t === 'dark' || t === 'amoled' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    if (t === 'amoled') document.documentElement.dataset.amoled = '1';
    var f = localStorage.getItem('kanso-font');
    if (f && /^[a-z]{1,12}$/.test(f)) document.documentElement.dataset.font = f;
    var a = localStorage.getItem('kanso-accent');
    if (a && /^#[0-9a-f]{6}$/i.test(a)) {
      var r = document.documentElement, rgb = [1, 3, 5].map(function (i) { return parseInt(a.slice(i, i + 2), 16); });
      var mix = '#' + rgb.map(function (v) { return Math.round(v * 0.82 + 255 * 0.18).toString(16).padStart(2, '0'); }).join('');
      var lum = function (h) { var c = [1, 3, 5].map(function (i) { var v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
      r.dataset.accent = '1';
      r.style.setProperty('--user-accent', a); r.style.setProperty('--user-accent-d', mix);
      r.style.setProperty('--user-fg', lum(a) > 0.45 ? '#1a1210' : '#ffffff'); r.style.setProperty('--user-fg-d', lum(mix) > 0.45 ? '#1a1210' : '#ffffff');
    }
  } catch (e) {}
})();
