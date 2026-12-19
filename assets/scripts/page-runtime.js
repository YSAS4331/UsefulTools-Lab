const moduleCache = new Map();
const executedOnceScripts = new Set();

function resolveScriptUrl(element, baseUrl) {
  const source = element.getAttribute("src");
  if (!source) throw new TypeError("page-script requires a src attribute.");
  return new URL(source, baseUrl).href;
}

function getOnceKey(url) {
  const parsed = new URL(url);
  parsed.search = "";
  parsed.hash = "";
  return parsed.origin + parsed.pathname;
}

async function loadModule(url) {
  let promise = moduleCache.get(url);

  if (!promise) {
    promise = import(url).catch((error) => {
      if (moduleCache.get(url) === promise) moduleCache.delete(url);
      throw error;
    });
    moduleCache.set(url, promise);
  }

  return promise;
}

async function runCleanup(cleanup, url) {
  try {
    await cleanup();
  } catch (error) {
    console.error("[page-runtime] Cleanup failed:", url, error);
  }
}

/**
 * Creates an independently managed page-script lifecycle.
 *
 * @param {object} options
 * @param {Iterable<Element>} options.scripts page-script elements, in document order.
 * @param {Document|Element|ShadowRoot} options.root DOM scope exposed to page scripts.
 * @param {string|URL} options.url The page URL.
 * @param {string|URL} options.baseUrl Base URL used to resolve script sources.
 * @param {"normal"|"virtual"} [options.mode="normal"] Execution mode.
 * @param {*} [options.data] Caller-provided page data.
 * @param {(value: *) => (void|Promise<void>)} [options.complete] Generic completion callback.
 * @param {AbortSignal} [options.signal] Optional parent cancellation signal.
 */
export function createPageInstance({
  scripts = [],
  root,
  url,
  baseUrl = url,
  mode = "normal",
  data,
  complete,
  signal: parentSignal
} = {}) {
  if (!root) throw new TypeError("A page root is required.");
  if (!url) throw new TypeError("A page URL is required.");
  if (mode !== "normal" && mode !== "virtual") {
    throw new TypeError('mode must be "normal" or "virtual".');
  }

  const scriptList = [...scripts];
  const controller = new AbortController();
  const cleanups = [];
  const abortFromParent = () => controller.abort(parentSignal?.reason);
  if (parentSignal?.aborted) abortFromParent();
  else parentSignal?.addEventListener("abort", abortFromParent, { once: true });

  const context = Object.freeze({
    root,
    url: new URL(url, baseUrl),
    signal: controller.signal,
    mode,
    data,
    complete: typeof complete === "function" ? complete : undefined
  });

  let state = "new";
  let mountPromise = null;
  let unmountPromise = null;

  const instance = {
    context,

    mount() {
      if (mountPromise) return mountPromise;
      if (state !== "new") return Promise.resolve(instance);

      state = "mounting";
      mountPromise = (async () => {
        for (const element of scriptList) {
          if (controller.signal.aborted) break;

          let scriptUrl;
          try {
            scriptUrl = resolveScriptUrl(element, baseUrl);
          } catch (error) {
            console.error("[page-runtime] Invalid page-script:", error);
            continue;
          }

          const once = element.hasAttribute("once");
          const onceKey = getOnceKey(scriptUrl);

          try {
            const module = await loadModule(scriptUrl);
            if (controller.signal.aborted) break;

            let cleanup = null;

            if (typeof module.mount === "function") {
              const result = await module.mount(context);

              if (typeof result === "function") {
                cleanup = result;
              } else if (typeof result?.unmount === "function") {
                cleanup = () => result.unmount();
              }
            } else if (mode === "normal" && typeof module.init === "function") {
              // Compatibility bridge for existing pages. Legacy modules remain
              // normal-navigation-only until they implement mount(context).
              if (!(once && executedOnceScripts.has(onceKey))) {
                await module.init();

                if (typeof module.unmount === "function") {
                  cleanup = () => module.unmount();
                }

                if (once) executedOnceScripts.add(onceKey);
              }
            } else if (mode === "virtual") {
              // Legacy page scripts are intentionally ignored for virtual instances.
              continue;
            } else {
              console.warn(
                "[page-runtime] Module has no usable mount(context) export:",
                scriptUrl
              );
            }

            if (cleanup) {
              if (controller.signal.aborted || state === "disposing") {
                await runCleanup(cleanup, scriptUrl);
              } else {
                cleanups.push({ cleanup, url: scriptUrl });
              }
            }

          } catch (error) {
            console.error("[page-runtime] Script execution failed:", scriptUrl, error);
          }
        }

        if (state !== "disposing" && state !== "disposed") {
          state = "mounted";
        }

        return instance;
      })();

      return mountPromise;
    },

    async unmount() {
      if (unmountPromise) return unmountPromise;
      if (state === "disposed") return;

      state = "disposing";
      controller.abort();
      parentSignal?.removeEventListener("abort", abortFromParent);

      unmountPromise = (async () => {
        // Wait for an in-flight mount to settle. Any disposer returned after
        // abort is executed immediately by mount(), before it completes.
        if (mountPromise) {
          try {
            await mountPromise;
          } catch (error) {
            console.error("[page-runtime] Mount shutdown failed:", error);
          }
        }

        for (const entry of cleanups.splice(0).reverse()) {
          await runCleanup(entry.cleanup, entry.url);
        }

        state = "disposed";
      })();

      return unmountPromise;
    },

    get state() {
      return state;
    }
  };

  return instance;
}
