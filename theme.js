/* theme.js — Night / Day mode (Kaggle "Nebula" palette) shared by index.html, details.html and dl.html
   • Load it in <head> right after telegram-web-app.js so the theme is applied before the first paint.
   • First visit follows Telegram's colour scheme; after the user taps the toggle the choice is remembered.
   • window.AppTheme.get() / .set('dark'|'light') / .toggle() / .syncTelegram()
   • All component styling lives in nebula.css (linked from every page). */
(function () {
  'use strict';

  var KEY = 'app_theme_v1';
  var tg = (window.Telegram && window.Telegram.WebApp) || null;
  var root = document.documentElement;

  /* Variable names are unchanged so every existing rule keeps working:
     --wine-bright → cyan (primary), --wine → indigo (gradient end), --tint → readable accent text. */
  var CSS = '' +
    'html[data-theme="dark"]{color-scheme:dark;' +
      '--bg:#070D1D;--surface:#0B1328;--surface-2:#101B36;--surface-3:#17264A;' +
      '--text:#F1F6FF;--muted:#9AAAC8;--faint:#6F80A6;--border:rgba(135,165,235,.17);' +
      '--wine-bright:#36D9F2;--wine:#8175FF;--wine-soft:rgba(54,217,242,.12);--rose:#36D9F2;' +
      '--gold:#8DEEFF;--gold-soft:rgba(54,217,242,.12);--tint:#8DEEFF;--deep:#0E1F4D;' +
      '--on-accent:#061525;--on-rgb:6,21,37;--fg:255,255,255;--sh:0,0,0;--bar:7,13,29;' +
      '--ac:54,217,242;--ac-d:129,117,255;--ac-r:54,217,242;--ac-g:129,117,255;' +
      '--card:rgba(16,27,54,.82);--p:#36D9F2;--p2:#8175FF;--pale:rgba(54,217,242,.12);--glow:rgba(82,102,244,.22);' +
      '--success:#42E6B0;--danger:#FF6B81;--warn:#E0902F;' +
      '--shadow:0 22px 60px rgba(0,0,0,.32);--shadow-wine:0 12px 28px rgba(54,217,242,.12)}' +
    'html[data-theme="light"]{color-scheme:light;' +
      '--bg:#F3F7FF;--surface:#FFFFFF;--surface-2:#EAF1FF;--surface-3:#DCE7FB;' +
      '--text:#101B35;--muted:#64718B;--faint:#8F9BB5;--border:rgba(135,157,205,.28);' +
      '--wine-bright:#00B9D7;--wine:#5266F4;--wine-soft:rgba(0,185,215,.10);--rose:#0097B2;' +
      '--gold:#3F52D9;--gold-soft:rgba(82,102,244,.10);--tint:#3F52D9;--deep:#DCE7FF;' +
      '--on-accent:#06182A;--on-rgb:6,24,42;--fg:16,27,53;--sh:41,67,130;--bar:243,247,255;' +
      '--ac:0,185,215;--ac-d:82,102,244;--ac-r:0,185,215;--ac-g:82,102,244;' +
      '--card:rgba(255,255,255,.82);--p:#00B9D7;--p2:#5266F4;--pale:rgba(0,185,215,.10);--glow:rgba(61,118,255,.23);' +
      '--success:#11B981;--danger:#D62F48;--warn:#B86A10;' +
      '--shadow:0 18px 48px rgba(41,67,130,.10);--shadow-wine:0 12px 28px rgba(0,185,215,.14)}' +

    /* the toggle itself */
    '.theme-btn{width:40px;height:40px;flex:0 0 40px;border-radius:15px;display:inline-flex;align-items:center;justify-content:center;' +
      'border:1px solid var(--border);background:var(--card);color:var(--text);cursor:pointer;-webkit-tap-highlight-color:transparent;' +
      'transition:background .2s,transform .12s}' +
    '.theme-btn:active{transform:scale(.92)}' +
    '.theme-btn svg{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}' +
    '.theme-btn .i-sun{display:none}' +
    'html[data-theme="dark"] .theme-btn .i-sun{display:block}' +
    'html[data-theme="dark"] .theme-btn .i-moon{display:none}';

  var BTN_HTML =
    '<svg class="i-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 019.5 4 8.5 8.5 0 1020 14.5z"/></svg>' +
    '<svg class="i-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/>' +
    '<path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';

  function stored() { try { var s = localStorage.getItem(KEY); return (s === 'light' || s === 'dark') ? s : null; } catch (e) { return null; } }
  function initial() {
    var s = stored(); if (s) return s;
    if (tg && tg.colorScheme) return tg.colorScheme === 'light' ? 'light' : 'dark';
    try { if (window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches) return 'light'; } catch (e) {}
    return 'dark';
  }

  var st = document.createElement('style'); st.id = 'theme-css'; st.textContent = CSS;
  (document.head || root).appendChild(st);

  function syncTelegram() {
    var dark = root.getAttribute('data-theme') !== 'light';
    var bg = dark ? '#070D1D' : '#F3F7FF';
    try {
      if (tg) {
        if (typeof tg.setHeaderColor === 'function') tg.setHeaderColor(bg);
        if (typeof tg.setBackgroundColor === 'function') tg.setBackgroundColor(bg);
        if (typeof tg.setBottomBarColor === 'function') tg.setBottomBarColor(bg);
      }
    } catch (e) {}
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', bg);
  }

  function label(t) { return t === 'dark' ? 'Switch to day mode' : 'Switch to night mode'; }
  function paintBtns() {
    var t = root.getAttribute('data-theme');
    [].forEach.call(document.querySelectorAll('.theme-btn'), function (b) { b.setAttribute('aria-label', label(t)); b.title = label(t); });
  }

  function set(t, persist) {
    t = t === 'light' ? 'light' : 'dark';
    root.setAttribute('data-theme', t);
    if (persist !== false) { try { localStorage.setItem(KEY, t); } catch (e) {} }
    syncTelegram(); paintBtns();
    try { document.dispatchEvent(new CustomEvent('themechange', { detail: t })); } catch (e) {}
  }

  // applied immediately (before first paint)
  root.setAttribute('data-theme', initial());

  function mountButton() {
    if (document.querySelector('.theme-btn')) return;
    var bar = document.querySelector('.top-bar');
    if (!bar) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'theme-btn'; b.innerHTML = BTN_HTML;
    b.addEventListener('click', function () { api.toggle(); try { if (tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred('light'); } catch (e) {} });
    bar.appendChild(b);
    paintBtns();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountButton); else mountButton();

  // follow Telegram's own switch while the user hasn't chosen manually
  try { if (tg && tg.onEvent) tg.onEvent('themeChanged', function () { if (!stored()) set(tg.colorScheme === 'light' ? 'light' : 'dark', false); }); } catch (e) {}

  var api = {
    get: function () { return root.getAttribute('data-theme'); },
    set: function (t) { set(t, true); },
    toggle: function () { set(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true); },
    syncTelegram: syncTelegram
  };
  window.AppTheme = api;
})();
