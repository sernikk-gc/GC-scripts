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
  onRequest
} = {}) {
  const listeners = new Map();
  const responses = new Map();
  const readyEvents = [];
  const networkCalls = [];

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
    GM_setValue: (k, v) => gmStore.set(k, v),
    GM_deleteValue: (k) => gmStore.delete(k),
    GM_listValues: () => Array.from(gmStore.keys()),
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
    networkCalls,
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

  console.log(`OK — wszystkie testy przeszły (wersja ${headerVersion}).`);
}

main().catch((err) => {
  console.error('BŁĄD TESTÓW:', err);
  process.exit(1);
});
