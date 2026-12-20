(() => {
  const root = document.querySelector("#tool.unit-converter");
  if (!root || root.dataset.initialized) return;
  root.dataset.initialized = "true";

  const categories = {
    length: {
      label: "長さ",
      units: [
        ["mm", "ミリメートル (mm)", 0.001],
        ["cm", "センチメートル (cm)", 0.01],
        ["m", "メートル (m)", 1],
        ["km", "キロメートル (km)", 1000],
        ["in", "インチ (in)", 0.0254],
        ["ft", "フィート (ft)", 0.3048],
        ["yd", "ヤード (yd)", 0.9144],
        ["mi", "マイル (mi)", 1609.344],
        ["shaku", "尺", 10 / 33],
        ["sun", "寸", 10 / 330]
      ]
    },
    mass: {
      label: "重さ",
      units: [
        ["mg", "ミリグラム (mg)", 0.000001],
        ["g", "グラム (g)", 0.001],
        ["kg", "キログラム (kg)", 1],
        ["t", "トン (t)", 1000],
        ["oz", "オンス (oz)", 0.028349523125],
        ["lb", "ポンド (lb)", 0.45359237]
      ]
    },
    area: {
      label: "面積",
      units: [
        ["mm2", "平方ミリメートル (mm²)", 0.000001],
        ["cm2", "平方センチメートル (cm²)", 0.0001],
        ["m2", "平方メートル (m²)", 1],
        ["km2", "平方キロメートル (km²)", 1000000],
        ["a", "アール (a)", 100],
        ["ha", "ヘクタール (ha)", 10000],
        ["ft2", "平方フィート (ft²)", 0.09290304],
        ["acre", "エーカー (acre)", 4046.8564224],
        ["tsubo", "坪", 400 / 121]
      ]
    },
    volume: {
      label: "体積",
      units: [
        ["ml", "ミリリットル (mL)", 0.001],
        ["l", "リットル (L)", 1],
        ["m3", "立方メートル (m³)", 1000],
        ["tsp", "小さじ (tsp)", 0.005],
        ["tbsp", "大さじ (tbsp)", 0.015],
        ["cup", "カップ (US cup)", 0.2365882365],
        ["gal", "ガロン (US gal)", 3.785411784],
        ["floz", "液量オンス (US fl oz)", 0.0295735295625]
      ]
    },
    speed: {
      label: "速度",
      units: [
        ["mps", "メートル毎秒 (m/s)", 1],
        ["kph", "キロメートル毎時 (km/h)", 1 / 3.6],
        ["mph", "マイル毎時 (mph)", 0.44704],
        ["knot", "ノット (kn)", 0.514444444444]
      ]
    },
    temperature: {
      label: "温度",
      units: [
        ["c", "摂氏 (°C)"],
        ["f", "華氏 (°F)"],
        ["k", "ケルビン (K)"]
      ]
    },
    time: {
      label: "時間",
      units: [
        ["ms", "ミリ秒 (ms)", 0.001],
        ["s", "秒 (s)", 1],
        ["min", "分 (min)", 60],
        ["h", "時間 (h)", 3600],
        ["day", "日 (day)", 86400],
        ["week", "週 (week)", 604800]
      ]
    },
    data: {
      label: "データ容量",
      units: [
        ["B", "バイト (B)", 1],
        ["kB", "キロバイト (kB)", 1000],
        ["MB", "メガバイト (MB)", 1000000],
        ["GB", "ギガバイト (GB)", 1000000000],
        ["TB", "テラバイト (TB)", 1000000000000],
        ["KiB", "キビバイト (KiB)", 1024],
        ["MiB", "メビバイト (MiB)", 1048576],
        ["GiB", "ギビバイト (GiB)", 1073741824],
        ["TiB", "テビバイト (TiB)", 1099511627776]
      ]
    }
  };

  const categorySelect = root.querySelector("#unit-category");
  const fromSelect = root.querySelector("#unit-from");
  const toSelect = root.querySelector("#unit-to");
  const fromInput = root.querySelector("#unit-from-value");
  const result = root.querySelector("#unit-result");
  const status = root.querySelector("#conversion-status");
  const copyButton = root.querySelector("#copy-result");

  const findUnit = (category, id) => categories[category].units.find(unit => unit[0] === id);
  const toBase = (value, category, unit) => {
    if (category !== "temperature") return value * unit[2];
    if (unit[0] === "f") return (value - 32) * 5 / 9;
    if (unit[0] === "k") return value - 273.15;
    return value;
  };
  const fromBase = (value, category, unit) => {
    if (category !== "temperature") return value / unit[2];
    if (unit[0] === "f") return value * 9 / 5 + 32;
    if (unit[0] === "k") return value + 273.15;
    return value;
  };
  const format = value => {
    if (!Number.isFinite(value)) return "—";
    if (Object.is(value, -0)) value = 0;
    return new Intl.NumberFormat("ja-JP", {
      maximumSignificantDigits: 12,
      useGrouping: false
    }).format(value);
  };
  const populateUnits = (select, units, selected) => {
    select.replaceChildren(...units.map(unit => {
      const option = document.createElement("option");
      option.value = unit[0];
      option.textContent = unit[1];
      option.selected = unit[0] === selected;
      return option;
    }));
  };
  const convert = () => {
    const raw = fromInput.value.trim();
    const category = categorySelect.value;
    const fromUnit = findUnit(category, fromSelect.value);
    const toUnit = findUnit(category, toSelect.value);
    if (!raw || !fromUnit || !toUnit) {
      result.textContent = "—";
      status.textContent = "数値を入力してください";
      return;
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      result.textContent = "—";
      status.textContent = "有効な数値を入力してください";
      return;
    }
    const baseValue = toBase(value, category, fromUnit);
    const converted = fromBase(baseValue, category, toUnit);
    if (!Number.isFinite(converted)) {
      result.textContent = "—";
      status.textContent = "この値は変換できません";
      return;
    }
    result.textContent = format(converted);
    status.textContent = `${format(value)} ${fromUnit[0]} = ${format(converted)} ${toUnit[0]}`;
  };

  const updateCategory = () => {
    const units = categories[categorySelect.value].units;
    populateUnits(fromSelect, units, units[0][0]);
    populateUnits(toSelect, units, units[Math.min(2, units.length - 1)][0]);
    convert();
  };
  categorySelect.addEventListener("change", updateCategory);
  fromSelect.addEventListener("change", convert);
  toSelect.addEventListener("change", convert);
  fromInput.addEventListener("input", convert);
  root.querySelector("#swap-units").addEventListener("click", () => {
    const previousFrom = fromSelect.value;
    fromSelect.value = toSelect.value;
    toSelect.value = previousFrom;
    convert();
  });
  copyButton.addEventListener("click", async () => {
    const text = result.textContent;
    if (!text || text === "—") return;
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = "変換結果をコピーしました";
    } catch {
      status.textContent = "コピーできませんでした";
    }
  });

  updateCategory();
})();