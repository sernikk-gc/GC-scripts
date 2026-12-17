// ==UserScript==
// @name         GC Drafts - PGC Checker + Auto Scroll & Post
// @namespace    https://github.com/sernikk-gc/gcscripts
// @version      2.1.0
// @description  Dodaje link Project-GC Challenge Checker, autoscroll listy draftow, kolejke logowania oraz automatyczne przyznawanie punktow ulubionych (Fav).
// @author       sernikk (+GPT)
// @match        https://www.geocaching.com/account/drafts*
// @match        https://www.geocaching.com/live/geocache/*/draft/*/compose*
// @match        https://www.geocaching.com/geocache/*
// @match        https://www.geocaching.com/live/geocache/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// ==/UserScript==

(function () {
  'use strict';

  var CHECKER_BASE = 'https://project-gc.com/Challenges/';

  var QUEUE_KEY = 'gc_auto_post_queue_v1';
  var FAILED_KEY = 'gc_auto_post_failed_v1';
  var ACTIVE_KEY = 'gc_auto_post_active_v1';

  var FAVS_KEY = 'gc_auto_post_favs_v1';
  var FAV_AWARDED_KEY = 'gc_auto_post_fav_awarded_v1';
  var FAV_FAILED_KEY = 'gc_auto_post_fav_failed_v1';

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
    afterFavClick: [450, 900],
    beforeClick: [900, 1800],
    afterSuccess: [1400, 2600],
    retryBaseMs: 2500,
    retryJitter: [400, 1200],
    buttonTimeoutMs: 12000,
    favConfirmTimeoutMs: 2500,
    outcomeTimeoutMs: 12000
  };

  var MAX_RETRIES = 3;
  var hasRunStep = false;
  var isToolbarBusy = false;
  var uiSyncTimer = null;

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

  // --- POMOCNIKI FAV ---

  function parseGcCodes(raw) {
    if (!raw || typeof raw !== 'string') return [];
    var matches = raw.toUpperCase().match(/\bGC[A-Z0-9]{1,8}\b/g) || [];
    return Array.from(new Set(matches));
  }

  function getFavList() {
    var list = GM_getValue(FAVS_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function clearFavData() {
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
      // Jeśli formularz się nie załadował, submitWithRetry obsłuży błąd
    }

    var favBtn = queryFirst(SELECTORS.favButton);
    if (!favBtn) {
      recordFavFailure(
        gcCode,
        'Brak przycisku Favorite Point (np. inny typ logu, własny kesz lub Fav już przyznany)'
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
        'Przycisk Favorite Point nieaktywny (brak dostępnych punktów ulubionych)'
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
        'Kliknięto Favorite Point, ale strona nie potwierdziła zaznaczenia'
      );
    }
  }

  function buildQueueSummaryMessage(headerText, options) {
    var opts = options || {};
    var favs = getFavList();
    var awarded = GM_getValue(FAV_AWARDED_KEY, []);
    var favFailed = GM_getValue(FAV_FAILED_KEY, []);
    var remainingQueue = GM_getValue(QUEUE_KEY, []);

    var lines = [headerText];

    if (favs.length > 0 || awarded.length > 0 || favFailed.length > 0) {
      lines.push('');
      lines.push('--- Podsumowanie Favów ---');
      lines.push('Przyznano Fav: ' + awarded.length);

      if (favFailed.length > 0) {
        lines.push('Nie udało się przyznać Fav (' + favFailed.length + '):');
        favFailed.forEach(function (item) {
          lines.push('• ' + item.gc + ' — ' + item.reason);
        });
        console.warn('[GC Drafts Auto] Lista nieudanych Favów:', favFailed);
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

    return lines.join('\n');
  }

  function stopQueue(reason) {
    GM_setValue(ACTIVE_KEY, false);
    var floating = document.getElementById('gc-stop-queue-btn');
    if (floating) floating.remove();
    if (reason) console.warn('[GC Drafts Auto] Stopped:', reason);
  }

  function finishQueueAndCleanup(headerText) {
    var summary = buildQueueSummaryMessage(headerText);
    stopQueue();
    GM_setValue(QUEUE_KEY, []);
    clearFavData();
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

      /* Przycisk 1: Scroll & PGC (grafitowy) */
      '#gc-auto-toolbar .gc-auto-btn-utility {',
      '  background: #334155 !important;',
      '  border-color: #1e293b !important;',
      '  color: #ffffff !important;',
      '}',
      '#gc-auto-toolbar .gc-auto-btn-utility:hover:not(:disabled) {',
      '  background: #1e293b !important;',
      '}',

      /* Przycisk 2: Favy (niebieski GC Favorite Point) */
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

      /* Przycisk 3: Post all in queue (wyróżniający się bursztynowy pomarańcz) */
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

  function advanceQueueToNext() {
    var remaining = GM_getValue(QUEUE_KEY, []).slice(1);
    GM_setValue(QUEUE_KEY, remaining);

    if (remaining.length > 0) {
      location.assign(remaining[0]);
    } else {
      finishQueueAndCleanup('Wszystkie drafty z kolejki zostały wysłane. Lista Favów została wyczyszczona.');
    }
  }

  async function processQueueStep() {
    if (hasRunStep) return;
    hasRunStep = true;

    if (!GM_getValue(ACTIVE_KEY, false)) return;

    var queue = GM_getValue(QUEUE_KEY, []);
    if (!queue.length) {
      finishQueueAndCleanup('Kolejka draftów zakończona. Lista Favów została wyczyszczona.');
      return;
    }

    await waitForWindowLoad();

    if (location.pathname.indexOf('/compose') === -1) {
      await randomSleep(TIMING.afterSuccess);
      advanceQueueToNext();
      return;
    }

    try {
      console.log('[GC Drafts Auto] Page loaded, waiting before posting...');
      await randomSleep(TIMING.afterPageLoad);

      var gcCode = getCurrentComposeGcCode();
      await tryAwardFavoritePoint(gcCode);

      await submitWithRetry(
        SELECTORS.postButton,
        SELECTORS.successToast,
        SELECTORS.errorBanner,
        MAX_RETRIES
      );

      await randomSleep(TIMING.afterSuccess);
      advanceQueueToNext();
    } catch (err) {
      var failed = GM_getValue(FAILED_KEY, []);
      failed.push({ url: location.href, error: err.message, at: new Date().toISOString() });
      GM_setValue(FAILED_KEY, failed);

      var summary = buildQueueSummaryMessage(
        'Kolejka zatrzymana na:\n' + location.href + '\n\nPowód: ' + err.message,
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
      var summary = buildQueueSummaryMessage('Kolejka zatrzymana ręcznie.', { includePending: true });
      stopQueue('Stopped manually');
      alert(summary);
    });

    document.body.appendChild(stopBtn);
  }

  // --- SEKCJA 3: PASEK PRZYCISKÓW NA /account/drafts (ODPORNY NA RE-RENDER) ---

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

  function createToolbarElement() {
    var bar = document.createElement('div');
    bar.id = 'gc-auto-toolbar';

    // 1. Scroll & PGC Checker
    var scrollBtn = document.createElement('button');
    scrollBtn.id = 'gc-scroll-and-pgc-btn';
    scrollBtn.type = 'button';
    scrollBtn.className = 'gc-auto-btn gc-auto-btn-utility';
    scrollBtn.textContent = '↓ Scroll & PGC';
    scrollBtn.title = 'Przewiń wszystkie drafty i dodaj linki Project-GC Challenge Checker';

    scrollBtn.addEventListener('click', async function () {
      if (isToolbarBusy) return;
      isToolbarBusy = true;
      var originalText = scrollBtn.textContent;
      setToolbarDisabled(true);

      try {
        var urls = await scrollAllDraftsIntoView(function (count, step) {
          scrollBtn.textContent = 'Przewijanie (' + step + ') — ' + count + '…';
        });
        alert('Gotowe: załadowano ' + urls.length + ' draftów i zaktualizowano linki PGC Checker.');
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
    favBtn.title = 'Wklej listę kodów GC z GeoDraft Studio do przyznania punktów ulubionych';
    updateFavButtonAppearance(favBtn);

    favBtn.addEventListener('click', function () {
      if (isToolbarBusy) return;
      var current = getFavList().join(', ');
      var input = prompt(
        'Wklej kody GC do przyznania punktu ulubionego (Fav), np. z GeoDraft Studio.\n' +
        'Pozostaw puste, aby wyczyścić listę:',
        current
      );
      if (input === null) return;
      var parsed = parseGcCodes(input);
      GM_setValue(FAVS_KEY, parsed);
      updateFavButtonAppearance(favBtn);
      alert(
        parsed.length > 0
          ? 'Zapisano ' + parsed.length + ' kodów GC do przyznania Fava:\n' + parsed.join(', ')
          : 'Wyczyszczono listę Favów.'
      );
    });

    // 3. Post all in queue
    var postBtn = document.createElement('button');
    postBtn.id = 'gc-post-queue-btn';
    postBtn.type = 'button';
    postBtn.className = 'gc-auto-btn gc-auto-btn-primary';
    postBtn.textContent = '▶ Post all in queue';
    postBtn.title = 'Przewiń listę i wyślij wszystkie drafty po kolei';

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
          alert('Nie znaleziono żadnych draftów do wysłania.');
          return;
        }

        var favs = getFavList();
        var urlGcs = new Set(urls.map(extractGcFromUrl).filter(Boolean));
        var matchedFavs = favs.filter(function (gc) { return urlGcs.has(gc); });
        var missingFavs = favs.filter(function (gc) { return !urlGcs.has(gc); });

        var confirmMsg = 'Załadowano ' + urls.length + ' draftów.';
        if (favs.length > 0) {
          confirmMsg += '\nPunkty ulubione (Fav) dopasowane do kolejki: ' + matchedFavs.length + ' / ' + favs.length + '.';
          if (missingFavs.length > 0) {
            confirmMsg += '\nUwaga — brak na liście draftów: ' + missingFavs.join(', ');
          }
        }
        confirmMsg += '\n\nRozpocząć automatyczne wysyłanie po kolei?';

        if (!confirm(confirmMsg)) {
          return;
        }

        GM_setValue(FAV_AWARDED_KEY, []);
        GM_setValue(FAV_FAILED_KEY, []);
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

  function ensureToolbarMounted() {
    if (location.pathname.indexOf('/account/drafts') !== 0) return;

    var existing = document.getElementById('gc-auto-toolbar');
    if (existing && existing.isConnected) {
      updateFavButtonAppearance(document.getElementById('gc-favs-config-btn'));
      return;
    }

    var bar = createToolbarElement();

    // Preferowane miejsce: zaraz po pasku akcji lub bezpośrednio nad listą draftów (poza kontenerem, który Backbone nadpisuje przy sortowaniu)
    var actionsBar = queryFirst(SELECTORS.draftActionsBar);
    if (actionsBar && actionsBar.parentNode) {
      actionsBar.parentNode.insertBefore(bar, actionsBar.nextSibling);
      return;
    }

    var draftList = queryFirst(SELECTORS.draftList);
    if (draftList && draftList.parentNode) {
      draftList.parentNode.insertBefore(bar, draftList);
      return;
    }

    var hub = queryFirst(SELECTORS.draftsHub);
    if (hub) {
      hub.appendChild(bar);
      return;
    }

    // Ostateczny fallback przy dużej zmianie layoutu GC: pływający pasek w lewym dolnym rogu
    bar.classList.add('gc-auto-floating');
    if (document.body) {
      document.body.appendChild(bar);
    }
  }

  function syncDraftsPageUi() {
    injectStyles();
    ensureToolbarMounted();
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

  if (location.pathname.indexOf('/account/drafts') === 0) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startPersistentDraftsWatcher);
    } else {
      startPersistentDraftsWatcher();
    }
  }

  injectStopFloatingButtonIfActive();

  if (GM_getValue(ACTIVE_KEY, false) && location.pathname.indexOf('/account/drafts') !== 0) {
    processQueueStep();
  }
})();
