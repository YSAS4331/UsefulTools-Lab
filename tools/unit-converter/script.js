(() => {
  const root = document.querySelector("#tool.unit-converter");
  if (!root || root.dataset.initialized) return;
  root.dataset.initialized = "true";

  const categories = {
    length: { units: [
      ["mm", "ミリメートル", 0.001], ["cm", "センチメートル", 0.01],
      ["m", "メートル", 1], ["km", "キロメートル", 1000],
      ["in", "インチ", 0.0254], ["ft", "フィート", 0.3048],
      ["yd", "ヤード", 0.9144], ["mi", "マイル", 1609.344],
      ["shaku", "尺", 10 / 33], ["sun", "寸", 10 / 330]
    ]},
    mass: { units: [
      ["mg", "ミリグラム", 0.000001], ["g", "グラム", 0.001],
      ["kg", "キログラム", 1], ["t", "トン", 1000],
      ["oz", "オンス", 0.028349523125], ["lb", "ポンド", 0.45359237]
    ]},
    area: { units: [
      ["mm²", "平方ミリメートル", 0.000001], ["cm²", "平方センチメートル", 0.0001],
      ["m²", "平方メートル", 1], ["km²", "平方キロメートル", 1000000],
      ["a", "アール", 100], ["ha", "ヘクタール", 10000],
      ["ft²", "平方フィート", 0.09290304], ["acre", "エーカー", 4046.8564224],
      ["坪", "坪", 400 / 121]
    ]},
    volume: { units: [
      ["mL", "ミリリットル", 0.001], ["L", "リットル", 1],
      ["m³", "立方メートル", 1000], ["tsp", "小さじ", 0.005],
      ["tbsp", "大さじ", 0.015], ["cup", "カップ (US)", 0.2365882365],
      ["gal", "ガロン (US)", 3.785411784], ["fl oz", "液量オンス (US)", 0.0295735295625]
    ]},
    speed: { units: [
      ["m/s", "メートル毎秒", 1], ["km/h", "キロメートル毎時", 1 / 3.6],
      ["mph", "マイル毎時", 0.44704], ["kn", "ノット", 0.514444444444]
    ]},
    temperature: { units: [
      ["°C", "摂氏"], ["°F", "華氏"], ["K", "ケルビン"]
    ]},
    time: { units: [
      ["ms", "ミリ秒", 0.001], ["s", "秒", 1], ["min", "分", 60],
      ["h", "時間", 3600], ["day", "日", 86400], ["week", "週", 604800]
    ]},
    data: { units: [
      ["B", "バイト", 1], ["kB", "キロバイト", 1000],
      ["MB", "メガバイト", 1000000], ["GB", "ギガバイト", 1000000000],
      ["TB", "テラバイト", 1000000000000], ["KiB", "キビバイト", 1024],
      ["MiB", "メビバイト", 1048576], ["GiB", "ギビバイト", 1073741824],
      ["TiB", "テビバイト", 1099511627776]
    ]}
  };

  const categorySelect = root.querySelector("#unit-category");
  const fromSelect = root.querySelector("#unit-from");
  const input = root.querySelector("#unit-value");
  const results = root.querySelector("#conversion-results");
  const status = root.querySelector("#conversion-status");

  const format = value => {
    if (!Number.isFinite(value)) return "—";
    if (Object.is(value, -0)) value = 0;
    return new Intl.NumberFormat("ja-JP", {
      maximumSignificantDigits: 12,
      useGrouping: false
    }).format(value);
  };
  const toBase = (value, category, unit) => {
    if (category !== "temperature") return value * unit[2];
    if (unit[0] === "°F") return (value - 32) * 5 / 9;
    if (unit[0] === "K") return value - 273.15;
    return value;
  };
  const fromBase = (value, category, unit) => {
    if (category !== "temperature") return value / unit[2];
    if (unit[0] === "°F") return value * 9 / 5 + 32;
    if (unit[0] === "K") return value + 273.15;
    return value;
  };
  const renderUnits = () => {
    const units = categories[categorySelect.value].units;
    const previous = fromSelect.value;
    fromSelect.replaceChildren(...units.map((unit, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = `${unit[1]} (${unit[0]})`;
      return option;
    }));
    const preserved = units.findIndex(unit => unit[0] === previous);
    fromSelect.value = String(preserved >= 0 ? preserved : Math.min(2, units.length - 1));
    convert();
  };
  const convert = () => {
    const units = categories[categorySelect.value].units;
    const source = units[Number(fromSelect.value)];
    const raw = input.value.trim();
    results.replaceChildren();
    if (!raw || !source || !Number.isFinite(Number(raw))) {
      status.textContent = "数値を入力してください";
      return;
    }
    const value = Number(raw);
    const base = toBase(value, categorySelect.value, source);
    if (categorySelect.value === "temperature" && base < -273.15) {
      status.textContent = "絶対零度より低い温度は変換できません";
      return;
    }
    units.forEach(unit => {
      const converted = fromBase(base, categorySelect.value, unit);
      const row = document.createElement("div");
      row.className = "conversion-row" + (unit === source ? " is-source" : "");
      const info = document.createElement("div");
      info.className = "conversion-unit";
      const name = document.createElement("strong");
      name.textContent = unit[1];
      const symbol = document.createElement("small");
      symbol.textContent = unit[0] + (unit === source ? " ・変換元" : "");
      const output = document.createElement("span");
      output.className = "conversion-value";
      output.textContent = format(converted);
      info.append(name, symbol, output);
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "copy-unit";
      copy.setAttribute("aria-label", `${unit[1]}の結果をコピー`);
      copy.title = "結果をコピー";
      copy.innerHTML = '<i data-lucide="copy" aria-hidden="true"></i>';
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(format(converted));
          status.textContent = `${unit[1]}の結果をコピーしました`;
        } catch {
          status.textContent = "コピーできませんでした";
        }
      });
      row.append(info, copy);
      results.append(row);
    });
    status.textContent = `${units.length}種類の単位に変換しました`;
    if (window.lucide?.createIcons) window.lucide.createIcons({root: results});
  };

  categorySelect.addEventListener("change", renderUnits);
  fromSelect.addEventListener("change", convert);
  input.addEventListener("input", convert);
  renderUnits();
})();