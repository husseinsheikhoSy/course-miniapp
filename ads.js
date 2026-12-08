/* ads.js — one entry point for every ad in the Mini App.
   Order:  1) Adsgram   →   2) ONE fallback service chosen by the bot owner: tads.me OR Adexium
           (only when Adsgram has no ad / fails to load / the SDK is missing).
           The owner's choice is stored in Supabase  miniapp_settings (key ad_fallback = 'tads' | 'adexium');
           call  AdManager.useSupabase(sb)  once, right after the Supabase client is created.
           Unknown / unreachable setting → 'tads' (the previous behaviour).

   AdManager.show({ adsgram: 'int-46421', tads: 9579, adexium: '<WID>', strict: false })
     → resolves { source: 'adsgram' | 'tads' | 'adexium' }  when the ad was watched
     → rejects  { reason: 'closed' }  the user closed the Adsgram ad early (tads is NOT tried — they saw an ad)
                { reason: 'nofill' }  Adsgram and the chosen fallback had no ad
                { reason: 'timeout' } strict mode only: tads ad never reported completion
                { reason: 'busy' }    another ad is already on screen

   strict: true  → the promise resolves ONLY when the network confirms the ad was watched to the end
                   (Adsgram show() resolution / tads onShowReward). Use it for anything that pays points.
   strict: false → for tads, if the overlay opened but no reward callback arrives, the ad is treated as
                   watched after SOFT_VIEW_MS, so an unlock step can never get stuck behind a widget
                   that has no reward event configured.

   Widget map used by this app:
     tads.me (FULLSCREEN BANNER)            Adexium WID (interstitial, rewarded flow)
     9579   opening ad + "Ad 1" button      d3fc9388-82ef-4676-9e73-1cbc2973aa38
     10306  extra rewarded ads (points)     d3fc9388-82ef-4676-9e73-1cbc2973aa38
     9966   "Ad 2" button                   aa1472a6-a9ef-4099-b6a3-6e449e2e912d
   Adexium needs https://cdn.tgads.space/assets/js/adexium-widget.min.js in <head>.
*/
(function () {
  'use strict';

  var TADS_WAIT_MS = 5000;      // how long to wait for https://w.tads.me/widget.js to be ready
  var SOFT_VIEW_MS = 7000;      // non-strict: minimum on-screen time before a reward-less tads ad counts
  var STRICT_TIMEOUT_MS = 120000;
  var DEBUG = false;            // true → tads uses its debug mode (no real ads, no stats)

  var ADEXIUM_REQUEST_TIMEOUT = 20000;   // ms to receive an ad
  var ADEXIUM_PLAYBACK_TIMEOUT = 180000; // ms to finish once displayed
  var ADEXIUM_CLOSE_GRACE = 1200;        // ms to wait for adPlaybackCompleted after adClosed
  var FALLBACK_CACHE_KEY = 'ad_fallback_v1';
  var FALLBACK_CACHE_MS = 60000;
  var FALLBACK_WAIT_MS = 2500;
  var ADSGRAM_SETTLE_MS = 400;           // pause between Adsgram's 'no ad' and the fallback ad

  var fallback = 'tads';                 // 'tads' | 'adexium' — owner setting
  var fallbackReady = Promise.resolve();
  var adexiumWidgets = {};
  var adsgramCtrls = {};
  var tadsCtrls = {};
  var busy = false;

  function log() { try { if (window.console) console.log.apply(console, ['[ads]'].concat([].slice.call(arguments))); } catch (e) {} }

  /* ── Adsgram ── */
  function getAdsgram(blockId) {
    if (!blockId) return null;
    if (adsgramCtrls[blockId]) return adsgramCtrls[blockId];
    try {
      if (window.Adsgram && typeof window.Adsgram.init === 'function') {
        adsgramCtrls[blockId] = window.Adsgram.init({ blockId: blockId });
      }
    } catch (e) { log('Adsgram init failed', e); }
    return adsgramCtrls[blockId] || null;
  }

  function showAdsgram(blockId) {
    return new Promise(function (resolve, reject) {
      var ctrl = getAdsgram(blockId);
      if (!ctrl) { reject({ reason: 'nofill', detail: 'adsgram sdk unavailable' }); return; }
      var p;
      try { p = ctrl.show(); } catch (e) { reject({ reason: 'nofill', detail: e }); return; }
      Promise.resolve(p).then(function () { resolve({ source: 'adsgram' }); }, function (err) {
        // Adsgram rejects with { done, error, state: 'load'|'render'|'playing'|'destroy' }.
        //  • error:false                      → the user skipped / closed the ad (it WAS on screen)
        //  • error:true, state render/playing/destroy → the ad was already rendering / playing and then failed
        //    (its overlay is on screen or being torn down) → NOT a "no ad": never stack the fallback on top of it
        //  • error:true, state load (or no SDK/controller) → nothing was ever displayed = genuine no-fill
        var st = err && err.state;
        var wasShown = !!err && (err.error === false || (err.error === true && st && st !== 'load'));
        if (wasShown) reject({ reason: 'closed', detail: err });
        else reject({ reason: 'nofill', detail: err });
      });
    });
  }

  /* ── tads.me ── */
  function waitForTads() {
    return new Promise(function (resolve, reject) {
      if (window.tads && typeof window.tads.init === 'function') { resolve(); return; }
      var t0 = Date.now();
      var iv = setInterval(function () {
        if (window.tads && typeof window.tads.init === 'function') { clearInterval(iv); resolve(); }
        else if (Date.now() - t0 > TADS_WAIT_MS) { clearInterval(iv); reject(new Error('tads widget.js not loaded')); }
      }, 80);
    });
  }

  function getTads(widgetId) {
    var key = String(widgetId);
    if (tadsCtrls[key]) return tadsCtrls[key];
    var holder = { ctrl: null, pending: null };
    try {
      holder.ctrl = window.tads.init({
        widgetId: Number(widgetId),
        type: 'fullscreen',
        debug: DEBUG,
        // callbacks are fixed at init time, so they just forward to whatever show() is waiting right now
        onShowReward: function (r) { if (holder.pending) holder.pending.reward(r); },
        onAdsNotFound: function () { if (holder.pending) holder.pending.nofill(); }
      });
    } catch (e) { log('tads init failed', e); return null; }
    tadsCtrls[key] = holder;
    return holder;
  }

  function showTads(widgetId, strict) {
    return waitForTads().then(function () {
      return new Promise(function (resolve, reject) {
        var h = getTads(widgetId);
        if (!h || !h.ctrl || typeof h.ctrl.showAd !== 'function') { reject({ reason: 'nofill', detail: 'tads controller unavailable' }); return; }
        var finished = false, soft = null, hard = null;
        function done(fn, val) {
          if (finished) return; finished = true;
          clearTimeout(soft); clearTimeout(hard); h.pending = null; fn(val);
        }
        h.pending = {
          reward: function () { done(resolve, { source: 'tads' }); },
          nofill: function () { done(reject, { reason: 'nofill', detail: 'tads: no ads' }); }
        };
        hard = setTimeout(function () { done(reject, { reason: strict ? 'timeout' : 'nofill', detail: 'tads timeout' }); }, STRICT_TIMEOUT_MS);
        var p;
        try { p = h.ctrl.showAd(); } catch (e) { done(reject, { reason: 'nofill', detail: e }); return; }
        Promise.resolve(p).then(function () {
          // overlay opened. Strict: keep waiting for onShowReward. Non-strict: accept after a minimum view time.
          if (!strict && !finished) soft = setTimeout(function () { done(resolve, { source: 'tads', soft: true }); }, SOFT_VIEW_MS);
        }, function (err) { done(reject, { reason: 'nofill', detail: err }); });
      });
    }, function (err) { return Promise.reject({ reason: 'nofill', detail: err }); });
  }

  /* ── Adexium (manual rewarded flow, same as the working Kaggle Mini App) ── */
  function getAdexium(wid) {
    if (!window.AdexiumWidget) throw new Error('Adexium SDK did not load');
    if (!wid || !/^[0-9a-f-]{36}$/i.test(wid)) throw new Error('Invalid Adexium WID');
    if (!adexiumWidgets[wid]) adexiumWidgets[wid] = new window.AdexiumWidget({ wid: wid, adFormat: 'interstitial', debug: DEBUG });
    return adexiumWidgets[wid];
  }

  function showAdexium(wid) {
    return new Promise(function (resolve, reject) {
      var w;
      try { w = getAdexium(wid); }
      catch (e) { log('Adexium init failed', e); reject({ reason: 'nofill', detail: e }); return; }

      var finished = false, displayed = false, completed = false, timer = null, closeTimer = null;
      var handlers = [];
      function finish(result) {
        if (finished) return; finished = true;
        clearTimeout(timer); clearTimeout(closeTimer);
        handlers.forEach(function (h) { try { w.off(h[0], h[1]); } catch (_) {} });
        if (result === 'completed') resolve({ source: 'adexium' });
        else if (result === 'closed') reject({ reason: 'closed' });
        else reject({ reason: 'nofill', detail: 'adexium: ' + result });
      }
      function arm(ms, result) { clearTimeout(timer); timer = setTimeout(function () { finish(result); }, ms); }
      // adReceived event and the requestRewardedAd() promise may both deliver the ad: display only once.
      function show(ads) {
        if (finished || displayed) return;
        if (!Array.isArray(ads) || !ads.length) return finish('no-ad');
        displayed = true;
        try { w.displayAd(ads); } catch (e) { log('Adexium displayAd failed', e); finish('error'); }
      }
      handlers.push(
        ['adReceived', function (ads) { show(ads); }],
        ['noAdFound', function () { finish('no-ad'); }],
        ['requestAdError', function () { finish('error'); }],
        ['adDisplayed', function () { arm(ADEXIUM_PLAYBACK_TIMEOUT, 'timeout'); }],
        ['adPlaybackCompleted', function () { completed = true; finish('completed'); }],
        ['adClosed', function () { closeTimer = setTimeout(function () { finish(completed ? 'completed' : 'closed'); }, ADEXIUM_CLOSE_GRACE); }]
      );
      handlers.forEach(function (h) { w.on(h[0], h[1]); });
      arm(ADEXIUM_REQUEST_TIMEOUT, 'timeout');
      try {
        var req = w.requestRewardedAd('interstitial');
        if (req && typeof req.then === 'function') req.then(show).catch(function () { finish('error'); });
      } catch (e) { log('Adexium request threw', e); finish('error'); }
    });
  }

  /* ── owner's fallback choice (Supabase miniapp_settings.ad_fallback) ── */
  function normFallback(v) { return v === 'adexium' ? 'adexium' : 'tads'; }

  function useSupabase(sb) {
    try {
      var c = JSON.parse(localStorage.getItem(FALLBACK_CACHE_KEY) || 'null');
      if (c && Date.now() - c.t < FALLBACK_CACHE_MS) { fallback = normFallback(c.v); return fallbackReady; }
    } catch (e) {}
    var q = Promise.resolve(sb.from('miniapp_settings').select('value').eq('key', 'ad_fallback').maybeSingle())
      .then(function (r) {
        var v = normFallback(r && r.data && r.data.value);
        fallback = v;
        try { localStorage.setItem(FALLBACK_CACHE_KEY, JSON.stringify({ v: v, t: Date.now() })); } catch (e) {}
      })
      .catch(function (e) { log('fallback setting unavailable → tads', e); });
    fallbackReady = Promise.race([q, new Promise(function (r) { setTimeout(r, FALLBACK_WAIT_MS); })]);
    return fallbackReady;
  }

  function showFallback(opts, strict, err) {
    if (fallback === 'adexium') {
      if (!opts.adexium) return Promise.reject({ reason: 'nofill', detail: err && err.detail });
      return showAdexium(opts.adexium);
    }
    if (!opts.tads) return Promise.reject({ reason: 'nofill', detail: err && err.detail });
    return showTads(opts.tads, strict);
  }

  /* ── public API ── */
  function show(opts) {
    opts = opts || {};
    if (busy) return Promise.reject({ reason: 'busy' });
    busy = true;
    var strict = !!opts.strict;
    function release() { busy = false; }

    var chain = opts.adsgram
      ? showAdsgram(opts.adsgram)
      : Promise.reject({ reason: 'nofill', detail: 'no adsgram block' });

    return chain.catch(function (err) {
      if (err && err.reason !== 'nofill') return Promise.reject(err);        // Adsgram showed an ad (closed / failed mid-play) → no fallback
      // Only a genuine Adsgram no-fill gets here. Wait for the setting, then a short beat so Adsgram's
      // own UI is fully gone before the fallback service draws anything.
      return fallbackReady
        .then(function () { return new Promise(function (r) { setTimeout(r, ADSGRAM_SETTLE_MS); }); })
        .then(function () {
          log('Adsgram has no ad → falling back to ' + fallback, err && err.detail);
          return showFallback(opts, strict, err);
        });
    }).then(function (r) { release(); return r; }, function (e) { release(); return Promise.reject(e); });
  }

  window.AdManager = { show: show, useSupabase: useSupabase, getFallback: function () { return fallback; }, isBusy: function () { return busy; }, setDebug: function (v) { DEBUG = !!v; } };
})();
