// ==UserScript==
// @name         GC Drafts - Auto Scroll, Post & GeoDraft Bridge
// @namespace    https://github.com/sernikk-gc/gcscripts
// @version      3.1.3
// @description  Dodaje autoscroll listy draftow, kolejke logowania, automatyczne Favy, upload zdjec oraz bezposredni mostek z GeoDraft Studio (draft.geopyra.pl).
// @author       sernikk (+GeoDraft Studio)
// @match        https://draft.geopyra.pl/*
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
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        unsafeWindow
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  var SCRIPT_VERSION = '3.1.3';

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

  // Klucze mostka odwrotnego (geocaching.com/account/drafts -> draft.geopyra.pl)
  var INCOMING_DRAFTS_KEY = 'geodraft_bridge_incoming_drafts_v1';
  var STUDIO_URL = 'https://draft.geopyra.pl/';

  var EVT_PING = 'geodraft-bridge:ping';
  var EVT_READY = 'geodraft-bridge:ready';
  var EVT_REQUEST = 'geodraft-bridge:request';
  var EVT_RESPONSE = 'geodraft-bridge:response';
  var EVT_INCOMING_DRAFTS = 'geodraft-bridge:incoming-drafts';

  var host = window.location.hostname.toLowerCase();
  var isGeocaching = host === 'www.geocaching.com' || host.endsWith('.geocaching.com');
  var isGeopyra = host === 'draft.geopyra.pl';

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
  // CZESC 1: STRONA GEODRAFT STUDIO (https://draft.geopyra.pl/)
  // =========================================================================
  if (isGeopyra) {
    var pageSupportsReverseBridge = false;
    var fallbackBannerId = 'gc-bridge-incoming-fallback-banner';

    var removeFallbackBanner = function () {
      var el = document.getElementById(fallbackBannerId);
      if (el) el.remove();
    };

    var clearPendingIncoming = async function (ackId) {
      var currentRaw = await gmGetAsync(INCOMING_DRAFTS_KEY, '');
      var currentParsed = safeParse(currentRaw);
      if (!ackId || !currentParsed || currentParsed.transferId === ackId) {
        await gmDeleteAsync(INCOMING_DRAFTS_KEY);
        try {
          GM_deleteValue(INCOMING_DRAFTS_KEY);
        } catch (e) {
          // ignore
        }
      }
      removeFallbackBanner();
    };

    var injectIncomingIntoLegacyStudio = function (payload) {
      var input = document.querySelector('input[type="file"][accept*=".txt"]');
      if (!input) return false;

      var pageWin = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;
      var file;
      try {
        file = new pageWin.File([payload.visitsText], 'geocaching_drafts.txt', {
          type: 'text/plain;charset=utf-8',
          lastModified: Date.now()
        });
      } catch (e) {
        file = new File([payload.visitsText], 'geocaching_drafts.txt', {
          type: 'text/plain;charset=utf-8',
          lastModified: Date.now()
        });
      }

      var dt;
      try {
        dt = new pageWin.DataTransfer();
        dt.items.add(file);
      } catch (e) {
        dt = new DataTransfer();
        dt.items.add(file);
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
        input.dispatchEvent(new EventCtor('change', { bubbles: true, cancelable: true }));
      } catch (e) {
        input.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
      }
      return true;
    };

    var mountLegacyFallbackBannerIfNeeded = function (payload) {
      if (pageSupportsReverseBridge || !payload || !payload.visitsText) return;
      if (!document.body) return;
      var existing = document.getElementById(fallbackBannerId);
      if (existing && existing.getAttribute('data-transfer-id') === payload.transferId) return;
      if (existing) existing.remove();

      var hasFileInput = Boolean(document.querySelector('input[type="file"][accept*=".txt"]'));
      var box = document.createElement('div');
      box.id = fallbackBannerId;
      box.setAttribute('data-transfer-id', payload.transferId);
      box.style.cssText =
        'position:fixed;bottom:16px;left:16px;z-index:999999;max-width:420px;background:#ffffff;color:#0f172a;border:2px solid #3D6B59;border-radius:12px;padding:12px 14px;box-shadow:0 12px 32px rgba(15,23,42,0.22);font-family:system-ui,-apple-system,sans-serif;font-size:12px;line-height:1.45;';

      var title = document.createElement('div');
      title.style.cssText = 'font-weight:700;font-size:13px;color:#14532d;margin-bottom:4px;';
      title.textContent = 'GeoDraft Bridge - odebrano ' + (payload.draftCount || 0) + ' draftow z Geocaching.com';

      var desc = document.createElement('div');
      desc.style.cssText = 'color:#475569;margin-bottom:10px;';
      desc.textContent = hasFileInput
        ? 'Ta wersja strony nie ma jeszcze automatycznego odbioru mostka. Kliknij ponizej, aby wczytac drafty od razu:'
        : 'Wpisz haslo dostepu, a nastepnie kliknij "Wczytaj teraz" lub pobierz plik .txt:';

      var actions = document.createElement('div');
      actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;';

      var loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.textContent = 'Wczytaj teraz (' + (payload.draftCount || 0) + ')';
      loadBtn.style.cssText = 'height:32px;padding:0 12px;border-radius:7px;border:none;background:#3D6B59;color:#fff;font-weight:600;font-size:12px;cursor:pointer;';
      loadBtn.addEventListener('click', async function () {
        var ok = injectIncomingIntoLegacyStudio(payload);
        if (ok) {
          await clearPendingIncoming(payload.transferId);
        } else {
          alert('Najpierw wpisz haslo dostepu w GeoDraft Studio, a potem kliknij "Wczytaj teraz".');
        }
      });

      var dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.textContent = 'Pobierz .txt';
      dlBtn.style.cssText = 'height:32px;padding:0 10px;border-radius:7px;border:1px solid #cbd5e1;background:#f8fafc;color:#334155;font-weight:600;font-size:12px;cursor:pointer;';
      dlBtn.addEventListener('click', function () {
        var blob = new Blob([payload.visitsText], { type: 'text/plain;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'geocaching_drafts.txt';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      });

      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.textContent = '✕';
      closeBtn.title = 'Zamknij i wyczysc';
      closeBtn.style.cssText = 'height:32px;width:32px;border-radius:7px;border:1px solid #e2e8f0;background:transparent;color:#64748b;font-weight:700;cursor:pointer;margin-left:auto;';
      closeBtn.addEventListener('click', function () {
        clearPendingIncoming(payload.transferId);
      });

      actions.appendChild(loadBtn);
      actions.appendChild(dlBtn);
      actions.appendChild(closeBtn);
      box.appendChild(title);
      box.appendChild(desc);
      box.appendChild(actions);
      document.body.appendChild(box);
    };

    var announceReady = function () {
      document.dispatchEvent(
        new CustomEvent(EVT_READY, {
          detail: JSON.stringify({
            version: SCRIPT_VERSION,
            capabilities: ['drafts-upload', 'favorites', 'photos', 'auto-post-queue', 'gc-to-studio']
          })
        })
      );
    };

    var notifyIncomingDraftsIfPending = async function (allowFallbackUi) {
      try {
        var raw = await gmGetAsync(INCOMING_DRAFTS_KEY, '');
        var parsed = safeParse(raw);
        if (parsed && parsed.transferId && typeof parsed.visitsText === 'string') {
          document.dispatchEvent(
            new CustomEvent(EVT_INCOMING_DRAFTS, {
              detail: JSON.stringify(parsed)
            })
          );
          if (allowFallbackUi && !pageSupportsReverseBridge) {
            setTimeout(function () {
              if (!pageSupportsReverseBridge) {
                mountLegacyFallbackBannerIfNeeded(parsed);
              }
            }, 1400);
          }
        } else {
          removeFallbackBanner();
        }
      } catch (e) {
        // ignore
      }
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
      notifyIncomingDraftsIfPending(false);
    });

    window.addEventListener('focus', function () {
      notifyIncomingDraftsIfPending(true);
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        notifyIncomingDraftsIfPending(true);
      }
    });

    // Natychmiastowe powiadomienie miedzy kartami (bez koniecznosci odswiezania lub ponownego logowania)
    if (typeof GM_addValueChangeListener === 'function') {
      try {
        GM_addValueChangeListener(INCOMING_DRAFTS_KEY, function (_name, _oldVal, newVal) {
          var parsed = safeParse(newVal);
          if (parsed && parsed.transferId && typeof parsed.visitsText === 'string') {
            document.dispatchEvent(
              new CustomEvent(EVT_INCOMING_DRAFTS, {
                detail: JSON.stringify(parsed)
              })
            );
            if (!pageSupportsReverseBridge) {
              setTimeout(function () {
                if (!pageSupportsReverseBridge) {
                  mountLegacyFallbackBannerIfNeeded(parsed);
                }
              }, 1400);
            }
          } else {
            removeFallbackBanner();
          }
        });
      } catch (e) {
        // ignore listener errors
      }
    }

    document.addEventListener(EVT_REQUEST, async function (ev) {
      var req = safeParse(ev.detail);
      if (!req || !req.requestId || !req.action) return;

      try {
        if (req.action === 'pull-incoming-drafts') {
          pageSupportsReverseBridge = true;
          removeFallbackBanner();
          var rawIncoming = await gmGetAsync(INCOMING_DRAFTS_KEY, '');
          var parsedIncoming = safeParse(rawIncoming);
          if (parsedIncoming && parsedIncoming.transferId && typeof parsedIncoming.visitsText === 'string') {
            reply(req.requestId, true, parsedIncoming);
          } else {
            reply(req.requestId, true, null);
          }
          return;
        }

        if (req.action === 'ack-incoming-drafts') {
          pageSupportsReverseBridge = true;
          var ackId = req.payload && req.payload.transferId;
          await clearPendingIncoming(ackId);
          reply(req.requestId, true, { acked: true });
          return;
        }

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
          await gmSetAsync(FAVS_KEY, []);
          await gmSetAsync(FAV_AWARDED_KEY, []);
          await gmSetAsync(FAV_FAILED_KEY, []);
          await gmSetAsync(FAVS_SYNCED_BUNDLE_KEY, '');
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
    notifyIncomingDraftsIfPending(true);
    return;
  }

  if (!isGeocaching) {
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
  var hadDraftItemsOnPage = false;
  var isAutoClearingEmpty = false;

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
    clearFavData();
    await gmDeleteAsync(MANIFEST_KEY);
    await gmDeleteAsync(PHOTO_DONE_CODES_KEY);
    await gmSetAsync(VISITS_INJECTED_BUNDLE_KEY, '');
    await gmSetAsync(FAVS_KEY, []);
    await gmSetAsync(FAV_AWARDED_KEY, []);
    await gmSetAsync(FAV_FAILED_KEY, []);
    await gmSetAsync(FAVS_SYNCED_BUNDLE_KEY, '');
    await gmSetAsync(PHOTO_UPLOADED_KEY, []);
    await gmSetAsync(PHOTO_FAILED_KEY, []);
    await cleanupOldPhotos(new Set());
    updateFavButtonAppearance(document.getElementById('gc-favs-config-btn'));
    updatePhotosButtonAppearance(document.getElementById('gc-photos-status-btn'));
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
          lines.push('• ' + item.gc + ' - ' + item.reason);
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
          lines.push('• ' + item.gc + ' - ' + item.reason);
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
      '#gc-auto-panels {',
      '  display: flex !important;',
      '  flex-direction: column !important;',
      '  gap: 6px !important;',
      '  margin: 10px 0 12px 0 !important;',
      '  box-sizing: border-box !important;',
      '}',

      '#gc-auto-panels.gc-auto-floating {',
      '  position: fixed !important;',
      '  bottom: 16px !important;',
      '  left: 16px !important;',
      '  z-index: 99999 !important;',
      '  margin: 0 !important;',
      '}',

      '.gc-auto-bar {',
      '  display: flex !important;',
      '  flex-wrap: wrap !important;',
      '  align-items: center !important;',
      '  gap: 6px !important;',
      '  margin: 0 !important;',
      '  padding: 6px 8px !important;',
      '  background: #fafbfc !important;',
      '  border: 1px solid #e2e8f0 !important;',
      '  border-radius: 6px !important;',
      '  box-sizing: border-box !important;',
      '}',

      '#gc-auto-panels.gc-auto-floating .gc-auto-bar {',
      '  box-shadow: 0 4px 16px rgba(15, 23, 42, 0.14) !important;',
      '}',

      '.gc-auto-bar .gc-auto-btn {',
      '  display: inline-flex !important;',
      '  align-items: center !important;',
      '  justify-content: center !important;',
      '  gap: 5px !important;',
      '  height: 28px !important;',
      '  padding: 0 10px !important;',
      '  border-radius: 5px !important;',
      '  border: 1px solid #d1d5db !important;',
      '  background: #ffffff !important;',
      '  color: #374151 !important;',
      '  font-family: inherit !important;',
      '  font-size: 12px !important;',
      '  font-weight: 500 !important;',
      '  line-height: 1 !important;',
      '  text-decoration: none !important;',
      '  cursor: pointer !important;',
      '  white-space: nowrap !important;',
      '  box-shadow: none !important;',
      '  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn:active:not(:disabled) { transform: translateY(0.5px) !important; }',
      '.gc-auto-bar .gc-auto-btn:disabled { opacity: 0.45 !important; cursor: not-allowed !important; }',

      '.gc-auto-bar .gc-auto-btn-utility {',
      '  background: #ffffff !important;',
      '  border-color: #cbd5e1 !important;',
      '  color: #334155 !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-utility:hover:not(:disabled) {',
      '  background: #f1f5f9 !important;',
      '  border-color: #94a3b8 !important;',
      '}',

      '.gc-auto-bar .gc-auto-btn-fav {',
      '  background: #ffffff !important;',
      '  border-color: #d1d5db !important;',
      '  color: #374151 !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-fav:hover:not(:disabled) {',
      '  background: #f3f4f6 !important;',
      '  border-color: #9ca3af !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-fav.has-favs {',
      '  background: #f0f9ff !important;',
      '  border-color: #7dd3fc !important;',
      '  color: #0369a1 !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-fav.has-favs:hover:not(:disabled) {',
      '  background: #e0f2fe !important;',
      '  border-color: #38bdf8 !important;',
      '}',

      '.gc-auto-bar .gc-auto-btn-photos {',
      '  background: #ffffff !important;',
      '  border-color: #d1d5db !important;',
      '  color: #374151 !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-photos:hover:not(:disabled) {',
      '  background: #f3f4f6 !important;',
      '  border-color: #9ca3af !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-photos.has-photos {',
      '  background: #ecfdf5 !important;',
      '  border-color: #6ee7b7 !important;',
      '  color: #065f46 !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-photos.has-photos:hover:not(:disabled) {',
      '  background: #d1fae5 !important;',
      '  border-color: #34d399 !important;',
      '}',

      '.gc-auto-bar .gc-auto-btn-primary {',
      '  background: #fffbeb !important;',
      '  border-color: #f59e0b !important;',
      '  color: #92400e !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-primary:hover:not(:disabled) {',
      '  background: #fef3c7 !important;',
      '  border-color: #d97706 !important;',
      '}',

      '.gc-auto-bar .gc-auto-btn-studio {',
      '  background: #3D6B59 !important;',
      '  border-color: #3D6B59 !important;',
      '  color: #ffffff !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-studio:hover:not(:disabled) {',
      '  background: #2f5546 !important;',
      '  border-color: #2f5546 !important;',
      '}',

      '.gc-auto-bar .gc-auto-btn-danger {',
      '  background: #ffffff !important;',
      '  border-color: #e5c5c5 !important;',
      '  color: #b91c1c !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-danger:hover:not(:disabled) {',
      '  background: #fef2f2 !important;',
      '  border-color: #ef4444 !important;',
      '  color: #991b1b !important;',
      '}',

      '#gc-bridge-upload-banner {',
      '  width: 100% !important;',
      '  box-sizing: border-box !important;',
      '  margin: 10px 0 6px 0 !important;',
      '  padding: 8px 12px !important;',
      '  background: #f0fdf4 !important;',
      '  border: 1px solid #bbf7d0 !important;',
      '  border-radius: 6px !important;',
      '  color: #14532d !important;',
      '  font-family: system-ui, -apple-system, sans-serif !important;',
      '  font-size: 12px !important;',
      '  display: flex !important;',
      '  flex-wrap: wrap !important;',
      '  align-items: center !important;',
      '  justify-content: space-between !important;',
      '  gap: 8px !important;',
      '}',
      '#gc-bridge-upload-banner button {',
      '  height: 28px !important;',
      '  padding: 0 10px !important;',
      '  border-radius: 5px !important;',
      '  border: 1px solid #3D6B59 !important;',
      '  background: #3D6B59 !important;',
      '  color: #ffffff !important;',
      '  font-size: 12px !important;',
      '  font-weight: 500 !important;',
      '  cursor: pointer !important;',
      '}',
      '#gc-bridge-upload-banner button.gc-bridge-clear-btn {',
      '  background: #ffffff !important;',
      '  border-color: #e5c5c5 !important;',
      '  color: #b91c1c !important;',
      '}'
    ].join('\n');
    document.head.appendChild(style);
  }

  // --- SEKCJA 1: POMOCNIKI LISTY DRAFTOW ---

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

  function removeFavCode(gcCode) {
    if (!gcCode) return;
    var upper = gcCode.toUpperCase();
    var current = getFavList();
    var next = current.filter(function (c) { return c !== upper; });
    if (next.length === current.length) return;
    activeFavsCache = next;
    GM_setValue(FAVS_KEY, next);
    gmSetAsync(FAVS_KEY, next);
    updateFavButtonAppearance(document.getElementById('gc-favs-config-btn'));
  }

  // --- SEKCJA 1B: EKSPORT DRAFTOW Z /account/drafts DO GEODRAFT STUDIO ---

  var capturedApiDraftsByGuid = {};
  var capturedApiDraftsList = [];
  var discoveredDraftsApiUrl = '';
  var draftsNetworkCaptureInstalled = false;

  var LOG_TYPE_ID_MAP = {
    2: 'Found it',
    3: "Didn't find it",
    4: 'Write note',
    7: 'Needs Archived',
    9: 'Will Attend',
    10: 'Attended',
    11: 'Webcam Photo Taken',
    45: 'Needs Maintenance',
    46: 'Owner Maintenance'
  };

  function normalizeGcLogType(rawType, rawId) {
    var numId = typeof rawId === 'number' ? rawId : (typeof rawType === 'number' ? rawType : parseInt(String(rawId || ''), 10));
    if (!isNaN(numId) && LOG_TYPE_ID_MAP[numId]) {
      return LOG_TYPE_ID_MAP[numId];
    }

    var text = '';
    if (rawType && typeof rawType === 'object') {
      if (typeof rawType.id === 'number' && LOG_TYPE_ID_MAP[rawType.id]) {
        return LOG_TYPE_ID_MAP[rawType.id];
      }
      if (typeof rawType.wptLogTypeId === 'number' && LOG_TYPE_ID_MAP[rawType.wptLogTypeId]) {
        return LOG_TYPE_ID_MAP[rawType.wptLogTypeId];
      }
      text = String(rawType.name || rawType.text || rawType.type || '');
    } else if (rawType !== null && rawType !== undefined) {
      text = String(rawType);
    }

    var s = text.toLowerCase().trim();
    if (!s) return 'Found it';

    var idMatch = s.match(/(?:logtype|log-type|type)[-_]?(\d{1,2})\b/);
    if (idMatch && LOG_TYPE_ID_MAP[parseInt(idMatch[1], 10)]) {
      return LOG_TYPE_ID_MAP[parseInt(idMatch[1], 10)];
    }

    if (/didn.?t find|didnt find|nie znaleziono|not found|\bdnf\b|icon_sad|icon-dnf|dnf/.test(s)) {
      return "Didn't find it";
    }
    if (/needs archived|wymaga archiw|do archiw|icon_remove/.test(s)) {
      return 'Needs Archived';
    }
    if (/owner maintenance|serwis wla|serwis wła|icon_maint/.test(s)) {
      return 'Owner Maintenance';
    }
    if (/needs maintenance|wymaga serwisu|potrzebny serwis|icon_needsmaint|needsmaint/.test(s)) {
      return 'Needs Maintenance';
    }
    if (/webcam|kamera|icon_camera/.test(s)) {
      return 'Webcam Photo Taken';
    }
    if (/will attend|wezme udzial|wezmę udział|icon_rsvp|will-attend|willattend/.test(s)) {
      return 'Will Attend';
    }
    if (/attended|uczestnicz|wzialem udzial|wziąłem udział|icon_attended/.test(s)) {
      return 'Attended';
    }
    if (/write note|napisz notat|notatka|icon_note|note/.test(s)) {
      return 'Write note';
    }
    if (/found it|znalezion|icon_smile|found/.test(s)) {
      return 'Found it';
    }
    return 'Found it';
  }

  function formatDateToFieldNoteUtc(d) {
    if (!d || isNaN(d.getTime())) {
      var now = new Date();
      return now.toISOString().slice(0, 16) + 'Z';
    }
    return d.toISOString().slice(0, 16) + 'Z';
  }

  function normalizeGcTimestampUtc(raw, assumeUtcIfNoZone) {
    if (!raw) return formatDateToFieldNoteUtc(new Date());
    var str = String(raw).trim();
    if (!str) return formatDateToFieldNoteUtc(new Date());

    // ASP.NET /Date(1712345678000)/
    var msMatch = str.match(/\/Date\((-?\d+)(?:[+-]\d{4})?\)\//);
    if (msMatch) {
      return formatDateToFieldNoteUtc(new Date(parseInt(msMatch[1], 10)));
    }

    // ISO with explicit timezone (Z or +/-HH:MM)
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(str)) {
      return formatDateToFieldNoteUtc(new Date(str.replace(' ', 'T')));
    }

    // ISO without timezone
    var isoNoTz = str.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?$/);
    if (isoNoTz) {
      if (assumeUtcIfNoZone) {
        return isoNoTz[1] + 'T' + isoNoTz[2] + 'Z';
      }
      var localDate = new Date(isoNoTz[1] + 'T' + isoNoTz[2] + ':' + (isoNoTz[3] || '00'));
      return formatDateToFieldNoteUtc(localDate);
    }

    // YYYY-MM-DD only
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      return str + 'T12:00Z';
    }

    // DD.MM.YYYY [HH:MM]
    var dotMatch = str.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[,\s]+(\d{1,2}):(\d{2}))?/);
    if (dotMatch) {
      var dDot = new Date(
        parseInt(dotMatch[3], 10),
        parseInt(dotMatch[2], 10) - 1,
        parseInt(dotMatch[1], 10),
        dotMatch[4] ? parseInt(dotMatch[4], 10) : 12,
        dotMatch[5] ? parseInt(dotMatch[5], 10) : 0
      );
      return formatDateToFieldNoteUtc(dDot);
    }

    // MM/DD/YYYY or DD/MM/YYYY [HH:MM] [AM/PM]
    var slashMatch = str.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?:\s*(AM|PM))?)?/i);
    if (slashMatch) {
      var p1 = parseInt(slashMatch[1], 10);
      var p2 = parseInt(slashMatch[2], 10);
      var yr = parseInt(slashMatch[3], 10);
      var month = p1 > 12 ? p2 : p1;
      var day = p1 > 12 ? p1 : p2;
      var hr = slashMatch[4] ? parseInt(slashMatch[4], 10) : 12;
      var min = slashMatch[5] ? parseInt(slashMatch[5], 10) : 0;
      var ampm = (slashMatch[6] || '').toUpperCase();
      if (ampm === 'PM' && hr < 12) hr += 12;
      if (ampm === 'AM' && hr === 12) hr = 0;
      return formatDateToFieldNoteUtc(new Date(yr, month - 1, day, hr, min));
    }

    // Polish textual dates e.g. "22 gru 2026"
    var plMonths = {
      sty: 0, stycz: 0, lut: 1, mar: 2, kwi: 3, maj: 4, cze: 5,
      lip: 6, sie: 7, wrz: 8, paz: 9, 'paź': 9, lis: 10, gru: 11
    };
    var plMatch = str.toLowerCase().match(/(\d{1,2})\s+([a-ząćęłńóśźż]{3,})\.?\s+(\d{4})(?:[,\s]+(\d{1,2}):(\d{2}))?/i);
    if (plMatch) {
      var mKey = plMatch[2].slice(0, 3);
      if (plMonths[mKey] !== undefined) {
        return formatDateToFieldNoteUtc(
          new Date(
            parseInt(plMatch[3], 10),
            plMonths[mKey],
            parseInt(plMatch[1], 10),
            plMatch[4] ? parseInt(plMatch[4], 10) : 12,
            plMatch[5] ? parseInt(plMatch[5], 10) : 0
          )
        );
      }
    }

    var parsed = new Date(str);
    if (!isNaN(parsed.getTime())) {
      return formatDateToFieldNoteUtc(parsed);
    }

    return formatDateToFieldNoteUtc(new Date());
  }

  function extractDraftGuidFromUrl(urlStr) {
    if (!urlStr) return '';
    var m1 = String(urlStr).match(/\/draft\/([a-z0-9-]+)\/compose/i);
    if (m1) return m1[1].toLowerCase();
    var m2 = String(urlStr).match(/[?&]guid=([a-z0-9-]+)/i);
    if (m2) return m2[1].toLowerCase();
    return '';
  }

  function normalizeApiDraftRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;

    var codeCandidate =
      raw.geocacheCode ||
      raw.cacheCode ||
      (raw.geocache && (raw.geocache.referenceCode || raw.geocache.code)) ||
      (typeof raw.referenceCode === 'string' && /^GC[A-Z0-9]{1,8}$/i.test(raw.referenceCode) ? raw.referenceCode : '') ||
      (typeof raw.code === 'string' && /^GC[A-Z0-9]{1,8}$/i.test(raw.code) ? raw.code : '');

    if (!codeCandidate) return null;
    var code = String(codeCandidate).trim().toUpperCase();
    if (!/^GC[A-Z0-9]{1,8}$/.test(code)) return null;

    var guid = String(
      raw.guid ||
      raw.draftGuid ||
      raw.referenceCode ||
      raw.id ||
      ''
    ).trim().toLowerCase();
    if (guid === code.toLowerCase()) guid = '';

    var cacheName = String(
      raw.geocacheName ||
      raw.cacheName ||
      (raw.geocache && raw.geocache.name) ||
      raw.name ||
      ''
    ).trim();

    var rawUtc = raw.loggedDateUtc || raw.utcDate || raw.dateLoggedUtc;
    var rawLocal = raw.loggedDate || raw.dateLogged || raw.visitDate || raw.date;
    var timestampUtc = rawUtc
      ? normalizeGcTimestampUtc(rawUtc, true)
      : normalizeGcTimestampUtc(rawLocal, false);

    var type = normalizeGcLogType(
      raw.logType || raw.geocacheLogType || raw.logTypeName || raw.type,
      raw.logTypeId || raw.geocacheLogTypeId || raw.wptLogTypeId
    );

    var noteRaw =
      raw.note !== undefined && raw.note !== null ? raw.note :
      raw.logText !== undefined && raw.logText !== null ? raw.logText :
      raw.text !== undefined && raw.text !== null ? raw.text :
      raw.comment !== undefined && raw.comment !== null ? raw.comment : '';

    var text = String(noteRaw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');

    return {
      guid: guid,
      code: code,
      cacheName: cacheName,
      timestampUtc: timestampUtc,
      type: type,
      text: text,
      favorite: Boolean(raw.usedFavoritePoint || raw.isFavorite || raw.favorite),
      fromApi: true
    };
  }

  function extractDraftArrayFromJson(json) {
    if (!json) return [];
    var candidates = [];
    if (Array.isArray(json)) {
      candidates = json;
    } else if (typeof json === 'object') {
      var listKeys = ['data', 'drafts', 'items', 'results', 'value', 'Drafts', 'Data'];
      for (var i = 0; i < listKeys.length; i++) {
        if (Array.isArray(json[listKeys[i]])) {
          candidates = json[listKeys[i]];
          break;
        }
      }
    }
    var out = [];
    for (var j = 0; j < candidates.length; j++) {
      var rec = normalizeApiDraftRecord(candidates[j]);
      if (rec) out.push(rec);
    }
    return out;
  }

  function recordCapturedApiDrafts(records, sourceUrl) {
    if (!records || !records.length) return;
    if (sourceUrl && /draft/i.test(sourceUrl) && !discoveredDraftsApiUrl) {
      discoveredDraftsApiUrl = sourceUrl;
    }
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (r.guid) {
        capturedApiDraftsByGuid[r.guid] = r;
      }
      var dup = capturedApiDraftsList.some(function (x) {
        return (r.guid && x.guid && x.guid === r.guid) ||
          (!r.guid && x.code === r.code && x.timestampUtc === r.timestampUtc && x.text === r.text);
      });
      if (!dup) {
        capturedApiDraftsList.push(r);
      }
    }
  }

  function installDraftsNetworkCapture() {
    if (draftsNetworkCaptureInstalled || !isDraftsPage()) return;
    draftsNetworkCaptureInstalled = true;

    var pageWin = getPageWindow();
    if (!pageWin) return;

    try {
      if (typeof pageWin.fetch === 'function' && !pageWin.fetch.__gcDraftsHooked) {
        var origFetch = pageWin.fetch;
        var wrappedFetch = function () {
          var args = arguments;
          var reqUrl = '';
          try {
            reqUrl = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url ? args[0].url : '');
          } catch (e) {
            reqUrl = '';
          }
          var p = origFetch.apply(this, args);
          if (reqUrl && /draft/i.test(reqUrl) && p && typeof p.then === 'function') {
            p.then(function (res) {
              try {
                if (res && res.ok) {
                  res.clone().json().then(function (json) {
                    var recs = extractDraftArrayFromJson(json);
                    if (recs.length > 0) recordCapturedApiDrafts(recs, reqUrl);
                  }).catch(function () {});
                }
              } catch (e) {
                // ignore
              }
            }).catch(function () {});
          }
          return p;
        };
        wrappedFetch.__gcDraftsHooked = true;
        pageWin.fetch = wrappedFetch;
      }
    } catch (e) {
      // ignore fetch hook failures in restricted sandboxes
    }

    try {
      var XhrProto = pageWin.XMLHttpRequest && pageWin.XMLHttpRequest.prototype;
      if (XhrProto && !XhrProto.__gcDraftsHooked) {
        var origOpen = XhrProto.open;
        var origSend = XhrProto.send;
        XhrProto.open = function (method, url) {
          this.__gcUrl = String(url || '');
          this.__gcMethod = String(method || 'GET').toUpperCase();
          return origOpen.apply(this, arguments);
        };
        XhrProto.send = function () {
          if (this.__gcUrl && /draft/i.test(this.__gcUrl) && this.__gcMethod === 'GET') {
            this.addEventListener('load', function () {
              try {
                if (this.status >= 200 && this.status < 300 && this.responseText) {
                  var json = JSON.parse(this.responseText);
                  var recs = extractDraftArrayFromJson(json);
                  if (recs.length > 0) recordCapturedApiDrafts(recs, this.__gcUrl);
                }
              } catch (e) {
                // ignore non-JSON responses
              }
            });
          }
          return origSend.apply(this, arguments);
        };
        XhrProto.__gcDraftsHooked = true;
      }
    } catch (e) {
      // ignore XHR hook failures
    }
  }

  function buildPagedApiUrl(baseUrl, skip, take) {
    try {
      var u = new URL(baseUrl, window.location.origin);
      u.searchParams.set('skip', String(skip));
      u.searchParams.set('take', String(take));
      return u.toString();
    } catch (e) {
      return baseUrl;
    }
  }

  async function fetchAllDraftsFromApiIfAvailable() {
    var endpoints = [];
    if (discoveredDraftsApiUrl) {
      endpoints.push(discoveredDraftsApiUrl);
    }
    endpoints.push('/api/proxy/web/v1/users/me/drafts?take=100&skip=0');
    endpoints.push('/account/drafts/home/getdrafts?skip=0&take=100');

    var seenUrls = new Set();
    var take = 100;

    for (var eIdx = 0; eIdx < endpoints.length; eIdx++) {
      var ep = endpoints[eIdx];
      if (!ep || seenUrls.has(ep)) continue;
      seenUrls.add(ep);

      try {
        var collected = [];
        var seenGuids = new Set();
        var skip = 0;

        for (var page = 0; page < 25; page++) {
          var url = buildPagedApiUrl(ep, skip, take);
          var res = await fetch(url, {
            method: 'GET',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' }
          });
          if (!res.ok) break;

          var contentType = (res.headers.get('content-type') || '').toLowerCase();
          if (contentType.indexOf('json') === -1) break;

          var json = await res.json();
          var batch = extractDraftArrayFromJson(json);
          if (!batch.length) break;

          var newlyAdded = 0;
          for (var i = 0; i < batch.length; i++) {
            var item = batch[i];
            var dedupKey = item.guid || (item.code + '|' + item.timestampUtc + '|' + item.type + '|' + item.text);
            if (!seenGuids.has(dedupKey)) {
              seenGuids.add(dedupKey);
              collected.push(item);
              newlyAdded += 1;
            }
          }

          if (newlyAdded === 0 || batch.length < take) break;
          skip += batch.length;
        }

        if (collected.length > 0) {
          return collected;
        }
      } catch (err) {
        // try next endpoint
      }
    }

    return [];
  }

  function extractDraftFromDomItem(itemEl) {
    var code = getGcCodeFromDraftItem(itemEl);
    if (!code) return null;

    var composeLink = queryFirst(SELECTORS.composeLink, itemEl);
    var guid = composeLink ? extractDraftGuidFromUrl(composeLink.href) : '';

    var titleEl = queryFirst(SELECTORS.draftTitle, itemEl);
    var cacheName = titleEl ? (titleEl.textContent || '').replace(/\s+/g, ' ').trim() : '';

    // Wykryj typ logu na podstawie ikon SVG/IMG, klas lub etykiet tekstowych
    var logTypeHints = [];
    var typeNodes = itemEl.querySelectorAll(
      '[class*="log-type"], [class*="logtype"], [data-log-type], .draft-log-type, .draft-type, img[alt], img[title], svg use, svg title'
    );
    for (var t = 0; t < typeNodes.length; t++) {
      var n = typeNodes[t];
      var tag = (n.tagName || '').toLowerCase();
      if (tag === 'use') {
        var href = n.getAttribute('href') || n.getAttribute('xlink:href') || '';
        if (href) logTypeHints.push(href);
      } else if (tag === 'img') {
        if (n.alt) logTypeHints.push(n.alt);
        if (n.title) logTypeHints.push(n.title);
        if (n.src) logTypeHints.push(n.src);
      } else {
        if (n.getAttribute('data-log-type')) logTypeHints.push(n.getAttribute('data-log-type'));
        if (n.className && typeof n.className === 'string') logTypeHints.push(n.className);
        if (n.textContent) logTypeHints.push(n.textContent);
      }
    }
    var logType = normalizeGcLogType(logTypeHints.join(' '));

    // Wykryj date / godzine
    var rawDate = '';
    var timeEl = itemEl.querySelector('time[datetime], [datetime]');
    if (timeEl) {
      rawDate = timeEl.getAttribute('datetime') || timeEl.textContent || '';
    }
    if (!rawDate) {
      var dateEl = itemEl.querySelector('.draft-date, .log-date, .date, [class*="date" i], [data-testid*="date" i]');
      if (dateEl) {
        rawDate = dateEl.getAttribute('title') || dateEl.textContent || '';
      }
    }
    if (!rawDate) {
      var itemText = itemEl.innerText || itemEl.textContent || '';
      var dateMatch = itemText.match(/\b(\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2})?|\d{1,2}[./]\d{1,2}[./]\d{4}(?:[,\s]+\d{1,2}:\d{2})?)\b/);
      if (dateMatch) rawDate = dateMatch[1];
    }
    var timestampUtc = normalizeGcTimestampUtc(rawDate, false);

    // Wykryj tresc notatki
    var noteEl = itemEl.querySelector(
      '.draft-note, .note, .draft-text, .draft-log-text, .log-text, [data-testid="draft-note"], .draft-body'
    );
    var text = '';
    if (noteEl) {
      text = (noteEl.innerText || noteEl.textContent || '').trim();
    } else {
      var contentRoot = queryFirst(SELECTORS.draftContent, itemEl) || itemEl;
      var paragraphs = contentRoot.querySelectorAll('p');
      var parts = [];
      for (var p = 0; p < paragraphs.length; p++) {
        var pEl = paragraphs[p];
        if (pEl.closest('.draft-actions, .draft-meta, .draft-header')) continue;
        var pt = (pEl.innerText || pEl.textContent || '').trim();
        if (!pt) continue;
        if (/^GC[A-Z0-9]{1,8}$/i.test(pt)) continue;
        if (/^(\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{4})/.test(pt) && pt.length < 30) continue;
        parts.push(pt);
      }
      text = parts.join('\n');
    }

    return {
      guid: guid,
      code: code,
      cacheName: cacheName,
      timestampUtc: timestampUtc,
      type: logType,
      text: text.replace(/\r\n/g, '\n').replace(/\r/g, '\n'),
      favorite: false,
      fromApi: false
    };
  }

  function serializeRecordsToVisitsTxt(records) {
    var lines = [];
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      var code = String(r.code || '').trim().toUpperCase();
      if (!code) continue;
      var ts = normalizeGcTimestampUtc(r.timestampUtc, true);
      var type = r.type || 'Found it';
      var body = String(r.text || '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/"/g, '""');
      lines.push(code + ',' + ts + ',' + type + ',"' + body + '"');
    }
    return lines.length > 0 ? lines.join('\r\n') + '\r\n' : '';
  }

  async function collectAllDraftsForStudio() {
    var apiRecords = await fetchAllDraftsFromApiIfAvailable();
    var allApiByGuid = {};
    var allApiByCode = {};

    var registerApi = function (list) {
      for (var i = 0; i < list.length; i++) {
        var rec = list[i];
        if (rec.guid) {
          allApiByGuid[rec.guid] = rec;
        }
        if (!allApiByCode[rec.code]) {
          allApiByCode[rec.code] = [];
        }
        allApiByCode[rec.code].push(rec);
      }
    };

    registerApi(apiRecords);
    registerApi(capturedApiDraftsList);

    var domItems = queryAllFirst(SELECTORS.draftItem);
    var merged = [];
    var usedApiRecords = new Set();

    for (var d = 0; d < domItems.length; d++) {
      var domRec = extractDraftFromDomItem(domItems[d]);
      if (!domRec) continue;

      var matchedApi = null;
      if (domRec.guid && allApiByGuid[domRec.guid] && !usedApiRecords.has(allApiByGuid[domRec.guid])) {
        matchedApi = allApiByGuid[domRec.guid];
      } else if (allApiByCode[domRec.code] && allApiByCode[domRec.code].length > 0) {
        for (var k = 0; k < allApiByCode[domRec.code].length; k++) {
          var candidate = allApiByCode[domRec.code][k];
          if (!usedApiRecords.has(candidate)) {
            matchedApi = candidate;
            break;
          }
        }
      }

      if (matchedApi) {
        usedApiRecords.add(matchedApi);
        merged.push({
          guid: matchedApi.guid || domRec.guid,
          code: matchedApi.code || domRec.code,
          cacheName: matchedApi.cacheName || domRec.cacheName,
          timestampUtc: matchedApi.timestampUtc || domRec.timestampUtc,
          type: matchedApi.type || domRec.type,
          text: matchedApi.text !== undefined ? matchedApi.text : domRec.text,
          favorite: Boolean(matchedApi.favorite)
        });
      } else {
        merged.push(domRec);
      }
    }

    // Jesli API zwrocilo dodatkowe wpisy (np. niewyrenderowane jeszcze w DOM), dolacz je na koncu
    var remainingSources = apiRecords.length > 0 ? apiRecords : capturedApiDraftsList;
    for (var r = 0; r < remainingSources.length; r++) {
      if (!usedApiRecords.has(remainingSources[r])) {
        usedApiRecords.add(remainingSources[r]);
        merged.push(remainingSources[r]);
      }
    }

    var cacheNames = {};
    var favSet = new Set(getFavList());
    var favoriteCodes = [];
    for (var m = 0; m < merged.length; m++) {
      var item = merged[m];
      if (item.cacheName && !cacheNames[item.code]) {
        cacheNames[item.code] = item.cacheName;
      }
      if ((item.favorite || favSet.has(item.code)) && favoriteCodes.indexOf(item.code) === -1) {
        favoriteCodes.push(item.code);
      }
    }

    return {
      records: merged,
      visitsText: serializeRecordsToVisitsTxt(merged),
      cacheNames: cacheNames,
      favoriteCodes: favoriteCodes
    };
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
    return 'Przekazano plik ' + res.fileName + ' (' + res.draftCount + ' wpisow)' + suffix + ' - sprawdz powiadomienie strony.';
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
    var panels = document.getElementById('gc-auto-panels') || document.getElementById('gc-auto-toolbar');
    if (panels && panels.parentNode && !panels.classList.contains('gc-auto-floating')) {
      if (banner.parentNode !== panels.parentNode || banner.nextElementSibling !== panels) {
        panels.parentNode.insertBefore(banner, panels);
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
        ' juz przeslany (' + manifest.draftCount + ' draftow · ' + favCount + ' Favow · ' + photoCount + ' zdjec) - gotowe do "Post all in queue".'
      );
      ensureBridgeBannerMounted();
      return;
    }

    setBridgeBannerStatus(
      (manifest.fileName || 'geocache_visits.txt') +
      ' · ' + manifest.draftCount + ' draftow · ' + favCount + ' Favow · ' + photoCount + ' zdjec - oczekiwanie na zaladowanie strony draftow…'
    );
    ensureBridgeBannerMounted();

    // Czekamy az Backbone wyrenderuje #draftsHub z ukrytym input#fileUpload.csv-upload
    var input = await waitForVisitsFileInput(12000);
    if (!input) {
      setBridgeBannerStatus(
        'Nie wykryto pola #fileUpload na stronie - kliknij "Wgraj plik .txt ponownie", gdy lista draftow sie zaladuje.'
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

  function findNativeDeleteAllButton() {
    return (
      document.querySelector('.draft-list-actions button.btn-delete[data-event-label="Delete All - Drafts"]') ||
      document.querySelector('.draft-list-actions button.btn-delete') ||
      document.querySelector('#draftsHub button.btn-delete[data-event-label="Delete All - Drafts"]')
    );
  }

  function updateDeleteAllButtonState(btn) {
    if (!btn || isToolbarBusy) return;
    var nativeBtn = findNativeDeleteAllButton();
    var canDelete = Boolean(nativeBtn && !nativeBtn.disabled);
    btn.disabled = !canDelete;
    btn.title = canDelete
      ? 'Usun wszystkie drafty za pomoca wbudowanego okna potwierdzenia Geocaching.com'
      : 'Brak draftow do usuniecia';
  }

  function createToolbarElement() {
    var panels = document.createElement('div');
    panels.id = 'gc-auto-panels';

    var studioBar = document.createElement('div');
    studioBar.id = 'gc-studio-toolbar';
    studioBar.className = 'gc-auto-bar';

    var bar = document.createElement('div');
    bar.id = 'gc-auto-toolbar';
    bar.className = 'gc-auto-bar';

    // 1. Favy (GC Favorite Point)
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
        'Kody GC do przyznania punktu ulubionego (Fav) - synchronizowane automatycznie z GeoDraft Studio lub wpisane recznie.\n' +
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
          postBtn.textContent = 'Przewijanie (' + step + ') - ' + count + '…';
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
            confirmMsg += '\nUwaga - brak na liscie draftow: ' + missingFavs.join(', ');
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

    // 4. Przekaz drafty do GeoDraft Studio (scroll + eksport w formacie geocache_visits.txt)
    var sendToStudioBtn = document.createElement('button');
    sendToStudioBtn.id = 'gc-send-to-studio-btn';
    sendToStudioBtn.type = 'button';
    sendToStudioBtn.className = 'gc-auto-btn gc-auto-btn-studio';
    sendToStudioBtn.textContent = '↗ Edytuj w GeoDraft Studio';
    sendToStudioBtn.title = 'Przewin wszystkie drafty ze strony i przekaz je do masowej obrobki w GeoDraft Studio';

    sendToStudioBtn.addEventListener('click', async function () {
      if (isToolbarBusy) return;
      isToolbarBusy = true;
      var originalText = sendToStudioBtn.textContent;
      setToolbarDisabled(true);

      try {
        await scrollAllDraftsIntoView(function (count, step) {
          sendToStudioBtn.textContent = 'Przewijanie (' + step + ') - ' + count + '…';
        });

        sendToStudioBtn.textContent = 'Zbieranie draftow…';
        var bundle = await collectAllDraftsForStudio();

        if (!bundle.records.length || !bundle.visitsText) {
          alert('Nie znaleziono zadnych draftow na stronie do przekazania do GeoDraft Studio.');
          return;
        }

        var transferPayload = {
          protocolVersion: SCRIPT_VERSION,
          transferId: 'gc2s_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
          createdAt: new Date().toISOString(),
          source: 'geocaching.com/account/drafts',
          visitsText: bundle.visitsText,
          draftCount: bundle.records.length,
          cacheNames: bundle.cacheNames,
          favoriteCodes: bundle.favoriteCodes
        };

        var serializedPayload = JSON.stringify(transferPayload);
        await gmSetAsync(INCOMING_DRAFTS_KEY, serializedPayload);
        try {
          GM_setValue(INCOMING_DRAFTS_KEY, serializedPayload);
        } catch (e) {
          // ignore sync fallback error
        }

        // Sprawdz przez chwile, czy juz otwarta i odblokowana karta GeoDraft Studio odebrala paczke na zywo
        sendToStudioBtn.textContent = 'Przekazywanie (' + bundle.records.length + ')…';
        var claimedByOpenTab = false;
        for (var waitStep = 0; waitStep < 6; waitStep++) {
          await sleep(150);
          var checkRaw = await gmGetAsync(INCOMING_DRAFTS_KEY, '');
          var checkParsed = safeParse(checkRaw);
          if (!checkParsed || checkParsed.transferId !== transferPayload.transferId) {
            claimedByOpenTab = true;
            break;
          }
        }

        if (claimedByOpenTab) {
          sendToStudioBtn.textContent = '✓ Przekazano (' + bundle.records.length + ') - wroc na draft.geopyra.pl';
          await sleep(2800);
          return;
        }

        sendToStudioBtn.textContent = 'Otwieranie draft.geopyra.pl (' + bundle.records.length + ')…';

        if (typeof GM_openInTab === 'function') {
          GM_openInTab(STUDIO_URL, { active: true, insert: true, setParent: true });
        } else {
          window.open(STUDIO_URL, '_blank', 'noopener');
        }
      } catch (err) {
        console.error('[GC Drafts Auto] Blad przekazywania draftow do GeoDraft Studio:', err);
        alert('Nie udalo sie przekazac draftow do GeoDraft Studio: ' + (err && err.message ? err.message : String(err)));
      } finally {
        isToolbarBusy = false;
        setToolbarDisabled(false);
        sendToStudioBtn.textContent = originalText;
      }
    });

    // 5. Usun wszystkie drafty (wbudowana funkcja Geocaching.com)
    var deleteAllBtn = document.createElement('button');
    deleteAllBtn.id = 'gc-delete-all-drafts-btn';
    deleteAllBtn.type = 'button';
    deleteAllBtn.className = 'gc-auto-btn gc-auto-btn-danger';
    deleteAllBtn.textContent = '✕ Usuń wszystkie drafty';
    updateDeleteAllButtonState(deleteAllBtn);

    deleteAllBtn.addEventListener('click', function () {
      if (isToolbarBusy) return;
      var nativeDeleteAll = findNativeDeleteAllButton();
      if (!nativeDeleteAll || nativeDeleteAll.disabled) {
        updateDeleteAllButtonState(deleteAllBtn);
        alert('Brak draftow do usuniecia.');
        return;
      }
      nativeDeleteAll.click();
    });

    studioBar.appendChild(sendToStudioBtn);
    studioBar.appendChild(deleteAllBtn);

    bar.appendChild(favBtn);
    bar.appendChild(photosBtn);
    bar.appendChild(postBtn);

    panels.appendChild(studioBar);
    panels.appendChild(bar);
    return panels;
  }

  function setToolbarDisabled(disabled) {
    var root = document.getElementById('gc-auto-panels') || document.getElementById('gc-auto-toolbar');
    if (!root) return;
    root.querySelectorAll('button').forEach(function (b) {
      b.disabled = disabled;
    });
    if (!disabled) {
      updateDeleteAllButtonState(document.getElementById('gc-delete-all-drafts-btn'));
    }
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

    var existing = document.getElementById('gc-auto-panels');
    if (existing && existing.isConnected) {
      if (existing.classList.contains('gc-auto-floating') || !existing.closest('#draftsHub')) {
        dockToolbarElement(existing);
      }
      updateFavButtonAppearance(document.getElementById('gc-favs-config-btn'));
      updatePhotosButtonAppearance(document.getElementById('gc-photos-status-btn'));
      updateDeleteAllButtonState(document.getElementById('gc-delete-all-drafts-btn'));
      return;
    }

    var panels = createToolbarElement();
    if (dockToolbarElement(panels)) return;

    panels.classList.add('gc-auto-floating');
    if (document.body) {
      document.body.appendChild(panels);
    }
  }

  function checkDraftsEmptiedCleanup() {
    if (!isDraftsPage()) return;
    var itemsCount = queryAllFirst(SELECTORS.draftItem).length;
    if (itemsCount > 0) {
      hadDraftItemsOnPage = true;
      return;
    }

    var isEmptyVisible = Boolean(document.querySelector('#draftList .drafts-empty'));
    if (hadDraftItemsOnPage && isEmptyVisible && !isAutoClearingEmpty) {
      hadDraftItemsOnPage = false;
      isAutoClearingEmpty = true;
      bridgeBannerDismissed = true;
      clearBridgeBundle().then(function () {
        var banner = document.getElementById('gc-bridge-upload-banner');
        if (banner) banner.remove();
        isAutoClearingEmpty = false;
      }).catch(function () {
        isAutoClearingEmpty = false;
      });
    }
  }

  function bindDraftDeleteSyncListener() {
    var root = document.getElementById('Content') || document.body;
    if (!root || root.dataset.gcDeleteSyncBound === '1') return;
    root.dataset.gcDeleteSyncBound = '1';

    root.addEventListener('click', function (ev) {
      var target = ev.target && ev.target.closest ? ev.target.closest('button, a') : null;
      if (!target || target.closest('#gc-auto-panels, #gc-studio-toolbar, #gc-auto-toolbar, #gc-bridge-upload-banner')) return;

      var itemEl = target.closest('.draft-item, li[code^="GC"]');
      if (itemEl && (target.classList.contains('js-delete') || /delete|usun/i.test((target.title || '') + ' ' + (target.getAttribute('aria-label') || '') + ' ' + (target.className || '')))) {
        var gcCode = getGcCodeFromDraftItem(itemEl);
        if (gcCode) {
          setTimeout(function () {
            if (!itemEl.isConnected) {
              removeFavCode(gcCode);
            }
          }, 900);
        }
      }
    }, true);
  }

  function syncDraftsPageUi() {
    injectStyles();
    ensureToolbarMounted();
    ensureBridgeBannerMounted();
    bindDraftDeleteSyncListener();
    checkDraftsEmptiedCleanup();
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
    installDraftsNetworkCapture();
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
