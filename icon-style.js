// The icon style of the web version (Plain, Detailed, Soft, Glass): the page's icon, and the one an iPhone takes when the app is
// added to the home screen. The choice stays in the browser. The pictures are made by ClaudeLoginBrowser's tools\export_icons.py.
(function () {
  'use strict';
  var STYLES = [['plain', 'Plain'], ['detailed', 'Detailed'], ['soft', 'Soft'], ['glass', 'Glass']], KEY = 'latex-renderer-icon-style', style = 'plain';
  try {
    var saved = localStorage.getItem(KEY);
    if (STYLES.some(function (s) { return s[0] === saved; })) style = saved;
  } catch (e) { }
  function file(name, size) { return name === 'plain' ? 'icon-' + size + '.png' : 'icons/' + name + '-' + size + '.png'; }
  function wear() {
    ['touchIcon', 'tabIcon'].forEach(function (id) { var link = document.getElementById(id); if (link) link.href = file(style, 180); });
  }
  wear();
  document.addEventListener('DOMContentLoaded', function () {
    wear();
    var theme = document.getElementById('theme');
    if (!theme) return;
    var pick = document.createElement('select');
    pick.id = 'icon-style';
    pick.title = 'Icon style. An iPhone takes the icon when you add the app to the home screen: choose the style first.';
    pick.setAttribute('aria-label', 'Icon style');
    STYLES.forEach(function (s) { var o = document.createElement('option'); o.value = s[0]; o.textContent = s[1] + ' icon'; pick.appendChild(o); });
    pick.value = style;
    pick.addEventListener('change', function () {
      style = pick.value;
      try { localStorage.setItem(KEY, style); } catch (e) { }
      wear();
    });
    theme.parentNode.insertBefore(pick, theme);
  });
}());
