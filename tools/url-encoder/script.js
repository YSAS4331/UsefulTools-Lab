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
  const copyButton = $("#url-copy");

  const controller = new AbortController();
  const { signal } = controller;

  const updateModeHelp = () => {
    modeHelp.textContent = mode.value === "query"
      ? "URLの ? 以降にある各パラメータの値だけを変換します。キー名やURLの構造は維持します。"
      : "入力された各行を encodeURIComponent / decodeURIComponent で変換します。";
  };

  const run = (direction) => {
    const lines = input.value.split(/\r?\n/);
    const results = [];
    let successCount = 0;
    const errors = [];

    lines.forEach((line, index) => {
      if (!line.trim()) {
        results.push("");
        return;
      }

      try {
        results.push(transformLine(line, direction, mode.value));
        successCount++;
      } catch (error) {
        results.push(line);
        errors.push(`${index + 1}行目: ${error.message || "変換できませんでした"}`);
      }
    });

    output.value = results.join("\n");
    copyButton.disabled = successCount === 0;

    if (errors.length) {
      status.textContent = `${successCount}件成功、${errors.length}件失敗。\n${errors.join(" / ")}`;
      status.dataset.state = "error";
    } else {
      status.textContent = `${successCount}件を${direction === "encode" ? "エンコード" : "デコード"}しました。`;
      status.dataset.state = "success";
    }
  };

  encodeButton.addEventListener("click", () => run("encode"), { signal });
  decodeButton.addEventListener("click", () => run("decode"), { signal });

  mode.addEventListener("change", updateModeHelp, { signal });

  clearButton.addEventListener("click", () => {
    input.value = "";
    output.value = "";
    status.textContent = "";
    delete status.dataset.state;
    copyButton.disabled = true;
    input.focus();
  }, { signal });

  copyButton.addEventListener("click", async () => {
    if (!output.value) return;

    try {
      await navigator.clipboard.writeText(output.value);
      status.textContent = "変換結果をコピーしました。";
      status.dataset.state = "success";
    } catch {
      output.focus();
      output.select();
      status.textContent = "自動コピーできませんでした。結果を選択したので手動でコピーしてください。";
      status.dataset.state = "error";
    }
  }, { signal });

  updateModeHelp();
  cleanup = () => controller.abort();
}

export function unmount() {
  cleanup?.();
  cleanup = null;
}
