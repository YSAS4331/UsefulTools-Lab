import { createSecureMessageChannel, stopInitMessagePropagation } from "./secure-channel.js";

const SERVER_FRAME_HTML = `<!doctype html><meta charset="utf-8"><script>
(() => {
  const stopInitPropagation = (${stopInitMessagePropagation.toString()});
  const nativeMessagePortPrototype = MessagePort.prototype;
  const serverPortApi = Object.freeze({
    addEventListener: nativeMessagePortPrototype.addEventListener,
    removeEventListener: nativeMessagePortPrototype.removeEventListener,
    postMessage: nativeMessagePortPrototype.postMessage,
    start: nativeMessagePortPrototype.start,
    close: nativeMessagePortPrototype.close
  });
  let port = null;
  let secure = null;
  let sessionId = null;
  const pending = new Set();
  const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
  const readBoundedResponseBody = async response => {
    if (!response.body) return new ArrayBuffer(0);
    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_RESPONSE_BYTES) {
          await reader.cancel("Server response exceeds the 2 MiB limit.");
          throw new RangeError("Server response exceeds the 2 MiB limit.");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const output = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return output.buffer;
  };
  console.info("[server runtime] bootstrap executed");
  const send = message => {
    if (!secure || !sessionId) return;
    secure.send({ ...message, sessionId }).catch(error => console.error("[server secure channel]", error));
  };

  const handleServerInit = event => {
    const data = event.data;
    console.info("[server runtime] message received", {
      type: data?.type,
      hasSessionId: typeof data?.sessionId === "string",
      ports: event.ports.length,
      fromParent: event.source === parent
    });
    if (port || event.source !== parent ||
        data?.type !== "playground-server:init" ||
        typeof data.sessionId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.sessionId) ||
        event.ports.length !== 1 ||
        !event.ports[0]) return;

    stopInitPropagation(event);
    sessionId = data.sessionId;
    port = event.ports[0];
    removeEventListener("message", handleServerInit, true);
    secure = (${createSecureMessageChannel.toString()})(port, {
      sessionId, runId: 0, role: "child", portApi: serverPortApi,
      onMessage: async messageEvent => {
      const request = messageEvent.data;
      if (request?.type !== "playground-server:execute" ||
          request.sessionId !== sessionId ||
          !Number.isSafeInteger(request.id) || pending.has(request.id)) return;
      pending.add(request.id);
      const { id, source, url, method, headers, body, env, params } = request;
      try {
        if (typeof source !== "string" || source.length > 2_000_000) throw new TypeError("Invalid server module source.");
        const moduleUrl = "data:text/javascript;charset=utf-8," + encodeURIComponent(source);
        const module = await import(moduleUrl);
        if (typeof module.default !== "function") throw new TypeError("Server module must default-export handler(request, env, params).");
        const normalizedMethod = String(method || "GET").toUpperCase();
        const serverRequest = new Request(url, {
          method: normalizedMethod,
          headers: Array.isArray(headers) ? headers : [],
          body: ["GET", "HEAD"].includes(normalizedMethod) ? undefined : body ?? undefined
        });
        const response = await module.default(
          serverRequest,
          Object.freeze(env && typeof env === "object" ? { ...env } : {}),
          Object.freeze(params && typeof params === "object" ? { ...params } : {})
        );
        if (!(response instanceof Response)) throw new TypeError("Server handler must return a Response.");
        const responseBody = await readBoundedResponseBody(response);
        send({
          type: "playground-server:response",
          id,
          status: response.status,
          statusText: response.statusText,
          headers: [...response.headers],
          body: responseBody
        });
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
        });
      } finally {
        pending.delete(id);
      }
      }
    });
    secure.ready.then(() => send({ type: "playground-server:ready" })).catch(error => console.error("[server secure handshake]", error));
  };
  addEventListener("message", handleServerInit, true);
})();
<\/script>`;

const hasForbiddenControlCharacters = value => {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x08 || (code >= 0x0A && code <= 0x1F) || code === 0x7F) {
      return true;
    }
  }
  return false;
};

export const validateServerResponseEnvelope = data => {
  const fail = reason => ({ ok: false, reason });
  if (!data || typeof data !== "object") return fail("invalid-envelope");
  if (!Number.isInteger(data.status) || data.status < 200 || data.status > 599) {
    return fail("invalid-status");
  }
  if (!(data.body instanceof ArrayBuffer) || data.body.byteLength > 2 * 1024 * 1024) {
    return fail("invalid-body");
  }
  if (typeof data.statusText !== "string" || data.statusText.length > 128 ||
      hasForbiddenControlCharacters(data.statusText)) {
    return fail("invalid-status-text");
  }
  if (!Array.isArray(data.headers) || data.headers.length > 100) {
    return fail("invalid-headers");
  }

  const encoder = new TextEncoder();
  let headerBytes = 0;
  for (const entry of data.headers) {
    if (!Array.isArray(entry) || entry.length !== 2 ||
        typeof entry[0] !== "string" || typeof entry[1] !== "string") {
      return fail("invalid-header-entry");
    }
    const [name, value] = entry;
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
      return fail("invalid-header-name");
    }
    if (hasForbiddenControlCharacters(value)) {
      return fail("invalid-header-value");
    }
    headerBytes += encoder.encode(name).byteLength + encoder.encode(value).byteLength;
    if (headerBytes > 16 * 1024) return fail("headers-too-large");
  }
  return { ok: true };
};

export const createIsolatedServerRuntime = (ownerDocument = document, sessionId = crypto.randomUUID()) => {
  if (typeof sessionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
    throw new TypeError("A valid session UUID is required.");
  }
  const frame = ownerDocument.createElement("iframe");
  frame.title = "Web Playground isolated server runtime";
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;border:0";
  const pending = new Map();
  const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
  let nextId = 0;
  let readyResolve;
  let readyReject;
  let disposed = false;
  let channel = null;
  let secure = null;
  const ready = new Promise((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  const onPortMessage = event => {
    const data = event.data;
    if (!data || data.sessionId !== sessionId) return;
    if (data.type === "playground-server:ready") {
      console.info("[server secure channel] ready");
      readyResolve();
      return;
    }
    if (data.type !== "playground-server:response" || !Number.isSafeInteger(data.id)) return;
    const task = pending.get(data.id);
    if (!task) return;
    pending.delete(data.id);
    const validation = validateServerResponseEnvelope(data);
    if (!validation.ok) {
      task.reject(new TypeError("Invalid server response envelope: " + validation.reason));
      return;
    }
    if (data.error) task.onError?.(data.error);
    const noBodyStatus = [204, 205, 304].includes(data.status);
    try {
      task.resolve(new Response(noBodyStatus ? null : data.body, {
        status: data.status,
        statusText: data.statusText,
        headers: data.headers
      }));
    } catch (error) {
      task.reject(error);
    }
  };
  const onFrameLoad = () => {
    console.info("[server runtime] iframe loaded");
    if (disposed || channel) return;
    channel = new MessageChannel();
    secure = createSecureMessageChannel(channel.port1, {
      sessionId, runId: 0, role: "parent", onMessage: onPortMessage,
      onError: error => console.error("[server secure channel]", error)
    });
    secure.ready.catch(readyReject);
    console.info("[server runtime] init posted", {
      hasSessionId: Boolean(sessionId),
      transferredPorts: 1
    });
    frame.contentWindow.postMessage({
      type: "playground-server:init",
      sessionId
    }, "*", [channel.port2]);
  };
  frame.addEventListener("load", onFrameLoad);
  frame.srcdoc = SERVER_FRAME_HTML;
  (ownerDocument.body || ownerDocument.documentElement).append(frame);

  return {
    ready,
    sessionId,
    async execute({ source, url, method = "GET", headers = [], body = null, env = {}, params = {}, onError } = {}) {
      if (disposed) throw new Error("Server runtime has been disposed.");
      await ready;
      if (disposed || !channel) throw new Error("Server runtime is not connected.");
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject, onError });
        const payload = {
          type: "playground-server:execute", sessionId, id, source, url, method,
          headers, body: body instanceof ArrayBuffer ? body.slice(0) : body,
          env, params
        };
        secure.ready.then(() => secure.send(payload)).catch(reject);
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      frame.removeEventListener("load", onFrameLoad);
      secure?.close();
      channel = null;
      for (const task of pending.values()) task.reject(new Error("Server runtime disposed."));
      pending.clear();
      frame.remove();
    }
  };
};
