import { initEditors, loadEditor2, loadEditor2Modules } from "/assets/scripts/editor2.js";
import { createBackendRouter } from "./backend-runtime.js";
import { createIsolatedServerRuntime } from "./server-runtime.js";
import { createSecureMessageChannel, stopInitMessagePropagation } from "./secure-channel.js";
import { validateClientFetchRequest } from "./bridge-validation.js";
import { enableModuleCompletionContext } from "./module-completion.js";
import { loadToolComponents } from "/tools/components/loader.js";
import { VFS } from "https://cdn.jsdelivr.net/gh/YSAS4331/VFS@1.0.0/vfs.min.js";

const $ = (selector, root = document) => root.querySelector(selector);
let cleanup = null;

const DEFAULT_FILES = {
  "index.html": {
    lang: "html",
    content: "<main class=\"app\">\n  <h1>Hello, Playground!</h1>\n  <p>HTML・CSS・JavaScriptを自由に追加して試してみよう。</p>\n</main>"
  }
};

const isValidProjectPath = value => typeof value === "string" && value.length > 0 && !value.startsWith("/") && !value.includes("\\") && !/[\u0000-\u001f\u007f]/.test(value) && value.split("/").every(part => part && part !== "." && part !== ".." && !/[<>:"|?*]/.test(part) && !part.startsWith("."));

const getEditorLanguage = name => {
  const extension = String(name).split(".").pop().toLowerCase();
  return ({
    html: "html", htm: "html",
    js: "javascript", mjs: "javascript", njs: "javascript",
    css: "css",
    json: "json", snippets: "json"
  })[extension] || "plain";
};

const pathNormalize = (value, from = "") => {
  const parts = from ? from.split("/").slice(0, -1) : [];
  for (const part of value.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) throw new Error(`Import path escapes project root: ${value}`);
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join("/");
};

const resolveVfsUrl = (raw, { root = "", from = "index.html" } = {}) => {
  const value = String(raw ?? "").trim();
  if (!value || /^(?:data:|blob:|https?:|mailto:|tel:|javascript:|#|\/\/)/i.test(value)) return null;
  try {
    if (/^vfs:\/\//i.test(value)) {
      const url = new URL(value);
      if (url.protocol !== "vfs:" || !url.hostname || url.username || url.password || url.port) return null;
      const path = pathNormalize(decodeURIComponent(url.pathname).replace(/^\/+/, ""), "index.html");
      return { root: url.hostname, path, search: url.search, hash: url.hash };
    }
    if (/^[a-z][a-z\d+.-]*:/i.test(value)) return null;
    const url = new URL(value, "https://playground.local/" + from);
    if (url.origin !== "https://playground.local" || url.username || url.password) return null;
    const pathname = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const path = pathNormalize(pathname, "index.html");
    return { root, path, search: url.search, hash: url.hash };
  } catch {
    return null;
  }
};

const toDataUrl = (content, mime) =>
  `data:${mime};charset=utf-8,${encodeURIComponent(content)}`;

const collectImportNodes = (value, output = [], visited = new Set()) => {
  if (!value || typeof value !== "object" || visited.has(value)) return output;
  visited.add(value);
  if (Array.isArray(value)) {
    for (const item of value) collectImportNodes(item, output, visited);
    return output;
  }
  if (["ImportDeclaration", "ExportNamedDeclaration", "ExportAllDeclaration"].includes(value.type) &&
      value.source && Number.isInteger(value.source.start) && Number.isInteger(value.source.end)) {
    output.push(value.source);
  } else if (value.type === "ImportExpression" && value.source?.type === "Literal" &&
      Number.isInteger(value.source.start) && Number.isInteger(value.source.end)) {
    output.push(value.source);
  }
  for (const [key, child] of Object.entries(value)) {
    if (["parent", "scope", "analysis"].includes(key)) continue;
    if (child && typeof child === "object") collectImportNodes(child, output, visited);
  }
  return output;
};

const createProjectRuntime = async (filesByRoot, analyzeSource, entries = [], activeRoot = "") => {
  const moduleContents = new Map();
  const parseErrors = [];
  const pending = [...entries];
  const visited = new Set();
  const moduleKey = (root, path) => `__playground__/${root || "root"}/${path}`;
  while (pending.length) {
    const entry = pending.shift();
    const root = entry.root || "";
    const name = entry.path;
    const key = moduleKey(root, name);
    if (visited.has(key)) continue;
    visited.add(key);
    const file = filesByRoot.get(root)?.[name];
    if (!file || !/\.(?:m?js)$/i.test(name)) continue;
    const source = file.content ?? "";
    const parsed = await analyzeSource(source, "javascript", "module");
    if (parsed.diagnostics?.length) parseErrors.push(...parsed.diagnostics.map(item => `${root ? root + "/" : ""}${name}: ${item.message}`));
    const nodes = collectImportNodes(parsed.ast);
    const replacements = [];
    for (const node of nodes) {
      const raw = node.value;
      if (typeof raw !== "string" ||
          (!raw.startsWith("./") && !raw.startsWith("../") && !raw.startsWith("/") && !/^vfs:\/\//i.test(raw))) continue;
      const resolved = resolveVfsUrl(raw, { root, from: name });
      if (!resolved) continue;
      const target = resolved.path;
      const targetFile = filesByRoot.get(resolved.root)?.[target];
      if (!targetFile) {
        parseErrors.push(`${root ? root + "/" : ""}${name}: module not found: ${raw}`);
        continue;
      }
      if (!/\.(?:m?js)$/i.test(target)) {
        parseErrors.push(`${root ? root + "/" : ""}${name}: JavaScript module以外はimportできません: ${raw}`);
        continue;
      }
      const alias = moduleKey(resolved.root, target);
      pending.push({ root: resolved.root, path: target });
      replacements.push({ start: node.start, end: node.end, value: JSON.stringify(alias) });
    }
    let transformed = source;
    for (const item of replacements.sort((x, y) => y.start - x.start)) {
      transformed = transformed.slice(0, item.start) + item.value + transformed.slice(item.end);
    }
    moduleContents.set(key, transformed);
  }
  const importMap = { imports: {} };
  for (const [alias, content] of moduleContents) {
    importMap.imports[alias] = toDataUrl(content, "text/javascript");
  }
  return { importMap, parseErrors };
};

const readScriptEntries = html => {
  const entries = [];
  const pattern = /<script\b([^>]*)>(?:[\s\S]*?<\/script\s*>|)/gi;
  for (const match of html.matchAll(pattern)) {
    const attributes = match[1];
    const src = attributes.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!src) continue;
    const type = attributes.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    entries.push({
      raw: src[1] ?? src[2] ?? src[3],
      module: (type?.[1] ?? type?.[2] ?? type?.[3] ?? "").toLowerCase() === "module",
      start: match.index,
      end: match.index + match[0].length
    });
  }
  return entries;
};

const readStyleEntries = html => {
  const entries = [];
  const pattern = /<link\b([^>]*)>/gi;
  for (const match of html.matchAll(pattern)) {
    const attributes = match[1];
    const rel = attributes.match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!(rel?.[1] ?? rel?.[2] ?? rel?.[3] ?? "").toLowerCase().split(/\s+/).includes("stylesheet")) continue;
    const href = attributes.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!href) continue;
    entries.push({
      raw: href[1] ?? href[2] ?? href[3],
      start: match.index,
      end: match.index + match[0].length
    });
  }
  return entries;
};


const collectAstNodes = (root, predicate) => {
  const output = [];
  const visited = new Set();
  const visit = value => {
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (typeof value.type === "string" && predicate(value)) output.push(value);
    for (const [key, child] of Object.entries(value)) {
      if (["parent", "scope", "analysis"].includes(key)) continue;
      if (child && typeof child === "object") visit(child);
    }
  };
  visit(root);
  return output;
};



const init = async (context = {}) => {
  await cleanup?.();
  const pageRoot = context?.root || document;
  const root = $("#tool.web-playground", pageRoot);
  if (!root) return;
  const controller = new AbortController();
  const { signal } = controller;
  const restrictedMode = context?.data?.restricted === true;
  const initialFiles = context?.data?.initialFiles && typeof context.data.initialFiles === "object" ? context.data.initialFiles : DEFAULT_FILES;
  const initialFolders = [];
  const fs = new VFS();
  await fs.ready;
  const files = new Map();
  const folderPaths = new Set(initialFolders);
  let activeRoot = "";
  const projects = new Map();
  const vfsPath = name => [activeRoot, name].filter(Boolean).join("/");
  const ensureVfsDirectory = async (path, rootName = activeRoot) => {
    let current = rootName ? "/" + rootName : "";
    let relative = "";
    for (const part of path.split("/").filter(Boolean)) {
      current += "/" + part;
      relative = relative ? relative + "/" + part : part;
      if (rootName === activeRoot) folderPaths.add(relative);
      if (!(await fs.exists(current))) await fs.mkdir(current);
    }
  };
  for (const folder of initialFolders) await ensureVfsDirectory(folder);
  for (const [name, file] of Object.entries(initialFiles)) {
    if (!isValidProjectPath(name)) continue;
    const directory = name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : "";
    if (directory) await ensureVfsDirectory(directory);
    await fs.writeTextFile("/" + name, file.content);
    files.set(name, { ...file });
  }
  let fsWriteQueue = Promise.resolve();
  const writeVfsFile = (name, content) => {
    fsWriteQueue = fsWriteQueue.catch(() => {}).then(async () => {
      const directory = name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : "";
      if (directory) await ensureVfsDirectory(directory);
      await fs.writeTextFile("/" + vfsPath(name), content);
    });
    return fsWriteQueue;
  };
  const readVfsFile = async name => fs.readTextFile("/" + vfsPath(name));
  const readProjectSnapshot = async () => {
    await fsWriteQueue;
    const snapshot = Object.create(null);
    for (const [name, metadata] of files) {
      if (metadata.binary) continue;
      const content = await readVfsFile(name);
      metadata.content = content;
      snapshot[name] = { lang: metadata.lang, content };
    }
    return snapshot;
  };
  const host = $("#editor-host", root);
  if (restrictedMode) {
    for (const selector of ["#add-project-root", "#add-folder", "#upload-files", "#download-project"]) {
      const control = $(selector, root);
      if (control) control.hidden = true;
    }
    const uploadInput = $("#upload-file-input", root);
    if (uploadInput) uploadInput.disabled = true;
    const projectLabel = $(".playground-project-label", root);
    if (projectLabel) projectLabel.hidden = true;

    const addFileButton = $("#add-file", root);
    const workspace = $(".playground-workspace", root);
    if (addFileButton && workspace) {
      workspace.style.position = "relative";
      addFileButton.classList.add("snippet-add-file");
      addFileButton.innerHTML = '<i data-lucide="file-plus-2" aria-hidden="true"></i><span>ファイルを追加</span>';
      workspace.append(addFileButton);
      Object.assign(addFileButton.style, {
        position: "absolute", right: "1em", bottom: "1em", zIndex: "5",
        minHeight: "2.5em", padding: ".55em .85em", borderRadius: "999px",
        background: "var(--accent)", color: "#fff", boxShadow: "0 2px 10px #0002"
      });
      const iconStorage = window.spaRouter?.commonStorage;
      iconStorage?.get("createIcons")?.({ icons: iconStorage.get("lucideIcons"), root: addFileButton });
    }
  }
  const svgViewTabs = $("#svg-view-tabs", root);
  const tabs = $("#file-tabs", root);
  const status = $("#project-status", root);
  const activeName = $("#active-file-name", root);
  const projectSelect = $("#project-root-select", root);
  const addProjectRootButton = $("#add-project-root", root);
  const statusMessage = $("#editor-status-message", root);
  const frame = $("#playground-preview", root);
  const consoleOutput = $("#console-output", root);
  const consolePane = $(".console-pane", root);
  const toggleConsoleButton = $("#toggle-console", root);
  let activeFile = Object.keys(initialFiles)[0] || "index.html";
  projects.set("", { files: new Map(files), folders: new Set(folderPaths) });
  let editor = null;
  const editorInstances = new Map();
  let editorCleanup = null;
  let parserTools = null;
  let analysisEditor = null;
  const analyzeSource = async (source, lang, type = "") => {
    if (!analysisEditor?.isConnected) throw new Error("Editor2 analysis editor is not initialized.");
    analysisEditor.lang = lang;
    analysisEditor.type = type;
    analysisEditor.value = source;
    const result = await analysisEditor.analyze();
    if (!result?.ast) throw new Error(`Editor2 could not analyze ${lang} source.`);
    return result;
  };
  let runId = 0;
  let clientChannel = null;
  let clientSecure = null;
  const sessionId = crypto.randomUUID();
  let backendRouter = null;
  const serverRuntime = createIsolatedServerRuntime(document, sessionId);
  let previewBlobUrls = [];
  let imagePreviewUrl = null;
  let svgPreviewUrl = null;
  let svgView = "code";
  let dirty = false;
  let unregisterBeforeLeave = null;
  let previewNeedsVisibleRender = false;

  const setStatus = (message, error = false) => {
    status.textContent = message;
    if (error) status.setAttribute("state", "error");
    else status.removeAttribute("state");
  };
  const setView = (view, renderPreview = true) => {
    root.querySelectorAll(".view-tab").forEach(button => {
      const active = button.dataset.view === view;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
    });
    root.querySelectorAll("[data-panel]").forEach(panel => {
      panel.hidden = panel.dataset.panel !== view;
    });
    if (view === "preview" && previewNeedsVisibleRender) {
      previewNeedsVisibleRender = false;
      if (renderPreview) run();
    }
  };
  const log = (level, values) => {
    const line = document.createElement("div");
    line.className = `console-line ${level}`;
    line.textContent = values.map(value => {
      if (typeof value === "string") return value;
      try { return JSON.stringify(value); } catch { return String(value); }
    }).join(" ");
    consoleOutput.querySelector(".console-empty")?.remove();
    consoleOutput.append(line);
    consoleOutput.scrollTop = consoleOutput.scrollHeight;
  };
  const expandedFolders = new Set([""]);
  const expandFolderPath = path => {
    let current = "";
    for (const part of path.split("/").filter(Boolean)) { current = current ? current + "/" + part : part; expandedFolders.add(current); }
  };
  const renderTabs = () => {
    tabs.replaceChildren();
    const tree = { folders: new Map(), files: [], path: "" };
    const makeFolder = (parent, name, path) => {
      if (!parent.folders.has(name)) parent.folders.set(name, { folders: new Map(), files: [], path });
      return parent.folders.get(name);
    };
    for (const folder of folderPaths) {
      let node = tree;
      let path = "";
      for (const part of folder.split("/").filter(Boolean)) {
        path = path ? path + "/" + part : part;
        node = makeFolder(node, part, path);
      }
    }
    for (const name of files.keys()) {
      const parts = name.split("/");
      let node = tree;
      let path = "";
      for (const part of parts.slice(0, -1)) {
        path = path ? path + "/" + part : part;
        node = makeFolder(node, part, path);
      }
      node.files.push({ name, label: parts.at(-1) });
    }
    const createItemRow = (path, type, className) => {
      const row = document.createElement("div");
      row.className = "file-tree-row";
      row.dataset.treePath = path;
      row.dataset.treeType = type;
      row.draggable = !restrictedMode;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "file-tree-item " + className;
      button.setAttribute("role", "treeitem");
      button.title = path;
      button.dataset.treePath = path;
      button.dataset.treeType = type;
      const menuHost = document.createElement("ui-menu");
      menuHost.className = "file-tree-menu";
      const menuButton = document.createElement("button");
      menuButton.slot = "trigger";
      menuButton.type = "button";
      menuButton.className = "file-tree-menu-button";
      menuButton.title = "ファイル操作";
      menuButton.setAttribute("aria-label", path + " の操作");
      menuButton.innerHTML = '<i data-lucide="ellipsis"></i>';
      const menu = document.createElement("div");
      menu.slot = "menu";
      menu.className = "file-tree-menu-items";
      const addAction = (label, action, icon) => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "file-tree-menu-item";
        item.setAttribute("role", "menuitem");
        item.dataset.fileAction = action;
        item.innerHTML = '<i data-lucide="' + icon + '"></i><span></span>';
        item.querySelector("span").textContent = label;
        menu.append(item);
      };
      if (!restrictedMode && type === "folder") {
        addAction("ファイルを追加", "add-file-here", "file-plus-2");
        addAction("フォルダを追加", "add-folder-here", "folder-plus");
      }
      if (!restrictedMode) addAction("名前を変更", "rename", "pencil");
      addAction("パスをコピー", "copy", "copy");
      if (type === "file") {
        const metadata = files.get(path);
        if (metadata?.mime?.startsWith("image/") || /\.(?:png|apng|jpe?g|gif|webp|avif|bmp|svg|ico|tiff?)$/i.test(path)) {
          addAction("Image Editorで編集", "edit-image", "image");
        }
        addAction("ダウンロード", "download", "download");
      }
      if (!restrictedMode) addAction("削除", "delete", "trash-2");
      menuHost.append(menuButton, menu);
      menuHost.addEventListener("ui-menu-close", () => {
        menuHost.style.removeProperty("position");
        menuHost.style.removeProperty("left");
        menuHost.style.removeProperty("top");
        menuHost.style.removeProperty("width");
        menuHost.style.removeProperty("height");
        menuHost.style.removeProperty("z-index");
        menu.style.removeProperty("top");
        menu.style.removeProperty("left");
        menu.style.removeProperty("right");
      }, { signal });
      menuButton.addEventListener("click", event => {
        event.stopPropagation();
        tabs.querySelectorAll(".file-tree-menu").forEach(other => {
          if (other !== menuHost) other.close();
        });
      }, { signal });
      const storage = window.spaRouter?.commonStorage;
      storage?.get("createIcons")?.({ icons: storage.get("lucideIcons"), root: menuHost });
      row.append(button, menuHost);
      return { row, button };
    };
    const renderNode = (node, container) => {
      const folders = [...node.folders].sort(([a], [b]) => a.localeCompare(b, "ja"));
      for (const [folder, child] of folders) {
        const group = document.createElement("div");
        group.className = "file-tree-group";
        const { row, button } = createItemRow(child.path, "folder", "file-tree-folder");
        const expanded = expandedFolders.has(child.path);
        button.setAttribute("aria-expanded", String(expanded));
        const chevron = document.createElement("i");
        chevron.setAttribute("data-lucide", expanded ? "chevron-down" : "chevron-right");
        const icon = document.createElement("i");
        icon.setAttribute("data-lucide", expanded ? "folder-open" : "folder");
        const label = document.createElement("span");
        label.textContent = folder;
        button.append(chevron, icon, label);
        button.addEventListener("click", () => {
          expandedFolders.has(child.path) ? expandedFolders.delete(child.path) : expandedFolders.add(child.path);
          renderTabs();
        }, { signal });
        group.append(row);
        if (expanded) {
          const children = document.createElement("div");
          children.className = "file-tree-children";
          children.setAttribute("role", "group");
          renderNode(child, children);
          group.append(children);
        }
        container.append(group);
      }
      for (const file of node.files.sort((a, b) => a.label.localeCompare(b.label, "ja"))) {
        const { row, button } = createItemRow(file.name, "file", "file-tree-file");
        button.setAttribute("aria-selected", String(file.name === activeFile));
        const spacer = document.createElement("span");
        spacer.className = "file-tree-chevron-spacer";
        const extension = file.label.split(".").pop().toLowerCase();
        const languageIcons = {
          html: "file-code", htm: "file-code", css: "palette",
          js: "file-json", mjs: "file-json", json: "braces"
        };
        const icon = document.createElement("i");
        icon.setAttribute("data-lucide", languageIcons[extension] || "file");
        const label = document.createElement("span");
        label.textContent = file.label;
        button.append(spacer, icon, label);
        button.addEventListener("click", () => {
          switchFile(file.name).catch(error => setStatus("ファイルを開けませんでした: " + error.message, true));
        }, { signal });
        container.append(row);
      }
    };
    renderNode(tree, tabs);
    const storage = window.spaRouter?.commonStorage;
    storage?.get("createIcons")?.({ icons: storage.get("lucideIcons"), root: tabs });
  };
  const moveTreeItem = async (source, type, destination) => {
    if (!source || destination === source || destination.startsWith(source + "/")) return false;
    const target = destination ? destination + "/" + source.split("/").pop() : source.split("/").pop();
    if (target === source) return false;
    const conflicts = type === "file"
      ? files.has(target) || folderPaths.has(target)
      : files.has(target) || folderPaths.has(target) || [...files.keys()].some(name => name.startsWith(target + "/"));
    if (conflicts) {
      setStatus("移動先に同じ名前の項目があります", true);
      return false;
    }
    const oldPrefix = source + "/";
    const newFiles = [...files.entries()].filter(([name]) => type === "file" ? name === source : name.startsWith(oldPrefix));
    const newFolders = [...folderPaths].filter(path => type === "folder" ? path === source || path.startsWith(oldPrefix) : false);
    if (type === "file" && !files.has(source)) return false;
    if (type === "folder" && !folderPaths.has(source) && !newFiles.length) return false;
    await fsWriteQueue;
    await fs.rename("/" + vfsPath(source), "/" + vfsPath(target));
    const remap = path => path === source ? target : target + path.slice(source.length);
    for (const [name, metadata] of newFiles) {
      files.delete(name);
      files.set(remap(name), metadata);
      const instance = editorInstances.get(name);
      if (instance) {
        editorInstances.delete(name);
        editorInstances.set(remap(name), instance);
      }
    }
    for (const path of newFolders) folderPaths.delete(path);
    for (const path of newFolders) folderPaths.add(remap(path));
    for (const path of [...expandedFolders]) {
      if (path === source || path.startsWith(oldPrefix)) {
        expandedFolders.delete(path);
        expandedFolders.add(remap(path));
      }
    }
    if (activeFile === source || activeFile.startsWith(oldPrefix)) {
      activeFile = remap(activeFile);
      await switchFile(activeFile);
    } else {
      renderTabs();
    }
    editor?.refreshModuleCompletion?.();
    expandFolderPath(destination);
    setStatus("項目を移動しました");
    return true;
  };
  const saveProjectState = () => {
    projects.set(activeRoot, { files: new Map(files), folders: new Set(folderPaths) });
  };
  const captureWorkspaceState = async () => {
    saveCurrent();
    await fsWriteQueue;
    saveProjectState();
    const roots = [];
    for (const [rootName, project] of projects) {
      const savedFiles = [];
      for (const [name, metadata] of project.files) {
        const fullPath = [rootName, name].filter(Boolean).join("/");
        const copy = { ...metadata };
        const data = metadata.binary
          ? new Uint8Array(await fs.readFile("/" + fullPath))
          : await fs.readTextFile("/" + fullPath);
        if (!metadata.binary) copy.content = data;
        savedFiles.push({ name, metadata: copy, data });
      }
      roots.push({ name: rootName, folders: [...project.folders], files: savedFiles });
    }
    return { activeRoot, activeFile, roots };
  };
  const restoreWorkspaceState = async state => {
    if (!state?.roots?.length) return false;
    projects.clear();
    for (const project of state.roots) {
      const rootName = project.name || "";
      if (rootName && !(await fs.exists("/" + rootName))) await fs.mkdir("/" + rootName);
      const savedFiles = new Map();
      const savedFolders = new Set(project.folders || []);
      for (const folder of savedFolders) {
        let current = rootName ? "/" + rootName : "";
        for (const part of folder.split("/").filter(Boolean)) {
          current += "/" + part;
          if (!(await fs.exists(current))) await fs.mkdir(current);
        }
      }
      for (const file of project.files || []) {
        const metadata = { ...file.metadata };
        const fullPath = [rootName, file.name].filter(Boolean).join("/");
        const parent = fullPath.includes("/") ? fullPath.slice(0, fullPath.lastIndexOf("/")) : "";
        if (parent) {
          let current = "";
          for (const part of parent.split("/")) {
            current += "/" + part;
            if (!(await fs.exists(current))) await fs.mkdir(current);
          }
        }
        if (metadata.binary) await fs.writeFile("/" + fullPath, new Uint8Array(file.data));
        else {
          metadata.content = String(file.data ?? "");
          await fs.writeTextFile("/" + fullPath, metadata.content);
        }
        savedFiles.set(file.name, metadata);
      }
      projects.set(rootName, { files: savedFiles, folders: savedFolders });
    }
    activeRoot = projects.has(state.activeRoot) ? state.activeRoot : "";
    const activeProject = projects.get(activeRoot) || projects.get("");
    files.clear();
    folderPaths.clear();
    for (const [name, metadata] of activeProject?.files || []) files.set(name, { ...metadata });
    for (const folder of activeProject?.folders || []) folderPaths.add(folder);
    activeFile = files.has(state.activeFile) ? state.activeFile
      : [...files].find(([, metadata]) => !metadata.binary)?.[0] || "";
    return true;
  };
  const storage = window.spaRouter?.commonStorage;
  const pendingImageResult = storage?.get("imageEditor:result") || null;
  const pendingImageHandoff = storage?.get("imageEditor:handoff") || null;
  const pendingWorkspaceState = pendingImageResult?.playgroundState || pendingImageHandoff?.playgroundState;
  if (pendingWorkspaceState) {
    await restoreWorkspaceState(pendingWorkspaceState);
    if (!pendingImageResult && pendingImageHandoff?.target?.type === "web-playground") {
      storage?.delete("imageEditor:handoff");
    }
  }
  const refreshProjectSelect = () => {
    if (!projectSelect) return;
    projectSelect.replaceChildren();
    for (const name of projects.keys()) {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name || "root";
      option.selected = name === activeRoot;
      projectSelect.append(option);
    }
  };
  const createProjectRoot = async name => {
    const normalized = String(name || "").trim().toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(normalized)) {
      throw new Error("ルート名は英小文字・数字・ハイフンで入力してください（先頭と末尾は英数字）。");
    }
    if (projects.has(normalized)) throw new Error(`ルート「${normalized}」は既に存在します`);
    await fsWriteQueue;
    await fs.mkdir("/" + normalized);
    saveProjectState();
    projects.set(normalized, { files: new Map(), folders: new Set() });
    dirty = true;
    await switchProjectRoot(normalized);
    refreshProjectSelect();
    setStatus(`ルート「${normalized}」を作成しました`);
  };
  const switchProjectRoot = async name => {
    if (!projects.has(name) || name === activeRoot) return;
    saveCurrent();
    await fsWriteQueue;
    saveProjectState();
    await editorCleanup?.();
    editorCleanup = null;
    editor = null;
    editorInstances.clear();
    host.replaceChildren();
    activeRoot = name;
    const next = projects.get(name);
    files.clear();
    folderPaths.clear();
    for (const [path, metadata] of next.files) files.set(path, { ...metadata });
    for (const path of next.folders) folderPaths.add(path);
    activeFile = files.has("index.html") && !files.get("index.html").binary
      ? "index.html"
      : [...files].find(([, metadata]) => !metadata.binary)?.[0] || "";
    if (activeFile) await switchFile(activeFile);
    else {
      await editorCleanup?.();
      editorCleanup = null;
      editor = null;
      host.replaceChildren();
      activeName.textContent = "No editable files";
      renderTabs();
    }
    refreshProjectSelect();
    setStatus(`ルート「${activeRoot || "root"}」に切り替えました`);
    previewNeedsVisibleRender = true;
  };
  const saveCurrent = () => {
    if (!editor || !files.has(activeFile)) return;
    const content = editor.value;
    const metadata = files.get(activeFile);
    if (metadata.content === content) return;
    metadata.content = content;
    writeVfsFile(activeFile, content).catch(error => {
      console.warn("[web-playground] VFSへの保存に失敗しました。", error);
      setStatus("ファイルの保存に失敗しました", true);
    });
    dirty = true;
    statusMessage.textContent = "未保存の変更";
  };
  const switchFile = async name => {
    if (!name || !files.has(name)) return;
    saveCurrent();
    await editorCleanup?.();
    editorCleanup = null;
    editor = null;
    if (svgPreviewUrl) {
      URL.revokeObjectURL(svgPreviewUrl);
      svgPreviewUrl = null;
    }
    svgView = "code";
    svgViewTabs.hidden = !/\.svg$/i.test(name);
    svgViewTabs.querySelectorAll("[data-svg-view]").forEach(button => {
      const active = button.dataset.svgView === "code";
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
    });
    if (imagePreviewUrl) {
      URL.revokeObjectURL(imagePreviewUrl);
      imagePreviewUrl = null;
    }
    activeFile = name;
    const file = files.get(name);
    file.lang = getEditorLanguage(name);
    await fsWriteQueue;
    if (file.binary) {
      const extension = name.split(".").pop().toLowerCase();
      const imageMimes = {
        png: "image/png", apng: "image/apng", jpg: "image/jpeg", jpeg: "image/jpeg",
        gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp",
        svg: "image/svg+xml", ico: "image/x-icon", tif: "image/tiff", tiff: "image/tiff"
      };
      const audioMimes = {
        mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac",
        wav: "audio/wav", wave: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg",
        opus: "audio/opus", flac: "audio/flac", aif: "audio/aiff", aiff: "audio/aiff",
        mid: "audio/midi", midi: "audio/midi", weba: "audio/webm"
      };
      const imageMime = file.mime?.startsWith("image/") ? file.mime : imageMimes[extension];
      const audioMime = file.mime?.startsWith("audio/") ? file.mime : audioMimes[extension];
      const bytes = await fs.readFile("/" + vfsPath(name));
      const viewer = document.createElement("div");
      const caption = document.createElement("div");
      caption.className = "file-image-preview-caption";
      caption.textContent = name;
      if (audioMime) {
        imagePreviewUrl = URL.createObjectURL(new Blob([bytes], { type: audioMime }));
        viewer.className = "file-audio-preview";
        const audio = document.createElement("audio");
        audio.controls = true;
        audio.preload = "metadata";
        audio.src = imagePreviewUrl;
        audio.setAttribute("aria-label", name);
        audio.addEventListener("error", () => setStatus("この音声形式をブラウザで再生できませんでした", true), { once: true });
        viewer.append(audio, caption);
        host.replaceChildren(viewer);
        activeName.textContent = name;
        statusMessage.textContent = "音声プレビュー";
        renderTabs();
        setStatus("音声を再生できます");
        return;
      }
      if (!imageMime) {
        host.replaceChildren();
        activeName.textContent = name;
        statusMessage.textContent = "バイナリファイル";
        renderTabs();
        setStatus("このファイル形式はエディターで表示できません");
        return;
      }
      imagePreviewUrl = URL.createObjectURL(new Blob([bytes], { type: imageMime }));
      viewer.className = "file-image-preview";
      const image = document.createElement("img");
      image.src = imagePreviewUrl;
      image.alt = name;
      image.addEventListener("error", () => setStatus("画像を表示できませんでした", true), { once: true });
      viewer.append(image, caption);
      host.replaceChildren(viewer);
      activeName.textContent = name;
      statusMessage.textContent = "画像プレビュー";
      renderTabs();
      setStatus("画像をプレビューしています");
      return;
    }
    file.content = await readVfsFile(name);
    let next = editorInstances.get(name);
    if (!next) {
      next = document.createElement("com-editor");
      next.setAttribute("lang", file.lang);
      next.setAttribute("tab", "2");
      next.setAttribute("aria-label", name);
      next.setAttribute("lang", file.lang);
      next.value = file.content;
      next.addEventListener("input", () => {
        const currentName = [...editorInstances].find(([, instance]) => instance === next)?.[0]
          ?? (files.has(name) ? name : null);
        if (!currentName) return;
        const metadata = files.get(currentName);
        if (!metadata) return;
        metadata.content = next.value;
        writeVfsFile(currentName, next.value).catch(error => {
          console.warn("[web-playground] VFSへの保存に失敗しました。", error);
          setStatus("ファイルの保存に失敗しました", true);
        });
        dirty = true;
        statusMessage.textContent = "未保存の変更";
      }, { signal });
      editorInstances.set(name, next);
    } else {
      next.setAttribute("aria-label", name);
      next.setAttribute("lang", file.lang);
    }
    host.replaceChildren(next);
    editor = next;
    const html = files.has("index.html") ? await readVfsFile("index.html") : "";
    const scriptEntries = readScriptEntries(html);
    const moduleEntry = scriptEntries.find(entry => {
      if (!entry.module) return false;
      try { return pathNormalize(entry.raw, "index.html") === name; }
      catch { return false; }
    });
    editorCleanup = await initEditors([next]);
    next.sourceType = moduleEntry ? "module" : "script";
    const cleanupDependencyCompletion = await enableModuleCompletionContext(next, name, files, parserTools, editorInstances);
    next.refreshModuleCompletion = cleanupDependencyCompletion.refresh;
    const previousCleanup = editorCleanup;
    editorCleanup = async () => {
      await cleanupDependencyCompletion();
      await previousCleanup?.();
    };
    activeName.textContent = name;
    renderTabs();
  };
  const run = async () => {
    saveCurrent();
    const id = ++runId;
    consoleOutput.replaceChildren();
    setStatus("依存関係を解析しています…");
    try {
      const projectFiles = await readProjectSnapshot();
      backendRouter = null;
      const backendConfigFile = projectFiles["playground-config.json"];
      if (backendConfigFile) {
        try {
          const parsedBackendConfig = JSON.parse(backendConfigFile.content);
          backendRouter = createBackendRouter(parsedBackendConfig);
        } catch (error) {
          log("error", ["playground-config.json:", error.message]);
          setStatus("バックエンド設定を読み込めませんでした", true);
        }
      }
      const filesByRoot = new Map([[activeRoot, projectFiles]]);
      for (const [rootName, project] of projects) {
        if (rootName === activeRoot) continue;
        const snapshot = Object.create(null);
        for (const [name, metadata] of project.files) {
          if (metadata.binary) continue;
          const fullPath = [rootName, name].filter(Boolean).join("/");
          snapshot[name] = { lang: metadata.lang, content: await fs.readTextFile("/" + fullPath) };
        }
        filesByRoot.set(rootName, snapshot);
      }
      let html = projectFiles["index.html"]?.content ?? "";
      const pageHandler = backendRouter?.matchPage("/");
      if (pageHandler) {
        const pageFile = projectFiles[pageHandler.file];
        if (!pageFile || pageFile.binary) {
          throw new Error(`SSR page handler not found: ${pageHandler.file}`);
        }
        const pageResponse = await serverRuntime.execute({
          source: pageFile.content ?? "",
          url: "https://playground.local/",
          method: "GET",
          env: backendRouter.env,
          params: pageHandler.params,
          onError: message => log("error", ["[server iframe]", message])
        });
        const pageContentType = (pageResponse.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
        if (pageContentType !== "text/html") {
          throw new TypeError(`SSR page handler must return text/html; received ${pageContentType || "no Content-Type"}.`);
        }
        html = await pageResponse.text();
      }
      const scriptEntries = readScriptEntries(html);
      const styleEntries = readStyleEntries(html);
      const moduleEntries = [];
      const replacements = [];
      const nextBlobUrls = [];
      const mimeTypes = { html:"text/html", htm:"text/html", css:"text/css", js:"text/javascript", mjs:"text/javascript", json:"application/json", txt:"text/plain", svg:"image/svg+xml", png:"image/png", apng:"image/apng", jpg:"image/jpeg", jpeg:"image/jpeg", gif:"image/gif", webp:"image/webp", avif:"image/avif", bmp:"image/bmp", ico:"image/x-icon", tif:"image/tiff", tiff:"image/tiff", woff:"font/woff", woff2:"font/woff2", mp3:"audio/mpeg", m4a:"audio/mp4", aac:"audio/aac", wav:"audio/wav", wave:"audio/wav", ogg:"audio/ogg", oga:"audio/ogg", opus:"audio/opus", flac:"audio/flac", aif:"audio/aiff", aiff:"audio/aiff", mid:"audio/midi", midi:"audio/midi", weba:"audio/webm", mp4:"video/mp4", pdf:"application/pdf" };
      const createAssetUrl = async (raw, from, fromRoot = activeRoot) => {
        const resolved = resolveVfsUrl(raw, { root: fromRoot, from });
        if (!resolved) return null;
        const project = resolved.root === activeRoot ? { files } : projects.get(resolved.root);
        const metadata = project?.files.get(resolved.path);
        if (!metadata) return null;
        try {
          const fullPath = [resolved.root, resolved.path].filter(Boolean).join("/");
          const bytes = await fs.readFile("/" + fullPath);
          const extension = resolved.path.split(".").pop().toLowerCase();
          const mime = metadata.mime && metadata.mime !== "application/octet-stream"
            ? metadata.mime
            : mimeTypes[extension] || metadata.mime || "application/octet-stream";
          let binary = "";
          for (let offset = 0; offset < bytes.length; offset += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
          }
          return `data:${mime};base64,${btoa(binary)}${resolved.hash || ""}`;
        } catch { return null; }
      };
      const rewriteCssUrls = async (css, from, fromRoot = activeRoot) => {
        const parse = async source => (await analyzeSource(source, "css")).ast;
        const getUrlValue = node => {
          const children = (node.children || []).filter(child =>
            child.type !== "Whitespace" && child.type !== "Comment"
          );
          if (children.some(child => child.type === "Function" || child.type === "SimpleBlock")) return null;
          if (children.length === 1 && children[0].type === "String") return children[0].value;
          return children.map(child => child.raw).join("").trim();
        };
        const replacements = [];
        const addUrlReplacement = async (node, sourceOffset = 0) => {
          const raw = getUrlValue(node);
          if (!raw) return;
          const url = await createAssetUrl(raw, from, fromRoot);
          if (!url) return;
          replacements.push({
            start: sourceOffset + node.start,
            end: sourceOffset + node.end,
            value: 'url("' + url + '")'
          });
        };

        const ast = await parse(css);
        for (const declaration of collectAstNodes(ast, node => node.type === "Declaration")) {
          for (const fn of collectAstNodes(declaration.value, node =>
            node.type === "Function" && node.name.toLowerCase() === "url" && node.closed
          )) {
            await addUrlReplacement(fn);
          }
        }

        for (const atRule of collectAstNodes(ast, node =>
          node.type === "AtRule" && node.name.toLowerCase() === "import" && node.prelude
        )) {
          const preludeOffset = css.indexOf(atRule.prelude, atRule.preludeStart);
          if (preludeOffset < 0) continue;
          const prefix = "x{--playground-import:";
          const wrapped = prefix + atRule.prelude + ";}";
          const wrappedAst = await parse(wrapped);
          const declaration = collectAstNodes(wrappedAst, node => node.type === "Declaration")[0];
          const importNode = declaration?.value?.children?.find(node =>
            node.type === "String" ||
            (node.type === "Function" && node.name.toLowerCase() === "url" && node.closed)
          );
          if (!importNode) continue;

          const raw = importNode.type === "String" ? importNode.value : getUrlValue(importNode);
          if (!raw) continue;
          const url = await createAssetUrl(raw, from, fromRoot);
          if (!url) continue;

          const start = preludeOffset + importNode.start - prefix.length;
          const end = preludeOffset + importNode.end - prefix.length;
          replacements.push({
            start,
            end,
            value: importNode.type === "String" ? JSON.stringify(url) : 'url("' + url + '")'
          });
        }

        let output = css;
        replacements.sort((a, b) => b.start - a.start);
        for (const item of replacements) {
          output = output.slice(0, item.start) + item.value + output.slice(item.end);
        }
        return output;
      };
      for (const entry of scriptEntries) {
        const resolved = resolveVfsUrl(entry.raw, { root: activeRoot, from: "index.html" });
        if (!resolved) continue;
        const target = resolved.path;
        const file = filesByRoot.get(resolved.root)?.[target];
        if (!file || !/\.(?:m?js)$/i.test(target)) continue;
        if (entry.module) {
          const alias = `__playground__/${resolved.root || "root"}/${target}`;
          moduleEntries.push({ root: resolved.root, path: target });
          replacements.push({
            start: entry.start,
            end: entry.end,
            value: `<script type="module">import ${JSON.stringify(alias)};</script>`
          });
        } else {
          const safeSource = (file.content ?? "").replace(/<\/script/gi, "<\\/script");
          replacements.push({ start: entry.start, end: entry.end, value: `<script>${safeSource}</script>` });
        }
      }
      for (const entry of styleEntries) {
        const resolved = resolveVfsUrl(entry.raw, { root: activeRoot, from: "index.html" });
        if (!resolved) continue;
        const target = resolved.path;
        const file = filesByRoot.get(resolved.root)?.[target];
        if (!file || !/\.css$/i.test(target)) continue;
        const safeCss = (await rewriteCssUrls(file.content ?? "", target, resolved.root)).replace(/<\/style/gi, "<\\/style");
        replacements.push({
          start: entry.start,
          end: entry.end,
          value: `<style>\n${safeCss}\n</style>`
        });
      }
      const runtime = await createProjectRuntime(filesByRoot, analyzeSource, moduleEntries, activeRoot);
      if (runtime.parseErrors.length) {
        runtime.parseErrors.forEach(message => log("error", [message]));
        setStatus("Import解析に問題があります", true);
      }
      let outputHtml = html;
      for (const item of replacements.sort((a, b) => b.start - a.start)) {
        outputHtml = outputHtml.slice(0, item.start) + item.value + outputHtml.slice(item.end);
      }
      const parsedHtml = new DOMParser().parseFromString(outputHtml, "text/html");
      const htmlUrlAttributes = {
        src: "single",
        poster: "single",
        data: "single",
        background: "single",
        srcset: "srcset",
        imagesrcset: "srcset",
        "xlink:href": "single",
        href: "href"
      };
      const resourceLinkRels = new Set([
        "stylesheet", "icon", "apple-touch-icon", "mask-icon", "preload",
        "modulepreload", "prefetch", "manifest", "apple-touch-startup-image"
      ]);
      const rewriteSrcset = async value => {
        const candidates = [];
        let start = 0;
        let dataUrl = false;
        for (let i = 0; i <= value.length; i++) {
          const char = value[i];
          if (i === start && value.slice(i, i + 5).toLowerCase() === "data:") dataUrl = true;
          if (i === value.length || (char === "," && !dataUrl)) {
            const part = value.slice(start, i).trim();
            if (part) {
              const match = part.match(/^(\\S+)([\\s\\S]*)$/);
              const candidate = match?.[1] || part;
              const url = await createAssetUrl(candidate, "index.html");
              candidates.push((url || candidate) + (match?.[2] || ""));
            }
            start = i + 1;
            dataUrl = false;
          }
        }
        return candidates.join(", ");
      };
      for (const element of parsedHtml.querySelectorAll("*")) {
        for (const attribute of [...element.attributes]) {
          const name = attribute.name.toLowerCase();
          const kind = htmlUrlAttributes[name];
          if (!kind) continue;
          if (name === "href") {
            const tag = element.tagName.toLowerCase();
            const rels = (element.getAttribute("rel") || "").toLowerCase().split(/\\s+/);
            const isSvgResource = ["use", "image", "feimage"].includes(tag) && element.namespaceURI?.includes("svg");
            if (!isSvgResource && !(tag === "link" && rels.some(rel => resourceLinkRels.has(rel)))) continue;
          }
          if (kind === "srcset") {
            element.setAttribute(attribute.name, await rewriteSrcset(attribute.value));
            continue;
          }
          const url = await createAssetUrl(attribute.value, "index.html");
          if (url) element.setAttribute(attribute.name, url);
        }
        if (element.hasAttribute("style")) {
          element.setAttribute("style", await rewriteCssUrls(element.getAttribute("style"), "index.html"));
        }
        if (element.tagName === "STYLE") {
          element.textContent = await rewriteCssUrls(element.textContent, "index.html");
        }
      }
      outputHtml = "<!doctype html>\n" + parsedHtml.documentElement.outerHTML;
      const hasModules = moduleEntries.length > 0;
      const importMapText = JSON.stringify(runtime.importMap).replace(/</g, "\\u003c");
      const boot = hasModules ? `<script type="importmap">${importMapText}</script>` : "";
      const bridge = String.raw`<script>
        (() => {
        const bootstrapScript = document.currentScript;
        const stopInitPropagation = (${stopInitMessagePropagation.toString()});
        const nativeMessagePortPrototype = window.MessagePort.prototype;
        const playgroundPortApi = Object.freeze({
          addEventListener: nativeMessagePortPrototype.addEventListener,
          removeEventListener: nativeMessagePortPrototype.removeEventListener,
          postMessage: nativeMessagePortPrototype.postMessage,
          start: nativeMessagePortPrototype.start,
          close: nativeMessagePortPrototype.close
        });
        const nativeCrypto = window.crypto;
        const nativeSubtle = nativeCrypto.subtle;
        const playgroundCryptoApi = Object.freeze({
          subtle: Object.freeze({
            generateKey: nativeSubtle.generateKey.bind(nativeSubtle),
            exportKey: nativeSubtle.exportKey.bind(nativeSubtle),
            importKey: nativeSubtle.importKey.bind(nativeSubtle),
            deriveBits: nativeSubtle.deriveBits.bind(nativeSubtle),
            deriveKey: nativeSubtle.deriveKey.bind(nativeSubtle),
            encrypt: nativeSubtle.encrypt.bind(nativeSubtle),
            decrypt: nativeSubtle.decrypt.bind(nativeSubtle)
          }),
          getRandomValues: nativeCrypto.getRandomValues.bind(nativeCrypto)
        });
        const nativeAddEventListener = window.addEventListener.bind(window);
        const nativeRemoveEventListener = window.removeEventListener.bind(window);
        let playgroundPort = null;
        let playgroundSecure = null;
        const pendingBridgeMessages = [];
        const postToParent = message => {
          if (!playgroundSecure) { pendingBridgeMessages.push(message); return; }
          playgroundSecure.send({ ...message, sessionId: playgroundSessionId })
            .catch(error => console.error("[client secure channel]", error));
        };
        const playgroundRunId = ${id};
        const playgroundSessionId = ${JSON.stringify(sessionId)};
        const playgroundBridgeBuild = "backend-form-bridge-2026-12-22";
        console.info("[fetch bridge] build", playgroundBridgeBuild);
        const send = (level, args) => postToParent({ __webPlayground: true, runId: playgroundRunId, level, args: Array.from(args, value => {
          try { return typeof value === "object" && value !== null ? JSON.parse(JSON.stringify(value)) : String(value); }
          catch { return String(value); }
        }) });
        for (const level of ["log", "info", "warn", "error"]) {
          const original = console[level].bind(console);
          console[level] = (...args) => { original(...args); send(level, args); };
        }
        nativeAddEventListener("error", event => send("error", [event.message]));
        nativeAddEventListener("unhandledrejection", event => send("error", [event.reason?.message || event.reason]));

        const nativeFetch = window.fetch.bind(window);
        const pendingVfsFetches = new Map();
        const pendingCssAnalyses = new Map();
        let nextVfsFetchId = 0;
        let nextCssAnalysisId = 0;
        const runBackendRequest = async data => {
          try {
            console.info("[backend trace] source received", {
              length: typeof data.backendSource === "string" ? data.backendSource.length : null,
              source: data.backendSource
            });
            const moduleUrl = "data:text/javascript;charset=utf-8," + encodeURIComponent(data.backendSource);
            console.info("[backend trace] importing module", { urlLength: moduleUrl.length });
            const backendModule = await import(moduleUrl);
            console.info("[backend trace] module imported", { exports: Object.keys(backendModule) });
            if (typeof backendModule.default !== "function") {
              throw new TypeError("Backend module must have a default-exported handler(request, env, params) function.");
            }
            const method = String(data.method || "GET").toUpperCase();
            const request = new Request(data.url, {
              method,
              headers: data.requestHeaders || [],
              body: method === "GET" || method === "HEAD" ? undefined : (data.requestBody ?? undefined)
            });
            console.info("[backend trace] invoking handler", {
              method,
              url: data.url,
              bodyBytes: data.requestBody?.byteLength ?? null,
              headers: data.requestHeaders || []
            });
            const response = await backendModule.default(
              request,
              Object.freeze(data.env || {}),
              Object.freeze(data.params || {})
            );
            console.info("[backend trace] handler completed", {
              status: response?.status,
              headers: response?.headers ? [...response.headers] : []
            });
            if (!(response instanceof Response)) {
              throw new TypeError("handler(request, env, params) must return a Response.");
            }
            return response;
          } catch (error) {
            console.error("[backend trace] execution failed", {
              name: error?.name,
              message: error?.message,
              stack: error?.stack,
              source: data.backendSource
            });
            send("error", ["[backend]", error?.stack || error?.message || error]);
            return new Response(JSON.stringify({
              error: "Backend execution failed",
              message: String(error?.message || error)
            }), {
              status: 500,
              headers: { "Content-Type": "application/json; charset=utf-8" }
            });
          }
        };
        const handleParentMessage = async event => {
          const data = event.data;
          if (!data || typeof data !== "object" || Array.isArray(data) ||
              data.sessionId !== playgroundSessionId || data.runId !== playgroundRunId) return;

          if (data.__webPlaygroundCssAnalysisResult === true) {
            if (!Number.isSafeInteger(data.id) || data.id < 1) return;
            const pending = pendingCssAnalyses.get(data.id);
            if (!pending) return;
            pendingCssAnalyses.delete(data.id);
            if (typeof data.error === "string") pending.reject(new Error(data.error.slice(0, 4096)));
            else if (Array.isArray(data.urls) && data.urls.length <= 5000) pending.resolve(data.urls);
            else pending.reject(new TypeError("Invalid CSS analysis response."));
            return;
          }

          if (data.__webPlaygroundFetch !== true ||
              !Number.isSafeInteger(data.id) || data.id < 1) return;
          const pending = pendingVfsFetches.get(data.id);
          if (!pending) return;
          pendingVfsFetches.delete(data.id);
          if (typeof data.error === "string") {
            pending.reject(new TypeError(data.error.slice(0, 4096)));
            return;
          }
          if (typeof data.backendSource === "string") {
            console.info("[fetch bridge] backend source received", { id: data.id, status: data.status });
            pending.resolve(await runBackendRequest(data));
            return;
          }
          if (!Number.isInteger(data.status) || data.status < 200 || data.status > 599 ||
              (data.body !== null && data.body !== undefined && !(data.body instanceof ArrayBuffer)) ||
              !data.headers || typeof data.headers !== "object" || Array.isArray(data.headers)) {
            pending.reject(new TypeError("Invalid fetch bridge response."));
            return;
          }
          console.info("[fetch bridge] response received", { id: data.id, status: data.status });
          pending.resolve(new Response(data.body ?? null, {
            status: data.status,
            headers: data.headers
          }));
        };
        const handleClientInit = event => {
          const data = event.data;
          if (playgroundPort || event.source !== parent ||
              data?.type !== "playground-client:init" ||
              data.sessionId !== playgroundSessionId ||
              data.runId !== playgroundRunId ||
              event.ports.length !== 1 ||
              !event.ports[0]) return;

          stopInitPropagation(event);
          const port = event.ports[0];
          playgroundPort = port;
          playgroundSecure = (${createSecureMessageChannel.toString()})(port, {
            sessionId: playgroundSessionId, runId: playgroundRunId, role: "child",
            cryptoApi: playgroundCryptoApi,
            portApi: playgroundPortApi,
            onMessage: handleParentMessage,
            onError: error => console.error("[client secure channel]", error)
          });
          nativeRemoveEventListener("message", handleClientInit, true);
          playgroundSecure.ready.then(() => {
            for (const message of pendingBridgeMessages.splice(0)) postToParent(message);
          }).catch(error => console.error("[client secure handshake]", error));
        };
        nativeAddEventListener("message", handleClientInit, true);
        const playgroundPageOrigin = "https://playground.local";
        let playgroundCurrentPath = "/";
        const playgroundPageObjectUrls = new Set();
        window.fetch = async (input, init) => {
          const raw = input instanceof Request ? input.url : String(input);
          const isNamedRoot = raw.toLowerCase().startsWith("vfs://");
          const requestedMethod = String(init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
          console.info("[fetch bridge] dispatch", {
            raw,
            requestedMethod,
            isNamedRoot,
            isNamedRootType: typeof isNamedRoot
          });
          const requestUrl = isNamedRoot ? raw : new URL(raw, playgroundPageOrigin + playgroundCurrentPath).href;
          if (!isNamedRoot && new URL(requestUrl).origin !== playgroundPageOrigin) return nativeFetch(input, init);
          if (isNamedRoot && init?.method && !["GET", "HEAD"].includes(String(init.method).toUpperCase())) {
            console.warn("[fetch bridge] named-root method blocked", { raw, requestedMethod, isNamedRoot });
            return new Response(null, { status: 405 });
          }
          const request = isNamedRoot ? null : input instanceof Request
            ? new Request(input, init)
            : new Request(requestUrl, init);
          const method = String(request?.method || init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
          console.info("[fetch bridge] request", { raw, method, isNamedRoot });
          const requestBody = request && method !== "GET" && method !== "HEAD"
            ? await request.arrayBuffer()
            : null;
          const requestHeaders = request ? [...request.headers] : [];
          const requestPath = isNamedRoot
            ? raw
            : new URL(requestUrl).pathname + new URL(requestUrl).search;
          const id = ++nextVfsFetchId;
          return new Promise((resolve, reject) => {
            pendingVfsFetches.set(id, { resolve, reject });
            console.info("[fetch bridge] postMessage", { id, runId: playgroundRunId, raw, method });
            postToParent({
              __webPlaygroundFetch: true,
              runId: playgroundRunId,
              id,
              path: requestPath,
              url: requestUrl,
              method,
              requestHeaders,
              requestBody
            }, "*");
          });
        };
        const resolvePlaygroundUrl = (value, basePath = playgroundCurrentPath) => {
          try {
            const base = new URL(basePath || "/", playgroundPageOrigin + "/");
            const url = new URL(value, base);
            return url.origin === playgroundPageOrigin ? url : null;
          } catch {
            return null;
          }
        };
        const createPlaygroundAssetUrl = async (raw, basePath, rewriteStylesheet = false) => {
          const url = resolvePlaygroundUrl(raw, basePath);
          if (!url) return raw;
          const response = await window.fetch(url.pathname + url.search);
          if (!response.ok) return raw;
          const contentType = response.headers.get("content-type") || "application/octet-stream";
          let blob;
          if (rewriteStylesheet || /^text\/css(?:;|$)/i.test(contentType)) {
            const css = await response.text();
            blob = new Blob([await rewritePlaygroundCss(css, url.pathname)], { type: contentType });
          } else {
            blob = await response.blob();
          }
          const objectUrl = URL.createObjectURL(blob);
          playgroundPageObjectUrls.add(objectUrl);
          return objectUrl;
        };
        const requestPlaygroundCssAnalysis = css => {
          const id = ++nextCssAnalysisId;
          return new Promise((resolve, reject) => {
            pendingCssAnalyses.set(id, { resolve, reject });
            postToParent({
              __webPlaygroundCssAnalysis: true,
              runId: playgroundRunId,
              id,
              css
            }, "*");
          });
        };
        const rewritePlaygroundCss = async (css, basePath) => {
          const urls = await requestPlaygroundCssAnalysis(css);
          const replacements = [];
          for (const item of urls) {
            const value = await createPlaygroundAssetUrl(item.raw, basePath);
            if (value !== item.raw) replacements.push({ ...item, value });
          }
          let output = css;
          for (const item of replacements.sort((a, b) => b.start - a.start)) {
            const escaped = item.value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
            output = output.slice(0, item.start) + 'url("' + escaped + '")' + output.slice(item.end);
          }
          return output;
        };
        const preparePlaygroundHtml = async (parsed, pagePath) => {
          const resources = parsed.querySelectorAll("img[src],audio[src],video[src],video[poster],source[src],track[src],input[type='image'][src],link[href]");
          for (const element of resources) {
            const tag = element.tagName.toLowerCase();
            let attribute = tag === "video" && element.hasAttribute("poster") ? "poster" : tag === "link" ? "href" : "src";
            if (tag === "link") {
              const rels = (element.getAttribute("rel") || "").toLowerCase().split(/\s+/);
              if (!rels.some(rel => ["stylesheet", "icon", "shortcut", "preload", "modulepreload"].includes(rel))) continue;
              const stylesheet = rels.includes("stylesheet");
              const nextUrl = await createPlaygroundAssetUrl(element.getAttribute("href"), pagePath, stylesheet);
              if (nextUrl) element.setAttribute("href", nextUrl);
              continue;
            }
            const nextUrl = await createPlaygroundAssetUrl(element.getAttribute(attribute), pagePath);
            if (nextUrl) element.setAttribute(attribute, nextUrl);
          }
          for (const element of parsed.querySelectorAll("[style]")) {
            element.setAttribute("style", await rewritePlaygroundCss(element.getAttribute("style"), pagePath));
          }
          for (const element of parsed.querySelectorAll("style")) {
            element.textContent = await rewritePlaygroundCss(element.textContent, pagePath);
          }
        };
        const executePlaygroundScripts = async (scripts, pagePath) => {
          for (const descriptor of scripts) {
            const script = document.createElement("script");
            for (const [name, value] of descriptor.attributes) {
              if (name.toLowerCase() === "src") {
                const localUrl = resolvePlaygroundUrl(value, pagePath);
                script.src = localUrl
                  ? await createPlaygroundAssetUrl(value, pagePath)
                  : value;
              } else {
                script.setAttribute(name, value);
              }
            }
            if (!script.hasAttribute("async")) script.async = false;
            if (descriptor.source) script.textContent = descriptor.source;
            const shouldWait = script.hasAttribute("src") || script.type === "module";
            const loaded = shouldWait
              ? new Promise((resolve, reject) => {
                  script.addEventListener("load", resolve, { once: true });
                  script.addEventListener("error", () => reject(new Error("SSR script failed to load: " + (script.src || "inline module"))), { once: true });
                })
              : null;
            (descriptor.parent === "head" ? document.head : document.body).append(script);
            if (loaded) await loaded;
          }
        };
        const renderPlaygroundHtml = async (html, nextPath) => {
          const pageUrl = resolvePlaygroundUrl(nextPath, "/");
          if (!pageUrl) throw new TypeError("Invalid SSR page URL.");
          const pagePath = pageUrl.pathname + pageUrl.search;
          playgroundCurrentPath = pagePath;
          const parsed = new DOMParser().parseFromString(html, "text/html");
          const scripts = [...parsed.querySelectorAll("script")].map(script => ({
            parent: script.parentElement === parsed.head ? "head" : "body",
            attributes: [...script.attributes].map(attribute => [attribute.name, attribute.value]),
            source: script.textContent
          }));
          parsed.querySelectorAll("script").forEach(script => script.remove());
          await preparePlaygroundHtml(parsed, pagePath);
          for (const attribute of [...document.documentElement.attributes]) {
            document.documentElement.removeAttribute(attribute.name);
          }
          for (const attribute of [...parsed.documentElement.attributes]) {
            document.documentElement.setAttribute(attribute.name, attribute.value);
          }
          document.head.replaceChildren(...[...parsed.head.childNodes].map(node => document.importNode(node, true)));
          document.body.replaceChildren(...[...parsed.body.childNodes].map(node => document.importNode(node, true)));
          const runtimeStyle = document.createElement("style");
          runtimeStyle.dataset.playgroundRuntime = "true";
          runtimeStyle.textContent = "html,body{background-color:#fff;color:#000;}";
          document.head.append(runtimeStyle);
          await executePlaygroundScripts(scripts, pagePath);
          for (const objectUrl of playgroundPageObjectUrls) URL.revokeObjectURL(objectUrl);
          playgroundPageObjectUrls.clear();
          document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
          send("log", ["[SSR] rendered", { path: pagePath, title: document.title }]);
        };
        const navigatePlayground = async (raw, init = {}, addHistory = true, redirects = 0) => {
          const url = resolvePlaygroundUrl(raw);
          if (!url) return false;
          if (redirects > 10) throw new Error("Too many SSR redirects.");
          const path = url.pathname + url.search;
          const response = await window.fetch(path, init);
          if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get("location");
            if (location) {
              const redirected = resolvePlaygroundUrl(location, path);
              if (redirected) {
                const redirectInit = [307, 308].includes(response.status)
                  ? init
                  : { method: "GET" };
                return navigatePlayground(redirected.pathname + redirected.search, redirectInit, addHistory, redirects + 1);
              }
            }
          }
          const contentType = (response.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
          if (contentType !== "text/html") {
            send("warn", ["[SSR] Navigation response is not HTML; page was not replaced.", {
              path,
              status: response.status,
              contentType
            }]);
            return false;
          }
          await renderPlaygroundHtml(await response.text(), path);
          if (addHistory) {
            try {
              window.history.pushState({ __playgroundSsr: true, path }, "", window.location.href);
            } catch (error) {
              console.warn("[SSR] History state could not be updated.", error);
            }
          }
          return true;
        };
        window.playgroundNavigate = path => navigatePlayground(path);
        nativeAddEventListener("click", event => {
          if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          const target = event.target instanceof Element ? event.target : event.target?.parentElement;
          const anchor = target?.closest("a[href]");
          if (!anchor || anchor.hasAttribute("download") || (anchor.target && anchor.target !== "_self")) return;
          const href = anchor.getAttribute("href");
          if (!href || href.startsWith("#")) return;
          const url = resolvePlaygroundUrl(href);
          if (!url) return;
          event.preventDefault();
          navigatePlayground(url.pathname + url.search + url.hash).catch(error => {
            console.error("[SSR] Navigation failed.", error);
          });
        }, true);
        const submitPlaygroundForm = (form, submitter, options = {}) => {
          const { validate = true, dispatch = true } = options;
          if (!(form instanceof HTMLFormElement) || !form.isConnected) return;
          if (submitter && submitter.form !== form) return;
          if (validate && !form.noValidate && !submitter?.formNoValidate && !form.reportValidity()) return;

          if (dispatch) {
            let submitEvent;
            try {
              submitEvent = new SubmitEvent("submit", {
                bubbles: true,
                cancelable: true,
                submitter: submitter || null
              });
            } catch {
              submitEvent = new Event("submit", { bubbles: true, cancelable: true });
              Object.defineProperty(submitEvent, "submitter", { value: submitter || null });
            }
            if (!form.dispatchEvent(submitEvent)) return;
          }

          const target = submitter?.getAttribute("formtarget") ?? form.getAttribute("target") ?? "";
          if (target && target.toLowerCase() !== "_self") {
            console.warn("[SSR] Form targets other browsing contexts are not supported in the sandbox.", { target });
            return;
          }

          const method = String(submitter?.hasAttribute("formmethod") ? submitter.formMethod : (form.method || "GET")).toUpperCase();
          if (method === "DIALOG") {
            const dialog = form.closest("dialog");
            if (dialog?.open) {
              dialog.returnValue = submitter?.value || "";
              dialog.close();
            }
            return;
          }

          const rawAction = submitter?.getAttribute("formaction") ?? form.getAttribute("action") ?? "";
          const action = resolvePlaygroundUrl(rawAction || playgroundCurrentPath);
          if (!action) {
            console.warn("[SSR] Form action is outside the Web Playground.", { action: rawAction });
            return;
          }

          const encoding = String(submitter?.hasAttribute("formenctype") ? submitter.formEnctype : (form.enctype || "application/x-www-form-urlencoded")).toLowerCase();
          const formData = submitter ? new FormData(form, submitter) : new FormData(form);
          const headers = {};
          let body;

          if (method === "GET") {
            const params = new URLSearchParams(action.search);
            for (const [key, value] of formData.entries()) {
              params.append(key, value instanceof File ? value.name : value);
            }
            action.search = params.toString();
          } else if (encoding === "multipart/form-data") {
            body = formData;
          } else if (encoding === "text/plain") {
            body = [...formData.entries()]
              .map(([key, value]) => key + "=" + (value instanceof File ? value.name : value))
              .join("\r\n");
            headers["Content-Type"] = "text/plain;charset=UTF-8";
          } else {
            body = new URLSearchParams([...formData.entries()]
              .map(([key, value]) => [key, value instanceof File ? value.name : value])).toString();
            headers["Content-Type"] = "application/x-www-form-urlencoded;charset=UTF-8";
          }

          const targetPath = action.pathname + action.search;
          navigatePlayground(targetPath, { method, headers, body }).catch(error => {
            console.error("[SSR] Form submission failed.", error);
          });
        };

        // Route programmatic form submission through the same sandbox-safe path.
        const nativeFormRequestSubmit = HTMLFormElement.prototype.requestSubmit;

        HTMLFormElement.prototype.submit = function() {
          submitPlaygroundForm(this, null, { validate: false, dispatch: false });
        };

        if (typeof nativeFormRequestSubmit === "function") {
          HTMLFormElement.prototype.requestSubmit = function(submitter) {
            if (submitter !== undefined) {
              const isSubmitButton =
                (submitter instanceof HTMLButtonElement && submitter.type === "submit") ||
                (submitter instanceof HTMLInputElement && ["submit", "image"].includes(submitter.type));
              if (!isSubmitButton) {
                throw new TypeError("The specified element is not a submit button.");
              }
              if (submitter.form !== this) {
                throw new DOMException("The submit button is not owned by this form.", "NotFoundError");
              }
            }
            submitPlaygroundForm(this, submitter || null);
          };
        }

        nativeAddEventListener("click", event => {
          if (event.defaultPrevented || (event.button != null && event.button !== 0)) return;
          const target = event.target instanceof Element ? event.target : event.target?.parentElement;
          const submitter = target?.closest("button, input");
          const isSubmitter =
            (submitter instanceof HTMLButtonElement && submitter.type === "submit") ||
            (submitter instanceof HTMLInputElement && ["submit", "image"].includes(submitter.type));
          if (!isSubmitter || !submitter.form) return;

          // Run at window bubble phase so page-level click handlers can cancel submission first.
          event.preventDefault();
          submitPlaygroundForm(submitter.form, submitter);
        });

        nativeAddEventListener("keydown", event => {
          if (event.defaultPrevented || event.key !== "Enter" || event.isComposing ||
              event.altKey || event.ctrlKey || event.metaKey) return;
          const input = event.target;
          if (!(input instanceof HTMLInputElement) || !input.form) return;
          const blockingTypes = new Set([
            "text", "search", "url", "tel", "email", "password", "date",
            "month", "week", "time", "datetime-local", "number"
          ]);
          if (!blockingTypes.has(input.type)) return;

          const form = input.form;
          const hasDefaultSubmitter = [...form.elements].some(element =>
            (element instanceof HTMLButtonElement && element.type === "submit") ||
            (element instanceof HTMLInputElement && ["submit", "image"].includes(element.type))
          );
          if (hasDefaultSubmitter) return;

          const blockingInputs = [...form.elements].filter(element =>
            element instanceof HTMLInputElement && blockingTypes.has(element.type)
          );
          if (blockingInputs.length !== 1) return;

          event.preventDefault();
          submitPlaygroundForm(form, null);
        });
        nativeAddEventListener("popstate", event => {
          if (event.state?.__playgroundSsr && typeof event.state.path === "string") {
            navigatePlayground(event.state.path, {}, false).catch(error => console.error("[SSR] History navigation failed.", error));
          }
        });
        try {
          window.history.replaceState({ __playgroundSsr: true, path: playgroundCurrentPath }, "", window.location.href);
        } catch {
          // The iframe may run with an opaque origin; in-page navigation still works without history state.
        }
        const NativeXHR = window.XMLHttpRequest;
        window.XMLHttpRequest = class PlaygroundXHR extends EventTarget {
          constructor() { super(); this.readyState=0; this.status=0; this.statusText=""; this.response=null; this.responseText=""; this.responseURL=""; this.responseType=""; this._aborted=false; this._headers=new Headers(); }
          open(method,url,async=true) {
            this._method=String(method).toUpperCase(); this._url=String(url); this.readyState=1; { const event=new Event("readystatechange"); this.dispatchEvent(event); this.onreadystatechange?.(event); }
            if ((/^[a-z][a-z0-9+.-]*:/i.test(this._url) || this._url.startsWith("//")) && !this._url.toLowerCase().startsWith("vfs://")) {
              this._native=new NativeXHR(); this._native.open(method,url,async);
              for (const type of ["readystatechange","load","error","abort","timeout","loadend","progress"]) this._native.addEventListener(type,event=>{ this.readyState=this._native.readyState; this.status=this._native.status; this.statusText=this._native.statusText; this.response=this._native.response; this.responseText=this._native.responseText; this.dispatchEvent(new Event(type)); this["on"+type]?.(event); });
            }
          }
          setRequestHeader(name,value) { if(this._native)this._native.setRequestHeader(name,value); else this._headers.append(name,value); }
          getResponseHeader(name) { return this._native?.getResponseHeader(name)||null; }
          getAllResponseHeaders() { return this._native?.getAllResponseHeaders()||""; }
          send(body=null) {
            if (this._native) { this._native.send(body); return; }
            if (this._method!=="GET" && this._method!=="HEAD") { this.status=405; this.readyState=4; this.dispatchEvent(new Event("readystatechange")); this.dispatchEvent(new Event("error")); this.dispatchEvent(new Event("loadend")); return; }
            window.fetch(this._url,{method:this._method,headers:this._headers,body:this._method==="GET"||this._method==="HEAD"?undefined:body}).then(async response=>{
              if(this._aborted)return; this.status=response.status; this.responseURL=this._url; this.readyState=2; { const event=new Event("readystatechange"); this.dispatchEvent(event); this.onreadystatechange?.(event); }
              const buffer=await response.arrayBuffer(); if(this._aborted)return; this.readyState=3; { const event=new Event("readystatechange"); this.dispatchEvent(event); this.onreadystatechange?.(event); }
              if(this.responseType==="arraybuffer")this.response=buffer;
              else if(this.responseType==="blob")this.response=new Blob([buffer],{type:response.headers.get("content-type")||""});
              else { this.responseText=new TextDecoder().decode(buffer); this.response=this.responseType==="json"?(()=>{try{return JSON.parse(this.responseText)}catch{return null}})():this.responseText; }
              this.readyState=4; { const stateEvent=new Event("readystatechange"); this.dispatchEvent(stateEvent); this.onreadystatechange?.(stateEvent); } const event=new Event("load"); this.dispatchEvent(event); this.onload?.(event); this.dispatchEvent(new Event("loadend")); this.onloadend?.(event);
            }).catch(()=>{if(!this._aborted){const event=new Event("error");this.dispatchEvent(event);this.onerror?.(event)}});
          }
          abort() { this._aborted=true; const event=new Event("abort"); this.dispatchEvent(event); this.onabort?.(event); }
        };
        bootstrapScript?.remove();
        })();
      </script>`;
      const injected = `<style>html,body{background-color:#fff;color:#000;}</style>${bridge}${boot}`;
      const headTag = /<head\b[^>]*>/i;
      const htmlTag = /<html\b[^>]*>/i;
      const documentText = headTag.test(outputHtml)
        ? outputHtml.replace(headTag, match => match + injected)
        : htmlTag.test(outputHtml)
          ? outputHtml.replace(htmlTag, match => match + "<head>" + injected + "</head>")
          : "<!doctype html><html><head>" + injected + "</head><body>" + outputHtml + "</body></html>";
      const previewPanel = frame.closest('[data-panel="preview"]');
      if (previewPanel?.hidden) {
        previewNeedsVisibleRender = true;
        setStatus("プレビュータブを開くと実行します");
        return;
      }

      previewNeedsVisibleRender = false;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (id !== runId) return;
      if (previewPanel?.hidden) {
        previewNeedsVisibleRender = true;
        return;
      }

      setStatus("実行中…");
      frame.addEventListener("load", () => {
        if (id !== runId) return;
        if (!runtime.parseErrors.length) setStatus("実行しました");
      }, { once: true });
      frame.addEventListener("load", () => {
        if (id !== runId) return;
        clientSecure?.close();
        clientSecure = null;
        clientChannel?.port2.close();
        const channel = new MessageChannel();
        clientChannel = channel;
        clientSecure = createSecureMessageChannel(channel.port1, {
          sessionId, runId: id, role: "parent",
          onMessage: event => {
            if (clientChannel !== channel) return;
            return handleClientBridgeMessage(event);
          },
          onError: error => log("error", ["[client secure channel]", error?.message || String(error)])
        });
        clientSecure.ready.then(() => log("info", ["[client secure channel] ready"]))
          .catch(error => log("error", ["[client secure handshake]", error?.message || String(error)]));
        frame.contentWindow.postMessage({
          type: "playground-client:init", sessionId, runId: id
        }, "*", [channel.port2]);
      }, { once: true });
      frame.srcdoc = documentText;
      const previousBlobUrls = previewBlobUrls;
      previewBlobUrls = nextBlobUrls;
      setTimeout(() => previousBlobUrls.forEach(url => URL.revokeObjectURL(url)), 0);
      statusMessage.textContent = dirty ? "実行済み・未保存の変更があります" : "実行済み・保存されません";
    } catch (error) {
      log("error", [error.message]);
      setStatus("実行に失敗しました", true);
    }
  };

  try {
    const [, modules] = await Promise.all([loadEditor2(), loadEditor2Modules()]);
    if (!root.isConnected) return;
    parserTools = modules;
    analysisEditor = document.createElement("com-editor");
    analysisEditor.setAttribute("aria-label", "Web Playground source analyzer");
    analysisEditor.style.cssText = "position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
    document.body.append(analysisEditor);
    await switchFile(activeFile);
  } catch (error) {
    host.textContent = "Editor2の読み込みに失敗しました: " + error.message;
    setStatus("Editor2を読み込めませんでした", true);
    console.error("[web-playground] Editor2 load failed", error);
    return;
  }

  svgViewTabs.addEventListener("click", async event => {
    const button = event.target.closest("[data-svg-view]");
    if (!button || !/\.svg$/i.test(activeFile)) return;
    const nextView = button.dataset.svgView;
    if (nextView === svgView) return;
    if (nextView === "preview") {
      saveCurrent();
      await fsWriteQueue;
      const content = editor?.value ?? files.get(activeFile)?.content ?? "";
      if (svgPreviewUrl) URL.revokeObjectURL(svgPreviewUrl);
      svgPreviewUrl = URL.createObjectURL(new Blob([content], { type: "image/svg+xml;charset=utf-8" }));
      const viewer = document.createElement("div");
      viewer.className = "file-image-preview svg-inline-preview";
      const image = document.createElement("img");
      image.src = svgPreviewUrl;
      image.alt = activeFile;
      image.addEventListener("error", () => setStatus("SVGを表示できませんでした", true), { once: true });
      viewer.append(image);
      host.replaceChildren(viewer);
      await editorCleanup?.();
      editorCleanup = null;
      editor = null;
      statusMessage.textContent = "SVGプレビュー";
    } else {
      const name = activeFile;
      svgView = "code";
      await switchFile(name);
    }
    svgView = nextView;
    svgViewTabs.querySelectorAll("[data-svg-view]").forEach(tab => {
      const active = tab.dataset.svgView === nextView;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
    });
    setStatus(nextView === "preview" ? "SVGをプレビューしています" : "SVGを編集中");
  }, { signal });
  const uploadInput = $("#upload-file-input", root);
  const storeUploadedFile = async (name, bytes, mime = "", overwrite = false) => {
    if (!isValidProjectPath(name) || folderPaths.has(name) ||
        [...folderPaths].some(path => path.startsWith(name + "/")) ||
        [...files.keys()].some(path => path.startsWith(name + "/")) ||
        (!overwrite && files.has(name))) return false;
    const extension = name.split(".").pop().toLowerCase();
    const isText = /^(?:html?|css|m?js|njs|json|txt|xml|ya?ml|toml|md|csv|svg|py|sh|ts|tsx|jsx)$/i.test(extension) ||
      /^(?:text\/|application\/(?:json|xml|javascript)|image\/svg\+xml)/i.test(mime);
    const directory = name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : "";
    if (directory) await ensureVfsDirectory(directory);
    if (isText) {
      const content = new TextDecoder().decode(bytes);
      files.set(name, { lang: extension === "html" || extension === "htm" ? "html"
        : extension === "js" || extension === "mjs" || extension === "njs" ? "javascript"
        : extension === "css" ? "css" : extension === "json" ? "json" : "plain", content });
      await writeVfsFile(name, content);
    } else {
      files.set(name, { lang: "plain", content: "", binary: true, mime: mime || "application/octet-stream" });
      await fsWriteQueue.catch(() => {});
      fsWriteQueue = fsWriteQueue.catch(() => {}).then(() => fs.writeFile("/" + vfsPath(name), bytes));
      await fsWriteQueue;
    }
    return true;
  };

  const storeImageEditorResult = async result => {
    const target = result?.target;
    if (target?.type !== "web-playground") {
      throw new Error("編集結果の保存先が不正です。");
    }

    if (target.root !== activeRoot && projects.has(target.root)) {
      await switchProjectRoot(target.root);
    }

    const sourceName = target.path || "image";
    const extension = sourceName.split(".").pop().toLowerCase();
    const isSvg = extension === "svg" && typeof result.svg === "string";
    const suffix = isSvg ? ".svg" : ".png";
    const stem = sourceName.replace(/\.[^.]+$/, "");
    const directory = stem.includes("/") ? stem.slice(0, stem.lastIndexOf("/") + 1) : "";
    const base = stem.split("/").pop() + "-edited";
    let outputName = directory + base + suffix;
    let index = 2;

    while (files.has(outputName) || folderPaths.has(outputName)) {
      outputName = directory + base + "-" + index++ + suffix;
    }

    let bytes;
    if (isSvg) {
      bytes = new TextEncoder().encode(result.svg);
    } else {
      const encoded = String(result.dataUrl || "").split(",")[1];
      if (!encoded) throw new Error("編集画像のデータを取得できませんでした。");
      const binary = atob(encoded);
      bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    }

    const mime = isSvg ? "image/svg+xml" : "image/png";
    if (!await storeUploadedFile(outputName, bytes, mime, false)) {
      throw new Error("編集結果をVFSに保存できませんでした。");
    }

    dirty = true;
    saveProjectState();
    renderTabs();
    refreshProjectSelect();
    await switchFile(outputName);
    setStatus("編集結果を「" + outputName + "」として保存しました");
    return outputName;
  };

  const uploadFiles = async fileList => {
    if (restrictedMode) return;
    const selected = [...fileList];
    if (!selected.length) return;
    let added = 0;
    const skipped = [];
    for (const file of selected) {
      try {
        if (/\.zip$/i.test(file.name)) {
          if (!window.JSZip) throw new Error("ZIPライブラリを読み込めませんでした");
          const archive = await window.JSZip.loadAsync(file);
          const baseName = file.name.replace(/\.zip$/i, "").normalize("NFC")
            .replace(/[\\/<>:"|?*\u0000-\u001f]/g, "-").replace(/^\.+|\.+$/g, "").trim() || "project";
          let rootName = baseName;
          let suffix = 2;
          while (projects.has(rootName)) rootName = `${baseName}-${suffix++}`;
          saveCurrent();
          await fsWriteQueue;
          saveProjectState();
          await editorCleanup?.();
          editorCleanup = null;
          editor = null;
          editorInstances.clear();
          host.replaceChildren();
          activeFile = "";
          activeRoot = rootName;
          projects.set(rootName, { files: new Map(), folders: new Set() });
          files.clear();
          folderPaths.clear();
          if (!(await fs.exists("/" + rootName))) await fs.mkdir("/" + rootName);
          activeName.textContent = "No editable files";
          const entries = Object.values(archive.files).sort((a, b) => a.name.localeCompare(b.name, "ja"));
          for (const entry of entries) {
            if (entry.dir) {
              const folder = entry.name.replace(/\\/g, "/").replace(/\/$/, "");
              if (!isValidProjectPath(folder)) {
                skipped.push(entry.name);
                continue;
              }
              if (files.has(folder)) { skipped.push(entry.name); continue; }
              folderPaths.add(folder);
              await ensureVfsDirectory(folder);
              continue;
            }
            const name = entry.name.replace(/\\/g, "/");
            if (!isValidProjectPath(name)) { skipped.push(entry.name); continue; }
            const bytes = await entry.async("uint8array");
            if (await storeUploadedFile(name, bytes, "", true)) added++;
            else skipped.push(entry.name);
          }
          saveProjectState();
          dirty = true;
          refreshProjectSelect();
          renderTabs();
          continue;
        }
        const name = file.name;
        if (!name || /[\\/]/.test(name)) { skipped.push(name || "(unknown)"); continue; }
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (await storeUploadedFile(name, bytes, file.type)) added++;
        else skipped.push(name);
      } catch (error) {
        skipped.push(file.name || "(unknown)");
        console.error("[web-playground] Upload failed", file.name, error);
      }
    }
    if (added) {
      dirty = true;
      saveProjectState();
      renderTabs();
      const lastTextFile = [...files.entries()].filter(([, metadata]) => !metadata.binary).at(-1)?.[0];
      if (lastTextFile) await switchFile(lastTextFile);
      refreshProjectSelect();
    }
    setStatus(skipped.length
      ? `${added}件を追加、${skipped.length}件をスキップしました（同名ファイル・不正なパスなど）`
      : `${added}件のファイルを追加しました`, skipped.length > 0);
  };
  uploadInput.addEventListener("change", () => {
    uploadFiles(uploadInput.files);
    uploadInput.value = "";
  }, { signal });

  const downloadProjectButton = $("#download-project", root);
  downloadProjectButton?.addEventListener("click", async () => {
    if (restrictedMode) return;
    if (!window.JSZip) {
      setStatus("ZIPライブラリを読み込めませんでした。ページを再読み込みしてください", true);
      return;
    }
    const originalLabel = downloadProjectButton.title;
    downloadProjectButton.disabled = true;
    downloadProjectButton.setAttribute("aria-busy", "true");
    try {
      saveCurrent();
      await fsWriteQueue;
      const zip = new window.JSZip();
      const encoder = new TextEncoder();
      const directories = [...folderPaths].sort((a, b) => a.length - b.length);
      for (const directory of directories) {
        zip.file(directory.replace(/\\/g, "/").replace(/\/$/, "") + "/", new Uint8Array(0), { dir: true });
      }
      for (const [name] of files) {
        const bytes = await fs.readFile("/" + vfsPath(name));
        zip.file(name, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
      }
      const blob = await zip.generateAsync({
        type: "blob",
        compression: "DEFLATE",
        compressionOptions: { level: 6 },
        mimeType: "application/zip"
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${activeRoot || "web-playground"}.zip`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus(`プロジェクトをZIPでダウンロードしました（${files.size}ファイル）`);
    } catch (error) {
      console.error("[web-playground] ZIP generation failed", error);
      setStatus("ZIPを生成できませんでした: " + error.message, true);
    } finally {
      downloadProjectButton.disabled = false;
      downloadProjectButton.removeAttribute("aria-busy");
      downloadProjectButton.title = originalLabel;
    }
  }, { signal });

  root.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (restrictedMode && button && ["add-folder", "upload-files", "download-project", "add-project-root"].includes(button.id)) return;
    if (!button) {
      if (!event.target.closest(".file-tree-menu")) {
        tabs.querySelectorAll(".file-tree-menu").forEach(menu => menu.close());
      }
      return;
    }
    if (!button.dataset.fileAction && !button.classList.contains("file-tree-menu-button")) {
      tabs.querySelectorAll(".file-tree-menu").forEach(menu => menu.close());
    }
    if (button.dataset.fileAction) {
      if (restrictedMode && !["copy", "add-file-here"].includes(button.dataset.fileAction)) return;
      const menu = button.closest(".file-tree-menu");
      const row = button.closest(".file-tree-row");
      const itemPath = row?.dataset.treePath;
      const itemType = row?.dataset.treeType;
      const action = button.dataset.fileAction;
      menu?.closest("ui-menu")?.remove();
      if (action === "add-file-here" && itemType === "folder") {
        (async () => {
          const name = await askPrompt({ message: "作成するファイル名を入力してください。", placeholder: itemPath + "/new-file.js" });
          if (!name) return;
          const path = name.startsWith(itemPath + "/") ? name : itemPath + "/" + name;
          if (!isValidProjectPath(path) || files.has(path) || folderPaths.has(path) || [...folderPaths].some(folder => folder.startsWith(path + "/"))) {
            setStatus("使用できないファイルパスです", true);
            return;
          }
          const extension = path.split(".").pop().toLowerCase();
          const lang = extension === "html" ? "html" : extension === "js" || extension === "mjs" || extension === "njs" ? "javascript" : extension === "css" ? "css" : extension === "json" ? "json" : "plain";
          files.set(path, { lang, content: "" });
          dirty = true;
          writeVfsFile(path, "").then(() => {
            expandFolderPath(itemPath);
            switchFile(path);
          }).catch(error => { files.delete(path); setStatus("ファイルを作成できませんでした: " + error.message, true); });
        })().catch(error => setStatus("ファイルを作成できませんでした: " + error.message, true));
      } else if (action === "add-folder-here" && itemType === "folder") {
        (async () => {
          const name = await askPrompt({ message: "作成するフォルダ名を入力してください。", placeholder: itemPath + "/new-folder" });
          if (!name) return;
          const path = name.startsWith(itemPath + "/") ? name : itemPath + "/" + name;
          if (!isValidProjectPath(path) || folderPaths.has(path) || files.has(path)) {
            setStatus("使用できないフォルダパスです", true);
            return;
          }
          fsWriteQueue = fsWriteQueue.catch(() => {}).then(() => ensureVfsDirectory(path));
          fsWriteQueue.then(() => { dirty = true; expandFolderPath(path); renderTabs(); setStatus("フォルダを作成しました"); })
            .catch(error => setStatus("フォルダを作成できませんでした: " + error.message, true));
        })().catch(error => setStatus("フォルダを作成できませんでした: " + error.message, true));
      } else if (action === "rename") {
        renameTreeItem(itemPath, itemType).catch(error => setStatus("名前を変更できませんでした: " + error.message, true));
      } else if (action === "copy") {
        navigator.clipboard.writeText(itemPath)
          .then(() => setStatus("パスをコピーしました"))
          .catch(error => setStatus("コピーできませんでした: " + error.message, true));
      } else if (action === "delete") {
        deleteTreeItem(itemPath, itemType).catch(error => setStatus("削除できませんでした: " + error.message, true));
      } else if (action === "edit-image" && itemType === "file") {
        (async () => {
          const metadata = files.get(itemPath);
          if (!metadata) throw new Error("ファイルが見つかりません");
          const extension = itemPath.split(".").pop().toLowerCase();
          const mimeTypes = {
            png: "image/png", apng: "image/apng", jpg: "image/jpeg", jpeg: "image/jpeg",
            gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp",
            svg: "image/svg+xml", ico: "image/x-icon", tif: "image/tiff", tiff: "image/tiff"
          };
          const mime = metadata.mime || mimeTypes[extension] || "application/octet-stream";
          let source;
          let svgSource = null;
          if (extension === "svg" && !metadata.binary) {
            svgSource = await readVfsFile(itemPath);
            source = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgSource);
          } else {
            const bytes = await fs.readFile("/" + vfsPath(itemPath));
            const blob = new Blob([bytes], { type: mime });
            source = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = reject;
              reader.readAsDataURL(blob);
            });
          }
          const playgroundState = await captureWorkspaceState();
          await openVirtualImageEditor({
            source,
            svgSource,
            fileName: itemPath.split("/").pop(),
            target: { type: "web-playground", root: activeRoot, path: itemPath },
            playgroundState
          });
        })().catch(error => setStatus("Image Editorを開けませんでした: " + error.message, true));
      } else if (action === "download" && itemType === "file") {
        (async () => {
          const metadata = files.get(itemPath);
          const bytes = await fs.readFile("/" + vfsPath(itemPath));
          const blob = new Blob([bytes], { type: metadata?.mime || "application/octet-stream" });
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = itemPath.split("/").pop();
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          setStatus("ファイルをダウンロードしました");
        })().catch(error => setStatus("ダウンロードできませんでした: " + error.message, true));
      }
      return;
    }
    if (button.classList.contains("view-tab")) { setView(button.dataset.view); return; }
    if (button.id === "run-project") { setView("preview", false); run(); }
    if (button.id === "refresh-preview") run();
    if (button.id === "clear-console") consoleOutput.replaceChildren();
    if (button.id === "toggle-console") {
      const collapsed = consolePane.classList.toggle("is-collapsed");
      toggleConsoleButton.setAttribute("aria-expanded", String(!collapsed));
      const label = collapsed ? "Consoleを展開" : "Consoleを折りたたむ";
      toggleConsoleButton.title = label;
      toggleConsoleButton.setAttribute("aria-label", label);
      const icon = document.createElement("i");
      icon.setAttribute("data-lucide", collapsed ? "chevron-up" : "chevron-down");
      toggleConsoleButton.replaceChildren(icon);
      const storage = window.spaRouter?.commonStorage;
      storage?.get("createIcons")?.({
        icons: storage.get("lucideIcons"),
        root: toggleConsoleButton
      });
    }
    if (button.id === "upload-files") { uploadInput.click(); return; }
    if (button.id === "add-file") {
      const name = await askPrompt({
        message: restrictedMode ? "作成するスニペットファイル名を入力してください。" : "作成するファイルのパスを入力してください。",
        placeholder: restrictedMode ? "html.json" : "src/helper.js"
      });
      if (!name) return;
      if (restrictedMode && !/^[a-z0-9_-]+\.json$/i.test(name)) {
        setStatus("ファイル名は language.json の形式にしてください", true);
        return;
      }
      if (!isValidProjectPath(name) || files.has(name) || folderPaths.has(name) || [...folderPaths].some(path => path.startsWith(name + "/"))) { setStatus("使用できないファイルパスです", true); return; }
      const extension = name.split(".").pop().toLowerCase();
      const lang = extension === "html" ? "html" : extension === "js" || extension === "mjs" || extension === "njs" ? "javascript" : extension === "css" ? "css" : extension === "json" ? "json" : "plain";
      files.set(name, { lang, content: "" });
      dirty = true;
      writeVfsFile(name, "").then(() => {
        const parent = name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : "";
        if (parent) expandFolderPath(parent);
        switchFile(name);
      }).catch(error => { files.delete(name); setStatus("ファイルを作成できませんでした: " + error.message, true); });
    }
    if (button.id === "add-folder") {
      const path = await askPrompt({ message: "作成するフォルダのパスを入力してください。", placeholder: "src/components" });
      if (!path) return;
      if (!isValidProjectPath(path) || folderPaths.has(path) || files.has(path)) { setStatus("使用できないフォルダパスです", true); return; }
      fsWriteQueue = fsWriteQueue.catch(() => {}).then(() => ensureVfsDirectory(path));
      fsWriteQueue.then(() => { dirty = true; expandFolderPath(path); renderTabs(); setStatus("フォルダを作成しました"); })
        .catch(error => setStatus("フォルダを作成できませんでした: " + error.message, true));
    }
  }, { signal });

  const renameTreeItem = async (source, type) => {
    const oldName = source.split("/").pop();
    const nextName = await askPrompt({ message: "新しい名前を入力してください。", value: oldName, placeholder: oldName });
    if (!nextName || nextName === oldName || /[\\/]/.test(nextName)) return;
    const parent = source.includes("/") ? source.slice(0, source.lastIndexOf("/") + 1) : "";
    const target = parent + nextName;
    if (!isValidProjectPath(target) || files.has(target) || folderPaths.has(target) ||
        [...files.keys()].some(path => path.startsWith(target + "/")) ||
        [...folderPaths].some(path => path.startsWith(target + "/"))) {
      setStatus("その名前は使用できません", true);
      return;
    }
    await fsWriteQueue;
    await fs.rename("/" + vfsPath(source), "/" + vfsPath(target));
    const prefix = source + "/";
    const remap = path => path === source ? target : target + path.slice(source.length);
    for (const [path, metadata] of [...files]) {
      if (type === "file" ? path === source : path.startsWith(prefix)) {
        files.delete(path);
        const nextPath = remap(path);
        metadata.lang = getEditorLanguage(nextPath);
        files.set(nextPath, metadata);
        const instance = editorInstances.get(path);
        if (instance) {
          editorInstances.delete(path);
          instance.setAttribute("lang", metadata.lang);
          instance.setAttribute("aria-label", nextPath);
          editorInstances.set(nextPath, instance);
        }
      }
    }
    for (const path of [...folderPaths]) {
      if (type === "folder" && (path === source || path.startsWith(prefix))) {
        folderPaths.delete(path);
        folderPaths.add(remap(path));
      }
    }
    for (const path of [...expandedFolders]) {
      if (path === source || path.startsWith(prefix)) {
        expandedFolders.delete(path);
        expandedFolders.add(remap(path));
      }
    }
    if (activeFile === source || activeFile.startsWith(prefix)) {
      activeFile = remap(activeFile);
      await switchFile(activeFile);
    } else renderTabs();
    editor?.refreshModuleCompletion?.();
    saveProjectState();
    dirty = true;
    setStatus("名前を変更しました");
  };
  const { Dialog } = window.spaRouter?.commonStorage?.get("APIs") ?? {};
  if (!Dialog) throw new Error("共通 Dialog API が初期化されていません。");

  // Create the modal shell when Web Playground mounts. Its page content is
  // intentionally loaded only when the user opens it.
  await import("/components/overlay.js");

  const imageEditorOverlay = document.createElement("ui-overlay");
  imageEditorOverlay.setAttribute("label", "画像編集");
  imageEditorOverlay.style.setProperty("--ui-overlay-width", "min(90vw, 1216px)");

  const imageEditorHost = document.createElement("div");
  imageEditorHost.className = "virtual-image-editor-host";
  const imageEditorRoot = imageEditorHost.attachShadow({ mode: "open" });

  const imageEditorHostStyles = document.createElement("style");
  imageEditorHostStyles.textContent = `
    :host {
      display: block;
      width: 100%;
      min-width: 0;
    }
    .virtual-image-editor-loading {
      display: grid;
      place-content: center;
      justify-items: center;
      gap: .9rem;
      min-height: min(54dvh, 520px);
      padding: 2rem 1rem;
      color: var(--text-secondary);
      font: inherit;
      font-size: .85rem;
      text-align: center;
    }
    .virtual-image-editor-loading__track {
      width: min(18rem, 68vw);
      height: 3px;
      overflow: hidden;
      border-radius: 999px;
      background: var(--border-subtle);
    }
    .virtual-image-editor-loading__bar {
      width: 36%;
      height: 100%;
      border-radius: inherit;
      background: var(--accent);
      animation: virtual-image-editor-loading 1.15s ease-in-out infinite;
    }
    @keyframes virtual-image-editor-loading {
      from { transform: translateX(-110%); }
      to { transform: translateX(310%); }
    }
    @media (prefers-reduced-motion: reduce) {
      .virtual-image-editor-loading__bar {
        width: 100%;
        animation: none;
        opacity: .65;
      }
    }
  `;

  const imageEditorLoading = document.createElement("div");
  imageEditorLoading.className = "virtual-image-editor-loading";
  imageEditorLoading.setAttribute("role", "status");
  imageEditorLoading.setAttribute("aria-live", "polite");

  const imageEditorLoadingLabel = document.createElement("span");
  imageEditorLoadingLabel.textContent = "画像編集を準備しています…";

  const imageEditorLoadingTrack = document.createElement("div");
  imageEditorLoadingTrack.className = "virtual-image-editor-loading__track";
  imageEditorLoadingTrack.setAttribute("role", "progressbar");
  imageEditorLoadingTrack.setAttribute("aria-label", "画像編集の読み込み");
  imageEditorLoadingTrack.setAttribute("aria-valuemin", "0");
  imageEditorLoadingTrack.setAttribute("aria-valuemax", "100");

  const imageEditorLoadingBar = document.createElement("div");
  imageEditorLoadingBar.className = "virtual-image-editor-loading__bar";
  imageEditorLoadingTrack.append(imageEditorLoadingBar);
  imageEditorLoading.append(imageEditorLoadingLabel, imageEditorLoadingTrack);
  imageEditorRoot.append(imageEditorHostStyles, imageEditorLoading);

  imageEditorOverlay.append(imageEditorHost);
  document.body.append(imageEditorOverlay);

  let imageEditorController = null;
  let imageEditorMountPromise = null;
  let imageEditorInstance = null;
  let imageEditorCloseTask = Promise.resolve();

  const cleanupImageEditorSession = () => {
    imageEditorController?.abort();
    imageEditorCloseTask = (async () => {
      if (imageEditorMountPromise) {
        try {
          const instance = await imageEditorMountPromise;
          await instance?.unmount();
        } catch (error) {
          if (error?.name !== "AbortError") {
            console.warn("[web-playground] 仮想Image Editorの終了処理に失敗しました。", error);
          }
        }
      }
      imageEditorMountPromise = null;
      imageEditorInstance = null;
      imageEditorController = null;
      imageEditorRoot.replaceChildren(imageEditorHostStyles, imageEditorLoading);
      imageEditorLoadingLabel.textContent = "画像編集を準備しています…";
    })();
    return imageEditorCloseTask;
  };

  imageEditorOverlay.addEventListener("close", () => {
    void cleanupImageEditorSession();
  });

  const openVirtualImageEditor = async handoff => {
    const router = window.spaRouter;
    if (!router?.fetchPage || !router?.mountPage) {
      throw new Error("SPARouterの仮想ページAPIを利用できません。");
    }

    await imageEditorCloseTask;
    imageEditorController = new AbortController();
    const { signal } = imageEditorController;
    let closing = false;
    const setLoading = message => {
      imageEditorLoadingLabel.textContent = message;
    };

    imageEditorOverlay.open();

    try {
      setLoading("Image Editorのページを取得しています…");
      const [page] = await Promise.all([
        router.fetchPage("/tools/image-editor/", { signal }),
        import("/components/button.js")
      ]);
      if (signal.aborted) return null;

      const settingsElement = page.doc.querySelector("#tool-settings");
      let settings = {};
      if (settingsElement) {
        try {
          settings = JSON.parse(settingsElement.textContent);
        } catch (error) {
          console.warn("[web-playground] Image Editorの設定を解析できませんでした。", error);
        }
      }

      setLoading("編集コンポーネントを準備しています…");
      await loadToolComponents(settings.components ?? []);
      if (signal.aborted) return null;

      const tool = page.doc.querySelector("#tool.image-editor");
      if (!tool) throw new Error("Image Editorの #tool が見つかりません。");

      tool.style.setProperty("height", "min(72dvh, 760px)");
      tool.style.setProperty("min-height", "0");
      tool.style.setProperty("visibility", "hidden");

      const commonStyles = page.doc.querySelectorAll('link[rel="stylesheet"][href*="common.css"]');
      const pageStyles = page.doc.querySelectorAll('link[rel="stylesheet"][data-page]');
      const styleSources = [...commonStyles, ...pageStyles];
      const stylePromises = styleSources.map(source => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = new URL(source.getAttribute("href"), page.baseUrl).href;

        const loaded = new Promise(resolve => {
          link.addEventListener("load", resolve, { once: true });
          link.addEventListener("error", () => {
            console.warn("[web-playground] Image EditorのCSSを読み込めませんでした:", link.href);
            resolve();
          }, { once: true });
        });

        imageEditorRoot.append(link);
        return loaded;
      });

      imageEditorRoot.append(document.adoptNode(tool));

      setLoading("スタイルを読み込んでいます…");
      await Promise.all(stylePromises);
      if (signal.aborted) return null;

      setLoading("Image Editorを初期化しています…");
      imageEditorMountPromise = router.mountPage({
        scripts: page.doc.querySelectorAll("page-script[src]"),
        root: imageEditorRoot,
        url: page.responseUrl,
        baseUrl: page.baseUrl,
        mode: "virtual",
        data: { handoff },
        signal,
        complete: async result => {
          await storeImageEditorResult(result);
          imageEditorOverlay.close("confirm");
        }
      });

      imageEditorInstance = await imageEditorMountPromise;
      if (signal.aborted) return null;

      tool.style.removeProperty("visibility");
      imageEditorLoading.remove();

      return imageEditorInstance;
    } catch (error) {
      if (signal.aborted || error?.name === "AbortError") return null;

      setLoading("Image Editorを読み込めませんでした。");
      imageEditorOverlay.close("error");
      await imageEditorCloseTask;
      throw error;
    }
  };

  const askConfirm = message => Dialog.confirm(message, {
    title: "確認",
    confirmText: "削除する"
  });

  const askPrompt = ({ message, value = "", placeholder = "" }) => Dialog.prompt(message, {
    title: "入力",
    value,
    placeholder,
    confirmText: "決定"
  });

  const deleteTreeItem = async (source, type) => {
    const label = source.split("/").pop();
    const confirmed = await askConfirm(type === "folder"
      ? `フォルダ「${label}」と中身をすべて削除しますか？`
      : `ファイル「${label}」を削除しますか？`);
    if (!confirmed) return;
    await fsWriteQueue;
    await fs.delete("/" + vfsPath(source), { recursive: type === "folder" });
    const prefix = source + "/";
    const removedFiles = [...files.keys()].filter(path => type === "file" ? path === source : path.startsWith(prefix));
    for (const path of removedFiles) {
      files.delete(path);
      editorInstances.delete(path);
    }
    for (const path of [...folderPaths]) {
      if (type === "folder" && (path === source || path.startsWith(prefix))) folderPaths.delete(path);
    }
    for (const path of [...expandedFolders]) {
      if (path === source || path.startsWith(prefix)) expandedFolders.delete(path);
    }
    if (activeFile === source || (type === "folder" && activeFile.startsWith(prefix))) {
      await editorCleanup?.();
      editorCleanup = null;
      editor = null;
      host.replaceChildren();
      activeFile = [...files].find(([, metadata]) => !metadata.binary)?.[0] || "";
      if (activeFile) await switchFile(activeFile);
      else {
        activeName.textContent = "No editable files";
        renderTabs();
      }
    } else {
      renderTabs();
    }
    editor?.refreshModuleCompletion?.();
    saveProjectState();
    dirty = true;
    setStatus(type === "folder" ? "フォルダを削除しました" : "ファイルを削除しました");
  };
  let explorerContextMenu = null;
  const closeExplorerContextMenu = () => {
    explorerContextMenu?.remove();
    explorerContextMenu = null;
  };
  const openExplorerContextMenu = event => {
    closeExplorerContextMenu();

    const menuHost = document.createElement("ui-menu");
    menuHost.className = "explorer-context-menu";
    Object.assign(menuHost.style, {
      position: "fixed",
      left: event.clientX + "px",
      top: event.clientY + "px",
      width: "max-content",
      minWidth: "14rem",
      zIndex: "1000"
    });

    const trigger = document.createElement("button");
    trigger.slot = "trigger";
    trigger.type = "button";
    trigger.hidden = true;

    const menu = document.createElement("div");
    menu.slot = "menu";
    menu.className = "file-tree-menu-items";
    menu.style.top = "0";
    menu.style.left = "0";
    menu.style.right = "auto";
    menu.style.minWidth = "14rem";
    menu.style.width = "max-content";
    menu.style.maxWidth = "min(22rem, calc(100vw - 8px))";

    const actions = restrictedMode
      ? [["ファイルを追加", "add-file", "file-plus-2"]]
      : [
          ["ファイルを追加", "add-file", "file-plus-2"],
          ["フォルダを追加", "add-folder", "folder-plus"],
          ["アップロード", "upload-files", "upload"],
          ["プロジェクトをダウンロード", "download-project", "download"],
          ["ルートを作成", "add-project-root", "folder-plus"]
        ];
    for (const [label, action, iconName] of actions) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "file-tree-menu-item";
      item.setAttribute("role", "menuitem");
      item.innerHTML = '<i data-lucide="' + iconName + '"></i><span></span>';
      item.querySelector("span").textContent = label;
      item.addEventListener("click", () => {
        const target = action === "add-project-root"
          ? addProjectRootButton
          : root.querySelector("#" + action);
        closeExplorerContextMenu();
        target?.click();
      }, { signal });
      menu.append(item);
    }

    menuHost.append(trigger, menu);
    document.body.append(menuHost);
    explorerContextMenu = menuHost;
    menuHost.addEventListener("ui-menu-close", () => {
      if (explorerContextMenu === menuHost) closeExplorerContextMenu();
    }, { once: true });

    const storage = window.spaRouter?.commonStorage;
    storage?.get("createIcons")?.({ icons: storage.get("lucideIcons"), root: menuHost });
    menuHost.show();

    const rect = menu.getBoundingClientRect();
    const left = Math.max(4, Math.min(event.clientX, window.innerWidth - rect.width - 4));
    const top = Math.max(4, Math.min(event.clientY, window.innerHeight - rect.height - 4));
    menuHost.style.left = left + "px";
    menuHost.style.top = top + "px";
  };

  tabs.addEventListener("contextmenu", event => {
    if (event.target.closest(".file-tree-item[data-tree-path]")) return;
    event.preventDefault();
    tabs.querySelectorAll(".file-tree-menu").forEach(menu => menu.close());
    openExplorerContextMenu(event);
  }, { signal });

  tabs.addEventListener("contextmenu", event => {
    const item = event.target.closest(".file-tree-item[data-tree-path]");
    if (!item) return;
    event.preventDefault();

    if (restrictedMode) {
      openExplorerContextMenu(event);
      return;
    }

    const row = item.closest(".file-tree-row");
    const menuHost = row?.querySelector(":scope > ui-menu.file-tree-menu");
    if (!menuHost) return;

    tabs.querySelectorAll(".file-tree-menu").forEach(other => {
      if (other !== menuHost) other.close();
    });

    menuHost.style.setProperty("position", "fixed");
    menuHost.style.setProperty("left", event.clientX + "px");
    menuHost.style.setProperty("top", event.clientY + "px");
    menuHost.style.setProperty("width", "0");
    menuHost.style.setProperty("height", "0");
    menuHost.style.setProperty("z-index", "1000");

    const menu = menuHost.querySelector(':scope > [slot="menu"]');
    menu.style.setProperty("top", "0");
    menu.style.setProperty("left", "0");
    menu.style.setProperty("right", "auto");

    menuHost.show();
    const rect = menu.getBoundingClientRect();
    const left = Math.max(4, Math.min(event.clientX, window.innerWidth - rect.width - 4));
    const top = Math.max(4, Math.min(event.clientY, window.innerHeight - rect.height - 4));
    menuHost.style.setProperty("left", left + "px");
    menuHost.style.setProperty("top", top + "px");
  }, { signal });
  addProjectRootButton?.addEventListener("click", async () => {
    if (restrictedMode) return;
    const name = await askPrompt({ message: "新しいルート名を入力してください。", placeholder: "api" });
    if (name === null || !name.trim()) return;
    createProjectRoot(name).catch(error => setStatus("ルートを作成できませんでした: " + error.message, true));
  }, { signal });
  projectSelect?.addEventListener("change", () => {
    switchProjectRoot(projectSelect.value).catch(error => setStatus("ルートを切り替えられませんでした: " + error.message, true));
  }, { signal });
  tabs.addEventListener("dragstart", event => {
    if (restrictedMode) { event.preventDefault(); return; }
    const item = event.target.closest("[data-tree-path]");
    if (!item) return;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-playground-item", JSON.stringify({
      path: item.dataset.treePath,
      type: item.dataset.treeType
    }));
    item.classList.add("is-dragging");
  }, { signal });
  tabs.addEventListener("dragend", event => {
    tabs.querySelectorAll(".is-dragging,.is-drop-target").forEach(item => item.classList.remove("is-dragging", "is-drop-target"));
  }, { signal });
  tabs.addEventListener("dragover", event => {
    if (restrictedMode) return;
    const target = event.target.closest("[data-tree-type='folder']");
    if (!event.dataTransfer.types.includes("application/x-playground-item")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    tabs.querySelectorAll(".is-drop-target").forEach(item => item.classList.remove("is-drop-target"));
    target?.classList.add("is-drop-target");
  }, { signal });
  tabs.addEventListener("dragleave", event => {
    const item = event.target.closest(".file-tree-item");
    if (item && !item.contains(event.relatedTarget)) item.classList.remove("is-drop-target");
  }, { signal });
  tabs.addEventListener("drop", async event => {
    if (restrictedMode) return;
    if (!event.dataTransfer.types.includes("application/x-playground-item")) return;
    event.preventDefault();
    tabs.querySelectorAll(".is-drop-target").forEach(item => item.classList.remove("is-drop-target"));
    const target = event.target.closest("[data-tree-type='folder']");
    const destination = target?.dataset.treePath || "";
    try {
      const dragged = JSON.parse(event.dataTransfer.getData("application/x-playground-item"));
      await moveTreeItem(dragged.path, dragged.type, destination);
    } catch (error) {
      setStatus("移動に失敗しました: " + error.message, true);
    }
  }, { signal });
  const handleClientBridgeMessage = async event => {
    const data = event.data;
    if (!data || typeof data !== "object" || Array.isArray(data) ||
        data.sessionId !== sessionId || data.runId !== runId) return;

    if (data.__webPlaygroundCssAnalysis === true) {
      if (!Number.isSafeInteger(data.id) || data.id < 1 ||
          typeof data.css !== "string" || data.css.length > 1_000_000) return;
      try {
        const ast = (await analyzeSource(String(data.css ?? ""), "css")).ast;
        const urls = [];
        const visited = new Set();
        const visit = node => {
          if (!node || typeof node !== "object" || visited.has(node)) return;
          visited.add(node);
          if (Array.isArray(node)) {
            for (const child of node) visit(child);
            return;
          }
          if (node.type === "Function" && String(node.name).toLowerCase() === "url" && node.closed) {
            const children = [...(node.children || [])];
            while (children.length && ["Whitespace", "Comment"].includes(children[0].type)) children.shift();
            while (children.length && ["Whitespace", "Comment"].includes(children.at(-1).type)) children.pop();
            const first = children[0];
            const last = children.at(-1);
            if (first && last) {
              const raw = children.length === 1 && first.type === "String"
                ? first.value
                : String(data.css).slice(first.start, last.end).trim();
              urls.push({ start: node.start, end: node.end, raw });
            }
          }
          for (const [key, value] of Object.entries(node)) {
            if (["parent", "scope", "analysis"].includes(key)) continue;
            if (value && typeof value === "object") visit(value);
          }
        };
        visit(ast);
        if (data.runId !== runId) return;
        clientSecure?.send({
          __webPlaygroundCssAnalysisResult: true,
          sessionId,
          runId: data.runId,
          id: data.id,
          urls
        }).catch(error => log("error", ["[client secure channel]", error?.message || String(error)]));
      } catch (error) {
        clientSecure?.send({
          __webPlaygroundCssAnalysisResult: true,
          sessionId,
          runId: data.runId,
          id: data.id,
          error: error?.message || String(error)
        }).catch(sendError => log("error", ["[client secure channel]", sendError?.message || String(sendError)]));
      }
      return;
    }
    if (data.__webPlaygroundFetch === true) {
      const validation = validateClientFetchRequest(data, { sessionId, runId });
      if (!validation.ok) {
        log("warn", ["[backend bridge] request rejected", { id: data.id, reason: validation.reason }]);
        if (Number.isSafeInteger(data.id) && data.id > 0) {
          clientSecure?.send({
            __webPlaygroundFetch: true, sessionId, runId, id: data.id,
            error: "Request rejected by parent validation."
          }).catch(error => log("error", ["[client secure channel]", error?.message || String(error)]));
        }
        return;
      }
      const request = validation.value;
      const { id, path, url, method, requestHeaders, requestBody } = request;
      log("info", ["[backend bridge] request received", { id: id, path: path, method: method }]);
      let status = 200;
      let body = null;
      let mime = "application/octet-stream";
      let backendSource = null;
      let backendParams = null;
      try {
        const requestUrl = new URL(path, "https://playground.local/");
        const backendRoute = backendRouter?.match(requestUrl.pathname);
        const pageRoute = backendRoute ? null : backendRouter?.matchPage(requestUrl.pathname);
        const matchedRoute = pageRoute || backendRoute;
        log("info", ["[backend bridge] route match", {
          pathname: requestUrl.pathname,
          method: method,
          type: pageRoute ? "page" : backendRoute ? "api" : null,
          basePath: backendRouter?.basePath ?? null,
          matched: Boolean(matchedRoute),
          file: matchedRoute?.file,
          params: matchedRoute?.params ?? {}
        }]);
        if (matchedRoute) {
          await fsWriteQueue;
          const backendFile = files.get(matchedRoute.file);
          log("info", ["[backend bridge] backend file lookup", {
            file: matchedRoute.file,
            exists: Boolean(backendFile),
            binary: Boolean(backendFile?.binary),
            metadataLength: typeof backendFile?.content === "string" ? backendFile.content.length : null
          }]);
          if (!backendFile || backendFile.binary) {
            status = 404;
          } else {
            backendSource = await readVfsFile(matchedRoute.file);
            backendParams = matchedRoute.params;
            mime = pageRoute ? "text/html; charset=utf-8" : "application/json; charset=utf-8";
            log("info", ["[backend bridge] backend source loaded", {
              type: pageRoute ? "page" : "api",
              file: matchedRoute.file,
              length: backendSource.length,
              source: backendSource
            }]);
          }
        } else {
          const resolved = resolveVfsUrl(path, { root: activeRoot, from: "index.html" });
          if (!resolved) throw new Error("Invalid VFS URL");
          const { root: rootName, path: normalized } = resolved;
          await fsWriteQueue;
          const project = rootName === activeRoot ? { files } : projects.get(rootName);
          const metadata = project?.files.get(normalized);
          if (!metadata) {
            status = 404;
          } else {
            const fullPath = [rootName, normalized].filter(Boolean).join("/");
            const bytes = await fs.readFile("/" + fullPath);
            body = method === "HEAD" ? null : bytes;
            const extension = normalized.split(".").pop().toLowerCase();
            const mimeTypes = {
              html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8",
              css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8",
              mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8",
              txt: "text/plain; charset=utf-8", svg: "image/svg+xml",
              png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
              gif: "image/gif", webp: "image/webp", avif: "image/avif",
              ico: "image/x-icon", woff: "font/woff", woff2: "font/woff2",
              mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", wave: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/opus", flac: "audio/flac", aif: "audio/aiff", aiff: "audio/aiff", mid: "audio/midi", midi: "audio/midi", weba: "audio/webm", mp4: "video/mp4", pdf: "application/pdf"
            };
            mime = metadata.mime || mimeTypes[extension] || "application/octet-stream";
          }
        }
        if (typeof backendSource === "string") {
          const serverResponse = await serverRuntime.execute({
            source: backendSource,
            url: url,
            method: method,
            headers: requestHeaders || [],
            body: requestBody ?? null,
            env: backendRouter?.env || {},
            params: backendParams || {},
            onError: message => log("error", ["[server iframe]", message])
          });
          status = serverResponse.status;
          mime = serverResponse.headers.get("content-type") || mime;
          body = method === "HEAD" ? null : await serverResponse.arrayBuffer();
          backendSource = null;
        }
      } catch (error) {
        status = error instanceof TypeError && /not found/i.test(error.message) ? 404 : 400;
        log("error", ["[backend bridge] request processing failed", {
          id: id,
          path: path,
          method: method,
          message: error?.message || String(error),
          stack: error?.stack
        }]);
      }
      if (data.runId !== runId) return;
      log("info", ["[backend bridge] response", {
        id: id,
        path: path,
        method: method,
        status,
        hasBackendSource: typeof backendSource === "string",
        backendSourceLength: typeof backendSource === "string" ? backendSource.length : null
      }]);
      clientSecure?.send({
        __webPlaygroundFetch: true,
        sessionId,
        runId: data.runId,
        id: id,
        status,
        body,
        headers: { "Content-Type": mime }
      }).catch(error => log("error", ["[client secure channel]", error?.message || String(error)]));
      return;
    }
    if (data.__webPlayground === true &&
        ["log", "info", "warn", "error"].includes(data.level) &&
        Array.isArray(data.args) && data.args.length <= 100) {
      log(data.level, data.args);
    }
  };

  cleanup = async () => {
    unregisterBeforeLeave?.();
    unregisterBeforeLeave = null;
    controller.abort();
    closeExplorerContextMenu();
    if (imageEditorOverlay.isOpen) {
      imageEditorOverlay.close("unmount");
      await imageEditorCloseTask;
    } else {
      await cleanupImageEditorSession();
    }
    imageEditorOverlay.remove();
    await editorCleanup?.();
    editorCleanup = null;
    frame.srcdoc = "";
    clientSecure?.close();
    clientSecure = null;
    clientChannel?.port2.close();
    clientChannel = null;
    serverRuntime.dispose();
    analysisEditor?.remove();
    analysisEditor = null;
    previewBlobUrls.forEach(url => URL.revokeObjectURL(url));
    previewBlobUrls = [];
    if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    imagePreviewUrl = null;
    if (svgPreviewUrl) URL.revokeObjectURL(svgPreviewUrl);
    svgPreviewUrl = null;
    editor = null;
    fsWriteQueue.finally(() => fs.close()).catch(error => console.warn("[web-playground] VFSの終了に失敗しました。", error));
  };
  if (restrictedMode && typeof context.complete === "function") {
    const actions = $(".playground-actions", root);
    const saveButton = document.createElement("button");
    saveButton.type = "button";
    saveButton.className = "primary tool-button-primary";
    saveButton.textContent = "保存して閉じる";
    saveButton.addEventListener("click", async () => {
      saveButton.disabled = true;
      try { saveCurrent(); await context.complete({ files: await readProjectSnapshot() }); }
      catch (error) { setStatus("保存できませんでした: " + error.message, true); saveButton.disabled = false; }
    }, { signal });
    actions?.append(saveButton);
  }
  renderTabs();
  refreshProjectSelect();
  saveProjectState();

  const beforeNavigate = async () => {
    if (!dirty) return true;
    if (!Dialog) {
      console.error("[web-playground] 共通 Dialog API が利用できません。");
      return false;
    }
    return Dialog.confirm(
      "変更内容が保存されていません。このページを離れると失われます。",
      {
        title: "未保存の変更",
        confirmText: "ページを離れる",
        cancelText: "編集を続ける"
      }
    );
  };
  unregisterBeforeLeave = window.spaRouter?.beforeLeave({
    beforeNavigate,
    beforeUnload: () => dirty,
  }) || null;

  if (pendingImageResult?.target?.type === "web-playground") {
    try {
      await storeImageEditorResult(pendingImageResult);
    } catch (error) {
      setStatus("編集結果の取り込みに失敗しました: " + error.message, true);
    }
    storage?.delete("imageEditor:result");
  }
  if (!restrictedMode) run();
};

const mount = context => init(context);

const unmount = () => {
  const task = cleanup?.();
  cleanup = null;
  return task;
};

export { init, mount, unmount };
