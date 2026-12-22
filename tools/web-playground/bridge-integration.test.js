import { createIsolatedServerRuntime } from "./server-runtime.js";

const SESSION_ID = "00000000-0000-4000-8000-000000000099";

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

const withTimeout = (promise, timeoutMs = 8000) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error("Integration test timed out.")), timeoutMs))
]);

export const runBridgeIntegrationTests = async () => {
  const results = [];
  let runtime = null;

  const record = (test, passed, details = {}) => {
    results.push({ test, status: passed ? "PASS" : "FAIL", ...details });
    assert(passed, test + " failed.");
  };

  try {
    runtime = createIsolatedServerRuntime(document, SESSION_ID);
    await withTimeout(runtime.ready);
    record("Parent-to-Server encrypted handshake", true);

    const handlerSource = `
      export default async function handler(request, env, params) {
        const url = new URL(request.url);
        if (request.method === "GET") {
          return Response.json({
            method: request.method,
            pathname: url.pathname,
            token: env.TEST_TOKEN,
            routeId: params.id ?? null
          });
        }
        const body = await request.json();
        return Response.json({ method: request.method, received: body }, { status: 201 });
      }
    `;

    const getResponse = await withTimeout(runtime.execute({
      source: handlerSource,
      url: "https://playground.local/api/items/42",
      method: "GET",
      env: { TEST_TOKEN: "integration-ok" },
      params: { id: "42" }
    }));
    const getBody = await getResponse.json();
    record(
      "Encrypted GET executes handler and returns response",
      getResponse.status === 200 &&
        getBody.method === "GET" &&
        getBody.pathname === "/api/items/42" &&
        getBody.token === "integration-ok" &&
        getBody.routeId === "42",
      { statusCode: getResponse.status, body: getBody }
    );

    const postResponse = await withTimeout(runtime.execute({
      source: handlerSource,
      url: "https://playground.local/api/items",
      method: "POST",
      headers: [["content-type", "application/json"]],
      body: new TextEncoder().encode(JSON.stringify({ value: 123 })).buffer
    }));
    const postBody = await postResponse.json();
    record(
      "Encrypted POST forwards request body and status",
      postResponse.status === 201 &&
        postBody.method === "POST" &&
        postBody.received?.value === 123,
      { statusCode: postResponse.status, body: postBody }
    );

    const errorResponse = await withTimeout(runtime.execute({
      source: 'export default async function handler() { throw new Error("expected-test-error"); }',
      url: "https://playground.local/api/error",
      method: "GET"
    }));
    const errorBody = await errorResponse.json();
    record(
      "Server handler exception becomes controlled 500 response",
      errorResponse.status === 500 &&
        errorBody.error === "Server execution failed" &&
        errorBody.message === "expected-test-error",
      { statusCode: errorResponse.status, body: errorBody }
    );

    return {
      status: "PASS",
      passed: results.length,
      failed: 0,
      results
    };
  } catch (error) {
    return {
      status: "FAIL",
      passed: results.filter(item => item.status === "PASS").length,
      failed: 1,
      results,
      error: String(error?.stack || error)
    };
  } finally {
    runtime?.dispose();
  }
};
