// The web version of LaTeX Renderer: stands in for the Windows app that hosts the page. The document and the settings stay in
// the browser (localStorage); Open, Save and the exports go through the browser's file picker and downloads.
(function () {
  'use strict';
  var KEY = 'latex-renderer', listeners = [], name = 'Untitled';

  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  function keep(patch) { try { localStorage.setItem(KEY, JSON.stringify(Object.assign(load(), patch))); } catch (e) { } }
  function send(message) { setTimeout(function () { listeners.forEach(function (fn) { fn({ data: message }); }); }, 0); }
  function toast(text) { send({ cmd: 'toast', text: text }); }
  // On an iPhone, a download link opened from the home screen app can leave the app with no way back: share sheet first (Save to Files).
  function download(file, blob) {
    try {
      var shared = new File([blob], file, { type: blob.type });
      if (/iPhone|iPad/.test(navigator.userAgent) && navigator.canShare && navigator.canShare({ files: [shared] })) {
        navigator.share({ files: [shared] }).catch(function () { });
        return;
      }
    } catch (e) { }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = file; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  function blobOf(url) { return fetch(url).then(function (r) { return r.blob(); }); }
  function texName(n) { return /\.tex$/i.test(n) ? n : n.replace(/\.[^.]*$/, '') + '.tex'; }

  function init(over) {
    var s = load(), st = s.settings || {};
    name = s.name || 'Untitled';
    send(Object.assign({
      cmd: 'init', theme: st.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
      fontSize: st.fontSize || 18, macros: st.macros || '', split: st.split || 0.5, layout: st.layout || 'auto', showFiles: false,
      sample: typeof s.text !== 'string', text: s.text || '', name: name, dirty: false
    }, over || {}));
  }

  function openFile() {
    var input = document.createElement('input');
    input.type = 'file'; input.accept = '.tex,.txt,.ltx,text/plain'; input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      input.remove();
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () { keep({ text: String(reader.result), name: file.name }); init({ sample: false }); };
      reader.readAsText(file);
    });
    input.click();
  }

  var commands = {
    ready: function () { init(); },
    change: function (m) { keep({ text: m.text }); },
    settings: function (m) { var s = Object.assign({}, m); delete s.cmd; keep({ settings: s }); },
    new: function () { keep({ text: '', name: 'Untitled' }); init({ sample: false }); },
    open: openFile,
    save: function (m) {
      name = texName(name); keep({ text: m.text, name: name });
      download(name, new Blob([m.text], { type: 'text/plain;charset=utf-8' })); send({ cmd: 'saved', name: name });
    },
    exportPdf: function () { window.print(); },
    exportHtml: function (m) { download(name.replace(/\.[^.]*$/, '') + '.html', new Blob([m.html], { type: 'text/html;charset=utf-8' })); toast('Saved the page'); },
    copyText: function (m) {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(m.text).then(function () { toast('Copied ' + m.what); }, function () { toast('Could not copy'); });
      else toast('Could not copy');
    },
    copyPng: function (m) {
      blobOf(m.data).then(function (blob) {
        if (navigator.clipboard && window.ClipboardItem) return navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(function () { toast('Copied the image'); });
        download('equation.png', blob);
      }).catch(function () { toast('Could not copy'); });
    },
    saveSvg: function (m) { download((m.name || 'equation') + '.svg', new Blob([m.data], { type: 'image/svg+xml' })); },
    savePng: function (m) { blobOf(m.data).then(function (blob) { download((m.name || 'equation') + '.png', blob); }); }
  };

  window.chrome = window.chrome || {};
  window.chrome.webview = {
    postMessage: function (m) { var fn = commands[m && m.cmd]; if (fn) fn(m); },
    addEventListener: function (type, fn) { if (type === 'message') listeners.push(fn); }
  };
})();
