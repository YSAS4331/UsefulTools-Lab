const $ = (selector) => document.querySelector(selector);

let cleanup;

function transformQueryValues(value, direction) {
  const hashIndex = value.indexOf("#");
  const beforeHash = hashIndex === -1 ? value : value.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : value.slice(hashIndex);
  const queryIndex = beforeHash.indexOf("?");

  if (queryIndex === -1) {
    throw new Error("クエリパラメータ（?以降）が見つかりません");
  }

  const prefix = beforeHash.slice(0, queryIndex + 1);
  const query = beforeHash.slice(queryIndex + 1);

  if (!query) {
    throw new Error("変換するクエリパラメータがありません");
  }

  const converted = query.split("&").map((part) => {
    if (!part) return part;
    const equalsIndex = part.indexOf("=");
    if (equalsIndex === -1) return part;

    const key = part.slice(0, equalsIndex + 1);
    const rawValue = part.slice(equalsIndex + 1);

    if (direction === "encode") {
      return key + encodeURIComponent(rawValue);
    }

    return key + decodeURIComponent(rawValue.replace(/\+/g, " "));
  });

  return prefix + converted.join("&") + hash;
}

function transformLine(value, direction, mode) {
  if (mode === "query") {
    return transformQueryValues(value, direction);
  }

  return direction === "encode"
    ? encodeURIComponent(value)
    : decodeURIComponent(value);
}

export function init() {
  cleanup?.();

  const root = $("#tool.url-encoder");
  if (!root) return;

  const input = $("#url-input");
  const output = $("#url-output");
  const mode = $("#url-mode");
  const modeHelp = $("#url-mode-help");
  const status = $("#url-status");
  const encodeButton = $("#url-encode");
  const decodeButton = $("#url-decode");
  const clearButton = $("#url-clear");

  const controller = new AbortController();
  const { signal } = controller;

  const updateModeHelp = () => {
    modeHelp.textContent = mode.value === "query"
      ? "URLの ? 以降にある各パラメータの値だけを変換します。キー名やURLの構造は維持します。"
      : "入力された各行を encodeURIComponent / decodeURIComponent で変換します。";
  };

  const renderResults = (results) => {
    output.replaceChildren();

    if (!results.length) {
      const empty = document.createElement("li");
      empty.className = "url-result-empty";
      empty.textContent = "変換結果がここに表示されます";
      output.append(empty);
      return;
    }

    results.forEach((result) => {
      const item = document.createElement("li");
      item.className = "url-result-item";
      if (result.error) item.dataset.state = "error";

      const content = document.createElement("div");
      content.className = "url-result-content";

      const value = document.createElement("code");
      value.className = "url-result-value";
      value.textContent = result.value;
      content.append(value);

      if (result.error) {
        const error = document.createElement("span");
        error.className = "url-result-error";
        error.textContent = result.error;
        content.append(error);
      }

      const copy = document.createElement("button");
      copy.className = "url-result-copy";
      copy.type = "button";
      copy.disabled = Boolean(result.error);
      copy.setAttribute("aria-label", result.line + "行目の結果をコピー");
      copy.title = "この行をコピー";
      copy.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2"></rect><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"></path></svg>';
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(result.value);
          status.textContent = result.line + "行目をコピーしました。";
          status.dataset.state = "success";
        } catch {
          status.textContent = "コピーできませんでした。";
          status.dataset.state = "error";
        }
      });

      item.append(content, copy);
      output.append(item);
    });

  };

  const run = (direction) => {
    const lines = input.value.split(/\r?\n/);
    const results = [];
    let successCount = 0;
    let errorCount = 0;

    lines.forEach((line, index) => {
      if (!line.trim()) return;

      try {
        results.push({ line: index + 1, value: transformLine(line, direction, mode.value) });
        successCount++;
      } catch (error) {
        results.push({ line: index + 1, value: line, error: error.message || "変換できませんでした" });
        errorCount++;
      }
    });

    renderResults(results);

    if (errorCount) {
      status.textContent = successCount + "件成功、" + errorCount + "件失敗しました。";
      status.dataset.state = "error";
    } else {
      status.textContent = successCount + "件を" + (direction === "encode" ? "エンコード" : "デコード") + "しました。";
      status.dataset.state = "success";
    }
  };

  encodeButton.addEventListener("click", () => run("encode"), { signal });
  decodeButton.addEventListener("click", () => run("decode"), { signal });

  mode.addEventListener("change", updateModeHelp, { signal });

  clearButton.addEventListener("click", () => {
    input.value = "";
    renderResults([]);
    status.textContent = "";
    delete status.dataset.state;
    input.focus();
  }, { signal });



  renderResults([]);
  updateModeHelp();
  cleanup = () => controller.abort();
}

export function unmount() {
  cleanup?.();
  cleanup = null;
}
