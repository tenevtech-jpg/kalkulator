// ===== Изчислително ядро (чисти функции, без DOM) =====
const BGN = 1.95583;
const num = v => { v = String(v ?? "").replace(/\s/g, "").replace(",", "."); if (v === "") return null; const n = Number(v); return isNaN(n) ? NaN : n; };
const nz = v => { const n = num(v); return n === null || isNaN(n) ? 0 : n; };
const r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
const ceilStep = (v, step) => { if (!step || step <= 0.01) return r2(v); return r2(Math.ceil(r2(v / step) - 1e-9) * step); };

const SHAPES = {
  round: { name: "Кръгъл прът", dims: ["Ø D"], area: d => Math.PI * d[0] ** 2 / 4 },
  hex:   { name: "Шестостен", dims: ["S (ключ)"], area: d => Math.sqrt(3) / 2 * d[0] ** 2 },
  square:{ name: "Квадрат", dims: ["A"], area: d => d[0] ** 2 },
  rect:  { name: "Плосък / плоча", dims: ["A", "B"], area: d => d[0] * d[1] },
  tube:  { name: "Тръба", dims: ["Ø D", "Ø d"], area: d => Math.max(0, Math.PI * (d[0] ** 2 - d[1] ** 2) / 4) },
  kg:    { name: "Тегло ръчно", dims: [], area: () => 0 }
};

// Заготовка → тегло (кг/бр.), цена (€/бр.), време рязане (мин/бр.)
function blankCalc(b, S) {
  const m = S.materials.find(x => x.id === b.mat) || null;
  const sh = SHAPES[b.shape] || SHAPES.round;
  const dims = [nz(b.d1), nz(b.d2)];
  const L = nz(b.len);
  const kerf = b.saw ? nz(S.kerf) : 0;
  const area = sh.area(dims);                         // мм²
  let kg;
  const wo = num(b.kg);
  if (b.shape === "kg" || (wo !== null && !isNaN(wo))) kg = nz(b.kg);
  else kg = m ? area * (L + kerf) * nz(m.density) / 1e6 : 0;
  const priceKg = (num(b.priceKg) !== null && !isNaN(num(b.priceKg))) ? nz(b.priceKg) : (m ? nz(m.price) : 0);
  const price = kg * priceKg;
  const dEq = b.shape === "round" ? dims[0] : Math.sqrt(4 * area / Math.PI); // еквивалентен диаметър
  let cut = 0;
  if (b.saw) {
    const co = num(b.cut);
    cut = (co !== null && !isNaN(co)) ? co : (m ? nz(m.saw) : 0.04) * dEq;
  }
  return { m, kg, priceKg, price, cut, dEq, per: num(b.per) === null ? 1 : Math.max(0, nz(b.per)) };
}

function machineOf(S, id) { return S.machines.find(x => x.id === id) || null; }
const hourly = mc => mc ? nz(mc.rate) * (1 + nz(mc.amort) / 100) : 0;

// Главна сметка за партида с Q броя
function calcAll(C, S, qOverride) {
  const Q = qOverride ?? Math.max(1, nz(C.qty) || 1);
  const out = { Q, lines: [], warn: [] };
  const sawMc = machineOf(S, S.sawMachine);

  // Материал + рязане
  let matRaw = 0, sawMin = 0;
  out.blanks = C.blanks.map(b => {
    const r = blankCalc(b, S);
    matRaw += r.price * r.per * Q;
    sawMin += r.cut * r.per * Q;
    return r;
  });
  const material = matRaw * (1 + nz(S.matMarkup) / 100);
  const saw = sawMin / 60 * hourly(sawMc);

  // Машинни операции: настройка (веднъж) + цикъл × Q
  let opsCost = 0, machMin = sawMin;
  out.ops = C.ops.map(o => {
    const mc = machineOf(S, o.machine);
    const min = nz(o.setup) + nz(o.cycle) * Q;
    const cost = min / 60 * hourly(mc);
    opsCost += cost; machMin += min;
    return { min, cost, rate: hourly(mc) };
  });

  // Труд: CAD/CAM и ръчен труд (+ допълнителни разходи върху труда)
  const cad = nz(C.cad) / 60 * nz(S.cadRate);
  const cam = nz(C.cam) / 60 * nz(S.camRate);
  const man = (nz(C.manBatch) + nz(C.manPc) * Q) / 60 * nz(S.manRate);
  const laborRaw = cad + cam + man;
  const labor = laborRaw * (1 + nz(S.laborOH) / 100);

  // Външни услуги (анодиране, термообработка и т.н.)
  const extRaw = (C.ext || []).reduce((s, e) => s + nz(e.pc) * Q + nz(e.batch), 0);
  const ext = extRaw * (1 + nz(S.extMarkup) / 100);

  const subtotal = material + saw + opsCost + labor + ext;
  const p = num(C.profit) !== null && !isNaN(num(C.profit)) ? nz(C.profit) : nz(S.profit);
  const profit = subtotal * p / 100;
  const ship = nz(C.ship);
  const total = subtotal + profit + ship;

  // Разбивка за офертата (Сума = Кол. × Изработка/бр. + Материал)
  const step = nz(S.round);
  let offerMat = 0, offerPc;
  if (C.matSeparate) { offerMat = r2(material * (1 + p / 100)); offerPc = ceilStep((total - offerMat) / Q, step); }
  else offerPc = ceilStep(total / Q, step);
  const offerTotal = r2(offerPc * Q + offerMat);
  const vatRate = num(C.vat) !== null && !isNaN(num(C.vat)) ? nz(C.vat) : nz(S.vat);

  Object.assign(out, {
    material, matRaw, saw, sawMin, opsCost, cad, cam, man, laborRaw, labor, ext, extRaw,
    subtotal, profitPct: p, profit, ship, total, machMin,
    perPc: total / Q, offerPc, offerMat, offerTotal, vatRate, vat: r2(offerTotal * vatRate / 100),
    withVat: r2(offerTotal * (1 + vatRate / 100))
  });

  // Предупреждения за съмнителни входни данни
  C.blanks.forEach((b, i) => {
    const r = out.blanks[i];
    if (!r.m && b.shape !== "kg") out.warn.push(`Заготовка ${i + 1}: не е избран материал`);
    if (r.kg <= 0) out.warn.push(`Заготовка ${i + 1}: теглото е 0 – провери размерите`);
    if (r.priceKg <= 0) out.warn.push(`Заготовка ${i + 1}: няма цена/кг`);
  });
  C.ops.forEach((o, i) => {
    if (!machineOf(S, o.machine)) out.warn.push(`Оп ${i + 1}: не е избрана машина`);
    else if (nz(o.cycle) <= 0 && nz(o.setup) <= 0) out.warn.push(`Оп ${i + 1}: няма въведено време`);
  });
  if (Q > 1 && C.ops.length && C.ops.every(o => nz(o.cycle) <= 0)) out.warn.push("Всички операции са само с настройка – машинното време на брой е 0");
  if (p < 10) out.warn.push(`Печалба ${p}% – под 10%`);
  if (Q > 1 && nz(C.cam) === 0 && nz(C.cad) === 0 && C.ops.length) out.warn.push("Няма въведено време за програмиране (CAD/CAM)");
  return out;
}

function priceBreaks(C, S) {
  const list = String(S.breaks || "").split(/[,; ]+/).map(x => parseInt(x, 10)).filter(x => x > 0);
  const q = Math.max(1, nz(C.qty) || 1);
  const set = [...new Set([...list, q])].sort((a, b) => a - b).slice(0, 10);
  return set.map(n => { const r = calcAll(C, S, n); return { n, pc: r.offerTotal / n, total: r.offerTotal, cur: n === q }; });
}

if (typeof module !== "undefined") module.exports = { calcAll, blankCalc, priceBreaks, SHAPES, num, r2, ceilStep, BGN };
