let cleanup = null;

async function mount(context) {
  const { root, signal } = context;
  const canvas = root.querySelector("#word-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const keyboardCanvas = root.querySelector("#keyboard-canvas");
  if (!keyboardCanvas) return;
  const keyboardCtx = keyboardCanvas.getContext("2d");
  const duration = 60;
  let remaining = duration;
  let textBank = [];
  let availableTexts = [];
  let prompts = [];
  let index = 0;
  let typed = "";
  let startedAt = 0;
  let timer = null;
  let running = false;
  let finished = false;
  let loadError = false;
  let showFurigana = false;
  let attempts = 0;
  let mistakes = 0;
  let correctKeystrokes = 0;
  let completedCount = 0;
  let elapsedSeconds = 0;
  let reviewWords = [];
  let reviewMode = false;
  let reviewIndex = 0;
  let reviewButtonRect = null;
  const furiganaToggle = root.querySelector("#furigana-toggle");
  const keyboardToggle = root.querySelector("#keyboard-toggle");
  furiganaToggle?.addEventListener("change", () => {
    showFurigana = furiganaToggle.checked;
    draw();
  }, { signal });
  keyboardToggle?.addEventListener("change", () => {
    keyboardCanvas.hidden = !keyboardToggle.checked;
    draw();
  }, { signal });

  const kanaMap = {
    あ:["a"], い:["i"], う:["u"], え:["e"], お:["o"],
    か:["ka"], き:["ki"], く:["ku"], け:["ke"], こ:["ko"],
    さ:["sa"], し:["si","shi"], す:["su"], せ:["se"], そ:["so"],
    た:["ta"], ち:["ti","chi"], つ:["tu","tsu"], て:["te"], と:["to"],
    な:["na"], に:["ni"], ぬ:["nu"], ね:["ne"], の:["no"],
    は:["ha"], ひ:["hi"], ふ:["hu","fu"], へ:["he"], ほ:["ho"],
    ま:["ma"], み:["mi"], む:["mu"], め:["me"], も:["mo"],
    や:["ya"], ゆ:["yu"], よ:["yo"],
    ら:["ra"], り:["ri"], る:["ru"], れ:["re"], ろ:["ro"],
    わ:["wa"], を:["wo"], ん:["n","nn"],
    が:["ga"], ぎ:["gi"], ぐ:["gu"], げ:["ge"], ご:["go"],
    ざ:["za"], じ:["zi","ji"], ず:["zu"], ぜ:["ze"], ぞ:["zo"],
    だ:["da"], ぢ:["di","ji","dji"], づ:["du","zu","dzu"], で:["de"], ど:["do"],
    ば:["ba"], び:["bi"], ぶ:["bu"], べ:["be"], ぼ:["bo"],
    ぱ:["pa"], ぴ:["pi"], ぷ:["pu"], ぺ:["pe"], ぽ:["po"],
    ぁ:["xa","la"], ぃ:["xi","li"], ぅ:["xu","lu"], ぇ:["xe","le"], ぉ:["xo","lo"],
    ゃ:["xya","lya"], ゅ:["xyu","lyu"], ょ:["xyo","lyo"], ゎ:["xwa","lwa"],
    ゕ:["xka","lka"], ゖ:["xke","lke"], ゔ:["vu"]
  };

  const digraphMap = {
    きゃ:["kya"], きゅ:["kyu"], きょ:["kyo"],
    しゃ:["sha","sya"], しゅ:["shu","syu"], しょ:["sho","syo"],
    ちゃ:["cha","tya","cya"], ちゅ:["chu","tyu","cyu"], ちょ:["cho","tyo","cyo"],
    にゃ:["nya"], にゅ:["nyu"], にょ:["nyo"],
    ひゃ:["hya"], ひゅ:["hyu"], ひょ:["hyo"],
    みゃ:["mya"], みゅ:["myu"], みょ:["myo"],
    りゃ:["rya"], りゅ:["ryu"], りょ:["ryo"],
    ぎゃ:["gya"], ぎゅ:["gyu"], ぎょ:["gyo"],
    じゃ:["ja","jya","zya"], じゅ:["ju","jyu","zyu"], じょ:["jo","jyo","zyo"],
    ぢゃ:["dya"], ぢゅ:["dyu"], ぢょ:["dyo"],
    びゃ:["bya"], びゅ:["byu"], びょ:["byo"],
    ぴゃ:["pya"], ぴゅ:["pyu"], ぴょ:["pyo"],
    いぇ:["ye"], うぃ:["wi","whi"], うぇ:["we","whe"], うぉ:["who"],
    きぇ:["kye"], ぎぇ:["gye"],
    しぇ:["she","sye"], じぇ:["je","jye","zye"], ちぇ:["che","tye","cye"],
    にぇ:["nye"], ひぇ:["hye"], びぇ:["bye"], ぴぇ:["pye"], みぇ:["mye"], りぇ:["rye"],
    てぃ:["thi","texi","teli"], でぃ:["dhi","dexi","deli"],
    とぅ:["twu","toxu","tolu"], どぅ:["dwu","doxu","dolu"],
    てゅ:["thu","texyu","telyu"], でゅ:["dhu","dexyu","delyu"],
    どゃ:["dya"], どゅ:["dyu"], どょ:["dyo"],
    つぁ:["tsa","tuxa","tula"], つぃ:["tsi","tuxi","tuli"], つぇ:["tse","tuxe","tule"], つぉ:["tso","tuxo","tulo"],
    ふぁ:["fa","fwa"], ふぃ:["fi","fwi"], ふぇ:["fe","fwe"], ふぉ:["fo","fwo"], ふゅ:["fyu"],
    くぁ:["kwa","qa"], くぃ:["kwi","qi"], くぇ:["kwe","qe"], くぉ:["kwo","qo"],
    ぐぁ:["gwa"], ぐぃ:["gwi"], ぐぇ:["gwe"], ぐぉ:["gwo"],
    すぃ:["swi","suxi","suli"], ずぃ:["zwi","zuxi","zuli"],
    ゔぁ:["va"], ゔぃ:["vi"], ゔぇ:["ve"], ゔぉ:["vo"], ゔゅ:["vyu"]
  };

  const unique = values => [...new Set(values)];
  const firstVowel = value => value.match(/[aeiou]/)?.[0] || "";

  function toRomajiLayers(hira) {
    const keyboard = [];
    const display = [];

    for (let i = 0; i < hira.length; i++) {
      const current = hira[i];
      const next = hira[i + 1] || "";
      const pair = current + next;
      let options;
      let preferred;

      if (current === "っ") {
        const followingPair = next + (hira[i + 2] || "");
        const following = digraphMap[followingPair] || kanaMap[next] || [];
        const doubled = unique(["xtu", "ltu", "xtsu", "ltsu", ...following.flatMap(value => {
          if (!value) return [];
          if (value.startsWith("ch")) return ["t", "c"];
          return /^[bcdfghjklmnpqrstvwxyz]/.test(value) ? [value[0]] : [];
        })]);
        options = doubled;
        preferred = doubled.find(value => value.length === 1) || "xtu";
      } else if (current === "ん") {
        const afterPair = digraphMap[next + (hira[i + 2] || "")] || [];
        const after = afterPair[0] || kanaMap[next]?.[0] || "";
        options = i === hira.length - 1 || /^[aiueoyn]/.test(after)
          ? ["nn", "n\\u0027", "xn"]
          : ["n", "nn", "n\\u0027", "xn"];
        preferred = "n";
      } else if (digraphMap[pair]) {
        const base = kanaMap[current] || [];
        const small = kanaMap[next] || [];
        const splitSpellings = base.flatMap(baseValue =>
          small.flatMap(smallValue =>
            /^(?:x|l)/.test(smallValue) ? [baseValue + smallValue] : []
          )
        );
        options = unique([...digraphMap[pair], ...splitSpellings]);
        preferred = digraphMap[pair][0];
        i++;
      } else if (current === "ー") {
        options = ["-"];
        preferred = "-";
      } else {
        options = kanaMap[current] || [current];
        preferred = options[0];
      }

      keyboard.push(options);
      display.push(preferred);
    }

    return { keyboard, display };
  }

  function getTypingState(keyboardTokens, displayTokens, input) {
    const nextLetters = new Set();
    const memo = new Set();
    let complete = false;
    let valid = false;
    let displayRemainder = "";

    function visit(tokenIndex, inputIndex) {
      const stateKey = tokenIndex + ":" + inputIndex;
      if (memo.has(stateKey)) return;
      memo.add(stateKey);

      if (tokenIndex >= keyboardTokens.length) {
        if (inputIndex === input.length) complete = true;
        return;
      }

      const rest = input.slice(inputIndex);
      for (const option of keyboardTokens[tokenIndex]) {
        if (rest.length <= option.length && option.startsWith(rest)) {
          valid = true;
          if (rest.length < option.length) {
            nextLetters.add(option[rest.length]);
            if (!displayRemainder) {
              displayRemainder = option.slice(rest.length) + displayTokens.slice(tokenIndex + 1).join("");
            }
          } else {
            visit(tokenIndex + 1, inputIndex + option.length);
          }
        } else if (rest.startsWith(option)) {
          visit(tokenIndex + 1, inputIndex + option.length);
        }
      }
    }

    if (input.length === 0) displayRemainder = displayTokens.join("");
    visit(0, 0);
    if (!displayRemainder) {
      const consumed = input.length;
      displayRemainder = displayTokens.join("").slice(consumed);
    }
    return { valid: input.length === 0 || valid, complete, nextLetters, displayRemainder };
  }

  function shuffleTexts(items) {
    const shuffled = [...items];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }

  const phases = [
    { label: "PHASE 1", min: 2, max: 2 },
    { label: "PHASE 2", min: 3, max: 3 },
    { label: "PHASE 3", min: 4, max: 4 },
    { label: "PHASE 4", min: 5, max: 6 },
    { label: "PHASE 5", min: 7, max: Infinity }
  ];

  function getPhase(promptNumber) {
    return phases[Math.min(Math.floor(promptNumber / 5), phases.length - 1)];
  }

  function makePrompt(promptNumber) {
    if (!availableTexts.length) return null;

    const phase = getPhase(promptNumber);
    let candidates = availableTexts.filter(item => {
      const length = [...item.text].length;
      return length >= phase.min && length <= phase.max;
    });

    // 該当する長さが残っていない場合は、次に長い問題を優先する。
    if (!candidates.length) {
      candidates = availableTexts.filter(item => [...item.text].length > phase.max);
    }
    if (!candidates.length) candidates = availableTexts;

    const selected = candidates[Math.floor(Math.random() * candidates.length)];
    availableTexts.splice(availableTexts.indexOf(selected), 1);
    return {
      text: selected.text,
      read: selected.read,
      description: selected.description || "",
      layers: toRomajiLayers(selected.read)
    };
  }

  const makePrompts = (count = 1) => {
    const result = [];
    for (let i = 0; i < count; i++) {
      const prompt = makePrompt(prompts.length + result.length);
      if (!prompt) break;
      result.push(prompt);
    }
    return result;
  };
  const currentLayers = () => prompts[index]?.layers || { keyboard: [], display: [] };
  const typingState = () => {
    const layers = currentLayers();
    return getTypingState(layers.keyboard, layers.display, typed);
  };

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(280, canvas.clientWidth);
    const height = canvas.clientHeight || 280;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const keyboardWidth = Math.max(280, keyboardCanvas.clientWidth);
    const keyboardHeight = keyboardCanvas.clientHeight || 170;
    keyboardCanvas.width = Math.round(keyboardWidth * dpr);
    keyboardCanvas.height = Math.round(keyboardHeight * dpr);
    keyboardCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const styles = getComputedStyle(canvas);
    const primary = styles.getPropertyValue("--text-primary").trim() || getComputedStyle(document.body).color;
    const muted = styles.getPropertyValue("--text-tertiary").trim() || "#888";
    const accent = styles.getPropertyValue("--accent").trim() || "#16a34a";
    ctx.clearRect(0, 0, width, height);
    ctx.textBaseline = "middle";
    drawKeyboard(keyboardCtx, keyboardWidth, keyboardHeight, primary, muted, accent);

    ctx.textAlign = "left";
    ctx.font = "600 13px system-ui,sans-serif";
    ctx.fillStyle = muted;
    const currentPhase = getPhase(index);
    ctx.fillText(loadError ? "LOAD ERROR" : finished ? "FINISHED" : running ? currentPhase.label : "READY", 24, 28);

    ctx.textAlign = "left";
    ctx.font = "700 25px system-ui,sans-serif";
    ctx.fillStyle = primary;
    ctx.fillText("タイピング練習", 24, 70);
    ctx.font = "400 12px system-ui,sans-serif";
    ctx.fillStyle = muted;
    ctx.fillText("日本語のお題をローマ字で入力しよう", 24, 96);

    ctx.textAlign = "right";
    ctx.font = "700 20px ui-monospace,monospace";
    ctx.fillStyle = primary;
    ctx.fillText(String(remaining).padStart(2, "0"), width - 24, 28);

    if (loadError) {
      ctx.textAlign = "center";
      ctx.font = "600 14px system-ui,sans-serif";
      ctx.fillStyle = muted;
      ctx.fillText("texts.json を読み込めませんでした", width / 2, height / 2);
      return;
    }
    if (reviewMode) {
      const item = reviewWords[reviewIndex];
      ctx.textAlign = "center";
      ctx.font = "600 12px system-ui,sans-serif";
      ctx.fillStyle = muted;
      ctx.fillText("WORD REVIEW", width / 2, 68);
      ctx.font = "700 30px system-ui,sans-serif";
      ctx.fillStyle = primary;
      ctx.fillText(item?.text || "復習する単語はありません", width / 2, 126, width - 40);
      if (item) {
        ctx.font = "500 15px system-ui,sans-serif";
        ctx.fillStyle = muted;
        ctx.fillText(item.read || "", width / 2, 166, width - 40);
        ctx.font = "400 13px system-ui,sans-serif";
        ctx.fillStyle = primary;
        const description = item.description || "意味の説明はありません。";
        const words = [];
        let line = "";
        for (const character of description) {
          if (line && ctx.measureText(line + character).width > width - 56) {
            words.push(line);
            line = character;
          } else line += character;
        }
        if (line) words.push(line);
        words.slice(0, 3).forEach((value, i) => ctx.fillText(value, width / 2, 205 + i * 21, width - 56));
      }
      ctx.font = "500 12px system-ui,sans-serif";
      ctx.fillStyle = muted;
      ctx.fillText(`${reviewIndex + 1} / ${reviewWords.length}`, width / 2, height - 48);
      ctx.fillText("← → で移動　R / Esc で戻る", width / 2, height - 24);
      canvas.setAttribute("aria-label", item ? `復習 ${reviewIndex + 1}件目。お題 ${item.text}。読み ${item.read}。意味 ${item.description}。` : "復習する単語はありません");
      return;
    }
    if (finished) {
      const accuracy = attempts ? Math.round((correctKeystrokes / attempts) * 100) : 100;
      const minutes = Math.max(elapsedSeconds / 60, 1 / 60);
      const wpm = Math.round(correctKeystrokes / 5 / minutes);
      ctx.textAlign = "center";
      ctx.font = "700 27px system-ui,sans-serif";
      ctx.fillStyle = primary;
      ctx.fillText("RESULT", width / 2, 48);
      ctx.font = "400 12px system-ui,sans-serif";
      ctx.fillStyle = muted;
      ctx.fillText("60秒間の記録", width / 2, 72);

      const stats = [
        { label: "入力した問題", value: String(completedCount), suffix: "問" },
        { label: "正確率", value: String(accuracy), suffix: "%" },
        { label: "WPM", value: String(wpm), suffix: "" },
        { label: "入力ミス", value: String(mistakes), suffix: "回" }
      ];
      const cardWidth = Math.min(190, (width - 60) / 2);
      const cardHeight = 56;
      const gapX = 12;
      const gapY = 8;
      const startX = width / 2 - cardWidth - gapX / 2;
      const startY = 92;
      stats.forEach((stat, i) => {
        const x = startX + (i % 2) * (cardWidth + gapX);
        const y = startY + Math.floor(i / 2) * (cardHeight + gapY);
        ctx.fillStyle = "rgba(127,127,127,0.08)";
        ctx.beginPath();
        ctx.roundRect(x, y, cardWidth, cardHeight, 9);
        ctx.fill();
        ctx.textAlign = "center";
        ctx.font = "400 11px system-ui,sans-serif";
        ctx.fillStyle = muted;
        ctx.fillText(stat.label, x + cardWidth / 2, y + 16);
        ctx.font = "700 23px ui-monospace,SFMono-Regular,monospace";
        ctx.fillStyle = primary;
        ctx.fillText(stat.value + stat.suffix, x + cardWidth / 2, y + 40);
      });

      const buttonWidth = Math.min(230, width - 48);
      const buttonHeight = 36;
      const buttonX = (width - buttonWidth) / 2;
      const buttonY = height - buttonHeight - 12;
      reviewButtonRect = { x: buttonX, y: buttonY, width: buttonWidth, height: buttonHeight };
      ctx.beginPath();
      ctx.roundRect(buttonX, buttonY, buttonWidth, buttonHeight, 8);
      ctx.fillStyle = reviewWords.length ? accent : "rgba(127,127,127,0.12)";
      ctx.fill();
      ctx.textAlign = "center";
      ctx.font = "600 13px system-ui,sans-serif";
      ctx.fillStyle = reviewWords.length ? "#fff" : muted;
      ctx.fillText(reviewWords.length ? `出題単語を復習する（${reviewWords.length}）` : "復習できる単語はありません", width / 2, buttonY + buttonHeight / 2 + 0.5);
      ctx.font = "400 11px system-ui,sans-serif";
      ctx.fillStyle = muted;
      ctx.fillText("SPACE キーでもう一度", width / 2, buttonY - 13);
      canvas.setAttribute("aria-label", `リザルト。入力した問題 ${completedCount}問、正確率 ${accuracy}パーセント、WPM ${wpm}、入力ミス ${mistakes}回。Rキーで出題された単語を復習、Spaceキーでもう一度プレイできます。`);
      return;
    }
    if (!running) {
      ctx.textAlign = "center";
      ctx.font = "600 16px system-ui,sans-serif";
      ctx.fillStyle = muted;
      ctx.fillText("SPACE キーでスタート", width / 2, height / 2);
      canvas.setAttribute("aria-label", "Spaceキーでタイピングゲームを開始。制限時間60秒。");
      return;
    }

    const japanese = prompts[index]?.text || "";
    const state = typingState();
    const roman = typed + state.displayRemainder;
    ctx.textAlign = "center";
    ctx.font = "600 28px system-ui,sans-serif";
    ctx.fillStyle = primary;
    if (showFurigana) {
      ctx.font = "500 14px system-ui,sans-serif";
      ctx.fillStyle = muted;
      ctx.fillText(prompts[index]?.read || "", width / 2, height * 0.235, width - 40);
    }
    ctx.font = "600 28px system-ui,sans-serif";
    ctx.fillStyle = primary;
    ctx.fillText(japanese, width / 2, height * (showFurigana ? 0.32 : 0.30), width - 40);

    ctx.font = "600 18px ui-monospace,SFMono-Regular,monospace";
    const completed = roman.slice(0, typed.length);
    const rest = roman.slice(typed.length);
    const completedWidth = ctx.measureText(completed).width;
    const restWidth = ctx.measureText(rest).width;
    const totalWidth = completedWidth + restWidth;
    const startX = (width - totalWidth) / 2;
    ctx.textAlign = "left";
    ctx.fillStyle = accent;
    ctx.fillText(completed, startX, height * 0.43);
    ctx.fillStyle = primary;
    ctx.fillText(rest, startX + completedWidth, height * 0.43);

    const description = prompts[index]?.description || "";
    let descriptionLineCount = 0;
    if (description) {
      ctx.textAlign = "center";
      ctx.font = "400 12px system-ui,sans-serif";
      ctx.fillStyle = muted;
      const maxWidth = width - 48;
      const lines = [];
      let line = "";
      for (const character of description) {
        const candidate = line + character;
        if (line && ctx.measureText(candidate).width > maxWidth) {
          lines.push(line);
          line = character;
        } else {
          line = candidate;
        }
      }
      if (line) lines.push(line);
      const visibleLines = lines.slice(0, 2);
      descriptionLineCount = visibleLines.length;
      visibleLines.forEach((value, lineIndex) => {
        ctx.fillText(value, width / 2, height * 0.56 + lineIndex * 19, maxWidth);
      });
    }

    const nextPrompt = prompts[index + 1];
    if (nextPrompt) {
      ctx.textAlign = "center";
      ctx.font = "600 10px system-ui,sans-serif";
      ctx.fillStyle = muted;
      ctx.fillText("NEXT", width / 2, height * 0.75);
      ctx.font = "500 16px system-ui,sans-serif";
      ctx.fillStyle = primary;
      ctx.fillText(nextPrompt.text, width / 2, height * 0.83, width - 48);
    }
    canvas.setAttribute("aria-label", "お題: " + japanese + "。ローマ字: " + roman + "。" + description + (nextPrompt ? "。次のお題: " + nextPrompt.text : "") + "。残り" + remaining + "秒");
  }

  function drawKeyboard(kctx, width, height, primary, muted, accent) {
    const unit = 43;
    const gap = 5;
    const keyHeight = 29;
    const rowGap = 6;
    const rows = [
      [["Esc",1],["F1",1],["F2",1],["F3",1],["F4",1],["F5",1],["F6",1],["F7",1],["F8",1],["F9",1],["F10",1],["F11",1],["F12",1],["PrtSc",1.25],["ScrLk",1.25],["Pause",1.25]],
      [["半角",1.2],["1",1],["2",1],["3",1],["4",1],["5",1],["6",1],["7",1],["8",1],["9",1],["0",1],["-",1],["^",1],["\\",1],["Backspace",2.1]],
      [["Tab",1.55],["Q",1],["W",1],["E",1],["R",1],["T",1],["Y",1],["U",1],["I",1],["O",1],["P",1],["@",1],["[",1]],
      [["Caps",1.9],["A",1],["S",1],["D",1],["F",1],["G",1],["H",1],["J",1],["K",1],["L",1],[";",1],[":",1],["]",1],["Enter",1.6]],
      [["Shift",2.35],["Z",1],["X",1],["C",1],["V",1],["B",1],["N",1],["M",1],[",",1],[".",1],["/",1],["\\",1],["Shift",2.35]],
      [["Ctrl",1.45],["Win",1.35],["Alt",1.35],["無変換",1.35],["Space",5.6],["変換",1.35],["かな",1.35],["Alt",1.35],["Win",1.35],["Menu",1.2],["Ctrl",1.45]]
    ];
    const naturalWidth = Math.max(...rows.map(row => row.reduce((sum, key) => sum + key[1], 0) * unit + (row.length - 1) * gap));
    const scale = Math.min(1, (width - 24) / naturalWidth);
    const keyW = unit * scale;
    const keyH = keyHeight * scale;
    const scaledGap = gap * scale;
    const scaledRowGap = rowGap * scale;
    const totalHeight = rows.length * keyH + (rows.length - 1) * scaledRowGap;
    const top = height - totalHeight - 14;
    const nextKeys = running ? typingState().nextLetters : new Set();

    rows.forEach((row, rowIndex) => {
      const rowUnits = row.reduce((sum, key) => sum + key[1], 0);
      const rowWidth = rowUnits * keyW + (row.length - 1) * scaledGap;
      let x = (width - rowWidth) / 2;
      const y = top + rowIndex * (keyH + scaledRowGap);
      row.forEach(([label, units]) => {
        const w = units * keyW;
        const active = label.length === 1 && nextKeys.has(label.toLowerCase());
        kctx.beginPath();
        kctx.roundRect(x, y, w, keyH, 5 * scale);
        kctx.fillStyle = active ? accent : "rgba(127,127,127,0.09)";
        kctx.fill();
        kctx.strokeStyle = active ? accent : "rgba(127,127,127,0.24)";
        kctx.lineWidth = 1;
        kctx.stroke();
        kctx.fillStyle = active ? "#fff" : muted || primary;
        kctx.font = `600 ${Math.max(6, (label.length > 5 ? 8 : label.length > 3 ? 9 : 11) * scale)}px system-ui,sans-serif`;
        kctx.textAlign = "center";
        kctx.fillText(label, x + w / 2, y + keyH / 2 + 0.5, w - 3);
        x += w + scaledGap;
      });
    });
  }

  function reset() {
    clearInterval(timer);
    running = false;
    finished = false;
    remaining = duration;
    availableTexts = shuffleTexts(textBank);
    prompts = [];
    prompts.push(...makePrompts(2));
    index = 0;
    typed = "";
    startedAt = 0;
    attempts = 0;
    mistakes = 0;
    correctKeystrokes = 0;
    completedCount = 0;
    elapsedSeconds = 0;
    reviewWords = [];
    reviewMode = false;
    reviewIndex = 0;
    draw();
  }

  function rememberVisiblePrompts() {
    for (const item of [prompts[index], prompts[index + 1]]) {
      if (item && !reviewWords.some(word => word.text === item.text)) {
        reviewWords.push({ text: item.text, read: item.read, description: item.description });
      }
    }
  }

  function finish() {
    clearInterval(timer);
    if (startedAt) {
      elapsedSeconds = Math.max(1, Math.min(duration, Math.ceil((Date.now() - startedAt) / 1000)));
    }
    running = false;
    finished = true;
    draw();
  }

  function start() {
    if (running || loadError || !textBank.length) return;
    if (finished) reset();
    running = true;
    startedAt = Date.now();
    rememberVisiblePrompts();
    draw();
    timer = setInterval(() => {
      remaining = Math.max(0, duration - Math.floor((Date.now() - startedAt) / 1000));
      if (remaining <= 0) finish();
      else draw();
    }, 100);
  }

  function advance() {
    completedCount++;
    index++;
    if (index >= prompts.length - 1 && availableTexts.length) {
      prompts.push(...makePrompts(1));
    }
    if (index >= prompts.length) {
      finish();
      return;
    }
    typed = "";
    rememberVisiblePrompts();
    draw();
  }

  canvas.addEventListener("click", event => {
    if (!finished || reviewMode || !reviewButtonRect || !reviewWords.length) return;
    const bounds = canvas.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    const button = reviewButtonRect;
    if (x < button.x || x > button.x + button.width || y < button.y || y > button.y + button.height) return;
    reviewMode = true;
    reviewIndex = 0;
    draw();
  }, { signal });

  canvas.addEventListener("pointermove", event => {
    if (!finished || reviewMode || !reviewButtonRect) {
      canvas.style.cursor = "default";
      return;
    }
    const bounds = canvas.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    const button = reviewButtonRect;
    canvas.style.cursor = x >= button.x && x <= button.x + button.width && y >= button.y && y <= button.y + button.height && reviewWords.length ? "pointer" : "default";
  }, { signal });

  document.addEventListener("keydown", event => {
    if (reviewMode) {
      if (event.code === "Escape" || event.key.toLowerCase() === "r") {
        event.preventDefault();
        reviewMode = false;
        draw();
      } else if (event.code === "ArrowLeft" || event.code === "ArrowRight") {
        event.preventDefault();
        reviewIndex = (reviewIndex + (event.code === "ArrowRight" ? 1 : -1) + reviewWords.length) % reviewWords.length;
        draw();
      }
      return;
    }
    if (finished && event.key.toLowerCase() === "r") {
      event.preventDefault();
      if (reviewWords.length) {
        reviewMode = true;
        reviewIndex = 0;
        draw();
      }
      return;
    }
    if (event.code === "Escape") {
      if (running || finished) {
        event.preventDefault();
        reset();
      }
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === "Space") {
      event.preventDefault();
      if (!running) start();
      return;
    }
    if (finished || !running || !/^[a-z-\u0027]$/i.test(event.key)) return;
    event.preventDefault();
    const key = event.key.toLowerCase();
    attempts++;
    const candidate = typed + key;
    const state = getTypingState(currentLayers().keyboard, currentLayers().display, candidate);
    if (!state.valid) {
      mistakes++;
      draw();
      return;
    }
    correctKeystrokes++;
    typed = candidate;
    if (state.complete) advance();
    else draw();
  }, { signal });

  window.addEventListener("resize", draw, { signal });
  fetch(new URL("./texts.json?v=20261219-2", context.url), { signal })
    .then(response => {
      if (!response.ok) throw new Error("texts.json: " + response.status);
      return response.json();
    })
    .then(data => {
      if (!Array.isArray(data.texts) || !data.texts.length) throw new Error("texts.json has no texts");
      const seenTexts = new Set();
      textBank = data.texts.filter(item => {
        if (typeof item.text !== "string" || typeof item.read !== "string" || !item.text || !item.read) return false;
        if (seenTexts.has(item.text)) return false;
        seenTexts.add(item.text);
        return true;
      });
      if (!textBank.length) throw new Error("texts.json has no valid entries");
      reset();
    })
    .catch(error => {
      if (signal.aborted) return;
      console.error("[typing] Failed to load texts.json:", error);
      loadError = true;
      draw();
    });
  draw();

  cleanup = () => {
    clearInterval(timer);
    timer = null;
    running = false;
  };
  return cleanup;
}

function unmount() {
  cleanup?.();
  cleanup = null;
}

export { mount, unmount };
