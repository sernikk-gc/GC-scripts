#!/usr/bin/env node
/**
 * Automatyczna weryfikacja skryptu "Jeżykk - Draft manager.user.js".
 * Uruchomienie: node tests/verify-draft-manager.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = path.resolve(__dirname, '..', 'Jeżykk - Draft manager.user.js');
const scriptSource = fs.readFileSync(SCRIPT_PATH, 'utf8');

function createSessionStorageMock(backing = new Map()) {
  return {
    _backing: backing,
    getItem(k) {
      return backing.has(k) ? backing.get(k) : null;
    },
    setItem(k, v) {
      backing.set(k, String(v));
    },
    removeItem(k) {
      backing.delete(k);
    },
    clear() {
      backing.clear();
    }
  };
}

function bootStudioInstance({
  hostname = 'draft.geopyra.pl',
  nowRef = { value: 1_700_000_000_000 },
  gmStore = new Map(),
  sessionStorage = createSessionStorageMock(),
  allowPopup = true,
  onRequest
} = {}) {
  const listeners = new Map();
  const responses = new Map();
  const readyEvents = [];
  const queueStatusEvents = [];
  const networkCalls = [];
  const openedTabs = [];
  const openedPopups = [];
  const valueChangeListeners = new Map();

  class MockCustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init && init.detail;
    }
  }

  const documentMock = {
    hidden: false,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      if (ev.type === 'geodraft-bridge:ready') {
        readyEvents.push(JSON.parse(ev.detail));
      } else if (ev.type === 'geodraft-bridge:queue-status') {
        queueStatusEvents.push(JSON.parse(ev.detail));
      } else if (ev.type === 'geodraft-bridge:response') {
        const parsed = JSON.parse(ev.detail);
        const resolver = responses.get(parsed.requestId);
        if (resolver) {
          responses.delete(parsed.requestId);
          resolver(parsed);
        }
      }
      const fns = listeners.get(ev.type) || [];
      for (const fn of fns) fn(ev);
    }
  };

  const windowMock = {
    location: {
      hostname,
      origin: `https://${hostname}`,
      href: `https://${hostname}/`
    },
    name: '',
    sessionStorage,
    open(url, name, features) {
      openedPopups.push({ url, name, features });
      if (!allowPopup) return null;
      return { closed: false, focus() {} };
    },
    addEventListener() {}
  };

  const RealDate = Date;
  class MockDate extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [nowRef.value]));
    }
    static now() {
      return nowRef.value;
    }
    static parse(str) {
      return RealDate.parse(str);
    }
  }

  function emitValueChange(key, oldVal, newVal) {
    const fns = valueChangeListeners.get(key) || [];
    for (const fn of fns) fn(key, oldVal, newVal, true);
  }

  const sandbox = {
    console,
    URL,
    Map,
    Set,
    Promise,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Math,
    isFinite,
    parseInt,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    Date: MockDate,
    CustomEvent: MockCustomEvent,
    document: documentMock,
    window: windowMock,
    unsafeWindow: windowMock,
    GM_getValue: (k, fb) => (gmStore.has(k) ? gmStore.get(k) : fb),
    GM_setValue: (k, v) => {
      const oldVal = gmStore.get(k);
      gmStore.set(k, v);
      emitValueChange(k, oldVal, v);
    },
    GM_deleteValue: (k) => gmStore.delete(k),
    GM_listValues: () => Array.from(gmStore.keys()),
    GM_openInTab: (url, opts) => openedTabs.push({ url, opts }),
    GM_addValueChangeListener: (key, fn) => {
      if (!valueChangeListeners.has(key)) valueChangeListeners.set(key, []);
      valueChangeListeners.get(key).push(fn);
    },
    GM_xmlhttpRequest: (opts) => {
      networkCalls.push(opts);
      onRequest(opts);
    }
  };

  vm.runInNewContext(scriptSource, sandbox);

  let reqSeq = 1;
  function sendBridge(action, payload) {
    const requestId = 'req-' + reqSeq++;
    return new Promise((resolve) => {
      responses.set(requestId, resolve);
      documentMock.dispatchEvent(
        new MockCustomEvent('geodraft-bridge:request', {
          detail: JSON.stringify({ requestId, action, payload })
        })
      );
    });
  }

  return {
    documentMock,
    windowMock,
    gmStore,
    sessionStorage,
    readyEvents,
    queueStatusEvents,
    networkCalls,
    openedTabs,
    openedPopups,
    sendBridge,
    MockCustomEvent
  };
}

async function main() {
  // 1. Składnia i metadane
  new vm.Script(scriptSource, { filename: 'Jeżykk - Draft manager.user.js' });
  const headerVersion = scriptSource.match(/^\/\/\s*@version\s+(\S+)/m)?.[1];
  const constVersion = scriptSource.match(/var\s+SCRIPT_VERSION\s*=\s*'([^']+)'/)?.[1];
  assert.ok(headerVersion, 'Brak @version w nagłówku');
  assert.equal(headerVersion, constVersion, '@version i SCRIPT_VERSION muszą być identyczne');
  assert.equal(/GC\[A-Z0-9\]\{1,8\}/.test(scriptSource), false, 'Nie może być pozostałości {1,8}');
  assert.equal(
    /^\/\/\s*@match\s+https:\/\/ais-(?:dev|pre)-/m.test(scriptSource),
    false,
    'Nie może być zahardkodowanych tymczasowych domen AI Studio w @match'
  );
  assert.match(
    scriptSource,
    /var\s+STUDIO_HOSTS\s*=\s*\[\s*'draft\.geopyra\.pl'\s*\]/,
    'STUDIO_HOSTS powinno zawierać wyłącznie draft.geopyra.pl'
  );

  // 2. Testy zachowania w środowisku hosta Jeżykk
  const nowRef = { value: 1_700_000_000_000 };
  const gmStore = new Map([
    ['jezykk_last_studio_origin_v1', 'https://ais-dev-old.run.app'],
    ['geodraft_bridge_visits_injected_v1', 'bundle-old'],
    ['gc_auto_post_photo_uploaded_v1', ['GC12345']],
    ['gc_auto_post_photo_failed_v1', ['GC54321']]
  ]);
  const sharedSessionStorage = createSessionStorageMock();
  let nextHandler = () => {};

  const app = bootStudioInstance({
    nowRef,
    gmStore,
    sessionStorage: sharedSessionStorage,
    onRequest: (opts) => nextHandler(opts)
  });

  // Czyszczenie LAST_STUDIO_ORIGIN_KEY na starcie + ping/ready
  assert.equal(gmStore.has('jezykk_last_studio_origin_v1'), false);
  app.documentMock.dispatchEvent(new app.MockCustomEvent('geodraft-bridge:ping'));
  assert.equal(app.readyEvents[app.readyEvents.length - 1].version, headerVersion);

  // 3. 9-znakowy kod GC + usuwanie prefiksu z og:title + cache TTL 30 min
  nextHandler = (opts) => {
    setTimeout(
      () =>
        opts.onload({
          status: 200,
          finalUrl: opts.url,
          responseText:
            '<html><head><meta property="og:title" content="GC123456789 Nine Char Cache"></head><body></body></html>'
        }),
      5
    );
  };
  const ok1 = await app.sendBridge('fetch-cache-info', { code: 'GC123456789', useSession: false });
  assert.equal(ok1.ok, true);
  assert.equal(ok1.data.status, 'ok');
  assert.equal(ok1.data.name, 'Nine Char Cache');
  assert.equal(app.networkCalls.length, 1);

  // Odrzucenie 10-znakowego kodu
  const invalid = await app.sendBridge('fetch-cache-info', { code: 'GC1234567890', useSession: false });
  assert.equal(invalid.data.status, 'error');
  assert.equal(app.networkCalls.length, 1);

  // 4. Persystencja cache przez odświeżenie karty (nowa instancja VM z tym samym sessionStorage)
  const reloadedApp = bootStudioInstance({
    nowRef,
    gmStore,
    sessionStorage: sharedSessionStorage,
    onRequest: (opts) => nextHandler(opts)
  });
  const fromSession = await reloadedApp.sendBridge('fetch-cache-info', {
    code: 'GC123456789',
    useSession: false
  });
  assert.equal(fromSession.data.name, 'Nine Char Cache');
  assert.equal(reloadedApp.networkCalls.length, 0, 'Cache powinien przetrwać odświeżenie karty przez sessionStorage');

  // 5. Rozdzielność useSession i forceRefresh
  const sessionTrue = await app.sendBridge('fetch-cache-info', { code: 'GC123456789', useSession: true });
  assert.equal(sessionTrue.data.status, 'ok');
  assert.equal(app.networkCalls.length, 2);

  nextHandler = (opts) => {
    setTimeout(
      () =>
        opts.onload({
          status: 200,
          finalUrl: opts.url,
          responseText:
            '<html><head><meta property="og:title" content="GC123456789 Refreshed Name"></head><body></body></html>'
        }),
      5
    );
  };
  const forced = await app.sendBridge('fetch-cache-info', {
    code: 'GC123456789',
    useSession: false,
    forceRefresh: true
  });
  assert.equal(forced.data.name, 'Refreshed Name');
  assert.equal(app.networkCalls.length, 3);

  // 6. 404 not-found cache (5 min TTL)
  nextHandler = (opts) => setTimeout(() => opts.onload({ status: 404, finalUrl: opts.url, responseText: '' }), 5);
  const nf1 = await app.sendBridge('fetch-cache-info', { code: 'GC404AAA', useSession: false });
  assert.equal(nf1.data.status, 'not-found');
  const callsAfter404 = app.networkCalls.length;
  nowRef.value += 4 * 60 * 1000;
  await app.sendBridge('fetch-cache-info', { code: 'GC404AAA', useSession: false });
  assert.equal(app.networkCalls.length, callsAfter404, '404 powinno być zcacheowane przez 5 minut');
  nowRef.value += 2 * 60 * 1000;
  await app.sendBridge('fetch-cache-info', { code: 'GC404AAA', useSession: false });
  assert.equal(app.networkCalls.length, callsAfter404 + 1, '404 powinno wygasnąć po 5 minutach');

  // 7. Cooldown po HTTP 429 z Retry-After + pomijanie przez forceRefresh + reset po sukcesie
  const callsBefore429 = app.networkCalls.length;
  nextHandler = (opts) =>
    setTimeout(
      () =>
        opts.onload({
          status: 429,
          finalUrl: opts.url,
          responseHeaders: 'Content-Type: text/html\r\nRetry-After: 45\r\n',
          responseText: ''
        }),
      5
    );
  const rl1 = await app.sendBridge('fetch-cache-info', { code: 'GCRL001', useSession: false });
  assert.equal(rl1.data.status, 'rate-limited');
  assert.equal(app.networkCalls.length, callsBefore429 + 1);

  // Kolejne zapytanie podczas 45s cooldownu NIE powinno uderzać w sieć
  nowRef.value += 10 * 1000;
  const rl2 = await app.sendBridge('fetch-cache-info', { code: 'GCRL002', useSession: false });
  assert.equal(rl2.data.status, 'rate-limited');
  assert.equal(app.networkCalls.length, callsBefore429 + 1, 'Cooldown po 429 musi blokować kolejne żądania');

  // forceRefresh pozwala na ręczną próbę i po sukcesie resetuje cooldown
  nextHandler = (opts) =>
    setTimeout(
      () =>
        opts.onload({
          status: 200,
          finalUrl: opts.url,
          responseText: '<html><head><meta property="og:title" content="GCRL002 Recovered"></head><body></body></html>'
        }),
      5
    );
  const recovered = await app.sendBridge('fetch-cache-info', {
    code: 'GCRL002',
    useSession: false,
    forceRefresh: true
  });
  assert.equal(recovered.data.status, 'ok');
  assert.equal(app.networkCalls.length, callsBefore429 + 2);

  // Po resecie cooldownu kolejne normalne zapytanie idzie do sieci
  const afterReset = await app.sendBridge('fetch-cache-info', { code: 'GCRL003', useSession: false });
  assert.equal(afterReset.data.status, 'ok');
  assert.equal(app.networkCalls.length, callsBefore429 + 3);

  // 8. Cooldown po blokadzie Cloudflare (403)
  const callsBefore403 = app.networkCalls.length;
  nextHandler = (opts) => setTimeout(() => opts.onload({ status: 403, finalUrl: opts.url, responseText: '' }), 5);
  const blk1 = await app.sendBridge('fetch-cache-info', { code: 'GCBLK01', useSession: false });
  assert.equal(blk1.data.status, 'blocked');
  const blk2 = await app.sendBridge('fetch-cache-info', { code: 'GCBLK02', useSession: false });
  assert.equal(blk2.data.status, 'blocked');
  assert.equal(app.networkCalls.length, callsBefore403 + 1, 'Cooldown po 403 musi wstrzymywać kolejne próby');
  nowRef.value += 31 * 1000;

  // 9. Deduplikacja inFlight + obsługa onabort (brak zawieszenia klucza)
  const callsBeforeAbort = app.networkCalls.length;
  nextHandler = (opts) => setTimeout(() => opts.onabort(), 5);
  const ab1 = await app.sendBridge('fetch-cache-info', { code: 'GCABORT1', useSession: false });
  assert.equal(ab1.ok, false);
  const ab2 = await app.sendBridge('fetch-cache-info', { code: 'GCABORT1', useSession: false });
  assert.equal(ab2.ok, false);
  assert.equal(app.networkCalls.length, callsBeforeAbort + 2, 'onabort musi odrzucić Promise i wyczyścić inFlight');

  let releaseDedup;
  const callsBeforeDedup = app.networkCalls.length;
  nextHandler = (opts) => {
    releaseDedup = () =>
      opts.onload({
        status: 200,
        finalUrl: opts.url,
        responseText: '<html><head><meta property="og:title" content="GCDEDUP9 Shared"></head><body></body></html>'
      });
  };
  const dA = app.sendBridge('fetch-cache-info', { code: 'GCDEDUP9', useSession: false });
  const dB = app.sendBridge('fetch-cache-info', { code: 'GCDEDUP9', useSession: false });
  assert.equal(app.networkCalls.length, callsBeforeDedup + 1, 'Równoległe zapytania muszą być zdeduplikowane');
  releaseDedup();
  const [resA, resB] = await Promise.all([dA, dB]);
  assert.equal(resA.data.name, 'Shared');
  assert.equal(resB.data.name, 'Shared');

  // 10. Spójność akcji clear (czyści photo/visits keys, cacheInfoCache i sessionStorage)
  const clearRes = await app.sendBridge('clear', {});
  assert.equal(clearRes.ok, true);
  assert.deepEqual(Array.from(gmStore.get('gc_auto_post_photo_uploaded_v1')), []);
  assert.deepEqual(Array.from(gmStore.get('gc_auto_post_photo_failed_v1')), []);
  assert.equal(gmStore.get('geodraft_bridge_visits_injected_v1'), '');
  assert.equal(sharedSessionStorage.getItem('jezykk_cache_info_lru_v1'), null);

  // 11. Limit LRU 500 wpisów
  const callsBeforeLru = app.networkCalls.length;
  nextHandler = (opts) => {
    const m = opts.url.match(/\/geocache\/(GC[A-Z0-9]+)/);
    opts.onload({
      status: 200,
      finalUrl: opts.url,
      responseText: `<html><head><meta property="og:title" content="${m[1]} Name ${m[1]}"></head><body></body></html>`
    });
  };
  for (let i = 0; i < 500; i++) {
    await app.sendBridge('fetch-cache-info', { code: 'GCLRU' + i, useSession: false });
  }
  await app.sendBridge('fetch-cache-info', { code: 'GCLRU0', useSession: false });
  assert.equal(app.networkCalls.length, callsBeforeLru + 500);
  await app.sendBridge('fetch-cache-info', { code: 'GCLRU500', useSession: false });
  await app.sendBridge('fetch-cache-info', { code: 'GCLRU0', useSession: false });
  assert.equal(app.networkCalls.length, callsBeforeLru + 501, 'Odświeżony GCLRU0 musi przetrwać LRU');
  await app.sendBridge('fetch-cache-info', { code: 'GCLRU1', useSession: false });
  assert.equal(app.networkCalls.length, callsBeforeLru + 502, 'Najstarszy GCLRU1 musi zostać usunięty przez LRU');

  // 12. Protokół v4.0: capabilities, push-manifest z replaceExistingDrafts/queueOptions, popup launch, queue-status i control-queue
  const latestReady = app.readyEvents[app.readyEvents.length - 1];
  for (const cap of ['replace-drafts', 'popup-launch', 'queue-status', 'queue-control', 'marathon-mode', 'auto-publish']) {
    assert.ok(latestReady.capabilities.includes(cap), `Brak capability v4.0: ${cap}`);
  }

  const pushRes = await app.sendBridge('push-manifest', {
    bundleId: 'bundle-v4-test',
    fileName: 'geocache_visits.txt',
    draftCount: 500,
    visitsText: 'GC123456789,2026-12-29T10:00Z,Found it,"Test 500"',
    favoriteCodes: ['GC123456789'],
    replaceExistingDrafts: true,
    queueOptions: { skipFailedItems: true, cooldownEvery: 40, cooldownSeconds: 40 }
  });
  assert.equal(pushRes.ok, true);
  assert.equal(gmStore.get('geodraft_bridge_replace_deleted_v1'), '');
  assert.equal(gmStore.get('geodraft_bridge_auto_started_v1'), '');
  const savedOpts = JSON.parse(gmStore.get('gc_auto_post_options_v1'));
  assert.equal(savedOpts.skipFailedItems, true);
  assert.equal(savedOpts.cooldownEvery, 40);
  assert.equal(savedOpts.cooldownSeconds, 40);

  const st1 = await app.sendBridge('get-queue-status', {});
  assert.equal(st1.ok, true);
  assert.equal(st1.data.state, 'deleting-old');
  assert.equal(st1.data.total, 500);

  // launch w osobnym oknie (popup) vs tab-fallback gdy popup zablokowany vs zwykła karta
  const popupLaunch = await app.sendBridge('launch', {
    url: 'https://www.geocaching.com/account/drafts',
    openInPopup: true
  });
  assert.equal(popupLaunch.ok, true);
  assert.equal(popupLaunch.data.launched, true);
  assert.equal(popupLaunch.data.mode, 'popup');
  assert.equal(popupLaunch.data.popupBlocked, false);
  assert.equal(app.openedPopups.length, 1);
  assert.equal(app.openedPopups[0].name, 'jezykk_gc_publish');
  assert.ok(app.openedPopups[0].features.includes('width=1180,height=860'));

  const blockedPopupApp = bootStudioInstance({
    nowRef,
    gmStore,
    sessionStorage: sharedSessionStorage,
    allowPopup: false,
    onRequest: (opts) => nextHandler(opts)
  });
  const fallbackLaunch = await blockedPopupApp.sendBridge('launch', {
    url: 'https://www.geocaching.com/account/drafts',
    openInPopup: true
  });
  assert.equal(fallbackLaunch.ok, true);
  assert.equal(fallbackLaunch.data.launched, true);
  assert.equal(fallbackLaunch.data.mode, 'tab-fallback');
  assert.equal(fallbackLaunch.data.popupBlocked, true);
  assert.equal(blockedPopupApp.openedTabs.length, 1);
  const lastFallbackStatus = blockedPopupApp.queueStatusEvents[blockedPopupApp.queueStatusEvents.length - 1];
  assert.ok(
    lastFallbackStatus && lastFallbackStatus.message.includes('zablokowała osobne okno') && lastFallbackStatus.message.includes('draft.geopyra.pl'),
    'Przy tab-fallback geodraft-bridge:queue-status musi zawierać informację o zablokowanym popupie'
  );

  const plainTabLaunch = await app.sendBridge('launch', {
    url: 'https://www.geocaching.com/account/drafts',
    openInPopup: false
  });
  assert.equal(plainTabLaunch.ok, true);
  assert.equal(plainTabLaunch.data.launched, true);
  assert.equal(plainTabLaunch.data.mode, 'tab');
  assert.equal(plainTabLaunch.data.popupBlocked, false);
  assert.equal(app.openedTabs.length, 1);

  // control-queue: pause -> resume -> skip-cooldown -> stop -> dismiss
  gmStore.set('gc_auto_post_active_v1', true);
  gmStore.set(
    'geodraft_bridge_queue_status_v1',
    JSON.stringify({ state: 'running', total: 500, completed: 40, failed: 0, updatedAt: nowRef.value })
  );
  const pauseRes = await app.sendBridge('control-queue', { command: 'pause' });
  assert.equal(pauseRes.ok, true);
  assert.equal(pauseRes.data.status.state, 'paused');
  assert.equal(gmStore.get('gc_auto_post_paused_v1'), true);

  const resumeRes = await app.sendBridge('control-queue', { command: 'resume' });
  assert.equal(resumeRes.data.status.state, 'running');
  assert.equal(gmStore.get('gc_auto_post_paused_v1'), false);

  gmStore.set(
    'geodraft_bridge_queue_status_v1',
    JSON.stringify({ state: 'cooldown', total: 500, completed: 40, failed: 0, cooldownUntil: nowRef.value + 40000, updatedAt: nowRef.value })
  );
  const skipCdRes = await app.sendBridge('control-queue', { command: 'skip-cooldown' });
  assert.equal(skipCdRes.data.status.state, 'running');
  assert.equal(gmStore.get('gc_auto_post_cooldown_until_v1'), 0);

  const stopRes = await app.sendBridge('control-queue', { command: 'stop' });
  assert.equal(stopRes.data.status.state, 'idle');
  assert.equal(gmStore.get('gc_auto_post_active_v1'), false);

  // 13. Wariant 1A na /account/drafts: usuwanie starych draftów (modal -> "Your drafts have been deleted." + .drafts-empty -> auto-upload)
  const gcStore = new Map();
  const manifestV4 = {
    bundleId: 'b-replace-1',
    fileName: 'geocache_visits.txt',
    draftCount: 2,
    visitsText: 'GC123456789,2026-12-29T10:00Z,Found it,"Hi"',
    favoriteCodes: [],
    replaceExistingDrafts: true
  };
  gcStore.set('geodraft_bridge_manifest_v1', JSON.stringify(manifestV4));

  let modalVisible = false;
  let draftsCleared = false;
  let uploadedFiles = null;
  let alertText = '';
  let deleteAllClicked = false;
  let confirmClicked = false;

  function makeEl() {
    return {
      style: {},
      dataset: {},
      children: [],
      className: '',
      textContent: '',
      innerHTML: '',
      setAttribute() {},
      getAttribute() { return null; },
      removeAttribute() {},
      appendChild(c) { this.children.push(c); return c; },
      insertBefore(c) { this.children.push(c); return c; },
      remove() {},
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
      contains: () => false,
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false }
    };
  }

  const nativeDeleteBtn = Object.assign(makeEl(), {
    disabled: false,
    click() {
      deleteAllClicked = true;
      modalVisible = true;
    }
  });

  const confirmDeleteBtn = Object.assign(makeEl(), {
    disabled: false,
    className: 'btn btn-danger',
    textContent: 'Yes, delete 16 drafts',
    click() {
      confirmClicked = true;
      modalVisible = false;
      draftsCleared = true;
      alertText = 'Your drafts have been deleted.';
    }
  });

  const cancelBtn = Object.assign(makeEl(), {
    disabled: false,
    className: 'btn btn-link',
    textContent: 'Cancel'
  });

  const modalDialog = Object.assign(makeEl(), {
    querySelectorAll(sel) {
      return sel === 'button' ? [cancelBtn, confirmDeleteBtn] : [];
    }
  });

  const fileInput = Object.assign(makeEl(), {
    type: 'file',
    id: 'fileUpload',
    className: 'csv-upload visuallyhidden',
    accept: '.txt',
    files: null,
    dispatchEvent(ev) {
      if (ev.type === 'change') {
        uploadedFiles = fileInput.files;
        setTimeout(() => {
          alertText = '2 drafts uploaded successfully.';
        }, 20);
      }
    }
  });

  const gcDoc = {
    readyState: 'complete',
    hidden: false,
    title: 'Drafts',
    head: makeEl(),
    body: makeEl(),
    documentElement: makeEl(),
    createElement: () => makeEl(),
    createElementNS: () => makeEl(),
    createTextNode: (t) => ({ textContent: t }),
    getElementById(id) {
      if (id === 'alertContainer') return { innerText: alertText, textContent: alertText };
      if (id === 'draftsHub') return makeEl();
      return null;
    },
    querySelector(sel) {
      if (sel.includes('#fileUpload') || sel.includes('csv-upload')) return fileInput;
      if (sel === '#draftList') return makeEl();
      if (sel.includes('drafts-empty')) return draftsCleared ? makeEl() : null;
      if (sel.includes('Delete All - Drafts') || sel.includes('.btn-delete')) return draftsCleared ? null : nativeDeleteBtn;
      if (sel.includes('.alert-success')) return alertText ? makeEl() : null;
      if (sel.includes('.alert-danger')) return null;
      return null;
    },
    querySelectorAll(sel) {
      if (sel.includes('draft-item') || sel === 'li.draft-item') return draftsCleared ? [] : [makeEl(), makeEl()];
      if (sel.includes('modal-confirm')) return modalVisible ? [modalDialog] : [];
      return [];
    },
    addEventListener() {},
    dispatchEvent() {}
  };

  class MockDataTransfer {
    constructor() {
      const items = [];
      this.files = items;
      this.items = { add: (f) => items.push(f) };
    }
  }
  class MockFile {
    constructor(parts, name, opts) {
      this.parts = parts;
      this.name = name;
      this.type = opts && opts.type;
    }
  }
  class MockEvent {
    constructor(type) { this.type = type; }
  }

  const gcWin = {
    location: {
      hostname: 'www.geocaching.com',
      origin: 'https://www.geocaching.com',
      pathname: '/account/drafts',
      href: 'https://www.geocaching.com/account/drafts',
      search: '',
      hash: '',
      assign() {}
    },
    File: MockFile,
    Blob: MockFile,
    DataTransfer: MockDataTransfer,
    Event: MockEvent,
    HTMLInputElement: { prototype: {} },
    addEventListener() {},
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    MutationObserver: class { observe() {} disconnect() {} }
  };

  vm.runInNewContext(scriptSource, {
    console, URL, Map, Set, Promise, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Math,
    isFinite, parseInt, encodeURIComponent, decodeURIComponent, Date,
    setTimeout, clearTimeout, setInterval, clearInterval,
    File: MockFile, Blob: MockFile, DataTransfer: MockDataTransfer, Event: MockEvent,
    HTMLInputElement: { prototype: {} },
    MutationObserver: gcWin.MutationObserver,
    CustomEvent: app.MockCustomEvent,
    document: gcDoc,
    window: gcWin,
    location: gcWin.location,
    unsafeWindow: gcWin,
    navigator: { userAgent: 'Mozilla/5.0', onLine: true },
    GM_getValue: (k, fb) => (gcStore.has(k) ? gcStore.get(k) : fb),
    GM_setValue: (k, v) => gcStore.set(k, v),
    GM_deleteValue: (k) => gcStore.delete(k),
    GM_listValues: () => Array.from(gcStore.keys()),
    GM_openInTab() {}
  });

  // Poczekaj na zakończenie sekwencji delete -> settle -> auto-upload
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && gcStore.get('geodraft_bridge_visits_injected_v1') !== 'b-replace-1') {
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(deleteAllClicked, true, 'Skrypt powinien kliknąć Delete All');
  assert.equal(confirmClicked, true, 'Skrypt powinien potwierdzić modal Yes, delete N drafts');
  assert.equal(gcStore.get('geodraft_bridge_replace_deleted_v1'), 'b-replace-1');
  assert.equal(gcStore.get('geodraft_bridge_visits_injected_v1'), 'b-replace-1', 'Po usunięciu starych draftów paczka musi zostać automatycznie wgrana');
  assert.ok(uploadedFiles && uploadedFiles.length === 1, 'Plik geocache_visits.txt musi zostać przekazany do #fileUpload');
  const readyDeadline = Date.now() + 2000;
  while (Date.now() < readyDeadline) {
    const st = JSON.parse(gcStore.get('geodraft_bridge_queue_status_v1') || '{}');
    if (st.state === 'ready-to-publish') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const finalStatus = JSON.parse(gcStore.get('geodraft_bridge_queue_status_v1'));
  assert.equal(finalStatus.state, 'ready-to-publish', 'Po wgraniu status kolejki powinien przejść w ready-to-publish');

  // 14. Wariant 1A po przeładowaniu strony GC (belka "Your drafts have been deleted." + .drafts-empty + zapisany REPLACE_DELETED_BUNDLE_KEY)
  const gcStoreReload = new Map();
  gcStoreReload.set(
    'geodraft_bridge_manifest_v1',
    JSON.stringify({
      bundleId: 'b-replace-reload',
      fileName: 'geocache_visits.txt',
      draftCount: 5,
      visitsText: 'GC123456789,2026-12-29T10:00Z,Found it,"After reload"',
      favoriteCodes: [],
      replaceExistingDrafts: true
    })
  );
  gcStoreReload.set('geodraft_bridge_replace_deleted_v1', 'b-replace-reload');
  let reloadAlertText = 'Your drafts have been deleted.';
  let reloadUploaded = null;
  const reloadFileInput = Object.assign(makeEl(), {
    type: 'file',
    id: 'fileUpload',
    className: 'csv-upload visuallyhidden',
    accept: '.txt',
    files: null,
    dispatchEvent(ev) {
      if (ev.type === 'change') {
        reloadUploaded = reloadFileInput.files;
        setTimeout(() => {
          reloadAlertText = '5 drafts uploaded.';
        }, 20);
      }
    }
  });
  const reloadDoc = Object.assign({}, gcDoc, {
    getElementById(id) {
      if (id === 'alertContainer') return { innerText: reloadAlertText, textContent: reloadAlertText };
      if (id === 'draftsHub') return makeEl();
      return null;
    },
    querySelector(sel) {
      if (sel.includes('#fileUpload') || sel.includes('csv-upload')) return reloadFileInput;
      if (sel === '#draftList') return makeEl();
      if (sel.includes('drafts-empty')) return makeEl();
      if (sel.includes('Delete All - Drafts') || sel.includes('.btn-delete')) return null;
      if (sel.includes('.alert-success')) return makeEl();
      return null;
    },
    querySelectorAll() {
      return [];
    }
  });

  vm.runInNewContext(scriptSource, {
    console, URL, Map, Set, Promise, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Math,
    isFinite, parseInt, encodeURIComponent, decodeURIComponent, Date,
    setTimeout, clearTimeout, setInterval, clearInterval,
    File: MockFile, Blob: MockFile, DataTransfer: MockDataTransfer, Event: MockEvent,
    HTMLInputElement: { prototype: {} },
    MutationObserver: gcWin.MutationObserver,
    CustomEvent: app.MockCustomEvent,
    document: reloadDoc,
    window: gcWin,
    location: gcWin.location,
    unsafeWindow: gcWin,
    navigator: { userAgent: 'Mozilla/5.0', onLine: true },
    GM_getValue: (k, fb) => (gcStoreReload.has(k) ? gcStoreReload.get(k) : fb),
    GM_setValue: (k, v) => gcStoreReload.set(k, v),
    GM_deleteValue: (k) => gcStoreReload.delete(k),
    GM_listValues: () => Array.from(gcStoreReload.keys()),
    GM_openInTab() {}
  });

  const reloadDeadline = Date.now() + 3000;
  while (Date.now() < reloadDeadline) {
    const st = JSON.parse(gcStoreReload.get('geodraft_bridge_queue_status_v1') || '{}');
    if (st.state === 'ready-to-publish') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(reloadUploaded && reloadUploaded.length === 1, 'Po przeładowaniu po usunięciu paczka musi zostać wgrana');
  const reloadFinal = JSON.parse(gcStoreReload.get('geodraft_bridge_queue_status_v1'));
  assert.equal(reloadFinal.state, 'ready-to-publish');
  assert.ok(reloadFinal.message.includes('5 drafts uploaded.'), 'Komunikat po wgraniu nie może zostać pomylony z belką "Your drafts have been deleted."');

  // 15. Regresja race-condition: aktywny MutationObserver podczas wariantu 1A (usuwanie starych draftów
  // nie może uruchomić checkDraftsEmptiedCleanup() i skasować oczekującej paczki przed injectVisitsFile()).
  const raceStore = new Map();
  raceStore.set(
    'geodraft_bridge_manifest_v1',
    JSON.stringify({
      bundleId: 'b-replace-race',
      fileName: 'geocache_visits.txt',
      draftCount: 4,
      visitsText: 'GC123456789,2026-12-29T10:00Z,Found it,"Race test"',
      favoriteCodes: ['GC123456789'],
      replaceExistingDrafts: true
    })
  );
  raceStore.set('gc_auto_post_favs_v1', ['GC123456789']);

  const activeObservers = [];
  class FiringMutationObserver {
    constructor(cb) {
      this._cb = cb;
      this._connected = false;
    }
    observe() {
      this._connected = true;
      activeObservers.push(this);
    }
    disconnect() {
      this._connected = false;
    }
    fire() {
      if (this._connected) {
        this._cb([{ type: 'childList', addedNodes: [{}], removedNodes: [{}] }]);
      }
    }
  }
  function emitDomMutation() {
    for (const obs of activeObservers) obs.fire();
  }

  let racePhase = 'old-drafts'; // 'old-drafts' -> 'empty-after-delete' -> 'new-drafts' -> 'empty-after-user-delete'
  let raceModalVisible = false;
  let raceAlertText = '';
  let raceUploadedFiles = null;

  const raceDeleteBtn = Object.assign(makeEl(), {
    disabled: false,
    click() {
      raceModalVisible = true;
      emitDomMutation();
    }
  });
  const raceConfirmBtn = Object.assign(makeEl(), {
    disabled: false,
    className: 'btn btn-danger',
    textContent: 'Yes, delete 4 drafts',
    click() {
      raceModalVisible = false;
      racePhase = 'empty-after-delete';
      raceAlertText = 'Your drafts have been deleted.';
      // Natychmiastowa mutacja DOM jak w prawdziwej przeglądarce — wcześniej kasowała MANIFEST_KEY po 120ms!
      emitDomMutation();
    }
  });
  const raceModal = Object.assign(makeEl(), {
    querySelectorAll(sel) {
      return sel === 'button' ? [cancelBtn, raceConfirmBtn] : [];
    }
  });
  const raceFileInput = Object.assign(makeEl(), {
    type: 'file',
    id: 'fileUpload',
    className: 'csv-upload visuallyhidden',
    accept: '.txt',
    files: null,
    dispatchEvent(ev) {
      if (ev.type === 'change') {
        raceUploadedFiles = raceFileInput.files;
        // Symuluj pojawienie się nowych draftów ZANIM zmieni się stara belka "Your drafts have been deleted."
        setTimeout(() => {
          racePhase = 'new-drafts';
          emitDomMutation();
        }, 50);
      }
    }
  });

  const raceDoc = Object.assign({}, gcDoc, {
    getElementById(id) {
      if (id === 'alertContainer') return { innerText: raceAlertText, textContent: raceAlertText };
      if (id === 'draftsHub') return makeEl();
      if (id === 'Content') return makeEl();
      return null;
    },
    querySelector(sel) {
      if (sel.includes('#fileUpload') || sel.includes('csv-upload')) return raceFileInput;
      if (sel === '#draftList') return makeEl();
      if (sel.includes('drafts-empty')) {
        return racePhase === 'empty-after-delete' || racePhase === 'empty-after-user-delete' ? makeEl() : null;
      }
      if (sel.includes('Delete All - Drafts') || sel.includes('.btn-delete')) {
        return racePhase === 'old-drafts' || racePhase === 'new-drafts' ? raceDeleteBtn : null;
      }
      if (sel.includes('.alert-success')) return raceAlertText ? makeEl() : null;
      if (sel.includes('.alert-danger')) return null;
      return null;
    },
    querySelectorAll(sel) {
      if (sel.includes('draft-item') || sel === 'li.draft-item') {
        if (racePhase === 'old-drafts') return [makeEl(), makeEl()];
        if (racePhase === 'new-drafts') return [makeEl(), makeEl(), makeEl(), makeEl()];
        return [];
      }
      if (sel.includes('modal-confirm')) return raceModalVisible ? [raceModal] : [];
      return [];
    }
  });

  const raceWin = Object.assign({}, gcWin, {
    MutationObserver: FiringMutationObserver
  });

  vm.runInNewContext(scriptSource, {
    console, URL, Map, Set, Promise, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Math,
    isFinite, parseInt, encodeURIComponent, decodeURIComponent, Date,
    setTimeout, clearTimeout, setInterval, clearInterval,
    File: MockFile, Blob: MockFile, DataTransfer: MockDataTransfer, Event: MockEvent,
    HTMLInputElement: { prototype: {} },
    MutationObserver: FiringMutationObserver,
    CustomEvent: app.MockCustomEvent,
    document: raceDoc,
    window: raceWin,
    location: raceWin.location,
    unsafeWindow: raceWin,
    navigator: { userAgent: 'Mozilla/5.0', onLine: true },
    GM_getValue: (k, fb) => (raceStore.has(k) ? raceStore.get(k) : fb),
    GM_setValue: (k, v) => raceStore.set(k, v),
    GM_deleteValue: (k) => raceStore.delete(k),
    GM_listValues: () => Array.from(raceStore.keys()),
    GM_openInTab() {}
  });

  const raceDeadline = Date.now() + 5000;
  while (Date.now() < raceDeadline) {
    const st = JSON.parse(raceStore.get('geodraft_bridge_queue_status_v1') || '{}');
    if (st.state === 'ready-to-publish' || st.state === 'error') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const raceFinalStatus = JSON.parse(raceStore.get('geodraft_bridge_queue_status_v1') || '{}');
  assert.equal(
    raceFinalStatus.state,
    'ready-to-publish',
    `Aktywny MutationObserver podczas wariantu 1A nie może skasować paczki (otrzymano: ${raceFinalStatus.state} / ${raceFinalStatus.message})`
  );
  assert.ok(raceUploadedFiles && raceUploadedFiles.length === 1, 'Plik .txt musi zostać wgrany mimo aktywnego MutationObservera');
  assert.ok(raceStore.has('geodraft_bridge_manifest_v1'), 'Manifest musi pozostać w pamięci po wgraniu');
  assert.deepEqual(Array.from(raceStore.get('gc_auto_post_favs_v1') || []), ['GC123456789'], 'Lista FP musi przetrwać czyszczenie starych draftów');
  assert.equal(
    raceFinalStatus.message.includes('Your drafts have been deleted.'),
    false,
    'Stara belka po usuwaniu nie może zostać zgłoszona jako komunikat po wgraniu nowej paczki'
  );

  // Po wgraniu nowych draftów wyemituj mutację (ustawia hadDraftItemsOnPage = true), a następnie symuluj ręczne wyczyszczenie listy przez użytkownika
  emitDomMutation();
  await new Promise((r) => setTimeout(r, 180));
  assert.ok(raceStore.has('geodraft_bridge_manifest_v1'), 'Manifest musi być zachowany dopóki nowe drafty są na liście');

  racePhase = 'empty-after-user-delete';
  emitDomMutation();
  const cleanupDeadline = Date.now() + 1500;
  while (Date.now() < cleanupDeadline && raceStore.has('geodraft_bridge_manifest_v1')) {
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.equal(
    raceStore.has('geodraft_bridge_manifest_v1'),
    false,
    'Po ręcznym usunięciu już wgranych draftów checkDraftsEmptiedCleanup() powinno wyczyścić paczkę'
  );

  // 16. Jeśli wariant 1A nie zdołał potwierdzić modala (bridgeAutoUploadInProgress = false),
  // a użytkownik ręcznie usunął stare drafty przed wgraniem paczki, niewgrany manifest musi przetrwać.
  const pendingStore = new Map();
  pendingStore.set(
    'geodraft_bridge_manifest_v1',
    JSON.stringify({
      bundleId: 'b-pending-manual-delete',
      fileName: 'geocache_visits.txt',
      draftCount: 3,
      visitsText: 'GC123456789,2026-12-29T10:00Z,Found it,"Pending"',
      favoriteCodes: ['GC123456789'],
      replaceExistingDrafts: true
    })
  );
  // Symuluj że pierwsza próba usuwania już była (więc autoDeleteExistingDraftsIfNeeded zwróci błąd i zakończy initDraftsUploadBridge)
  pendingStore.set('geodraft_bridge_replace_deleted_v1', 'b-pending-manual-delete');

  const pendingObservers = [];
  class PendingMutationObserver {
    constructor(cb) { this._cb = cb; this._connected = false; }
    observe() { this._connected = true; pendingObservers.push(this); }
    disconnect() { this._connected = false; }
    fire() { if (this._connected) this._cb([{ type: 'childList', addedNodes: [{}], removedNodes: [{}] }]); }
  }
  let pendingCleared = false;
  const pendingDoc = Object.assign({}, gcDoc, {
    getElementById(id) {
      if (id === 'alertContainer') return { innerText: pendingCleared ? 'Your drafts have been deleted.' : '', textContent: '' };
      if (id === 'draftsHub') return makeEl();
      if (id === 'Content') return makeEl();
      return null;
    },
    querySelector(sel) {
      if (sel.includes('#fileUpload') || sel.includes('csv-upload')) return raceFileInput;
      if (sel === '#draftList') return makeEl();
      if (sel.includes('drafts-empty')) return pendingCleared ? makeEl() : null;
      if (sel.includes('Delete All - Drafts') || sel.includes('.btn-delete')) return pendingCleared ? null : Object.assign(makeEl(), { disabled: false, click() {} });
      return null;
    },
    querySelectorAll(sel) {
      if (sel.includes('draft-item') || sel === 'li.draft-item') return pendingCleared ? [] : [makeEl()];
      return [];
    }
  });
  const pendingWin = Object.assign({}, gcWin, { MutationObserver: PendingMutationObserver });

  vm.runInNewContext(scriptSource, {
    console, URL, Map, Set, Promise, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Math,
    isFinite, parseInt, encodeURIComponent, decodeURIComponent, Date,
    setTimeout, clearTimeout, setInterval, clearInterval,
    File: MockFile, Blob: MockFile, DataTransfer: MockDataTransfer, Event: MockEvent,
    HTMLInputElement: { prototype: {} },
    MutationObserver: PendingMutationObserver,
    CustomEvent: app.MockCustomEvent,
    document: pendingDoc,
    window: pendingWin,
    location: pendingWin.location,
    unsafeWindow: pendingWin,
    navigator: { userAgent: 'Mozilla/5.0', onLine: true },
    GM_getValue: (k, fb) => (pendingStore.has(k) ? pendingStore.get(k) : fb),
    GM_setValue: (k, v) => pendingStore.set(k, v),
    GM_deleteValue: (k) => pendingStore.delete(k),
    GM_listValues: () => Array.from(pendingStore.keys()),
    GM_openInTab() {}
  });

  // Poczekaj aż initDraftsUploadBridge zakończy się z błędem (bridgeUploadBusyCount == 0)
  const errDeadline = Date.now() + 2000;
  while (Date.now() < errDeadline) {
    const st = JSON.parse(pendingStore.get('geodraft_bridge_queue_status_v1') || '{}');
    if (st.state === 'error') break;
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.equal(JSON.parse(pendingStore.get('geodraft_bridge_queue_status_v1') || '{}').state, 'error');

  // Teraz użytkownik ręcznie usuwa stare drafty — niewgrany manifest musi pozostać w pamięci do kliknięcia "Wgraj plik .txt ponownie"
  for (const obs of pendingObservers) obs.fire();
  await new Promise((r) => setTimeout(r, 160));
  pendingCleared = true;
  for (const obs of pendingObservers) obs.fire();
  await new Promise((r) => setTimeout(r, 250));
  assert.ok(
    pendingStore.has('geodraft_bridge_manifest_v1'),
    'Ręczne usunięcie starych draftów nie może skasować oczekującej (niewgranej) paczki z Jeżykk'
  );

  // 17. Auto-start publikacji po wgraniu paczki z flagą manifest.autoPublish === true (bez confirm)
  const autoStore = new Map();
  autoStore.set(
    'geodraft_bridge_manifest_v1',
    JSON.stringify({
      bundleId: 'b-auto-pub-1',
      fileName: 'geocache_visits.txt',
      draftCount: 2,
      visitsText: 'GC123456789,2026-12-29T10:00Z,Found it,"Auto 1"\nGC987654321,2026-12-29T10:05Z,Found it,"Auto 2"',
      favoriteCodes: ['GC123456789'],
      replaceExistingDrafts: false,
      autoPublish: true
    })
  );
  let autoAlertText = '';
  let autoUploaded = false;
  let autoAssignedUrl = '';
  let autoConfirmCalled = false;

  const autoFileInput = Object.assign(makeEl(), {
    type: 'file',
    id: 'fileUpload',
    className: 'csv-upload visuallyhidden',
    accept: '.txt',
    files: null,
    dispatchEvent(ev) {
      if (ev.type === 'change') {
        setTimeout(() => {
          autoUploaded = true;
          autoAlertText = 'Your drafts have been uploaded.';
        }, 30);
      }
    }
  });
  const composeLinks = [
    { href: 'https://www.geocaching.com/live/geocache/GC123456789/log/draft/1/compose' },
    { href: 'https://www.geocaching.com/live/geocache/GC987654321/log/draft/2/compose' }
  ];
  const draftItemsWithLinks = composeLinks.map((lnk) =>
    Object.assign(makeEl(), {
      querySelector(sel) {
        return sel.includes('compose') ? lnk : null;
      }
    })
  );
  const autoDoc = Object.assign({}, gcDoc, {
    documentElement: Object.assign(makeEl(), { scrollHeight: 500 }),
    getElementById(id) {
      if (id === 'alertContainer') return { innerText: autoAlertText, textContent: autoAlertText };
      if (id === 'draftsHub') return makeEl();
      if (id === 'Content') return makeEl();
      return null;
    },
    querySelector(sel) {
      if (sel.includes('#fileUpload') || sel.includes('csv-upload')) return autoFileInput;
      if (sel === '#draftList') return makeEl();
      if (sel.includes('drafts-empty')) return autoUploaded ? null : makeEl();
      return null;
    },
    querySelectorAll(sel) {
      if (sel.includes('draft-item') || sel === 'li.draft-item') return autoUploaded ? draftItemsWithLinks : [];
      if (sel.includes('compose')) return autoUploaded ? composeLinks : [];
      return [];
    }
  });
  const autoLocation = Object.assign({}, gcWin.location, {
    assign(url) {
      autoAssignedUrl = url;
    }
  });
  const autoWin = Object.assign({}, gcWin, {
    innerHeight: 900,
    scrollY: 0,
    scrollTo() {},
    location: autoLocation
  });

  vm.runInNewContext(scriptSource, {
    console, URL, Map, Set, Promise, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Math,
    isFinite, parseInt, encodeURIComponent, decodeURIComponent, Date,
    setTimeout, clearTimeout, setInterval, clearInterval,
    File: MockFile, Blob: MockFile, DataTransfer: MockDataTransfer, Event: MockEvent,
    HTMLInputElement: { prototype: {} },
    MutationObserver: gcWin.MutationObserver,
    CustomEvent: app.MockCustomEvent,
    confirm: () => { autoConfirmCalled = true; return false; },
    alert: () => {},
    document: autoDoc,
    window: autoWin,
    location: autoLocation,
    unsafeWindow: autoWin,
    navigator: { userAgent: 'Mozilla/5.0', onLine: true },
    GM_getValue: (k, fb) => (autoStore.has(k) ? autoStore.get(k) : fb),
    GM_setValue: (k, v) => autoStore.set(k, v),
    GM_deleteValue: (k) => autoStore.delete(k),
    GM_listValues: () => Array.from(autoStore.keys()),
    GM_openInTab() {}
  });

  const autoDeadline = Date.now() + 4000;
  while (Date.now() < autoDeadline && !autoAssignedUrl) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(autoConfirmCalled, false, 'Auto-start z flagą autoPublish nie może pokazywać blokującego confirm()');
  assert.equal(autoAssignedUrl, composeLinks[0].href, 'Auto-start musi przejść do pierwszego draftu z kolejki');
  assert.equal(autoStore.get('gc_auto_post_active_v1'), true, 'Auto-start musi aktywować kolejkę');
  assert.equal(autoStore.get('geodraft_bridge_auto_started_v1'), 'b-auto-pub-1');
  assert.equal(JSON.parse(autoStore.get('geodraft_bridge_queue_status_v1') || '{}').state, 'running');

  // 18. Zabezpieczenie przed pętlą: ponowne otwarcie /account/drafts po zatrzymaniu kolejki dla tej samej paczki
  // (AUTO_STARTED_BUNDLE_KEY === bundleId) NIE uruchamia jej drugi raz automatycznie.
  autoStore.set('gc_auto_post_active_v1', false);
  let secondAssignedUrl = '';
  const secondLocation = Object.assign({}, autoLocation, {
    assign(url) { secondAssignedUrl = url; }
  });
  const secondWin = Object.assign({}, autoWin, { location: secondLocation });
  vm.runInNewContext(scriptSource, {
    console, URL, Map, Set, Promise, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Math,
    isFinite, parseInt, encodeURIComponent, decodeURIComponent, Date,
    setTimeout, clearTimeout, setInterval, clearInterval,
    File: MockFile, Blob: MockFile, DataTransfer: MockDataTransfer, Event: MockEvent,
    HTMLInputElement: { prototype: {} },
    MutationObserver: gcWin.MutationObserver,
    CustomEvent: app.MockCustomEvent,
    confirm: () => true,
    alert: () => {},
    document: autoDoc,
    window: secondWin,
    location: secondLocation,
    unsafeWindow: secondWin,
    navigator: { userAgent: 'Mozilla/5.0', onLine: true },
    GM_getValue: (k, fb) => (autoStore.has(k) ? autoStore.get(k) : fb),
    GM_setValue: (k, v) => autoStore.set(k, v),
    GM_deleteValue: (k) => autoStore.delete(k),
    GM_listValues: () => Array.from(autoStore.keys()),
    GM_openInTab() {}
  });
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(secondAssignedUrl, '', 'Ta sama paczka nie może wystartować drugi raz po zatrzymaniu kolejki');
  assert.equal(autoStore.get('gc_auto_post_active_v1'), false);

  console.log(`OK — wszystkie testy przeszły (wersja ${headerVersion}).`);
}

main().catch((err) => {
  console.error('BŁĄD TESTÓW:', err);
  process.exit(1);
});
