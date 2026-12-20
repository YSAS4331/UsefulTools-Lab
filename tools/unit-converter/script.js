(() => {
  const root = document.querySelector("#tool");
  if (!root || root.dataset.initialized) return;
  root.dataset.initialized = "true";

  // 各単位の係数は、カテゴリごとの基準単位（SI単位など）に対する倍率。
  const categories = {
    length: { units: [
      ["nm","ナノメートル",1e-9],["μm","マイクロメートル",1e-6],["mm","ミリメートル",1e-3],["cm","センチメートル",1e-2],["m","メートル",1],["km","キロメートル",1e3],
      ["in","インチ",0.0254],["ft","フィート",0.3048],["yd","ヤード",0.9144],["mi","マイル",1609.344],["nmi","海里",1852],["shaku","尺",10/33],["sun","寸",10/330],["ken","間",60/33],["ri","里",3927.27],["AU","天文単位",149597870700],["ly","光年",9.460730472e15],["pc","パーセク",3.085677581491367e16]
    ]},
    mass: { units: [
      ["μg","マイクログラム",1e-9],["mg","ミリグラム",1e-6],["g","グラム",1e-3],["kg","キログラム",1],["t","トン",1e3],["gr","グレーン",6.479891e-5],["oz","オンス",0.028349523125],["lb","ポンド",0.45359237],["st","ストーン",6.35029318],["短 ton","ショートトン",907.18474],["長 ton","ロングトン",1016.0469088],["匁","匁",0.00375],["貫","貫",3.75]
    ]},
    area: { units: [
      ["mm²","平方ミリメートル",1e-6],["cm²","平方センチメートル",1e-4],["m²","平方メートル",1],["km²","平方キロメートル",1e6],["a","アール",100],["ha","ヘクタール",1e4],["in²","平方インチ",0.00064516],["ft²","平方フィート",0.09290304],["yd²","平方ヤード",0.83612736],["acre","エーカー",4046.8564224],["mi²","平方マイル",2589988.110336],["坪","坪",400/121],["畳（江戸間）","畳（江戸間）",1.548]
    ]},
    volume: { units: [
      ["mL","ミリリットル",1e-3],["L","リットル",1],["m³","立方メートル",1e3],["mm³","立方ミリメートル",1e-6],["cm³","立方センチメートル",1e-3],["in³","立方インチ",0.016387064],["ft³","立方フィート",28.316846592],["yd³","立方ヤード",764.554857984],["tsp","小さじ（US）",0.00492892159375],["tbsp","大さじ（US）",0.01478676478125],["cup","カップ（US）",0.2365882365],["pt","パイント（US）",0.473176473],["qt","クォート（US）",0.946352946],["gal","ガロン（US）",3.785411784],["fl oz","液量オンス（US）",0.0295735295625],["合","合",0.18039],["升","升",1.8039]
    ]},
    speed: { units: [["m/s","メートル毎秒",1],["km/h","キロメートル毎時",1/3.6],["mph","マイル毎時",0.44704],["ft/s","フィート毎秒",0.3048],["kn","ノット",0.514444444444],["マッハ（標準大気）","マッハ",340.294]]},
    acceleration: { units: [["m/s²","メートル毎秒毎秒",1],["Gal","ガル",0.01],["g₀","標準重力加速度",9.80665],["ft/s²","フィート毎秒毎秒",0.3048]]},
    temperature: { units: [["°C","摂氏"],["°F","華氏"],["K","ケルビン"],["°R","ランキン"]]},
    time: { units: [["ns","ナノ秒",1e-9],["μs","マイクロ秒",1e-6],["ms","ミリ秒",1e-3],["s","秒",1],["min","分",60],["h","時間",3600],["day","日",86400],["week","週",604800],["月（平均）","月（平均）",2629800],["year（365日）","年（365日）",31536000],["year（閏年平均）","年（平均）",31556952]]},
    data: { units: [["b","ビット",0.125],["B","バイト",1],["kB","キロバイト",1e3],["MB","メガバイト",1e6],["GB","ギガバイト",1e9],["TB","テラバイト",1e12],["PB","ペタバイト",1e15],["KiB","キビバイト",1024],["MiB","メビバイト",1048576],["GiB","ギビバイト",1073741824],["TiB","テビバイト",1099511627776],["PiB","ペビバイト",1125899906842624]]},
    dataRate: { units: [["bit/s","ビット毎秒",1],["kbit/s","キロビット毎秒",1e3],["Mbit/s","メガビット毎秒",1e6],["Gbit/s","ギガビット毎秒",1e9],["Tbit/s","テラビット毎秒",1e12],["B/s","バイト毎秒",8],["kB/s","キロバイト毎秒",8e3],["MB/s","メガバイト毎秒",8e6],["GB/s","ギガバイト毎秒",8e9],["Kibit/s","キビビット毎秒",1024],["Mibit/s","メビビット毎秒",1048576],["KiB/s","キビバイト毎秒",8192],["MiB/s","メビバイト毎秒",8388608]]},
    force: { units: [["N","ニュートン",1],["kN","キロニュートン",1e3],["MN","メガニュートン",1e6],["dyn","ダイン",1e-5],["kgf","重量キログラム",9.80665],["lbf","重量ポンド",4.4482216152605],["kip","キップ",4448.2216152605]]},
    pressure: { units: [["Pa","パスカル",1],["hPa","ヘクトパスカル",100],["kPa","キロパスカル",1e3],["MPa","メガパスカル",1e6],["bar","バール",1e5],["mbar","ミリバール",100],["atm","標準気圧",101325],["at","工学気圧",98066.5],["Torr","トル",101325/760],["mmHg","水銀柱ミリメートル",133.322387415],["psi","重量ポンド毎平方インチ",6894.757293168],["kgf/cm²","重量キログラム毎平方センチメートル",98066.5]]},
    energy: { units: [["J","ジュール",1],["kJ","キロジュール",1e3],["MJ","メガジュール",1e6],["Wh","ワット時",3600],["kWh","キロワット時",3.6e6],["cal","カロリー（熱化学）",4.184],["kcal","キロカロリー",4184],["BTU","英熱量",1055.05585262],["eV","電子ボルト",1.602176634e-19],["erg","エルグ",1e-7],["ft·lbf","フィート重量ポンド",1.3558179483314]]},
    power: { units: [["W","ワット",1],["mW","ミリワット",1e-3],["kW","キロワット",1e3],["MW","メガワット",1e6],["GW","ギガワット",1e9],["PS","仏馬力",735.49875],["hp","英馬力",745.699871582],["BTU/h","英熱量毎時",0.29307107]]},
    torque: { units: [["N·m","ニュートンメートル",1],["N·cm","ニュートンセンチメートル",0.01],["kN·m","キロニュートンメートル",1e3],["kgf·m","重量キログラムメートル",9.80665],["lbf·ft","重量ポンドフィート",1.3558179483314],["lbf·in","重量ポンドインチ",0.1129848290276]]},
    density: { units: [["kg/m³","キログラム毎立方メートル",1],["g/cm³","グラム毎立方センチメートル",1000],["g/L","グラム毎リットル",1],["kg/L","キログラム毎リットル",1000],["lb/ft³","ポンド毎立方フィート",16.01846337],["lb/in³","ポンド毎立方インチ",27679.90471]]},
    frequency: { units: [["Hz","ヘルツ",1],["kHz","キロヘルツ",1e3],["MHz","メガヘルツ",1e6],["GHz","ギガヘルツ",1e9],["THz","テラヘルツ",1e12],["rpm","回転毎分",1/60],["rad/s","ラジアン毎秒",1/(2*Math.PI)]]},
    angle: { units: [["rad","ラジアン",1],["mrad","ミリラジアン",1e-3],["°","度",Math.PI/180],["′","分",Math.PI/10800],["″","秒",Math.PI/648000],["rev","回転",2*Math.PI],["grad","グラード",Math.PI/200]]},
    current: { units: [["A","アンペア",1],["mA","ミリアンペア",1e-3],["μA","マイクロアンペア",1e-6],["kA","キロアンペア",1e3]]},
    voltage: { units: [["V","ボルト",1],["mV","ミリボルト",1e-3],["μV","マイクロボルト",1e-6],["kV","キロボルト",1e3],["MV","メガボルト",1e6]]},
    resistance: { units: [["Ω","オーム",1],["mΩ","ミリオーム",1e-3],["kΩ","キロオーム",1e3],["MΩ","メガオーム",1e6],["GΩ","ギガオーム",1e9]]},
    charge: { units: [["C","クーロン",1],["mC","ミリクーロン",1e-3],["μC","マイクロクーロン",1e-6],["Ah","アンペア時",3600],["mAh","ミリアンペア時",3.6]]},
    capacitance: { units: [["F","ファラド",1],["mF","ミリファラド",1e-3],["μF","マイクロファラド",1e-6],["nF","ナノファラド",1e-9],["pF","ピコファラド",1e-12]]},
    inductance: { units: [["H","ヘンリー",1],["mH","ミリヘンリー",1e-3],["μH","マイクロヘンリー",1e-6],["nH","ナノヘンリー",1e-9]]},
    magneticFlux: { units: [["Wb","ウェーバ",1],["mWb","ミリウェーバ",1e-3],["μWb","マイクロウェーバ",1e-6],["Mx","マクスウェル",1e-8]]},
    magneticFluxDensity: { units: [["T","テスラ",1],["mT","ミリテスラ",1e-3],["μT","マイクロテスラ",1e-6],["G","ガウス",1e-4]]},
    illuminance: { units: [["lx","ルクス",1],["klx","キロルクス",1e3],["fc","フートキャンドル",10.7639104167],["ph","フォト",1e4]]},
    luminousFlux: { units: [["lm","ルーメン",1],["klm","キロルーメン",1e3]]},
    luminousIntensity: { units: [["cd","カンデラ",1],["mcd","ミリカンデラ",1e-3],["kcd","キロカンデラ",1e3]]},
    flow: { units: [["m³/s","立方メートル毎秒",1],["L/s","リットル毎秒",1e-3],["L/min","リットル毎分",1/60000],["mL/s","ミリリットル毎秒",1e-6],["m³/h","立方メートル毎時",1/3600],["US gal/min","USガロン毎分",0.003785411784/60],["ft³/s","立方フィート毎秒",0.028316846592]]},
    massFlow: { units: [["kg/s","キログラム毎秒",1],["kg/h","キログラム毎時",1/3600],["g/s","グラム毎秒",1e-3],["g/min","グラム毎分",1/60000],["t/h","トン毎時",1000/3600],["lb/h","ポンド毎時",0.45359237/3600]]},
    dynamicViscosity: { units: [["Pa·s","パスカル秒",1],["mPa·s","ミリパスカル秒",1e-3],["μPa·s","マイクロパスカル秒",1e-6],["P","ポアズ",0.1],["cP","センチポアズ",0.001]]},
    kinematicViscosity: { units: [["m²/s","平方メートル毎秒",1],["mm²/s","平方ミリメートル毎秒",1e-6],["St","ストークス",1e-4],["cSt","センチストークス",1e-6]]},
    concentration: { units: [["kg/m³","キログラム毎立方メートル",1],["g/m³","グラム毎立方メートル",1e-3],["mg/m³","ミリグラム毎立方メートル",1e-6],["g/L","グラム毎リットル",1],["mg/L","ミリグラム毎リットル",1e-3],["μg/L","マイクログラム毎リットル",1e-6],["% (m/V)","質量体積パーセント",10]]},
    radioactivity: { units: [["Bq","ベクレル",1],["kBq","キロベクレル",1e3],["MBq","メガベクレル",1e6],["GBq","ギガベクレル",1e9],["Ci","キュリー",3.7e10],["mCi","ミリキュリー",3.7e7],["μCi","マイクロキュリー",3.7e4]]},
    absorbedDose: { units: [["Gy","グレイ",1],["mGy","ミリグレイ",1e-3],["μGy","マイクログレイ",1e-6],["rad","ラド",0.01]]},

    amount: { units: [["mol","モル",1],["mmol","ミリモル",1e-3],["μmol","マイクロモル",1e-6],["nmol","ナノモル",1e-9],["kmol","キロモル",1e3]]},
    molarConcentration: { units: [["mol/m³","モル毎立方メートル",1],["mol/L","モル毎リットル",1e3],["mmol/L","ミリモル毎リットル",1],["μmol/L","マイクロモル毎リットル",1e-3],["mol/mL","モル毎ミリリットル",1e6]]},
    molarMass: { units: [["kg/mol","キログラム毎モル",1],["g/mol","グラム毎モル",1e-3],["mg/mol","ミリグラム毎モル",1e-6],["g/mmol","グラム毎ミリモル",1]]},
    specificVolume: { units: [["m³/kg","立方メートル毎キログラム",1],["L/kg","リットル毎キログラム",1e-3],["cm³/g","立方センチメートル毎グラム",1e-3],["mL/g","ミリリットル毎グラム",1e-3],["ft³/lb","立方フィート毎ポンド",0.0624279606]]},
    specificEnergy: { units: [["J/kg","ジュール毎キログラム",1],["kJ/kg","キロジュール毎キログラム",1e3],["MJ/kg","メガジュール毎キログラム",1e6],["Wh/kg","ワット時毎キログラム",3600],["kWh/kg","キロワット時毎キログラム",3.6e6],["cal/g","カロリー毎グラム",4184]]},
    specificPower: { units: [["W/kg","ワット毎キログラム",1],["kW/kg","キロワット毎キログラム",1e3],["mW/kg","ミリワット毎キログラム",1e-3],["hp/lb","馬力毎ポンド",1644.934]]},
    heatCapacity: { units: [["J/K","ジュール毎ケルビン",1],["kJ/K","キロジュール毎ケルビン",1e3],["MJ/K","メガジュール毎ケルビン",1e6],["cal/°C","カロリー毎摂氏度",4.184],["kcal/°C","キロカロリー毎摂氏度",4184]]},
    specificHeatCapacity: { units: [["J/(kg·K)","ジュール毎キログラム毎ケルビン",1],["kJ/(kg·K)","キロジュール毎キログラム毎ケルビン",1e3],["MJ/(kg·K)","メガジュール毎キログラム毎ケルビン",1e6],["cal/(g·°C)","カロリー毎グラム毎摂氏度",4184],["BTU/(lb·°F)","英熱量毎ポンド毎華氏度",4186.8]]},
    thermalConductivity: { units: [["W/(m·K)","ワット毎メートル毎ケルビン",1],["mW/(m·K)","ミリワット毎メートル毎ケルビン",1e-3],["kW/(m·K)","キロワット毎メートル毎ケルビン",1e3],["BTU/(h·ft·°F)","英熱量毎時毎フィート毎華氏度",1.730735]]},
    thermalResistance: { units: [["K/W","ケルビン毎ワット",1],["°C/W","摂氏度毎ワット",1],["mK/W","ミリケルビン毎ワット",1e-3],["K/kW","ケルビン毎キロワット",1e-3]]},
    surfaceTension: { units: [["N/m","ニュートン毎メートル",1],["mN/m","ミリニュートン毎メートル",1e-3],["μN/m","マイクロニュートン毎メートル",1e-6],["dyn/cm","ダイン毎センチメートル",1e-3],["gf/cm","重量グラム毎センチメートル",0.980665]]},
    conductance: { units: [["S","ジーメンス",1],["mS","ミリジーメンス",1e-3],["μS","マイクロジーメンス",1e-6],["nS","ナノジーメンス",1e-9],["pS","ピコジーメンス",1e-12]]},
    electricField: { units: [["V/m","ボルト毎メートル",1],["mV/m","ミリボルト毎メートル",1e-3],["kV/m","キロボルト毎メートル",1e3],["V/cm","ボルト毎センチメートル",100],["kV/cm","キロボルト毎センチメートル",1e5]]},
    magneticFieldStrength: { units: [["A/m","アンペア毎メートル",1],["kA/m","キロアンペア毎メートル",1e3],["Oe","エルステッド",1000/(4*Math.PI)],["A/cm","アンペア毎センチメートル",100]]},
    exposure: { units: [["C/kg","クーロン毎キログラム",1],["mC/kg","ミリクーロン毎キログラム",1e-3],["μC/kg","マイクロクーロン毎キログラム",1e-6],["R","レントゲン",2.58e-4]]},
    catalyticActivity: { units: [["kat","カタール",1],["mkat","ミリカタール",1e-3],["μkat","マイクロカタール",1e-6],["U","酵素単位",1/60000000]]},
    permeability: { units: [["H/m","ヘンリー毎メートル",1],["mH/m","ミリヘンリー毎メートル",1e-3],["μH/m","マイクロヘンリー毎メートル",1e-6],["nH/m","ナノヘンリー毎メートル",1e-9]]},
    equivalentDose: { units: [["Sv","シーベルト",1],["mSv","ミリシーベルト",1e-3],["μSv","マイクロシーベルト",1e-6],["rem","レム",0.01]]}
  };

  const categorySelect = root.querySelector("#unit-category");
  const fromSelect = root.querySelector("#unit-from");
  const input = root.querySelector("#unit-value");
  const results = root.querySelector("#conversion-results");
  const status = root.querySelector("#conversion-status");

  // BigIntによる有理数演算で、大きな整数や小数の入力精度を保持する。
  const gcd = (a,b) => {
    a = a < 0n ? -a : a;
    b = b < 0n ? -b : b;
    while (b) [a,b] = [b,a % b];
    return a || 1n;
  };
  const rational = (n,d=1n) => {
    if (d < 0n) { n = -n; d = -d; }
    const g = gcd(n,d);
    return {n:n/g,d:d/g};
  };
  const add = (a,b) => rational(a.n*b.d+b.n*a.d,a.d*b.d);
  const sub = (a,b) => rational(a.n*b.d-b.n*a.d,a.d*b.d);
  const mul = (a,b) => rational(a.n*b.n,a.d*b.d);
  const div = (a,b) => rational(a.n*b.d,a.d*b.n);
  const parseDecimal = value => {
    const match = String(value).trim().match(/^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/);
    if (!match || (!match[2] && !match[3])) return null;
    const fraction = match[3] || "";
    const digits = (match[2] || "0") + fraction;
    const exponent = Number(match[4] || 0) - fraction.length;
    if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 10000) return null;
    let n = BigInt(digits || "0") * (match[1] === "-" ? -1n : 1n);
    return exponent >= 0 ? rational(n * 10n ** BigInt(exponent)) : rational(n,10n ** BigInt(-exponent));
  };
  const powerOfTen = exponent => exponent >= 0
    ? rational(10n ** BigInt(exponent))
    : rational(1n,10n ** BigInt(-exponent));
  const format = value => {
    if (value.n === 0n) return "0";
    const negative = value.n < 0n;
    const n = negative ? -value.n : value.n;
    const d = value.d;
    let exponent = n.toString().length - d.toString().length;
    if (exponent >= 0 ? n < d * 10n ** BigInt(exponent) : n * 10n ** BigInt(-exponent) < d) exponent--;
    const significantDigits = 21;
    const shift = significantDigits - 1 - exponent;
    const scaledNumerator = shift >= 0 ? n * 10n ** BigInt(shift) : n;
    const scaledDenominator = shift >= 0 ? d : d * 10n ** BigInt(-shift);
    let rounded = (scaledNumerator * 2n + scaledDenominator) / (2n * scaledDenominator);
    let digits = rounded.toString();
    if (digits.length > significantDigits) { exponent++; digits = digits.slice(0,significantDigits); }
    digits = digits.padStart(significantDigits,"0");
    let output;
    if (exponent >= 21 || exponent < -6) {
      output = digits[0] + (digits.slice(1).replace(/0+$/,"") ? "." + digits.slice(1).replace(/0+$/,"") : "") + "e" + (exponent >= 0 ? "+" : "") + exponent;
    } else {
      const point = exponent + 1;
      if (point <= 0) output = "0." + "0".repeat(-point) + digits;
      else if (point >= digits.length) output = digits + "0".repeat(point-digits.length);
      else output = digits.slice(0,point) + "." + digits.slice(point);
      if (output.includes(".")) output = output.replace(/0+$/,"").replace(/\.$/,"");
    }
    return (negative ? "-" : "") + output;
  };
  const unitFactor = unit => parseDecimal(String(unit[2]));
  const toBase = (value, category, unit) => {
    if (category !== "temperature") return mul(value,unitFactor(unit));
    if (unit[0] === "°F") return mul(sub(value,rational(32n)),rational(5n,9n));
    if (unit[0] === "K") return sub(value,rational(27315n,100n));
    if (unit[0] === "°R") return mul(sub(value,rational(49167n,100n)),rational(5n,9n));
    return value;
  };
  const fromBase = (value, category, unit) => {
    if (category !== "temperature") return div(value,unitFactor(unit));
    if (unit[0] === "°F") return add(mul(value,rational(9n,5n)),rational(32n));
    if (unit[0] === "K") return add(value,rational(27315n,100n));
    if (unit[0] === "°R") return mul(add(value,rational(27315n,100n)),rational(9n,5n));
    return value;
  };
  const renderUnits = () => {
    const units = categories[categorySelect.value].units;
    const previous = fromSelect.value;
    fromSelect.replaceChildren(...units.map((unit,index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = `${unit[1]} (${unit[0]})`;
      return option;
    }));
    const preserved = units.findIndex(unit => unit[0] === previous);
    fromSelect.value = String(preserved >= 0 ? preserved : Math.min(2,units.length-1));
    convert();
  };
  const convert = () => {
    const units = categories[categorySelect.value].units;
    const source = units[Number(fromSelect.value)];
    const raw = input.value.trim();
    results.replaceChildren();
    const value = parseDecimal(raw);
    if (!raw || !source || !value) {
      status.textContent = "数値を入力してください";
      return;
    }
    const base = toBase(value,categorySelect.value,source);
    if (categorySelect.value === "temperature" && base.n * 100n < -27315n * base.d) {
      status.textContent = "絶対零度より低い温度は変換できません";
      return;
    }
    units.forEach(unit => {
      const converted = fromBase(base,categorySelect.value,unit);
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
      info.append(name,symbol,output);
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "copy-unit";
      copy.setAttribute("aria-label",`${unit[1]}の結果をコピー`);
      copy.title = "結果をコピー";
      copy.innerHTML = '<i data-lucide="copy" aria-hidden="true"></i>';
      copy.addEventListener("click",async () => {
        try { await navigator.clipboard.writeText(format(converted)); status.textContent = `${unit[1]}の結果をコピーしました`; }
        catch { status.textContent = "コピーできませんでした"; }
      });
      row.append(info,copy);
      results.append(row);
    });
    status.textContent = `${units.length}種類の単位に変換しました`;
    if (window.lucide?.createIcons) window.lucide.createIcons({root:results});
  };
  categorySelect.addEventListener("change",renderUnits);
  fromSelect.addEventListener("change",convert);
  input.addEventListener("input",convert);
  renderUnits();
})();