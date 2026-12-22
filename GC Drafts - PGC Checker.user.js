// ==UserScript==
// @name         GC Drafts - PGC Checker + Auto Scroll, Post & GeoDraft Bridge
// @namespace    https://github.com/sernikk-gc/gcscripts
// @version      3.0.4
// @description  Dodaje link Project-GC Challenge Checker, autoscroll listy draftow, kolejke logowania, automatyczne Favy, upload zdjec oraz bezposredni mostek z GeoDraft Studio (draft.geopyra.pl).
// @author       sernikk (+GeoDraft Studio)
// @match        https://draft.geopyra.pl/*
// @match        http://localhost:3000/*
// @match        https://*.run.app/*
// @match        https://www.geocaching.com/account/drafts*
// @match        https://www.geocaching.com/live/geocache/*/draft/*/compose*
// @match        https://www.geocaching.com/geocache/*
// @match        https://www.geocaching.com/live/geocache/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.deleteValue
// @grant        GM.listValues
// @grant        GM_openInTab
// @grant        unsafeWindow
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  var SCRIPT_VERSION = '3.0.4';
  var CHECKER_BASE = 'https://project-gc.com/Challenges/';

  // Klucze kolejki i Favow (kompatybilne z GC-scripts v2.x)
  var QUEUE_KEY = 'gc_auto_post_queue_v1';
  var FAILED_KEY = 'gc_auto_post_failed_v1';
  var ACTIVE_KEY = 'gc_auto_post_active_v1';

  var FAVS_KEY = 'gc_auto_post_favs_v1';
  var FAV_AWARDED_KEY = 'gc_auto_post_fav_awarded_v1';
  var FAV_FAILED_KEY = 'gc_auto_post_fav_failed_v1';

  // Klucze mostka GeoDraft Studio i zdjec
  var MANIFEST_KEY = 'geodraft_bridge_manifest_v1';
  var PHOTO_KEY_PREFIX = 'geodraft_bridge_photo_';
  var PHOTO_DONE_CODES_KEY = 'geodraft_bridge_done_codes_v1';
  var VISITS_INJECTED_BUNDLE_KEY = 'geodraft_bridge_visits_injected_v1';
  var FAVS_SYNCED_BUNDLE_KEY = 'geodraft_bridge_favs_synced_v1';
  var PHOTO_UPLOADED_KEY = 'gc_auto_post_photo_uploaded_v1';
  var PHOTO_FAILED_KEY = 'gc_auto_post_photo_failed_v1';

  var EVT_PING = 'geodraft-bridge:ping';
  var EVT_READY = 'geodraft-bridge:ready';
  var EVT_REQUEST = 'geodraft-bridge:request';
  var EVT_RESPONSE = 'geodraft-bridge:response';

  var host = window.location.hostname.toLowerCase();
  var isGeocaching = host === 'www.geocaching.com' || host.endsWith('.geocaching.com');

  function safeParse(raw) {
    if (typeof raw === 'string') {
      try {
        return JSON.parse(raw);
      } catch (e) {
        return null;
      }
    }
    return raw && typeof raw === 'object' ? raw : null;
  }

  async function gmGetAsync(key, fallback) {
    if (typeof GM !== 'undefined' && typeof GM.getValue === 'function') {
      return GM.getValue(key, fallback);
    }
    return GM_getValue(key, fallback);
  }

  async function gmSetAsync(key, value) {
    if (typeof GM !== 'undefined' && typeof GM.setValue === 'function') {
      return GM.setValue(key, value);
    }
    return GM_setValue(key, value);
  }

  async function gmDeleteAsync(key) {
    if (typeof GM !== 'undefined' && typeof GM.deleteValue === 'function') {
      return GM.deleteValue(key);
    }
    return GM_deleteValue(key);
  }

  async function gmListAsync() {
    if (typeof GM !== 'undefined' && typeof GM.listValues === 'function') {
      return GM.listValues();
    }
    if (typeof GM_listValues === 'function') {
      return GM_listValues();
    }
    return [];
  }

  async function cleanupOldPhotos(activeKeysSet) {
    try {
      var allKeys = await gmListAsync();
      for (var i = 0; i < allKeys.length; i++) {
        var key = allKeys[i];
        if (key.indexOf(PHOTO_KEY_PREFIX) === 0 && !activeKeysSet.has(key)) {
          await gmDeleteAsync(key);
        }
      }
    } catch (e) {
      // ignore cleanup errors
    }
  }

  // =========================================================================
  // CZESC 1: STRONA GEODRAFT STUDIO (draft.geopyra.pl / localhost / preview)
  // =========================================================================
  if (!isGeocaching) {
    var announceReady = function () {
      document.dispatchEvent(
        new CustomEvent(EVT_READY, {
          detail: JSON.stringify({
            version: SCRIPT_VERSION,
            capabilities: ['drafts-upload', 'favorites', 'photos', 'auto-post-queue']
          })
        })
      );
    };

    var reply = function (requestId, ok, data, error) {
      document.dispatchEvent(
        new CustomEvent(EVT_RESPONSE, {
          detail: JSON.stringify({ requestId: requestId, ok: ok, data: data, error: error })
        })
      );
    };

    document.addEventListener(EVT_PING, function () {
      announceReady();
    });

    document.addEventListener(EVT_REQUEST, async function (ev) {
      var req = safeParse(ev.detail);
      if (!req || !req.requestId || !req.action) return;

      try {
        if (req.action === 'push-photo') {
          var p = req.payload || {};
          if (!p.storageKey || !p.base64) throw new Error('Brak danych zdjecia.');
          await gmSetAsync(
            p.storageKey,
            JSON.stringify({ mimeType: p.mimeType, fileName: p.fileName, base64: p.base64 })
          );
          reply(req.requestId, true, { saved: true });
          return;
        }

        if (req.action === 'push-manifest') {
          var manifest = req.payload;
          if (!manifest || typeof manifest.visitsText !== 'string') {
            throw new Error('Nieprawidlowy manifest paczki.');
          }

          var activeKeys = new Set();
          var map = manifest.photosByCode || {};
          Object.keys(map).forEach(function (gc) {
            var items = map[gc];
            if (!Array.isArray(items)) return;
            items.forEach(function (item) {
              if (item && item.storageKey) activeKeys.add(item.storageKey);
            });
          });

          await gmSetAsync(MANIFEST_KEY, JSON.stringify(manifest));
          await gmSetAsync(PHOTO_DONE_CODES_KEY, JSON.stringify([]));
          await gmSetAsync(VISITS_INJECTED_BUNDLE_KEY, '');

          // Automatyczna, w pelni oczekiwana synchronizacja listy Favow do kolejki GC-scripts
          var syncedFavs = Array.isArray(manifest.favoriteCodes) ? manifest.favoriteCodes : [];
          await gmSetAsync(FAVS_KEY, syncedFavs);
          try {
            GM_setValue(FAVS_KEY, syncedFavs);
          } catch (e) {
            // ignore sync fallback error
          }
          await gmSetAsync(FAVS_SYNCED_BUNDLE_KEY, '');
          await gmSetAsync(FAV_AWARDED_KEY, []);
          await gmSetAsync(FAV_FAILED_KEY, []);
          await gmSetAsync(PHOTO_UPLOADED_KEY, []);
          await gmSetAsync(PHOTO_FAILED_KEY, []);

          await cleanupOldPhotos(activeKeys);
          reply(req.requestId, true, { bundleId: manifest.bundleId, favCount: syncedFavs.length });
          return;
        }

        if (req.action === 'launch') {
          var url = (req.payload && req.payload.url) || 'https://www.geocaching.com/account/drafts';
          if (typeof GM_openInTab === 'function') {
            GM_openInTab(url, { active: true, insert: true, setParent: true });
          } else {
            window.open(url, '_blank', 'noopener');
          }
          reply(req.requestId, true, { opened: true });
          return;
        }

        if (req.action === 'clear') {
          await gmDeleteAsync(MANIFEST_KEY);
          await gmDeleteAsync(PHOTO_DONE_CODES_KEY);
          await cleanupOldPhotos(new Set());
          reply(req.requestId, true, { cleared: true });
          return;
        }

        reply(req.requestId, false, null, 'Nieznana akcja mostka: ' + req.action);
      } catch (err) {
        reply(req.requestId, false, null, err instanceof Error ? err.message : String(err));
      }
    });

    announceReady();
    return;
  }

  // =========================================================================
  // CZESC 2: STRONA GEOCACHING.COM (GC-scripts + mostek + zdjecia)
  // =========================================================================

  // Selektory z fallbackami na wypadek zmian layoutu Geocaching.com
  var SELECTORS = {
    draftsHub: ['#draftsHub', '[data-testid="drafts-hub"]', 'main#Content section', 'main'],
    draftList: ['#draftList', '.draft-list', '[data-testid="draft-list"]'],
    draftActionsBar: ['.draft-list-actions', '[data-testid="draft-list-actions"]'],
    draftItem: ['#draftList .draft-item', '.draft-list .draft-item', '[data-testid="draft-item"]', 'li[code^="GC"]'],
    draftContent: ['.draft-content', '[data-testid="draft-content"]'],
    draftItemActions: ['.draft-actions', '[data-testid="draft-actions"]'],
    draftTitle: ['h2.title', '.draft-content h2', 'h2', 'a.cache_name'],
    composeLink: [
      '.draft-content a[href*="/compose"]',
      'a[href*="/account/drafts/home/compose"]',
      'a[href*="/draft/"][href*="/compose"]',
      'a[href*="/compose"]'
    ],
    postButton: [
      'button.submit-button[data-event-label="Cache Log - post"]',
      'button[data-event-label*="Cache Log - post"]',
      'button[data-testid="submit-log-button"]',
      'button.submit-button[type="submit"]'
    ],
    favButton: [
      'button.favorite-point-button',
      'button[data-event-label*="award FP"]',
      'button[data-event-label*="Favorite"]',
      'button[class*="favorite-point"]'
    ],
    successToast: ['[data-sonner-toast][data-type="success"]'],
    errorBanner: ['[data-sonner-toast][data-type="error"]', '[role="alert"]']
  };

  var TIMING = {
    scrollStep: [800, 1400],
    afterPageLoad: [2500, 4000],
    afterPhotoUpload: [500, 900],
    afterFavClick: [450, 900],
    beforeClick: [900, 1800],
    afterSuccess: [1400, 2600],
    retryBaseMs: 2500,
    retryJitter: [400, 1200],
    buttonTimeoutMs: 12000,
    favConfirmTimeoutMs: 2500,
    photoSlotTimeoutMs: 35000,
    outcomeTimeoutMs: 12000
  };

  var MAX_RETRIES = 3;
  var hasRunStep = false;
  var isToolbarBusy = false;
  var uiSyncTimer = null;
  var bridgeBannerStatusText = '';
  var bridgeBannerDismissed = false;
  var bridgeAutoUploadStarted = false;
  var activeManifestCache = null;
  var activeFavsCache = null;

  function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function randomSleep(range) {
    return sleep(randInt(range[0], range[1]));
  }

  function queryFirst(selectors, root) {
    var scope = root || document;
    for (var i = 0; i < selectors.length; i++) {
      var el = scope.querySelector(selectors[i]);
      if (el) return el;
    }
    return null;
  }

  function queryAllFirst(selectors, root) {
    var scope = root || document;
    for (var i = 0; i < selectors.length; i++) {
      var list = scope.querySelectorAll(selectors[i]);
      if (list && list.length > 0) {
        return Array.prototype.slice.call(list);
      }
    }
    return [];
  }

  function isDraftsPage() {
    return location.pathname.toLowerCase().indexOf('/account/drafts') === 0;
  }

  // --- POMOCNIKI PACZKI GEODRAFT STUDIO & ZDJEC ---

  function getPageWindow() {
    try {
      if (typeof unsafeWindow !== 'undefined' && unsafeWindow) {
        return unsafeWindow;
      }
    } catch (e) {
      // ignore
    }
    return window;
  }

  function createNativeFile(parts, fileName, options) {
    var pageWin = getPageWindow();
    try {
      if (pageWin && typeof pageWin.File === 'function') {
        return new pageWin.File(parts, fileName, options);
      }
    } catch (e) {
      // fallback to sandbox File
    }
    return new File(parts, fileName, options);
  }

  function base64ToFile(base64, fileName, mimeType) {
    var bin = atob(base64);
    var pageWin = getPageWindow();
    var Uint8Ctor = (pageWin && typeof pageWin.Uint8Array === 'function') ? pageWin.Uint8Array : Uint8Array;
    var bytes;
    try {
      bytes = new Uint8Ctor(bin.length);
    } catch (e) {
      bytes = new Uint8Array(bin.length);
    }
    for (var i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return createNativeFile([bytes], fileName || 'photo.jpg', {
      type: mimeType || 'image/jpeg',
      lastModified: Date.now()
    });
  }

  function createTextFile(text, fileName) {
    return createNativeFile([text], fileName || 'geocache_visits.txt', {
      type: 'text/plain;charset=utf-8',
      lastModified: Date.now()
    });
  }

  function setInputFiles(input, files) {
    var pageWin = getPageWindow();
    var dt;
    try {
      var DtCtor = (pageWin && typeof pageWin.DataTransfer === 'function') ? pageWin.DataTransfer : DataTransfer;
      dt = new DtCtor();
      for (var i = 0; i < files.length; i++) {
        dt.items.add(files[i]);
      }
    } catch (e) {
      dt = new DataTransfer();
      for (var j = 0; j < files.length; j++) {
        dt.items.add(files[j]);
      }
    }

    var proto = (pageWin && pageWin.HTMLInputElement && pageWin.HTMLInputElement.prototype)
      || window.HTMLInputElement.prototype;
    var desc = Object.getOwnPropertyDescriptor(proto, 'files');
    if (desc && desc.set) {
      try {
        desc.set.call(input, dt.files);
      } catch (e) {
        input.files = dt.files;
      }
    } else {
      input.files = dt.files;
    }

    var EventCtor = (pageWin && typeof pageWin.Event === 'function') ? pageWin.Event : Event;
    try {
      input.dispatchEvent(new EventCtor('input', { bubbles: true, cancelable: true }));
      input.dispatchEvent(new EventCtor('change', { bubbles: true, cancelable: true }));
    } catch (e) {
      input.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
      input.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
    }
  }

  function setInputTextValue(el, value) {
    var pageWin = getPageWindow();
    var proto = el.tagName === 'TEXTAREA'
      ? ((pageWin && pageWin.HTMLTextAreaElement && pageWin.HTMLTextAreaElement.prototype) || window.HTMLTextAreaElement.prototype)
      : ((pageWin && pageWin.HTMLInputElement && pageWin.HTMLInputElement.prototype) || window.HTMLInputElement.prototype);
    var desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) {
      try {
        desc.set.call(el, value);
      } catch (e) {
        el.value = value;
      }
    } else {
      el.value = value;
    }
    var EventCtor = (pageWin && typeof pageWin.Event === 'function') ? pageWin.Event : Event;
    try {
      el.dispatchEvent(new EventCtor('input', { bubbles: true }));
      el.dispatchEvent(new EventCtor('change', { bubbles: true }));
    } catch (e) {
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  function loadManifestSync() {
    if (activeManifestCache) return activeManifestCache;
    var parsed = safeParse(GM_getValue(MANIFEST_KEY, ''));
    if (parsed) activeManifestCache = parsed;
    return parsed;
  }

  async function loadManifestAsync() {
    var raw = await gmGetAsync(MANIFEST_KEY, '');
    var parsed = safeParse(raw);
    activeManifestCache = parsed;
    return parsed;
  }

  function loadDonePhotoCodesSync() {
    var parsed = safeParse(GM_getValue(PHOTO_DONE_CODES_KEY, '[]'));
    return new Set(Array.isArray(parsed) ? parsed : []);
  }

  function markPhotoCodeDone(gcCode) {
    if (!gcCode) return;
    var set = loadDonePhotoCodesSync();
    set.add(gcCode.toUpperCase());
    GM_setValue(PHOTO_DONE_CODES_KEY, JSON.stringify(Array.from(set)));
  }

  async function clearBridgeBundle() {
    activeManifestCache = null;
    await gmDeleteAsync(MANIFEST_KEY);
    await gmDeleteAsync(PHOTO_DONE_CODES_KEY);
    await gmSetAsync(VISITS_INJECTED_BUNDLE_KEY, '');
    await gmSetAsync(FAVS_SYNCED_BUNDLE_KEY, '');
    await gmSetAsync(PHOTO_UPLOADED_KEY, []);
    await gmSetAsync(PHOTO_FAILED_KEY, []);
    await cleanupOldPhotos(new Set());
  }

  function getQueuedPhotosSummary() {
    var manifest = loadManifestSync();
    if (!manifest || !manifest.photosByCode) {
      return { totalPhotos: 0, cacheCodes: [] };
    }
    var doneCodes = loadDonePhotoCodesSync();
    var cacheCodes = [];
    var totalPhotos = 0;
    Object.keys(manifest.photosByCode).forEach(function (gc) {
      var list = manifest.photosByCode[gc];
      if (!Array.isArray(list) || list.length === 0) return;
      if (doneCodes.has(gc.toUpperCase())) return;
      cacheCodes.push(gc.toUpperCase());
      totalPhotos += list.length;
    });
    return { totalPhotos: totalPhotos, cacheCodes: cacheCodes };
  }

  async function getPhotosForCache(gcCode) {
    if (!gcCode) return [];
    var manifest = await loadManifestAsync();
    if (!manifest || !manifest.photosByCode) return [];
    var items = manifest.photosByCode[gcCode.toUpperCase()] || [];
    var result = [];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var raw = await gmGetAsync(item.storageKey, '');
      var stored = safeParse(raw);
      if (!stored || !stored.base64) continue;
      result.push({
        id: item.id,
        code: item.code,
        fileName: item.fileName || stored.fileName || 'photo.jpg',
        caption: item.caption || '',
        file: base64ToFile(
          stored.base64,
          item.fileName || stored.fileName,
          item.mimeType || stored.mimeType
        )
      });
    }
    return result;
  }

  function findVisitsFileInput() {
    // Na https://www.geocaching.com/account/drafts Backbone renderuje ukryty:
    // <input type="file" class="csv-upload visuallyhidden" accept=".txt" name="csvUpload" id="fileUpload" multiple>
    var direct = document.querySelector(
      'input#fileUpload[type="file"], input.csv-upload[type="file"], input[name="csvUpload"][type="file"]'
    );
    if (direct) return direct;

    var inputs = Array.prototype.slice.call(document.querySelectorAll('input[type="file"]'));
    return (
      inputs.find(function (i) {
        return /txt|csv|field|visit|draft|upload/i.test(
          (i.accept || '') + ' ' + (i.id || '') + ' ' + (i.name || '') + ' ' + (i.className || '')
        );
      }) ||
      inputs.find(function (i) {
        return (i.accept || '').toLowerCase().indexOf('image') === -1;
      }) ||
      null
    );
  }

  async function waitForVisitsFileInput(timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 10000);
    while (Date.now() < deadline) {
      var input = findVisitsFileInput();
      var draftList = document.querySelector('#draftList');
      if (input && draftList) {
        return input;
      }
      await sleep(250);
    }
    return findVisitsFileInput();
  }

  function getAlertContainerText() {
    var container = document.getElementById('alertContainer');
    if (!container) return '';
    return (container.innerText || container.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function waitForDraftsUploadFeedback(prevDraftCount, prevAlertText, timeoutMs) {
    return new Promise(function (resolve) {
      var start = Date.now();
      var settled = false;

      function finish(result) {
        if (settled) return;
        settled = true;
        clearInterval(poll);
        observer.disconnect();
        resolve(result);
      }

      function check() {
        if (settled) return;
        var alertText = getAlertContainerText();
        var currentCount = queryAllFirst(SELECTORS.draftItem).length;
        var elapsed = Date.now() - start;

        var hasNewAlert = Boolean(alertText) && alertText !== prevAlertText;
        var addedDrafts = currentCount > prevDraftCount ? (currentCount - prevDraftCount) : 0;

        if (hasNewAlert || (addedDrafts > 0 && elapsed > 600)) {
          finish({ alertText: alertText, addedDrafts: addedDrafts, timedOut: false });
          return;
        }
        if (elapsed >= (timeoutMs || 9000)) {
          finish({ alertText: alertText, addedDrafts: addedDrafts, timedOut: true });
        }
      }

      var hub = document.getElementById('draftsHub') || document.body;
      var observer = new MutationObserver(check);
      if (hub) {
        observer.observe(hub, { childList: true, subtree: true, characterData: true });
      }
      var poll = setInterval(check, 250);
    });
  }

  function findPhotoFileInput() {
    var inputs = Array.prototype.slice.call(document.querySelectorAll('input[type="file"]'));
    return (
      inputs.find(function (i) {
        return (i.accept || '').toLowerCase().indexOf('image') !== -1;
      }) ||
      inputs.find(function (i) {
        return /image|photo|upload|gallery|media/i.test(
          (i.id || '') + ' ' + (i.name || '') + ' ' + (i.className || '')
        );
      }) ||
      null
    );
  }

  async function findOrRevealPhotoFileInput() {
    var existing = findPhotoFileInput();
    if (existing) return existing;

    // Jesli pole zdjec jest ukryte za przyciskiem "Add images" / "Dodaj zdjecia", kliknij go
    var buttons = Array.prototype.slice.call(document.querySelectorAll('button, label, [role="button"]'));
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      var txt = ((b.textContent || '') + ' ' + (b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('data-event-label') || '')).toLowerCase();
      if (/add image|add photo|upload image|upload photo|dodaj zdj|images/i.test(txt) && b.offsetParent !== null) {
        try {
          b.click();
        } catch (e) {
          // ignore
        }
        break;
      }
    }

    for (var attempt = 0; attempt < 10; attempt++) {
      await sleep(250);
      var found = findPhotoFileInput();
      if (found) return found;
    }
    return null;
  }

  function countRenderedPhotoCards() {
    return document.querySelectorAll(
      '[data-testid*="image" i] img, [class*="image-preview" i], [class*="photo-item" i], [class*="uploaded-image" i], [class*="image-card" i], [class*="ImageUpload" i] img, .gc-image-gallery img, .log-images img, form img[src^="blob:"], form img[src*="img.geocaching.com"]'
    ).length;
  }

  function hasActiveUploadSpinner() {
    var spinners = document.querySelectorAll(
      '[aria-busy="true"], [role="progressbar"], .loading, .spinner, [class*="uploading" i], [class*="progress-bar" i], [class*="Spinner"]'
    );
    for (var i = 0; i < spinners.length; i++) {
      var el = spinners[i];
      var style = window.getComputedStyle(el);
      if (style.display !== 'none' && style.visibility !== 'hidden' && el.offsetParent !== null) {
        return true;
      }
    }
    return false;
  }

  function waitForPhotoUploadSlot(prevCardCount, timeoutMs) {
    return new Promise(function (resolve) {
      var start = Date.now();
      var sawBusy = hasActiveUploadSpinner();
      var settled = false;

      function check() {
        if (settled) return;
        var currentCards = countRenderedPhotoCards();
        var postBtn = queryFirst(SELECTORS.postButton);
        var postBusy = Boolean(postBtn && !isButtonReady(postBtn));
        var busy = hasActiveUploadSpinner() || postBusy;
        if (busy) sawBusy = true;

        var elapsed = Date.now() - start;
        var cardAdded = currentCards > prevCardCount;

        if ((cardAdded && !busy && elapsed > 450) || (sawBusy && !busy && elapsed > 1400) || elapsed > timeoutMs) {
          settled = true;
          observer.disconnect();
          clearInterval(poll);
          resolve({ timedOut: elapsed > timeoutMs, cardAdded: cardAdded });
        }
      }

      var observer = new MutationObserver(check);
      observer.observe(document.body, { childList: true, subtree: true, attributes: true });
      var poll = setInterval(check, 350);
    });
  }

  function tryFillLastCaption(caption) {
    if (!caption) return false;
    var candidates = Array.prototype.slice.call(
      document.querySelectorAll(
        'input[placeholder*="caption" i], input[placeholder*="description" i], input[placeholder*="opis" i], input[placeholder*="tytul" i], input[placeholder*="tytuł" i], input[name*="caption" i], input[name*="description" i], textarea[name*="description" i], textarea[placeholder*="opis" i]'
      )
    ).filter(function (el) {
      return el.offsetParent !== null && !el.disabled;
    });

    if (candidates.length === 0) return false;
    var target = candidates[candidates.length - 1];
    if (!target.value) {
      setInputTextValue(target, caption);
      return true;
    }
    return false;
  }

  async function injectVisitsFile() {
    var manifest = await loadManifestAsync();
    if (!manifest || !manifest.visitsText) {
      return { ok: false, reason: 'Brak oczekujacej paczki z GeoDraft Studio.' };
    }
    var input = await waitForVisitsFileInput(5000);
    if (!input) {
      return { ok: false, reason: 'Nie znaleziono pola input#fileUpload na stronie draftow.' };
    }

    var prevDraftCount = queryAllFirst(SELECTORS.draftItem).length;
    var prevAlertText = getAlertContainerText();

    var file = createTextFile(manifest.visitsText, manifest.fileName || 'geocache_visits.txt');
    setInputFiles(input, [file]);

    if (manifest.bundleId) {
      await gmSetAsync(VISITS_INJECTED_BUNDLE_KEY, manifest.bundleId);
    }

    // Geocaching.com na /account/drafts automatycznie wysyla plik AJAX-em po zdarzeniu change na #fileUpload
    var feedback = await waitForDraftsUploadFeedback(prevDraftCount, prevAlertText, 9000);

    return {
      ok: true,
      fileName: file.name,
      draftCount: manifest.draftCount,
      alertText: feedback.alertText,
      addedDrafts: feedback.addedDrafts,
      timedOut: feedback.timedOut
    };
  }

  function recordPhotoUploaded(gcCode, count) {
    var list = GM_getValue(PHOTO_UPLOADED_KEY, []);
    list.push({ gc: gcCode, count: count, at: new Date().toISOString() });
    GM_setValue(PHOTO_UPLOADED_KEY, list);
  }

  function recordPhotoFailure(gcCode, reason) {
    var failed = GM_getValue(PHOTO_FAILED_KEY, []);
    failed.push({
      gc: gcCode,
      url: location.href,
      reason: reason,
      at: new Date().toISOString()
    });
    GM_setValue(PHOTO_FAILED_KEY, failed);
    console.warn('[GC Drafts Auto] Photo upload failed for ' + gcCode + ':', reason);
  }

  async function uploadPhotosForCache(gcCode, onStatus) {
    var code = (gcCode || getCurrentComposeGcCode() || '').toUpperCase();
    if (!code) return { uploaded: 0, total: 0, error: 'Nie wykryto kodu GC na stronie.' };

    var photos = await getPhotosForCache(code);
    if (photos.length === 0) return { uploaded: 0, total: 0 };

    var input = await findOrRevealPhotoFileInput();
    if (!input) {
      return {
        uploaded: 0,
        total: photos.length,
        error: 'Nie znaleziono pola dodawania zdjec na formularzu logu.'
      };
    }

    var uploaded = 0;
    for (var i = 0; i < photos.length; i++) {
      var photo = photos[i];
      if (onStatus) {
        onStatus('Wysylanie zdjecia ' + (i + 1) + '/' + photos.length + ': ' + photo.fileName + '…');
      }
      console.log('[GC Drafts Auto] Uploading photo ' + (i + 1) + '/' + photos.length + ' for ' + code + ': ' + photo.fileName);

      var prevCount = countRenderedPhotoCards();
      setInputFiles(input, [photo.file]);
      await sleep(350);

      var slotRes = await waitForPhotoUploadSlot(prevCount, TIMING.photoSlotTimeoutMs);
      if (slotRes.timedOut) {
        console.warn('[GC Drafts Auto] Photo upload slot timed out for ' + photo.fileName);
      }

      if (photo.caption) {
        await sleep(250);
        tryFillLastCaption(photo.caption);
      }

      uploaded += 1;
      await randomSleep(TIMING.afterPhotoUpload);
    }

    markPhotoCodeDone(code);
    if (onStatus) {
      onStatus('Zaladowano ' + uploaded + '/' + photos.length + ' zdjec dla ' + code + '.');
    }
    return { uploaded: uploaded, total: photos.length };
  }

  async function tryUploadQueuedPhotos(gcCode) {
    if (!gcCode) return;
    var code = gcCode.toUpperCase();
    var doneCodes = loadDonePhotoCodesSync();
    if (doneCodes.has(code)) return;

    var photos = await getPhotosForCache(code);
    if (photos.length === 0) return;

    try {
      await waitForStableEnabledButton(SELECTORS.postButton, TIMING.buttonTimeoutMs, 300);
    } catch (e) {
      // jesli formularz sie nie zaladowal, dalsza logika obsluzy blad
    }

    var res = await uploadPhotosForCache(code);
    if (res.error) {
      recordPhotoFailure(code, res.error);
    } else if (res.uploaded > 0) {
      recordPhotoUploaded(code, res.uploaded);
    }
  }

  // --- POMOCNIKI FAV ---

  function parseGcCodes(raw) {
    if (!raw || typeof raw !== 'string') return [];
    var matches = raw.toUpperCase().match(/\bGC[A-Z0-9]{1,8}\b/g) || [];
    return Array.from(new Set(matches));
  }

  function getFavList() {
    if (Array.isArray(activeFavsCache)) return activeFavsCache;
    var list = GM_getValue(FAVS_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function clearFavData() {
    activeFavsCache = [];
    GM_setValue(FAVS_KEY, []);
    GM_setValue(FAV_AWARDED_KEY, []);
    GM_setValue(FAV_FAILED_KEY, []);
  }

  function extractGcFromUrl(urlStr) {
    if (!urlStr) return null;
    var match = String(urlStr).match(/\/(?:live\/)?geocache\/(GC[A-Z0-9]{1,8})\b/i);
    if (match) return match[1].toUpperCase();
    try {
      var u = new URL(urlStr, window.location.origin);
      var param = u.searchParams.get('gc');
      if (param && /^GC[A-Z0-9]{1,8}$/i.test(param.trim())) {
        return param.trim().toUpperCase();
      }
    } catch (e) {
      // ignore
    }
    var coordMatch = String(urlStr).match(/coord\.info\/(GC[A-Z0-9]{1,8})\b/i);
    return coordMatch ? coordMatch[1].toUpperCase() : null;
  }

  function getCurrentComposeGcCode() {
    var fromUrl = extractGcFromUrl(location.href);
    if (fromUrl) return fromUrl;
    var link = document.querySelector('a.geocache-link[href*="/geocache/"], a[href*="coord.info/GC"]');
    if (link) return extractGcFromUrl(link.href);
    return null;
  }

  function isFavSelected(btn) {
    if (!btn) return false;
    var useEl = btn.querySelector('svg use');
    var href = useEl ? (useEl.getAttribute('href') || useEl.getAttribute('xlink:href') || '') : '';
    if (href) {
      return href.indexOf('heart_open') === -1 && href.indexOf('heart') !== -1;
    }
    if (btn.getAttribute('aria-pressed') === 'true') return true;
    var label = (btn.getAttribute('data-event-label') || '').toLowerCase();
    if (label.indexOf('remove') !== -1) return true;
    return false;
  }

  function recordFavAwarded(gcCode) {
    var awarded = GM_getValue(FAV_AWARDED_KEY, []);
    if (awarded.indexOf(gcCode) === -1) {
      awarded.push(gcCode);
      GM_setValue(FAV_AWARDED_KEY, awarded);
    }
  }

  function recordFavFailure(gcCode, reason) {
    var failed = GM_getValue(FAV_FAILED_KEY, []);
    failed.push({
      gc: gcCode,
      url: location.href,
      reason: reason,
      at: new Date().toISOString()
    });
    GM_setValue(FAV_FAILED_KEY, failed);
    console.warn('[GC Drafts Auto] Fav failed for ' + gcCode + ':', reason);
  }

  function waitForFavSelectedState(timeoutMs) {
    return new Promise(function (resolve) {
      var started = Date.now();
      function check() {
        var btn = queryFirst(SELECTORS.favButton);
        if (isFavSelected(btn)) {
          resolve(true);
          return;
        }
        if (Date.now() - started >= timeoutMs) {
          resolve(false);
          return;
        }
        setTimeout(check, 150);
      }
      check();
    });
  }

  async function tryAwardFavoritePoint(gcCode) {
    var favs = getFavList();
    if (!gcCode || favs.indexOf(gcCode) === -1) return;

    try {
      await waitForStableEnabledButton(SELECTORS.postButton, TIMING.buttonTimeoutMs, 300);
    } catch (e) {
      // Jesli formularz sie nie zaladowal, submitWithRetry obsluzy blad
    }

    var favBtn = queryFirst(SELECTORS.favButton);
    if (!favBtn) {
      recordFavFailure(
        gcCode,
        'Brak przycisku Favorite Point (np. inny typ logu, wlasny kesz lub Fav juz przyznany)'
      );
      return;
    }

    if (isFavSelected(favBtn)) {
      console.log('[GC Drafts Auto] Favorite Point already selected for ' + gcCode);
      recordFavAwarded(gcCode);
      return;
    }

    if (!isButtonReady(favBtn)) {
      recordFavFailure(
        gcCode,
        'Przycisk Favorite Point nieaktywny (brak dostepnych punktow ulubionych)'
      );
      return;
    }

    console.log('[GC Drafts Auto] Clicking Favorite Point for ' + gcCode + '...');
    favBtn.click();

    var confirmed = await waitForFavSelectedState(TIMING.favConfirmTimeoutMs);
    if (confirmed) {
      console.log('[GC Drafts Auto] Favorite Point awarded for ' + gcCode);
      recordFavAwarded(gcCode);
      await randomSleep(TIMING.afterFavClick);
    } else {
      recordFavFailure(
        gcCode,
        'Kliknieto Favorite Point, ale strona nie potwierdzila zaznaczenia'
      );
    }
  }

  function buildQueueSummaryMessage(headerText, options) {
    var opts = options || {};
    var favs = getFavList();
    var awarded = GM_getValue(FAV_AWARDED_KEY, []);
    var favFailed = GM_getValue(FAV_FAILED_KEY, []);
    var photoUploaded = GM_getValue(PHOTO_UPLOADED_KEY, []);
    var photoFailed = GM_getValue(PHOTO_FAILED_KEY, []);
    var remainingQueue = GM_getValue(QUEUE_KEY, []);

    var lines = [headerText];

    if (favs.length > 0 || awarded.length > 0 || favFailed.length > 0) {
      lines.push('');
      lines.push('--- Podsumowanie Favow ---');
      lines.push('Przyznano Fav: ' + awarded.length);

      if (favFailed.length > 0) {
        lines.push('Nie udalo sie przyznac Fav (' + favFailed.length + '):');
        favFailed.forEach(function (item) {
          lines.push('• ' + item.gc + ' — ' + item.reason);
        });
        console.warn('[GC Drafts Auto] Lista nieudanych Favow:', favFailed);
      }

      if (opts.includePending && remainingQueue.length > 0 && favs.length > 0) {
        var pendingFavs = [];
        remainingQueue.forEach(function (url) {
          var gc = extractGcFromUrl(url);
          if (gc && favs.indexOf(gc) !== -1 && awarded.indexOf(gc) === -1 && pendingFavs.indexOf(gc) === -1) {
            pendingFavs.push(gc);
          }
        });
        if (pendingFavs.length > 0) {
          lines.push('Nieprzetworzone Favy w zatrzymanej kolejce (' + pendingFavs.length + '): ' + pendingFavs.join(', '));
        }
      }
    }

    if (photoUploaded.length > 0 || photoFailed.length > 0) {
      var totalUploadedPhotos = photoUploaded.reduce(function (acc, item) {
        return acc + (item.count || 0);
      }, 0);
      lines.push('');
      lines.push('--- Podsumowanie zdjec ---');
      lines.push('Wgrano zdjec: ' + totalUploadedPhotos + ' (keszy: ' + photoUploaded.length + ')');
      if (photoFailed.length > 0) {
        lines.push('Bledy zdjec (' + photoFailed.length + '):');
        photoFailed.forEach(function (item) {
          lines.push('• ' + item.gc + ' — ' + item.reason);
        });
        console.warn('[GC Drafts Auto] Lista nieudanych zdjec:', photoFailed);
      }
    }

    return lines.join('\n');
  }

  function stopQueue(reason) {
    GM_setValue(ACTIVE_KEY, false);
    var floating = document.getElementById('gc-stop-queue-btn');
    if (floating) floating.remove();
    if (reason) console.warn('[GC Drafts Auto] Stopped:', reason);
  }

  async function finishQueueAndCleanup(headerText) {
    var summary = buildQueueSummaryMessage(headerText);
    stopQueue();
    GM_setValue(QUEUE_KEY, []);
    clearFavData();
    await clearBridgeBundle();
    alert(summary);
  }

  // --- STYLE ---

  function injectStyles() {
    if (document.getElementById('gc-drafts-auto-style')) return;
    var style = document.createElement('style');
    style.id = 'gc-drafts-auto-style';
    style.textContent = [
      '.challenge-checker-link { margin-right: 3rem; display: inline-flex; flex-direction: column; align-items: center; justify-content: center; text-decoration: none; }',
      '.challenge-checker-link .icon { display: block; }',
      '.challenge-checker-link .pgc-label { font-size: 9px; line-height: 1; margin-top: 2px; }',

      '#gc-auto-toolbar {',
      '  display: flex !important;',
      '  flex-wrap: wrap !important;',
      '  align-items: center !important;',
      '  gap: 10px !important;',
      '  margin: 12px 0 14px 0 !important;',
      '  padding: 10px 12px !important;',
      '  background: #f8fafc !important;',
      '  border: 1px solid #d5dce4 !important;',
      '  border-radius: 6px !important;',
      '  box-sizing: border-box !important;',
      '}',

      '#gc-auto-toolbar .gc-auto-btn {',
      '  display: inline-flex !important;',
      '  align-items: center !important;',
      '  justify-content: center !important;',
      '  gap: 6px !important;',
      '  height: 36px !important;',
      '  padding: 0 14px !important;',
      '  border-radius: 5px !important;',
      '  border: 1px solid transparent !important;',
      '  font-family: inherit !important;',
      '  font-size: 13px !important;',
      '  font-weight: 600 !important;',
      '  line-height: 1 !important;',
      '  text-decoration: none !important;',
      '  cursor: pointer !important;',
      '  white-space: nowrap !important;',
      '  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08) !important;',
      '  transition: background-color 0.15s ease, border-color 0.15s ease, transform 0.08s ease !important;',
      '}',
      '#gc-auto-toolbar .gc-auto-btn:active:not(:disabled) { transform: translateY(1px) !important; }',
      '#gc-auto-toolbar .gc-auto-btn:disabled { opacity: 0.55 !important; cursor: not-allowed !important; }',

      '#gc-auto-toolbar .gc-auto-btn-utility {',
      '  background: #334155 !important;',
      '  border-color: #1e293b !important;',
      '  color: #ffffff !important;',
      '}',
      '#gc-auto-toolbar .gc-auto-btn-utility:hover:not(:disabled) {',
      '  background: #1e293b !important;',
      '}',

      '#gc-auto-toolbar .gc-auto-btn-fav {',
      '  background: #e0f2fe !important;',
      '  border-color: #0284c7 !important;',
      '  color: #0369a1 !important;',
      '}',
      '#gc-auto-toolbar .gc-auto-btn-fav:hover:not(:disabled) {',
      '  background: #bae6fd !important;',
      '}',
      '#gc-auto-toolbar .gc-auto-btn-fav.has-favs {',
      '  background: #0284c7 !important;',
      '  border-color: #0369a1 !important;',
      '  color: #ffffff !important;',
      '}',
      '#gc-auto-toolbar .gc-auto-btn-fav.has-favs:hover:not(:disabled) {',
      '  background: #0369a1 !important;',
      '}',

      '#gc-auto-toolbar .gc-auto-btn-photos {',
      '  background: #ecfdf5 !important;',
      '  border-color: #059669 !important;',
      '  color: #065f46 !important;',
      '}',
      '#gc-auto-toolbar .gc-auto-btn-photos:hover:not(:disabled) {',
      '  background: #d1fae5 !important;',
      '}',
      '#gc-auto-toolbar .gc-auto-btn-photos.has-photos {',
      '  background: #3D6B59 !important;',
      '  border-color: #2f5546 !important;',
      '  color: #ffffff !important;',
      '}',
      '#gc-auto-toolbar .gc-auto-btn-photos.has-photos:hover:not(:disabled) {',
      '  background: #2f5546 !important;',
      '}',

      '#gc-auto-toolbar .gc-auto-btn-primary {',
      '  background: #d97706 !important;',
      '  border-color: #b45309 !important;',
      '  color: #ffffff !important;',
      '}',
      '#gc-auto-toolbar .gc-auto-btn-primary:hover:not(:disabled) {',
      '  background: #b45309 !important;',
      '}',

      '#gc-auto-toolbar.gc-auto-floating {',
      '  position: fixed !important;',
      '  bottom: 16px !important;',
      '  left: 16px !important;',
      '  z-index: 99999 !important;',
      '  margin: 0 !important;',
      '  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.2) !important;',
      '}',

      '#gc-bridge-upload-banner {',
      '  width: 100% !important;',
      '  box-sizing: border-box !important;',
      '  margin: 12px 0 12px 0 !important;',
      '  padding: 12px 14px !important;',
      '  background: #f0fdf4 !important;',
      '  border: 1px solid #86efac !important;',
      '  border-radius: 8px !important;',
      '  color: #14532d !important;',
      '  font-family: system-ui, -apple-system, sans-serif !important;',
      '  font-size: 13px !important;',
      '  display: flex !important;',
      '  flex-wrap: wrap !important;',
      '  align-items: center !important;',
      '  justify-content: space-between !important;',
      '  gap: 10px !important;',
      '}',
      '#gc-bridge-upload-banner button {',
      '  height: 34px !important;',
      '  padding: 0 12px !important;',
      '  border-radius: 6px !important;',
      '  border: 1px solid #2f5546 !important;',
      '  background: #3D6B59 !important;',
      '  color: #ffffff !important;',
      '  font-size: 12px !important;',
      '  font-weight: 600 !important;',
      '  cursor: pointer !important;',
      '}',
      '#gc-bridge-upload-banner button.gc-bridge-clear-btn {',
      '  background: transparent !important;',
      '  border-color: #fca5a5 !important;',
      '  color: #991b1b !important;',
      '}'
    ].join('\n');
    document.head.appendChild(style);
  }

  // --- SEKCJA 1: PGC CHECKER ---

  function isChallengeCache(titleEl) {
    if (!titleEl) return false;
    return (titleEl.textContent || '').toLowerCase().indexOf('challenge') !== -1;
  }

  function getGcCodeFromDraftItem(itemEl) {
    if (!itemEl) return null;
    var attrCode = itemEl.getAttribute('code');
    if (attrCode && /^GC[A-Z0-9]{1,8}$/i.test(attrCode.trim())) {
      return attrCode.trim().toUpperCase();
    }
    var composeLink = queryFirst(SELECTORS.composeLink, itemEl);
    if (composeLink) {
      var fromCompose = extractGcFromUrl(composeLink.href);
      if (fromCompose) return fromCompose;
    }
    var anyLink = itemEl.querySelector('a[href*="coord.info/GC"], a[href*="/geocache/GC"]');
    return anyLink ? extractGcFromUrl(anyLink.href) : null;
  }

  function addCheckerButtonToDraftItem(itemEl) {
    if (!itemEl || itemEl.dataset.challengeCheckerProcessed === '1') return;

    var titleEl = queryFirst(SELECTORS.draftTitle, itemEl);
    if (!titleEl) return;

    itemEl.dataset.challengeCheckerProcessed = '1';
    if (!isChallengeCache(titleEl)) return;

    var gcCode = getGcCodeFromDraftItem(itemEl);
    if (!gcCode) return;

    var actions = queryFirst(SELECTORS.draftItemActions, itemEl);
    if (!actions || actions.querySelector('.challenge-checker-link')) return;

    var link = document.createElement('a');
    link.href = CHECKER_BASE + encodeURIComponent(gcCode);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'btn-icon challenge-checker-link';
    link.title = 'Project-GC challenge checker';
    link.innerHTML =
      '<svg class="icon" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="10" stroke="currentColor" fill="none" stroke-width="2"></circle>' +
      '<line x1="12" y1="7" x2="12" y2="13" stroke="currentColor" stroke-width="2"></line>' +
      '<circle cx="12" cy="17" r="1.5" fill="currentColor"></circle>' +
      '</svg>' +
      '<span class="pgc-label" aria-hidden="true">PGC</span>' +
      '<span class="visuallyhidden">Challenge checker</span>';

    var deleteBtn = actions.querySelector('.js-delete, button[title="Delete"]');
    if (deleteBtn) {
      actions.insertBefore(link, deleteBtn);
    } else {
      actions.appendChild(link);
    }
  }

  function scanAllDrafts() {
    queryAllFirst(SELECTORS.draftItem).forEach(addCheckerButtonToDraftItem);
  }

  // --- SEKCJA 2: AUTO SCROLL + KOLEJKA LOGOWANIA ---

  function waitForWindowLoad() {
    if (document.readyState === 'complete') return Promise.resolve();
    return new Promise(function (resolve) {
      window.addEventListener('load', function () {
        resolve();
      }, { once: true });
    });
  }

  function isButtonReady(el) {
    return Boolean(el && !el.disabled && el.getAttribute('aria-disabled') !== 'true');
  }

  function waitForStableEnabledButton(selectors, timeoutMs, stableMs) {
    var selectorList = Array.isArray(selectors) ? selectors : [selectors];
    return new Promise(function (resolve, reject) {
      var stableTimer = null;
      var lastCandidate = null;

      function cleanup() {
        obs.disconnect();
        clearTimeout(timeoutTimer);
        clearTimeout(stableTimer);
      }

      function checkState() {
        var el = queryFirst(selectorList);
        if (isButtonReady(el)) {
          if (el !== lastCandidate) {
            lastCandidate = el;
            clearTimeout(stableTimer);
            stableTimer = setTimeout(function () {
              var stillReady = queryFirst(selectorList);
              if (isButtonReady(stillReady)) {
                cleanup();
                resolve(stillReady);
              }
            }, stableMs);
          }
        } else {
          lastCandidate = null;
          clearTimeout(stableTimer);
        }
      }

      checkState();

      var obs = new MutationObserver(checkState);
      obs.observe(document.body || document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['disabled', 'aria-disabled', 'class']
      });

      var timeoutTimer = setTimeout(function () {
        cleanup();
        reject(new Error('Button not found or disabled: ' + selectorList[0]));
      }, timeoutMs);
    });
  }

  function hasPostedBannerNow() {
    var bodyText = document.body ? document.body.innerText : '';
    return bodyText.indexOf('Your log has been posted') !== -1;
  }

  function waitForPostOutcome(successSelectors, errorSelectors, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var settled = false;

      function finish(fn, value) {
        if (settled) return;
        settled = true;
        obs.disconnect();
        clearTimeout(timer);
        fn(value);
      }

      function checkNow() {
        if (hasPostedBannerNow()) {
          finish(resolve, 'posted-banner');
          return true;
        }
        if (location.pathname.indexOf('/compose') === -1 && location.pathname.indexOf('/geocache/') !== -1) {
          finish(resolve, 'redirected-to-cache');
          return true;
        }
        if (successSelectors && queryFirst(successSelectors)) {
          finish(resolve, 'success-toast');
          return true;
        }
        if (errorSelectors && queryFirst(errorSelectors)) {
          finish(reject, new Error('Error banner appeared after POST'));
          return true;
        }
        return false;
      }

      if (checkNow()) return;

      var obs = new MutationObserver(checkNow);
      obs.observe(document.body, { childList: true, subtree: true, characterData: true });

      var timer = setTimeout(function () {
        if (checkNow()) return;
        finish(reject, new Error('No success confirmation after POST'));
      }, timeoutMs);
    });
  }

  function getDraftUrlsFromList() {
    var items = queryAllFirst(SELECTORS.draftItem);
    var urls = [];
    for (var i = 0; i < items.length; i++) {
      var link = queryFirst(SELECTORS.composeLink, items[i]);
      if (link && link.href) urls.push(link.href);
    }
    if (!urls.length) {
      queryAllFirst(SELECTORS.composeLink).forEach(function (a) {
        if (a && a.href) urls.push(a.href);
      });
    }
    return Array.from(new Set(urls));
  }

  async function scrollAllDraftsIntoView(onProgress, options) {
    var opts = options || {};
    var stableChecksNeeded = opts.stableChecksNeeded || 2;
    var maxSteps = opts.maxSteps || 60;

    if (document.documentElement.scrollHeight <= window.innerHeight + 20) {
      scanAllDrafts();
      return getDraftUrlsFromList();
    }

    var lastCount = queryAllFirst(SELECTORS.draftItem).length;
    var lastHeight = document.documentElement.scrollHeight;
    var unchangedChecks = 0;

    for (var step = 1; step <= maxSteps; step++) {
      var prevScrollTop = window.scrollY;
      window.scrollTo({
        top: document.documentElement.scrollHeight,
        behavior: 'instant'
      });

      if (onProgress) {
        onProgress(queryAllFirst(SELECTORS.draftItem).length, step);
      }

      await randomSleep(TIMING.scrollStep);

      var currentCount = queryAllFirst(SELECTORS.draftItem).length;
      var currentHeight = document.documentElement.scrollHeight;
      var moved = Math.abs(window.scrollY - prevScrollTop) > 5;

      if (currentCount > lastCount || currentHeight > lastHeight) {
        lastCount = currentCount;
        lastHeight = currentHeight;
        unchangedChecks = 0;
      } else {
        unchangedChecks++;
        if (!moved && unchangedChecks >= stableChecksNeeded) {
          break;
        }
        if (unchangedChecks >= stableChecksNeeded + 1) {
          break;
        }
      }
    }

    window.scrollTo({ top: 0, behavior: 'instant' });
    scanAllDrafts();
    return getDraftUrlsFromList();
  }

  async function submitWithRetry(postButtonSelectors, successSelectors, errorSelectors, maxRetries) {
    var lastError = null;

    for (var attempt = 1; attempt <= maxRetries; attempt++) {
      if (hasPostedBannerNow()) {
        console.log('[GC Drafts Auto] Log already posted.');
        return;
      }

      console.log('[GC Drafts Auto] Waiting for Post button (attempt ' + attempt + '/' + maxRetries + ')...');
      var btn = await waitForStableEnabledButton(postButtonSelectors, TIMING.buttonTimeoutMs, 600);

      var staleError = errorSelectors ? queryFirst(errorSelectors) : null;
      if (staleError) {
        staleError.remove();
        await randomSleep([200, 450]);
      }

      await randomSleep(TIMING.beforeClick);
      console.log('[GC Drafts Auto] Clicking Post...');
      btn.click();

      try {
        await waitForPostOutcome(successSelectors, errorSelectors, TIMING.outcomeTimeoutMs);
        console.log('[GC Drafts Auto] Log posted.');
        return;
      } catch (err) {
        if (hasPostedBannerNow()) {
          console.log('[GC Drafts Auto] Log posted (detected after timeout check).');
          return;
        }
        lastError = err;
        console.warn('[GC Drafts Auto] Attempt ' + attempt + '/' + maxRetries + ' failed:', err.message);

        if (attempt < maxRetries) {
          var backoff = TIMING.retryBaseMs * attempt + randInt(TIMING.retryJitter[0], TIMING.retryJitter[1]);
          await sleep(backoff);
        }
      }
    }

    throw lastError || new Error('POST failed after retries');
  }

  async function advanceQueueToNext() {
    var remaining = GM_getValue(QUEUE_KEY, []).slice(1);
    GM_setValue(QUEUE_KEY, remaining);

    if (remaining.length > 0) {
      location.assign(remaining[0]);
    } else {
      await finishQueueAndCleanup('Wszystkie drafty z kolejki zostaly wyslane. Lista Favow i zdjec zostala wyczyszczona.');
    }
  }

  async function processQueueStep() {
    if (hasRunStep) return;
    hasRunStep = true;

    if (!GM_getValue(ACTIVE_KEY, false)) return;

    var queue = GM_getValue(QUEUE_KEY, []);
    if (!queue.length) {
      await finishQueueAndCleanup('Kolejka draftow zakonczona. Lista Favow i zdjec zostala wyczyszczona.');
      return;
    }

    await waitForWindowLoad();

    if (location.pathname.indexOf('/compose') === -1) {
      await randomSleep(TIMING.afterSuccess);
      await advanceQueueToNext();
      return;
    }

    try {
      console.log('[GC Drafts Auto] Page loaded, waiting before processing...');
      await randomSleep(TIMING.afterPageLoad);

      var gcCode = getCurrentComposeGcCode();

      // Krok 1: Wgraj zdjecia z paczki GeoDraft Studio i poczekaj na zakonczenie uploadu
      await tryUploadQueuedPhotos(gcCode);

      // Krok 2: Przyznaj punkt ulubiony (Fav)
      await tryAwardFavoritePoint(gcCode);

      // Krok 3: Wyslij log
      await submitWithRetry(
        SELECTORS.postButton,
        SELECTORS.successToast,
        SELECTORS.errorBanner,
        MAX_RETRIES
      );

      await randomSleep(TIMING.afterSuccess);
      await advanceQueueToNext();
    } catch (err) {
      var failed = GM_getValue(FAILED_KEY, []);
      failed.push({ url: location.href, error: err.message, at: new Date().toISOString() });
      GM_setValue(FAILED_KEY, failed);

      var summary = buildQueueSummaryMessage(
        'Kolejka zatrzymana na:\n' + location.href + '\n\nPowod: ' + err.message,
        { includePending: true }
      );
      stopQueue(err.message);
      console.error('[GC Drafts Auto] Error on draft:', location.href, err);
      alert(summary);
    }
  }

  function injectStopFloatingButtonIfActive() {
    if (!GM_getValue(ACTIVE_KEY, false) || document.getElementById('gc-stop-queue-btn')) return;

    var stopBtn = document.createElement('button');
    stopBtn.id = 'gc-stop-queue-btn';
    stopBtn.type = 'button';
    stopBtn.textContent = 'Stop queue';
    stopBtn.style.position = 'fixed';
    stopBtn.style.bottom = '16px';
    stopBtn.style.right = '16px';
    stopBtn.style.zIndex = '999999';
    stopBtn.style.padding = '10px 16px';
    stopBtn.style.background = '#b91c1c';
    stopBtn.style.color = '#fff';
    stopBtn.style.border = '1px solid #991b1b';
    stopBtn.style.borderRadius = '6px';
    stopBtn.style.cursor = 'pointer';
    stopBtn.style.fontWeight = '600';
    stopBtn.style.boxShadow = '0 4px 12px rgba(0,0,0,0.25)';

    stopBtn.addEventListener('click', function () {
      var summary = buildQueueSummaryMessage('Kolejka zatrzymana recznie.', { includePending: true });
      stopQueue('Stopped manually');
      alert(summary);
    });

    document.body.appendChild(stopBtn);
  }

  // Reczny przycisk wgrywania zdjec na pojedynczej stronie /compose, gdy kolejka NIE jest aktywna
  async function mountManualComposePhotoButton() {
    if (GM_getValue(ACTIVE_KEY, false)) return;
    if (location.pathname.indexOf('/compose') === -1) return;
    if (document.getElementById('gc-manual-photo-upload-btn')) return;

    var gcCode = getCurrentComposeGcCode();
    if (!gcCode) return;

    var photos = await getPhotosForCache(gcCode);
    if (!photos.length) return;

    var btn = document.createElement('button');
    btn.id = 'gc-manual-photo-upload-btn';
    btn.type = 'button';
    btn.textContent = '📷 Wgraj zdjecia dla ' + gcCode + ' (' + photos.length + ')';
    btn.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:99999;padding:10px 14px;background:#3D6B59;color:#fff;border:1px solid #2f5546;border-radius:8px;font-family:system-ui,sans-serif;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 6px 20px rgba(15,23,42,0.22);';

    btn.addEventListener('click', async function () {
      btn.disabled = true;
      var res = await uploadPhotosForCache(gcCode, function (msg) {
        btn.textContent = msg;
      });
      btn.disabled = false;
      if (res.error) {
        btn.textContent = '⚠ ' + res.error;
      } else {
        btn.textContent = '✓ Wgrano ' + res.uploaded + '/' + res.total + ' zdjec (' + gcCode + ')';
      }
    });

    document.body.appendChild(btn);
  }

  // --- SEKCJA 3: AUTO-UPLOAD PLIKU .TXT I SYNCHRONIZACJA FAVOW NA /account/drafts ---

  async function syncFavsFromManifestIfNeeded(manifest) {
    if (!manifest || !manifest.bundleId) return;
    var syncedBundleId = await gmGetAsync(FAVS_SYNCED_BUNDLE_KEY, '');
    var currentFavs = await gmGetAsync(FAVS_KEY, []);
    var manifestFavs = Array.isArray(manifest.favoriteCodes) ? manifest.favoriteCodes : [];

    if (syncedBundleId !== manifest.bundleId) {
      activeFavsCache = manifestFavs;
      await gmSetAsync(FAVS_KEY, manifestFavs);
      await gmSetAsync(FAVS_SYNCED_BUNDLE_KEY, manifest.bundleId);
      GM_setValue(FAVS_KEY, manifestFavs);
    } else if (Array.isArray(currentFavs)) {
      activeFavsCache = currentFavs;
      GM_setValue(FAVS_KEY, currentFavs);
    }

    updateFavButtonAppearance(document.getElementById('gc-favs-config-btn'));
  }

  function setBridgeBannerStatus(text) {
    bridgeBannerStatusText = text;
    var detailEl = document.getElementById('gc-bridge-upload-detail');
    if (detailEl) {
      detailEl.textContent = text;
    }
  }

  function formatUploadResultMessage(res, manifest) {
    var favCount = Array.isArray(manifest.favoriteCodes) ? manifest.favoriteCodes.length : 0;
    var photoCount = manifest.totalPhotos || 0;
    var suffix = ' (' + favCount + ' Favow · ' + photoCount + ' zdjec w pamieci)';
    if (res.alertText) {
      return 'Geocaching.com: "' + res.alertText + '"' + suffix;
    }
    if (res.addedDrafts > 0) {
      return 'Wgrano ' + res.fileName + ' (+' + res.addedDrafts + ' draftow na liscie)' + suffix;
    }
    return 'Przekazano plik ' + res.fileName + ' (' + res.draftCount + ' wpisow)' + suffix + ' — sprawdz powiadomienie strony.';
  }

  function createBridgeBannerElement(manifest) {
    var banner = document.createElement('div');
    banner.id = 'gc-bridge-upload-banner';

    var info = document.createElement('div');
    var titleEl = document.createElement('strong');
    titleEl.textContent = 'GeoDraft Studio · Paczka gotowa';
    titleEl.style.display = 'block';

    var detailEl = document.createElement('span');
    detailEl.id = 'gc-bridge-upload-detail';
    detailEl.style.fontSize = '12px';

    var favCount = Array.isArray(manifest.favoriteCodes) ? manifest.favoriteCodes.length : 0;
    var photoCount = manifest.totalPhotos || 0;
    detailEl.textContent = bridgeBannerStatusText || (
      (manifest.fileName || 'geocache_visits.txt') +
      ' · ' + manifest.draftCount + ' draftow · ' + favCount + ' Favow · ' + photoCount + ' zdjec'
    );

    info.appendChild(titleEl);
    info.appendChild(detailEl);

    var actions = document.createElement('div');
    actions.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;';

    var injectBtn = document.createElement('button');
    injectBtn.type = 'button';
    injectBtn.textContent = 'Wgraj plik .txt ponownie';
    injectBtn.addEventListener('click', async function () {
      injectBtn.disabled = true;
      setBridgeBannerStatus('Wgrywanie ' + (manifest.fileName || 'geocache_visits.txt') + ' do Geocaching.com…');
      try {
        var res = await injectVisitsFile();
        if (res.ok) {
          setBridgeBannerStatus(formatUploadResultMessage(res, manifest));
        } else {
          setBridgeBannerStatus(res.reason || 'Nie udalo sie wgrac pliku.');
        }
      } finally {
        injectBtn.disabled = false;
      }
    });

    var clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'gc-bridge-clear-btn';
    clearBtn.textContent = 'Wyczysc paczke';
    clearBtn.addEventListener('click', async function () {
      bridgeBannerDismissed = true;
      await clearBridgeBundle();
      var el = document.getElementById('gc-bridge-upload-banner');
      if (el) el.remove();
      updatePhotosButtonAppearance(document.getElementById('gc-photos-status-btn'));
    });

    actions.appendChild(injectBtn);
    actions.appendChild(clearBtn);
    banner.appendChild(info);
    banner.appendChild(actions);
    return banner;
  }

  function placeBridgeBanner(banner) {
    var toolbar = document.getElementById('gc-auto-toolbar');
    if (toolbar && toolbar.parentNode && !toolbar.classList.contains('gc-auto-floating')) {
      if (banner.parentNode !== toolbar.parentNode || banner.nextElementSibling !== toolbar) {
        toolbar.parentNode.insertBefore(banner, toolbar);
      }
      return true;
    }

    var actionsBar = queryFirst(SELECTORS.draftActionsBar);
    if (actionsBar && actionsBar.parentNode) {
      if (banner.parentNode !== actionsBar.parentNode || actionsBar.nextElementSibling !== banner) {
        actionsBar.parentNode.insertBefore(banner, actionsBar.nextSibling);
      }
      return true;
    }

    var draftList = queryFirst(SELECTORS.draftList);
    if (draftList && draftList.parentNode) {
      if (banner.parentNode !== draftList.parentNode || banner.nextElementSibling !== draftList) {
        draftList.parentNode.insertBefore(banner, draftList);
      }
      return true;
    }

    var hub = document.getElementById('draftsHub');
    if (hub) {
      if (banner.parentNode !== hub) {
        hub.appendChild(banner);
      }
      return true;
    }

    return false;
  }

  function ensureBridgeBannerMounted() {
    if (!isDraftsPage() || bridgeBannerDismissed) return;
    var manifest = loadManifestSync();
    if (!manifest || !manifest.visitsText) {
      var stale = document.getElementById('gc-bridge-upload-banner');
      if (stale) stale.remove();
      return;
    }

    var existing = document.getElementById('gc-bridge-upload-banner');
    if (existing && existing.isConnected) {
      if (bridgeBannerStatusText) {
        var detailEl = document.getElementById('gc-bridge-upload-detail');
        if (detailEl && detailEl.textContent !== bridgeBannerStatusText) {
          detailEl.textContent = bridgeBannerStatusText;
        }
      }
      placeBridgeBanner(existing);
      return;
    }

    var banner = createBridgeBannerElement(manifest);
    placeBridgeBanner(banner);
  }

  async function initDraftsUploadBridge() {
    if (!isDraftsPage() || bridgeAutoUploadStarted) return;
    bridgeAutoUploadStarted = true;
    injectStyles();

    var manifest = await loadManifestAsync();
    if (!manifest || !manifest.visitsText) return;

    await syncFavsFromManifestIfNeeded(manifest);
    updatePhotosButtonAppearance(document.getElementById('gc-photos-status-btn'));

    var favCount = Array.isArray(manifest.favoriteCodes) ? manifest.favoriteCodes.length : 0;
    var photoCount = manifest.totalPhotos || 0;
    var injectedBundleId = await gmGetAsync(VISITS_INJECTED_BUNDLE_KEY, '');
    var alreadyInjected = Boolean(manifest.bundleId) && injectedBundleId === manifest.bundleId;

    if (alreadyInjected) {
      setBridgeBannerStatus(
        (manifest.fileName || 'geocache_visits.txt') +
        ' juz przeslany (' + manifest.draftCount + ' draftow · ' + favCount + ' Favow · ' + photoCount + ' zdjec) — gotowe do "Post all in queue".'
      );
      ensureBridgeBannerMounted();
      return;
    }

    setBridgeBannerStatus(
      (manifest.fileName || 'geocache_visits.txt') +
      ' · ' + manifest.draftCount + ' draftow · ' + favCount + ' Favow · ' + photoCount + ' zdjec — oczekiwanie na zaladowanie strony draftow…'
    );
    ensureBridgeBannerMounted();

    // Czekamy az Backbone wyrenderuje #draftsHub z ukrytym input#fileUpload.csv-upload
    var input = await waitForVisitsFileInput(12000);
    if (!input) {
      setBridgeBannerStatus(
        'Nie wykryto pola #fileUpload na stronie — kliknij "Wgraj plik .txt ponownie", gdy lista draftow sie zaladuje.'
      );
      ensureBridgeBannerMounted();
      return;
    }

    // Krotka pauza na zakonczenie podpinania listenerow Backbone po renderze
    await sleep(350);
    setBridgeBannerStatus('Automatyczne wgrywanie ' + (manifest.fileName || 'geocache_visits.txt') + ' do Geocaching.com…');
    ensureBridgeBannerMounted();

    var res = await injectVisitsFile();
    if (res.ok) {
      setBridgeBannerStatus(formatUploadResultMessage(res, manifest));
    } else {
      setBridgeBannerStatus(res.reason || 'Nie udalo sie automatycznie wgrac pliku.');
    }
    ensureBridgeBannerMounted();
  }

  // --- SEKCJA 4: PASEK PRZYCISKOW NA /account/drafts (ODPORNY NA RE-RENDER) ---

  function updateFavButtonAppearance(btn) {
    if (!btn) return;
    var count = getFavList().length;
    btn.textContent = '♥ Favy (' + count + ')';
    if (count > 0) {
      btn.classList.add('has-favs');
    } else {
      btn.classList.remove('has-favs');
    }
  }

  function updatePhotosButtonAppearance(btn) {
    if (!btn) return;
    var summary = getQueuedPhotosSummary();
    btn.textContent = '📷 Zdjecia (' + summary.totalPhotos + ')';
    if (summary.totalPhotos > 0) {
      btn.classList.add('has-photos');
      btn.title = 'Zdjecia z GeoDraft Studio dla: ' + summary.cacheCodes.join(', ');
    } else {
      btn.classList.remove('has-photos');
      btn.title = 'Brak oczekujacych zdjec z GeoDraft Studio';
    }
  }

  function createToolbarElement() {
    var bar = document.createElement('div');
    bar.id = 'gc-auto-toolbar';

    // 1. Scroll & PGC Checker
    var scrollBtn = document.createElement('button');
    scrollBtn.id = 'gc-scroll-and-pgc-btn';
    scrollBtn.type = 'button';
    scrollBtn.className = 'gc-auto-btn gc-auto-btn-utility';
    scrollBtn.textContent = '↓ Scroll & PGC';
    scrollBtn.title = 'Przewin wszystkie drafty i dodaj linki Project-GC Challenge Checker';

    scrollBtn.addEventListener('click', async function () {
      if (isToolbarBusy) return;
      isToolbarBusy = true;
      var originalText = scrollBtn.textContent;
      setToolbarDisabled(true);

      try {
        var urls = await scrollAllDraftsIntoView(function (count, step) {
          scrollBtn.textContent = 'Przewijanie (' + step + ') — ' + count + '…';
        });
        alert('Gotowe: zaladowano ' + urls.length + ' draftow i zaktualizowano linki PGC Checker.');
      } finally {
        isToolbarBusy = false;
        setToolbarDisabled(false);
        scrollBtn.textContent = originalText;
      }
    });

    // 2. Favy (GC Favorite Point)
    var favBtn = document.createElement('button');
    favBtn.id = 'gc-favs-config-btn';
    favBtn.type = 'button';
    favBtn.className = 'gc-auto-btn gc-auto-btn-fav';
    favBtn.title = 'Lista kodow GC do przyznania punktow ulubionych (synchronizowana automatycznie z GeoDraft Studio lub wklejana recznie)';
    updateFavButtonAppearance(favBtn);

    favBtn.addEventListener('click', function () {
      if (isToolbarBusy) return;
      var current = getFavList().join(', ');
      var input = prompt(
        'Kody GC do przyznania punktu ulubionego (Fav) — synchronizowane automatycznie z GeoDraft Studio lub wpisane recznie.\n' +
        'Pozostaw puste, aby wyczyscic liste:',
        current
      );
      if (input === null) return;
      var parsed = parseGcCodes(input);
      activeFavsCache = parsed;
      GM_setValue(FAVS_KEY, parsed);
      gmSetAsync(FAVS_KEY, parsed);
      updateFavButtonAppearance(favBtn);
      alert(
        parsed.length > 0
          ? 'Zapisano ' + parsed.length + ' kodow GC do przyznania Fava:\n' + parsed.join(', ')
          : 'Wyczyszczono liste Favow.'
      );
    });

    // 3. Zdjecia z GeoDraft Studio
    var photosBtn = document.createElement('button');
    photosBtn.id = 'gc-photos-status-btn';
    photosBtn.type = 'button';
    photosBtn.className = 'gc-auto-btn gc-auto-btn-photos';
    updatePhotosButtonAppearance(photosBtn);

    photosBtn.addEventListener('click', async function () {
      if (isToolbarBusy) return;
      var summary = getQueuedPhotosSummary();
      if (summary.totalPhotos === 0) {
        alert(
          'Brak oczekujacych zdjec w pamieci mostka.\n\n' +
          'Aby je przekazac, przypisz zdjecia do draftow w GeoDraft Studio (draft.geopyra.pl) i kliknij "Wyslij wszystko na Geocaching.com" w oknie Eksport.'
        );
        return;
      }
      var shouldClear = confirm(
        'Oczekujace zdjecia z GeoDraft Studio: ' + summary.totalPhotos + ' (dla ' + summary.cacheCodes.length + ' keszy):\n' +
        summary.cacheCodes.join(', ') + '\n\n' +
        'Zdjecia zostana wgrane automatycznie podczas "Post all in queue" (lub recznie na stronie konkretnego draftu).\n\n' +
        'Kliknij OK, aby WYCZYSCIC kolejke zdjec, lub Anuluj, aby ja zachowac.'
      );
      if (shouldClear) {
        await clearBridgeBundle();
        updatePhotosButtonAppearance(photosBtn);
      }
    });

    // 4. Post all in queue
    var postBtn = document.createElement('button');
    postBtn.id = 'gc-post-queue-btn';
    postBtn.type = 'button';
    postBtn.className = 'gc-auto-btn gc-auto-btn-primary';
    postBtn.textContent = '▶ Post all in queue';
    postBtn.title = 'Przewin liste i wyslij wszystkie drafty po kolei (razem ze zdjeciami i Favami)';

    postBtn.addEventListener('click', async function () {
      if (isToolbarBusy) return;
      isToolbarBusy = true;
      var originalText = postBtn.textContent;
      setToolbarDisabled(true);

      try {
        var urls = await scrollAllDraftsIntoView(function (count, step) {
          postBtn.textContent = 'Przewijanie (' + step + ') — ' + count + '…';
        });

        if (!urls.length) {
          alert('Nie znaleziono zadnych draftow do wyslania.');
          return;
        }

        var favs = getFavList();
        var urlGcs = new Set(urls.map(extractGcFromUrl).filter(Boolean));
        var matchedFavs = favs.filter(function (gc) { return urlGcs.has(gc); });
        var missingFavs = favs.filter(function (gc) { return !urlGcs.has(gc); });

        var photoSummary = getQueuedPhotosSummary();
        var matchedPhotoGcs = photoSummary.cacheCodes.filter(function (gc) { return urlGcs.has(gc); });

        var confirmMsg = 'Zaladowano ' + urls.length + ' draftow.';
        if (favs.length > 0) {
          confirmMsg += '\nPunkty ulubione (Fav) dopasowane do kolejki: ' + matchedFavs.length + ' / ' + favs.length + '.';
          if (missingFavs.length > 0) {
            confirmMsg += '\nUwaga — brak na liscie draftow: ' + missingFavs.join(', ');
          }
        }
        if (photoSummary.totalPhotos > 0) {
          confirmMsg += '\nZdjecia z GeoDraft Studio dopasowane do kolejki: ' + matchedPhotoGcs.length + ' / ' + photoSummary.cacheCodes.length + ' keszy (' + photoSummary.totalPhotos + ' zdjec lacznie).';
        }
        confirmMsg += '\n\nRozpoczac automatyczne wysylanie po kolei?';

        if (!confirm(confirmMsg)) {
          return;
        }

        GM_setValue(FAV_AWARDED_KEY, []);
        GM_setValue(FAV_FAILED_KEY, []);
        GM_setValue(PHOTO_UPLOADED_KEY, []);
        GM_setValue(PHOTO_FAILED_KEY, []);
        GM_setValue(QUEUE_KEY, urls);
        GM_setValue(ACTIVE_KEY, true);
        location.assign(urls[0]);
      } finally {
        isToolbarBusy = false;
        setToolbarDisabled(false);
        postBtn.textContent = originalText;
      }
    });

    bar.appendChild(scrollBtn);
    bar.appendChild(favBtn);
    bar.appendChild(photosBtn);
    bar.appendChild(postBtn);
    return bar;
  }

  function setToolbarDisabled(disabled) {
    var bar = document.getElementById('gc-auto-toolbar');
    if (!bar) return;
    bar.querySelectorAll('button').forEach(function (b) {
      b.disabled = disabled;
    });
  }

  function dockToolbarElement(bar) {
    var actionsBar = queryFirst(SELECTORS.draftActionsBar);
    if (actionsBar && actionsBar.parentNode) {
      bar.classList.remove('gc-auto-floating');
      if (bar.parentNode !== actionsBar.parentNode) {
        actionsBar.parentNode.insertBefore(bar, actionsBar.nextSibling);
      }
      return true;
    }

    var draftList = queryFirst(SELECTORS.draftList);
    if (draftList && draftList.parentNode) {
      bar.classList.remove('gc-auto-floating');
      if (bar.parentNode !== draftList.parentNode) {
        draftList.parentNode.insertBefore(bar, draftList);
      }
      return true;
    }

    var hub = document.getElementById('draftsHub');
    if (hub) {
      bar.classList.remove('gc-auto-floating');
      if (bar.parentNode !== hub) {
        hub.appendChild(bar);
      }
      return true;
    }

    return false;
  }

  function ensureToolbarMounted() {
    if (!isDraftsPage()) return;

    var existing = document.getElementById('gc-auto-toolbar');
    if (existing && existing.isConnected) {
      if (existing.classList.contains('gc-auto-floating') || !existing.closest('#draftsHub')) {
        dockToolbarElement(existing);
      }
      updateFavButtonAppearance(document.getElementById('gc-favs-config-btn'));
      updatePhotosButtonAppearance(document.getElementById('gc-photos-status-btn'));
      return;
    }

    var bar = createToolbarElement();
    if (dockToolbarElement(bar)) return;

    bar.classList.add('gc-auto-floating');
    if (document.body) {
      document.body.appendChild(bar);
    }
  }

  function syncDraftsPageUi() {
    injectStyles();
    ensureToolbarMounted();
    ensureBridgeBannerMounted();
    scanAllDrafts();
  }

  function scheduleDraftsUiSync() {
    if (uiSyncTimer) return;
    uiSyncTimer = setTimeout(function () {
      uiSyncTimer = null;
      syncDraftsPageUi();
    }, 120);
  }

  function startPersistentDraftsWatcher() {
    syncDraftsPageUi();

    var rootTarget = document.getElementById('Content') || document.body || document.documentElement;
    var observer = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var m = mutations[i];
        if (m.type === 'childList' && (m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
          scheduleDraftsUiSync();
          return;
        }
      }
    });

    observer.observe(rootTarget, { childList: true, subtree: true });
  }

  // API pomocnicze dostepne w konsoli / dla rozszerzen
  var bridgeApi = {
    version: SCRIPT_VERSION,
    getManifest: loadManifestAsync,
    getFavoriteCodes: getFavList,
    getPhotosForCache: getPhotosForCache,
    injectVisitsFile: injectVisitsFile,
    uploadPhotosForCache: uploadPhotosForCache,
    clearBundle: clearBridgeBundle
  };

  try {
    window.GeoDraftBridge = bridgeApi;
    if (typeof unsafeWindow !== 'undefined') {
      unsafeWindow.GeoDraftBridge = bridgeApi;
    }
  } catch (e) {
    // ignore sandbox assignment issues
  }

  // --- START ---

  if (isDraftsPage()) {
    var initDraftsPage = function () {
      startPersistentDraftsWatcher();
      initDraftsUploadBridge();
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initDraftsPage);
    } else {
      initDraftsPage();
    }
  }

  injectStopFloatingButtonIfActive();

  if (GM_getValue(ACTIVE_KEY, false) && location.pathname.indexOf('/account/drafts') !== 0) {
    processQueueStep();
  } else if (location.pathname.indexOf('/compose') !== -1) {
    mountManualComposePhotoButton();
  }
})();
