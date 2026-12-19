const COMPONENTS = Object.freeze({
  "icon-button": "/tools/components/icon-button.js",
  "tool-input": "/tools/components/tool-input.js",
  "tool-select": "/tools/components/tool-select.js",
  "tool-textarea": "/tools/components/tool-textarea.js",
  "tool-panel": "/tools/components/tool-panel.js",
  "tool-tabs": "/tools/components/tool-tabs.js",
  "tool-toolbar": "/tools/components/tool-toolbar.js",
  "tool-status": "/tools/components/tool-status.js",
  "tool-tooltip": "/tools/components/tool-tooltip.js"
});

const moduleCache = new Map();
let activeComponents = new Set();

const loadComponent = (name) => {
  if (!Object.hasOwn(COMPONENTS, name)) {
    return Promise.reject(new Error(`Unknown tool component: ${name}`));
  }

  if (!moduleCache.has(name)) {
    const promise = import(COMPONENTS[name]).catch((error) => {
      moduleCache.delete(name);
      throw error;
    });
    moduleCache.set(name, promise);
  }

  return moduleCache.get(name);
};

/**
 * Load only newly requested tool components.
 * Custom Elements cannot be unregistered, so removed names leave the active
 * page set but their already-defined browser registrations remain available.
 */
export async function loadToolComponents(requested = []) {
  if (!Array.isArray(requested)) {
    throw new TypeError('"components" in tool settings must be an array.');
  }

  const next = [...new Set(requested)];
  if (next.some((name) => typeof name !== "string")) {
    throw new TypeError('Every tool component name must be a string.');
  }

  const added = next.filter((name) => !activeComponents.has(name));
  const removed = [...activeComponents].filter((name) => !next.includes(name));

  await Promise.all(next.map(loadComponent));
  activeComponents = new Set(next);

  return {
    active: [...activeComponents],
    added,
    removed
  };
}
