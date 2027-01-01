/* ============================================================
   VERSION SWITCHER, THE BOOT  ·  version-switcher-boot.js
   One canonical copy, kept with the design tools; a project's copy is made by install.mjs and never edited.
   Load it blocking (no defer, no async) before the sections, best in <head>. When the address carries picks
   (?hero=B ...), it marks <html> with each of them at once (data-vs-pick-hero="B"), for the page's own styles, and keeps
   the sections unseen (data-vs-wait) until version-switcher.js has shown their picked versions: a link with picks
   never shows the plain versions first. Whatever happens, the page shows after 3 seconds.
   ============================================================ */
(function () {
  var html = document.documentElement;
  var any = false;
  new URLSearchParams(location.search).forEach(function (value, key) {
    if (!/^[A-Za-z][\w-]{0,40}$/.test(key) || !/^[\w-]{1,24}$/.test(value)) return;
    html.setAttribute("data-vs-pick-" + key, value);
    any = true;
  });
  if (!any) return;
  html.setAttribute("data-vs-wait", "");
  setTimeout(function () { html.removeAttribute("data-vs-wait"); }, 3000);
})();
