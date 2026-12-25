import { validateClientFetchRequest } from "./bridge-validation.js";

const SESSION_ID = "00000000-0000-4000-8000-000000000001";
const RUN_ID = 12;
const makeRequest = overrides => ({
  __webPlaygroundFetch: true,
  sessionId: SESSION_ID,
  runId: RUN_ID,
  id: 1,
  path: "/api/health",
  url: "https://playground.local/api/health",
  method: "GET",
  requestHeaders: [],
  requestBody: null,
  ...overrides
});

const cases = [
  ["Valid GET accepted", makeRequest(), true],
  ["Valid POST accepted", makeRequest({
    path: "/api/submit",
    url: "https://playground.local/api/submit",
    method: "POST",
    requestHeaders: [["content-type", "application/json"]],
    requestBody: new TextEncoder().encode("{}").buffer
  }), true],
  ["Wrong session rejected", makeRequest({ sessionId: "other-session" }), false],
  ["Wrong run rejected", makeRequest({ runId: RUN_ID + 1 }), false],
  ["Invalid request ID rejected", makeRequest({ id: 0 }), false],
  ["Unsupported method rejected", makeRequest({ method: "TRACE" }), false],
  ["Cross-origin URL rejected", makeRequest({ url: "https://example.com/api/health" }), false],
  ["URL/path mismatch rejected", makeRequest({ path: "/api/other" }), false],
  ["Encoded traversal rejected", makeRequest({
    path: "/%2e%2e/api/health",
    url: "https://playground.local/%2e%2e/api/health"
  }), false],
  ["Encoded slash rejected", makeRequest({
    path: "/api%2f..%2fhealth",
    url: "https://playground.local/api%2f..%2fhealth"
  }), false],
  ["Double-encoded traversal rejected", makeRequest({
    path: "/%252e%252e/api/health",
    url: "https://playground.local/%252e%252e/api/health"
  }), false],
  ["Triple-encoded slash rejected", makeRequest({
    path: "/api%25252fsecret",
    url: "https://playground.local/api%25252fsecret"
  }), false],
  ["Oversized body rejected", makeRequest({
    method: "POST",
    requestBody: new ArrayBuffer(2 * 1024 * 1024 + 1)
  }), false],
  ["GET body rejected", makeRequest({ requestBody: new ArrayBuffer(1) }), false],
  ["Malformed header rejected", makeRequest({ requestHeaders: [["bad header", "x"]] }), false],
  ["CRLF header rejected", makeRequest({ requestHeaders: [["x-test", "ok\r\nInjected: yes"]] }), false],
  ["Control character in header rejected", makeRequest({ requestHeaders: [["x-test", "safe\u0001value"]] }), false],
  ["UTF-8 oversized headers rejected", makeRequest({ requestHeaders: Array.from({ length: 3 }, (_, index) => ["x-test-" + index, "あ".repeat(8000)]) }), false],
  ["Forbidden host header rejected", makeRequest({ requestHeaders: [["host", "example.com"]] }), false],
  ["Too many headers rejected", makeRequest({
    requestHeaders: Array.from({ length: 101 }, (_, index) => ["x-test-" + index, "x"])
  }), false],
  ["Named-root GET accepted", makeRequest({
    path: "vfs://assets/logo.svg",
    url: "vfs://assets/logo.svg"
  }), true],
  ["Named-root POST rejected", makeRequest({
    path: "vfs://assets/logo.svg",
    url: "vfs://assets/logo.svg",
    method: "POST",
    requestBody: new ArrayBuffer(0)
  }), false]
];

export const runBridgeValidationTests = () => {
  const results = cases.map(([test, request, expected]) => {
    const result = validateClientFetchRequest(request, { sessionId: SESSION_ID, runId: RUN_ID });
    const passed = result.ok === expected;
    return {
      test,
      status: passed ? "PASS" : "FAIL",
      ...(passed ? {} : { expected, actual: result })
    };
  });
  const mixedInvalid = validateClientFetchRequest(
    makeRequest({
      sessionId: "wrong-session",
      runId: RUN_ID + 1,
      method: "TRACE",
      path: "/%252e%252e/private",
      url: "https://example.com/%252e%252e/private"
    }),
    { sessionId: SESSION_ID, runId: RUN_ID }
  );
  results.push({
    test: "Multiple invalid conditions rejected",
    status: mixedInvalid.ok === false ? "PASS" : "FAIL",
    ...(mixedInvalid.ok === false ? {} : { actual: mixedInvalid })
  });

  const invalidThenValid = [
    validateClientFetchRequest(makeRequest({ path: "/%252e%252e/secret" }), {
      sessionId: SESSION_ID, runId: RUN_ID
    }),
    validateClientFetchRequest(makeRequest({ id: 2, path: "/api/health", url: "https://playground.local/api/health" }), {
      sessionId: SESSION_ID, runId: RUN_ID
    })
  ];
  results.push({
    test: "Valid request accepted after rejected invalid request",
    status: invalidThenValid[0].ok === false && invalidThenValid[1].ok === true ? "PASS" : "FAIL",
    ...(invalidThenValid[0].ok === false && invalidThenValid[1].ok === true ? {} : {
      invalidResult: invalidThenValid[0], validResult: invalidThenValid[1]
    })
  });

  const passed = results.filter(result => result.status === "PASS").length;
  return {
    status: passed === results.length ? "PASS" : "FAIL",
    passed,
    failed: results.length - passed,
    results
  };
};
