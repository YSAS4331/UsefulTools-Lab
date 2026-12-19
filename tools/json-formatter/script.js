import { initEditors, loadEditor2 } from "/assets/scripts/editor2.js";

const $ = (selector, root = document) => root.querySelector(selector);
let cleanup = null;

const sortObjectKeys = value => {
  if (Array.isArray(value)) return value.map(sortObjectKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort((a, b) => a.localeCompare(b, "en"))
        .map(key => [key, sortObjectKeys(value[key])])
    );
  }
  return value;
};

const init = async () => {
  cleanup?.();
  const root = $("#tool.json-formatter");
  if (!root) return;

  try {
    await loadEditor2();
  } catch (error) {
    const status = $("#json-status", root);
    if (status) {
      status.textContent = "Editor2の読み込みに失敗しました: " + error.message;
      status.setAttribute("state", "error");
    }
    console.error("[json-formatter] Editor2の読み込みに失敗しました。", error);
    return;
  }
  if (!root.isConnected) return;

  const input = $("#json-input", root);
  const output = $("#json-output", root);
  const status = $("#json-status", root);
  const formatButton = $("#format-json", root);
  const minifyButton = $("#minify-json", root);
  const sortSwitch = $("#sort-keys", root);

  const controller = new AbortController();
  const {signal} = controller;

  const editorCleanup = await initEditors([input, output]);
  const getIndent = () => input.editorSettings?.indent?.insertSpaces === false
    ? "\t"
    : input.editorSettings?.indent?.tabSize ?? 2;

  const transform = compact => {
    const source = input.value.trim();
    if (!source) {
      output.value = "";
      status.textContent = "JSONを入力してください。";
      status.removeAttribute("state");
      return;
    }

    try {
      let value = JSON.parse(source);
      if (sortSwitch.checked) value = sortObjectKeys(value);
      output.value = JSON.stringify(value, null, compact ? 0 : getIndent());
      output.refresh();
      status.textContent = compact ? "JSONを圧縮しました。" : "JSONを整形しました。";
      status.setAttribute("state", "success");
    } catch (error) {
      output.value = "";
      output.refresh();
      status.textContent = "JSONの構文エラー: " + error.message;
      status.setAttribute("state", "error");
    }
  };

  formatButton.addEventListener("click", () => transform(false), {signal});
  minifyButton.addEventListener("click", () => transform(true), {signal});

  input.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      transform(false);
    }
  }, {signal});

  cleanup = () => {
    controller.abort();
    editorCleanup();
  };
};

const unmount = () => {
  cleanup?.();
  cleanup = null;
};

export {init, unmount};
