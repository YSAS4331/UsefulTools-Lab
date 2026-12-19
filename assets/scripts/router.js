import { createPageInstance } from "./page-runtime.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const create = (e) => document.createElement(e);
const event = (detail) =>
  window.dispatchEvent(new CustomEvent("spa:router", { detail }));

const DEBUG = { on: false };
const log = (...args) => {
  if (DEBUG.on) console.log(...args);
};

function normalize(input) {
  const u = new URL(input, location.href);
  u.hash = "";
  u.searchParams.sort();
  return u.pathname + u.search;
}

let activeStyles = [];
let activePageInstance = null;
let navId = 0;
let historyIndex = 0;
let pendingPopstateRollback = null;
let navController;
let isNavigating = false;

const MAX_HTML_CACHE = 30;
const MAX_SCROLL_ENTRIES = 100;
const htmlCache = new Map();
const scrollMap = new Map();

const TRANSITION_TIMEOUT = 600;
const FETCH_RETRY_COUNT = 1;
const FETCH_RETRY_DELAY = 400;

let beforeEachHooks = []; // [{ fn, page }]
let beforeLeaveHooks = []; // [{ beforeNavigate, beforeUnload }]

window.addEventListener("beforeunload", (event) => {
  for (const guard of [...beforeLeaveHooks]) {
    try {
      if (!guard.beforeUnload?.()) continue;
    } catch (error) {
      console.error("[router] beforeLeave beforeUnload failed:", error);
      event.preventDefault();
      event.returnValue = "";
      return;
    }
    event.preventDefault();
    event.returnValue = "";
    return;
  }
});

function matchesPage(page, key) {
  if (page == null) return true;
  if (typeof page === "function") return !!page(key);
  if (page instanceof RegExp) return page.test(key);
  return normalize(page) === key;
}

const waitTransition = (el) =>
  new Promise((resolve) => {
    if (!el) return resolve();
    let done = false;
    const timeoutMs = Number(el.dataset.transitionTimeout) || TRANSITION_TIMEOUT;
    const finish = (e) => {
      // 子要素からバブリングしてきたtransitionendは無視する
      if (e && e.target !== el) return;
      if (!done) {
        done = true;
        el.removeEventListener("transitionend", finish);
        resolve();
      }
    };
    el.addEventListener("transitionend", finish);
    setTimeout(finish, timeoutMs);
  });

/* ---- baseUrl ---- */
function deriveBaseUrl(responseUrl) {
  const u = new URL(responseUrl);
  const last = u.pathname.split("/").pop();

  if (last.includes(".")) {
    u.pathname = u.pathname.substring(0, u.pathname.lastIndexOf("/") + 1);
  } else if (!u.pathname.endsWith("/")) {
    u.pathname += "/";
  }

  u.search = "";
  u.hash = "";

  return u.href;
}

function resolveBase(doc, responseUrl) {
  const baseEl = $("base[href]", doc);
  if (baseEl) {
    return new URL(baseEl.getAttribute("href"), responseUrl).href;
  }
  return deriveBaseUrl(responseUrl);
}

/* ---- LRUライクなキャッシュ操作 ---- */
function cacheSet(map, key, value, max) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > max) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
}

function cacheGet(map, key) {
  if (!map.has(key)) return undefined;
  const value = map.get(key);
  // touch: 末尾に移動して最近使用扱いにする
  map.delete(key);
  map.set(key, value);
  return value;
}

/* ---- fetch html（リトライ付き） ---- */
async function fetchWithRetry(key, signal, attemptsLeft) {
  try {
    const res = await fetch(key, { signal });
    if (!res.ok) throw new Error(res.status);
    return res;
  } catch (err) {
    if (err.name === "AbortError") throw err;
    if (attemptsLeft <= 0) throw err;
    await new Promise((r) => setTimeout(r, FETCH_RETRY_DELAY));
    return fetchWithRetry(key, signal, attemptsLeft - 1);
  }
}

async function fetchPage(pathWithQuery, { signal, useCache = true } = {}) {
  const key = normalize(pathWithQuery);
  log("[fetchPage] key:", key);

  if (useCache) {
    const cached = cacheGet(htmlCache, key);
    if (cached) {
      log("[fetchPage] cache hit:", key);
      const doc = new DOMParser().parseFromString(cached.html, "text/html");
      return { doc, baseUrl: resolveBase(doc, cached.responseUrl), responseUrl: cached.responseUrl };
    }
  }

  const res = await fetchWithRetry(key, signal, FETCH_RETRY_COUNT);
  log("[fetchPage] response:", res.url);

  const html = await res.text();

  cacheSet(htmlCache, key, { html, responseUrl: res.url }, MAX_HTML_CACHE);

  const doc = new DOMParser().parseFromString(html, "text/html");
  return { doc, baseUrl: resolveBase(doc, res.url), responseUrl: res.url };
}

/* prefetch専用（ナビゲーションのAbortControllerとは独立） */
function prefetchPage(pathWithQuery) {
  const controller = new AbortController();
  return fetchPage(pathWithQuery, { signal: controller.signal }).catch(() => {});
}

/* キャッシュ破棄 */
function invalidateCache(pathWithQuery) {
  if (pathWithQuery) {
    htmlCache.delete(normalize(pathWithQuery));
  } else {
    htmlCache.clear();
  }
}

/* ---- プログレスバー ---- */
let progressEl = null;
let progressTimer = null;

function ensureProgressEl() {
  if (progressEl) return progressEl;
  progressEl = create("div");
  progressEl.id = "spa-progress";
  Object.assign(progressEl.style, {
    position: "fixed",
    top: "0",
    left: "0",
    height: "5px",
    width: "0%",
    background: "var(--spa-progress-color)",
    zIndex: "9999",
    transition: "width 200ms ease-out, opacity 200ms ease-out",
    opacity: "0",
  });
  document.body.appendChild(progressEl);
  return progressEl;
}

function startProgress() {
  const el = ensureProgressEl();
  clearTimeout(progressTimer);
  el.style.transition = "none";
  el.style.width = "0%";
  el.style.opacity = "1";
  requestAnimationFrame(() => {
    el.style.transition = "width 400ms ease-out, opacity 200ms ease-out";
    el.style.width = "70%";
  });
}

function finishProgress(success = true) {
  const el = ensureProgressEl();
  if (success) {
    el.style.width = "100%";
    progressTimer = setTimeout(() => {
      el.style.opacity = "0";
      el.style.width = "0%";
    }, 200);
  } else {
    el.style.opacity = "0";
    el.style.width = "0%";
  }
}

/* ---- ハッシュへのスクロール ----
   ページ間遷移・同一ページ内リンク・戻る/進む・初回ロードのすべてで
   共通して使う。要素が見つからなければトップへ。 */
function scrollToHash(hash, smooth = true) {
  if (!hash) {
    window.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
    return;
  }
  const id = hash.slice(1);
  const target = id ? document.getElementById(id) : null;
  if (target) {
    target.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
  } else {
    window.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
  }
}

/* link interceptor */
document.addEventListener("click", (e) => {
  const a = e.target.closest("a");
  if (!a || !a.href) return;

  const url = new URL(a.href);
  const to = normalize(url.href);
  const from = normalize(location.href);

  log("[click]", "from:", from, "to:", to);

  if (
    url.origin !== location.origin ||
    a.target === "_blank" ||
    a.hasAttribute("download") ||
    e.metaKey ||
    e.ctrlKey ||
    e.shiftKey ||
    e.altKey
  )
    return;

  if (url.hash && to === from) {
    e.preventDefault();
    history.pushState({ __spaRouterIndex: ++historyIndex }, "", to + url.hash);
    scrollToHash(url.hash);
    return;
  }

  if (to === from) return;

  // 遷移中の連打は無視し、最新のクリックのみ有効にする（navIdで自然に処理されるが
  // 念のためUI上のフィードバックも早める）
  e.preventDefault();
  navigate(to, true, url.hash);
});

/* スクロール位置を常時記録 */
let scrollTimer;
window.addEventListener(
  "scroll",
  () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      cacheSet(scrollMap, normalize(location.href), scrollY, MAX_SCROLL_ENTRIES);
    }, 100);
  },
  { passive: true }
);

/* ---- router core ---- */
async function navigate(pathWithQuery, push = true, hash = "") {
  if (!pathWithQuery) return;
  if (push) window.__spaRouterIsPopstate = false;

  const key = normalize(pathWithQuery);
  const from = normalize(location.href);

  log("[navigate]", "from:", from, "to:", key);

  // 共通離脱ガード（SPA遷移）
  for (const guard of [...beforeLeaveHooks]) {
    if (typeof guard.beforeNavigate !== "function") continue;
    let result;
    try {
      result = await guard.beforeNavigate(key, from);
    } catch (error) {
      console.error("[router] beforeLeave hook failed:", error);
      result = false;
    }
    if (result === false) return false;
  }

  // beforeEach ガード（登録順に直列実行。フック内での追加/削除に影響されないようコピーを回す）
  for (const hook of [...beforeEachHooks]) {
    let result;
    try {
      result = await hook.fn(key, from);
    } catch (err) {
      console.error("beforeEach hook failed:", err);
      result = true;
    }
    if (result === false) {
      log("[navigate] blocked by beforeEach:", key);
      return false;
    }
    if (typeof result === "string" && normalize(result) !== key) {
      return navigate(result, push);
    }
  }

  // page指定ありのフックは、page以外への遷移が確定した時点で自動解除
  beforeEachHooks = beforeEachHooks.filter(
    (hook) => hook.page == null || matchesPage(hook.page, key)
  );

  const id = ++navId;

  navController?.abort();
  navController = new AbortController();

  cacheSet(scrollMap, normalize(location.href), scrollY, MAX_SCROLL_ENTRIES);

  event({ type: "before", from, to: key, isPop: !push });

  const main = $("main");
  document.body.classList.add("load");
  isNavigating = true;
  startProgress();

  const pTransition = waitTransition(main);
  const pFetch = fetchPage(key, { signal: navController.signal });

  try {
    const [{ doc, baseUrl, responseUrl }] = await Promise.all([pFetch, pTransition]);

    if (id !== navId) return false;

    const nextMain = $("main", doc);
    if (!main || !nextMain) {
      document.body.classList.remove("load");
      isNavigating = false;
      finishProgress(false);
      console.error("Nav failed: <main> not found (from or to page)");
      event({ type: "error", from, to: key, reason: "missing-main" });
      showErrorPage();
      return;
    }

    const nextScripts = $$("page-script[src]", doc);
    const nextStyleLinks = $$("link[data-page]", doc);

    await cleanup();
    if (id !== navId) return false;

    window.__spaRouterIsNavigating = true;
    const adopted = document.adoptNode(nextMain);
    main.replaceWith(adopted);

    document.title = doc.title;
    syncMeta(doc);

    await loadStyles(nextStyleLinks, baseUrl);

    if (push) history.pushState({ __spaRouterIndex: ++historyIndex }, "", key + hash);

    if (hash) {
      scrollToHash(hash);
    } else {
      const scroll = push ? 0 : (cacheGet(scrollMap, key) ?? 0);
      window.scrollTo(0, scroll);
    }

    const nextPageInstance = createPageInstance({
      scripts: nextScripts,
      root: document,
      url: responseUrl,
      baseUrl,
      mode: "normal"
    });
    activePageInstance = nextPageInstance;

    requestAnimationFrame(async () => {
      document.body.classList.remove("load");
      isNavigating = false;
      finishProgress(true);
      try {
        await nextPageInstance.mount();
      } finally {
            if (id === navId) window.__spaRouterIsNavigating = false;
      }
    });

    event({ type: "after", from, to: key, isPop: !push });
    return true;
  } catch (err) {
    if (id === navId) window.__spaRouterIsNavigating = false;
    if (err.name === "AbortError") return;
    isNavigating = false;
    finishProgress(false);
    console.error("Nav failed:", err);
    event({ type: "error", from, to: key, reason: String(err) });
    showErrorPage();
    return false;
  }
}

/* ---- スタイル差分管理（読み込み完了を待つ） ---- */
function loadStyles(nextStyleLinks, base) {
  const nextHrefs = new Set();

  nextStyleLinks.forEach((l) => {
    const href = new URL(l.getAttribute("href"), base).href;
    nextHrefs.add(href);
  });

  $$("link[data-page]").forEach((existing) => {
    if (!nextHrefs.has(existing.href)) {
      existing.remove();
    }
  });

  const newActiveStyles = [];
  const loadPromises = [];

  nextHrefs.forEach((href) => {
    let existing = null;
    for (const el of $$("link[data-page]")) {
      if (el.href === href) {
        existing = el;
        break;
      }
    }

    if (!existing) {
      existing = create("link");
      existing.rel = "stylesheet";
      existing.href = href;
      existing.dataset.page = "";
      loadPromises.push(
        new Promise((resolve) => {
          existing.addEventListener("load", resolve, { once: true });
          existing.addEventListener("error", resolve, { once: true });
        })
      );
      document.head.appendChild(existing);
    }

    newActiveStyles.push(existing);
  });

  activeStyles = newActiveStyles;
  return Promise.all(loadPromises);
}

/* 現在のページインスタンスを破棄 */
async function cleanup() {
  const instance = activePageInstance;
  activePageInstance = null;

  if (instance) {
    await instance.unmount();
  }

  activeStyles = [];
}

/* ---- 外部向けPage API ----
   Page Runtimeの内部実装を隠し、利用側にはRouter経由の操作だけを公開する。 */
async function mountPage(options = {}) {
  const instance = createPageInstance(options);
  await instance.mount();
  return instance;
}

/* meta同期 */
function syncMeta(doc) {
  const selectors = [
    'meta[name="description"]',
    'meta[property="og:title"]',
    'meta[property="og:description"]',
    'meta[property="og:image"]',
  ];

  selectors.forEach((sel) => {
    const next = $(sel, doc);
    const current = $(sel);

    if (next && current) {
      current.setAttribute("content", next.getAttribute("content"));
    } else if (next && !current) {
      document.head.appendChild(document.adoptNode(next));
    } else if (!next && current) {
      current.remove();
    }
  });
}

/* error page */
function showErrorPage() {
  const main = $("main");
  if (!main) return location.reload();

  main.innerHTML = `
    <section class="router-error">
      <h1>Navigation failed</h1>
      <p>ページの読み込みに失敗しました</p>
      <button type="button" data-router-reload>Reload</button>
    </section>
  `;
  $("[data-router-reload]", main)?.addEventListener("click", () => location.reload());
  document.body.classList.remove("load");
}

/* back/forward */
window.addEventListener("popstate", async (event) => {
  window.__spaRouterIsPopstate = true;
  const to = normalize(location.href);
  const eventIndex = event.state?.__spaRouterIndex;

  // ガード拒否後の history.go() による復元イベント。
  // これはページ遷移ではないため、ガードを再実行せず終了する。
  if (pendingPopstateRollback !== null &&
      eventIndex === pendingPopstateRollback) {
    log("[popstate] rollback restored:", eventIndex);
    historyIndex = eventIndex;
    pendingPopstateRollback = null;
    return;
  }

  const previousIndex = historyIndex;
  const targetIndex = Number.isInteger(eventIndex)
    ? eventIndex
    : previousIndex - 1;
  const rollbackDirection = targetIndex < previousIndex ? 1 : -1;

  log("[popstate]", "to:", to, "hash:", location.hash, "index:", targetIndex);
  const accepted = await navigate(to, false, location.hash);
  if (accepted) {
    historyIndex = targetIndex;
    return;
  }

  // 復元イベントを識別できるよう、戻す先の履歴 index を記録してから移動する。
  pendingPopstateRollback = previousIndex;
  history.go(rollbackDirection);
});

/* prefetch on hover（mouseenterはバブリングしないため対象リンクのみで発火） */
document.addEventListener(
  "mouseenter",
  (e) => {
    const a = e.target.closest?.("a");
    if (!a || !a.href) return;
    if (a.hasAttribute("data-no-prefetch")) return;

    const url = new URL(a.href);
    if (url.origin !== location.origin) return;

    const to = normalize(url.href);
    log("[prefetch]", "to:", to);

    prefetchPage(to);
  },
  { capture: true }
);

/* ---- init ---- */
window.addEventListener("DOMContentLoaded", () => {
  activeStyles = $$("link[data-page]");
  history.replaceState({ __spaRouterIndex: historyIndex }, "", normalize(location.href) + location.hash);

  const initBase = resolveBase(document, location.href);
  log("[init]", "base:", initBase);

  const initialPageInstance = createPageInstance({
    scripts: $$("page-script[src]"),
    root: document,
    url: location.href,
    baseUrl: initBase,
    mode: "normal"
  });
  activePageInstance = initialPageInstance;

  initialPageInstance.mount().then(() => {
    // page-script が動的に要素を挿入するケースで、ネイティブの
    // アンカーへのジャンプが間に合わないことがあるためフォールバック
    if (location.hash) scrollToHash(location.hash, false);
  });
});

/* ---- commonStorage（Proxy監視付き共有ストレージ） ----
   実データは内部のMapで保持し、set/get/has/delete/clear/keys の
   メソッド経由でのみアクセスする。Proxyのgetトラップでメソッド呼び出しを
   ラップし、set/delete/clearのたびにログ出力＋spa:storageイベントを発火する。
   （com.foo = value のような直接プロパティ代入は監視できないため非対応） */
const commonStorageMap = new Map();

const commonStorageBase = {
  set(key, value) {
    commonStorageMap.set(key, value);
    return commonStorage;
  },
  get(key) {
    return commonStorageMap.get(key);
  },
  has(key) {
    return commonStorageMap.has(key);
  },
  delete(key) {
    return commonStorageMap.delete(key);
  },
  clear() {
    commonStorageMap.clear();
  },
  keys() {
    return [...commonStorageMap.keys()];
  },
};

const commonStorage = new Proxy(commonStorageBase, {
  get(target, prop, receiver) {
    const value = Reflect.get(target, prop, receiver);
    if (typeof value !== "function") return value;

    return (...args) => {
      const result = value.apply(target, args);

      if (prop === "set" || prop === "delete" || prop === "clear") {
        const [key, val] = args;
        log("[commonStorage]", prop, key, val);
        window.dispatchEvent(
          new CustomEvent("spa:storage", {
            detail: { action: prop, key, value: val },
          })
        );
      }

      return result;
    };
  },
});

/* 外部公開 */
window.spaRouter = {
  navigate,
  fetchPage,
  mountPage,
  invalidateCache,
  debug: DEBUG, // window.spaRouter.debug.on = true; で有効化
  beforeEach(fn, page) {
    const entry = { fn, page };
    beforeEachHooks.push(entry);
    return () => {
      beforeEachHooks = beforeEachHooks.filter((h) => h !== entry);
    };
  },
  beforeLeave({ beforeNavigate, beforeUnload } = {}) {
    const entry = { beforeNavigate, beforeUnload };
    beforeLeaveHooks.push(entry);
    return () => {
      beforeLeaveHooks = beforeLeaveHooks.filter((guard) => guard !== entry);
    };
  },
  isNavigating: () => isNavigating,
  commonStorage,
};

event({
  type: "setup-ok"
});
