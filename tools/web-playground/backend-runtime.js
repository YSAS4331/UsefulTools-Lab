const isPlainObject = value =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const normalizeBasePath = value => {
  if (typeof value !== "string" || !value.startsWith("/") || /[?#\\\\]/.test(value)) {
    throw new TypeError("backend.basePath must be an absolute URL path.");
  }
  const normalized = value.replace(/\\/+$/, "");
  return normalized || "/";
};

const normalizeRoutePath = value => {
  if (typeof value !== "string" || !value.trim() || /[?#\\\\]/.test(value)) {
    throw new TypeError("Route keys must be non-empty URL paths.");
  }
  const path = value.startsWith("/") ? value : "/" + value;
  if (path === "/") return "/";
  const segments = path.slice(1).split("/");
  if (segments.some(segment => !segment || segment === "." || segment === "..")) {
    throw new TypeError(`Invalid route path: ${value}`);
  }
  return "/" + segments.join("/");
};

const validateTarget = value => {
  if (typeof value !== "string" || !value.trim() || value.startsWith("/") ||
      value.includes("\\\\") || value.split("/").some(part =>
        !part || part === "." || part === ".." || part.startsWith("."))) {
    throw new TypeError("Route targets must be project-relative file paths.");
  }
  return value;
};

const normalizePagePath = value => {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError("SSR page route keys must be non-empty paths.");
  }
  if (/^[^/]+\\.html?$/i.test(value)) {
    return value.toLowerCase() === "index.html" || value.toLowerCase() === "index.htm"
      ? "/"
      : normalizeRoutePath("/" + value.replace(/\\.html?$/i, ""));
  }
  return normalizeRoutePath(value);
};

const compileRoute = (pattern, file) => {
  const segments = pattern === "/" ? [] : pattern.slice(1).split("/");
  return {
    pattern,
    file,
    segments,
    specificity: segments.filter(segment => !segment.startsWith(":")).length
  };
};

const matchCompiledRoute = (routes, pathname) => {
  const actual = pathname === "/" ? [] : pathname.replace(/^\\//, "").split("/");
  for (const route of routes) {
    if (route.segments.length !== actual.length) continue;
    const params = Object.create(null);
    let matched = true;
    for (let index = 0; index < route.segments.length; index++) {
      const expected = route.segments[index];
      let decoded;
      try { decoded = decodeURIComponent(actual[index]); }
      catch { matched = false; break; }
      if (expected.startsWith(":")) {
        params[expected.slice(1)] = decoded;
      } else if (expected !== decoded) {
        matched = false;
        break;
      }
    }
    if (matched) return { file: route.file, params };
  }
  return null;
};

export const createBackendRouter = config => {
  if (!isPlainObject(config)) throw new TypeError("playground-config.json must contain a JSON object.");
  const backend = config.backend;
  if (!isPlainObject(backend) || backend.enabled !== true) return null;

  const basePath = normalizeBasePath(backend.basePath ?? "/api");
  const routeConfig = backend.routes ?? {};
  if (!isPlainObject(routeConfig)) {
    throw new TypeError("backend.routes must be an object mapping URL paths to files.");
  }
  const pageConfig = backend.pages ?? {};
  if (!isPlainObject(pageConfig)) {
    throw new TypeError("backend.pages must be an object mapping URL paths to page handlers.");
  }

  const pages = Object.entries(pageConfig)
    .map(([path, target]) => compileRoute(normalizePagePath(path), validateTarget(target)))
    .sort((a, b) => b.specificity - a.specificity || b.segments.length - a.segments.length);

  const envConfig = backend.env ?? {};
  if (!isPlainObject(envConfig)) throw new TypeError("backend.env must be an object.");
  const env = Object.create(null);
  for (const [key, value] of Object.entries(envConfig)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new TypeError(`Invalid environment variable name: ${key}`);
    }
    if (value === null || typeof value === "object") {
      throw new TypeError(`Environment variable "${key}" must be a primitive value.`);
    }
    env[key] = String(value);
  }

  const routes = Object.entries(routeConfig).map(([pattern, target]) =>
    compileRoute(normalizeRoutePath(pattern), validateTarget(target))
  ).sort((a, b) => b.specificity - a.specificity || b.segments.length - a.segments.length);

  return {
    basePath,
    env,
    matchPage(pathname) {
      return matchCompiledRoute(pages, pathname);
    },
    match(pathname) {
      let path = pathname;
      if (basePath !== "/") {
        if (path !== basePath && !path.startsWith(basePath + "/")) return null;
        path = path.slice(basePath.length) || "/";
      }
      return matchCompiledRoute(routes, path);
    },
    contains(pathname) {
      return basePath === "/" || pathname === basePath || pathname.startsWith(basePath + "/");
    }
  };
};
