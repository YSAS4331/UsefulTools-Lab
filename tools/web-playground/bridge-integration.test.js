import { createIsolatedServerRuntime } from "./server-runtime.js";
import { validateServerResponseEnvelope } from "./server-runtime.js";
import { createSecureMessageChannel, stopInitMessagePropagation } from "./secure-channel.js";
import { validateClientFetchRequest } from "./bridge-validation.js";

const SESSION_ID = "00000000-0000-4000-8000-000000000099";
const RUN_ID = 73;

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

const withTimeout = (promise, timeoutMs = 10000) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error("Integration test timed out.")), timeoutMs))
]);

export const runBridgeIntegrationTests = async () => {
  const results = [];
  let serverRuntime = null;
  let clientFrame = null;
  let parentSecure = null;
  let clientChannel = null;
  const pendingResults = new Map();
  let nextRequestId = 0;
  let resolveClientReady;
  let resolveClientFrameLoaded;
  const clientReady = new Promise(resolve => { resolveClientReady = resolve; });
  const clientFrameLoaded = new Promise(resolve => { resolveClientFrameLoaded = resolve; });

  const record = (test, passed, details = {}) => {
    results.push({ test, status: passed ? "PASS" : "FAIL", ...details });
    assert(passed, test + " failed.");
  };

  try {
    const initEventTarget = new EventTarget();
    let laterListenerCalled = false;
    initEventTarget.addEventListener("message", event => stopInitMessagePropagation(event), true);
    initEventTarget.addEventListener("message", () => { laterListenerCalled = true; }, true);
    initEventTarget.dispatchEvent(new Event("message"));
    record("Initialization event propagation is stopped", !laterListenerCalled);

    serverRuntime = createIsolatedServerRuntime(document, SESSION_ID);
    await withTimeout(serverRuntime.ready);

    clientFrame = document.createElement("iframe");
    clientFrame.title = "Web Playground client bridge integration test";
    clientFrame.setAttribute("sandbox", "allow-scripts");
    clientFrame.style.cssText = "position:absolute;width:1px;height:1px;opacity:0;pointer-events:none";
    const clientBootstrap = `<!doctype html><meta charset="utf-8"><script>
      (() => {
        const sessionId = ${JSON.stringify(SESSION_ID)};
        const runId = ${RUN_ID};
        let secure = null;
        const handleMessage = async ({ data }) => {
          if (data?.type === "test:request") {
            await secure.send({
              __webPlaygroundFetch: true,
              sessionId,
              runId,
              id: data.id,
              path: data.path,
              url: data.url,
              method: data.method,
              requestHeaders: data.headers || [],
              requestBody: data.body ?? null
            });
            return;
          }
          if (data?.type === "test:response") {
            await secure.send({
              type: "test:result",
              sessionId,
              runId,
              id: data.id,
              status: data.status,
              bodyText: new TextDecoder().decode(data.body || new ArrayBuffer(0))
            });
          }
        };
        const init = event => {
          if (event.source !== parent || event.data?.type !== "playground-client:init" ||
              event.data.sessionId !== sessionId || event.data.runId !== runId ||
              event.ports.length !== 1) return;
          removeEventListener("message", init);
          secure = (${createSecureMessageChannel.toString()})(event.ports[0], {
            sessionId, runId, role: "child",
            onMessage: handleMessage,
            onError: error => parent.postMessage({ type: "test:error", message: String(error) }, "*")
          });
          secure.ready.then(() => secure.send({ type: "test:client-ready", sessionId, runId }));
        };
        addEventListener("message", init);
      })();
    <\/script>`;
    clientFrame.addEventListener("load", () => {
      clientChannel = new MessageChannel();
      parentSecure = createSecureMessageChannel(clientChannel.port1, {
        sessionId: SESSION_ID,
        runId: RUN_ID,
        role: "parent",
        onMessage: async ({ data }) => {
          if (data?.type === "test:client-ready") {
            resolveClientReady(true);
            return;
          }
          if (data?.type === "test:result" && pendingResults.has(data.id)) {
            pendingResults.get(data.id)(data);
            pendingResults.delete(data.id);
            return;
          }
          if (data?.__webPlaygroundFetch !== true) return;

          const validation = validateClientFetchRequest(data, {
            sessionId: SESSION_ID,
            runId: RUN_ID
          });
          if (!validation.ok) {
            await parentSecure.send({
              type: "test:response", sessionId: SESSION_ID, runId: RUN_ID,
              id: data.id, status: 400,
              body: new TextEncoder().encode(JSON.stringify({ error: validation.reason })).buffer
            });
            return;
          }

          const request = validation.value;
          const response = await serverRuntime.execute({
            source: handlerSource,
            url: request.url,
            method: request.method,
            headers: request.requestHeaders,
            body: request.requestBody
          });
          await parentSecure.send({
            type: "test:response",
            sessionId: SESSION_ID,
            runId: RUN_ID,
            id: request.id,
            status: response.status,
            body: await response.arrayBuffer()
          });
        },
        onError: error => console.error("[integration parent secure channel]", error)
      });
      resolveClientFrameLoaded(true);
      clientFrame.contentWindow.postMessage({
        type: "playground-client:init",
        sessionId: SESSION_ID,
        runId: RUN_ID
      }, "*", [clientChannel.port2]);
    }, { once: true });
    clientFrame.srcdoc = clientBootstrap;
    document.body.append(clientFrame);

    await withTimeout(clientFrameLoaded);
    if (!parentSecure) throw new Error("Client frame loaded without initializing the parent secure channel.");
    await withTimeout(parentSecure.ready);
    await withTimeout(clientReady);
    record("Client-to-Parent encrypted handshake", true);
    record("Parent-to-Server encrypted handshake", true);

    const validEnvelope = {
      status: 200,
      statusText: "OK",
      headers: [["content-type", "application/json"]],
      body: new ArrayBuffer(0)
    };
    record(
      "Valid Parent-side response envelope is accepted",
      validateServerResponseEnvelope(validEnvelope).ok
    );
    record(
      "Malformed response header name is rejected",
      validateServerResponseEnvelope({
        ...validEnvelope,
        headers: [["bad header", "value"]]
      }).reason === "invalid-header-name"
    );
    record(
      "CRLF in response header value is rejected",
      validateServerResponseEnvelope({
        ...validEnvelope,
        headers: [["x-test", "safe\r\nInjected: yes"]]
      }).reason === "invalid-header-value"
    );
    record(
      "Oversized response headers are rejected",
      validateServerResponseEnvelope({
        ...validEnvelope,
        headers: [["x-test", "a".repeat(16 * 1024 + 1)]]
      }).reason === "headers-too-large"
    );
    record(
      "Invalid response status text is rejected",
      validateServerResponseEnvelope({
        ...validEnvelope,
        statusText: "OK\r\nInjected"
      }).reason === "invalid-status-text"
    );

    const handlerSource = `
      export default async function handler(request) {
        if (new URL(request.url).pathname === "/api/large") {
          return new Response(new Uint8Array(2 * 1024 * 1024 + 1));
        }
        if (request.method === "POST") {
          const body = await request.json();
          return Response.json({ method: "POST", received: body }, { status: 201 });
        }
        return Response.json({ method: request.method, pathname: new URL(request.url).pathname });
      }
    `;

    const sendClientRequest = async ({ path, url, method, headers = [], body = null }) => {
      const id = ++nextRequestId;
      const result = new Promise(resolve => pendingResults.set(id, resolve));
      await parentSecure.send({
        type: "test:request", sessionId: SESSION_ID, runId: RUN_ID,
        id, path, url, method, headers, body
      });
      return withTimeout(result);
    };

    const getResult = await sendClientRequest({
      path: "/api/items/42",
      url: "https://playground.local/api/items/42",
      method: "GET"
    });
    const getBody = JSON.parse(getResult.bodyText);
    record(
      "Client GET traverses Parent broker and Server runtime",
      getResult.status === 200 && getBody.method === "GET" && getBody.pathname === "/api/items/42",
      { statusCode: getResult.status, body: getBody }
    );

    const postResult = await sendClientRequest({
      path: "/api/items",
      url: "https://playground.local/api/items",
      method: "POST",
      headers: [["content-type", "application/json"]],
      body: new TextEncoder().encode(JSON.stringify({ value: 123 })).buffer
    });
    const postBody = JSON.parse(postResult.bodyText);
    record(
      "Client POST body traverses Parent broker and Server runtime",
      postResult.status === 201 && postBody.method === "POST" && postBody.received?.value === 123,
      { statusCode: postResult.status, body: postBody }
    );

    const largeResult = await sendClientRequest({
      path: "/api/large",
      url: "https://playground.local/api/large",
      method: "GET"
    });
    const largeBody = JSON.parse(largeResult.bodyText);
    record(
      "Server response exceeding 2 MiB is rejected",
      largeResult.status === 500 &&
        largeBody.error === "Server execution failed" &&
        largeBody.message === "Server response exceeds the 2 MiB limit.",
      { statusCode: largeResult.status, body: largeBody }
    );

    return { status: "PASS", passed: results.length, failed: 0, results };
  } catch (error) {
    return {
      status: "FAIL",
      passed: results.filter(item => item.status === "PASS").length,
      failed: 1,
      results,
      error: String(error?.stack || error)
    };
  } finally {
    for (const resolve of pendingResults.values()) resolve({ status: 0, bodyText: "" });
    pendingResults.clear();
    parentSecure?.close();
    clientChannel?.port2.close();
    clientFrame?.remove();
    serverRuntime?.dispose();
  }
};
