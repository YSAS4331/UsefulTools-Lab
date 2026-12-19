// Resolve project-local ES modules and expose only imported bindings to Editor2.
// Editor2 remains independent of the VFS and keeps ownership of language completion.
const normalizePath = (value, from = "") => {
  const parts = from ? from.split("/").slice(0, -1) : [];
  for (const part of String(value).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
};

const nodeName = node => {
  if (typeof node === "string") return node;
  return node?.name ?? node?.value ?? null;
};

const declarationNames = declaration => {
  if (!declaration) return [];
  if (declaration.type === "VariableDeclaration") {
    return (declaration.declarations ?? [])
      .filter(item => item.id?.type === "Identifier")
      .map(item => item.id.name);
  }
  if (["FunctionDeclaration", "ClassDeclaration"].includes(declaration.type) && declaration.id?.name) {
    return [declaration.id.name];
  }
  return [];
};

const createModuleCompletionContext = (editor, activeName, files, parserTools, editorInstances = new Map()) => {
  const { JavaScriptLexer, JavaScriptParser, ScopeAnalyzer } = parserTools;
  const cache = new Map();
  const contextId = "web-playground:project";
  let disposed = false;
  let refreshQueued = false;

  const parse = (name, source) => {
    const cached = cache.get(name);
    if (cached?.source === source) return cached.result;
    const tokens = JavaScriptLexer.tokenize(source);
    const parsed = JavaScriptParser.parse(tokens, source, { sourceType: "module" });
    const analysis = ScopeAnalyzer.analyze(parsed.ast, source);
    const result = { ...parsed, ...analysis };
    cache.set(name, { source, result });
    return result;
  };

  const resolveFile = (raw, fromName) => {
    if (typeof raw !== "string" || !raw || /^[a-z][a-z\d+.-]*:/i.test(raw) || raw.startsWith("//")) return null;
    const normalized = normalizePath(raw, fromName);
    if (!normalized) return null;
    const candidates = [normalized];
    if (!/\.[a-z\d]+$/i.test(normalized)) {
      candidates.push(normalized + ".js", normalized + ".mjs", normalized + "/index.js");
    }
    return candidates.find(name => {
      const file = files.get(name);
      return file && !file.binary && typeof file.content === "string";
    }) ?? null;
  };

  const sourceOf = statement => nodeName(statement?.source);
  const refresh = () => {
    if (disposed) return;
    const modules = new Map();
    const pending = [activeName];
    const queued = new Set(pending);

    while (pending.length) {
      const name = pending.shift();
      const file = files.get(name);
      if (!file || file.binary || typeof file.content !== "string") continue;
      try {
        const parsed = parse(name, file.content);
        const record = {
          name,
          parsed,
          symbols: new Map((parsed.symbols ?? []).map(symbol => [symbol.name, symbol])),
          classes: new Map((parsed.memberIndex?.classes ?? []).map(item => [item.name, item])),
          objects: parsed.memberIndex?.objects ?? {},
          instances: parsed.memberIndex?.instances ?? {},
          imports: new Map(),
          exports: new Map()
        };
        modules.set(name, record);

        for (const statement of parsed.ast?.body ?? []) {
          if (statement.type === "ImportDeclaration") {
            const target = resolveFile(sourceOf(statement), name);
            if (!target) continue;
            for (const specifier of statement.specifiers ?? []) {
              const local = nodeName(specifier.local);
              if (!local) continue;
              if (specifier.type === "ImportNamespaceSpecifier") {
                record.imports.set(local, { type: "namespace", target });
              } else if (specifier.type === "ImportDefaultSpecifier") {
                record.imports.set(local, { type: "named", target, imported: "default" });
              } else {
                record.imports.set(local, {
                  type: "named",
                  target,
                  imported: nodeName(specifier.imported)
                });
              }
            }
          } else if (statement.type === "ExportNamedDeclaration") {
            const target = statement.source ? resolveFile(sourceOf(statement), name) : null;
            if (statement.declaration) {
              for (const local of declarationNames(statement.declaration)) {
                record.exports.set(local, { type: "local", local });
              }
            }
            for (const specifier of statement.specifiers ?? []) {
              const local = nodeName(specifier.local);
              const exported = nodeName(specifier.exported);
              if (!exported || !local) continue;
              record.exports.set(exported, target
                ? { type: "remote", target, imported: local }
                : { type: "local", local });
            }
            if (target) pending.push(target);
          } else if (statement.type === "ExportDefaultDeclaration") {
            record.exports.set("default", {
              type: "default",
              declaration: statement.declaration
            });
          } else if (statement.type === "ExportAllDeclaration") {
            const target = resolveFile(sourceOf(statement), name);
            if (target) {
              const namespaceSpecifier = statement.specifiers?.find(item => item.type === "ExportNamespaceSpecifier");
              if (namespaceSpecifier) {
                record.exports.set(nodeName(namespaceSpecifier.exported), { type: "namespace", target });
              } else {
                record.exports.set("*", { type: "star", target });
              }
              pending.push(target);
            }
          }
        }

        // Include dependencies referenced by any import/re-export, including
        // declarations whose source nodes are represented differently by the parser.
        for (const statement of parsed.ast?.body ?? []) {
          if (!["ImportDeclaration", "ExportNamedDeclaration", "ExportAllDeclaration"].includes(statement.type)) continue;
          const target = resolveFile(sourceOf(statement), name);
          if (target && !queued.has(target)) {
            queued.add(target);
            pending.push(target);
          }
        }
      } catch (error) {
        console.warn("[web-playground] Module analysis failed:", name, error);
      }
    }

    const resolveLocal = (moduleName, localName, stack = new Set()) => {
      const record = modules.get(moduleName);
      if (!record) return null;
      const key = moduleName + "::local::" + localName;
      if (stack.has(key)) return null;
      const nextStack = new Set(stack).add(key);

      const imported = record.imports.get(localName);
      if (imported) {
        if (imported.type === "namespace") return makeNamespace(imported.target, nextStack);
        return resolveExport(imported.target, imported.imported, nextStack);
      }

      const symbol = record.symbols.get(localName);
      if (!symbol) return null;
      const initializer = symbol.initializer;
      if (initializer?.type === "Identifier") {
        const alias = resolveLocal(moduleName, initializer.name, nextStack);
        if (alias) return { ...alias, symbol: { ...symbol, name: localName } };
      }
      const classInfo = record.classes.get(localName) ?? null;
      const objectInfo = record.objects[localName] ?? null;
      const instanceClassName = record.instances[localName] ?? null;
      const instanceClass = instanceClassName ? record.classes.get(instanceClassName) ?? null : null;
      return { symbol, classInfo, objectInfo, instanceClass, instanceClassName };
    };

    const makeNamespace = (moduleName, stack = new Set()) => {
      const record = modules.get(moduleName);
      if (!record) return null;
      const members = [];
      for (const exportName of listExportNames(moduleName, new Set())) {
        const entity = resolveExport(moduleName, exportName, stack);
        if (!entity) continue;
        members.push({
          name: exportName,
          kind: entity.objectInfo || entity.classInfo || entity.instanceClass ? "property" : "property",
          object: entity.objectInfo ?? null,
          returnsThis: false,
          className: entity.classInfo?.name ?? entity.instanceClass?.name ?? null
        });
      }
      return { namespace: true, objectInfo: members };
    };

    const listExportNames = (moduleName, seen = new Set()) => {
      if (seen.has(moduleName)) return [];
      const record = modules.get(moduleName);
      if (!record) return [];
      const nextSeen = new Set(seen).add(moduleName);
      const names = new Set([...record.exports.keys()].filter(name => name !== "*"));
      for (const descriptor of record.exports.values()) {
        if (descriptor.type === "star") {
          for (const name of listExportNames(descriptor.target, nextSeen)) {
            if (name !== "default") names.add(name);
          }
        }
      }
      return [...names];
    };

    const resolveExport = (moduleName, exportName, stack = new Set()) => {
      const record = modules.get(moduleName);
      if (!record) return null;
      const key = moduleName + "::export::" + exportName;
      if (stack.has(key)) return null;
      const nextStack = new Set(stack).add(key);
      const direct = record.exports.get(exportName);
      if (direct) {
        if (direct.type === "local") return resolveLocal(moduleName, direct.local, nextStack);
        if (direct.type === "remote") return resolveExport(direct.target, direct.imported, nextStack);
        if (direct.type === "namespace") return makeNamespace(direct.target, nextStack);
        if (direct.type === "default") {
          const declaration = direct.declaration;
          const localName = declaration?.id?.name;
          if (localName) return resolveLocal(moduleName, localName, nextStack);
          return null;
        }
      }
      for (const descriptor of record.exports.values()) {
        if (descriptor.type !== "star") continue;
        const entity = resolveExport(descriptor.target, exportName, nextStack);
        if (entity) return entity;
      }
      return null;
    };

    const symbols = [];
    const classes = [];
    const objects = {};
    const instances = {};
    const active = modules.get(activeName);
    if (active) {
      for (const [localName, imported] of active.imports) {
        if (imported.type === "namespace") {
          const namespace = makeNamespace(imported.target);
          if (namespace?.objectInfo) objects[localName] = namespace.objectInfo;
          continue;
        }
        const entity = resolveExport(imported.target, imported.imported);
        if (!entity) continue;
        if (entity.symbol) symbols.push({ ...entity.symbol, name: localName });
        if (entity.classInfo) {
          classes.push({ ...entity.classInfo, name: localName });
        } else if (entity.instanceClass) {
          const className = localName + "$class";
          classes.push({ ...entity.instanceClass, name: className });
          instances[localName] = className;
        }
        if (entity.objectInfo) objects[localName] = entity.objectInfo;
        if (entity.instanceClass && !entity.classInfo) {
          const className = localName + "$class";
          instances[localName] = className;
        }
      }
    }

    editor.completion.addContext(contextId, {
      javascript: {
        symbols,
        memberIndex: { classes, objects, instances }
      }
    });
  };

  const queueRefresh = () => {
    if (refreshQueued || disposed) return;
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      refresh();
    });
  };

  const observedEditors = new Set(editorInstances.values());
  observedEditors.add(editor);
  for (const instance of observedEditors) instance.addEventListener("input", queueRefresh);
  refresh();

  return {
    refresh,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const instance of observedEditors) instance.removeEventListener("input", queueRefresh);
      editor.completion.removeContext(contextId);
    }
  };
};

export const enableModuleCompletionContext = async (editor, activeName, files, parserTools, editorInstances) => {
  const context = createModuleCompletionContext(editor, activeName, files, parserTools, editorInstances);
  const cleanup = async () => context.dispose();
  cleanup.refresh = () => context.refresh();
  return cleanup;
};
