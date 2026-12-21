const SERVER_FRAME_HTML = `<!doctype html><meta charset="utf-8"><script>
(() => {
  const send = (message, transfer = []) => parent.postMessage(message, "*", transfer);
  addEventListener("message", async event => {
    const data = event.data;
    if (event.source !== parent || data?.type !== "playground-server:execute") return;
    const { id, source, url, method, headers, body, env, params } = data;
    try {
      if (typeof source !== "string" || source.length > 2_000_000) throw new TypeError("Invalid server module source.");
      const moduleUrl = "data:text/javascript;charset=utf-8," + encodeURIComponent(source);
      const module = await import(moduleUrl);
      if (typeof module.default !== "function") throw new TypeError("Server module must default-export handler(request, env, params).");
      const normalizedMethod = String(method || "GET").toUpperCase();
      const request = new Request(url, {
        method: normalizedMethod,
        headers: Array.isArray(headers) ? headers : [],
        body: ["GET", "HEAD"].includes(normalizedMethod) ? undefined : body ?? undefined
      });
      const response = await module.default(
        request,
        Object.freeze(env && typeof env === "object" ? { ...env } : {}),
        Object.freeze(params && typeof params === "object" ? { ...params } : {})
      );
      if (!(response instanceof Response)) throw new TypeError("Server handler must return a Response.");
      const responseBody = await response.arrayBuffer();
      send({
        type: "playground-server:response",
        id,
        status: response.status,
        statusText: response.statusText,
        headers: [...response.headers],
        body: responseBody
      }, [responseBody]);
    } catch (error) {
      const responseBody = new TextEncoder().encode(JSON.stringify({
        error: "Server execution failed",
        message: String(error?.message || error)
      })).buffer;
      send({
        type: "playground-server:response",
        id,
        status: 500,
        statusText: "Internal Server Error",
        headers: [["content-type", "application/json; charset=utf-8"]],
        body: responseBody,
        error: String(error?.stack || error?.message || error)
      }, [responseBody]);
    }
  });
  send({ type: "playground-server:ready" });
})();
<\/script>`;

export const createIsolatedServerRuntime = (ownerDocument = document) => {
  const frame = ownerDocument.createElement("iframe");
  frame.title = "Web Playground isolated server runtime";
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;border:0";
  const pending = new Map();
  let nextId = 0;
  let readyResolve;
  let readyReject;
  let disposed = false;
  const ready = new Promise((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  const onMessage = event => {
    if (event.source !== frame.contentWindow) return;
    const data = event.data;
    if (data?.type === "playground-server:ready") {
      readyResolve();
      return;
    }
    if (data?.type !== "playground-server:response" || !Number.isSafeInteger(data.id)) return;
    const task = pending.get(data.id);
    if (!task) return;
    pending.delete(data.id);
    if (data.error) task.onError?.(data.error);
    const noBodyStatus = [204, 205, 304].includes(data.status);
    task.resolve(new Response(noBodyStatus ? null : data.body ?? null, {
      status: data.status,
      statusText: data.statusText,
      headers: data.headers || []
    }));
  };
  ownerDocument.defaultView.addEventListener("message", onMessage);
  frame.srcdoc = SERVER_FRAME_HTML;
  (ownerDocument.body || ownerDocument.documentElement).append(frame);

  return {
    ready,
    async execute({ source, url, method = "GET", headers = [], body = null, env = {}, params = {}, onError } = {}) {
      if (disposed) throw new Error("Server runtime has been disposed.");
      await ready;
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject, onError });
        const payload = {
          type: "playground-server:execute", id, source, url, method,
          headers, body: body instanceof ArrayBuffer ? body.slice(0) : body,
          env, params
        };
        frame.contentWindow.postMessage(payload, "*");
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      ownerDocument.defaultView.removeEventListener("message", onMessage);
      for (const task of pending.values()) task.reject(new Error("Server runtime disposed."));
      pending.clear();
      frame.remove();
    }
  };
};
