/* ============================================================
   VERSION SWITCHER  ·  version-switcher.js  (plain JavaScript, no framework, no dependency)
   One canonical copy, kept with the design tools (its README there); a project holds a copy made by install.mjs and
   never edits it: change the canonical file, then copy it again. Its words name no person and no place on a machine:
   its copies sit in public repositories.

   One panel for every site and app: a page's sections switch between their versions, the page scrolls to a section
   whose version changes, every section can be switched Off to see the page without it, and the panel holds the
   letters, Off and "Copy this combination", no page links.

   A page marks its switchable sections and their versions:
     <section data-vs-section="hero" data-vs-label="First screen">
       <div data-vs-variant="A" data-vs-name="Live" data-vs-shown>...</div>
       <div data-vs-variant="B" data-vs-name="Product shot">...</div>
     </section>
   (versions are the section's direct children; data-vs-shown marks the version a plain link shows, the first one
   without it; one key names one section). A section marked data-vs-quiet only switches a page-wide option, such as
   colours: its versions may be empty elements, the page styles by <html data-vs-pick-...>, and it gets no corner
   letter, no Off and no scroll.

   This script adds the orange panel (each section's letters and its Off, under its label the name of the version that
   is on, "Copy this combination"), an orange letter on each section's corner, the picks in the address
   (?hero=B&how=C&faq=off), the fold on a phone, and the scroll: a letter pressed swaps its section in place and brings
   it into view, its top just under a header that stays at the top of the window, then the screen stays still. Off hides
   every version of a section and leaves a slim orange strip where it sits, so it can be switched back on. A corner
   letter never hides under a header fixed over the page's top. A section inside a fixed layer (a chat window, a bar)
   is always in view, so a switch there never scrolls the page. Sections that
   arrive or leave after the page loaded (React, Next.js, any page drawn in the browser) are picked up by themselves.

   Options, on this script's tag or in window.versionSwitcherConfig = { title, offset, side } set before it:
     data-title="Homepage versions"   the panel's title (default "Versions")
     data-offset="72"                 pixels kept free at the top (default: a fixed or sticky header's height)
     data-side="left"                 the panel in the lower LEFT corner (default right), for a page whose own lower
                                      right corner is the thing under review (a chat window, a banner)
   For the page's own code: <html data-vs-pick-hero="B"> for each section ("off" while it is off), and the document
   events "vs:ready" (once) and "vs:change" (each switch), detail { section, variant, picks }.

   Two rows for one place (2026-12-20, a second row for one spot, such as a second nav bar): sections
   marked with the same data-vs-place="nav" stand in one spot, so one of them is on at a time. A letter pressed in one
   turns the others Off; a link that names two of them on shows the first. A section the page marks data-vs-off starts Off
   (its own versions without data-vs-shown). An Off section whose place another one holds leaves no strip.
   ============================================================ */
(function () {
  "use strict";
  if (window.__versionSwitcher) return;
  window.__versionSwitcher = true;

  // read while this script runs: the tag is gone from document.currentScript once it has run
  var tag = document.currentScript;
  var config = window.versionSwitcherConfig || {};
  var option = function (name) {
    var fromTag = tag && tag.getAttribute("data-" + name);
    return fromTag != null && fromTag !== "" ? fromTag : config[name];
  };

  var make = function (name, attrs, text) {
    var node = document.createElement(name);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (text != null) node.textContent = text;
    return node;
  };

  // the pick of a section that is off, in the address and on <html>
  var OFF = "off";
  var safeKey = /^[A-Za-z][\w-]{0,40}$/;

  function start() {
    var html = document.documentElement;
    var sections = [];
    var picks = {};
    var started = false;

    // the page's marked sections and their versions, as they are right now
    var collect = function () {
      var seen = {};
      return Array.prototype.slice.call(document.querySelectorAll("[data-vs-section]")).map(function (node) {
        var key = node.getAttribute("data-vs-section");
        var variants = Array.prototype.filter.call(node.children, function (c) { return c.hasAttribute("data-vs-variant"); });
        if (!safeKey.test(key) || !variants.length || seen[key]) return null;
        seen[key] = true;
        var marked = variants.filter(function (v) { return v.hasAttribute("data-vs-shown"); })[0] || variants[0];
        return {
          node: node,
          key: key,
          label: node.getAttribute("data-vs-label") || key,
          variants: variants,
          letters: variants.map(function (v) { return v.getAttribute("data-vs-variant"); }),
          start: marked.getAttribute("data-vs-variant"),
          quiet: node.hasAttribute("data-vs-quiet"),
          place: node.getAttribute("data-vs-place") || null,
          startsOff: node.hasAttribute("data-vs-off") && !node.hasAttribute("data-vs-quiet") && !variants.some(function (v) { return v.hasAttribute("data-vs-shown"); }),
          buttons: [],
          tag: null,
          strip: null,
          pickName: null,
        };
      }).filter(Boolean);
    };

    // the same sections with the same versions (nodes, not looks): nothing to read again
    var sameSections = function (a, b) {
      if (a.length !== b.length) return false;
      for (var i = 0; i < a.length; i++) {
        if (a[i].node !== b[i].node || a[i].key !== b[i].key || a[i].variants.length !== b[i].variants.length) return false;
        for (var j = 0; j < a[i].variants.length; j++) if (a[i].variants[j] !== b[i].variants[j]) return false;
      }
      return true;
    };

    // a section's version from the address: its letter as written, or in either case; "off" where it has an Off;
    // else nothing, and the caller takes the plain link's version
    var letterFor = function (s, value) {
      if (value == null) return null;
      var exact = s.letters.filter(function (l) { return l === value; })[0];
      if (exact) return exact;
      var lower = String(value).toLowerCase();
      if (lower === OFF && !s.quiet) return OFF;
      return s.letters.filter(function (l) { return l.toLowerCase() === lower; })[0] || null;
    };

    // shows a section's version and nothing else, or none of them (Off); the corner letter, the strip, the buttons,
    // the name in the panel and <html>'s mark follow
    var show = function (s, letter) {
      var off = letter === OFF;
      s.variants.forEach(function (v) {
        if (!off && v.getAttribute("data-vs-variant") === letter) v.setAttribute("data-vs-shown", "");
        else v.removeAttribute("data-vs-shown");
      });
      if (off) s.node.setAttribute("data-vs-off", "");
      else s.node.removeAttribute("data-vs-off");
      picks[s.key] = letter;
      html.setAttribute("data-vs-pick-" + s.key, letter);
      if (s.tag) s.tag.textContent = letter;
      if (s.pickName) {
        var on = s.variants.filter(function (v) { return v.getAttribute("data-vs-variant") === letter; })[0];
        // the whole name on hover too: a long one is cut with "…" in the panel (version-switcher.css .vs-pick)
        s.pickName.textContent = s.pickName.title = off ? "Not on the page" : (on && on.getAttribute("data-vs-name")) || "";
      }
      s.buttons.forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-vs-letter") === letter)); });
    };

    // the whole combination in the address, the page's other parameters kept
    var address = function () {
      var q = new URLSearchParams(location.search);
      sections.forEach(function (s) { q.set(s.key, picks[s.key]); });
      history.replaceState(history.state, "", location.pathname + "?" + q.toString() + location.hash);
    };

    var emit = function (type, s) {
      var copy = {};
      Object.keys(picks).forEach(function (k) { copy[k] = picks[k]; });
      document.dispatchEvent(new CustomEvent(type, { detail: { section: s ? s.key : null, variant: s ? picks[s.key] : null, picks: copy } }));
    };

    // the panel: its title, its fold, one row per section, "Copy this combination"
    var title = option("title") || "Versions";
    var panel = make("aside", { class: "vs-panel" + (option("side") === "left" ? " vs-left" : ""), "aria-label": title });
    var toggle = make("button", { class: "vs-toggle", type: "button", "aria-expanded": "false" }, "Versions");
    var body = make("div", { class: "vs-body" });
    var head = make("p", { class: "vs-head" });
    var fold = make("button", { class: "vs-fold", type: "button", "aria-label": "Fold the panel" }, "Fold");
    head.appendChild(make("b", {}, title));
    head.appendChild(fold);
    var list = make("ol", { class: "vs-list" });
    var foot = make("p", { class: "vs-foot" });
    var copyButton = make("button", { class: "vs-copy", type: "button" }, "Copy this combination");
    foot.appendChild(copyButton);
    body.appendChild(head);
    body.appendChild(list);
    body.appendChild(foot);
    panel.appendChild(toggle);
    panel.appendChild(body);

    // the space a header keeps at the top of the window: the option, or the lowest edge of a fixed or sticky header
    var headerSpace = function () {
      var given = parseFloat(option("offset"));
      if (!isNaN(given)) return given;
      var bottom = 0;
      Array.prototype.forEach.call(document.querySelectorAll("header, nav, [data-vs-header]"), function (n) {
        if (panel.contains(n)) return;
        var position = getComputedStyle(n).position;
        if (position !== "fixed" && position !== "sticky") return;
        var box = n.getBoundingClientRect();
        if (box.top <= 1 && box.bottom > bottom && box.height < innerHeight / 3) bottom = box.bottom;
      });
      return bottom;
    };

    // a section inside a fixed layer (a chat window, a bar) stays where it is on screen whatever the scroll
    var inFixedLayer = function (node) {
      for (var n = node; n && n !== document.body && n !== html; n = n.parentElement) {
        if (getComputedStyle(n).position === "fixed") return true;
      }
      return false;
    };

    // brings a section into view, its top just under the header; near the page's top, the page's top itself
    var bringIntoView = function (s) {
      if (inFixedLayer(s.node)) return;
      var top = s.node.getBoundingClientRect().top + window.scrollY - headerSpace();
      if (top < 160) top = 0;
      top = Math.round(top);
      if (Math.abs(top - window.scrollY) < 2) return;
      var still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: top, behavior: still ? "auto" : "smooth" });
    };

    // a section's corner letter and its Off strip (none on a quiet section: it shows nothing of its own); kept from an
    // earlier reading when the section is still the same node
    var dress = function (s) {
      if (s.quiet) return;
      Array.prototype.forEach.call(s.node.children, function (child) {
        if (child.classList.contains("vs-tag")) s.tag = child;
        else if (child.classList.contains("vs-strip")) s.strip = child;
      });
      if (!s.tag) {
        s.tag = make("span", { class: "vs-tag", "aria-hidden": "true" });
        s.node.insertBefore(s.tag, s.node.firstChild);
      }
      if (!s.strip) {
        s.strip = make("span", { class: "vs-strip", "aria-hidden": "true" });
        s.node.insertBefore(s.strip, s.tag.nextSibling);
      }
      s.strip.textContent = s.label + " · off";
    };

    // a corner letter that would sit under a header fixed over the page's top (HProxy's nav over its hero) moves down
    // below it; a page that places its letters itself (a top of its own) keeps its place. A page that adds the
    // stylesheet and this script at once (a React effect) can run the script first: the letter has no top yet then, so
    // it is asked again until the stylesheet is there (2026-12-20: HProxy's nav bar lab opened with the letter on the logo)
    var asks = 0;
    var placeTag = function (s) {
      if (!s.tag) return;
      s.tag.style.removeProperty("top");
      var natural = parseFloat(getComputedStyle(s.tag).top);
      if (isNaN(natural) && asks < 200) {
        asks++;
        setTimeout(function () { placeTag(s); }, 120);
        return;
      }
      if (natural !== 18 && natural !== 12) return;
      var space = headerSpace();
      var top = s.node.getBoundingClientRect().top + window.scrollY;
      if (top < space) s.tag.style.top = Math.round(space - top + natural) + "px";
    };

    // a section's row: its label with the name of the version that is on, its letters, its Off
    var row = function (s) {
      var item = make("li");
      var group = make("span", { class: "vs-btns", role: "group", "aria-label": s.label });
      s.variants.forEach(function (v) {
        var letter = v.getAttribute("data-vs-variant");
        var name = v.getAttribute("data-vs-name");
        var button = make("button", { type: "button", "data-vs-key": s.key, "data-vs-letter": letter, title: name ? letter + " · " + name : letter, "aria-pressed": "false" }, letter);
        s.buttons.push(button);
        group.appendChild(button);
      });
      if (!s.quiet) {
        var off = make("button", { type: "button", class: "vs-off", "data-vs-key": s.key, "data-vs-letter": OFF, title: "Off · the page without " + s.label, "aria-pressed": "false" }, "Off");
        s.buttons.push(off);
        group.appendChild(off);
      }
      var label = make("span", { class: "vs-name" }, s.label);
      if (!s.quiet || s.variants.some(function (v) { return v.hasAttribute("data-vs-name"); })) {
        s.pickName = make("small", { class: "vs-pick" });
        label.appendChild(s.pickName);
      }
      item.appendChild(label);
      item.appendChild(group);
      return item;
    };

    // reads the page's sections: at the start, and again whenever sections or versions arrive or leave; the picks
    // come from the address, which always holds the whole combination
    var refresh = function () {
      var found = collect();
      if (started && sameSections(found, sections)) return;
      sections = found;
      Object.keys(picks).forEach(function (k) {
        if (sections.some(function (s) { return s.key === k; })) return;
        delete picks[k];
        html.removeAttribute("data-vs-pick-" + k);
      });
      list.textContent = "";
      sections.forEach(function (s) {
        dress(s);
        list.appendChild(row(s));
      });
      if (!sections.length) {
        if (panel.parentNode) panel.parentNode.removeChild(panel);
        if (!started) html.removeAttribute("data-vs-wait");
        return;
      }
      if (!panel.parentNode) document.body.appendChild(panel);
      var query = new URLSearchParams(location.search);
      sections.forEach(function (s) { show(s, letterFor(s, query.get(s.key)) || (s.startsOff ? OFF : s.start)); });
      // one section on per place: the first one on keeps it
      var held = {};
      sections.forEach(function (s) {
        if (!s.place || picks[s.key] === OFF) return;
        if (held[s.place]) show(s, OFF);
        else held[s.place] = true;
      });
      sections.forEach(placeTag);
      address();
      if (started) return;
      started = true;
      html.removeAttribute("data-vs-wait");
      html.setAttribute("data-vs-ready", "");
      emit("vs:ready", null);
    };

    // open or folded: open on a computer, folded on a phone; a fold or an opening is remembered for this tab
    var remembered = null;
    try { remembered = sessionStorage.getItem("vs-panel"); } catch (e) { remembered = null; }
    var setOpen = function (open, remember) {
      if (open) panel.setAttribute("data-open", "");
      else panel.removeAttribute("data-open");
      toggle.setAttribute("aria-expanded", String(open));
      if (remember) {
        try { sessionStorage.setItem("vs-panel", open ? "open" : "folded"); } catch (e) { /* storage off: nothing to keep */ }
      }
    };
    setOpen(remembered ? remembered === "open" : matchMedia("(min-width: 721px)").matches, false);

    // copies the address, which always holds the whole combination
    var copied = function (ok) {
      copyButton.textContent = ok ? "Link copied" : "Copy failed";
      setTimeout(function () { copyButton.textContent = "Copy this combination"; }, 1600);
    };
    var copyByHand = function () {
      var field = make("textarea", { readonly: "" });
      field.value = location.href;
      field.style.position = "fixed";
      field.style.top = "-1000px";
      document.body.appendChild(field);
      field.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      field.remove();
      copied(ok);
    };

    panel.addEventListener("click", function (e) {
      var button = e.target.closest("button");
      if (!button) return;
      if (button === toggle) return setOpen(true, true);
      if (button === fold) return setOpen(false, true);
      if (button === copyButton) {
        if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(location.href).then(function () { copied(true); }, copyByHand);
        else copyByHand();
        return;
      }
      var key = button.getAttribute("data-vs-key");
      var s = sections.filter(function (x) { return x.key === key; })[0];
      if (!s) return;
      var letter = button.getAttribute("data-vs-letter");
      if (picks[s.key] !== letter) {
        show(s, letter);
        // the place is this section's now: the others standing in it go Off
        if (s.place && letter !== OFF) {
          sections.forEach(function (x) {
            if (x !== s && x.place === s.place && picks[x.key] !== OFF) show(x, OFF);
          });
        }
        address();
        emit("vs:change", s);
      }
      if (!s.quiet) bringIntoView(s);
    });

    // pages drawn in the browser (React, Next.js): a section or a version that arrives or leaves is read again, once
    // the page has settled; the switcher's own nodes (the panel, the letters, the strips) never count
    var waiting = 0;
    var later = function () {
      if (waiting) return;
      waiting = setTimeout(function () { waiting = 0; refresh(); }, 120);
    };
    var touches = function (nodes) {
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (n.nodeType !== 1 || n === panel) continue;
        if (n.hasAttribute("data-vs-section") || n.hasAttribute("data-vs-variant") || n.querySelector("[data-vs-section]")) return true;
      }
      return false;
    };
    if (window.MutationObserver) {
      new MutationObserver(function (records) {
        for (var i = 0; i < records.length; i++) {
          if (touches(records[i].addedNodes) || touches(records[i].removedNodes)) return later();
        }
      }).observe(document.body, { childList: true, subtree: true });
    }

    refresh();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
