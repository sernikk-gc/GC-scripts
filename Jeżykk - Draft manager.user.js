// ==UserScript==
// @name         Jeżykk - Draft manager
// @namespace    https://github.com/sernikk-gc/gcscripts
// @version      4.0.2
// @description  Autoscroll listy draftów, kolejka publikacji, automatyczne FP, wgrywanie zdjęć oraz dwukierunkowy mostek z aplikacją Jeżykk.
// @author       Jeżykk
// @icon         https://draft.geopyra.pl/favicon.svg?v=jezykk1
// @updateURL    https://github.com/sernikk-gc/GC-scripts/raw/refs/heads/main/Je%C5%BCykk%20-%20Draft%20manager.user.js
// @downloadURL  https://github.com/sernikk-gc/GC-scripts/raw/refs/heads/main/Je%C5%BCykk%20-%20Draft%20manager.user.js
// @match        https://draft.geopyra.pl/*
// @include      /^https:\/\/ais-(?:dev|pre)-[a-z0-9.-]+\.run\.app\/.*$/
// @match        https://www.geocaching.com/*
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
// @grant        GM_xmlhttpRequest
// @grant        GM.xmlHttpRequest
// @grant        unsafeWindow
// @connect      www.geocaching.com
// @connect      geocaching.com
// @connect      coord.info
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  var SCRIPT_VERSION = '4.0.2';

  // Centralna konfiguracja domen aplikacji Jeżykk (łatwa zmiana adresu w przyszłości)
  var DEFAULT_STUDIO_ORIGIN = 'https://draft.geopyra.pl';
  var STUDIO_HOSTS = ['draft.geopyra.pl'];
  var LAST_STUDIO_ORIGIN_KEY = 'jezykk_last_studio_origin_v1';
  var STUDIO_WINDOW_NAME = 'jezykk_draft_manager';
  var PUBLISH_POPUP_WINDOW_NAME = 'jezykk_gc_publish';

  // Centralne wyrażenia regularne dla kodów GC (do 9 znaków po prefiksie GC)
  var GC_CODE_EXACT_RE = /^GC[A-Z0-9]{1,9}$/;
  var GC_CODE_EXACT_CI_RE = /^GC[A-Z0-9]{1,9}$/i;
  var GC_CODE_GLOBAL_RE = /\bGC[A-Z0-9]{1,9}\b/g;
  var GC_CODE_PREFIX_RE = /^GC[A-Z0-9]{1,9}\s+/i;
  var GC_URL_GEOCACHE_RE = /\/(?:live\/)?geocache\/(GC[A-Z0-9]{1,9})(?=[_/?#]|$)/i;
  var GC_URL_COORD_INFO_RE = /coord\.info\/(GC[A-Z0-9]{1,9})(?=[_/?#]|$)/i;

  // Klucze kolejki i Favów (kompatybilne z GC-scripts v2.x+)
  var QUEUE_KEY = 'gc_auto_post_queue_v1';
  var FAILED_KEY = 'gc_auto_post_failed_v1';
  var ACTIVE_KEY = 'gc_auto_post_active_v1';
  var ACTIVE_STEP_URL_KEY = 'gc_auto_post_active_step_url_v1';
  var LAST_ADVANCE_AT_KEY = 'gc_auto_post_last_advance_at_v1';

  // Klucze Trybu Maraton 500+, zdalnego statusu/sterowania i izolacji okna (v4.0+)
  var QUEUE_PAUSED_KEY = 'gc_auto_post_paused_v1';
  var QUEUE_TOTAL_KEY = 'gc_auto_post_total_v1';
  var QUEUE_COMPLETED_KEY = 'gc_auto_post_completed_v1';
  var QUEUE_CONSECUTIVE_ERRORS_KEY = 'gc_auto_post_consecutive_errors_v1';
  var QUEUE_COOLDOWN_UNTIL_KEY = 'gc_auto_post_cooldown_until_v1';
  var QUEUE_OPTIONS_KEY = 'gc_auto_post_options_v1';
  var QUEUE_STATUS_KEY = 'geodraft_bridge_queue_status_v1';
  var QUEUE_CONTROL_KEY = 'geodraft_bridge_queue_control_v1';
  var REPLACE_DELETED_BUNDLE_KEY = 'geodraft_bridge_replace_deleted_v1';
  var AUTO_STARTED_BUNDLE_KEY = 'geodraft_bridge_auto_started_v1';
  var QUEUE_RUNNER_TOKEN_KEY = 'gc_auto_post_runner_token_v1';
  var QUEUE_RUNNER_MODE_KEY = 'gc_auto_post_runner_mode_v1';
  var QUEUE_LAUNCHED_AT_KEY = 'gc_auto_post_launched_at_v1';
  var QUEUE_HEARTBEAT_KEY = 'gc_auto_post_heartbeat_v1';
  var QUEUE_POSTED_URLS_KEY = 'gc_auto_post_posted_urls_v1';

  var RUNNER_SESSION_STORAGE_KEY = 'jezykk_gc_runner_token_v1';
  var RUNNER_STEP_ATTEMPTS_SESSION_KEY = 'jezykk_gc_step_attempts_v1';
  var RUNNER_URL_PARAM = 'jezykk_runner';
  var RUNNER_WINDOW_NAME_PREFIX = 'jezykk_gc_runner:';
  var RUNNER_HEARTBEAT_INTERVAL_MS = 2500;
  var RUNNER_HEARTBEAT_STALE_MS = 30000;
  var RUNNER_LAUNCH_CLAIM_TTL_MS = 75000;

  var DEFAULT_QUEUE_OPTIONS = {
    skipFailedItems: true,
    cooldownEvery: 40,
    cooldownSeconds: 40
  };

  var FAVS_KEY = 'gc_auto_post_favs_v1';
  var FAV_AWARDED_KEY = 'gc_auto_post_fav_awarded_v1';
  var FAV_FAILED_KEY = 'gc_auto_post_fav_failed_v1';

  // Klucze mostka Jeżykk i zdjęć
  var MANIFEST_KEY = 'geodraft_bridge_manifest_v1';
  var PHOTO_KEY_PREFIX = 'geodraft_bridge_photo_';
  var PHOTO_DONE_CODES_KEY = 'geodraft_bridge_done_codes_v1';
  var VISITS_INJECTED_BUNDLE_KEY = 'geodraft_bridge_visits_injected_v1';
  var FAVS_SYNCED_BUNDLE_KEY = 'geodraft_bridge_favs_synced_v1';
  var PHOTO_UPLOADED_KEY = 'gc_auto_post_photo_uploaded_v1';
  var PHOTO_FAILED_KEY = 'gc_auto_post_photo_failed_v1';

  // Klucz mostka odwrotnego (geocaching.com/account/drafts -> Jeżykk)
  var INCOMING_DRAFTS_KEY = 'geodraft_bridge_incoming_drafts_v1';
  var STUDIO_TRANSFER_MODE_KEY = 'jezykk_studio_transfer_mode_v1';

  var EVT_PING = 'geodraft-bridge:ping';
  var EVT_READY = 'geodraft-bridge:ready';
  var EVT_REQUEST = 'geodraft-bridge:request';
  var EVT_RESPONSE = 'geodraft-bridge:response';
  var EVT_INCOMING_DRAFTS = 'geodraft-bridge:incoming-drafts';
  var EVT_QUEUE_STATUS = 'geodraft-bridge:queue-status';

  function isAllowedStudioHost(hostname) {
    var h = String(hostname || '').toLowerCase();
    return STUDIO_HOSTS.indexOf(h) !== -1 || /^ais-(?:dev|pre)-[a-z0-9.-]+\.run\.app$/i.test(h);
  }

  var host = window.location.hostname.toLowerCase();
  var isGeocaching = host === 'www.geocaching.com' || host.endsWith('.geocaching.com');
  var isStudioHost = isAllowedStudioHost(host);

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

  function getTargetStudioOrigin() {
    return DEFAULT_STUDIO_ORIGIN;
  }

  async function getTargetStudioOriginAsync() {
    return DEFAULT_STUDIO_ORIGIN;
  }

  function getTargetStudioUrl() {
    return getTargetStudioOrigin() + '/';
  }

  async function getTargetStudioUrlAsync() {
    return (await getTargetStudioOriginAsync()) + '/';
  }

  function getTargetStudioHostLabel(urlOverride) {
    try {
      return new URL(urlOverride || getTargetStudioUrl()).host;
    } catch (e) {
      return 'Jeżykk';
    }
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

  function normalizeQueueOptions(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var skipFailed =
      typeof src.skipFailedItems === 'boolean'
        ? src.skipFailedItems
        : DEFAULT_QUEUE_OPTIONS.skipFailedItems;
    var everyNum = Number(src.cooldownEvery);
    var cooldownEvery =
      isFinite(everyNum) && everyNum >= 0
        ? Math.min(500, Math.floor(everyNum))
        : DEFAULT_QUEUE_OPTIONS.cooldownEvery;
    var secNum = Number(src.cooldownSeconds);
    var cooldownSeconds =
      isFinite(secNum) && secNum >= 0
        ? Math.min(300, Math.floor(secNum))
        : DEFAULT_QUEUE_OPTIONS.cooldownSeconds;
    return {
      skipFailedItems: skipFailed,
      cooldownEvery: cooldownEvery,
      cooldownSeconds: cooldownSeconds
    };
  }

  function shouldAutoStartQueue(manifest) {
    if (!manifest || typeof manifest !== 'object') return false;
    if (manifest.autoPublish === true || manifest.autoStart === true) return true;
    if (
      manifest.queueOptions &&
      typeof manifest.queueOptions === 'object' &&
      (manifest.queueOptions.autoPublish === true || manifest.queueOptions.autoStart === true)
    ) {
      return true;
    }
    return false;
  }

  function buildIdleQueueStatus() {
    return {
      state: 'idle',
      total: 0,
      completed: 0,
      failed: 0,
      failedItems: [],
      updatedAt: Date.now()
    };
  }

  function readQueueStatusSync() {
    try {
      var parsed = safeParse(GM_getValue(QUEUE_STATUS_KEY, ''));
      if (parsed && typeof parsed === 'object' && typeof parsed.state === 'string') {
        return parsed;
      }
    } catch (e) {
      // ignore
    }
    return buildIdleQueueStatus();
  }

  async function readQueueStatusAsync() {
    try {
      var parsed = safeParse(await gmGetAsync(QUEUE_STATUS_KEY, ''));
      if (parsed && typeof parsed === 'object' && typeof parsed.state === 'string') {
        return parsed;
      }
    } catch (e) {
      // ignore
    }
    return buildIdleQueueStatus();
  }

  function generateRunnerToken() {
    return 'jr_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  }

  function appendRunnerTokenToUrl(urlStr, token) {
    if (!urlStr || !token) return urlStr;
    try {
      var u = new URL(urlStr);
      u.searchParams.set(RUNNER_URL_PARAM, token);
      return u.href;
    } catch (e) {
      var sep = urlStr.indexOf('?') === -1 ? '?' : '&';
      return urlStr + sep + encodeURIComponent(RUNNER_URL_PARAM) + '=' + encodeURIComponent(token);
    }
  }

  function extractGcFromUrlShared(urlStr) {
    if (!urlStr) return null;
    var match = String(urlStr).match(GC_URL_GEOCACHE_RE);
    if (match) return match[1].toUpperCase();
    try {
      var u = new URL(urlStr, 'https://www.geocaching.com');
      var param = u.searchParams.get('gc');
      if (param && GC_CODE_EXACT_CI_RE.test(param.trim())) {
        return param.trim().toUpperCase();
      }
      var ref = u.searchParams.get('referrer') || u.searchParams.get('ReturnUrl') || u.searchParams.get('returnUrl');
      if (ref) {
        var refMatch = String(ref).match(GC_URL_GEOCACHE_RE);
        if (refMatch) return refMatch[1].toUpperCase();
      }
    } catch (e) {
      // ignore
    }
    var coordMatch = String(urlStr).match(GC_URL_COORD_INFO_RE);
    return coordMatch ? coordMatch[1].toUpperCase() : null;
  }

  function writeQueueStatus(patch) {
    var base = readQueueStatusSync();
    var next = Object.assign({}, base, patch || {}, { updatedAt: Date.now() });
    if (!Array.isArray(next.failedItems)) next.failedItems = [];
    var serialized = JSON.stringify(next);
    try {
      GM_setValue(QUEUE_STATUS_KEY, serialized);
    } catch (e) {
      // ignore sync fallback error
    }
    try {
      gmSetAsync(QUEUE_STATUS_KEY, serialized);
    } catch (e2) {
      // ignore async fallback error
    }
    return next;
  }

  // =========================================================================
  // CZĘŚĆ 1: APLIKACJA JEŻYKK (auto-wykrywanie domeny i dwukierunkowy mostek)
  // =========================================================================
  if (isStudioHost) {
    var activePublishPopupRef = null;
    var lastLaunchWantsPopup = true;
    var studioWatchdogTimer = null;

    // Wyczyść ewentualny stary, wygasły adres testowy z pamięci skryptu
    try {
      GM_deleteValue(LAST_STUDIO_ORIGIN_KEY);
      gmDeleteAsync(LAST_STUDIO_ORIGIN_KEY);
      if (!window.name) {
        window.name = STUDIO_WINDOW_NAME;
      }
    } catch (e) {
      // ignore storage / window.name issues
    }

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
    };

    var announceReady = function () {
      document.dispatchEvent(
        new CustomEvent(EVT_READY, {
          detail: JSON.stringify({
            version: SCRIPT_VERSION,
            capabilities: [
              'drafts-upload',
              'favorites',
              'photos',
              'auto-post-queue',
              'gc-to-studio',
              'cache-info',
              'replace-drafts',
              'popup-launch',
              'queue-status',
              'queue-control',
              'marathon-mode',
              'auto-publish',
              'window-isolation',
              'skip-item'
            ]
          })
        })
      );
    };

    var dispatchQueueStatusEvent = function (statusObj) {
      if (!statusObj || typeof statusObj !== 'object') return;
      try {
        document.dispatchEvent(
          new CustomEvent(EVT_QUEUE_STATUS, {
            detail: JSON.stringify(statusObj)
          })
        );
      } catch (e) {
        // ignore dispatch errors
      }
    };

    var isTrackedRunnerDead = function () {
      if (activePublishPopupRef) {
        try {
          return Boolean(activePublishPopupRef.closed);
        } catch (e) {
          return false;
        }
      }
      var lastHb = Number(GM_getValue(QUEUE_HEARTBEAT_KEY, 0)) || 0;
      if (lastHb > 0 && Date.now() - lastHb > RUNNER_HEARTBEAT_STALE_MS) {
        return true;
      }
      return false;
    };

    var checkStudioRunnerHealthSync = function () {
      var st = readQueueStatusSync();
      var isQueueActive = Boolean(GM_getValue(ACTIVE_KEY, false));
      var isQueuePaused = Boolean(GM_getValue(QUEUE_PAUSED_KEY, false));
      var popupClosedNow = false;

      if (activePublishPopupRef) {
        try {
          popupClosedNow = Boolean(activePublishPopupRef.closed);
        } catch (e) {
          popupClosedNow = false;
        }
        if (popupClosedNow) {
          activePublishPopupRef = null;
        }
      }

      if (popupClosedNow) {
        if (isQueueActive && !isQueuePaused) {
          var closedReason = 'Okno publikacji Geocaching.com zostało zamknięte.';
          try { GM_setValue(QUEUE_PAUSED_KEY, true); } catch (e) {}
          gmSetAsync(QUEUE_PAUSED_KEY, true);
          var pausedOnClose = writeQueueStatus({
            state: 'paused',
            lastError: closedReason,
            message: 'Okno publikacji Geocaching.com zostało zamknięte — kliknij „Wznów”, aby otworzyć je ponownie i kontynuować kolejkę.'
          });
          dispatchQueueStatusEvent(pausedOnClose);
          return pausedOnClose;
        }
        if (!isQueueActive && (st.state === 'uploading' || st.state === 'deleting-old')) {
          var preCloseMsg = 'Okno Geocaching.com zostało zamknięte przed uruchomieniem publikacji.';
          var errOnClose = writeQueueStatus({
            state: 'error',
            lastError: preCloseMsg,
            message: preCloseMsg
          });
          dispatchQueueStatusEvent(errOnClose);
          return errOnClose;
        }
      }

      if (isQueueActive && !isQueuePaused && (st.state === 'running' || st.state === 'cooldown')) {
        var lastHb = Number(GM_getValue(QUEUE_HEARTBEAT_KEY, 0)) || 0;
        var cooldownUntil = Number(GM_getValue(QUEUE_COOLDOWN_UNTIL_KEY, 0)) || 0;
        var staleLimit = cooldownUntil > Date.now()
          ? Math.max(RUNNER_HEARTBEAT_STALE_MS, cooldownUntil - Date.now() + 15000)
          : RUNNER_HEARTBEAT_STALE_MS;
        if (lastHb > 0 && Date.now() - lastHb > staleLimit) {
          var staleReason = 'Brak odpowiedzi z okna publikacji Geocaching.com (okno lub karta mogły zostać zamknięte).';
          try { GM_setValue(QUEUE_PAUSED_KEY, true); } catch (e2) {}
          gmSetAsync(QUEUE_PAUSED_KEY, true);
          var pausedOnStale = writeQueueStatus({
            state: 'paused',
            lastError: staleReason,
            message: 'Okno publikacji Geocaching.com przestało odpowiadać — kliknij „Wznów”, aby otworzyć je ponownie i kontynuować kolejkę.'
          });
          dispatchQueueStatusEvent(pausedOnStale);
          return pausedOnStale;
        }
      }

      return st;
    };

    var scheduleStudioWatchdog = function () {
      if (studioWatchdogTimer) return;
      studioWatchdogTimer = setTimeout(function () {
        studioWatchdogTimer = null;
        var st = checkStudioRunnerHealthSync();
        var isQueueActive = Boolean(GM_getValue(ACTIVE_KEY, false));
        if (
          activePublishPopupRef ||
          (isQueueActive && (st.state === 'running' || st.state === 'cooldown'))
        ) {
          scheduleStudioWatchdog();
        }
      }, 1500);
      if (studioWatchdogTimer && typeof studioWatchdogTimer.unref === 'function') {
        studioWatchdogTimer.unref();
      }
    };

    var openRunnerTargetWindow = function (targetUrl, wantsPopup) {
      var runnerToken = generateRunnerToken();
      var nowTs = Date.now();
      var tokenizedUrl = appendRunnerTokenToUrl(targetUrl, runnerToken);
      var openedMode = 'tab';
      var popupBlocked = false;
      var openedPopup = null;

      lastLaunchWantsPopup = Boolean(wantsPopup);

      if (wantsPopup) {
        if (typeof window.open === 'function') {
          try {
            openedPopup = window.open(
              tokenizedUrl,
              PUBLISH_POPUP_WINDOW_NAME,
              'popup=yes,width=1180,height=860,resizable=yes,scrollbars=yes'
            );
          } catch (popErr) {
            openedPopup = null;
          }
        }

        if (!openedPopup || openedPopup.closed || typeof openedPopup.closed === 'undefined') {
          popupBlocked = true;
          openedMode = 'tab-fallback';
          activePublishPopupRef = null;
        } else {
          openedMode = 'popup';
          activePublishPopupRef = openedPopup;
          try {
            openedPopup.focus();
          } catch (focusErr) {
            // ignore focus error
          }
        }
      } else {
        activePublishPopupRef = null;
      }

      if (openedMode !== 'popup') {
        if (typeof GM_openInTab === 'function') {
          GM_openInTab(tokenizedUrl, { active: true, insert: true, setParent: true });
        } else if (typeof window.open === 'function') {
          window.open(tokenizedUrl, '_blank', 'noopener');
        }
      }

      try {
        GM_setValue(QUEUE_RUNNER_TOKEN_KEY, runnerToken);
        GM_setValue(QUEUE_RUNNER_MODE_KEY, openedMode === 'popup' ? 'popup' : 'tab');
        GM_setValue(QUEUE_LAUNCHED_AT_KEY, nowTs);
        GM_setValue(QUEUE_HEARTBEAT_KEY, nowTs);
      } catch (e) {}
      gmSetAsync(QUEUE_RUNNER_TOKEN_KEY, runnerToken);
      gmSetAsync(QUEUE_RUNNER_MODE_KEY, openedMode === 'popup' ? 'popup' : 'tab');
      gmSetAsync(QUEUE_LAUNCHED_AT_KEY, nowTs);
      gmSetAsync(QUEUE_HEARTBEAT_KEY, nowTs);

      scheduleStudioWatchdog();

      return {
        runnerToken: runnerToken,
        openedMode: openedMode,
        popupBlocked: popupBlocked
      };
    };

    var notifyQueueStatusIfPresent = async function () {
      try {
        checkStudioRunnerHealthSync();
        var st = await readQueueStatusAsync();
        if (st && st.state && st.state !== 'idle') {
          dispatchQueueStatusEvent(st);
        }
      } catch (e) {
        // ignore
      }
    };

    var notifyIncomingDraftsIfPending = async function () {
      if (document.hidden) return;
      try {
        var raw = await gmGetAsync(INCOMING_DRAFTS_KEY, '');
        var parsed = safeParse(raw);
        if (parsed && parsed.transferId && typeof parsed.visitsText === 'string') {
          document.dispatchEvent(
            new CustomEvent(EVT_INCOMING_DRAFTS, {
              detail: JSON.stringify(parsed)
            })
          );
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
      notifyIncomingDraftsIfPending();
      notifyQueueStatusIfPresent();
    });

    window.addEventListener('focus', function () {
      notifyIncomingDraftsIfPending();
      notifyQueueStatusIfPresent();
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        notifyIncomingDraftsIfPending();
        notifyQueueStatusIfPresent();
      }
    });

    // Natychmiastowe powiadomienie między kartami - aktywne tylko gdy karta jest na wierzchu
    if (typeof GM_addValueChangeListener === 'function') {
      try {
        GM_addValueChangeListener(INCOMING_DRAFTS_KEY, function (_name, _oldVal, newVal) {
          if (document.hidden) return;
          var parsed = safeParse(newVal);
          if (parsed && parsed.transferId && typeof parsed.visitsText === 'string') {
            document.dispatchEvent(
              new CustomEvent(EVT_INCOMING_DRAFTS, {
                detail: JSON.stringify(parsed)
              })
            );
          }
        });
      } catch (e) {
        // ignore listener errors
      }
      try {
        GM_addValueChangeListener(QUEUE_STATUS_KEY, function (_name, _oldVal, newVal) {
          var parsedStatus = safeParse(newVal);
          if (parsedStatus && typeof parsedStatus.state === 'string') {
            dispatchQueueStatusEvent(parsedStatus);
          }
        });
      } catch (e2) {
        // ignore listener errors
      }
    }

    var STUDIO_WPT_TYPE_MAP = {
      '2': 'Traditional Cache',
      '3': 'Multi-cache',
      '4': 'Virtual Cache',
      '5': 'Letterbox Hybrid',
      '6': 'Event Cache',
      '8': 'Unknown Cache',
      '9': 'Project APE Cache',
      '11': 'Webcam Cache',
      '12': 'Locationless Cache',
      '13': 'Cache In Trash Out Event',
      '137': 'EarthCache',
      '453': 'Mega-Event Cache',
      '1304': 'GPS Adventures Exhibit',
      '1858': 'Wherigo Cache',
      '3653': 'Community Celebration Event',
      '3773': 'Geocaching HQ',
      '3774': 'Geocaching HQ Celebration',
      '4738': 'Geocaching HQ Block Party',
      '7005': 'Giga-Event Cache'
    };

    var STUDIO_CONTAINER_MAP = {
      micro: 'Micro',
      mikro: 'Micro',
      small: 'Small',
      'mały': 'Small',
      maly: 'Small',
      regular: 'Regular',
      normalny: 'Regular',
      'zwykły': 'Regular',
      zwykly: 'Regular',
      large: 'Large',
      'duży': 'Large',
      duzy: 'Large',
      other: 'Other',
      inny: 'Other',
      'not chosen': 'Not chosen',
      not_chosen: 'Not chosen',
      'nie wybrano': 'Not chosen',
      virtual: 'Virtual',
      wirtualny: 'Virtual',
      unknown: 'Unknown',
      nieznany: 'Unknown'
    };

    function decodeHtmlText(input) {
      return String(input || '')
        .replace(/&#(\d+);/g, function (_m, dec) {
          var cp = Number(dec);
          return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
        })
        .replace(/&#x([0-9a-f]+);/gi, function (_m, hex) {
          var cp = parseInt(hex, 16);
          return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
        })
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&apos;|&#39;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    function stripHtmlToPlain(input) {
      return decodeHtmlText(String(input || '').replace(/<[^>]+>/g, ' '));
    }

    function parseRatingHalf(raw) {
      if (!raw) return undefined;
      var n = Number(String(raw).replace(',', '.'));
      if (!isFinite(n) || n < 1 || n > 5) return undefined;
      return Math.round(n * 2) / 2;
    }

    function normalizeContainerName(raw) {
      var cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
      if (!cleaned) return undefined;
      return STUDIO_CONTAINER_MAP[cleaned.toLowerCase()] || cleaned;
    }

    function humanizeGcSlug(urlStr, code) {
      try {
        var parsed = new URL(urlStr);
        var parts = parsed.pathname.split('/').filter(Boolean);
        var segment = parts.length ? parts[parts.length - 1] : '';
        var prefix = code.toLowerCase() + '_';
        if (segment.toLowerCase().indexOf(prefix) !== 0) return '';
        var rawSlug = decodeURIComponent(segment.slice(prefix.length));
        var spaced = rawSlug.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
        if (!spaced) return '';
        return spaced.charAt(0).toUpperCase() + spaced.slice(1);
      } catch (e) {
        return '';
      }
    }

    function gmRequestAsync(opts) {
      return new Promise(function (resolve, reject) {
        var reqFn =
          typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function'
            ? GM.xmlHttpRequest
            : typeof GM_xmlhttpRequest === 'function'
            ? GM_xmlhttpRequest
            : null;
        if (!reqFn) {
          reject(new Error('Menedżer skryptów nie udostępnia funkcji GM_xmlhttpRequest.'));
          return;
        }
        try {
          reqFn({
            method: opts.method || 'GET',
            url: opts.url,
            anonymous: Boolean(opts.anonymous),
            timeout: opts.timeout || 12000,
            headers: opts.headers || {},
            onload: function (res) {
              resolve(res);
            },
            onerror: function () {
              reject(new Error('Błąd połączenia sieciowego z geocaching.com.'));
            },
            ontimeout: function () {
              reject(new Error('Przekroczono czas oczekiwania na odpowiedź geocaching.com.'));
            },
            onabort: function () {
              reject(new Error('Żądanie do geocaching.com zostało przerwane.'));
            }
          });
        } catch (err) {
          reject(err);
        }
      });
    }

    function parseRatingFromImage(imgEl) {
      if (!imgEl) return undefined;
      var src = imgEl.getAttribute('src') || '';
      var starSrcMatch = src.match(/stars(\d(?:_\d)?)\./i);
      if (starSrcMatch) {
        return parseRatingHalf(starSrcMatch[1].replace('_', '.'));
      }
      var altOrTitle = (imgEl.getAttribute('alt') || '') + ' ' + (imgEl.getAttribute('title') || '');
      var numMatch = altOrTitle.match(/\b([1-5](?:[.,][05])?)\b/);
      if (numMatch) {
        return parseRatingHalf(numMatch[1]);
      }
      return undefined;
    }

    function parseFavoriteCountText(raw) {
      if (raw === undefined || raw === null) return undefined;
      var cleaned = decodeHtmlText(String(raw)).replace(/[\u00a0\u202f\s,.']/g, '');
      var numMatch = cleaned.match(/\d+/);
      if (!numMatch) return undefined;
      var parsedFav = parseInt(numMatch[0], 10);
      if (!isFinite(parsedFav) || parsedFav < 0 || parsedFav > 1000000) return undefined;
      return parsedFav;
    }

    function decodeGcHintRot13(raw) {
      if (!raw) return '';
      var out = '';
      var inBracket = false;
      for (var i = 0; i < raw.length; i++) {
        var ch = raw[i];
        if (ch === '[') {
          inBracket = true;
          out += ch;
          continue;
        }
        if (ch === ']') {
          inBracket = false;
          out += ch;
          continue;
        }
        if (inBracket) {
          out += ch;
          continue;
        }
        var charCode = raw.charCodeAt(i);
        if (charCode >= 65 && charCode <= 90) {
          out += String.fromCharCode(((charCode - 65 + 13) % 26) + 65);
        } else if (charCode >= 97 && charCode <= 122) {
          out += String.fromCharCode(((charCode - 97 + 13) % 26) + 97);
        } else {
          out += ch;
        }
      }
      return out.replace(/\s+/g, ' ').trim();
    }

    function normalizeDecodedHint(rawHtmlOrText) {
      if (!rawHtmlOrText) return undefined;
      var withSpaces = String(rawHtmlOrText).replace(/<br\s*\/?>/gi, ' ');
      var plain = stripHtmlToPlain(withSpaces);
      if (!plain) return undefined;
      var decoded = decodeGcHintRot13(plain);
      if (!decoded) return undefined;
      if (/^(?:no hints available\.?|brak podpowiedzi\.?)$/i.test(decoded)) {
        return undefined;
      }
      return decoded.length > 320 ? decoded.slice(0, 317).trim() + '…' : decoded;
    }

    function parseGcPageHtml(html, finalUrl, code) {
      var headEndIdx = html.search(/<\/head>/i);
      var headHtml = headEndIdx !== -1 ? html.slice(0, headEndIdx + 7) : html.slice(0, 32768);

      var doc = null;
      if (typeof DOMParser === 'function') {
        try {
          // Odetnij ciężką dolną sekcję logów przed DOMParserem (wszystkie metadane, hint i FP są powyżej logbooka)
          var logSectionCut = html.search(
            /id=(["'])(?:cache_logs_table|cache_logs_container|ctl00_ContentBody_LogBook)\1/i
          );
          var htmlForDom =
            logSectionCut > 4000
              ? html.slice(0, logSectionCut)
              : html.length > 240000
              ? html.slice(0, 240000)
              : html;
          doc = new DOMParser().parseFromString(htmlForDom, 'text/html');
        } catch (e) {
          doc = null;
        }
      }

      var loggedInPage = Boolean(
        (doc &&
          (doc.getElementById('ctl00_ContentBody_CacheName') ||
            doc.getElementById('uxFavContainerLink') ||
            doc.getElementById('ctl00_ContentBody_uxLegendScale'))) ||
          /id=(["'])ctl00_ContentBody_(?:CacheName|uxLegendScale)\1/i.test(html) ||
          /id=(["'])uxFavContainerLink\1/i.test(html)
      );

      var name = '';
      var cacheType = undefined;
      var difficulty = undefined;
      var terrain = undefined;
      var container = undefined;
      var owner = undefined;
      var location = undefined;
      var descriptionSnippet = undefined;
      var hint = undefined;
      var favoritePoints = undefined;

      // 1) Nazwa z DOM (zalogowana strona) lub z nagłówka og:title
      if (doc) {
        var domNameEl = doc.getElementById('ctl00_ContentBody_CacheName');
        if (domNameEl && domNameEl.textContent) {
          var domParsedName = decodeHtmlText(domNameEl.textContent);
          if (domParsedName) name = domParsedName;
        }
        if (!name) {
          var ogMeta = doc.querySelector('meta[property="og:title"]');
          if (ogMeta && ogMeta.getAttribute('content')) {
            name = decodeHtmlText(ogMeta.getAttribute('content')).replace(GC_CODE_PREFIX_RE, '').trim();
          }
        }
      }
      if (!name) {
        var ogTitleMatch =
          headHtml.match(/<meta\s+[^>]*property=(["'])og:title\1[^>]*content=(["'])([\s\S]*?)\2/i) ||
          headHtml.match(/<meta\s+[^>]*content=(["'])([\s\S]*?)\1[^>]*property=(["'])og:title\3/i);
        if (ogTitleMatch) {
          var rawOg = ogTitleMatch[3] !== undefined ? ogTitleMatch[3] : ogTitleMatch[2];
          name = decodeHtmlText(rawOg).replace(GC_CODE_PREFIX_RE, '').trim();
        }
      }
      if (!name) {
        var domNameMatch = html.match(/id=(["'])ctl00_ContentBody_CacheName\1[^>]*>([\s\S]*?)<\/span>/i);
        if (domNameMatch && domNameMatch[2]) {
          var domName = stripHtmlToPlain(domNameMatch[2]);
          if (domName) name = domName;
        }
      }

      var isGenericName =
        !name ||
        name.toLowerCase() === 'geocaching' ||
        name.toLowerCase() === 'dnf' ||
        name.toLowerCase().indexOf('log in') !== -1 ||
        name.toLowerCase().indexOf('sign in') !== -1;
      if (isGenericName) name = '';

      // 2) Typ skrzynki
      if (doc) {
        var typeUse = doc.querySelector('a.cacheImage svg use, .cache-type-icon use');
        if (typeUse) {
          var useHref = typeUse.getAttribute('href') || typeUse.getAttribute('xlink:href') || '';
          var iconIdMatch = useHref.match(/#icon-(\d+)/i);
          if (iconIdMatch && STUDIO_WPT_TYPE_MAP[iconIdMatch[1]]) {
            cacheType = STUDIO_WPT_TYPE_MAP[iconIdMatch[1]];
          }
        }
        if (!cacheType) {
          var typeImg = doc.querySelector('a.cacheImage img, img[src*="WptTypes/"]');
          if (typeImg) {
            var typeSrc = typeImg.getAttribute('src') || '';
            var srcIdMatch = typeSrc.match(/WptTypes\/(?:sm\/)?(\d+)\.(?:gif|png|svg)/i);
            if (srcIdMatch && STUDIO_WPT_TYPE_MAP[srcIdMatch[1]]) {
              cacheType = STUDIO_WPT_TYPE_MAP[srcIdMatch[1]];
            }
          }
        }
      }
      if (!cacheType) {
        var wptMatch =
          headHtml.match(/WptTypes\/(?:sm\/)?(\d+)\.(?:gif|png|svg)/i) ||
          html.match(/cache-types[^#"'<>]*#icon-(\d+)/i) ||
          html.match(/WptTypes\/(?:sm\/)?(\d+)\.(?:gif|png|svg)/i);
        if (wptMatch && STUDIO_WPT_TYPE_MAP[wptMatch[1]]) {
          cacheType = STUDIO_WPT_TYPE_MAP[wptMatch[1]];
        }
      }

      // 3) Metadane z <meta name="description"> / <meta property="og:description">
      var descCandidates = [];
      if (doc) {
        var metaDescs = doc.querySelectorAll('meta[name="description"], meta[property="og:description"]');
        for (var mi = 0; mi < metaDescs.length; mi++) {
          var mc = metaDescs[mi].getAttribute('content');
          if (mc) descCandidates.push(decodeHtmlText(mc));
        }
      }
      if (descCandidates.length === 0) {
        var metaTagRe = /<meta\b[^>]*>/gi;
        var tagMatch;
        while ((tagMatch = metaTagRe.exec(headHtml)) !== null) {
          var tag = tagMatch[0];
          if (!/(?:name|property)\s*=\s*(["'])(?:og:)?description\1/i.test(tag)) continue;
          var contentMatch = tag.match(/\bcontent\s*=\s*(["'])([\s\S]*?)\1/i);
          if (contentMatch && contentMatch[2]) {
            descCandidates.push(decodeHtmlText(contentMatch[2]));
          }
        }
      }

      for (var di = 0; di < descCandidates.length; di++) {
        var desc = descCandidates[di];
        if (!owner) {
          var ownerMatch =
            desc.match(/\bwas created by\s+(.+?)\s+on\s+\d{1,2}\/\d{1,2}\/\d{4}\b/i) ||
            desc.match(/\bwas created by\s+(.+?)\s+on\s+[^.\n]+\./i);
          if (ownerMatch && ownerMatch[1] && ownerMatch[1].trim()) {
            owner = ownerMatch[1].trim();
          }
        }
        if (!container) {
          var containerMatch = desc.match(/\bIt['’]s\s+an?\s+([A-Za-z][A-Za-z\s-]{1,24}?)\s+size\s+geocache\b/i);
          if (containerMatch && containerMatch[1]) {
            container = normalizeContainerName(containerMatch[1]);
          }
        }
        if (difficulty === undefined || terrain === undefined) {
          var dtMatch = desc.match(/\bdifficulty\s+of\s+(\d(?:[.,]\d)?)\s*,\s*terrain\s+of\s+(\d(?:[.,]\d)?)\b/i);
          if (dtMatch) {
            if (difficulty === undefined) difficulty = parseRatingHalf(dtMatch[1]);
            if (terrain === undefined) terrain = parseRatingHalf(dtMatch[2]);
          }
        }
        var locMatch = desc.match(/\bIt['’]s\s+located\s+in\s+([^.\r\n]+)\./i);
        if (locMatch) {
          if (!location && locMatch[1] && locMatch[1].trim()) {
            location = locMatch[1].trim();
          }
          if (!descriptionSnippet && typeof locMatch.index === 'number') {
            var afterLoc = desc.slice(locMatch.index + locMatch[0].length).replace(/\s+/g, ' ').trim();
            if (afterLoc) {
              descriptionSnippet = afterLoc.length > 260 ? afterLoc.slice(0, 257).trim() + '…' : afterLoc;
            }
          }
        }
      }

      // 4) Fallbacki z DOM pełnej strony (niezależne od języka konta!)
      if (doc) {
        if (difficulty === undefined) {
          var diffEl = doc.getElementById('ctl00_ContentBody_uxLegendScale');
          var diffImg = diffEl ? diffEl.querySelector('img') : null;
          difficulty = parseRatingFromImage(diffImg);
        }
        if (terrain === undefined) {
          var terrEl = doc.getElementById('ctl00_ContentBody_Localize12');
          var terrImg = terrEl ? terrEl.querySelector('img') : null;
          terrain = parseRatingFromImage(terrImg);
        }
        if (!container) {
          var contImg =
            doc.querySelector('img[src*="images/icons/container/"]') ||
            doc.querySelector('#ctl00_ContentBody_size img');
          if (contImg) {
            var contSrc = contImg.getAttribute('src') || '';
            var contSrcMatch = contSrc.match(/images\/icons\/container\/([a-z_]+)\.(?:gif|png|svg)/i);
            if (contSrcMatch) {
              container = normalizeContainerName(contSrcMatch[1]);
            }
            if (!container) {
              var contAlt = (contImg.getAttribute('alt') || contImg.getAttribute('title') || '')
                .replace(/^(?:Size|Rozmiar)\s*:\s*/i, '')
                .trim();
              if (contAlt) container = normalizeContainerName(contAlt);
            }
          }
        }
        if (!owner) {
          var ownerLink = doc.querySelector('#ctl00_ContentBody_mcd1 a');
          if (ownerLink && ownerLink.textContent) {
            var domOwnerText = decodeHtmlText(ownerLink.textContent);
            if (domOwnerText) owner = domOwnerText;
          }
        }
        if (!location) {
          var locEl = doc.getElementById('ctl00_ContentBody_Location');
          if (locEl && locEl.textContent) {
            var domLocText = decodeHtmlText(locEl.textContent).replace(/^(?:In|W)\s+/i, '').trim();
            if (domLocText) location = domLocText;
          }
        }
        if (!descriptionSnippet) {
          var descEl =
            doc.getElementById('ctl00_ContentBody_ShortDescription') ||
            doc.getElementById('ctl00_ContentBody_LongDescription');
          if (descEl && descEl.textContent) {
            var domDescText = decodeHtmlText(descEl.textContent);
            if (domDescText) {
              descriptionSnippet = domDescText.length > 260 ? domDescText.slice(0, 257).trim() + '…' : domDescText;
            }
          }
        }
      }

      // Regex fallbacki (np. gdyby DOMParser nie był dostępny)
      if (difficulty === undefined) {
        var domDiffStar = html.match(/ctl00_ContentBody_uxLegendScale[\s\S]{0,250}?stars(\d(?:_\d)?)\./i);
        var domDiffAlt = html.match(/ctl00_ContentBody_uxLegendScale[\s\S]{0,250}?(?:alt|title)=(["'])[^"']*?([1-5](?:[.,][05])?)[^"']*?\1/i);
        if (domDiffStar) difficulty = parseRatingHalf(domDiffStar[1].replace('_', '.'));
        else if (domDiffAlt) difficulty = parseRatingHalf(domDiffAlt[2]);
      }
      if (terrain === undefined) {
        var domTerrStar = html.match(/ctl00_ContentBody_Localize12[\s\S]{0,250}?stars(\d(?:_\d)?)\./i);
        var domTerrAlt = html.match(/ctl00_ContentBody_Localize12[\s\S]{0,250}?(?:alt|title)=(["'])[^"']*?([1-5](?:[.,][05])?)[^"']*?\1/i);
        if (domTerrStar) terrain = parseRatingHalf(domTerrStar[1].replace('_', '.'));
        else if (domTerrAlt) terrain = parseRatingHalf(domTerrAlt[2]);
      }
      if (!container) {
        var domSizeMatch =
          html.match(/images\/icons\/container\/([a-z_]+)\.(?:gif|png|svg)/i) ||
          html.match(/ctl00_ContentBody_size[\s\S]{0,250}?alt=(["'])(?:Size|Rozmiar):\s*([^"']+)\1/i);
        if (domSizeMatch) {
          container = normalizeContainerName(domSizeMatch[2] || domSizeMatch[1]);
        }
      }
      if (!owner) {
        var domOwnerMatch = html.match(/id=(["'])ctl00_ContentBody_mcd1\1[\s\S]{0,400}?<a[^>]*>([\s\S]*?)<\/a>/i);
        if (domOwnerMatch && domOwnerMatch[2]) {
          var parsedOwner = stripHtmlToPlain(domOwnerMatch[2]);
          if (parsedOwner) owner = parsedOwner;
        }
      }
      if (!location) {
        var domLocMatch = html.match(/id=(["'])ctl00_ContentBody_Location\1[^>]*>([\s\S]*?)<\/span>/i);
        if (domLocMatch && domLocMatch[2]) {
          var parsedLoc = stripHtmlToPlain(domLocMatch[2]).replace(/^(?:In|W)\s+/i, '').trim();
          if (parsedLoc) location = parsedLoc;
        }
      }
      if (!descriptionSnippet) {
        var domDescMatch =
          html.match(/id=(["'])ctl00_ContentBody_ShortDescription\1[^>]*>([\s\S]*?)<\/span>/i) ||
          html.match(/id=(["'])ctl00_ContentBody_LongDescription\1[^>]*>([\s\S]*?)<\/span>/i);
        if (domDescMatch && domDescMatch[2]) {
          var parsedDesc = stripHtmlToPlain(domDescMatch[2]);
          if (parsedDesc) {
            descriptionSnippet = parsedDesc.length > 260 ? parsedDesc.slice(0, 257).trim() + '…' : parsedDesc;
          }
        }
      }

      // 5) Liczba punktów ulubionych (FP) - wielowarstwowo: DOM + atrybuty + osadzony JSON
      if (doc) {
        var favSelectors = [
          '.favorite-value',
          '#uxFavContainerLink .favorite-value',
          '#uxFavContainerLink',
          '[data-favorite-points]',
          '[data-favorites]',
          '[id*="uxFavoritePoint"]',
          '[class*="favorite-point-count"]',
          '[class*="favorite-count"]'
        ];
        for (var fi = 0; fi < favSelectors.length && favoritePoints === undefined; fi++) {
          var favEl = doc.querySelector(favSelectors[fi]);
          if (!favEl) continue;
          var attrFav = favEl.getAttribute('data-favorite-points') || favEl.getAttribute('data-favorites');
          if (attrFav !== null && attrFav !== '') {
            favoritePoints = parseFavoriteCountText(attrFav);
          }
          if (favoritePoints === undefined && favEl.textContent) {
            favoritePoints = parseFavoriteCountText(favEl.textContent);
          }
        }
      }
      if (favoritePoints === undefined) {
        var favClassMatch = html.match(/class=(["'])[^"']*\bfavorite-value\b[^"']*\1[^>]*>([\s\S]{0,80}?)<\/[a-z]+>/i);
        if (favClassMatch && favClassMatch[2]) {
          favoritePoints = parseFavoriteCountText(stripHtmlToPlain(favClassMatch[2]));
        }
      }
      if (favoritePoints === undefined) {
        var favContainerMatch = html.match(/id=(["'])uxFavContainerLink\1[^>]*>([\s\S]{0,400}?)<\/a>/i);
        if (favContainerMatch && favContainerMatch[2]) {
          favoritePoints = parseFavoriteCountText(stripHtmlToPlain(favContainerMatch[2]));
        }
      }
      if (favoritePoints === undefined) {
        var favJsonMatch =
          html.match(/"favoritePoints"\s*:\s*(\d+)/i) ||
          html.match(/\bfavoritePoints\s*:\s*(\d+)/i) ||
          html.match(/"FavoritePoints"\s*:\s*(\d+)/i) ||
          html.match(/"favorite_points"\s*:\s*(\d+)/i) ||
          html.match(/data-favorite-points\s*=\s*(["'])(\d+)\1/i);
        if (favJsonMatch) {
          favoritePoints = parseFavoriteCountText(
            favJsonMatch[2] !== undefined ? favJsonMatch[2] : favJsonMatch[1]
          );
        }
      }

      // 6) Podpowiedź (Hint) - automatycznie odkodowana z ROT13 (z zachowaniem fragmentów w [...])
      if (doc) {
        var hintEl = doc.getElementById('div_hint');
        if (hintEl) {
          hint = normalizeDecodedHint(hintEl.innerHTML || hintEl.textContent || '');
        }
      }
      if (!hint) {
        var domHintMatch = html.match(/id=(["'])div_hint\1[^>]*>([\s\S]*?)<\/div>/i);
        if (domHintMatch && domHintMatch[2]) {
          hint = normalizeDecodedHint(domHintMatch[2]);
        }
      }

      var hasRichMeta =
        difficulty !== undefined ||
        terrain !== undefined ||
        Boolean(container) ||
        Boolean(owner) ||
        Boolean(location) ||
        Boolean(descriptionSnippet) ||
        Boolean(hint) ||
        favoritePoints !== undefined;

      if (name) {
        return {
          code: code,
          name: name,
          cacheType: cacheType,
          difficulty: difficulty,
          terrain: terrain,
          container: container,
          owner: owner,
          location: location,
          descriptionSnippet: descriptionSnippet,
          hint: hint,
          favoritePoints: favoritePoints,
          loggedInPage: loggedInPage,
          source: hasRichMeta ? 'gc-head' : 'gc-slug',
          status: 'ok'
        };
      }

      var slugName = humanizeGcSlug(finalUrl || '', code);
      if (slugName) {
        return {
          code: code,
          name: slugName,
          cacheType: cacheType,
          favoritePoints: favoritePoints,
          loggedInPage: loggedInPage,
          source: 'gc-slug',
          status: 'ok'
        };
      }

      return { code: code, loggedInPage: loggedInPage, status: 'not-found' };
    }

    var CACHE_INFO_OK_TTL_MS = 30 * 60 * 1000;
    var CACHE_INFO_NOT_FOUND_TTL_MS = 5 * 60 * 1000;
    var CACHE_INFO_MAX_ENTRIES = 500;
    var CACHE_INFO_SESSION_STORAGE_KEY = 'jezykk_cache_info_lru_v1';
    var CACHE_INFO_RATE_LIMIT_COOLDOWN_MS = 20 * 1000;
    var CACHE_INFO_BLOCKED_COOLDOWN_MS = 30 * 1000;
    var CACHE_INFO_MIN_COOLDOWN_MS = 5 * 1000;
    var CACHE_INFO_MAX_COOLDOWN_MS = 120 * 1000;
    var cacheInfoCache = new Map();
    var cacheInfoInFlight = new Map();
    var cacheInfoCooldownUntil = 0;
    var cacheInfoCooldownReason = null;
    var cacheInfoCooldownHttpStatus = 0;

    function persistCacheInfoToSessionStorage() {
      try {
        if (typeof window === 'undefined' || !window.sessionStorage) return;
        if (cacheInfoCache.size === 0) {
          window.sessionStorage.removeItem(CACHE_INFO_SESSION_STORAGE_KEY);
          return;
        }
        var payload = JSON.stringify(Array.from(cacheInfoCache.entries()));
        try {
          window.sessionStorage.setItem(CACHE_INFO_SESSION_STORAGE_KEY, payload);
        } catch (quotaErr) {
          // Przy przekroczeniu limitu sessionStorage przytnij najstarszą połowę wpisów i spróbuj raz jeszcze
          var entries = Array.from(cacheInfoCache.entries());
          var trimmed = entries.slice(Math.floor(entries.length / 2));
          try {
            window.sessionStorage.setItem(CACHE_INFO_SESSION_STORAGE_KEY, JSON.stringify(trimmed));
          } catch (e2) {
            // ignore storage quota errors; in-memory cache still works
          }
        }
      } catch (e) {
        // ignore sessionStorage access errors
      }
    }

    function loadCacheInfoFromSessionStorage() {
      try {
        if (typeof window === 'undefined' || !window.sessionStorage) return;
        var raw = window.sessionStorage.getItem(CACHE_INFO_SESSION_STORAGE_KEY);
        if (!raw) return;
        var parsed = safeParse(raw);
        if (!Array.isArray(parsed)) return;
        var now = Date.now();
        for (var i = 0; i < parsed.length; i++) {
          var pair = parsed[i];
          if (!Array.isArray(pair) || pair.length !== 2) continue;
          var key = pair[0];
          var entry = pair[1];
          if (
            typeof key !== 'string' ||
            !entry ||
            typeof entry !== 'object' ||
            typeof entry.expiresAt !== 'number' ||
            !entry.value ||
            typeof entry.value !== 'object' ||
            now >= entry.expiresAt
          ) {
            continue;
          }
          if (entry.value.status !== 'ok' && entry.value.status !== 'not-found') continue;
          cacheInfoCache.set(key, {
            value: Object.assign({}, entry.value),
            expiresAt: entry.expiresAt
          });
        }
        while (cacheInfoCache.size > CACHE_INFO_MAX_ENTRIES) {
          var oldestKey = cacheInfoCache.keys().next().value;
          if (oldestKey === undefined) break;
          cacheInfoCache.delete(oldestKey);
        }
      } catch (e) {
        // ignore sessionStorage load errors
      }
    }

    function resetCacheInfoCooldown() {
      cacheInfoCooldownUntil = 0;
      cacheInfoCooldownReason = null;
      cacheInfoCooldownHttpStatus = 0;
    }

    function activateCacheInfoCooldown(reason, httpStatus, durationMs) {
      var clamped = Math.max(
        CACHE_INFO_MIN_COOLDOWN_MS,
        Math.min(CACHE_INFO_MAX_COOLDOWN_MS, Number(durationMs) || CACHE_INFO_RATE_LIMIT_COOLDOWN_MS)
      );
      cacheInfoCooldownUntil = Date.now() + clamped;
      cacheInfoCooldownReason = reason;
      cacheInfoCooldownHttpStatus = httpStatus || 0;
    }

    function parseRetryAfterMs(responseHeaders) {
      if (typeof responseHeaders !== 'string' || !responseHeaders) return 0;
      var match = responseHeaders.match(/^retry-after\s*:\s*([^\r\n]+)/im);
      if (!match || !match[1]) return 0;
      var val = match[1].trim();
      if (/^\d+$/.test(val)) {
        var secs = parseInt(val, 10);
        if (isFinite(secs) && secs > 0) {
          return secs * 1000;
        }
      }
      var dateMs = Date.parse(val);
      if (isFinite(dateMs)) {
        var delta = dateMs - Date.now();
        if (delta > 0) return delta;
      }
      return 0;
    }

    function clearCacheInfoStore() {
      cacheInfoCache.clear();
      resetCacheInfoCooldown();
      persistCacheInfoToSessionStorage();
    }

    loadCacheInfoFromSessionStorage();

    function getCachedCacheInfo(cacheKey) {
      var entry = cacheInfoCache.get(cacheKey);
      if (!entry) return null;
      if (Date.now() >= entry.expiresAt) {
        cacheInfoCache.delete(cacheKey);
        persistCacheInfoToSessionStorage();
        return null;
      }
      // Odśwież pozycję LRU (najświeższy na końcu Map)
      cacheInfoCache.delete(cacheKey);
      cacheInfoCache.set(cacheKey, entry);
      return Object.assign({}, entry.value);
    }

    function setCachedCacheInfo(cacheKey, result) {
      if (!result || (result.status !== 'ok' && result.status !== 'not-found')) {
        return;
      }
      var ttl = result.status === 'ok' ? CACHE_INFO_OK_TTL_MS : CACHE_INFO_NOT_FOUND_TTL_MS;
      if (cacheInfoCache.has(cacheKey)) {
        cacheInfoCache.delete(cacheKey);
      }
      cacheInfoCache.set(cacheKey, {
        value: Object.assign({}, result),
        expiresAt: Date.now() + ttl
      });
      while (cacheInfoCache.size > CACHE_INFO_MAX_ENTRIES) {
        var oldestKey = cacheInfoCache.keys().next().value;
        if (oldestKey === undefined) break;
        cacheInfoCache.delete(oldestKey);
      }
      persistCacheInfoToSessionStorage();
    }

    async function fetchSingleCacheInfoNetwork(normalized, useSession) {
      var url = 'https://www.geocaching.com/geocache/' + encodeURIComponent(normalized);
      var res = await gmRequestAsync({
        method: 'GET',
        url: url,
        anonymous: !useSession,
        timeout: 12000,
        headers: {
          Accept: 'text/html,application/xhtml+xml'
        }
      });

      var httpStatus = typeof res.status === 'number' ? res.status : 0;
      var finalUrl = res.finalUrl || url;
      var body = typeof res.responseText === 'string' ? res.responseText : '';

      if (httpStatus === 429) {
        var retryMs = parseRetryAfterMs(res.responseHeaders) || CACHE_INFO_RATE_LIMIT_COOLDOWN_MS;
        activateCacheInfoCooldown('rate-limited', httpStatus, retryMs);
        return {
          code: normalized,
          status: 'rate-limited',
          httpStatus: httpStatus,
          message: 'Geocaching.com zwrócił limit zapytań (HTTP 429).'
        };
      }
      if (httpStatus === 403) {
        activateCacheInfoCooldown('blocked', httpStatus, CACHE_INFO_BLOCKED_COOLDOWN_MS);
        return {
          code: normalized,
          status: 'blocked',
          httpStatus: httpStatus,
          message: 'Geocaching.com zablokował zapytanie (HTTP 403).'
        };
      }
      if (httpStatus === 401) {
        return {
          code: normalized,
          status: 'auth-required',
          httpStatus: httpStatus,
          message: 'Wymagane zalogowanie na Geocaching.com.'
        };
      }
      if (httpStatus === 404) {
        resetCacheInfoCooldown();
        return { code: normalized, status: 'not-found', httpStatus: httpStatus };
      }

      var lowerBody = body.slice(0, 12000).toLowerCase();
      if (
        lowerBody.indexOf('cf-browser-verification') !== -1 ||
        lowerBody.indexOf('challenge-platform') !== -1 ||
        lowerBody.indexOf('attention required! | cloudflare') !== -1 ||
        (lowerBody.indexOf('<title>just a moment') !== -1 && lowerBody.indexOf('cloudflare') !== -1)
      ) {
        activateCacheInfoCooldown('blocked', httpStatus, CACHE_INFO_BLOCKED_COOLDOWN_MS);
        return {
          code: normalized,
          status: 'blocked',
          httpStatus: httpStatus,
          message: 'Geocaching.com / Cloudflare wyświetlił zabezpieczenie anty-botowe.'
        };
      }

      if (useSession && (/\/account\/signin/i.test(finalUrl) || /\/login\b/i.test(finalUrl))) {
        return {
          code: normalized,
          status: 'auth-required',
          httpStatus: httpStatus,
          message: 'Twoja sesja na Geocaching.com wygasła - zaloguj się ponownie na geocaching.com.'
        };
      }

      if (httpStatus >= 500 || (httpStatus > 0 && httpStatus >= 400)) {
        return {
          code: normalized,
          status: 'error',
          httpStatus: httpStatus,
          message: 'Błąd odpowiedzi Geocaching.com (HTTP ' + httpStatus + ').'
        };
      }

      var parsed = parseGcPageHtml(body, finalUrl, normalized);
      parsed.httpStatus = httpStatus;
      if (parsed.status === 'ok' || parsed.status === 'not-found') {
        resetCacheInfoCooldown();
      }
      return parsed;
    }

    async function fetchSingleCacheInfo(code, useSession, options) {
      var normalized = String(code || '').trim().toUpperCase();
      if (!GC_CODE_EXACT_RE.test(normalized)) {
        return { code: normalized, status: 'error', message: 'Nieprawidłowy kod GC.' };
      }

      var sessionFlag = Boolean(useSession);
      var forceRefresh = Boolean(options && options.forceRefresh);
      var cacheKey = (sessionFlag ? '1:' : '0:') + normalized;

      if (!forceRefresh) {
        var cached = getCachedCacheInfo(cacheKey);
        if (cached) {
          return cached;
        }
      }

      if (cacheInfoInFlight.has(cacheKey)) {
        return cacheInfoInFlight.get(cacheKey);
      }

      if (!forceRefresh && cacheInfoCooldownUntil > 0 && Date.now() < cacheInfoCooldownUntil) {
        var waitSec = Math.max(1, Math.ceil((cacheInfoCooldownUntil - Date.now()) / 1000));
        if (cacheInfoCooldownReason === 'blocked') {
          return {
            code: normalized,
            status: 'blocked',
            httpStatus: cacheInfoCooldownHttpStatus || 403,
            message: 'Geocaching.com / Cloudflare zablokował zapytania — wstrzymano kolejne próby na ' + waitSec + ' s.'
          };
        }
        return {
          code: normalized,
          status: 'rate-limited',
          httpStatus: cacheInfoCooldownHttpStatus || 429,
          message: 'Geocaching.com zwrócił limit zapytań (HTTP 429) — wstrzymano kolejne zapytania na ' + waitSec + ' s.'
        };
      }

      var pendingPromise = (async function () {
        var result = await fetchSingleCacheInfoNetwork(normalized, sessionFlag);
        setCachedCacheInfo(cacheKey, result);
        return result;
      })();

      cacheInfoInFlight.set(cacheKey, pendingPromise);

      try {
        return await pendingPromise;
      } finally {
        if (cacheInfoInFlight.get(cacheKey) === pendingPromise) {
          cacheInfoInFlight.delete(cacheKey);
        }
      }
    }

    document.addEventListener(EVT_REQUEST, async function (ev) {
      var req = safeParse(ev.detail);
      if (!req || !req.requestId || !req.action) return;

      try {
        if (req.action === 'fetch-cache-info') {
          var fetchPayload = req.payload || {};
          var infoResult = await fetchSingleCacheInfo(
            fetchPayload.code,
            Boolean(fetchPayload.useSession),
            { forceRefresh: Boolean(fetchPayload.forceRefresh) }
          );
          reply(req.requestId, true, infoResult);
          return;
        }

        if (req.action === 'pull-incoming-drafts') {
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
          var ackId = req.payload && req.payload.transferId;
          await clearPendingIncoming(ackId);
          reply(req.requestId, true, { acked: true });
          return;
        }

        if (req.action === 'push-photo') {
          var p = req.payload || {};
          if (
            typeof p.storageKey !== 'string' ||
            p.storageKey.indexOf(PHOTO_KEY_PREFIX) !== 0 ||
            p.storageKey.length > 160 ||
            typeof p.base64 !== 'string' ||
            !p.base64
          ) {
            throw new Error('Nieprawidłowy klucz lub brak danych zdjęcia.');
          }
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
            throw new Error('Nieprawidłowy manifest paczki.');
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

          var normalizedQueueOpts = normalizeQueueOptions(manifest.queueOptions);

          await gmSetAsync(MANIFEST_KEY, JSON.stringify(manifest));
          await gmSetAsync(PHOTO_DONE_CODES_KEY, JSON.stringify([]));
          await gmSetAsync(VISITS_INJECTED_BUNDLE_KEY, '');
          await gmSetAsync(REPLACE_DELETED_BUNDLE_KEY, '');
          await gmSetAsync(AUTO_STARTED_BUNDLE_KEY, '');
          await gmSetAsync(QUEUE_OPTIONS_KEY, JSON.stringify(normalizedQueueOpts));
          try {
            GM_setValue(VISITS_INJECTED_BUNDLE_KEY, '');
            GM_setValue(REPLACE_DELETED_BUNDLE_KEY, '');
            GM_setValue(AUTO_STARTED_BUNDLE_KEY, '');
            GM_setValue(QUEUE_OPTIONS_KEY, JSON.stringify(normalizedQueueOpts));
          } catch (e) {
            // ignore sync fallback error
          }

          // Automatyczna synchronizacja listy Favów do kolejki GC-scripts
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

          var initialState = manifest.replaceExistingDrafts ? 'deleting-old' : 'uploading';
          var initialStatus = writeQueueStatus({
            state: initialState,
            bundleId: manifest.bundleId || '',
            total: Number(manifest.draftCount) || 0,
            completed: 0,
            failed: 0,
            failedItems: [],
            currentCode: '',
            cooldownUntil: 0,
            etaSeconds: 0,
            message: manifest.replaceExistingDrafts
              ? 'Oczekiwanie na stronę Geocaching.com — usunięcie starych draftów i wgranie paczki…'
              : 'Oczekiwanie na stronę Geocaching.com — wgrywanie paczki…',
            lastError: null
          });
          dispatchQueueStatusEvent(initialStatus);

          await cleanupOldPhotos(activeKeys);
          reply(req.requestId, true, { bundleId: manifest.bundleId, favCount: syncedFavs.length });
          return;
        }

        if (req.action === 'launch') {
          var launchPayload = req.payload || {};
          var rawLaunchUrl = (typeof launchPayload.url === 'string' && launchPayload.url) || 'https://www.geocaching.com/account/drafts';
          var safeLaunchUrl = 'https://www.geocaching.com/account/drafts';
          try {
            var parsedLaunch = new URL(rawLaunchUrl);
            var launchHost = parsedLaunch.hostname.toLowerCase();
            if (
              parsedLaunch.protocol === 'https:' &&
              (launchHost === 'www.geocaching.com' || launchHost === 'geocaching.com')
            ) {
              safeLaunchUrl = parsedLaunch.href;
            }
          } catch (e) {
            safeLaunchUrl = 'https://www.geocaching.com/account/drafts';
          }

          var launchRes = openRunnerTargetWindow(safeLaunchUrl, launchPayload.openInPopup === true);
          var openedMode = launchRes.openedMode;
          var popupBlocked = launchRes.popupBlocked;

          if (openedMode === 'tab-fallback') {
            var fallbackNote =
              'Przeglądarka zablokowała osobne okno — otwarto zwykłą kartę (zezwolenie na wyskakujące okna dla draft.geopyra.pl umożliwi otwieranie osobnego okna następnym razem).';
            var prevStatus = await readQueueStatusAsync();
            var prevMsg = typeof prevStatus.message === 'string' ? prevStatus.message.trim() : '';
            var combinedMsg =
              prevMsg && prevMsg.indexOf('zablokowała osobne okno') === -1
                ? prevMsg + ' ' + fallbackNote
                : prevMsg || fallbackNote;
            var fallbackStatus = writeQueueStatus({ message: combinedMsg });
            dispatchQueueStatusEvent(fallbackStatus);
          }

          reply(req.requestId, true, {
            launched: true,
            opened: true,
            mode: openedMode,
            popupBlocked: popupBlocked,
            runnerToken: launchRes.runnerToken
          });
          return;
        }

        if (req.action === 'get-queue-status') {
          checkStudioRunnerHealthSync();
          var currentQueueStatus = await readQueueStatusAsync();
          reply(req.requestId, true, currentQueueStatus);
          return;
        }

        if (req.action === 'control-queue') {
          var cmd = req.payload && typeof req.payload.command === 'string' ? req.payload.command.trim() : '';
          var validCommands = ['pause', 'resume', 'stop', 'skip-cooldown', 'skip-item', 'dismiss'];
          if (validCommands.indexOf(cmd) === -1) {
            throw new Error('Nieprawidłowa komenda sterowania kolejką: ' + cmd);
          }

          var updatedStatus = await readQueueStatusAsync();
          var reopenedWindowOnControl = false;

          if (cmd === 'pause') {
            await gmSetAsync(QUEUE_PAUSED_KEY, true);
            try { GM_setValue(QUEUE_PAUSED_KEY, true); } catch (e) {}
            if (updatedStatus.state === 'running' || updatedStatus.state === 'cooldown') {
              updatedStatus = writeQueueStatus({
                state: 'paused',
                message: 'Kolejka wstrzymana z aplikacji Jeżykk.'
              });
            }
          } else if (cmd === 'resume') {
            await gmSetAsync(QUEUE_PAUSED_KEY, false);
            await gmSetAsync(QUEUE_CONSECUTIVE_ERRORS_KEY, 0);
            try {
              GM_setValue(QUEUE_PAUSED_KEY, false);
              GM_setValue(QUEUE_CONSECUTIVE_ERRORS_KEY, 0);
            } catch (e) {}

            var remainingForResume = GM_getValue(QUEUE_KEY, []);
            if (
              Boolean(GM_getValue(ACTIVE_KEY, false)) &&
              Array.isArray(remainingForResume) &&
              remainingForResume.length > 0 &&
              isTrackedRunnerDead()
            ) {
              openRunnerTargetWindow(remainingForResume[0], lastLaunchWantsPopup);
              reopenedWindowOnControl = true;
              updatedStatus = writeQueueStatus({
                state: 'running',
                currentCode: extractGcFromUrlShared(remainingForResume[0]) || updatedStatus.currentCode || '',
                lastError: null,
                message: 'Otwarto ponownie okno Geocaching.com i wznowiono publikację…'
              });
            } else if (updatedStatus.state === 'paused') {
              updatedStatus = writeQueueStatus({
                state: 'running',
                lastError: null,
                message: 'Wznawianie publikacji…'
              });
              scheduleStudioWatchdog();
            }
          } else if (cmd === 'skip-cooldown') {
            await gmSetAsync(QUEUE_COOLDOWN_UNTIL_KEY, 0);
            try { GM_setValue(QUEUE_COOLDOWN_UNTIL_KEY, 0); } catch (e) {}
            if (updatedStatus.state === 'cooldown') {
              updatedStatus = writeQueueStatus({
                state: 'running',
                cooldownUntil: 0,
                message: 'Pominięto przerwę anty-limitową.'
              });
            }
          } else if (cmd === 'skip-item') {
            await gmSetAsync(QUEUE_PAUSED_KEY, false);
            await gmSetAsync(QUEUE_CONSECUTIVE_ERRORS_KEY, 0);
            await gmSetAsync(ACTIVE_STEP_URL_KEY, '');
            try {
              GM_setValue(QUEUE_PAUSED_KEY, false);
              GM_setValue(QUEUE_CONSECUTIVE_ERRORS_KEY, 0);
              GM_setValue(ACTIVE_STEP_URL_KEY, '');
            } catch (e) {}

            var queueForSkip = GM_getValue(QUEUE_KEY, []);
            if (
              Boolean(GM_getValue(ACTIVE_KEY, false)) &&
              Array.isArray(queueForSkip) &&
              queueForSkip.length > 0 &&
              isTrackedRunnerDead()
            ) {
              var skippedUrl = queueForSkip[0];
              var skippedCode = extractGcFromUrlShared(skippedUrl) || updatedStatus.currentCode || '?';
              var failedNow = GM_getValue(FAILED_KEY, []);
              if (!Array.isArray(failedNow)) failedNow = [];
              var alreadyRecorded = failedNow.some(function (f) { return f && f.url === skippedUrl; });
              if (!alreadyRecorded) {
                failedNow.push({
                  code: skippedCode,
                  url: skippedUrl,
                  reason: 'Pominięto ręcznie z aplikacji Jeżykk',
                  error: 'Pominięto ręcznie z aplikacji Jeżykk',
                  at: new Date().toISOString()
                });
                try { GM_setValue(FAILED_KEY, failedNow); } catch (e2) {}
                await gmSetAsync(FAILED_KEY, failedNow);
              }

              var nextQueueAfterSkip = queueForSkip.slice(1);
              try { GM_setValue(QUEUE_KEY, nextQueueAfterSkip); } catch (e3) {}
              await gmSetAsync(QUEUE_KEY, nextQueueAfterSkip);

              var mappedFailedItems = failedNow.map(function (f) {
                return {
                  code: (f && (f.code || extractGcFromUrlShared(f.url))) || '?',
                  reason: (f && (f.reason || f.error)) || 'Pominięto'
                };
              });

              if (nextQueueAfterSkip.length > 0) {
                openRunnerTargetWindow(nextQueueAfterSkip[0], lastLaunchWantsPopup);
                reopenedWindowOnControl = true;
                updatedStatus = writeQueueStatus({
                  state: 'running',
                  currentCode: extractGcFromUrlShared(nextQueueAfterSkip[0]) || '',
                  failed: mappedFailedItems.length,
                  failedItems: mappedFailedItems,
                  lastError: null,
                  message: 'Pominięto ' + skippedCode + ' — wznowiono publikację w oknie Geocaching.com…'
                });
              } else {
                var doneCount = Number(GM_getValue(QUEUE_COMPLETED_KEY, 0)) || 0;
                var totalCount = Number(GM_getValue(QUEUE_TOTAL_KEY, 0)) || (doneCount + mappedFailedItems.length);
                await gmSetAsync(ACTIVE_KEY, false);
                await gmSetAsync(QUEUE_RUNNER_TOKEN_KEY, '');
                await gmSetAsync(QUEUE_HEARTBEAT_KEY, 0);
                try {
                  GM_setValue(ACTIVE_KEY, false);
                  GM_setValue(QUEUE_RUNNER_TOKEN_KEY, '');
                  GM_setValue(QUEUE_HEARTBEAT_KEY, 0);
                } catch (e4) {}
                updatedStatus = writeQueueStatus({
                  state: 'completed',
                  total: totalCount,
                  completed: doneCount,
                  failed: mappedFailedItems.length,
                  failedItems: mappedFailedItems,
                  currentCode: '',
                  cooldownUntil: 0,
                  etaSeconds: 0,
                  lastError: mappedFailedItems.length > 0 ? mappedFailedItems[0].reason : null,
                  message: 'Kolejka zakończona z pominiętymi wpisami (' + doneCount + '/' + totalCount + ', błędów: ' + mappedFailedItems.length + ').'
                });
              }
            } else {
              updatedStatus = writeQueueStatus({
                state: 'running',
                message: 'Pomijanie bieżącego draftu…'
              });
              scheduleStudioWatchdog();
            }
          } else if (cmd === 'stop') {
            activePublishPopupRef = null;
            await gmSetAsync(ACTIVE_KEY, false);
            await gmSetAsync(QUEUE_PAUSED_KEY, false);
            await gmSetAsync(ACTIVE_STEP_URL_KEY, '');
            await gmSetAsync(QUEUE_COOLDOWN_UNTIL_KEY, 0);
            await gmSetAsync(QUEUE_RUNNER_TOKEN_KEY, '');
            await gmSetAsync(QUEUE_HEARTBEAT_KEY, 0);
            await gmSetAsync(QUEUE_POSTED_URLS_KEY, []);
            try {
              GM_setValue(ACTIVE_KEY, false);
              GM_setValue(QUEUE_PAUSED_KEY, false);
              GM_setValue(ACTIVE_STEP_URL_KEY, '');
              GM_setValue(QUEUE_COOLDOWN_UNTIL_KEY, 0);
              GM_setValue(QUEUE_RUNNER_TOKEN_KEY, '');
              GM_setValue(QUEUE_HEARTBEAT_KEY, 0);
              GM_setValue(QUEUE_POSTED_URLS_KEY, []);
            } catch (e) {}
            updatedStatus = writeQueueStatus({
              state: 'idle',
              cooldownUntil: 0,
              etaSeconds: 0,
              message: 'Kolejka zatrzymana z aplikacji Jeżykk.'
            });
          } else if (cmd === 'dismiss') {
            updatedStatus = writeQueueStatus(buildIdleQueueStatus());
          }

          if (!reopenedWindowOnControl) {
            var controlPayload = JSON.stringify({ command: cmd, at: Date.now() });
            await gmSetAsync(QUEUE_CONTROL_KEY, controlPayload);
            try { GM_setValue(QUEUE_CONTROL_KEY, controlPayload); } catch (e) {}
          }
          dispatchQueueStatusEvent(updatedStatus);
          reply(req.requestId, true, { command: cmd, status: updatedStatus, reopenedWindow: reopenedWindowOnControl });
          return;
        }

        if (req.action === 'clear') {
          activePublishPopupRef = null;
          await gmDeleteAsync(MANIFEST_KEY);
          await gmDeleteAsync(PHOTO_DONE_CODES_KEY);
          await gmSetAsync(VISITS_INJECTED_BUNDLE_KEY, '');
          await gmSetAsync(REPLACE_DELETED_BUNDLE_KEY, '');
          await gmSetAsync(AUTO_STARTED_BUNDLE_KEY, '');
          await gmSetAsync(QUEUE_RUNNER_TOKEN_KEY, '');
          await gmSetAsync(QUEUE_HEARTBEAT_KEY, 0);
          await gmSetAsync(QUEUE_POSTED_URLS_KEY, []);
          await gmSetAsync(QUEUE_OPTIONS_KEY, JSON.stringify(DEFAULT_QUEUE_OPTIONS));
          await gmSetAsync(FAVS_KEY, []);
          await gmSetAsync(FAV_AWARDED_KEY, []);
          await gmSetAsync(FAV_FAILED_KEY, []);
          await gmSetAsync(FAVS_SYNCED_BUNDLE_KEY, '');
          await gmSetAsync(PHOTO_UPLOADED_KEY, []);
          await gmSetAsync(PHOTO_FAILED_KEY, []);
          await cleanupOldPhotos(new Set());
          clearCacheInfoStore();
          var clearedStatus = writeQueueStatus(buildIdleQueueStatus());
          dispatchQueueStatusEvent(clearedStatus);
          reply(req.requestId, true, { cleared: true });
          return;
        }

        reply(req.requestId, false, null, 'Nieznana akcja mostka: ' + req.action);
      } catch (err) {
        reply(req.requestId, false, null, err instanceof Error ? err.message : String(err));
      }
    });

    announceReady();
    notifyIncomingDraftsIfPending();
    return;
  }

  if (!isGeocaching) {
    return;
  }

  // =========================================================================
  // CZĘŚĆ 2: STRONA GEOCACHING.COM (GC-scripts + mostek + zdjęcia)
  // =========================================================================

  // Selektory z fallbackami na wypadek zmian layoutu Geocaching.com
  var SELECTORS = {
    draftList: ['#draftList', '.draft-list', '[data-testid="draft-list"]'],
    draftActionsBar: ['.draft-list-actions', '[data-testid="draft-list-actions"]'],
    draftItem: ['#draftList .draft-item', '.draft-list .draft-item', '[data-testid="draft-item"]', 'li[code^="GC"]'],
    draftContent: ['.draft-content', '[data-testid="draft-content"]'],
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
  var bridgeUploadBusyCount = 0;
  var activeManifestCache = null;
  var activeFavsCache = null;
  var hadDraftItemsOnPage = false;
  var isAutoClearingEmpty = false;
  var studioWindowRef = null;
  var localRunnerToken = '';
  var memoryStepAttempts = {};
  var runnerHeartbeatTimer = null;
  var isWaitingInPauseLoop = false;

  function isBridgeUploadBusy() {
    return bridgeUploadBusyCount > 0;
  }

  function getLocalRunnerToken() {
    if (localRunnerToken) return localRunnerToken;
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        var stored = window.sessionStorage.getItem(RUNNER_SESSION_STORAGE_KEY);
        if (stored) {
          localRunnerToken = String(stored);
          return localRunnerToken;
        }
      }
    } catch (e) {
      // ignore sessionStorage errors
    }
    return '';
  }

  function setLocalRunnerIdentity(token) {
    if (!token) return;
    localRunnerToken = String(token);
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(RUNNER_SESSION_STORAGE_KEY, localRunnerToken);
      }
    } catch (e) {
      // ignore sessionStorage errors
    }
    try {
      if (typeof window !== 'undefined' && String(window.name || '') !== PUBLISH_POPUP_WINDOW_NAME) {
        window.name = RUNNER_WINDOW_NAME_PREFIX + localRunnerToken;
      }
    } catch (e2) {
      // ignore window.name errors
    }
  }

  function consumeRunnerTokenFromUrl() {
    try {
      var searchStr = (typeof location !== 'undefined' && location.search) ? String(location.search) : '';
      if (searchStr && searchStr.indexOf(RUNNER_URL_PARAM + '=') !== -1) {
        var parsedUrl = new URL(location.href);
        var urlToken = parsedUrl.searchParams.get(RUNNER_URL_PARAM);
        if (urlToken) {
          setLocalRunnerIdentity(urlToken.trim());
          parsedUrl.searchParams.delete(RUNNER_URL_PARAM);
          if (typeof window !== 'undefined' && window.history && typeof window.history.replaceState === 'function') {
            var cleanHref = parsedUrl.pathname + (parsedUrl.search || '') + (parsedUrl.hash || '');
            window.history.replaceState(null, '', cleanHref);
          }
          return;
        }
      }
    } catch (e) {
      // ignore URL parse / history errors
    }

    try {
      var winName = typeof window !== 'undefined' ? String(window.name || '') : '';
      if (winName === PUBLISH_POPUP_WINDOW_NAME) {
        var existingSess = getLocalRunnerToken();
        var globalToken = String(GM_getValue(QUEUE_RUNNER_TOKEN_KEY, '') || '');
        if (!existingSess && globalToken && GM_getValue(QUEUE_RUNNER_MODE_KEY, '') === 'popup') {
          setLocalRunnerIdentity(globalToken);
        }
      } else if (winName.indexOf(RUNNER_WINDOW_NAME_PREFIX) === 0) {
        var fromName = winName.slice(RUNNER_WINDOW_NAME_PREFIX.length);
        if (fromName && !getLocalRunnerToken()) {
          setLocalRunnerIdentity(fromName);
        }
      }
    } catch (e2) {
      // ignore
    }
  }

  function touchRunnerHeartbeat() {
    try {
      GM_setValue(QUEUE_HEARTBEAT_KEY, Date.now());
    } catch (e) {
      // ignore
    }
  }

  function claimQueueRunnerForCurrentTab(preferredToken) {
    var currentGlobal = String(GM_getValue(QUEUE_RUNNER_TOKEN_KEY, '') || '');
    var currentLocal = getLocalRunnerToken();
    var token =
      preferredToken ||
      (currentLocal && currentLocal === currentGlobal ? currentLocal : '') ||
      generateRunnerToken();
    setLocalRunnerIdentity(token);
    var winName = '';
    try { winName = String(window.name || ''); } catch (e) {}
    var mode = winName === PUBLISH_POPUP_WINDOW_NAME ? 'popup' : 'tab';
    GM_setValue(QUEUE_RUNNER_TOKEN_KEY, token);
    GM_setValue(QUEUE_RUNNER_MODE_KEY, mode);
    GM_setValue(QUEUE_LAUNCHED_AT_KEY, Date.now());
    touchRunnerHeartbeat();
    return token;
  }

  function stopRunnerHeartbeatLoop() {
    if (runnerHeartbeatTimer) {
      clearInterval(runnerHeartbeatTimer);
      runnerHeartbeatTimer = null;
    }
  }

  function releaseQueueRunnerFromCurrentTab(clearGlobal) {
    stopRunnerHeartbeatLoop();
    var prevLocal = getLocalRunnerToken();
    localRunnerToken = '';
    memoryStepAttempts = {};
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.removeItem(RUNNER_SESSION_STORAGE_KEY);
        window.sessionStorage.removeItem(RUNNER_STEP_ATTEMPTS_SESSION_KEY);
      }
    } catch (e) {}
    try {
      if (typeof window !== 'undefined' && String(window.name || '').indexOf(RUNNER_WINDOW_NAME_PREFIX) === 0) {
        window.name = '';
      }
    } catch (e2) {}
    if (clearGlobal) {
      var globalToken = String(GM_getValue(QUEUE_RUNNER_TOKEN_KEY, '') || '');
      if (!prevLocal || !globalToken || globalToken === prevLocal) {
        GM_setValue(QUEUE_RUNNER_TOKEN_KEY, '');
        GM_setValue(QUEUE_HEARTBEAT_KEY, 0);
      }
    }
  }

  function isThisTabQueueRunner() {
    var activeToken = String(GM_getValue(QUEUE_RUNNER_TOKEN_KEY, '') || '');
    var winName = '';
    try {
      winName = typeof window !== 'undefined' ? String(window.name || '') : '';
    } catch (e) {}

    if (!activeToken) {
      // Fallback wyłącznie dla nazwanego okna popup przy aktualizacji w locie ze starszej wersji
      return winName === PUBLISH_POPUP_WINDOW_NAME;
    }

    var hasValidWindowName =
      winName === PUBLISH_POPUP_WINDOW_NAME ||
      winName === RUNNER_WINDOW_NAME_PREFIX + activeToken;

    var hasSessionStorage = false;
    var sessToken = '';
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        hasSessionStorage = true;
        sessToken = String(window.sessionStorage.getItem(RUNNER_SESSION_STORAGE_KEY) || '');
      }
    } catch (e2) {
      hasSessionStorage = false;
    }

    if (hasSessionStorage) {
      if (sessToken === activeToken && hasValidWindowName) {
        return true;
      }
      if (!sessToken && winName === PUBLISH_POPUP_WINDOW_NAME && GM_getValue(QUEUE_RUNNER_MODE_KEY, '') === 'popup') {
        setLocalRunnerIdentity(activeToken);
        return true;
      }
      return false;
    }

    return Boolean(hasValidWindowName || localRunnerToken === activeToken);
  }

  function canThisTabRunAutoUploadBridge() {
    if (isThisTabQueueRunner()) return true;
    var activeToken = String(GM_getValue(QUEUE_RUNNER_TOKEN_KEY, '') || '');
    if (!activeToken) {
      claimQueueRunnerForCurrentTab();
      return true;
    }
    if (GM_getValue(ACTIVE_KEY, false)) {
      return false;
    }
    var launchedAt = Number(GM_getValue(QUEUE_LAUNCHED_AT_KEY, 0)) || 0;
    var lastHb = Number(GM_getValue(QUEUE_HEARTBEAT_KEY, 0)) || 0;
    var freshest = Math.max(launchedAt, lastHb);
    if (freshest > 0 && Date.now() - freshest < RUNNER_LAUNCH_CLAIM_TTL_MS) {
      return false;
    }
    claimQueueRunnerForCurrentTab();
    return true;
  }

  function readStepAttemptsMap() {
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        var raw = window.sessionStorage.getItem(RUNNER_STEP_ATTEMPTS_SESSION_KEY);
        var parsed = safeParse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (e) {}
    return Object.assign({}, memoryStepAttempts);
  }

  function writeStepAttemptsMap(mapObj) {
    memoryStepAttempts = Object.assign({}, mapObj || {});
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(RUNNER_STEP_ATTEMPTS_SESSION_KEY, JSON.stringify(memoryStepAttempts));
      }
    } catch (e) {}
  }

  function getStepAttemptCount(attemptKey) {
    if (!attemptKey) return 0;
    var mapObj = readStepAttemptsMap();
    return Number(mapObj[attemptKey]) || 0;
  }

  function incStepAttemptCount(attemptKey) {
    if (!attemptKey) return 1;
    var mapObj = readStepAttemptsMap();
    var next = (Number(mapObj[attemptKey]) || 0) + 1;
    mapObj[attemptKey] = next;
    writeStepAttemptsMap(mapObj);
    return next;
  }

  function clearStepAttemptCountsForUrl(urlStr) {
    if (!urlStr) return;
    var mapObj = readStepAttemptsMap();
    var prefixes = ['5xx:', 'rl:', 'bounce:'];
    var changed = false;
    for (var i = 0; i < prefixes.length; i++) {
      var k = prefixes[i] + urlStr;
      if (Object.prototype.hasOwnProperty.call(mapObj, k)) {
        delete mapObj[k];
        changed = true;
      }
    }
    if (changed) writeStepAttemptsMap(mapObj);
  }

  function getPostedQueueUrlsSet() {
    var list = GM_getValue(QUEUE_POSTED_URLS_KEY, []);
    return new Set(Array.isArray(list) ? list : []);
  }

  function isQueueUrlAlreadyPosted(urlStr) {
    if (!urlStr) return false;
    return getPostedQueueUrlsSet().has(urlStr);
  }

  function pruneAlreadyPostedFromQueue() {
    var currentQueue = GM_getValue(QUEUE_KEY, []);
    if (!Array.isArray(currentQueue) || !currentQueue.length) return [];
    var postedSet = getPostedQueueUrlsSet();
    if (postedSet.size === 0) return currentQueue;
    var filtered = currentQueue.filter(function (u) { return !postedSet.has(u); });
    if (filtered.length !== currentQueue.length) {
      GM_setValue(QUEUE_KEY, filtered);
    }
    return filtered;
  }

  consumeRunnerTokenFromUrl();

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

  function isComposePage() {
    return location.pathname.toLowerCase().indexOf('/compose') !== -1;
  }

  function isDraftsPage() {
    var p = location.pathname.toLowerCase();
    return p.indexOf('/account/drafts') === 0 && p.indexOf('/compose') === -1;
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
    await gmSetAsync(REPLACE_DELETED_BUNDLE_KEY, '');
    await gmSetAsync(AUTO_STARTED_BUNDLE_KEY, '');
    try {
      GM_setValue(VISITS_INJECTED_BUNDLE_KEY, '');
      GM_setValue(REPLACE_DELETED_BUNDLE_KEY, '');
      GM_setValue(AUTO_STARTED_BUNDLE_KEY, '');
    } catch (e) {}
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
          finish({ alertText: hasNewAlert ? alertText : '', addedDrafts: addedDrafts, timedOut: false });
          return;
        }
        if (elapsed >= (timeoutMs || 9000)) {
          finish({ alertText: hasNewAlert ? alertText : '', addedDrafts: addedDrafts, timedOut: true });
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
    bridgeUploadBusyCount += 1;
    try {
      var manifest = await loadManifestAsync();
      if (!manifest || !manifest.visitsText) {
        return { ok: false, reason: 'Brak oczekujacej paczki z Jezykk.' };
      }
      var input = await waitForVisitsFileInput(5000);
      if (!input) {
        return { ok: false, reason: 'Nie znaleziono pola input#fileUpload na stronie draftow.' };
      }

      var prevDraftCount = queryAllFirst(SELECTORS.draftItem).length;
      if (prevDraftCount === 0) {
        hadDraftItemsOnPage = false;
      }
      var prevAlertText = getAlertContainerText();

      var file = createTextFile(manifest.visitsText, manifest.fileName || 'geocache_visits.txt');
      setInputFiles(input, [file]);

      if (manifest.bundleId) {
        await gmSetAsync(VISITS_INJECTED_BUNDLE_KEY, manifest.bundleId);
        try { GM_setValue(VISITS_INJECTED_BUNDLE_KEY, manifest.bundleId); } catch (e) {}
      }

      // Geocaching.com na /account/drafts automatycznie wysyla plik AJAX-em po zdarzeniu change na #fileUpload
      var feedbackTimeoutMs = Math.max(12000, Math.min(35000, (Number(manifest.draftCount) || 0) * 65));
      var feedback = await waitForDraftsUploadFeedback(prevDraftCount, prevAlertText, feedbackTimeoutMs);

      return {
        ok: true,
        fileName: file.name,
        draftCount: manifest.draftCount,
        alertText: feedback.alertText,
        addedDrafts: feedback.addedDrafts,
        timedOut: feedback.timedOut
      };
    } finally {
      bridgeUploadBusyCount = Math.max(0, bridgeUploadBusyCount - 1);
    }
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
    var matches = raw.toUpperCase().match(GC_CODE_GLOBAL_RE) || [];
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
    return extractGcFromUrlShared(urlStr);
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
        'Brak przycisku Favorite Point (np. inny typ logu, własny kesz lub FP już przyznany)'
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

  var initialDocumentTitle = typeof document !== 'undefined' ? document.title : '';

  function getActiveQueueOptions() {
    var raw = GM_getValue(QUEUE_OPTIONS_KEY, '');
    return normalizeQueueOptions(safeParse(raw));
  }

  function getFailedItemsForStatus() {
    var rawFailed = GM_getValue(FAILED_KEY, []);
    if (!Array.isArray(rawFailed)) return [];
    return rawFailed.map(function (item) {
      return {
        code: (item && (item.code || extractGcFromUrl(item.url))) || '?',
        reason: (item && (item.reason || item.error)) || 'Nieznany błąd'
      };
    });
  }

  function estimateEtaSeconds(remainingCount, opts) {
    var rem = Math.max(0, Number(remainingCount) || 0);
    if (rem <= 0) return 0;
    var perLogSec = 8;
    var cooldowns = 0;
    if (opts && opts.cooldownEvery > 0 && opts.cooldownSeconds > 0 && rem > opts.cooldownEvery) {
      cooldowns = Math.floor((rem - 1) / opts.cooldownEvery) * opts.cooldownSeconds;
    }
    return rem * perLogSec + cooldowns;
  }

  function formatEtaLabel(etaSec) {
    var s = Math.max(0, Math.round(Number(etaSec) || 0));
    if (s < 60) return '~' + s + ' s';
    var mins = Math.round(s / 60);
    if (mins < 60) return '~' + mins + ' min';
    var h = Math.floor(mins / 60);
    var m = mins % 60;
    return '~' + h + ' h' + (m > 0 ? ' ' + m + ' min' : '');
  }

  function restoreDocumentTitle() {
    try {
      if (initialDocumentTitle && typeof document !== 'undefined') {
        document.title = initialDocumentTitle;
      }
    } catch (e) {
      // ignore
    }
  }

  function updateDocumentTitleForQueue(status) {
    try {
      if (typeof document === 'undefined' || !status) return;
      if (!initialDocumentTitle && document.title) {
        initialDocumentTitle = document.title;
      }
      var total = Number(status.total) || 0;
      var done = Number(status.completed) || 0;
      if (status.state === 'running') {
        var codePart = status.currentCode ? ' ' + status.currentCode : '';
        var etaPart = status.etaSeconds ? ' · ' + formatEtaLabel(status.etaSeconds) : '';
        document.title = '[' + done + '/' + total + ']' + codePart + etaPart + ' — Jeżykk';
      } else if (status.state === 'cooldown') {
        var leftSec = Math.max(0, Math.ceil(((status.cooldownUntil || 0) - Date.now()) / 1000));
        document.title = '[PRZERWA ' + leftSec + 's · ' + done + '/' + total + '] — Jeżykk';
      } else if (status.state === 'paused') {
        document.title = '[PAUZA ' + done + '/' + total + '] — Jeżykk';
      } else {
        restoreDocumentTitle();
      }
    } catch (e) {
      // ignore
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
    var failedItems = getFailedItemsForStatus();
    var totalCount = Number(GM_getValue(QUEUE_TOTAL_KEY, 0)) || 0;
    var completedCount = Number(GM_getValue(QUEUE_COMPLETED_KEY, 0)) || 0;

    var lines = [headerText];

    if (totalCount > 0) {
      lines.push('');
      lines.push('Postęp: opublikowano ' + completedCount + ' / ' + totalCount + (failedItems.length > 0 ? ' (pominięto/błędy: ' + failedItems.length + ')' : ''));
    }

    if (failedItems.length > 0) {
      lines.push('');
      lines.push('--- Pominięte / błędne drafty (' + failedItems.length + ') ---');
      failedItems.slice(0, 20).forEach(function (item) {
        lines.push('• ' + item.code + ' - ' + item.reason);
      });
      if (failedItems.length > 20) {
        lines.push('… oraz ' + (failedItems.length - 20) + ' więcej (pełna lista w konsoli i na stronie draftów).');
      }
      console.warn('[GC Drafts Auto] Lista pominiętych/błędnych draftów:', failedItems);
    }

    if (favs.length > 0 || awarded.length > 0 || favFailed.length > 0) {
      lines.push('');
      lines.push('--- Podsumowanie FP ---');
      lines.push('Przyznano FP: ' + awarded.length);

      if (favFailed.length > 0) {
        lines.push('Nie udało się przyznać FP (' + favFailed.length + '):');
        favFailed.forEach(function (item) {
          lines.push('• ' + item.gc + ' - ' + item.reason);
        });
        console.warn('[GC Drafts Auto] Lista nieudanych FP:', favFailed);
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
          lines.push('Nieprzetworzone FP w zatrzymanej kolejce (' + pendingFavs.length + '): ' + pendingFavs.join(', '));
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

  function stopQueue(reason, options) {
    var opts = options || {};
    GM_setValue(ACTIVE_KEY, false);
    GM_setValue(QUEUE_PAUSED_KEY, false);
    GM_setValue(ACTIVE_STEP_URL_KEY, '');
    GM_setValue(LAST_ADVANCE_AT_KEY, 0);
    GM_setValue(QUEUE_COOLDOWN_UNTIL_KEY, 0);
    GM_setValue(QUEUE_CONSECUTIVE_ERRORS_KEY, 0);
    GM_setValue(QUEUE_POSTED_URLS_KEY, []);
    releaseQueueRunnerFromCurrentTab(true);
    var floatingPanel = document.getElementById('gc-queue-control-panel');
    if (floatingPanel) floatingPanel.remove();
    var floating = document.getElementById('gc-stop-queue-btn');
    if (floating) floating.remove();
    restoreDocumentTitle();
    if (!opts.keepStatus) {
      writeQueueStatus({
        state: 'idle',
        cooldownUntil: 0,
        etaSeconds: 0,
        message: reason || ''
      });
    }
    if (reason) console.warn('[GC Drafts Auto] Stopped:', reason);
  }

  async function finishQueueAndCleanup(headerText) {
    var totalCount = Number(GM_getValue(QUEUE_TOTAL_KEY, 0)) || 0;
    var completedCount = Number(GM_getValue(QUEUE_COMPLETED_KEY, 0)) || 0;
    var failedItems = getFailedItemsForStatus();
    var finalHeader =
      failedItems.length > 0
        ? 'Kolejka zakończona z pominiętymi wpisami (' + completedCount + '/' + (totalCount || completedCount + failedItems.length) + ', błędów: ' + failedItems.length + ').'
        : headerText;
    var summary = buildQueueSummaryMessage(finalHeader);
    stopQueue(null, { keepStatus: true });
    GM_setValue(QUEUE_KEY, []);
    GM_setValue(FAILED_KEY, []);
    GM_setValue(QUEUE_POSTED_URLS_KEY, []);
    GM_setValue(QUEUE_TOTAL_KEY, 0);
    GM_setValue(QUEUE_COMPLETED_KEY, 0);
    clearFavData();
    await clearBridgeBundle();
    writeQueueStatus({
      state: 'completed',
      total: totalCount || completedCount + failedItems.length,
      completed: completedCount,
      failed: failedItems.length,
      failedItems: failedItems,
      currentCode: '',
      cooldownUntil: 0,
      etaSeconds: 0,
      lastError: failedItems.length > 0 ? failedItems[0].reason : null,
      message: finalHeader
    });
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
      '  background: #FAF8F4 !important;',
      '  border: 1px solid #E2DDD3 !important;',
      '  border-radius: 8px !important;',
      '  box-sizing: border-box !important;',
      '}',

      '#gc-auto-panels.gc-auto-floating .gc-auto-bar {',
      '  box-shadow: 0 4px 16px rgba(24, 24, 27, 0.14) !important;',
      '}',

      '.gc-auto-bar .gc-auto-btn {',
      '  display: inline-flex !important;',
      '  align-items: center !important;',
      '  justify-content: center !important;',
      '  gap: 5px !important;',
      '  height: 30px !important;',
      '  padding: 0 11px !important;',
      '  border-radius: 6px !important;',
      '  border: 1px solid #D8D1C4 !important;',
      '  background: #FFFFFF !important;',
      '  color: #36332E !important;',
      '  font-family: inherit !important;',
      '  font-size: 12px !important;',
      '  font-weight: 600 !important;',
      '  line-height: 1 !important;',
      '  text-decoration: none !important;',
      '  cursor: pointer !important;',
      '  white-space: nowrap !important;',
      '  box-shadow: none !important;',
      '  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn:active:not(:disabled) { transform: translateY(0.5px) !important; }',
      '.gc-auto-bar .gc-auto-btn:disabled { opacity: 0.45 !important; cursor: not-allowed !important; }',

      '.gc-auto-bar .gc-auto-btn-fav {',
      '  background: #FFFFFF !important;',
      '  border-color: #D8D1C4 !important;',
      '  color: #36332E !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-fav:hover:not(:disabled) {',
      '  background: #F4F0E8 !important;',
      '  border-color: #B9AF9D !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-fav.has-favs {',
      '  background: #F0FDF4 !important;',
      '  border-color: #86EFAC !important;',
      '  color: #166534 !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-fav.has-favs:hover:not(:disabled) {',
      '  background: #DCFCE7 !important;',
      '  border-color: #4ADE80 !important;',
      '}',

      '.gc-auto-bar .gc-auto-btn-photos {',
      '  background: #FFFFFF !important;',
      '  border-color: #D8D1C4 !important;',
      '  color: #36332E !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-photos:hover:not(:disabled) {',
      '  background: #F4F0E8 !important;',
      '  border-color: #B9AF9D !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-photos.has-photos {',
      '  background: #F7EFE4 !important;',
      '  border-color: #D2B187 !important;',
      '  color: #7A4F20 !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-photos.has-photos:hover:not(:disabled) {',
      '  background: #EFE2CF !important;',
      '  border-color: #B58852 !important;',
      '}',

      '.gc-auto-bar .gc-auto-btn-primary {',
      '  background: #15803D !important;',
      '  border-color: #15803D !important;',
      '  color: #FFFFFF !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-primary:hover:not(:disabled) {',
      '  background: #166534 !important;',
      '  border-color: #166534 !important;',
      '}',

      '.gc-auto-bar .gc-auto-btn-studio {',
      '  background: #94632D !important;',
      '  border-color: #94632D !important;',
      '  color: #FFFFFF !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-studio:hover:not(:disabled) {',
      '  background: #7A5022 !important;',
      '  border-color: #7A5022 !important;',
      '}',

      '.gc-studio-split-wrap {',
      '  position: relative !important;',
      '  display: inline-flex !important;',
      '  align-items: stretch !important;',
      '}',
      '.gc-studio-split-wrap .gc-auto-btn-studio-main {',
      '  border-top-right-radius: 0 !important;',
      '  border-bottom-right-radius: 0 !important;',
      '  border-right: 1px solid rgba(255, 255, 255, 0.28) !important;',
      '  gap: 6px !important;',
      '}',
      '.gc-studio-btn-icon {',
      '  display: inline-flex !important;',
      '  align-items: center !important;',
      '  justify-content: center !important;',
      '  width: 14px !important;',
      '  height: 14px !important;',
      '  flex-shrink: 0 !important;',
      '  opacity: 0.95 !important;',
      '}',
      '.gc-studio-btn-icon svg {',
      '  width: 14px !important;',
      '  height: 14px !important;',
      '  display: block !important;',
      '}',
      '.gc-studio-btn-arrow {',
      '  display: inline-flex !important;',
      '  align-items: center !important;',
      '  justify-content: center !important;',
      '  width: 11px !important;',
      '  height: 11px !important;',
      '  flex-shrink: 0 !important;',
      '  opacity: 0.9 !important;',
      '  transition: transform 0.14s ease !important;',
      '}',
      '.gc-studio-btn-arrow svg {',
      '  width: 11px !important;',
      '  height: 11px !important;',
      '  display: block !important;',
      '}',
      '.gc-studio-split-wrap .gc-auto-btn-studio-caret[aria-expanded="true"] .gc-studio-btn-arrow {',
      '  transform: rotate(180deg) !important;',
      '}',
      '.gc-studio-split-wrap .gc-auto-btn-studio-caret {',
      '  border-top-left-radius: 0 !important;',
      '  border-bottom-left-radius: 0 !important;',
      '  border-left: none !important;',
      '  padding: 0 7px 0 8px !important;',
      '  gap: 3px !important;',
      '  min-width: 38px !important;',
      '  display: inline-flex !important;',
      '  align-items: center !important;',
      '  justify-content: center !important;',
      '}',
      '.gc-studio-dropdown {',
      '  position: absolute !important;',
      '  left: 0 !important;',
      '  top: calc(100% + 4px) !important;',
      '  z-index: 99999 !important;',
      '  min-width: 285px !important;',
      '  background: #FFFFFF !important;',
      '  border: 1px solid #DECBB2 !important;',
      '  border-radius: 9px !important;',
      '  box-shadow: 0 10px 26px rgba(31, 41, 55, 0.16) !important;',
      '  padding: 5px !important;',
      '  display: none !important;',
      '  flex-direction: column !important;',
      '  gap: 2px !important;',
      '}',
      '.gc-studio-dropdown.is-open {',
      '  display: flex !important;',
      '}',
      '.gc-studio-dropdown-header {',
      '  padding: 4px 8px 5px 8px !important;',
      '  font-family: system-ui, -apple-system, sans-serif !important;',
      '  font-size: 10px !important;',
      '  font-weight: 700 !important;',
      '  text-transform: uppercase !important;',
      '  letter-spacing: 0.04em !important;',
      '  color: #8C7B68 !important;',
      '  border-bottom: 1px solid #F1EAE0 !important;',
      '  margin-bottom: 2px !important;',
      '}',
      '.gc-studio-dropdown-item {',
      '  appearance: none !important;',
      '  border: 1px solid transparent !important;',
      '  background: transparent !important;',
      '  text-align: left !important;',
      '  padding: 7px 8px !important;',
      '  border-radius: 6px !important;',
      '  cursor: pointer !important;',
      '  display: flex !important;',
      '  flex-direction: row !important;',
      '  align-items: flex-start !important;',
      '  gap: 8px !important;',
      '  font-family: system-ui, -apple-system, sans-serif !important;',
      '  color: #1F2937 !important;',
      '  line-height: 1.25 !important;',
      '  transition: background-color 0.12s ease, border-color 0.12s ease !important;',
      '}',
      '.gc-studio-dropdown-item:hover:not(:disabled) {',
      '  background: #FBF4E8 !important;',
      '}',
      '.gc-studio-dropdown-item.is-selected {',
      '  background: #FAF3E6 !important;',
      '  border-color: #E2CCA9 !important;',
      '}',
      '.gc-studio-check {',
      '  width: 15px !important;',
      '  height: 15px !important;',
      '  margin-top: 1px !important;',
      '  border-radius: 4px !important;',
      '  border: 1.5px solid #C7B9A5 !important;',
      '  background: #FFFFFF !important;',
      '  display: inline-flex !important;',
      '  align-items: center !important;',
      '  justify-content: center !important;',
      '  flex-shrink: 0 !important;',
      '  color: #FFFFFF !important;',
      '  font-size: 10px !important;',
      '  font-weight: 800 !important;',
      '  line-height: 1 !important;',
      '}',
      '.gc-studio-dropdown-item.is-selected .gc-studio-check {',
      '  background: #94632D !important;',
      '  border-color: #94632D !important;',
      '}',
      '.gc-studio-item-icon {',
      '  display: inline-flex !important;',
      '  align-items: center !important;',
      '  justify-content: center !important;',
      '  width: 15px !important;',
      '  height: 15px !important;',
      '  margin-top: 1px !important;',
      '  flex-shrink: 0 !important;',
      '  color: #7A4F20 !important;',
      '}',
      '.gc-studio-item-icon svg {',
      '  width: 15px !important;',
      '  height: 15px !important;',
      '  display: block !important;',
      '}',
      '.gc-studio-item-text {',
      '  display: flex !important;',
      '  flex-direction: column !important;',
      '  gap: 2px !important;',
      '  min-width: 0 !important;',
      '}',
      '.gc-studio-dropdown-title {',
      '  font-size: 12px !important;',
      '  font-weight: 700 !important;',
      '  color: #5C3B17 !important;',
      '}',
      '.gc-studio-dropdown-desc {',
      '  font-size: 11px !important;',
      '  font-weight: 400 !important;',
      '  color: #6B7280 !important;',
      '}',

      '#gc-studio-toolbar .gc-auto-btn-danger {',
      '  margin-left: auto !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-danger {',
      '  background: #FFFFFF !important;',
      '  border-color: #E5C5C5 !important;',
      '  color: #B91C1C !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-danger:hover:not(:disabled) {',
      '  background: #FEF2F2 !important;',
      '  border-color: #EF4444 !important;',
      '  color: #991B1B !important;',
      '}',

      '#gc-bridge-upload-banner {',
      '  width: 100% !important;',
      '  box-sizing: border-box !important;',
      '  margin: 10px 0 6px 0 !important;',
      '  padding: 9px 12px !important;',
      '  background: #FAF5EC !important;',
      '  border: 1px solid #DECBB2 !important;',
      '  border-radius: 8px !important;',
      '  color: #5C3B17 !important;',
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
      '  padding: 0 11px !important;',
      '  border-radius: 6px !important;',
      '  border: 1px solid #94632D !important;',
      '  background: #94632D !important;',
      '  color: #FFFFFF !important;',
      '  font-size: 12px !important;',
      '  font-weight: 600 !important;',
      '  cursor: pointer !important;',
      '}',
      '#gc-bridge-upload-banner button:hover:not(:disabled) {',
      '  background: #7A5022 !important;',
      '  border-color: #7A5022 !important;',
      '}',
      '#gc-bridge-upload-banner button.gc-bridge-clear-btn {',
      '  background: #FFFFFF !important;',
      '  border-color: #E5C5C5 !important;',
      '  color: #B91C1C !important;',
      '}',
      '#gc-bridge-upload-banner button.gc-bridge-clear-btn:hover:not(:disabled) {',
      '  background: #FEF2F2 !important;',
      '  border-color: #EF4444 !important;',
      '}'
    ].join('\n');
    document.head.appendChild(style);
  }

  // --- SEKCJA 1: POMOCNIKI LISTY DRAFTOW ---

  function getGcCodeFromDraftItem(itemEl) {
    if (!itemEl) return null;
    var attrCode = itemEl.getAttribute('code');
    if (attrCode && GC_CODE_EXACT_CI_RE.test(attrCode.trim())) {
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

    // Polish & English textual dates e.g. "22 gru 2026" or "23.Dec.2026 23:17"
    var textMonths = {
      sty: 0, stycz: 0, jan: 0,
      lut: 1, feb: 1,
      mar: 2,
      kwi: 3, apr: 3,
      maj: 4, may: 4,
      cze: 5, jun: 5,
      lip: 6, jul: 6,
      sie: 7, aug: 7,
      wrz: 8, sep: 8,
      paz: 9, 'paź': 9, oct: 9,
      lis: 10, nov: 10,
      gru: 11, dec: 11
    };
    var txtDateMatch = str.toLowerCase().match(/(\d{1,2})[.\s]+([a-ząćęłńóśźż]{3,})[.\s]+(\d{4})(?:[,\s]+(\d{1,2}):(\d{2}))?/i);
    if (txtDateMatch) {
      var mKey = txtDateMatch[2].slice(0, 3);
      if (textMonths[mKey] !== undefined) {
        return formatDateToFieldNoteUtc(
          new Date(
            parseInt(txtDateMatch[3], 10),
            textMonths[mKey],
            parseInt(txtDateMatch[1], 10),
            txtDateMatch[4] ? parseInt(txtDateMatch[4], 10) : 12,
            txtDateMatch[5] ? parseInt(txtDateMatch[5], 10) : 0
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
    var m2 = String(urlStr).match(/[?&](?:dGuid|guid)=([a-z0-9-]+)/i);
    if (m2) return m2[1].toLowerCase();
    return '';
  }

  function extractDraftRefCodeFromUrl(urlStr) {
    if (!urlStr) return '';
    var m = String(urlStr).match(/[?&]d=([A-Z0-9]{4,20})/i);
    return m ? m[1].toUpperCase() : '';
  }

  function looksLikeTruncatedDraftPreview(text) {
    var trimmed = String(text || '').trim();
    if (!trimmed) return false;
    return /(?:\.{3}|…)\s*$/.test(trimmed);
  }

  function stripTrailingPreviewEllipsis(text) {
    return String(text || '')
      .replace(/[ \t\r\n]*(?:\.{3}|…)\s*$/, '')
      .replace(/[ \t]+$/, '');
  }

  var GC_WPT_TYPE_MAP = {
    '2': 'Traditional Cache',
    '3': 'Multi-cache',
    '4': 'Virtual Cache',
    '5': 'Letterbox Hybrid',
    '6': 'Event Cache',
    '8': 'Unknown Cache',
    '9': 'Project APE Cache',
    '11': 'Webcam Cache',
    '12': 'Locationless Cache',
    '13': 'Cache In Trash Out Event',
    '137': 'EarthCache',
    '453': 'Mega-Event Cache',
    '1304': 'GPS Adventures Exhibit',
    '1858': 'Wherigo Cache',
    '3653': 'Community Celebration Event',
    '3773': 'Geocaching HQ',
    '3774': 'Geocaching HQ Celebration',
    '4738': 'Geocaching HQ Block Party',
    '7005': 'Giga-Event Cache'
  };

  function normalizeGcCacheType(rawType, rawTypeId) {
    var idVal = rawTypeId;
    var textVal = '';

    if (rawType && typeof rawType === 'object') {
      if (idVal === undefined || idVal === null || idVal === '') {
        idVal = rawType.id || rawType.geocacheTypeId || rawType.wptTypeId;
      }
      textVal = String(rawType.name || rawType.text || rawType.label || '').trim();
    } else if (typeof rawType === 'number') {
      if (idVal === undefined || idVal === null || idVal === '') {
        idVal = rawType;
      }
    } else if (typeof rawType === 'string') {
      var trimmed = rawType.trim();
      if (/^\d+$/.test(trimmed)) {
        if (idVal === undefined || idVal === null || idVal === '') {
          idVal = trimmed;
        }
      } else {
        textVal = trimmed;
      }
    }

    if (idVal !== undefined && idVal !== null && String(idVal).trim() !== '') {
      var byId = GC_WPT_TYPE_MAP[String(idVal).trim()];
      if (byId) return byId;
    }

    if (!textVal) return '';

    // Wyciągnij ewentualny numer typu ze ścieżki ikony np. WptTypes/2.gif, cache-types.svg#icon-8
    var iconNumMatch = textVal.match(/(?:wpttypes\/(?:sm\/)?|cache-types[^#]*#icon-|#icon-cache-)(\d+)/i);
    if (iconNumMatch && GC_WPT_TYPE_MAP[iconNumMatch[1]]) {
      return GC_WPT_TYPE_MAP[iconNumMatch[1]];
    }

    var n = textVal.toLowerCase();
    if (n.indexOf('traditional') !== -1 || n.indexOf('tradycyjn') !== -1) return 'Traditional Cache';
    if (n.indexOf('multi') !== -1) return 'Multi-cache';
    if (n.indexOf('unknown') !== -1 || n.indexOf('mystery') !== -1 || n.indexOf('zagadkow') !== -1 || n.indexOf('tajemnicz') !== -1) return 'Unknown Cache';
    if (n.indexOf('earth') !== -1) return 'EarthCache';
    if (n.indexOf('letterbox') !== -1 || n.indexOf('skrzynka na listy') !== -1) return 'Letterbox Hybrid';
    if (n.indexOf('wherigo') !== -1) return 'Wherigo Cache';
    if (n.indexOf('virtual') !== -1 || n.indexOf('wirtualn') !== -1) return 'Virtual Cache';
    if (n.indexOf('trash out') !== -1 || n.indexOf('cito') !== -1) return 'Cache In Trash Out Event';
    if (n.indexOf('giga') !== -1) return 'Giga-Event Cache';
    if (n.indexOf('mega') !== -1) return 'Mega-Event Cache';
    if (n.indexOf('community celebration') !== -1 || n.indexOf('święto społeczności') !== -1) return 'Community Celebration Event';
    if (n.indexOf('block party') !== -1) return 'Geocaching HQ Block Party';
    if (n.indexOf('hq celebration') !== -1) return 'Geocaching HQ Celebration';
    if (n.indexOf('geocaching hq') !== -1) return 'Geocaching HQ';
    if (n.indexOf('gps adventures') !== -1) return 'GPS Adventures Exhibit';
    if (n.indexOf('project ape') !== -1) return 'Project APE Cache';
    if (n.indexOf('webcam') !== -1 || n.indexOf('kamera') !== -1) return 'Webcam Cache';
    if (n.indexOf('locationless') !== -1) return 'Locationless Cache';
    if (n.indexOf('event') !== -1 || n.indexOf('wydarzenie') !== -1) return 'Event Cache';
    return '';
  }

  function normalizeApiDraftRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;

    var codeCandidate =
      raw.geocacheCode ||
      raw.cacheCode ||
      (raw.geocache && (raw.geocache.referenceCode || raw.geocache.code)) ||
      (typeof raw.referenceCode === 'string' && GC_CODE_EXACT_CI_RE.test(raw.referenceCode) ? raw.referenceCode : '') ||
      (typeof raw.code === 'string' && GC_CODE_EXACT_CI_RE.test(raw.code) ? raw.code : '');

    if (!codeCandidate) return null;
    var code = String(codeCandidate).trim().toUpperCase();
    if (!GC_CODE_EXACT_RE.test(code)) return null;

    var guid = String(
      raw.guid ||
      raw.draftGuid ||
      raw.id ||
      ''
    ).trim().toLowerCase();
    if (guid === code.toLowerCase()) guid = '';

    var draftRefCode = '';
    if (typeof raw.referenceCode === 'string' && raw.referenceCode.trim() && raw.referenceCode.trim().toUpperCase() !== code) {
      draftRefCode = raw.referenceCode.trim().toUpperCase();
    } else if (typeof raw.draftReferenceCode === 'string' && raw.draftReferenceCode.trim()) {
      draftRefCode = raw.draftReferenceCode.trim().toUpperCase();
    }

    var cacheName = String(
      raw.geocacheName ||
      raw.cacheName ||
      (raw.geocache && raw.geocache.name) ||
      raw.name ||
      ''
    ).trim();

    var cacheType = normalizeGcCacheType(
      raw.geocacheType ||
      raw.cacheType ||
      raw.geocacheTypeName ||
      (raw.geocache && (raw.geocache.geocacheType || raw.geocache.type || raw.geocache.cacheType)),
      raw.geocacheTypeId ||
      raw.cacheTypeId ||
      raw.wptTypeId ||
      (raw.geocache && (raw.geocache.geocacheTypeId || raw.geocache.typeId || raw.geocache.wptTypeId))
    );

    var rawUtc = raw.loggedDateUtc || raw.utcDate || raw.dateLoggedUtc;
    var rawLocal =
      raw.dateLoggedGeocacheTime ||
      raw.loggedDate ||
      raw.dateLogged ||
      raw.visitDate ||
      raw.date;
    var timestampUtc = rawUtc
      ? normalizeGcTimestampUtc(rawUtc, true)
      : normalizeGcTimestampUtc(rawLocal, false);

    var type = normalizeGcLogType(
      raw.logType || raw.geocacheLogType || raw.logTypeName || raw.type,
      raw.logTypeId || raw.geocacheLogTypeId || raw.wptLogTypeId
    );

    var fullNoteCandidate =
      raw.note !== undefined && raw.note !== null ? raw.note :
      raw.logText !== undefined && raw.logText !== null ? raw.logText :
      raw.text !== undefined && raw.text !== null ? raw.text :
      raw.comment !== undefined && raw.comment !== null ? raw.comment :
      raw.draftText !== undefined && raw.draftText !== null ? raw.draftText : null;
    var previewCandidate =
      raw.notePreview !== undefined && raw.notePreview !== null ? raw.notePreview :
      raw.preview !== undefined && raw.preview !== null ? raw.preview : null;

    var hasFullNote = fullNoteCandidate !== null;
    var noteRaw = hasFullNote ? fullNoteCandidate : (previewCandidate !== null ? previewCandidate : '');
    var text = String(noteRaw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');

    return {
      guid: guid,
      draftRefCode: draftRefCode,
      code: code,
      cacheName: cacheName,
      cacheType: cacheType,
      timestampUtc: timestampUtc,
      type: type,
      text: text,
      hasFullNote: hasFullNote,
      isTruncated: !hasFullNote && looksLikeTruncatedDraftPreview(text),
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

  function pickPreferredDraftRecord(existing, incoming) {
    if (!existing) return incoming;
    if (!incoming) return existing;
    if (incoming.hasFullNote && !existing.hasFullNote) return incoming;
    if (existing.hasFullNote && !incoming.hasFullNote) return existing;
    if (String(incoming.text || '').length > String(existing.text || '').length) return incoming;
    return existing;
  }

  function recordCapturedApiDrafts(records, sourceUrl) {
    if (!records || !records.length) return;
    if (sourceUrl && /draft/i.test(sourceUrl) && !discoveredDraftsApiUrl) {
      discoveredDraftsApiUrl = sourceUrl;
    }
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (r.guid) {
        capturedApiDraftsByGuid[r.guid] = pickPreferredDraftRecord(capturedApiDraftsByGuid[r.guid], r);
      }
      var existingIdx = -1;
      for (var k = 0; k < capturedApiDraftsList.length; k++) {
        var x = capturedApiDraftsList[k];
        if (
          (r.guid && x.guid && x.guid === r.guid) ||
          (r.draftRefCode && x.draftRefCode && x.draftRefCode === r.draftRefCode) ||
          (!r.guid && !r.draftRefCode && x.code === r.code && x.timestampUtc === r.timestampUtc && x.type === r.type)
        ) {
          existingIdx = k;
          break;
        }
      }
      if (existingIdx === -1) {
        capturedApiDraftsList.push(r);
      } else {
        capturedApiDraftsList[existingIdx] = pickPreferredDraftRecord(capturedApiDraftsList[existingIdx], r);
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

  async function fetchAllDraftsFromApiIfAvailable(preferFullProxy) {
    var endpoints = [];
    if (preferFullProxy) {
      endpoints.push('/api/proxy/web/v1/users/me/drafts?take=100&skip=0');
    }
    if (discoveredDraftsApiUrl) {
      endpoints.push(discoveredDraftsApiUrl);
    }
    endpoints.push('/account/drafts/home/getdrafts?skip=0&take=100');

    var seenUrls = new Set();
    var take = 100;

    for (var eIdx = 0; eIdx < endpoints.length; eIdx++) {
      var ep = endpoints[eIdx];
      if (!ep || seenUrls.has(ep)) continue;
      seenUrls.add(ep);

      try {
        var collected = [];
        var seenIdentity = new Set();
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
            var dedupKey =
              item.guid ||
              item.draftRefCode ||
              (item.code + '|' + item.timestampUtc + '|' + item.type);
            if (!seenIdentity.has(dedupKey)) {
              seenIdentity.add(dedupKey);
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
    var composeUrl = composeLink && composeLink.href ? composeLink.href : '';
    var guid = composeUrl ? extractDraftGuidFromUrl(composeUrl) : '';
    var draftRefCode = composeUrl ? extractDraftRefCodeFromUrl(composeUrl) : '';

    var titleEl = queryFirst(SELECTORS.draftTitle, itemEl);
    var cacheName = titleEl ? (titleEl.textContent || '').replace(/\s+/g, ' ').trim() : '';

    // Wykryj typ skrzynki z dedykowanych ikon/atrybutów typu skrzynki (z pominięciem ikon typu logu)
    var cacheType = '';
    var cacheTypeNodes = itemEl.querySelectorAll(
      '[class*="cache-type"], [class*="cachetype"], [class*="geocache-type"], [data-geocache-type], [data-cache-type], img[src*="WptTypes"], img[src*="cache-types"], svg use, svg title, img[alt], img[title]'
    );
    for (var ct = 0; ct < cacheTypeNodes.length && !cacheType; ct++) {
      var cn = cacheTypeNodes[ct];
      if (cn.closest && cn.closest('[class*="log-type"], [class*="logtype"], .draft-log-type')) {
        continue;
      }
      var cTag = (cn.tagName || '').toLowerCase();
      var candidates = [];
      if (cTag === 'use') {
        var useHref = cn.getAttribute('href') || cn.getAttribute('xlink:href') || '';
        if (useHref) candidates.push(useHref);
      } else if (cTag === 'img') {
        if (cn.src) candidates.push(cn.src);
        if (cn.alt) candidates.push(cn.alt);
        if (cn.title) candidates.push(cn.title);
      } else {
        var dtAttr = cn.getAttribute('data-geocache-type') || cn.getAttribute('data-cache-type') || '';
        if (dtAttr) candidates.push(dtAttr);
        var ariaLbl = cn.getAttribute('aria-label') || cn.getAttribute('title') || '';
        if (ariaLbl) candidates.push(ariaLbl);
        if (cTag === 'title' && cn.textContent) candidates.push(cn.textContent);
      }
      for (var ci = 0; ci < candidates.length && !cacheType; ci++) {
        cacheType = normalizeGcCacheType(candidates[ci]);
      }
    }

    // Wykryj typ logu na podstawie ikon SVG/IMG, klas lub etykiet tekstowych
    var logTypeHints = [];
    var typeNodes = itemEl.querySelectorAll(
      '[class*="log-type"], [class*="logtype"], [data-log-type], .draft-log-type, .draft-type, .meta dt, img[alt], img[title], svg use, svg title'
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
      var metaDd = itemEl.querySelector('.meta dd');
      if (metaDd && metaDd.textContent && metaDd.textContent.trim()) {
        rawDate = metaDd.textContent.replace(/\s+/g, ' ').trim();
      }
    }
    if (!rawDate) {
      var dateEl = itemEl.querySelector('.draft-date, .log-date, .date, [class*="date" i], [data-testid*="date" i]');
      if (dateEl) {
        var tsEl = itemEl.querySelector('.timestamp');
        rawDate = ((dateEl.getAttribute('title') || dateEl.textContent || '') + ' ' + (tsEl ? (tsEl.textContent || '') : '')).trim();
      }
    }
    if (!rawDate) {
      var itemText = itemEl.innerText || itemEl.textContent || '';
      var dateMatch = itemText.match(/\b(\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2})?|\d{1,2}[./]\d{1,2}[./]\d{4}(?:[,\s]+\d{1,2}:\d{2})?|\d{1,2}[.\s]+[A-Za-z]{3,}[.\s]+\d{4}(?:[,\s]+\d{1,2}:\d{2})?)\b/);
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
        if (GC_CODE_EXACT_CI_RE.test(pt)) continue;
        if (/^(\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{4})/.test(pt) && pt.length < 30) continue;
        parts.push(pt);
      }
      text = parts.join('\n');
    }

    var normalizedText = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

    return {
      guid: guid,
      draftRefCode: draftRefCode,
      composeUrl: composeUrl,
      code: code,
      cacheName: cacheName,
      cacheType: cacheType,
      timestampUtc: timestampUtc,
      type: logType,
      text: normalizedText,
      hasFullNote: false,
      isTruncated: looksLikeTruncatedDraftPreview(normalizedText),
      favorite: false,
      fromApi: false
    };
  }

  function extractFullNoteFromSingleDraftJson(json) {
    if (!json || typeof json !== 'object') return null;
    var target = json.data && typeof json.data === 'object' && !Array.isArray(json.data) ? json.data : json;
    var candidates = [target.note, target.logText, target.text, target.comment, target.draftText];
    for (var i = 0; i < candidates.length; i++) {
      if (typeof candidates[i] === 'string') {
        return candidates[i].replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      }
    }
    return null;
  }

  function extractFullNoteFromComposeHtml(html, previewText) {
    if (!html || typeof html !== 'string') return null;
    try {
      var parser = new DOMParser();
      var doc = parser.parseFromString(html, 'text/html');
      var ta = doc.querySelector(
        'textarea[name*="LogText" i], textarea[name*="logText" i], textarea[name*="note" i], textarea#LogText, textarea#gc-log-text, textarea[data-testid*="log" i], textarea'
      );
      if (ta && typeof ta.value === 'string' && ta.value.trim()) {
        return ta.value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      }
    } catch (e) {
      // ignore DOMParser errors
    }

    var jsonFieldPatterns = [
      /"note"\s*:\s*"((?:\\.|[^"\\])*)"/,
      /"logText"\s*:\s*"((?:\\.|[^"\\])*)"/,
      /"draftText"\s*:\s*"((?:\\.|[^"\\])*)"/
    ];
    var cleanPrefix = String(previewText || '').replace(/(?:\.{3}|…)\s*$/, '').trim().slice(0, 24);
    for (var p = 0; p < jsonFieldPatterns.length; p++) {
      var m = html.match(jsonFieldPatterns[p]);
      if (m && m[1]) {
        try {
          var decoded = JSON.parse('"' + m[1] + '"');
          if (typeof decoded === 'string' && decoded.trim()) {
            var norm = decoded.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
            if (!cleanPrefix || norm.indexOf(cleanPrefix) !== -1 || norm.length > cleanPrefix.length) {
              return norm;
            }
          }
        } catch (e) {
          // ignore JSON decode error
        }
      }
    }
    return null;
  }

  async function fetchFullDraftText(item, preferredStrategy) {
    var strategies = [];
    if (item.draftRefCode) {
      strategies.push({
        id: 'proxy-ref',
        kind: 'json',
        url: '/api/proxy/web/v1/users/me/drafts/' + encodeURIComponent(item.draftRefCode)
      });
    }
    if (item.guid) {
      strategies.push({
        id: 'proxy-guid',
        kind: 'json',
        url: '/api/proxy/web/v1/users/me/drafts/' + encodeURIComponent(item.guid)
      });
      strategies.push({
        id: 'home-getdraft',
        kind: 'json',
        url: '/account/drafts/home/getdraft?guid=' + encodeURIComponent(item.guid)
      });
    }
    var composeUrl = item.composeUrl || '';
    if (!composeUrl && item.code && (item.draftRefCode || item.guid)) {
      var qs = 'gc=' + encodeURIComponent(item.code);
      if (item.draftRefCode) qs += '&d=' + encodeURIComponent(item.draftRefCode);
      if (item.guid) qs += '&dGuid=' + encodeURIComponent(item.guid);
      composeUrl = '/account/drafts/home/compose?' + qs;
    }
    if (composeUrl) {
      strategies.push({
        id: 'compose-html',
        kind: 'html',
        url: composeUrl
      });
    }

    if (preferredStrategy) {
      strategies.sort(function (a, b) {
        if (a.id === preferredStrategy) return -1;
        if (b.id === preferredStrategy) return 1;
        return 0;
      });
    }

    for (var s = 0; s < strategies.length; s++) {
      var st = strategies[s];
      try {
        var res = await fetch(st.url, {
          method: 'GET',
          credentials: 'same-origin',
          headers: st.kind === 'json' ? { Accept: 'application/json' } : { Accept: 'text/html' }
        });
        if (res.status === 429 || res.status === 403) {
          return { ok: false, rateLimited: true };
        }
        if (!res.ok) continue;

        if (st.kind === 'json') {
          var ct = (res.headers.get('content-type') || '').toLowerCase();
          if (ct.indexOf('json') === -1) continue;
          var json = await res.json();
          var fullJsonText = extractFullNoteFromSingleDraftJson(json);
          if (fullJsonText !== null) {
            return { ok: true, text: fullJsonText, strategy: st.id };
          }
        } else {
          var html = await res.text();
          var fullHtmlText = extractFullNoteFromComposeHtml(html, item.text);
          if (fullHtmlText !== null && !looksLikeTruncatedDraftPreview(fullHtmlText)) {
            return { ok: true, text: fullHtmlText, strategy: st.id };
          }
        }
      } catch (e) {
        // try next strategy
      }
    }

    return { ok: false, rateLimited: false };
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

  async function collectAllDraftsForStudio(options) {
    var opts = typeof options === 'function' ? { mode: 'full', onStatus: options } : (options || {});
    var mode = opts.mode === 'fast' || opts.mode === 'empty' ? opts.mode : 'full';
    var onStatus = typeof opts.onStatus === 'function' ? opts.onStatus : null;

    var apiRecords = await fetchAllDraftsFromApiIfAvailable(mode === 'full');
    var allApiByGuid = {};
    var allApiByRef = {};
    var allApiByCode = {};

    function getRecordFallbackKey(rec) {
      var tsMinute = String(rec.timestampUtc || '').slice(0, 16);
      return String(rec.code || '').toUpperCase() + '|' + tsMinute + '|' + String(rec.type || '').toLowerCase();
    }

    var registerApi = function (list) {
      for (var i = 0; i < list.length; i++) {
        var rec = list[i];
        if (!rec || !rec.code) continue;
        if (rec.guid) {
          allApiByGuid[rec.guid] = pickPreferredDraftRecord(allApiByGuid[rec.guid], rec);
        }
        if (rec.draftRefCode) {
          allApiByRef[rec.draftRefCode] = pickPreferredDraftRecord(allApiByRef[rec.draftRefCode], rec);
        }
        if (!allApiByCode[rec.code]) {
          allApiByCode[rec.code] = [];
        }
        // Unikaj wielokrotnego dopisywania tego samego draftu do listy po kodzie GC
        var existingByCodeIdx = -1;
        for (var j = 0; j < allApiByCode[rec.code].length; j++) {
          var prev = allApiByCode[rec.code][j];
          if (
            (rec.guid && prev.guid && prev.guid === rec.guid) ||
            (rec.draftRefCode && prev.draftRefCode && prev.draftRefCode === rec.draftRefCode)
          ) {
            existingByCodeIdx = j;
            break;
          }
        }
        if (existingByCodeIdx === -1) {
          allApiByCode[rec.code].push(rec);
        } else {
          allApiByCode[rec.code][existingByCodeIdx] = pickPreferredDraftRecord(
            allApiByCode[rec.code][existingByCodeIdx],
            rec
          );
        }
      }
    };

    registerApi(apiRecords);
    registerApi(capturedApiDraftsList);

    var domItems = queryAllFirst(SELECTORS.draftItem);
    var merged = [];
    var usedGuids = new Set();
    var usedRefs = new Set();
    var usedFallbackKeys = new Set();
    var usedApiRecords = new Set();

    function isIdentityAlreadyUsed(rec) {
      if (!rec) return true;
      if (rec.guid && usedGuids.has(rec.guid)) return true;
      if (rec.draftRefCode && usedRefs.has(rec.draftRefCode)) return true;
      return false;
    }

    function markIdentityUsed(rec, fallbackRec) {
      if (rec) {
        usedApiRecords.add(rec);
        if (rec.guid) usedGuids.add(rec.guid);
        if (rec.draftRefCode) usedRefs.add(rec.draftRefCode);
        usedFallbackKeys.add(getRecordFallbackKey(rec));
      }
      if (fallbackRec) {
        if (fallbackRec.guid) usedGuids.add(fallbackRec.guid);
        if (fallbackRec.draftRefCode) usedRefs.add(fallbackRec.draftRefCode);
        usedFallbackKeys.add(getRecordFallbackKey(fallbackRec));
      }
    }

    for (var d = 0; d < domItems.length; d++) {
      var domRec = extractDraftFromDomItem(domItems[d]);
      if (!domRec) continue;
      if (isIdentityAlreadyUsed(domRec)) continue;

      var matchedApi = null;
      if (domRec.guid && allApiByGuid[domRec.guid] && !isIdentityAlreadyUsed(allApiByGuid[domRec.guid])) {
        matchedApi = allApiByGuid[domRec.guid];
      } else if (domRec.draftRefCode && allApiByRef[domRec.draftRefCode] && !isIdentityAlreadyUsed(allApiByRef[domRec.draftRefCode])) {
        matchedApi = allApiByRef[domRec.draftRefCode];
      } else if (allApiByCode[domRec.code] && allApiByCode[domRec.code].length > 0) {
        for (var k = 0; k < allApiByCode[domRec.code].length; k++) {
          var candidate = allApiByCode[domRec.code][k];
          if (!usedApiRecords.has(candidate) && !isIdentityAlreadyUsed(candidate)) {
            matchedApi = candidate;
            break;
          }
        }
      }

      if (matchedApi) {
        markIdentityUsed(matchedApi, domRec);
        var resolvedText = '';
        var resolvedFullNote = false;
        var resolvedTruncated = false;

        if (mode === 'full' && matchedApi.hasFullNote) {
          resolvedText = matchedApi.text;
          resolvedFullNote = true;
          resolvedTruncated = false;
        } else if (matchedApi.text) {
          resolvedText = matchedApi.text;
          resolvedFullNote = Boolean(matchedApi.hasFullNote);
          resolvedTruncated = Boolean(matchedApi.isTruncated);
        } else {
          resolvedText = domRec.text;
          resolvedFullNote = false;
          resolvedTruncated = Boolean(domRec.isTruncated);
        }

        merged.push({
          guid: matchedApi.guid || domRec.guid,
          draftRefCode: matchedApi.draftRefCode || domRec.draftRefCode || '',
          composeUrl: domRec.composeUrl || '',
          code: matchedApi.code || domRec.code,
          cacheName: matchedApi.cacheName || domRec.cacheName,
          cacheType: matchedApi.cacheType || domRec.cacheType || '',
          timestampUtc: matchedApi.timestampUtc || domRec.timestampUtc,
          type: matchedApi.type || domRec.type,
          text: resolvedText,
          hasFullNote: resolvedFullNote,
          isTruncated: resolvedTruncated,
          favorite: Boolean(matchedApi.favorite)
        });
      } else {
        markIdentityUsed(null, domRec);
        merged.push(domRec);
      }
    }

    // Jeśli API zwróciło dodatkowe wpisy niewyrenderowane jeszcze w DOM, dołącz TYLKO naprawdę brakujące (wg GUID / ref / klucza)
    var remainingSources = apiRecords.length > 0 ? apiRecords : capturedApiDraftsList;
    for (var r = 0; r < remainingSources.length; r++) {
      var rem = remainingSources[r];
      if (!rem || !rem.code) continue;
      if (usedApiRecords.has(rem) || isIdentityAlreadyUsed(rem)) continue;
      if (!rem.guid && !rem.draftRefCode && usedFallbackKeys.has(getRecordFallbackKey(rem))) continue;
      markIdentityUsed(rem, null);
      merged.push({
        guid: rem.guid || '',
        draftRefCode: rem.draftRefCode || '',
        composeUrl: '',
        code: rem.code,
        cacheName: rem.cacheName || '',
        cacheType: rem.cacheType || '',
        timestampUtc: rem.timestampUtc,
        type: rem.type,
        text: rem.text || '',
        hasFullNote: Boolean(rem.hasFullNote),
        isTruncated: Boolean(rem.isTruncated),
        favorite: Boolean(rem.favorite)
      });
    }

    // Tryb "pełna treść": dopobierz w tle pełny tekst tylko dla wpisów z uciętym podglądem (...)
    if (mode === 'full') {
      var truncatedTargets = [];
      for (var ti = 0; ti < merged.length; ti++) {
        if (merged[ti].isTruncated && !merged[ti].hasFullNote) {
          truncatedTargets.push(ti);
        }
      }

      if (truncatedTargets.length > 0) {
        if (onStatus) {
          onStatus('Sprawdzanie pełnej treści…');
        }
        var firstIdx = truncatedTargets[0];
        var probe = await fetchFullDraftText(merged[firstIdx], '');
        if (probe.ok) {
          merged[firstIdx].text = probe.text;
          merged[firstIdx].hasFullNote = true;
          merged[firstIdx].isTruncated = false;

          var remainingTargets = truncatedTargets.slice(1);
          var shouldFetchRest = true;
          if (remainingTargets.length > 35) {
            var estSec = Math.max(5, Math.round(remainingTargets.length * 0.35));
            shouldFetchRest = confirm(
              'Wykryto ' + truncatedTargets.length + ' dłuższych draftów z uciętym podglądem na liście.\n' +
              'Czy pobrać w tle pełną treść pozostałych ' + remainingTargets.length + ' wpisów (ok. ' + estSec + ' s)?\n\n' +
              'OK - pobierz pełną treść bez ucinania\n' +
              'Anuluj - przekaż od razu podgląd (ucięte logi dostaną czerwoną flagę w Jeżykk)'
            );
          }

          if (shouldFetchRest) {
            var consecutiveFailures = 0;
            for (var rt = 0; rt < remainingTargets.length; rt++) {
              if (onStatus) {
                onStatus('Pełna treść ' + (rt + 2) + ' / ' + truncatedTargets.length + '…');
              }
              await sleep(180 + Math.floor(Math.random() * 180));
              var idx = remainingTargets[rt];
              var resOne = await fetchFullDraftText(merged[idx], probe.strategy);
              if (resOne.ok) {
                merged[idx].text = resOne.text;
                merged[idx].hasFullNote = true;
                merged[idx].isTruncated = false;
                consecutiveFailures = 0;
              } else if (resOne.rateLimited) {
                break;
              } else {
                consecutiveFailures += 1;
                if (consecutiveFailures >= 3) break;
              }
            }
          }
        }
      }
    }

    // Tryb "bez treści": wyczyść treść wszystkich draftów i nie oznaczaj ich jako ucięte
    if (mode === 'empty') {
      for (var eIdx = 0; eIdx < merged.length; eIdx++) {
        merged[eIdx].text = '';
        merged[eIdx].hasFullNote = true;
        merged[eIdx].isTruncated = false;
      }
    } else {
      // Dla wszystkich wpisów nadal oznaczonych jako ucięte (tryb szybki lub niedopobrane) usuń końcowy trzykropek (...) z treści
      for (var sIdx = 0; sIdx < merged.length; sIdx++) {
        if (merged[sIdx].isTruncated) {
          merged[sIdx].text = stripTrailingPreviewEllipsis(merged[sIdx].text);
        }
      }
    }

    var cacheNames = {};
    var cacheTypes = {};
    var favSet = new Set(getFavList());
    var favoriteCodes = [];
    var truncatedIndices = [];
    var serializedIndex = 0;
    for (var m = 0; m < merged.length; m++) {
      var item = merged[m];
      var cleanCode = String(item.code || '').trim().toUpperCase();
      if (!cleanCode) continue;
      if (item.isTruncated) {
        truncatedIndices.push(serializedIndex);
      }
      serializedIndex += 1;

      if (item.cacheName && !cacheNames[cleanCode]) {
        cacheNames[cleanCode] = item.cacheName;
      }
      if (item.cacheType && !cacheTypes[cleanCode]) {
        cacheTypes[cleanCode] = item.cacheType;
      }
      if ((item.favorite || favSet.has(cleanCode)) && favoriteCodes.indexOf(cleanCode) === -1) {
        favoriteCodes.push(cleanCode);
      }
    }

    return {
      records: merged,
      visitsText: serializeRecordsToVisitsTxt(merged),
      cacheNames: cacheNames,
      cacheTypes: cacheTypes,
      favoriteCodes: favoriteCodes,
      truncatedIndices: truncatedIndices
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
    var bodyText = document.body ? (document.body.innerText || '') : '';
    return (
      bodyText.indexOf('Your log has been posted') !== -1 ||
      bodyText.indexOf('Twój log został opublikowany') !== -1 ||
      bodyText.indexOf('Log został opublikowany') !== -1 ||
      bodyText.indexOf('Twój wpis został opublikowany') !== -1
    );
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    try {
      var rect = el.getBoundingClientRect();
      return rect.width > 0 || rect.height > 0;
    } catch (e) {
      return Boolean(el.offsetParent);
    }
  }

  function collectAlertTexts(selectors) {
    var set = new Set();
    if (!selectors) return set;
    for (var i = 0; i < selectors.length; i++) {
      var nodes = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < nodes.length; j++) {
        var txt = (nodes[j].textContent || '').replace(/\s+/g, ' ').trim();
        if (txt) set.add(txt);
      }
    }
    return set;
  }

  function findRealErrorBanner(errorSelectors, preExistingTexts) {
    if (!errorSelectors) return null;
    for (var i = 0; i < errorSelectors.length; i++) {
      var sel = errorSelectors[i];
      var nodes = document.querySelectorAll(sel);
      for (var j = 0; j < nodes.length; j++) {
        var el = nodes[j];
        if (!isElementVisible(el)) continue;
        var txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!txt) continue;
        if (preExistingTexts && preExistingTexts.has(txt)) continue;
        var lower = txt.toLowerCase();
        // Ignoruj komunikaty sukcesu, ktore rowniez moga miec role="alert"
        if (
          lower.indexOf('posted') !== -1 ||
          lower.indexOf('opublikowan') !== -1 ||
          lower.indexOf('success') !== -1 ||
          lower.indexOf('sukces') !== -1
        ) {
          continue;
        }
        var dataType = (el.getAttribute('data-type') || '').toLowerCase();
        var cls = (el.className || '').toString().toLowerCase();
        if (
          dataType === 'error' ||
          cls.indexOf('error') !== -1 ||
          cls.indexOf('danger') !== -1 ||
          /error|failed|unable|try again|required|too many|limit|invalid|błąd|blad|nie udało|nie udalo|spróbuj ponownie|sprobuj ponownie|wymagan/i.test(txt)
        ) {
          return { element: el, text: txt };
        }
      }
    }
    return null;
  }

  function classifyGcQueuePage() {
    var pathname = String(location.pathname || '').toLowerCase();
    var title = String((typeof document !== 'undefined' && document.title) || '').trim();
    var bodyText = '';
    try {
      if (document.body) {
        bodyText = String(document.body.innerText || document.body.textContent || '');
      }
    } catch (e) {}
    var h1El = (typeof document !== 'undefined' && document.querySelector) ? document.querySelector('h1') : null;
    var h1Text = h1El ? String(h1El.textContent || '').replace(/\s+/g, ' ').trim() : '';

    // 1) Cloudflare / weryfikacja anty-botowa / CAPTCHA
    var hasCfDom = Boolean(
      typeof document !== 'undefined' &&
      document.querySelector &&
      document.querySelector(
        '#challenge-running, #challenge-form, #cf-challenge-running, #cf-wrapper, .cf-error-details, iframe[src*="challenges.cloudflare.com"]'
      )
    );
    if (
      hasCfDom ||
      /^(just a moment|attention required|chwileczk|cierpliwo)/i.test(title) ||
      /attention required!?\s*\|\s*cloudflare/i.test(title)
    ) {
      return {
        kind: 'cloudflare',
        isProblem: true,
        isGlobal: true,
        reason: 'Wykryto weryfikację Cloudflare na Geocaching.com — przejdź weryfikację w oknie GC i kliknij „Wznów”.'
      };
    }

    // 2) Wygasła sesja / strona logowania
    var hasLoginForm = Boolean(
      typeof document !== 'undefined' &&
      document.querySelector &&
      document.querySelector('form[action*="/account/signin" i], input#UsernameOrEmail, input[name="UsernameOrEmail"]')
    );
    if (
      /^\/account\/(signin|login)\b|^\/login\b/i.test(pathname) ||
      (hasLoginForm && !isComposePage())
    ) {
      return {
        kind: 'auth-required',
        isProblem: true,
        isGlobal: true,
        reason: 'Sesja Geocaching.com wygasła (wymagane logowanie) — zaloguj się w oknie GC i kliknij „Wznów”.'
      };
    }

    // 3) HTTP 429 / Too Many Requests
    if (
      pathname.indexOf('/error/429') === 0 ||
      /^(429\b|too many requests)/i.test(title) ||
      (!isComposePage() && /\b429\b|too many requests/i.test(h1Text))
    ) {
      return {
        kind: 'rate-limited',
        isProblem: true,
        isGlobal: true,
        reason: 'Przekroczono limit zapytań Geocaching.com (HTTP 429).'
      };
    }

    // 4) Strona 404 / DNF (draft już wysłany/usunięty albo nieistniejący kod GC)
    if (
      pathname.indexOf('/error/404') === 0 ||
      /^dnf$/i.test(title) ||
      /\berror\s*404\b/i.test(title) ||
      /\berror\s*404\b/i.test(h1Text) ||
      (pathname.indexOf('/error/') === 0 && /error\s*404|didn't find the page|nie znaleziono strony/i.test(bodyText))
    ) {
      return {
        kind: 'not-found',
        isProblem: true,
        isGlobal: false,
        reason: 'Błąd 404 na Geocaching.com (draft został już usunięty/wysłany lub skrytka nie istnieje).'
      };
    }

    // 5) Błąd serwera GC (500 / 502 / 503 / inne /error/*)
    if (
      pathname.indexOf('/error/') === 0 ||
      /\b(500|502|503|504)\b.*(error|unavailable|gateway)/i.test(title + ' ' + h1Text) ||
      /\bserver error in\b|\binternal server error\b|\bservice unavailable\b/i.test(h1Text)
    ) {
      return {
        kind: 'server-error',
        isProblem: true,
        isGlobal: false,
        reason: 'Błąd serwera Geocaching.com (' + (h1Text || title || pathname) + ').'
      };
    }

    // 6) Na /compose: sprawdź, czy zamiast formularza widnieje blokada skrytki lub brak draftu
    if (isComposePage()) {
      var hasPostBtn = Boolean(queryFirst(SELECTORS.postButton));
      if (!hasPostBtn) {
        if (/this cache has been locked|geocache is locked|skrytka została zablokowana|cannot be logged/i.test(bodyText)) {
          return {
            kind: 'locked-cache',
            isProblem: true,
            isGlobal: false,
            reason: 'Skrytka jest zablokowana na Geocaching.com (brak możliwości dodania logu).'
          };
        }
        if (/draft not found|draft does not exist|nie znaleziono draftu/i.test(bodyText)) {
          return {
            kind: 'not-found',
            isProblem: true,
            isGlobal: false,
            reason: 'Draft nie istnieje już na Geocaching.com.'
          };
        }
      }
      return { kind: 'compose', isProblem: false, isGlobal: false, reason: '' };
    }

    return { kind: 'non-compose', isProblem: false, isGlobal: false, reason: '' };
  }

  function waitForPostOutcome(successSelectors, errorSelectors, timeoutMs, preExistingAlerts) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var startPathname = location.pathname;

      function finish(fn, value) {
        if (settled) return;
        settled = true;
        obs.disconnect();
        clearTimeout(timer);
        clearInterval(pollTimer);
        fn(value);
      }

      function checkNow() {
        if (hasPostedBannerNow()) {
          finish(resolve, 'posted-banner');
          return true;
        }
        if (!isComposePage() && location.pathname !== startPathname) {
          var navPageClass = classifyGcQueuePage();
          if (navPageClass.isProblem) {
            finish(reject, new Error(navPageClass.reason || 'Geocaching.com przekierował na stronę błędu po kliknięciu Post.'));
            return true;
          }
          finish(resolve, 'redirected-away-from-compose');
          return true;
        }
        if (successSelectors && queryFirst(successSelectors)) {
          finish(resolve, 'success-toast');
          return true;
        }
        var realErr = findRealErrorBanner(errorSelectors, preExistingAlerts);
        if (realErr) {
          finish(reject, new Error('Error banner appeared after POST: ' + realErr.text.slice(0, 140)));
          return true;
        }
        return false;
      }

      if (checkNow()) return;

      var obs = new MutationObserver(checkNow);
      obs.observe(document.body || document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true
      });

      var pollTimer = setInterval(checkNow, 250);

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

    var docScrollHeight = Number(document.documentElement && document.documentElement.scrollHeight) || 0;
    var winInnerHeight = Number(window.innerHeight) || 0;
    if (docScrollHeight <= winInnerHeight + 20) {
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

  async function submitWithRetry(postButtonSelectors, successSelectors, errorSelectors, maxRetries, currentQueueUrl) {
    var lastError = null;

    for (var attempt = 1; attempt <= maxRetries; attempt++) {
      if (hasPostedBannerNow()) {
        console.log('[GC Drafts Auto] Log already posted.');
        return;
      }
      if (!isComposePage()) {
        var preCheckClass = classifyGcQueuePage();
        if (preCheckClass.isProblem) {
          throw new Error(preCheckClass.reason || 'Strona błędu zamiast formularza logu');
        }
        console.log('[GC Drafts Auto] Redirected away from compose to normal page.');
        return;
      }

      var composeProblem = classifyGcQueuePage();
      if (composeProblem.isProblem) {
        throw new Error(composeProblem.reason);
      }

      console.log('[GC Drafts Auto] Waiting for Post button (attempt ' + attempt + '/' + maxRetries + ')...');
      var btn;
      try {
        btn = await waitForStableEnabledButton(postButtonSelectors, TIMING.buttonTimeoutMs, 600);
      } catch (btnErr) {
        var afterBtnTimeoutClass = classifyGcQueuePage();
        if (afterBtnTimeoutClass.isProblem) {
          throw new Error(afterBtnTimeoutClass.reason);
        }
        throw btnErr;
      }

      var preExistingAlerts = collectAlertTexts(errorSelectors);

      await randomSleep(TIMING.beforeClick);
      if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
      if (currentQueueUrl) {
        GM_setValue(ACTIVE_STEP_URL_KEY, currentQueueUrl);
      }
      touchRunnerHeartbeat();
      console.log('[GC Drafts Auto] Clicking Post...');
      btn.click();

      try {
        await waitForPostOutcome(
          successSelectors,
          errorSelectors,
          TIMING.outcomeTimeoutMs,
          preExistingAlerts
        );
        console.log('[GC Drafts Auto] Log posted.');
        return;
      } catch (err) {
        if (hasPostedBannerNow()) {
          console.log('[GC Drafts Auto] Log posted (detected banner after timeout check).');
          return;
        }
        if (!isComposePage()) {
          var postCheckClass = classifyGcQueuePage();
          if (postCheckClass.isProblem) {
            GM_setValue(ACTIVE_STEP_URL_KEY, '');
            throw new Error(postCheckClass.reason || err.message);
          }
          console.log('[GC Drafts Auto] Log posted (redirected to non-error page).');
          return;
        }
        GM_setValue(ACTIVE_STEP_URL_KEY, '');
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

  var MAX_CONSECUTIVE_ERRORS = 3;
  var queueControlListenerInstalled = false;
  var skipCurrentPausedItemRequested = false;

  function isGlobalBlockingError(errMessage) {
    var msg = String(errMessage || '').toLowerCase();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return true;
    }
    var pageClass = classifyGcQueuePage();
    if (pageClass.isProblem && pageClass.isGlobal) {
      return true;
    }
    if (
      /\/account\/signin|\/login\b/i.test(location.pathname || '') ||
      /cloudflare|just a moment|attention required|429|too many requests|rate.?limit|zaloguj|sign in|log in|session expired|sesja wygas|wymagane logowanie|network error|failed to fetch|offline/i.test(msg)
    ) {
      return true;
    }
    return false;
  }

  function recordQueueDraftFailure(urlStr, gcCode, reason) {
    var failed = GM_getValue(FAILED_KEY, []);
    if (!Array.isArray(failed)) failed = [];
    var targetUrl = urlStr || location.href;
    var code = gcCode || extractGcFromUrl(targetUrl) || '?';
    var existingIdx = -1;
    for (var i = 0; i < failed.length; i++) {
      if (failed[i] && failed[i].url === targetUrl) {
        existingIdx = i;
        break;
      }
    }
    var entry = {
      code: code,
      url: targetUrl,
      reason: reason,
      error: reason,
      at: new Date().toISOString()
    };
    if (existingIdx !== -1) {
      failed[existingIdx] = entry;
    } else {
      failed.push(entry);
    }
    GM_setValue(FAILED_KEY, failed);
    return failed;
  }

  function buildLiveQueueStatusPayload(overrides) {
    var queue = GM_getValue(QUEUE_KEY, []);
    var opts = getActiveQueueOptions();
    var total = Number(GM_getValue(QUEUE_TOTAL_KEY, 0)) || queue.length;
    var completed = Number(GM_getValue(QUEUE_COMPLETED_KEY, 0)) || 0;
    var failedItems = getFailedItemsForStatus();
    var currentUrl = queue.length > 0 ? queue[0] : '';
    var currentCode = extractGcFromUrl(currentUrl) || getCurrentComposeGcCode() || '';
    var cooldownUntil = Number(GM_getValue(QUEUE_COOLDOWN_UNTIL_KEY, 0)) || 0;
    var isPaused = Boolean(GM_getValue(QUEUE_PAUSED_KEY, false));
    var isActive = Boolean(GM_getValue(ACTIVE_KEY, false));
    var prevSaved = readQueueStatusSync();

    var state = 'idle';
    if (isActive) {
      if (isPaused) {
        state = 'paused';
      } else if (cooldownUntil > Date.now()) {
        state = 'cooldown';
      } else {
        state = 'running';
      }
    }

    var base = {
      state: state,
      total: total,
      completed: completed,
      failed: failedItems.length,
      failedItems: failedItems,
      currentCode: currentCode,
      cooldownUntil: cooldownUntil > Date.now() ? cooldownUntil : 0,
      etaSeconds: estimateEtaSeconds(queue.length, opts),
      lastError: isPaused ? (prevSaved.lastError || null) : null
    };
    return Object.assign(base, overrides || {});
  }

  function syncLiveQueueStatusAndUi(overrides) {
    touchRunnerHeartbeat();
    var payload = writeQueueStatus(buildLiveQueueStatusPayload(overrides));
    updateDocumentTitleForQueue(payload);
    renderQueueControlPanel(payload);
    return payload;
  }

  function triggerImmediateResumeInRunner() {
    var latestQueue = pruneAlreadyPostedFromQueue();
    if (!latestQueue.length) {
      finishQueueAndCleanup('Kolejka draftów zakończona. Lista FP i zdjęć została wyczyszczona.');
      return;
    }
    clearStepAttemptCountsForUrl(latestQueue[0]);
    GM_setValue(QUEUE_PAUSED_KEY, false);
    GM_setValue(QUEUE_CONSECUTIVE_ERRORS_KEY, 0);
    syncLiveQueueStatusAndUi({
      state: 'running',
      currentCode: extractGcFromUrl(latestQueue[0]) || '',
      lastError: null,
      message: 'Wznowiono publikację…'
    });
    if (!isWaitingInPauseLoop) {
      location.assign(latestQueue[0]);
    }
  }

  function triggerImmediateSkipInRunner(reasonText) {
    var latestQueue = pruneAlreadyPostedFromQueue();
    if (latestQueue.length > 0) {
      var skippedUrl = latestQueue[0];
      var skippedCode = extractGcFromUrl(skippedUrl) || getCurrentComposeGcCode() || '?';
      var existingFailed = GM_getValue(FAILED_KEY, []);
      var hasUrl = Array.isArray(existingFailed) && existingFailed.some(function (f) { return f && f.url === skippedUrl; });
      if (!hasUrl) {
        recordQueueDraftFailure(skippedUrl, skippedCode, reasonText || 'Pominięto ręcznie przez użytkownika');
      }
      clearStepAttemptCountsForUrl(skippedUrl);
    }
    GM_setValue(QUEUE_PAUSED_KEY, false);
    GM_setValue(QUEUE_CONSECUTIVE_ERRORS_KEY, 0);
    if (isWaitingInPauseLoop) {
      skipCurrentPausedItemRequested = true;
    } else if (latestQueue.length > 0) {
      advanceQueueToNext(latestQueue[0], { skipped: true });
    } else {
      finishQueueAndCleanup('Kolejka draftów zakończona. Lista FP i zdjęć została wyczyszczona.');
    }
  }

  function renderQueueControlPanel(statusOverride) {
    if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) {
      var existingGone = document.getElementById('gc-queue-control-panel');
      if (existingGone) existingGone.remove();
      return;
    }
    if (!document.body) return;

    var status = statusOverride || buildLiveQueueStatusPayload();
    var panel = document.getElementById('gc-queue-control-panel');
    if (!panel || !panel.isConnected) {
      panel = document.createElement('div');
      panel.id = 'gc-queue-control-panel';
      panel.style.cssText = [
        'position:fixed',
        'bottom:16px',
        'right:16px',
        'z-index:999999',
        'display:flex',
        'flex-direction:column',
        'gap:8px',
        'min-width:265px',
        'max-width:360px',
        'padding:11px 13px',
        'background:#1C1917',
        'color:#FAF8F4',
        'border:1px solid #44403C',
        'border-radius:10px',
        'font-family:system-ui,-apple-system,sans-serif',
        'font-size:12px',
        'box-shadow:0 8px 24px rgba(0,0,0,0.34)'
      ].join(';');

      var headerEl = document.createElement('div');
      headerEl.id = 'gc-qcp-header';
      headerEl.style.cssText = 'font-weight:700;font-size:13px;display:flex;justify-content:space-between;align-items:center;gap:8px;';

      var progressTrack = document.createElement('div');
      progressTrack.id = 'gc-qcp-progress-track';
      progressTrack.style.cssText = 'width:100%;height:6px;background:#44403C;border-radius:999px;overflow:hidden;';

      var progressFill = document.createElement('div');
      progressFill.id = 'gc-qcp-progress-fill';
      progressFill.style.cssText = 'height:100%;width:0%;background:#16A34A;border-radius:999px;transition:width 0.25s ease;';
      progressTrack.appendChild(progressFill);

      var subEl = document.createElement('div');
      subEl.id = 'gc-qcp-sub';
      subEl.style.cssText = 'color:#D6D3D1;font-size:11px;line-height:1.4;word-break:break-word;';

      var btnRow = document.createElement('div');
      btnRow.id = 'gc-qcp-actions';
      btnRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-top:2px;';

      var pauseBtn = document.createElement('button');
      pauseBtn.id = 'gc-qcp-pause-btn';
      pauseBtn.type = 'button';
      pauseBtn.style.cssText = 'padding:5px 10px;border-radius:6px;border:1px solid #57534E;background:#292524;color:#FAF8F4;cursor:pointer;font-size:12px;font-weight:600;';
      pauseBtn.addEventListener('click', function () {
        var pausedNow = Boolean(GM_getValue(QUEUE_PAUSED_KEY, false));
        if (pausedNow) {
          triggerImmediateResumeInRunner();
        } else {
          GM_setValue(QUEUE_PAUSED_KEY, true);
          syncLiveQueueStatusAndUi({ state: 'paused', message: 'Kolejka wstrzymana ręcznie.' });
        }
      });

      var skipCooldownBtn = document.createElement('button');
      skipCooldownBtn.id = 'gc-qcp-skip-cooldown-btn';
      skipCooldownBtn.type = 'button';
      skipCooldownBtn.textContent = '⏭ Pomiń przerwę';
      skipCooldownBtn.style.cssText = 'display:none;padding:5px 10px;border-radius:6px;border:1px solid #94632D;background:#94632D;color:#fff;cursor:pointer;font-size:12px;font-weight:600;';
      skipCooldownBtn.addEventListener('click', function () {
        GM_setValue(QUEUE_COOLDOWN_UNTIL_KEY, 0);
        syncLiveQueueStatusAndUi({ state: 'running', cooldownUntil: 0, message: 'Pominięto przerwę anty-limitową.' });
      });

      var skipItemBtn = document.createElement('button');
      skipItemBtn.id = 'gc-qcp-skip-item-btn';
      skipItemBtn.type = 'button';
      skipItemBtn.textContent = '⏭ Pomiń draft';
      skipItemBtn.style.cssText = 'display:none;padding:5px 10px;border-radius:6px;border:1px solid #B45309;background:#B45309;color:#fff;cursor:pointer;font-size:12px;font-weight:600;';
      skipItemBtn.addEventListener('click', function () {
        triggerImmediateSkipInRunner('Pominięto ręcznie z panelu Geocaching.com');
      });

      var stopBtn = document.createElement('button');
      stopBtn.id = 'gc-stop-queue-btn';
      stopBtn.type = 'button';
      stopBtn.textContent = '■ Stop';
      stopBtn.style.cssText = 'padding:5px 10px;border-radius:6px;border:1px solid #991B1B;background:#B91C1C;color:#fff;cursor:pointer;font-size:12px;font-weight:600;margin-left:auto;';
      stopBtn.addEventListener('click', function () {
        var summary = buildQueueSummaryMessage('Kolejka zatrzymana ręcznie.', { includePending: true });
        stopQueue('Stopped manually');
        alert(summary);
      });

      btnRow.appendChild(pauseBtn);
      btnRow.appendChild(skipCooldownBtn);
      btnRow.appendChild(skipItemBtn);
      btnRow.appendChild(stopBtn);

      panel.appendChild(headerEl);
      panel.appendChild(progressTrack);
      panel.appendChild(subEl);
      panel.appendChild(btnRow);
      document.body.appendChild(panel);
    }

    var hEl = document.getElementById('gc-qcp-header');
    var pFill = document.getElementById('gc-qcp-progress-fill');
    var sEl = document.getElementById('gc-qcp-sub');
    var pBtn = document.getElementById('gc-qcp-pause-btn');
    var scBtn = document.getElementById('gc-qcp-skip-cooldown-btn');
    var siBtn = document.getElementById('gc-qcp-skip-item-btn');

    var done = Number(status.completed) || 0;
    var failedCount = Number(status.failed) || 0;
    var total = Math.max(Number(status.total) || 0, done + failedCount);
    var etaText = status.etaSeconds ? formatEtaLabel(status.etaSeconds) : '';
    var pageProblem = classifyGcQueuePage();

    if (pFill) {
      var pct = total > 0 ? Math.min(100, Math.round(((done + failedCount) / total) * 100)) : 0;
      pFill.style.width = pct + '%';
      pFill.style.background = status.state === 'paused'
        ? '#D97706'
        : status.state === 'cooldown'
        ? '#94632D'
        : '#16A34A';
    }

    if (hEl) {
      var titlePrefix =
        status.state === 'paused'
          ? '⏸ Wstrzymano'
          : status.state === 'cooldown'
          ? '⏳ Przerwa anty-limitowa'
          : '▶ Publikowanie';
      hEl.textContent = titlePrefix + ' · ' + done + '/' + total + (failedCount > 0 ? ' (bł: ' + failedCount + ')' : '');
    }
    if (sEl) {
      if (status.state === 'cooldown') {
        var leftSec = Math.max(1, Math.ceil(((status.cooldownUntil || 0) - Date.now()) / 1000));
        sEl.style.color = '#FDE68A';
        sEl.textContent = 'Odpoczynek przed kolejnym logiem: ' + leftSec + ' s' + (etaText ? ' · pozostało ' + etaText : '');
      } else if (status.state === 'paused') {
        sEl.style.color = status.lastError ? '#FCD34D' : '#D6D3D1';
        sEl.textContent = status.lastError
          ? 'Powód: ' + status.lastError
          : 'Kliknij „Wznów”, aby kontynuować kolejkę' + (status.currentCode ? ' (' + status.currentCode + ')' : '') + '.';
      } else {
        sEl.style.color = '#D6D3D1';
        sEl.textContent =
          (status.currentCode ? 'Bieżący: ' + status.currentCode : 'Przetwarzanie…') +
          (etaText ? ' · szac. czas: ' + etaText : '');
      }
    }
    if (pBtn) {
      pBtn.textContent = status.state === 'paused' ? '▶ Wznów' : '⏸ Pauza';
    }
    if (scBtn) {
      scBtn.style.display = status.state === 'cooldown' ? 'inline-block' : 'none';
    }
    if (siBtn) {
      siBtn.style.display = (status.state === 'paused' || pageProblem.isProblem) ? 'inline-block' : 'none';
    }
  }

  function startRunnerHeartbeatLoop() {
    if (runnerHeartbeatTimer) return;
    if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
    touchRunnerHeartbeat();
    runnerHeartbeatTimer = setInterval(function () {
      if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) {
        stopRunnerHeartbeatLoop();
        var stalePanel = document.getElementById('gc-queue-control-panel');
        if (stalePanel) stalePanel.remove();
        return;
      }
      touchRunnerHeartbeat();
      renderQueueControlPanel();
    }, RUNNER_HEARTBEAT_INTERVAL_MS);
    if (runnerHeartbeatTimer && typeof runnerHeartbeatTimer.unref === 'function') {
      runnerHeartbeatTimer.unref();
    }
  }

  function installQueueControlListener() {
    if (queueControlListenerInstalled || typeof GM_addValueChangeListener !== 'function') return;
    queueControlListenerInstalled = true;
    try {
      GM_addValueChangeListener(QUEUE_CONTROL_KEY, function (_name, _oldVal, newVal) {
        var ctrl = safeParse(newVal);
        if (!ctrl || !ctrl.command) return;
        if (!isThisTabQueueRunner() && ctrl.command !== 'stop') {
          return;
        }
        if (ctrl.command === 'stop') {
          if (isThisTabQueueRunner()) {
            stopQueue('Stopped remotely from Jeżykk');
          } else {
            var panel = document.getElementById('gc-queue-control-panel');
            if (panel) panel.remove();
          }
        } else if (ctrl.command === 'pause') {
          GM_setValue(QUEUE_PAUSED_KEY, true);
          renderQueueControlPanel();
        } else if (ctrl.command === 'resume') {
          triggerImmediateResumeInRunner();
        } else if (ctrl.command === 'skip-cooldown') {
          GM_setValue(QUEUE_COOLDOWN_UNTIL_KEY, 0);
          renderQueueControlPanel();
        } else if (ctrl.command === 'skip-item') {
          triggerImmediateSkipInRunner('Pominięto ręcznie z aplikacji Jeżykk');
        }
      });
    } catch (e) {
      // ignore listener errors
    }
  }

  async function waitWhilePausedOrCooldown(currentCode) {
    var lastBroadcastAt = 0;
    isWaitingInPauseLoop = true;
    try {
      while (GM_getValue(ACTIVE_KEY, false) && isThisTabQueueRunner()) {
        if (skipCurrentPausedItemRequested) {
          return { active: true, skipCurrent: true };
        }

        var isPaused = Boolean(GM_getValue(QUEUE_PAUSED_KEY, false));
        var cooldownUntil = Number(GM_getValue(QUEUE_COOLDOWN_UNTIL_KEY, 0)) || 0;
        var now = Date.now();

        if (isPaused) {
          if (now - lastBroadcastAt >= 1500) {
            syncLiveQueueStatusAndUi({
              state: 'paused',
              currentCode: currentCode || ''
            });
            lastBroadcastAt = now;
          } else {
            touchRunnerHeartbeat();
            renderQueueControlPanel();
          }
          await sleep(400);
          continue;
        }

        if (cooldownUntil > now) {
          if (now - lastBroadcastAt >= 1000) {
            var leftSec = Math.max(1, Math.ceil((cooldownUntil - now) / 1000));
            syncLiveQueueStatusAndUi({
              state: 'cooldown',
              currentCode: currentCode || '',
              cooldownUntil: cooldownUntil,
              message: 'Przerwa anty-limitowa: ' + leftSec + ' s…'
            });
            lastBroadcastAt = now;
          } else {
            touchRunnerHeartbeat();
            renderQueueControlPanel();
          }
          await sleep(400);
          continue;
        }

        if (cooldownUntil > 0) {
          GM_setValue(QUEUE_COOLDOWN_UNTIL_KEY, 0);
        }
        return { active: true, skipCurrent: false };
      }
      return { active: false, skipCurrent: false };
    } finally {
      isWaitingInPauseLoop = false;
    }
  }

  function markQueueUrlCompletedImmediate(completedUrl) {
    var queueOpts = getActiveQueueOptions();
    var currentQueue = GM_getValue(QUEUE_KEY, []);
    if (!Array.isArray(currentQueue)) currentQueue = [];

    var postedList = GM_getValue(QUEUE_POSTED_URLS_KEY, []);
    if (!Array.isArray(postedList)) postedList = [];
    var alreadyPosted = Boolean(completedUrl && postedList.indexOf(completedUrl) !== -1);
    if (completedUrl && !alreadyPosted) {
      postedList.push(completedUrl);
      GM_setValue(QUEUE_POSTED_URLS_KEY, postedList);
    }

    var remaining = currentQueue;
    var removed = false;
    if (completedUrl) {
      var nextFiltered = currentQueue.filter(function (u) { return u !== completedUrl; });
      if (nextFiltered.length !== currentQueue.length) {
        remaining = nextFiltered;
        GM_setValue(QUEUE_KEY, remaining);
        removed = true;
      }
    } else if (currentQueue.length > 0) {
      remaining = currentQueue.slice(1);
      GM_setValue(QUEUE_KEY, remaining);
      removed = true;
    }

    GM_setValue(ACTIVE_STEP_URL_KEY, '');
    GM_setValue(LAST_ADVANCE_AT_KEY, Date.now());
    if (completedUrl) {
      clearStepAttemptCountsForUrl(completedUrl);
    }

    var completed = Number(GM_getValue(QUEUE_COMPLETED_KEY, 0)) || 0;
    if (!alreadyPosted && (removed || completedUrl)) {
      completed += 1;
      GM_setValue(QUEUE_COMPLETED_KEY, completed);
      GM_setValue(QUEUE_CONSECUTIVE_ERRORS_KEY, 0);

      if (
        remaining.length > 0 &&
        queueOpts.cooldownEvery > 0 &&
        queueOpts.cooldownSeconds > 0 &&
        completed > 0 &&
        completed % queueOpts.cooldownEvery === 0
      ) {
        var jitterSec = randInt(0, 10);
        var pauseMs = (queueOpts.cooldownSeconds + jitterSec) * 1000;
        GM_setValue(QUEUE_COOLDOWN_UNTIL_KEY, Date.now() + pauseMs);
        console.log('[GC Drafts Auto] Batch cooldown triggered after ' + completed + ' logs (' + Math.round(pauseMs / 1000) + 's)');
      }
    }

    return {
      completed: completed,
      remaining: remaining,
      newlyCompleted: !alreadyPosted
    };
  }

  async function navigateToNextRemainingOrFinish(options) {
    var opts = options || {};
    var remaining = pruneAlreadyPostedFromQueue();
    if (remaining.length > 0) {
      var nextCode = extractGcFromUrl(remaining[0]) || '';
      syncLiveQueueStatusAndUi({
        currentCode: nextCode,
        lastError: opts.keepLastError ? readQueueStatusSync().lastError : null,
        message: opts.skipped
          ? 'Pominięto błędny draft, przejście do ' + (nextCode || 'kolejnego') + '…'
          : 'Przejście do kolejnego draftu: ' + (nextCode || '…')
      });

      var waitRes = await waitWhilePausedOrCooldown(nextCode);
      if (!waitRes.active || !GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
      if (waitRes.skipCurrent) {
        skipCurrentPausedItemRequested = false;
        recordQueueDraftFailure(remaining[0], nextCode, 'Pominięto ręcznie przez użytkownika');
        await advanceQueueToNext(remaining[0], { skipped: true });
        return;
      }

      GM_setValue(LAST_ADVANCE_AT_KEY, Date.now());
      console.log('[GC Drafts Auto] Navigating to next draft (' + remaining.length + ' left):', remaining[0]);
      location.assign(remaining[0]);
    } else {
      await finishQueueAndCleanup('Wszystkie drafty z kolejki zostały wysłane. Lista FP i zdjęć została wyczyszczona.');
    }
  }

  async function advanceQueueToNext(expectedUrl, options) {
    var opts = options || {};
    if (opts.skipped) {
      var currentQueue = GM_getValue(QUEUE_KEY, []);
      if (Array.isArray(currentQueue) && currentQueue.length > 0) {
        var remaining = expectedUrl
          ? currentQueue.filter(function (u, idx) { return !(idx === 0 && u === expectedUrl) && u !== expectedUrl; })
          : currentQueue.slice(1);
        GM_setValue(QUEUE_KEY, remaining);
      }
      GM_setValue(ACTIVE_STEP_URL_KEY, '');
      GM_setValue(LAST_ADVANCE_AT_KEY, Date.now());
      if (expectedUrl) {
        clearStepAttemptCountsForUrl(expectedUrl);
      }
      await navigateToNextRemainingOrFinish({ skipped: true, keepLastError: true });
      return;
    }

    markQueueUrlCompletedImmediate(expectedUrl);
    await navigateToNextRemainingOrFinish({ skipped: false });
  }

  async function pauseAndAwaitRecovery(currentQueueUrl, gcCode) {
    var resumeWait = await waitWhilePausedOrCooldown(gcCode);
    if (!resumeWait.active || !GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
    if (resumeWait.skipCurrent) {
      skipCurrentPausedItemRequested = false;
      await advanceQueueToNext(currentQueueUrl, { skipped: true });
    } else {
      clearStepAttemptCountsForUrl(currentQueueUrl);
      GM_setValue(QUEUE_CONSECUTIVE_ERRORS_KEY, 0);
      var latestQueue = pruneAlreadyPostedFromQueue();
      var targetUrl = latestQueue.length > 0 ? latestQueue[0] : currentQueueUrl;
      if (targetUrl) {
        location.assign(targetUrl);
      } else {
        await finishQueueAndCleanup('Wszystkie drafty z kolejki zostały wysłane. Lista FP i zdjęć została wyczyszczona.');
      }
    }
  }

  async function handleQueueItemFailureDecision(currentQueueUrl, gcCode, reason, options) {
    var opts = options || {};
    GM_setValue(ACTIVE_STEP_URL_KEY, '');

    // 1) Limit zapytań HTTP 429 (bez CAPTCHA): jedno automatyczne odczekanie 75 s, przy powtórce Pauza
    if (opts.isRateLimited) {
      var rlAttempt = incStepAttemptCount('rl:' + currentQueueUrl);
      if (rlAttempt <= 1) {
        var rlUntil = Date.now() + 75000;
        GM_setValue(QUEUE_COOLDOWN_UNTIL_KEY, rlUntil);
        syncLiveQueueStatusAndUi({
          state: 'cooldown',
          currentCode: gcCode,
          cooldownUntil: rlUntil,
          lastError: reason,
          message: 'Limit zapytań GC (HTTP 429) — automatyczna przerwa 75 s przed ponowieniem ' + (gcCode || '') + '…'
        });
        var rlWait = await waitWhilePausedOrCooldown(gcCode);
        if (!rlWait.active || !GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
        if (rlWait.skipCurrent) {
          skipCurrentPausedItemRequested = false;
          recordQueueDraftFailure(currentQueueUrl, gcCode, reason);
          await advanceQueueToNext(currentQueueUrl, { skipped: true });
          return;
        }
        location.assign(currentQueueUrl);
        return;
      }
      opts.forceGlobalPause = true;
    }

    // 2) Błąd globalny (wylogowanie / Cloudflare / offline / utrzymujący się 429): natychmiastowa PAUZA bez utraty draftu
    if (opts.forceGlobalPause || isGlobalBlockingError(reason)) {
      GM_setValue(QUEUE_PAUSED_KEY, true);
      syncLiveQueueStatusAndUi({
        state: 'paused',
        currentCode: gcCode,
        lastError: reason,
        message: reason
      });
      await pauseAndAwaitRecovery(currentQueueUrl, gcCode);
      return;
    }

    // 3) Chwilowy błąd serwera GC (5xx) lub odbicie spoza /compose: ograniczona liczba ponowień w sessionStorage
    if (opts.isTransient) {
      var maxRetries = opts.maxTransientRetries || 2;
      var trKey = (opts.attemptPrefix || '5xx:') + currentQueueUrl;
      var trAttempt = incStepAttemptCount(trKey);
      if (trAttempt <= maxRetries) {
        var retryDelayMs = 3500 * trAttempt;
        syncLiveQueueStatusAndUi({
          state: 'running',
          currentCode: gcCode,
          lastError: reason,
          message: reason + ' — ponawianie próby (' + trAttempt + '/' + maxRetries + ')…'
        });
        await sleep(retryDelayMs);
        if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
        if (GM_getValue(QUEUE_PAUSED_KEY, false)) {
          await pauseAndAwaitRecovery(currentQueueUrl, gcCode);
          return;
        }
        location.assign(currentQueueUrl);
        return;
      }
    }

    // 4) Błąd konkretnego draftu (404 / usunięty draft / zablokowana skrytka / wyczerpane ponowienia)
    recordQueueDraftFailure(currentQueueUrl, gcCode, reason);
    var consecutive = (Number(GM_getValue(QUEUE_CONSECUTIVE_ERRORS_KEY, 0)) || 0) + 1;
    GM_setValue(QUEUE_CONSECUTIVE_ERRORS_KEY, consecutive);

    var queueOpts = getActiveQueueOptions();
    var shouldSkip = queueOpts.skipFailedItems && consecutive < MAX_CONSECUTIVE_ERRORS;

    console.error('[GC Drafts Auto] Draft problem (' + gcCode + ', consecutive=' + consecutive + ', skip=' + shouldSkip + '):', reason);

    if (shouldSkip) {
      syncLiveQueueStatusAndUi({
        currentCode: gcCode,
        lastError: reason,
        message: 'Pominięto ' + (gcCode || 'draft') + ' (' + reason + ') — kontynuacja kolejki…'
      });
      await sleep(1400);
      if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
      await advanceQueueToNext(currentQueueUrl, { skipped: true });
      return;
    }

    GM_setValue(QUEUE_PAUSED_KEY, true);
    var pauseMsg =
      consecutive >= MAX_CONSECUTIVE_ERRORS
        ? 'Wstrzymano po ' + consecutive + ' błędach z rzędu (' + (gcCode || 'draft') + '): ' + reason
        : 'Wstrzymano kolejkę na ' + (gcCode || 'drafcie') + ': ' + reason;
    syncLiveQueueStatusAndUi({
      state: 'paused',
      currentCode: gcCode,
      lastError: reason,
      message: pauseMsg
    });
    await pauseAndAwaitRecovery(currentQueueUrl, gcCode);
  }

  async function processQueueStep() {
    if (hasRunStep) return;
    if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
    hasRunStep = true;

    installQueueControlListener();
    startRunnerHeartbeatLoop();
    renderQueueControlPanel();

    var queue = pruneAlreadyPostedFromQueue();
    if (!queue.length) {
      await finishQueueAndCleanup('Kolejka draftów zakończona. Lista FP i zdjęć została wyczyszczona.');
      return;
    }

    if (!Number(GM_getValue(QUEUE_TOTAL_KEY, 0))) {
      GM_setValue(QUEUE_TOTAL_KEY, queue.length);
    }

    await waitForWindowLoad();
    if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
    renderQueueControlPanel();

    queue = pruneAlreadyPostedFromQueue();
    if (!queue.length) {
      await finishQueueAndCleanup('Kolejka draftów zakończona. Lista FP i zdjęć została wyczyszczona.');
      return;
    }

    var currentQueueUrl = queue[0];
    var gcCode = getCurrentComposeGcCode() || extractGcFromUrl(currentQueueUrl) || '';
    var pageClass = classifyGcQueuePage();

    // Jeśli kolejka była już w stanie PAUZY (np. użytkownik odświeżył stronę błędu lub zalogował się ponownie na GC),
    // utrzymaj panel sterowania i czekaj na kliknięcie "Wznów" lub "Pomiń draft".
    if (GM_getValue(QUEUE_PAUSED_KEY, false)) {
      renderQueueControlPanel();
      await pauseAndAwaitRecovery(currentQueueUrl, gcCode);
      return;
    }

    // Jeśli strona załadowała się jako błąd / wylogowanie / blokada (np. /error/404.aspx, /error/500.aspx, /account/signin)
    if (pageClass.isProblem) {
      await handleQueueItemFailureDecision(currentQueueUrl, gcCode, pageClass.reason, {
        forceGlobalPause: pageClass.kind === 'cloudflare' || pageClass.kind === 'auth-required',
        isRateLimited: pageClass.kind === 'rate-limited',
        isTransient: pageClass.kind === 'server-error',
        maxTransientRetries: 2,
        attemptPrefix: '5xx:'
      });
      return;
    }

    // Jeśli jesteśmy na normalnej stronie spoza /compose (np. po wysłaniu logu GC przekierowało na /live/geocache/GC.../log/... lub /geocache/GC...)
    if (!isComposePage()) {
      var activeStepUrl = GM_getValue(ACTIVE_STEP_URL_KEY, '');
      console.log('[GC Drafts Auto] Landed on non-compose page:', location.pathname, 'activeStepUrl:', activeStepUrl || '(none)');

      if (activeStepUrl) {
        markQueueUrlCompletedImmediate(activeStepUrl);
        await randomSleep(TIMING.afterSuccess);
        if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
        await navigateToNextRemainingOrFinish({ skipped: false });
        return;
      }

      // Brak activeStepUrl: albo startujemy/wracamy do bieżącego draftu, albo GC odbiło adres /compose (np. zablokowana skrytka)
      var bounceAttempt = incStepAttemptCount('bounce:' + currentQueueUrl);
      if (bounceAttempt <= 2) {
        if (bounceAttempt === 2) {
          await sleep(1500);
        }
        var waitRedirect = await waitWhilePausedOrCooldown(gcCode);
        if (!waitRedirect.active || !GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
        if (waitRedirect.skipCurrent) {
          skipCurrentPausedItemRequested = false;
          recordQueueDraftFailure(currentQueueUrl, gcCode, 'Pominięto ręcznie przez użytkownika');
          await advanceQueueToNext(currentQueueUrl, { skipped: true });
          return;
        }
        GM_setValue(LAST_ADVANCE_AT_KEY, Date.now());
        location.assign(currentQueueUrl);
      } else {
        await handleQueueItemFailureDecision(
          currentQueueUrl,
          gcCode,
          'Geocaching.com przekierował poza formularz logu (skrytka zablokowana lub draft niedostępny).',
          { isTransient: false }
        );
      }
      return;
    }

    // Jesteśmy na właściwym formularzu /compose w oknie Runnera — wyzeruj licznik odbić nawigacji
    clearStepAttemptCountsForUrl(currentQueueUrl);

    try {
      syncLiveQueueStatusAndUi({
        state: 'running',
        currentCode: gcCode,
        lastError: null,
        message: 'Publikowanie ' + (gcCode || 'draftu') + '…'
      });

      var preWait = await waitWhilePausedOrCooldown(gcCode);
      if (!preWait.active || !GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
      if (preWait.skipCurrent) {
        skipCurrentPausedItemRequested = false;
        recordQueueDraftFailure(currentQueueUrl, gcCode, 'Pominięto ręcznie przez użytkownika');
        await advanceQueueToNext(currentQueueUrl, { skipped: true });
        return;
      }

      console.log('[GC Drafts Auto] Page loaded, waiting before processing...');
      await randomSleep(TIMING.afterPageLoad);
      if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;

      // Krok 1: Wgraj zdjecia z paczki Jezykk i poczekaj na zakonczenie uploadu
      await tryUploadQueuedPhotos(gcCode);
      if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;

      // Krok 2: Przyznaj punkt ulubiony (Fav)
      await tryAwardFavoritePoint(gcCode);
      if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;

      var beforeSubmitWait = await waitWhilePausedOrCooldown(gcCode);
      if (!beforeSubmitWait.active || !GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
      if (beforeSubmitWait.skipCurrent) {
        skipCurrentPausedItemRequested = false;
        recordQueueDraftFailure(currentQueueUrl, gcCode, 'Pominięto ręcznie przez użytkownika');
        await advanceQueueToNext(currentQueueUrl, { skipped: true });
        return;
      }

      // Krok 3: Wyślij log
      await submitWithRetry(
        SELECTORS.postButton,
        SELECTORS.successToast,
        SELECTORS.errorBanner,
        MAX_RETRIES,
        currentQueueUrl
      );

      if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;

      // Natychmiast po potwierdzeniu POST zdejmij opublikowany URL z QUEUE_KEY i zapisz jako wysłany
      // (zanim rozpocznie się pauza afterSuccess — wyklucza ponowne otwarcie wysłanego już draftu!)
      markQueueUrlCompletedImmediate(currentQueueUrl);
      syncLiveQueueStatusAndUi({
        state: 'running',
        currentCode: gcCode,
        lastError: null,
        message: 'Opublikowano ' + (gcCode || 'log') + ' — przejście dalej…'
      });

      await randomSleep(TIMING.afterSuccess);
      if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
      await navigateToNextRemainingOrFinish({ skipped: false });
    } catch (err) {
      var errMsg = err && err.message ? err.message : String(err);
      var postErrPageClass = classifyGcQueuePage();
      await handleQueueItemFailureDecision(
        currentQueueUrl,
        gcCode,
        postErrPageClass.isProblem ? postErrPageClass.reason : errMsg,
        {
          forceGlobalPause: postErrPageClass.kind === 'cloudflare' || postErrPageClass.kind === 'auth-required',
          isRateLimited: postErrPageClass.kind === 'rate-limited',
          isTransient: postErrPageClass.kind === 'server-error',
          maxTransientRetries: 1,
          attemptPrefix: '5xx:'
        }
      );
    }
  }

  function injectStopFloatingButtonIfActive() {
    if (!GM_getValue(ACTIVE_KEY, false) || !isThisTabQueueRunner()) return;
    installQueueControlListener();
    startRunnerHeartbeatLoop();
    renderQueueControlPanel();
  }

  // Ręczny przycisk wgrywania zdjęć na pojedynczej stronie /compose, gdy ta karta NIE wykonuje kolejki
  async function mountManualComposePhotoButton() {
    if (GM_getValue(ACTIVE_KEY, false) && isThisTabQueueRunner()) return;
    if (location.pathname.indexOf('/compose') === -1) return;
    if (document.getElementById('gc-manual-photo-upload-btn')) return;

    var gcCode = getCurrentComposeGcCode();
    if (!gcCode) return;

    var photos = await getPhotosForCache(gcCode);
    if (!photos.length) return;

    var btn = document.createElement('button');
    btn.id = 'gc-manual-photo-upload-btn';
    btn.type = 'button';
    btn.textContent = '📷 Wgraj zdjęcia dla ' + gcCode + ' (' + photos.length + ')';
    btn.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:99999;padding:10px 14px;background:#94632D;color:#fff;border:1px solid #7A5022;border-radius:8px;font-family:system-ui,-apple-system,sans-serif;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 6px 20px rgba(24,24,27,0.22);';

    btn.addEventListener('click', async function () {
      btn.disabled = true;
      var res = await uploadPhotosForCache(gcCode, function (msg) {
        btn.textContent = msg;
      });
      btn.disabled = false;
      if (res.error) {
        btn.textContent = '⚠ ' + res.error;
      } else {
        btn.textContent = '✓ Wgrano ' + res.uploaded + '/' + res.total + ' zdjęć (' + gcCode + ')';
      }
    });

    document.body.appendChild(btn);
  }

  // --- SEKCJA 3: AUTO-UPLOAD PLIKU .TXT I SYNCHRONIZACJA FAVÓW NA /account/drafts ---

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
    var suffix = ' (' + favCount + ' FP · ' + photoCount + ' zdjęć w pamięci)';
    if (res.alertText) {
      return 'Geocaching.com: "' + res.alertText + '"' + suffix;
    }
    if (res.addedDrafts > 0) {
      return 'Wgrano ' + res.fileName + ' (+' + res.addedDrafts + ' draftów na liście)' + suffix;
    }
    return 'Przekazano plik ' + res.fileName + ' (' + res.draftCount + ' wpisów)' + suffix + ' - sprawdź powiadomienie strony.';
  }

  function createBridgeBannerElement(manifest) {
    var banner = document.createElement('div');
    banner.id = 'gc-bridge-upload-banner';

    var info = document.createElement('div');
    var titleEl = document.createElement('strong');
    titleEl.textContent = 'Jeżykk · Paczka gotowa';
    titleEl.style.display = 'block';

    var detailEl = document.createElement('span');
    detailEl.id = 'gc-bridge-upload-detail';
    detailEl.style.fontSize = '12px';

    var favCount = Array.isArray(manifest.favoriteCodes) ? manifest.favoriteCodes.length : 0;
    var photoCount = manifest.totalPhotos || 0;
    detailEl.textContent = bridgeBannerStatusText || (
      (manifest.fileName || 'geocache_visits.txt') +
      ' · ' + manifest.draftCount + ' draftów · ' + favCount + ' FP · ' + photoCount + ' zdjęć'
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
          setBridgeBannerStatus(res.reason || 'Nie udało się wgrać pliku.');
        }
      } finally {
        injectBtn.disabled = false;
      }
    });

    var clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'gc-bridge-clear-btn';
    clearBtn.textContent = 'Wyczyść paczkę';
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

  function isElementVisibleForClick(el) {
    if (!el || el.disabled) return false;
    try {
      var style = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(el) : null;
      if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) {
        return false;
      }
    } catch (e) {
      // ignore computed style errors in mocked environments
    }
    var wrapper = el.closest ? el.closest('.modal-wrapper') : null;
    if (wrapper && wrapper.style && wrapper.style.display === 'none') {
      return false;
    }
    return true;
  }

  function isDraftsListExplicitlyEmpty() {
    var emptyEl = document.querySelector('#draftList .drafts-empty, .draft-list .drafts-empty');
    if (emptyEl) return true;
    var heading = document.querySelector('#draftsHeadingContiner h1');
    if (heading && queryAllFirst(SELECTORS.draftItem).length === 0 && !findNativeDeleteAllButton()) {
      return Boolean(document.querySelector('#draftList .callout'));
    }
    return false;
  }

  async function waitForDraftsListSettled(timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 12000);
    while (Date.now() < deadline) {
      var items = queryAllFirst(SELECTORS.draftItem);
      var deleteBtn = findNativeDeleteAllButton();
      if (items.length > 0 || (deleteBtn && !deleteBtn.disabled)) {
        return { hasDrafts: true, count: items.length };
      }
      if (isDraftsListExplicitlyEmpty()) {
        return { hasDrafts: false, count: 0 };
      }
      await sleep(250);
    }
    var finalItems = queryAllFirst(SELECTORS.draftItem);
    var finalDeleteBtn = findNativeDeleteAllButton();
    return {
      hasDrafts: finalItems.length > 0 || Boolean(finalDeleteBtn && !finalDeleteBtn.disabled),
      count: finalItems.length
    };
  }

  function findDeleteConfirmModalButton() {
    var dialogs = Array.prototype.slice.call(
      document.querySelectorAll('.modal-confirm[role="dialog"], .modal-wrapper .modal-confirm, [role="dialog"][aria-modal="true"]')
    );
    for (var i = 0; i < dialogs.length; i++) {
      var dialog = dialogs[i];
      if (!isElementVisibleForClick(dialog)) continue;
      var buttons = Array.prototype.slice.call(dialog.querySelectorAll('button'));
      if (!buttons.length) continue;

      // 1) Szukaj po tekście przycisku potwierdzającego usunięcie (EN / PL / inne języki)
      for (var j = 0; j < buttons.length; j++) {
        var b = buttons[j];
        if (!isElementVisibleForClick(b)) continue;
        var cls = (b.className || '').toLowerCase();
        var txt = (b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (cls.indexOf('btn-close') !== -1 || cls.indexOf('cancel') !== -1) continue;
        if (/^(cancel|anuluj|zamknij|close|no|nie)$/i.test(txt)) continue;
        if (/(yes,\s*delete|tak,\s*usu|delete\s+\d+\s+draft|usuń\s+\d+|confirm|btn-danger|btn-destructive)/i.test(txt + ' ' + cls)) {
          return b;
        }
      }

      // 2) Fallback: główny przycisk akcji w modal-confirm niebędący Cancel/Close
      for (var k = buttons.length - 1; k >= 0; k--) {
        var fb = buttons[k];
        if (!isElementVisibleForClick(fb)) continue;
        var fbCls = (fb.className || '').toLowerCase();
        var fbTxt = (fb.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (fbCls.indexOf('btn-close') !== -1 || fbCls.indexOf('btn-link') !== -1 || fbCls.indexOf('cancel') !== -1) continue;
        if (/^(cancel|anuluj|zamknij|close|no|nie)$/i.test(fbTxt)) continue;
        return fb;
      }
    }
    return null;
  }

  async function waitForDeleteConfirmModalButton(timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 6000);
    while (Date.now() < deadline) {
      var btn = findDeleteConfirmModalButton();
      if (btn) return btn;
      await sleep(150);
    }
    return null;
  }

  async function waitForDraftsClearedAfterDelete(prevAlertText, timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 15000);
    while (Date.now() < deadline) {
      var alertEl = document.querySelector('#alertContainer .alert-danger, #alertContainer .alert-error');
      if (alertEl) {
        var errTxt = (alertEl.innerText || alertEl.textContent || '').replace(/\s+/g, ' ').trim();
        return { ok: false, reason: errTxt || 'Geocaching.com zgłosił błąd usuwania draftów.' };
      }

      var count = queryAllFirst(SELECTORS.draftItem).length;
      var alertText = getAlertContainerText();
      var hasDeletedSuccess =
        Boolean(document.querySelector('#alertContainer .alert-success')) &&
        alertText &&
        alertText !== prevAlertText;

      if (count === 0 && (isDraftsListExplicitlyEmpty() || hasDeletedSuccess)) {
        return { ok: true, alertText: alertText };
      }
      await sleep(250);
    }
    var remaining = queryAllFirst(SELECTORS.draftItem).length;
    if (remaining === 0) {
      return { ok: true, alertText: getAlertContainerText() };
    }
    return {
      ok: false,
      reason: 'Przekroczono czas oczekiwania na usunięcie starych draftów (pozostało: ' + remaining + ').'
    };
  }

  async function autoDeleteExistingDraftsIfNeeded(manifest) {
    if (!manifest || !manifest.replaceExistingDrafts) {
      return { ok: true, deleted: false };
    }

    var settled = await waitForDraftsListSettled(12000);
    var replacedBundleId = await gmGetAsync(REPLACE_DELETED_BUNDLE_KEY, '');
    var alreadyAttemptedForBundle = Boolean(manifest.bundleId) && replacedBundleId === manifest.bundleId;

    if (!settled.hasDrafts) {
      return { ok: true, deleted: alreadyAttemptedForBundle };
    }

    if (alreadyAttemptedForBundle) {
      return {
        ok: false,
        reason: 'Poprzednie usuwanie starych draftów nie wyczyściło listy — usuń stare drafty ręcznie i kliknij "Wgraj plik .txt ponownie".'
      };
    }

    var nativeDeleteAll = findNativeDeleteAllButton();
    if (!nativeDeleteAll || nativeDeleteAll.disabled) {
      return {
        ok: false,
        reason: 'Nie znaleziono przycisku "Delete All" na stronie draftów — usuń stare drafty ręcznie przed wgraniem nowej paczki.'
      };
    }

    setBridgeBannerStatus('Usuwanie starych draftów z Geocaching.com przed wgraniem nowej paczki…');
    ensureBridgeBannerMounted();
    writeQueueStatus({
      state: 'deleting-old',
      bundleId: manifest.bundleId || '',
      total: Number(manifest.draftCount) || 0,
      completed: 0,
      failed: 0,
      message: 'Usuwanie starych draftów z Geocaching.com…'
    });

    var prevAlertText = getAlertContainerText();
    nativeDeleteAll.click();

    var confirmBtn = await waitForDeleteConfirmModalButton(6000);
    if (!confirmBtn) {
      return {
        ok: false,
        reason: 'Nie wykryto okna potwierdzenia usunięcia draftów — potwierdź usunięcie ręcznie i kliknij "Wgraj plik .txt ponownie".'
      };
    }

    // Zapisz znacznik PRZED kliknięciem potwierdzenia: jeśli GC natychmiast przeładuje stronę,
    // po odświeżeniu skrypt zobaczy pustą listę i od razu wgra nową paczkę bez pętli usuwania.
    if (manifest.bundleId) {
      await gmSetAsync(REPLACE_DELETED_BUNDLE_KEY, manifest.bundleId);
      try { GM_setValue(REPLACE_DELETED_BUNDLE_KEY, manifest.bundleId); } catch (e) {}
    }

    hadDraftItemsOnPage = false;
    await sleep(180);
    confirmBtn.click();

    // Czekamy na wyczyszczenie listy (w przypadku przeładowania strony wykonanie naturalnie przerwie się i dokończy po reloadzie)
    var clearRes = await waitForDraftsClearedAfterDelete(prevAlertText, 15000);
    if (!clearRes.ok) {
      return clearRes;
    }

    hadDraftItemsOnPage = false;
    // Krótka pauza na stabilizację DOM po belce "Your drafts have been deleted."
    await sleep(450);
    return { ok: true, deleted: true, alertText: clearRes.alertText || '' };
  }

  async function waitForUploadedDraftsRendered(timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 10000);
    while (Date.now() < deadline) {
      var urls = getDraftUrlsFromList();
      if (urls.length > 0) {
        return urls.length;
      }
      await sleep(250);
    }
    return getDraftUrlsFromList().length;
  }

  async function startPublishingQueue(options) {
    var opts = options || {};
    var skipConfirm = Boolean(opts.skipConfirm);
    var postBtn = opts.postBtn || document.getElementById('gc-post-queue-btn');
    var bundleId = typeof opts.bundleId === 'string' ? opts.bundleId : '';

    if (isToolbarBusy) {
      return { ok: false, reason: 'Kolejka jest już uruchamiana.' };
    }
    isToolbarBusy = true;
    var originalText = postBtn ? postBtn.textContent : 'Publikuj kolejkę';
    setToolbarDisabled(true);

    try {
      var urls = await scrollAllDraftsIntoView(function (count, step) {
        if (postBtn) {
          postBtn.textContent = 'Przewijanie (' + step + ') - ' + count + '…';
        }
        if (skipConfirm) {
          setBridgeBannerStatus('Przygotowywanie kolejki publikacji (' + count + ' draftów)…');
        }
      });

      if (!urls.length) {
        var emptyMsg = 'Nie znaleziono żadnych draftów do wysłania.';
        if (skipConfirm) {
          setBridgeBannerStatus(emptyMsg);
          writeQueueStatus({
            state: 'error',
            bundleId: bundleId,
            lastError: emptyMsg,
            message: emptyMsg
          });
        } else {
          alert(emptyMsg);
        }
        return { ok: false, reason: emptyMsg };
      }

      var favs = getFavList();
      var urlGcs = new Set(urls.map(extractGcFromUrl).filter(Boolean));
      var matchedFavs = favs.filter(function (gc) { return urlGcs.has(gc); });
      var missingFavs = favs.filter(function (gc) { return !urlGcs.has(gc); });

      var photoSummary = getQueuedPhotosSummary();
      var matchedPhotoGcs = photoSummary.cacheCodes.filter(function (gc) { return urlGcs.has(gc); });

      var queueOpts = getActiveQueueOptions();
      var etaSeconds = estimateEtaSeconds(urls.length, queueOpts);

      if (!skipConfirm) {
        var confirmMsg = 'Załadowano ' + urls.length + ' draftów (szacowany czas: ' + formatEtaLabel(etaSeconds) + ').';
        if (favs.length > 0) {
          confirmMsg += '\nPunkty ulubione (FP) dopasowane do kolejki: ' + matchedFavs.length + ' / ' + favs.length + '.';
          if (missingFavs.length > 0) {
            confirmMsg += '\nUwaga - brak na liście draftów: ' + missingFavs.join(', ');
          }
        }
        if (photoSummary.totalPhotos > 0) {
          confirmMsg += '\nZdjęcia z Jeżykk dopasowane do kolejki: ' + matchedPhotoGcs.length + ' / ' + photoSummary.cacheCodes.length + ' keszy (' + photoSummary.totalPhotos + ' zdjęć łącznie).';
        }
        if (queueOpts.cooldownEvery > 0 && queueOpts.cooldownSeconds > 0 && urls.length > queueOpts.cooldownEvery) {
          confirmMsg += '\nTryb dużych paczek: przerwa ' + queueOpts.cooldownSeconds + ' s co ' + queueOpts.cooldownEvery + ' logów' + (queueOpts.skipFailedItems ? ', pomijanie pojedynczych błędów.' : '.');
        } else if (queueOpts.skipFailedItems) {
          confirmMsg += '\nPojedyncze błędy skrzynek będą pomijane i raportowane na końcu.';
        }
        confirmMsg += '\n\nRozpocząć automatyczne publikowanie po kolei?';

        if (GM_getValue(ACTIVE_KEY, false) && !isThisTabQueueRunner()) {
          confirmMsg += '\n\nUWAGA: Kolejka publikacji jest już aktywna w innym oknie/karcie — uruchomienie jej tutaj przejmie wykonywanie w tej karcie.';
        }

        if (!confirm(confirmMsg)) {
          return { ok: false, cancelled: true };
        }
      }

      if (bundleId) {
        await gmSetAsync(AUTO_STARTED_BUNDLE_KEY, bundleId);
        try { GM_setValue(AUTO_STARTED_BUNDLE_KEY, bundleId); } catch (e) {}
      }

      writeStepAttemptsMap({});
      claimQueueRunnerForCurrentTab();

      var firstCode = extractGcFromUrl(urls[0]) || '';
      GM_setValue(FAV_AWARDED_KEY, []);
      GM_setValue(FAV_FAILED_KEY, []);
      GM_setValue(PHOTO_UPLOADED_KEY, []);
      GM_setValue(PHOTO_FAILED_KEY, []);
      GM_setValue(FAILED_KEY, []);
      GM_setValue(QUEUE_POSTED_URLS_KEY, []);
      GM_setValue(ACTIVE_STEP_URL_KEY, '');
      GM_setValue(LAST_ADVANCE_AT_KEY, Date.now());
      GM_setValue(QUEUE_TOTAL_KEY, urls.length);
      GM_setValue(QUEUE_COMPLETED_KEY, 0);
      GM_setValue(QUEUE_PAUSED_KEY, false);
      GM_setValue(QUEUE_CONSECUTIVE_ERRORS_KEY, 0);
      GM_setValue(QUEUE_COOLDOWN_UNTIL_KEY, 0);
      GM_setValue(QUEUE_KEY, urls);
      GM_setValue(ACTIVE_KEY, true);
      touchRunnerHeartbeat();
      writeQueueStatus({
        state: 'running',
        bundleId: bundleId || readQueueStatusSync().bundleId || '',
        total: urls.length,
        completed: 0,
        failed: 0,
        failedItems: [],
        currentCode: firstCode,
        cooldownUntil: 0,
        etaSeconds: etaSeconds,
        lastError: null,
        message: 'Rozpoczęto publikowanie (' + urls.length + ' draftów)…'
      });
      location.assign(urls[0]);
      return { ok: true, count: urls.length };
    } finally {
      isToolbarBusy = false;
      setToolbarDisabled(false);
      if (postBtn) {
        postBtn.textContent = originalText;
      }
    }
  }

  async function initDraftsUploadBridge() {
    if (!isDraftsPage() || bridgeAutoUploadStarted) return;
    bridgeAutoUploadStarted = true;
    bridgeUploadBusyCount += 1;
    try {
      injectStyles();

      var manifest = await loadManifestAsync();
      if (!manifest || !manifest.visitsText) return;

      if (!canThisTabRunAutoUploadBridge()) {
        setBridgeBannerStatus('Paczka z Jeżykk jest obsługiwana w osobnym oknie publikacji.');
        ensureBridgeBannerMounted();
        return;
      }

      await syncFavsFromManifestIfNeeded(manifest);
      updatePhotosButtonAppearance(document.getElementById('gc-photos-status-btn'));

      var favCount = Array.isArray(manifest.favoriteCodes) ? manifest.favoriteCodes.length : 0;
      var photoCount = manifest.totalPhotos || 0;
      var injectedBundleId = await gmGetAsync(VISITS_INJECTED_BUNDLE_KEY, '');
      var autoStartedBundleId = await gmGetAsync(AUTO_STARTED_BUNDLE_KEY, '');
      var alreadyInjected = Boolean(manifest.bundleId) && injectedBundleId === manifest.bundleId;
      var alreadyAutoStarted = Boolean(manifest.bundleId) && autoStartedBundleId === manifest.bundleId;
      var wantsAutoStart = shouldAutoStartQueue(manifest);

      if (alreadyInjected) {
        if (wantsAutoStart && !alreadyAutoStarted && !GM_getValue(ACTIVE_KEY, false)) {
          setBridgeBannerStatus('Paczka już przesłana — automatyczne uruchamianie kolejki publikacji…');
          ensureBridgeBannerMounted();
          await waitForUploadedDraftsRendered(10000);
          await sleep(350);
          await startPublishingQueue({
            skipConfirm: true,
            bundleId: manifest.bundleId || ''
          });
          return;
        }
        setBridgeBannerStatus(
          (manifest.fileName || 'geocache_visits.txt') +
          ' już przesłany (' + manifest.draftCount + ' draftów · ' + favCount + ' FP · ' + photoCount + ' zdjęć) - gotowe do "Publikuj kolejkę".'
        );
        ensureBridgeBannerMounted();
        return;
      }

      setBridgeBannerStatus(
        (manifest.fileName || 'geocache_visits.txt') +
        ' · ' + manifest.draftCount + ' draftów · ' + favCount + ' FP · ' + photoCount + ' zdjęć - oczekiwanie na załadowanie strony draftów…'
      );
      ensureBridgeBannerMounted();

      // Czekamy aż Backbone wyrenderuje #draftsHub z ukrytym input#fileUpload.csv-upload
      var input = await waitForVisitsFileInput(12000);
      if (!input) {
        setBridgeBannerStatus(
          'Nie wykryto pola #fileUpload na stronie - kliknij "Wgraj plik .txt ponownie", gdy lista draftów się załaduje.'
        );
        ensureBridgeBannerMounted();
        writeQueueStatus({
          state: 'error',
          bundleId: manifest.bundleId || '',
          message: 'Nie wykryto pola wgrywania draftów na Geocaching.com.'
        });
        return;
      }

      // Wariant 1A: automatyczne usunięcie starych draftów przed wgraniem nowej paczki
      if (manifest.replaceExistingDrafts) {
        var delRes = await autoDeleteExistingDraftsIfNeeded(manifest);
        if (!delRes.ok) {
          setBridgeBannerStatus(delRes.reason || 'Nie udało się automatycznie usunąć starych draftów.');
          ensureBridgeBannerMounted();
          writeQueueStatus({
            state: 'error',
            bundleId: manifest.bundleId || '',
            lastError: delRes.reason || 'Błąd usuwania starych draftów.',
            message: delRes.reason || 'Nie udało się automatycznie usunąć starych draftów.'
          });
          return;
        }
        // Po in-place usunięciu upewnij się, że #fileUpload nadal jest podpięty w świeżym DOM
        input = await waitForVisitsFileInput(8000);
        if (!input) {
          var missingInputAfterDelMsg =
            'Usunięto stare drafty, ale nie znaleziono pola #fileUpload — kliknij "Wgraj plik .txt ponownie".';
          setBridgeBannerStatus(missingInputAfterDelMsg);
          ensureBridgeBannerMounted();
          writeQueueStatus({
            state: 'error',
            bundleId: manifest.bundleId || '',
            lastError: missingInputAfterDelMsg,
            message: missingInputAfterDelMsg
          });
          return;
        }
      }

      // Krótka pauza na zakończenie podpinania listenerów Backbone po renderze
      await sleep(350);
      setBridgeBannerStatus('Automatyczne wgrywanie ' + (manifest.fileName || 'geocache_visits.txt') + ' do Geocaching.com…');
      ensureBridgeBannerMounted();
      writeQueueStatus({
        state: 'uploading',
        bundleId: manifest.bundleId || '',
        total: Number(manifest.draftCount) || 0,
        completed: 0,
        failed: 0,
        message: 'Wgrywanie ' + (manifest.fileName || 'geocache_visits.txt') + ' na Geocaching.com…'
      });

      var res = await injectVisitsFile();
      if (res.ok) {
        var readyMsg = formatUploadResultMessage(res, manifest);
        setBridgeBannerStatus(readyMsg);
        writeQueueStatus({
          state: 'ready-to-publish',
          bundleId: manifest.bundleId || '',
          total: Number(manifest.draftCount) || res.addedDrafts || 0,
          completed: 0,
          failed: 0,
          failedItems: [],
          lastError: null,
          message: readyMsg
        });

        if (wantsAutoStart && !alreadyAutoStarted && !GM_getValue(ACTIVE_KEY, false)) {
          setBridgeBannerStatus('Wgrano paczkę — uruchamianie kolejki publikacji…');
          ensureBridgeBannerMounted();
          await waitForUploadedDraftsRendered(10000);
          await sleep(350);
          await startPublishingQueue({
            skipConfirm: true,
            bundleId: manifest.bundleId || ''
          });
        }
      } else {
        var failMsg = res.reason || 'Nie udało się automatycznie wgrać pliku.';
        setBridgeBannerStatus(failMsg);
        writeQueueStatus({
          state: 'error',
          bundleId: manifest.bundleId || '',
          lastError: failMsg,
          message: failMsg
        });
      }
      ensureBridgeBannerMounted();
    } finally {
      bridgeUploadBusyCount = Math.max(0, bridgeUploadBusyCount - 1);
    }
  }

  // --- SEKCJA 4: PASEK PRZYCISKÓW NA /account/drafts (ODPORNY NA RE-RENDER) ---

  function createGreenHeartIcon() {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.display = 'block';
    svg.style.flexShrink = '0';
    var path = document.createElementNS(ns, 'path');
    path.setAttribute(
      'd',
      'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z'
    );
    path.setAttribute('fill', '#15803D');
    svg.appendChild(path);
    return svg;
  }

  function updateFavButtonAppearance(btn) {
    if (!btn) return;
    var count = getFavList().length;
    btn.textContent = '';
    btn.appendChild(createGreenHeartIcon());
    btn.appendChild(document.createTextNode('(' + count + ')'));
    btn.setAttribute('aria-label', 'Punkty ulubione (FP): ' + count);
    if (count > 0) {
      btn.classList.add('has-favs');
    } else {
      btn.classList.remove('has-favs');
    }
  }

  function updatePhotosButtonAppearance(btn) {
    if (!btn) return;
    var summary = getQueuedPhotosSummary();
    btn.textContent = 'Zdjęcia (' + summary.totalPhotos + ')';
    if (summary.totalPhotos > 0) {
      btn.classList.add('has-photos');
      btn.title = 'Zdjęcia z Jeżykk dla: ' + summary.cacheCodes.join(', ');
    } else {
      btn.classList.remove('has-photos');
      btn.title = 'Brak oczekujących zdjęć z Jeżykk';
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
      ? 'Usuń wszystkie drafty za pomocą wbudowanego okna potwierdzenia Geocaching.com'
      : 'Brak draftów do usunięcia';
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
    favBtn.title = 'Lista kodów GC do przyznania punktów ulubionych (synchronizowana automatycznie z Jeżykk lub wklejana ręcznie)';
    updateFavButtonAppearance(favBtn);

    favBtn.addEventListener('click', function () {
      if (isToolbarBusy) return;
      var current = getFavList().join(', ');
      var input = prompt(
        'Kody GC do przyznania punktu ulubionego (FP) - synchronizowane automatycznie z Jeżykk lub wpisane ręcznie.\n' +
        'Pozostaw puste, aby wyczyścić listę:',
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
          ? 'Zapisano ' + parsed.length + ' kodów GC do przyznania FP:\n' + parsed.join(', ')
          : 'Wyczyszczono listę FP.'
      );
    });

    // 2. Zdjęcia z Jeżykk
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
          'Brak oczekujących zdjęć w pamięci mostka.\n\n' +
          'Aby je przekazać, przypisz zdjęcia do draftów w aplikacji Jeżykk (' + getTargetStudioHostLabel() + ') i kliknij "Wyślij na Geocaching.com" w oknie Eksport.'
        );
        return;
      }
      var shouldClear = confirm(
        'Oczekujące zdjęcia z Jeżykk: ' + summary.totalPhotos + ' (dla ' + summary.cacheCodes.length + ' keszy):\n' +
        summary.cacheCodes.join(', ') + '\n\n' +
        'Zdjęcia zostaną wgrane automatycznie podczas "Publikuj kolejkę" (lub ręcznie na stronie konkretnego draftu).\n\n' +
        'Kliknij OK, aby WYCZYŚCIĆ kolejkę zdjęć, lub Anuluj, aby ją zachować.'
      );
      if (shouldClear) {
        await clearBridgeBundle();
        updatePhotosButtonAppearance(photosBtn);
      }
    });

    // 3. Publikuj kolejkę
    var postBtn = document.createElement('button');
    postBtn.id = 'gc-post-queue-btn';
    postBtn.type = 'button';
    postBtn.className = 'gc-auto-btn gc-auto-btn-primary';
    postBtn.textContent = 'Publikuj kolejkę';
    postBtn.title = 'Przewiń listę i opublikuj wszystkie drafty po kolei (razem ze zdjęciami i FP)';

    postBtn.addEventListener('click', function () {
      var manifest = loadManifestSync();
      startPublishingQueue({
        skipConfirm: false,
        postBtn: postBtn,
        bundleId: (manifest && manifest.bundleId) || ''
      });
    });

    // 4. Przekaż drafty do Jeżykk - przycisk dzielony z wyborem trybu (Blank / Short / Full) zapamiętywanym jak ustawienie
    var STUDIO_MODE_META = {
      empty: {
        shortName: 'Bez treści (Blank)',
        title: 'Bez treści (Blank)',
        desc: 'Przekazuje kody GC, daty, godziny i typy z pustym polem treści',
        iconSvg:
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>' +
          '<polyline points="14 2 14 8 20 8"/>' +
          '</svg>'
      },
      fast: {
        shortName: 'Skrócona treść (Short)',
        title: 'Skrócona treść (Short)',
        desc: 'Szybki podgląd z listy bez końcowego „…”, ucięte z czerwoną flagą',
        iconSvg:
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<path d="M14 2H6a2 2 0 0 0-2 2v16l4-2.5L12 20l4-2.5L20 20V8z"/>' +
          '<polyline points="14 2 14 8 20 8"/>' +
          '<line x1="8" y1="11" x2="16" y2="11"/>' +
          '<line x1="8" y1="14.5" x2="12.5" y2="14.5"/>' +
          '</svg>'
      },
      full: {
        shortName: 'Pełna treść (Full)',
        title: 'Pełna treść (Full)',
        desc: 'Dopobiera w tle pełne treści dla dłuższych draftów',
        iconSvg:
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>' +
          '<polyline points="14 2 14 8 20 8"/>' +
          '<line x1="8" y1="12" x2="16" y2="12"/>' +
          '<line x1="8" y1="15.5" x2="16" y2="15.5"/>' +
          '<line x1="8" y1="19" x2="13" y2="19"/>' +
          '</svg>'
      }
    };

    function getSavedStudioTransferMode() {
      try {
        var saved = GM_getValue(STUDIO_TRANSFER_MODE_KEY, 'fast');
        if (saved === 'empty' || saved === 'fast' || saved === 'full') return saved;
      } catch (e) {
        // ignore storage read error
      }
      return 'fast';
    }

    function saveStudioTransferMode(mode) {
      try {
        GM_setValue(STUDIO_TRANSFER_MODE_KEY, mode);
      } catch (e) {
        // ignore sync write error
      }
      gmSetAsync(STUDIO_TRANSFER_MODE_KEY, mode).catch(function () {});
    }

    var selectedStudioMode = getSavedStudioTransferMode();

    var splitWrap = document.createElement('div');
    splitWrap.id = 'gc-send-to-studio-wrap';
    splitWrap.className = 'gc-studio-split-wrap';

    var sendToStudioBtn = document.createElement('button');
    sendToStudioBtn.id = 'gc-send-to-studio-btn';
    sendToStudioBtn.type = 'button';
    sendToStudioBtn.className = 'gc-auto-btn gc-auto-btn-studio gc-auto-btn-studio-main';

    var sendLabelSpan = document.createElement('span');
    sendLabelSpan.className = 'gc-studio-btn-label';
    sendLabelSpan.textContent = 'Edytuj w Jeżykk';

    sendToStudioBtn.appendChild(sendLabelSpan);

    var STUDIO_GEAR_ICON_SVG =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="3"/>' +
      '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>' +
      '</svg>';

    var STUDIO_DROPDOWN_ARROW_SVG =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<polyline points="6 9 12 15 18 9"/>' +
      '</svg>';

    var sendCaretBtn = document.createElement('button');
    sendCaretBtn.id = 'gc-send-to-studio-caret-btn';
    sendCaretBtn.type = 'button';
    sendCaretBtn.className = 'gc-auto-btn gc-auto-btn-studio gc-auto-btn-studio-caret';
    sendCaretBtn.setAttribute('aria-haspopup', 'menu');
    sendCaretBtn.setAttribute('aria-expanded', 'false');

    var sendIconSpan = document.createElement('span');
    sendIconSpan.className = 'gc-studio-btn-icon';
    sendIconSpan.innerHTML = STUDIO_GEAR_ICON_SVG;
    sendCaretBtn.appendChild(sendIconSpan);

    var sendArrowSpan = document.createElement('span');
    sendArrowSpan.className = 'gc-studio-btn-arrow';
    sendArrowSpan.innerHTML = STUDIO_DROPDOWN_ARROW_SVG;
    sendCaretBtn.appendChild(sendArrowSpan);

    var dropdownMenu = document.createElement('div');
    dropdownMenu.id = 'gc-send-to-studio-menu';
    dropdownMenu.className = 'gc-studio-dropdown';
    dropdownMenu.setAttribute('role', 'menu');

    var dropdownHeader = document.createElement('div');
    dropdownHeader.className = 'gc-studio-dropdown-header';
    dropdownHeader.textContent = 'Tryb przekazywania treści';
    dropdownMenu.appendChild(dropdownHeader);

    var studioMenuItems = [];

    function syncStudioModeUI() {
      var meta = STUDIO_MODE_META[selectedStudioMode] || STUDIO_MODE_META.fast;
      sendToStudioBtn.title = 'Edytuj w Jeżykk - aktywny tryb: ' + meta.shortName + '. Kliknij, aby przekazać drafty (ikona obok zmienia tryb).';
      sendCaretBtn.title = 'Aktywny tryb: ' + meta.shortName + ' - kliknij, aby zmienić (Blank / Short / Full)';
      sendCaretBtn.setAttribute('aria-label', 'Zmień tryb przekazywania treści (aktualnie: ' + meta.shortName + ')');

      for (var i = 0; i < studioMenuItems.length; i++) {
        var entry = studioMenuItems[i];
        var isActive = entry.mode === selectedStudioMode;
        entry.btn.classList.toggle('is-selected', isActive);
        entry.btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
        entry.checkEl.textContent = isActive ? '✓' : '';
      }
    }

    function closeStudioMenu() {
      dropdownMenu.classList.remove('is-open');
      sendCaretBtn.setAttribute('aria-expanded', 'false');
    }

    function toggleStudioMenu(ev) {
      if (ev) ev.stopPropagation();
      if (isToolbarBusy) return;
      var willOpen = !dropdownMenu.classList.contains('is-open');
      if (willOpen) {
        dropdownMenu.classList.add('is-open');
        sendCaretBtn.setAttribute('aria-expanded', 'true');
      } else {
        closeStudioMenu();
      }
    }

    async function runSendDraftsToStudio(mode) {
      if (isToolbarBusy) return;
      closeStudioMenu();
      isToolbarBusy = true;
      var originalLabel = 'Edytuj w Jeżykk';
      setToolbarDisabled(true);

      try {
        await scrollAllDraftsIntoView(function (count, step) {
          sendLabelSpan.textContent = 'Przewijanie (' + step + ') - ' + count + '…';
        });

        sendLabelSpan.textContent = 'Zbieranie draftów…';
        var bundle = await collectAllDraftsForStudio({
          mode: mode,
          onStatus: function (statusLabel) {
            sendLabelSpan.textContent = statusLabel;
          }
        });

        if (!bundle.records.length || !bundle.visitsText) {
          alert('Nie znaleziono żadnych draftów na stronie do przekazania do Jeżykk.');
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
          cacheTypes: bundle.cacheTypes,
          favoriteCodes: bundle.favoriteCodes,
          truncatedIndices: bundle.truncatedIndices || [],
          importMode: mode === 'empty' || mode === 'full' ? mode : 'fast'
        };

        var serializedPayload = JSON.stringify(transferPayload);
        await gmSetAsync(INCOMING_DRAFTS_KEY, serializedPayload);
        try {
          GM_setValue(INCOMING_DRAFTS_KEY, serializedPayload);
        } catch (e) {
          // ignore sync fallback error
        }

        var targetUrl = await getTargetStudioUrlAsync();
        var targetHost = getTargetStudioHostLabel(targetUrl);
        sendLabelSpan.textContent = 'Otwieranie ' + targetHost + ' (' + bundle.records.length + ')…';

        // Preferuj GM_openInTab - działa niezawodnie nawet po długim async/await (nie blokuje go przeglądarka i zawsze przełącza na kartę Jeżykk)
        if (typeof GM_openInTab === 'function') {
          GM_openInTab(targetUrl, { active: true, insert: true, setParent: true });
          sendLabelSpan.textContent = '✓ Otwarto ' + targetHost + ' (' + bundle.records.length + ')';
          await sleep(1200);
          return;
        }

        // Fallback, gdy menedżer skryptów nie udostępnia GM_openInTab
        var openedWin = null;
        try {
          openedWin = window.open(targetUrl, STUDIO_WINDOW_NAME);
        } catch (e) {
          openedWin = null;
        }
        if (openedWin && !openedWin.closed) {
          studioWindowRef = openedWin;
          try {
            openedWin.focus();
          } catch (e) {
            // ignore focus restriction
          }
        } else {
          window.open(targetUrl, '_blank', 'noopener');
        }
      } catch (err) {
        console.error('[GC Drafts Auto] Błąd przekazywania draftów do Jeżykk:', err);
        alert('Nie udało się przekazać draftów do Jeżykk: ' + (err && err.message ? err.message : String(err)));
      } finally {
        isToolbarBusy = false;
        setToolbarDisabled(false);
        sendLabelSpan.textContent = originalLabel;
        syncStudioModeUI();
      }
    }

    function createStudioMenuItem(mode) {
      var meta = STUDIO_MODE_META[mode];
      var itemBtn = document.createElement('button');
      itemBtn.type = 'button';
      itemBtn.className = 'gc-studio-dropdown-item';
      itemBtn.setAttribute('role', 'menuitemradio');
      itemBtn.setAttribute('aria-checked', 'false');

      var checkEl = document.createElement('span');
      checkEl.className = 'gc-studio-check';
      checkEl.setAttribute('aria-hidden', 'true');

      var iconEl = document.createElement('span');
      iconEl.className = 'gc-studio-item-icon';
      iconEl.innerHTML = meta.iconSvg;

      var textWrap = document.createElement('span');
      textWrap.className = 'gc-studio-item-text';

      var titleSpan = document.createElement('span');
      titleSpan.className = 'gc-studio-dropdown-title';
      titleSpan.textContent = meta.title;

      var descSpan = document.createElement('span');
      descSpan.className = 'gc-studio-dropdown-desc';
      descSpan.textContent = meta.desc;

      textWrap.appendChild(titleSpan);
      textWrap.appendChild(descSpan);

      itemBtn.appendChild(checkEl);
      itemBtn.appendChild(iconEl);
      itemBtn.appendChild(textWrap);

      itemBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        selectedStudioMode = mode;
        saveStudioTransferMode(mode);
        syncStudioModeUI();
        closeStudioMenu();
      });

      studioMenuItems.push({ mode: mode, btn: itemBtn, checkEl: checkEl });
      return itemBtn;
    }

    // Kolejność: Blank -> Short -> Full
    dropdownMenu.appendChild(createStudioMenuItem('empty'));
    dropdownMenu.appendChild(createStudioMenuItem('fast'));
    dropdownMenu.appendChild(createStudioMenuItem('full'));
    syncStudioModeUI();

    sendToStudioBtn.addEventListener('click', function () {
      runSendDraftsToStudio(selectedStudioMode);
    });
    sendCaretBtn.addEventListener('click', toggleStudioMenu);

    document.addEventListener('click', function (ev) {
      if (!splitWrap.contains(ev.target)) {
        closeStudioMenu();
      }
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') closeStudioMenu();
    });

    splitWrap.appendChild(sendToStudioBtn);
    splitWrap.appendChild(sendCaretBtn);
    splitWrap.appendChild(dropdownMenu);

    // 5. Usuń wszystkie drafty (odsunięte na prawą stronę górnego paska)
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
        alert('Brak draftów do usunięcia.');
        return;
      }
      nativeDeleteAll.click();
    });

    studioBar.appendChild(splitWrap);
    studioBar.appendChild(deleteAllBtn);

    var existingQueue = GM_getValue(QUEUE_KEY, []);
    var hasPausedQueue =
      Boolean(GM_getValue(ACTIVE_KEY, false)) &&
      Boolean(GM_getValue(QUEUE_PAUSED_KEY, false)) &&
      Array.isArray(existingQueue) &&
      existingQueue.length > 0;

    bar.appendChild(postBtn);
    if (hasPausedQueue) {
      var resumeBtn = document.createElement('button');
      resumeBtn.id = 'gc-resume-queue-btn';
      resumeBtn.type = 'button';
      resumeBtn.className = 'gc-auto-btn gc-auto-btn-photos';
      resumeBtn.textContent = '▶ Wznów kolejkę (' + existingQueue.length + ')';
      resumeBtn.title = 'Wznów wstrzymaną kolejkę bez ponownego skanowania listy';
      resumeBtn.addEventListener('click', function () {
        var latest = GM_getValue(QUEUE_KEY, []);
        if (!Array.isArray(latest) || !latest.length) {
          alert('Brak pozostałych draftów w zapisanej kolejce.');
          resumeBtn.remove();
          return;
        }
        GM_setValue(QUEUE_PAUSED_KEY, false);
        GM_setValue(QUEUE_CONSECUTIVE_ERRORS_KEY, 0);
        GM_setValue(ACTIVE_KEY, true);
        writeQueueStatus({
          state: 'running',
          currentCode: extractGcFromUrl(latest[0]) || '',
          lastError: null,
          message: 'Wznowiono kolejkę (' + latest.length + ' pozostałych)…'
        });
        location.assign(latest[0]);
      });
      bar.appendChild(resumeBtn);
    }
    bar.appendChild(favBtn);
    bar.appendChild(photosBtn);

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
    if (!isDraftsPage() || GM_getValue(ACTIVE_KEY, false) || isBridgeUploadBusy()) return;
    var itemsCount = queryAllFirst(SELECTORS.draftItem).length;
    if (itemsCount > 0) {
      hadDraftItemsOnPage = true;
      return;
    }

    var isEmptyVisible = Boolean(document.querySelector('#draftList .drafts-empty'));
    if (hadDraftItemsOnPage && isEmptyVisible && !isAutoClearingEmpty) {
      // Nie czyść paczki, jeśli w pamięci czeka jeszcze niewgrany manifest z Jeżykk
      // (np. wariant 1A usuwa stare drafty przed wgraniem nowej paczki albo użytkownik
      // ręcznie wyczyścił stare drafty przed kliknięciem "Wgraj plik .txt ponownie").
      var syncManifest = loadManifestSync();
      if (syncManifest && syncManifest.visitsText) {
        var syncInjectedId = GM_getValue(VISITS_INJECTED_BUNDLE_KEY, '');
        if (!syncManifest.bundleId || syncInjectedId !== syncManifest.bundleId) {
          hadDraftItemsOnPage = false;
          return;
        }
      }

      hadDraftItemsOnPage = false;
      isAutoClearingEmpty = true;
      Promise.all([
        loadManifestAsync(),
        gmGetAsync(VISITS_INJECTED_BUNDLE_KEY, '')
      ]).then(function (results) {
        var manifest = results[0];
        var injectedId = results[1];
        if (isBridgeUploadBusy()) {
          isAutoClearingEmpty = false;
          return;
        }
        if (manifest && manifest.visitsText && (!manifest.bundleId || injectedId !== manifest.bundleId)) {
          isAutoClearingEmpty = false;
          return;
        }
        bridgeBannerDismissed = true;
        return clearBridgeBundle().then(function () {
          var banner = document.getElementById('gc-bridge-upload-banner');
          if (banner) banner.remove();
          isAutoClearingEmpty = false;
        });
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
    getQueueStatus: readQueueStatusAsync,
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

  var isQueueActiveNow = Boolean(GM_getValue(ACTIVE_KEY, false));
  if (isQueueActiveNow) {
    if (!isDraftsPage()) {
      processQueueStep();
    } else {
      // Jesli Geocaching.com przekierowal z powrotem na /account/drafts po wyslaniu logu, kontynuuj kolejke
      var pendingStepUrl = GM_getValue(ACTIVE_STEP_URL_KEY, '');
      var lastAdvanceAt = Number(GM_getValue(LAST_ADVANCE_AT_KEY, 0)) || 0;
      if (pendingStepUrl || (lastAdvanceAt > 0 && Date.now() - lastAdvanceAt < 15000)) {
        processQueueStep();
      }
    }
  } else if (isComposePage()) {
    mountManualComposePhotoButton();
  }
})();
