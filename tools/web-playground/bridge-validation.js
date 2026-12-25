const PLAYGROUND_ORIGIN = "https://playground.local";
const ALLOWED_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const MAX_PATH_LENGTH = 4096;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_HEADER_COUNT = 100;
const MAX_HEADER_VALUE_LENGTH = 8192;
const MAX_HEADER_BYTES = 64 * 1024;
const encoder = new TextEncoder();
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const FORBIDDEN_HEADERS = new Set([
  "connection", "content-length", "cookie", "host", "keep-alive",
  "proxy-authenticate", "proxy-authorization", "set-cookie",
  "te", "trailer", "transfer-encoding", "upgrade"
]);

const reject = reason => ({ ok: false, reason });

const validatePathSegments = pathname => {
  if (typeof pathname !== "string" || pathname.length > MAX_PATH_LENGTH ||
      /[\\\u0000-\u001f\u007f]/.test(pathname) ||
      /%(?:2f|5c)/i.test(pathname)) return false;
  try {
    return pathname.split("/").every(segment => {
      let decoded = segment;
      for (let depth = 0; depth < 8; depth++) {
        if (decoded === "." || decoded === ".." ||
            /[\\/\u0000-\u001f\u007f]/.test(decoded)) return false;
        if (!/%[0-9a-f]{2}/i.test(decoded)) return true;
        const next = decodeURIComponent(decoded);
        if (next === decoded) return true;
        decoded = next;
      }
      return !/%[0-9a-f]{2}/i.test(decoded) &&
        decoded !== "." && decoded !== ".." &&
        !/[\\/\u0000-\u001f\u007f]/.test(decoded);
    });
  } catch {
    return false;
  }
};

export const validateClientFetchRequest = (data, { sessionId, runId } = {}) => {
  if (!data || typeof data !== "object" || Array.isArray(data)) return reject("invalid-envelope");
  if (data.__webPlaygroundFetch !== true || data.sessionId !== sessionId || data.runId !== runId) {
    return reject("invalid-session");
  }
  if (!Number.isSafeInteger(data.id) || data.id < 1) return reject("invalid-id");
  if (typeof data.method !== "string" || !ALLOWED_METHODS.has(data.method)) return reject("invalid-method");
  if (typeof data.path !== "string" || data.path.length < 1 || data.path.length > MAX_PATH_LENGTH) {
    return reject("invalid-path");
  }
  if (typeof data.url !== "string" || data.url.length > MAX_PATH_LENGTH + 128) return reject("invalid-url");

  let parsedUrl;
  let isNamedRoot = false;
  try {
    if (/^vfs:\/\//i.test(data.path)) {
      isNamedRoot = true;
      parsedUrl = new URL(data.path);
      if (parsedUrl.protocol !== "vfs:" || !parsedUrl.hostname ||
          parsedUrl.username || parsedUrl.password || parsedUrl.port || parsedUrl.hash ||
          data.url !== data.path || !validatePathSegments(parsedUrl.pathname)) {
        return reject("invalid-vfs-url");
      }
    } else {
      if (!data.path.startsWith("/") || data.path.startsWith("//")) return reject("invalid-path");
      parsedUrl = new URL(data.url);
      if (parsedUrl.origin !== PLAYGROUND_ORIGIN || parsedUrl.username || parsedUrl.password ||
          parsedUrl.pathname + parsedUrl.search !== data.path ||
          !validatePathSegments(parsedUrl.pathname)) return reject("invalid-url");
    }
  } catch {
    return reject("invalid-url");
  }

  if (isNamedRoot && !["GET", "HEAD"].includes(data.method)) return reject("named-root-method-blocked");
  if (["GET", "HEAD"].includes(data.method) && data.requestBody != null) return reject("body-not-allowed");
  if (data.requestBody != null &&
      (!(data.requestBody instanceof ArrayBuffer) || data.requestBody.byteLength > MAX_BODY_BYTES)) {
    return reject("invalid-or-oversized-body");
  }

  if (!Array.isArray(data.requestHeaders) || data.requestHeaders.length > MAX_HEADER_COUNT) {
    return reject("invalid-headers");
  }
  let headerBytes = 0;
  const requestHeaders = [];
  for (const pair of data.requestHeaders) {
    if (!Array.isArray(pair) || pair.length !== 2 ||
        typeof pair[0] !== "string" || typeof pair[1] !== "string") return reject("invalid-header-entry");
    const name = pair[0];
    const value = pair[1];
    const lowerName = name.toLowerCase();
    if (!HEADER_NAME_PATTERN.test(name) || FORBIDDEN_HEADERS.has(lowerName) ||
        lowerName.startsWith("proxy-") || lowerName.startsWith("sec-") ||
        value.length > MAX_HEADER_VALUE_LENGTH || /[\u0000-\u0008\u000A-\u001F\u007F]/.test(value)) {
      return reject("invalid-header-value");
    }
    headerBytes += encoder.encode(name).byteLength + encoder.encode(value).byteLength;
    if (headerBytes > MAX_HEADER_BYTES) return reject("headers-too-large");
    requestHeaders.push([name, value]);
  }

  return {
    ok: true,
    value: {
      id: data.id,
      path: data.path,
      url: data.url,
      method: data.method,
      requestHeaders,
      requestBody: data.requestBody ?? null,
      isNamedRoot
    }
  };
};
