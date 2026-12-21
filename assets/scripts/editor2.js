const EDITOR_PALETTES = Object.freeze({
  light: {"--one-bg":"#fafafa","--one-fg":"#383a42","--one-comment":"#a0a1a7","--one-keyword":"#a626a4","--one-ident":"#4078f2","--one-function":"#4078f2","--one-property":"#986801","--one-class":"#c18401","--one-constant":"#986801","--one-string":"#50a14f","--one-number":"#986801","--one-punc":"#383a42","--one-template":"#50a14f","--one-template-expr":"#986801","--one-regex":"#c18401","--one-error-fg":"#e45649","--one-error-bg":"rgba(228,86,73,.08)","--one-border":"#c0c7d1","--one-panel":"#f3f4f6","--one-panel-border":"#d7dbe1","--one-gutter":"#a0a1a7","--one-gutter-bg":"rgba(127,127,127,.035)","--one-selection":"rgba(75,145,220,.28)","--one-muted":"#858991","--one-placeholder":"#999da5"},
  dark: {"--one-bg":"#1e1e1e","--one-fg":"#d4d4d4","--one-comment":"#6a9955","--one-keyword":"#c586c0","--one-ident":"#9cdcfe","--one-function":"#dcdcaa","--one-property":"#9cdcfe","--one-class":"#4ec9b0","--one-constant":"#4fc1ff","--one-string":"#ce9178","--one-number":"#b5cea8","--one-punc":"#d4d4d4","--one-template":"#ce9178","--one-template-expr":"#dcdcaa","--one-regex":"#d16969","--one-error-fg":"#f48771","--one-error-bg":"rgba(244,135,113,.14)","--one-border":"#3c3c3c","--one-panel":"#252526","--one-panel-border":"#3c3c3c","--one-gutter":"#858585","--one-gutter-bg":"rgba(255,255,255,.035)","--one-selection":"rgba(38,79,120,.65)","--one-muted":"#858585","--one-placeholder":"#777777"},
  dracula: {"--one-bg":"#282a36","--one-fg":"#f8f8f2","--one-comment":"#6272a4","--one-keyword":"#ff79c6","--one-ident":"#8be9fd","--one-function":"#50fa7b","--one-property":"#8be9fd","--one-class":"#8be9fd","--one-constant":"#bd93f9","--one-string":"#f1fa8c","--one-number":"#bd93f9","--one-punc":"#f8f8f2","--one-template":"#f1fa8c","--one-template-expr":"#50fa7b","--one-regex":"#ffb86c","--one-error-fg":"#ff5555","--one-error-bg":"rgba(255,85,85,.14)","--one-border":"#44475a","--one-panel":"#21222c","--one-panel-border":"#44475a","--one-gutter":"#6272a4","--one-gutter-bg":"rgba(255,255,255,.035)","--one-selection":"rgba(68,71,90,.8)","--one-muted":"#a0a0ad","--one-placeholder":"#858595"},
  nord: {"--one-bg":"#2e3440","--one-fg":"#d8dee9","--one-comment":"#616e88","--one-keyword":"#81a1c1","--one-ident":"#88c0d0","--one-function":"#88c0d0","--one-property":"#8fbcbb","--one-class":"#8fbcbb","--one-constant":"#b48ead","--one-string":"#a3be8c","--one-number":"#b48ead","--one-punc":"#d8dee9","--one-template":"#a3be8c","--one-template-expr":"#88c0d0","--one-regex":"#ebcb8b","--one-error-fg":"#bf616a","--one-error-bg":"rgba(191,97,106,.16)","--one-border":"#434c5e","--one-panel":"#3b4252","--one-panel-border":"#434c5e","--one-gutter":"#616e88","--one-gutter-bg":"rgba(255,255,255,.035)","--one-selection":"rgba(76,86,106,.8)","--one-muted":"#7b88a1","--one-placeholder":"#7b88a1"}
});

const getEditor2Url = path => {
  const version = window.USEFULTOOLS_EDITOR2_VERSION;
  if (!version) throw new Error("Editor2のバージョンがload.jsから設定されていません。");
  return `https://cdn.jsdelivr.net/gh/YSAS4331/Editor2@${version}/${path}`;
};
const JSONC_MODULES_KEY = Symbol.for("UsefulTools.Editor2.JSONCModules");
export const loadJSONCParser = async () => {
  let promise = window[JSONC_MODULES_KEY];
  if (!promise) {
    promise = Promise.all([
      import(getEditor2Url("lexers/json.js")),
      import(getEditor2Url("parsers/json.js"))
    ]).then(([lexer, parser]) => ({
      JSONLexer: lexer.JSONLexer,
      JSONParser: parser.JSONParser
    })).catch(error => {
      delete window[JSONC_MODULES_KEY];
      throw error;
    });
    window[JSONC_MODULES_KEY] = promise;
  }
  return promise;
};

const MODULES_KEY = Symbol.for("UsefulTools.Editor2.Modules");
const LOAD_KEY = Symbol.for("UsefulTools.Editor2.Load");

export const loadEditor2 = async () => {
  if (customElements.get("com-editor")) return;
  let promise = window[LOAD_KEY];
  if (!promise) {
    promise = import(getEditor2Url("components/editor.js"))
      .then(() => customElements.whenDefined("com-editor"))
      .catch(error => { delete window[LOAD_KEY]; throw error; });
    window[LOAD_KEY] = promise;
  }
  await promise;
};

export const loadEditor2Modules = async () => {
  let promise = window[MODULES_KEY];
  if (!promise) {
    promise = Promise.all([
      import(getEditor2Url("lexers/javascript.js")),
      import(getEditor2Url("parsers/javascript.js")),
      import(getEditor2Url("analyzers/scope-analyzer.js")),
      import(getEditor2Url("lexers/css.js")),
      import(getEditor2Url("parsers/css.js"))
    ]).then(([jsLexer, jsParser, analyzer, cssLexer, cssParser]) => ({
      JavaScriptLexer: jsLexer.JavaScriptLexer,
      JavaScriptParser: jsParser.JavaScriptParser,
      ScopeAnalyzer: analyzer.ScopeAnalyzer,
      CSSLexer: cssLexer.CSSLexer,
      CSSParser: cssParser.CSSParser
    })).catch(error => {
      delete window[MODULES_KEY];
      throw error;
    });
    window[MODULES_KEY] = promise;
  }
  return promise;
};

export const initEditors = async (editors, options = {}) => {
  const targets = [...new Set((Array.isArray(editors) ? editors : [editors]).filter(Boolean))];
  await loadEditor2();
  if (!targets.length) return () => {};

  let indent = 2;
  let showSyntaxError = true;
  let codingTheme = "auto";
  let db = null;
  let unsubscribe = null;
  let observer = null;
  let resizeObserver = null;
  let disposed = false;

  const readSettings = async () => {
    if (!db) return;
    const store = db.store("settings");
    const [savedIndent, savedSyntax, savedTheme] = await Promise.all([
      store.get("codingIndent"), store.get("codingShowSyntaxError"), store.get("codingTheme")
    ]);
    indent = savedIndent?.value === "tab" ? "\\t" :
      ["2", "4"].includes(String(savedIndent?.value)) ? Number(savedIndent.value) : 2;
    showSyntaxError = savedSyntax?.value !== false;
    codingTheme = ["auto", "light", "dark", "dracula", "nord"].includes(savedTheme?.value) ? savedTheme.value : "auto";
  };

  const apply = () => {
    if (disposed) return;
    const theme = codingTheme === "auto"
      ? (document.documentElement.classList.contains("dark") ? "dark" : "light")
      : codingTheme;
    const palette = EDITOR_PALETTES[theme] || EDITOR_PALETTES.light;
    for (const editor of targets) {
      if (!editor.isConnected) continue;
      for (const [property, value] of Object.entries(palette)) editor.style.setProperty(property, value);
      editor.editorSettings = {
        ...options.editorSettings,
        showSyntaxError,
        indent: { tabSize: indent === "\\\\t" ? 4 : indent, insertSpaces: indent !== "\\\\t" }
      };
    }
  };

  try {
    const getDatabase = window.spaRouter?.commonStorage?.get("getDatabase");
    if (getDatabase) {
      db = await getDatabase();
      await readSettings();
      unsubscribe = db.on("change", event => {
        if (event.stores?.some(store => store === "settings")) {
          readSettings().then(apply).catch(error => console.warn("[Editor2] 設定の同期に失敗しました。", error));
        }
      });
    }
  } catch (error) {
    console.warn("[Editor2] 共通設定を読み込めませんでした。", error);
  }

  apply();

  if (typeof ResizeObserver === "function") {
    const sizes = new WeakMap();
    resizeObserver = new ResizeObserver(entries => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        const previous = sizes.get(entry.target);
        sizes.set(entry.target, { width, height });
        if (!previous || (previous.width === width && previous.height === height)) continue;
        entry.target.refresh({ mode: "layout" });
      }
    });
    for (const editor of targets) resizeObserver.observe(editor);
  }

  observer = new MutationObserver(() => {
    if (codingTheme === "auto") apply();
    else {
      for (const editor of targets) editor.refresh({ mode: "render" });
    }
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

  return () => {
    disposed = true;
    unsubscribe?.();
    unsubscribe = null;
    observer?.disconnect();
    observer = null;
    resizeObserver?.disconnect();
    resizeObserver = null;
  };
};
