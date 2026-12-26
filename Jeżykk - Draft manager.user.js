
// ==UserScript==
// @name         Jeżykk - Draft manager
// @namespace    https://github.com/sernikk-gc/gcscripts
// @version      3.6.0
// @description  Autoscroll listy draftów, kolejka publikacji, automatyczne FP, wgrywanie zdjęć oraz dwukierunkowy mostek z aplikacją Jeżykk.
// @author       sernikk (+Jeżykk)
// @icon         https://draft.geopyra.pl/favicon.svg?v=jezykk1
// @updateURL    https://github.com/sernikk-gc/GC-scripts/raw/refs/heads/main/Je%C5%BCykk%20-%20Draft%20manager.user.js
// @downloadURL  https://github.com/sernikk-gc/GC-scripts/raw/refs/heads/main/Je%C5%BCykk%20-%20Draft%20manager.user.js
// @match        https://draft.geopyra.pl/*
// @match        https://www.geocaching.com/account/drafts*
// @match        https://www.geocaching.com/live/geocache/*
// @match        https://www.geocaching.com/geocache/*
// @match        https://www.geocaching.com/live/log/*
// @match        https://www.geocaching.com/seek/log.aspx*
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

  var SCRIPT_VERSION = '3.6.0';

  // Centralna konfiguracja domen aplikacji Jeżykk (łatwa zmiana adresu w przyszłości)
  var DEFAULT_STUDIO_ORIGIN = 'https://draft.geopyra.pl';
  var STUDIO_HOSTS = ["draft.geopyra.pl"];
  var LAST_STUDIO_ORIGIN_KEY = 'jezykk_last_studio_origin_v1';
  var STUDIO_WINDOW_NAME = 'jezykk_draft_manager';

  // Klucze kolejki i Favów (kompatybilne z GC-scripts v2.x)
  var QUEUE_KEY = 'gc_auto_post_queue_v1';
  var FAILED_KEY = 'gc_auto_post_failed_v1';
  var ACTIVE_KEY = 'gc_auto_post_active_v1';
  var ACTIVE_STEP_URL_KEY = 'gc_auto_post_active_step_url_v1';
  var LAST_ADVANCE_AT_KEY = 'gc_auto_post_last_advance_at_v1';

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

  var EVT_PING = 'geodraft-bridge:ping';
  var EVT_READY = 'geodraft-bridge:ready';
  var EVT_REQUEST = 'geodraft-bridge:request';
  var EVT_RESPONSE = 'geodraft-bridge:response';
  var EVT_INCOMING_DRAFTS = 'geodraft-bridge:incoming-drafts';

  var host = window.location.hostname.toLowerCase();
  var isGeocaching = host === 'www.geocaching.com' || host.endsWith('.geocaching.com');
  var isStudioHost = STUDIO_HOSTS.indexOf(host) !== -1;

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
    try {
      var saved = GM_getValue(LAST_STUDIO_ORIGIN_KEY, '');
      if (typeof saved === 'string' && /^https?:\/\//i.test(saved)) {
        var parsed = new URL(saved);
        if (STUDIO_HOSTS.indexOf(parsed.hostname.toLowerCase()) !== -1) {
          return parsed.protocol + '//' + parsed.host;
        }
      }
    } catch (e) {
      // Fallback to default origin
    }
    return DEFAULT_STUDIO_ORIGIN;
  }

  function getTargetStudioUrl() {
    return getTargetStudioOrigin() + '/';
  }

  function getTargetStudioHostLabel() {
    try {
      return new URL(getTargetStudioUrl()).host;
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

  // =========================================================================
  // CZĘŚĆ 1: APLIKACJA JEŻYKK (auto-wykrywanie domeny i dwukierunkowy mostek)
  // =========================================================================
  if (isStudioHost) {
    // Zapamiętaj ostatnio odwiedzony adres aplikacji na wypadek przyszłej zmiany domeny
    try {
      if (window.location.origin && /^https?:\/\//i.test(window.location.origin)) {
        GM_setValue(LAST_STUDIO_ORIGIN_KEY, window.location.origin);
        gmSetAsync(LAST_STUDIO_ORIGIN_KEY, window.location.origin);
      }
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
              'cache-info'
            ]
          })
        })
      );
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
    });

    window.addEventListener('focus', function () {
      notifyIncomingDraftsIfPending();
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        notifyIncomingDraftsIfPending();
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

    function parseGcPageHtml(html, finalUrl, code) {
      var headEndIdx = html.search(/<\/head>/i);
      var headHtml = headEndIdx !== -1 ? html.slice(0, headEndIdx + 7) : html.slice(0, 32768);

      var doc = null;
      if (typeof DOMParser === 'function') {
        try {
          doc = new DOMParser().parseFromString(html, 'text/html');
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
            name = decodeHtmlText(ogMeta.getAttribute('content')).replace(/^GC[A-Z0-9]{1,8}\s+/i, '').trim();
          }
        }
      }
      if (!name) {
        var ogTitleMatch =
          headHtml.match(/<meta\s+[^>]*property=(["'])og:title\1[^>]*content=(["'])([\s\S]*?)\2/i) ||
          headHtml.match(/<meta\s+[^>]*content=(["'])([\s\S]*?)\1[^>]*property=(["'])og:title\3/i);
        if (ogTitleMatch) {
          var rawOg = ogTitleMatch[3] !== undefined ? ogTitleMatch[3] : ogTitleMatch[2];
          name = decodeHtmlText(rawOg).replace(/^GC[A-Z0-9]{1,8}\s+/i, '').trim();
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

      var hasRichMeta =
        difficulty !== undefined ||
        terrain !== undefined ||
        Boolean(container) ||
        Boolean(owner) ||
        Boolean(location) ||
        Boolean(descriptionSnippet) ||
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

    async function fetchSingleCacheInfo(code, useSession) {
      var normalized = String(code || '').trim().toUpperCase();
      if (!/^GC[A-Z0-9]{1,8}$/.test(normalized)) {
        return { code: normalized, status: 'error', message: 'Nieprawidłowy kod GC.' };
      }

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
        return {
          code: normalized,
          status: 'rate-limited',
          httpStatus: httpStatus,
          message: 'Geocaching.com zwrócił limit zapytań (HTTP 429).'
        };
      }
      if (httpStatus === 403) {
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
        return { code: normalized, status: 'not-found', httpStatus: httpStatus };
      }

      var lowerBody = body.slice(0, 12000).toLowerCase();
      if (
        lowerBody.indexOf('cf-browser-verification') !== -1 ||
        lowerBody.indexOf('challenge-platform') !== -1 ||
        lowerBody.indexOf('attention required! | cloudflare') !== -1 ||
        (lowerBody.indexOf('<title>just a moment') !== -1 && lowerBody.indexOf('cloudflare') !== -1)
      ) {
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
      return parsed;
    }

    document.addEventListener(EVT_REQUEST, async function (ev) {
      var req = safeParse(ev.detail);
      if (!req || !req.requestId || !req.action) return;

      try {
        if (req.action === 'fetch-cache-info') {
          var fetchPayload = req.payload || {};
          var infoResult = await fetchSingleCacheInfo(
            fetchPayload.code,
            Boolean(fetchPayload.useSession)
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

          await gmSetAsync(MANIFEST_KEY, JSON.stringify(manifest));
          await gmSetAsync(PHOTO_DONE_CODES_KEY, JSON.stringify([]));
          await gmSetAsync(VISITS_INJECTED_BUNDLE_KEY, '');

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

          await cleanupOldPhotos(activeKeys);
          reply(req.requestId, true, { bundleId: manifest.bundleId, favCount: syncedFavs.length });
          return;
        }

        if (req.action === 'launch') {
          var rawLaunchUrl = (req.payload && typeof req.payload.url === 'string' && req.payload.url) || 'https://www.geocaching.com/account/drafts';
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
          if (typeof GM_openInTab === 'function') {
            GM_openInTab(safeLaunchUrl, { active: true, insert: true, setParent: true });
          } else {
            window.open(safeLaunchUrl, '_blank', 'noopener');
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
  var activeManifestCache = null;
  var activeFavsCache = null;
  var hadDraftItemsOnPage = false;
  var isAutoClearingEmpty = false;
  var studioWindowRef = null;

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
      return { ok: false, reason: 'Brak oczekujacej paczki z Jezykk.' };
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

  function stopQueue(reason) {
    GM_setValue(ACTIVE_KEY, false);
    GM_setValue(ACTIVE_STEP_URL_KEY, '');
    GM_setValue(LAST_ADVANCE_AT_KEY, 0);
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
      '  background: #FBF4E8 !important;',
      '  border-color: #C79B63 !important;',
      '  color: #7A4F20 !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-primary:hover:not(:disabled) {',
      '  background: #F4E6CE !important;',
      '  border-color: #94632D !important;',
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
      (typeof raw.referenceCode === 'string' && /^GC[A-Z0-9]{1,8}$/i.test(raw.referenceCode) ? raw.referenceCode : '') ||
      (typeof raw.code === 'string' && /^GC[A-Z0-9]{1,8}$/i.test(raw.code) ? raw.code : '');

    if (!codeCandidate) return null;
    var code = String(codeCandidate).trim().toUpperCase();
    if (!/^GC[A-Z0-9]{1,8}$/.test(code)) return null;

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
        if (/^GC[A-Z0-9]{1,8}$/i.test(pt)) continue;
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

  async function collectAllDraftsForStudio(onStatus) {
    var apiRecords = await fetchAllDraftsFromApiIfAvailable();
    var allApiByGuid = {};
    var allApiByRef = {};
    var allApiByCode = {};

    var registerApi = function (list) {
      for (var i = 0; i < list.length; i++) {
        var rec = list[i];
        if (rec.guid) {
          allApiByGuid[rec.guid] = rec;
        }
        if (rec.draftRefCode) {
          allApiByRef[rec.draftRefCode] = rec;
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
      } else if (domRec.draftRefCode && allApiByRef[domRec.draftRefCode] && !usedApiRecords.has(allApiByRef[domRec.draftRefCode])) {
        matchedApi = allApiByRef[domRec.draftRefCode];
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
        var resolvedText = '';
        var resolvedFullNote = false;
        var resolvedTruncated = false;

        if (matchedApi.hasFullNote) {
          resolvedText = matchedApi.text;
          resolvedFullNote = true;
          resolvedTruncated = false;
        } else if (matchedApi.text) {
          resolvedText = matchedApi.text;
          resolvedFullNote = false;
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

    // Jeśli część wpisów ma tylko skrócony podgląd (...), spróbuj pobrać pełną treść z pojedynczego endpointu (najpierw 1 testowy wpis)
    var truncatedTargets = [];
    for (var ti = 0; ti < merged.length; ti++) {
      if (merged[ti].isTruncated && !merged[ti].hasFullNote) {
        truncatedTargets.push(ti);
      }
    }

    if (truncatedTargets.length > 0) {
      if (typeof onStatus === 'function') {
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
            if (typeof onStatus === 'function') {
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

  async function submitWithRetry(postButtonSelectors, successSelectors, errorSelectors, maxRetries, currentQueueUrl) {
    var lastError = null;

    for (var attempt = 1; attempt <= maxRetries; attempt++) {
      if (hasPostedBannerNow() || !isComposePage()) {
        console.log('[GC Drafts Auto] Log already posted.');
        return;
      }

      console.log('[GC Drafts Auto] Waiting for Post button (attempt ' + attempt + '/' + maxRetries + ')...');
      var btn = await waitForStableEnabledButton(postButtonSelectors, TIMING.buttonTimeoutMs, 600);

      var preExistingAlerts = collectAlertTexts(errorSelectors);

      await randomSleep(TIMING.beforeClick);
      if (!GM_getValue(ACTIVE_KEY, false)) return;
      if (currentQueueUrl) {
        GM_setValue(ACTIVE_STEP_URL_KEY, currentQueueUrl);
      }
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
        if (hasPostedBannerNow() || !isComposePage()) {
          console.log('[GC Drafts Auto] Log posted (detected after timeout check).');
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

  async function advanceQueueToNext(expectedUrl) {
    var currentQueue = GM_getValue(QUEUE_KEY, []);
    var remaining = currentQueue;
    if (currentQueue.length > 0 && (!expectedUrl || currentQueue[0] === expectedUrl)) {
      remaining = currentQueue.slice(1);
      GM_setValue(QUEUE_KEY, remaining);
    }
    GM_setValue(ACTIVE_STEP_URL_KEY, '');
    GM_setValue(LAST_ADVANCE_AT_KEY, Date.now());

    if (remaining.length > 0) {
      console.log('[GC Drafts Auto] Navigating to next draft (' + remaining.length + ' left):', remaining[0]);
      location.assign(remaining[0]);
    } else {
      await finishQueueAndCleanup('Wszystkie drafty z kolejki zostały wysłane. Lista FP i zdjęć została wyczyszczona.');
    }
  }

  async function processQueueStep() {
    if (hasRunStep) return;
    hasRunStep = true;

    if (!GM_getValue(ACTIVE_KEY, false)) return;

    var queue = GM_getValue(QUEUE_KEY, []);
    if (!queue.length) {
      await finishQueueAndCleanup('Kolejka draftów zakończona. Lista FP i zdjęć została wyczyszczona.');
      return;
    }

    await waitForWindowLoad();

    // Jesli strona po publikacji przekierowala poza /compose (np. /live/geocache/GC.../log/..., /geocache/GC... lub /account/drafts)
    if (!isComposePage()) {
      var activeStepUrl = GM_getValue(ACTIVE_STEP_URL_KEY, '');
      console.log('[GC Drafts Auto] Landed on post-submit page:', location.pathname, 'activeStepUrl:', activeStepUrl || '(already advanced)');
      await randomSleep(TIMING.afterSuccess);
      if (!GM_getValue(ACTIVE_KEY, false)) return;

      if (activeStepUrl && queue[0] === activeStepUrl) {
        await advanceQueueToNext(activeStepUrl);
      } else {
        // Kolejka zostala juz przesunieta wczesniej (np. wyscig przekierowania GC z location.assign)
        var latestQueue = GM_getValue(QUEUE_KEY, []);
        GM_setValue(ACTIVE_STEP_URL_KEY, '');
        if (latestQueue.length > 0) {
          GM_setValue(LAST_ADVANCE_AT_KEY, Date.now());
          location.assign(latestQueue[0]);
        } else {
          await finishQueueAndCleanup('Wszystkie drafty z kolejki zostały wysłane. Lista FP i zdjęć została wyczyszczona.');
        }
      }
      return;
    }

    try {
      var currentQueueUrl = queue[0];

      console.log('[GC Drafts Auto] Page loaded, waiting before processing...');
      await randomSleep(TIMING.afterPageLoad);
      if (!GM_getValue(ACTIVE_KEY, false)) return;

      var gcCode = getCurrentComposeGcCode();

      // Krok 1: Wgraj zdjecia z paczki Jezykk i poczekaj na zakonczenie uploadu
      await tryUploadQueuedPhotos(gcCode);
      if (!GM_getValue(ACTIVE_KEY, false)) return;

      // Krok 2: Przyznaj punkt ulubiony (Fav)
      await tryAwardFavoritePoint(gcCode);
      if (!GM_getValue(ACTIVE_KEY, false)) return;

      // Krok 3: Wyslij log
      await submitWithRetry(
        SELECTORS.postButton,
        SELECTORS.successToast,
        SELECTORS.errorBanner,
        MAX_RETRIES,
        currentQueueUrl
      );

      await randomSleep(TIMING.afterSuccess);
      if (!GM_getValue(ACTIVE_KEY, false)) return;
      await advanceQueueToNext(currentQueueUrl);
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
    stopBtn.textContent = 'Zatrzymaj kolejkę';
    stopBtn.style.position = 'fixed';
    stopBtn.style.bottom = '16px';
    stopBtn.style.right = '16px';
    stopBtn.style.zIndex = '999999';
    stopBtn.style.padding = '10px 16px';
    stopBtn.style.background = '#B91C1C';
    stopBtn.style.color = '#fff';
    stopBtn.style.border = '1px solid #991B1B';
    stopBtn.style.borderRadius = '8px';
    stopBtn.style.cursor = 'pointer';
    stopBtn.style.fontFamily = 'system-ui, -apple-system, sans-serif';
    stopBtn.style.fontSize = '13px';
    stopBtn.style.fontWeight = '600';
    stopBtn.style.boxShadow = '0 4px 14px rgba(0,0,0,0.24)';

    stopBtn.addEventListener('click', function () {
      var summary = buildQueueSummaryMessage('Kolejka zatrzymana ręcznie.', { includePending: true });
      stopQueue('Stopped manually');
      alert(summary);
    });

    document.body.appendChild(stopBtn);
  }

  // Ręczny przycisk wgrywania zdjęć na pojedynczej stronie /compose, gdy kolejka NIE jest aktywna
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
      return;
    }

    // Krótka pauza na zakończenie podpinania listenerów Backbone po renderze
    await sleep(350);
    setBridgeBannerStatus('Automatyczne wgrywanie ' + (manifest.fileName || 'geocache_visits.txt') + ' do Geocaching.com…');
    ensureBridgeBannerMounted();

    var res = await injectVisitsFile();
    if (res.ok) {
      setBridgeBannerStatus(formatUploadResultMessage(res, manifest));
    } else {
      setBridgeBannerStatus(res.reason || 'Nie udało się automatycznie wgrać pliku.');
    }
    ensureBridgeBannerMounted();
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
          alert('Nie znaleziono żadnych draftów do wysłania.');
          return;
        }

        var favs = getFavList();
        var urlGcs = new Set(urls.map(extractGcFromUrl).filter(Boolean));
        var matchedFavs = favs.filter(function (gc) { return urlGcs.has(gc); });
        var missingFavs = favs.filter(function (gc) { return !urlGcs.has(gc); });

        var photoSummary = getQueuedPhotosSummary();
        var matchedPhotoGcs = photoSummary.cacheCodes.filter(function (gc) { return urlGcs.has(gc); });

        var confirmMsg = 'Załadowano ' + urls.length + ' draftów.';
        if (favs.length > 0) {
          confirmMsg += '\nPunkty ulubione (FP) dopasowane do kolejki: ' + matchedFavs.length + ' / ' + favs.length + '.';
          if (missingFavs.length > 0) {
            confirmMsg += '\nUwaga - brak na liście draftów: ' + missingFavs.join(', ');
          }
        }
        if (photoSummary.totalPhotos > 0) {
          confirmMsg += '\nZdjęcia z Jeżykk dopasowane do kolejki: ' + matchedPhotoGcs.length + ' / ' + photoSummary.cacheCodes.length + ' keszy (' + photoSummary.totalPhotos + ' zdjęć łącznie).';
        }
        confirmMsg += '\n\nRozpocząć automatyczne publikowanie po kolei?';

        if (!confirm(confirmMsg)) {
          return;
        }

        GM_setValue(FAV_AWARDED_KEY, []);
        GM_setValue(FAV_FAILED_KEY, []);
        GM_setValue(PHOTO_UPLOADED_KEY, []);
        GM_setValue(PHOTO_FAILED_KEY, []);
        GM_setValue(ACTIVE_STEP_URL_KEY, '');
        GM_setValue(LAST_ADVANCE_AT_KEY, Date.now());
        GM_setValue(QUEUE_KEY, urls);
        GM_setValue(ACTIVE_KEY, true);
        location.assign(urls[0]);
      } finally {
        isToolbarBusy = false;
        setToolbarDisabled(false);
        postBtn.textContent = originalText;
      }
    });

    // 4. Przekaż drafty do Jeżykk i zawsze przełącz / otwórz aktywną kartę aplikacji
    var sendToStudioBtn = document.createElement('button');
    sendToStudioBtn.id = 'gc-send-to-studio-btn';
    sendToStudioBtn.type = 'button';
    sendToStudioBtn.className = 'gc-auto-btn gc-auto-btn-studio';
    sendToStudioBtn.textContent = 'Edytuj w Jeżykk';
    sendToStudioBtn.title = 'Przewiń wszystkie drafty ze strony i przekaż je do masowej obróbki w Jeżykk';

    sendToStudioBtn.addEventListener('click', async function () {
      if (isToolbarBusy) return;
      isToolbarBusy = true;
      var originalText = sendToStudioBtn.textContent;
      setToolbarDisabled(true);

      try {
        await scrollAllDraftsIntoView(function (count, step) {
          sendToStudioBtn.textContent = 'Przewijanie (' + step + ') - ' + count + '…';
        });

        sendToStudioBtn.textContent = 'Zbieranie draftów…';
        var bundle = await collectAllDraftsForStudio(function (statusLabel) {
          sendToStudioBtn.textContent = statusLabel;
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
          truncatedIndices: bundle.truncatedIndices || []
        };

        var serializedPayload = JSON.stringify(transferPayload);
        await gmSetAsync(INCOMING_DRAFTS_KEY, serializedPayload);
        try {
          GM_setValue(INCOMING_DRAFTS_KEY, serializedPayload);
        } catch (e) {
          // ignore sync fallback error
        }

        var targetUrl = getTargetStudioUrl();
        var targetHost = getTargetStudioHostLabel();
        sendToStudioBtn.textContent = 'Otwieranie ' + targetHost + ' (' + bundle.records.length + ')…';

        // 1) Jeśli mamy już uchwyt do karty Jeżykk otwartej z tej strony - natychmiast ją aktywuj
        if (studioWindowRef && !studioWindowRef.closed) {
          try {
            studioWindowRef.focus();
            sendToStudioBtn.textContent = '✓ Przekazano (' + bundle.records.length + ') - aktywowano ' + targetHost;
            await sleep(1400);
            return;
          } catch (e) {
            studioWindowRef = null;
          }
        }

        // 2) Otwórz lub aktywuj nazwaną kartę Jeżykk, a w razie blokady popupów użyj GM_openInTab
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
        } else if (typeof GM_openInTab === 'function') {
          GM_openInTab(targetUrl, { active: true, insert: true, setParent: true });
        } else {
          window.open(targetUrl, '_blank', 'noopener');
        }
      } catch (err) {
        console.error('[GC Drafts Auto] Błąd przekazywania draftów do Jeżykk:', err);
        alert('Nie udało się przekazać draftów do Jeżykk: ' + (err && err.message ? err.message : String(err)));
      } finally {
        isToolbarBusy = false;
        setToolbarDisabled(false);
        sendToStudioBtn.textContent = originalText;
      }
    });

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
    if (!isDraftsPage() || GM_getValue(ACTIVE_KEY, false)) return;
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

// @updateURL    https://github.com/sernikk-gc/GC-scripts/raw/refs/heads/main/Je%C5%BCykk%20-%20Draft%20manager.user.js
// @downloadURL  https://github.com/sernikk-gc/GC-scripts/raw/refs/heads/main/Je%C5%BCykk%20-%20Draft%20manager.user.js
// @match        https://draft.geopyra.pl/*
// @match        https://www.geocaching.com/account/drafts*
// @match        https://www.geocaching.com/live/geocache/*
// @match        https://www.geocaching.com/geocache/*
// @match        https://www.geocaching.com/live/log/*
// @match        https://www.geocaching.com/seek/log.aspx*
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

  var SCRIPT_VERSION = '3.5.0';

  // Centralna konfiguracja domen aplikacji Jeżykk (łatwa zmiana adresu w przyszłości)
  var DEFAULT_STUDIO_ORIGIN = 'https://draft.geopyra.pl';
  var STUDIO_HOSTS = ["draft.geopyra.pl"];
  var LAST_STUDIO_ORIGIN_KEY = 'jezykk_last_studio_origin_v1';
  var STUDIO_WINDOW_NAME = 'jezykk_draft_manager';

  // Klucze kolejki i Favów (kompatybilne z GC-scripts v2.x)
  var QUEUE_KEY = 'gc_auto_post_queue_v1';
  var FAILED_KEY = 'gc_auto_post_failed_v1';
  var ACTIVE_KEY = 'gc_auto_post_active_v1';
  var ACTIVE_STEP_URL_KEY = 'gc_auto_post_active_step_url_v1';
  var LAST_ADVANCE_AT_KEY = 'gc_auto_post_last_advance_at_v1';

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

  var EVT_PING = 'geodraft-bridge:ping';
  var EVT_READY = 'geodraft-bridge:ready';
  var EVT_REQUEST = 'geodraft-bridge:request';
  var EVT_RESPONSE = 'geodraft-bridge:response';
  var EVT_INCOMING_DRAFTS = 'geodraft-bridge:incoming-drafts';

  var host = window.location.hostname.toLowerCase();
  var isGeocaching = host === 'www.geocaching.com' || host.endsWith('.geocaching.com');
  var isStudioHost = STUDIO_HOSTS.indexOf(host) !== -1;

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
    try {
      var saved = GM_getValue(LAST_STUDIO_ORIGIN_KEY, '');
      if (typeof saved === 'string' && /^https?:\/\//i.test(saved)) {
        var parsed = new URL(saved);
        if (STUDIO_HOSTS.indexOf(parsed.hostname.toLowerCase()) !== -1) {
          return parsed.protocol + '//' + parsed.host;
        }
      }
    } catch (e) {
      // Fallback to default origin
    }
    return DEFAULT_STUDIO_ORIGIN;
  }

  function getTargetStudioUrl() {
    return getTargetStudioOrigin() + '/';
  }

  function getTargetStudioHostLabel() {
    try {
      return new URL(getTargetStudioUrl()).host;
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

  // =========================================================================
  // CZĘŚĆ 1: APLIKACJA JEŻYKK (auto-wykrywanie domeny i dwukierunkowy mostek)
  // =========================================================================
  if (isStudioHost) {
    // Zapamiętaj ostatnio odwiedzony adres aplikacji na wypadek przyszłej zmiany domeny
    try {
      if (window.location.origin && /^https?:\/\//i.test(window.location.origin)) {
        GM_setValue(LAST_STUDIO_ORIGIN_KEY, window.location.origin);
        gmSetAsync(LAST_STUDIO_ORIGIN_KEY, window.location.origin);
      }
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
              'cache-info'
            ]
          })
        })
      );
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
    });

    window.addEventListener('focus', function () {
      notifyIncomingDraftsIfPending();
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        notifyIncomingDraftsIfPending();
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

    function parseGcPageHtml(html, finalUrl, code) {
      var headEndIdx = html.search(/<\/head>/i);
      var headHtml = headEndIdx !== -1 ? html.slice(0, headEndIdx + 7) : html.slice(0, 32768);

      var doc = null;
      if (typeof DOMParser === 'function') {
        try {
          doc = new DOMParser().parseFromString(html, 'text/html');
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
            name = decodeHtmlText(ogMeta.getAttribute('content')).replace(/^GC[A-Z0-9]{1,8}\s+/i, '').trim();
          }
        }
      }
      if (!name) {
        var ogTitleMatch =
          headHtml.match(/<meta\s+[^>]*property=(["'])og:title\1[^>]*content=(["'])([\s\S]*?)\2/i) ||
          headHtml.match(/<meta\s+[^>]*content=(["'])([\s\S]*?)\1[^>]*property=(["'])og:title\3/i);
        if (ogTitleMatch) {
          var rawOg = ogTitleMatch[3] !== undefined ? ogTitleMatch[3] : ogTitleMatch[2];
          name = decodeHtmlText(rawOg).replace(/^GC[A-Z0-9]{1,8}\s+/i, '').trim();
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

      var hasRichMeta =
        difficulty !== undefined ||
        terrain !== undefined ||
        Boolean(container) ||
        Boolean(owner) ||
        Boolean(location) ||
        Boolean(descriptionSnippet) ||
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

    async function fetchSingleCacheInfo(code, useSession) {
      var normalized = String(code || '').trim().toUpperCase();
      if (!/^GC[A-Z0-9]{1,8}$/.test(normalized)) {
        return { code: normalized, status: 'error', message: 'Nieprawidłowy kod GC.' };
      }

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
        return {
          code: normalized,
          status: 'rate-limited',
          httpStatus: httpStatus,
          message: 'Geocaching.com zwrócił limit zapytań (HTTP 429).'
        };
      }
      if (httpStatus === 403) {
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
        return { code: normalized, status: 'not-found', httpStatus: httpStatus };
      }

      var lowerBody = body.slice(0, 12000).toLowerCase();
      if (
        lowerBody.indexOf('cf-browser-verification') !== -1 ||
        lowerBody.indexOf('challenge-platform') !== -1 ||
        lowerBody.indexOf('attention required! | cloudflare') !== -1 ||
        (lowerBody.indexOf('<title>just a moment') !== -1 && lowerBody.indexOf('cloudflare') !== -1)
      ) {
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
      return parsed;
    }

    document.addEventListener(EVT_REQUEST, async function (ev) {
      var req = safeParse(ev.detail);
      if (!req || !req.requestId || !req.action) return;

      try {
        if (req.action === 'fetch-cache-info') {
          var fetchPayload = req.payload || {};
          var infoResult = await fetchSingleCacheInfo(
            fetchPayload.code,
            Boolean(fetchPayload.useSession)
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

          await gmSetAsync(MANIFEST_KEY, JSON.stringify(manifest));
          await gmSetAsync(PHOTO_DONE_CODES_KEY, JSON.stringify([]));
          await gmSetAsync(VISITS_INJECTED_BUNDLE_KEY, '');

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

          await cleanupOldPhotos(activeKeys);
          reply(req.requestId, true, { bundleId: manifest.bundleId, favCount: syncedFavs.length });
          return;
        }

        if (req.action === 'launch') {
          var rawLaunchUrl = (req.payload && typeof req.payload.url === 'string' && req.payload.url) || 'https://www.geocaching.com/account/drafts';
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
          if (typeof GM_openInTab === 'function') {
            GM_openInTab(safeLaunchUrl, { active: true, insert: true, setParent: true });
          } else {
            window.open(safeLaunchUrl, '_blank', 'noopener');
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
  var activeManifestCache = null;
  var activeFavsCache = null;
  var hadDraftItemsOnPage = false;
  var isAutoClearingEmpty = false;
  var studioWindowRef = null;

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
      return { ok: false, reason: 'Brak oczekujacej paczki z Jezykk.' };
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

  function stopQueue(reason) {
    GM_setValue(ACTIVE_KEY, false);
    GM_setValue(ACTIVE_STEP_URL_KEY, '');
    GM_setValue(LAST_ADVANCE_AT_KEY, 0);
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
      '  background: #FBF4E8 !important;',
      '  border-color: #C79B63 !important;',
      '  color: #7A4F20 !important;',
      '}',
      '.gc-auto-bar .gc-auto-btn-primary:hover:not(:disabled) {',
      '  background: #F4E6CE !important;',
      '  border-color: #94632D !important;',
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
      cacheType: cacheType,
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
      cacheType: cacheType,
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
          cacheType: matchedApi.cacheType || domRec.cacheType || '',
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
    var cacheTypes = {};
    var favSet = new Set(getFavList());
    var favoriteCodes = [];
    for (var m = 0; m < merged.length; m++) {
      var item = merged[m];
      if (item.cacheName && !cacheNames[item.code]) {
        cacheNames[item.code] = item.cacheName;
      }
      if (item.cacheType && !cacheTypes[item.code]) {
        cacheTypes[item.code] = item.cacheType;
      }
      if ((item.favorite || favSet.has(item.code)) && favoriteCodes.indexOf(item.code) === -1) {
        favoriteCodes.push(item.code);
      }
    }

    return {
      records: merged,
      visitsText: serializeRecordsToVisitsTxt(merged),
      cacheNames: cacheNames,
      cacheTypes: cacheTypes,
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

  async function submitWithRetry(postButtonSelectors, successSelectors, errorSelectors, maxRetries, currentQueueUrl) {
    var lastError = null;

    for (var attempt = 1; attempt <= maxRetries; attempt++) {
      if (hasPostedBannerNow() || !isComposePage()) {
        console.log('[GC Drafts Auto] Log already posted.');
        return;
      }

      console.log('[GC Drafts Auto] Waiting for Post button (attempt ' + attempt + '/' + maxRetries + ')...');
      var btn = await waitForStableEnabledButton(postButtonSelectors, TIMING.buttonTimeoutMs, 600);

      var preExistingAlerts = collectAlertTexts(errorSelectors);

      await randomSleep(TIMING.beforeClick);
      if (!GM_getValue(ACTIVE_KEY, false)) return;
      if (currentQueueUrl) {
        GM_setValue(ACTIVE_STEP_URL_KEY, currentQueueUrl);
      }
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
        if (hasPostedBannerNow() || !isComposePage()) {
          console.log('[GC Drafts Auto] Log posted (detected after timeout check).');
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

  async function advanceQueueToNext(expectedUrl) {
    var currentQueue = GM_getValue(QUEUE_KEY, []);
    var remaining = currentQueue;
    if (currentQueue.length > 0 && (!expectedUrl || currentQueue[0] === expectedUrl)) {
      remaining = currentQueue.slice(1);
      GM_setValue(QUEUE_KEY, remaining);
    }
    GM_setValue(ACTIVE_STEP_URL_KEY, '');
    GM_setValue(LAST_ADVANCE_AT_KEY, Date.now());

    if (remaining.length > 0) {
      console.log('[GC Drafts Auto] Navigating to next draft (' + remaining.length + ' left):', remaining[0]);
      location.assign(remaining[0]);
    } else {
      await finishQueueAndCleanup('Wszystkie drafty z kolejki zostały wysłane. Lista FP i zdjęć została wyczyszczona.');
    }
  }

  async function processQueueStep() {
    if (hasRunStep) return;
    hasRunStep = true;

    if (!GM_getValue(ACTIVE_KEY, false)) return;

    var queue = GM_getValue(QUEUE_KEY, []);
    if (!queue.length) {
      await finishQueueAndCleanup('Kolejka draftów zakończona. Lista FP i zdjęć została wyczyszczona.');
      return;
    }

    await waitForWindowLoad();

    // Jesli strona po publikacji przekierowala poza /compose (np. /live/geocache/GC.../log/..., /geocache/GC... lub /account/drafts)
    if (!isComposePage()) {
      var activeStepUrl = GM_getValue(ACTIVE_STEP_URL_KEY, '');
      console.log('[GC Drafts Auto] Landed on post-submit page:', location.pathname, 'activeStepUrl:', activeStepUrl || '(already advanced)');
      await randomSleep(TIMING.afterSuccess);
      if (!GM_getValue(ACTIVE_KEY, false)) return;

      if (activeStepUrl && queue[0] === activeStepUrl) {
        await advanceQueueToNext(activeStepUrl);
      } else {
        // Kolejka zostala juz przesunieta wczesniej (np. wyscig przekierowania GC z location.assign)
        var latestQueue = GM_getValue(QUEUE_KEY, []);
        GM_setValue(ACTIVE_STEP_URL_KEY, '');
        if (latestQueue.length > 0) {
          GM_setValue(LAST_ADVANCE_AT_KEY, Date.now());
          location.assign(latestQueue[0]);
        } else {
          await finishQueueAndCleanup('Wszystkie drafty z kolejki zostały wysłane. Lista FP i zdjęć została wyczyszczona.');
        }
      }
      return;
    }

    try {
      var currentQueueUrl = queue[0];

      console.log('[GC Drafts Auto] Page loaded, waiting before processing...');
      await randomSleep(TIMING.afterPageLoad);
      if (!GM_getValue(ACTIVE_KEY, false)) return;

      var gcCode = getCurrentComposeGcCode();

      // Krok 1: Wgraj zdjecia z paczki Jezykk i poczekaj na zakonczenie uploadu
      await tryUploadQueuedPhotos(gcCode);
      if (!GM_getValue(ACTIVE_KEY, false)) return;

      // Krok 2: Przyznaj punkt ulubiony (Fav)
      await tryAwardFavoritePoint(gcCode);
      if (!GM_getValue(ACTIVE_KEY, false)) return;

      // Krok 3: Wyslij log
      await submitWithRetry(
        SELECTORS.postButton,
        SELECTORS.successToast,
        SELECTORS.errorBanner,
        MAX_RETRIES,
        currentQueueUrl
      );

      await randomSleep(TIMING.afterSuccess);
      if (!GM_getValue(ACTIVE_KEY, false)) return;
      await advanceQueueToNext(currentQueueUrl);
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
    stopBtn.textContent = 'Zatrzymaj kolejkę';
    stopBtn.style.position = 'fixed';
    stopBtn.style.bottom = '16px';
    stopBtn.style.right = '16px';
    stopBtn.style.zIndex = '999999';
    stopBtn.style.padding = '10px 16px';
    stopBtn.style.background = '#B91C1C';
    stopBtn.style.color = '#fff';
    stopBtn.style.border = '1px solid #991B1B';
    stopBtn.style.borderRadius = '8px';
    stopBtn.style.cursor = 'pointer';
    stopBtn.style.fontFamily = 'system-ui, -apple-system, sans-serif';
    stopBtn.style.fontSize = '13px';
    stopBtn.style.fontWeight = '600';
    stopBtn.style.boxShadow = '0 4px 14px rgba(0,0,0,0.24)';

    stopBtn.addEventListener('click', function () {
      var summary = buildQueueSummaryMessage('Kolejka zatrzymana ręcznie.', { includePending: true });
      stopQueue('Stopped manually');
      alert(summary);
    });

    document.body.appendChild(stopBtn);
  }

  // Ręczny przycisk wgrywania zdjęć na pojedynczej stronie /compose, gdy kolejka NIE jest aktywna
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
      return;
    }

    // Krótka pauza na zakończenie podpinania listenerów Backbone po renderze
    await sleep(350);
    setBridgeBannerStatus('Automatyczne wgrywanie ' + (manifest.fileName || 'geocache_visits.txt') + ' do Geocaching.com…');
    ensureBridgeBannerMounted();

    var res = await injectVisitsFile();
    if (res.ok) {
      setBridgeBannerStatus(formatUploadResultMessage(res, manifest));
    } else {
      setBridgeBannerStatus(res.reason || 'Nie udało się automatycznie wgrać pliku.');
    }
    ensureBridgeBannerMounted();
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
          alert('Nie znaleziono żadnych draftów do wysłania.');
          return;
        }

        var favs = getFavList();
        var urlGcs = new Set(urls.map(extractGcFromUrl).filter(Boolean));
        var matchedFavs = favs.filter(function (gc) { return urlGcs.has(gc); });
        var missingFavs = favs.filter(function (gc) { return !urlGcs.has(gc); });

        var photoSummary = getQueuedPhotosSummary();
        var matchedPhotoGcs = photoSummary.cacheCodes.filter(function (gc) { return urlGcs.has(gc); });

        var confirmMsg = 'Załadowano ' + urls.length + ' draftów.';
        if (favs.length > 0) {
          confirmMsg += '\nPunkty ulubione (FP) dopasowane do kolejki: ' + matchedFavs.length + ' / ' + favs.length + '.';
          if (missingFavs.length > 0) {
            confirmMsg += '\nUwaga - brak na liście draftów: ' + missingFavs.join(', ');
          }
        }
        if (photoSummary.totalPhotos > 0) {
          confirmMsg += '\nZdjęcia z Jeżykk dopasowane do kolejki: ' + matchedPhotoGcs.length + ' / ' + photoSummary.cacheCodes.length + ' keszy (' + photoSummary.totalPhotos + ' zdjęć łącznie).';
        }
        confirmMsg += '\n\nRozpocząć automatyczne publikowanie po kolei?';

        if (!confirm(confirmMsg)) {
          return;
        }

        GM_setValue(FAV_AWARDED_KEY, []);
        GM_setValue(FAV_FAILED_KEY, []);
        GM_setValue(PHOTO_UPLOADED_KEY, []);
        GM_setValue(PHOTO_FAILED_KEY, []);
        GM_setValue(ACTIVE_STEP_URL_KEY, '');
        GM_setValue(LAST_ADVANCE_AT_KEY, Date.now());
        GM_setValue(QUEUE_KEY, urls);
        GM_setValue(ACTIVE_KEY, true);
        location.assign(urls[0]);
      } finally {
        isToolbarBusy = false;
        setToolbarDisabled(false);
        postBtn.textContent = originalText;
      }
    });

    // 4. Przekaż drafty do Jeżykk i zawsze przełącz / otwórz aktywną kartę aplikacji
    var sendToStudioBtn = document.createElement('button');
    sendToStudioBtn.id = 'gc-send-to-studio-btn';
    sendToStudioBtn.type = 'button';
    sendToStudioBtn.className = 'gc-auto-btn gc-auto-btn-studio';
    sendToStudioBtn.textContent = 'Edytuj w Jeżykk';
    sendToStudioBtn.title = 'Przewiń wszystkie drafty ze strony i przekaż je do masowej obróbki w Jeżykk';

    sendToStudioBtn.addEventListener('click', async function () {
      if (isToolbarBusy) return;
      isToolbarBusy = true;
      var originalText = sendToStudioBtn.textContent;
      setToolbarDisabled(true);

      try {
        await scrollAllDraftsIntoView(function (count, step) {
          sendToStudioBtn.textContent = 'Przewijanie (' + step + ') - ' + count + '…';
        });

        sendToStudioBtn.textContent = 'Zbieranie draftów…';
        var bundle = await collectAllDraftsForStudio();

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
          favoriteCodes: bundle.favoriteCodes
        };

        var serializedPayload = JSON.stringify(transferPayload);
        await gmSetAsync(INCOMING_DRAFTS_KEY, serializedPayload);
        try {
          GM_setValue(INCOMING_DRAFTS_KEY, serializedPayload);
        } catch (e) {
          // ignore sync fallback error
        }

        var targetUrl = getTargetStudioUrl();
        var targetHost = getTargetStudioHostLabel();
        sendToStudioBtn.textContent = 'Otwieranie ' + targetHost + ' (' + bundle.records.length + ')…';

        // 1) Jeśli mamy już uchwyt do karty Jeżykk otwartej z tej strony - natychmiast ją aktywuj
        if (studioWindowRef && !studioWindowRef.closed) {
          try {
            studioWindowRef.focus();
            sendToStudioBtn.textContent = '✓ Przekazano (' + bundle.records.length + ') - aktywowano ' + targetHost;
            await sleep(1400);
            return;
          } catch (e) {
            studioWindowRef = null;
          }
        }

        // 2) Otwórz lub aktywuj nazwaną kartę Jeżykk, a w razie blokady popupów użyj GM_openInTab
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
        } else if (typeof GM_openInTab === 'function') {
          GM_openInTab(targetUrl, { active: true, insert: true, setParent: true });
        } else {
          window.open(targetUrl, '_blank', 'noopener');
        }
      } catch (err) {
        console.error('[GC Drafts Auto] Błąd przekazywania draftów do Jeżykk:', err);
        alert('Nie udało się przekazać draftów do Jeżykk: ' + (err && err.message ? err.message : String(err)));
      } finally {
        isToolbarBusy = false;
        setToolbarDisabled(false);
        sendToStudioBtn.textContent = originalText;
      }
    });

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
    if (!isDraftsPage() || GM_getValue(ACTIVE_KEY, false)) return;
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
