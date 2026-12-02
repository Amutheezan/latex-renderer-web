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
    // An iPhone may take the home screen icon from the manifest instead: each style has its own manifest.
    var manifest = document.getElementById('manifestLink');
    if (manifest) manifest.href = style === 'plain' ? 'manifest.webmanifest' : 'manifest-' + style + '.webmanifest';
    var shown = document.getElementById('icon-style-picture');
    if (shown) shown.src = file(style, 180);
  }
  wear();
  document.addEventListener('DOMContentLoaded', function () {
    wear();
    var theme = document.getElementById('theme');
    if (!theme) return;
    var pick = document.createElement('select');
    pick.id = 'icon-style';
    pick.title = (navigator.standalone ? 'Icon style. An app already on the home screen keeps its icon: delete it, choose the style in Safari, then add it again.' : 'Icon style. An iPhone takes the icon when you add the app to the home screen: choose the style first.');
    pick.setAttribute('aria-label', 'Icon style');
    STYLES.forEach(function (s) { var o = document.createElement('option'); o.value = s[0]; o.textContent = s[1] + ' icon'; pick.appendChild(o); });
    pick.value = style;
    pick.addEventListener('change', function () {
      style = pick.value;
      try { localStorage.setItem(KEY, style); } catch (e) { }
      wear();
    });
    theme.parentNode.insertBefore(pick, theme);
    var picture = document.createElement('img');
    picture.id = 'icon-style-picture'; picture.alt = ''; picture.width = picture.height = 28; picture.style.borderRadius = '25%'; picture.style.verticalAlign = 'middle'; picture.style.marginRight = '6px';
    picture.src = file(style, 180);
    pick.parentNode.insertBefore(picture, pick);
  });
}());
