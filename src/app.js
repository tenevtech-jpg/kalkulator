// ===== Приложение =====
const $ = id => document.getElementById(id);
const fmt = v => { if (v === null || v === undefined || !isFinite(v)) return "0.00"; const p = (Math.round(v * 100) / 100).toFixed(2).split("."); p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, " "); return p.join("."); };
const f2 = v => (Math.round(v * 100) / 100).toFixed(2);
const fq = (v, d = 2) => { const n = Math.round(v * 10 ** d) / 10 ** d; return String(n); };
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const today = () => { const t = new Date(); return [t.getDate(), t.getMonth() + 1].map(x => String(x).padStart(2, "0")).join(".") + "." + t.getFullYear(); };
const clone = o => JSON.parse(JSON.stringify(o));
const toLv = e => nz(e) * BGN;

// ---------- Стойности по подразбиране (от лист „метал заг.1“, превалутирани 1 € = 1,95583 лв) ----------
const DEFAULTS = {
  v: 1,
  machines: [
    { id: "saw", name: "Ленторезна машина", rate: "19.94", amort: "30" },   // 39 лв/ч
    { id: "cnc", name: "CNC обработка", rate: "58.80", amort: "30" }        // 115 лв/ч
  ],
  sawMachine: "saw",
  cadRate: "46.02", camRate: "46.02", manRate: "20.45", laborOH: "42",  // 90 / 90 / 40 лв/ч
  matMarkup: "15", extMarkup: "15", profit: "20", vat: "20", kerf: "2", round: "0",
  breaks: "1, 5, 10, 25, 50, 100", nextNo: "1",
  materials: [
    { id: "al7075", name: "Алуминий 7075 T651", density: "2.81", price: "9.50", saw: "0.04" },
    { id: "al6082", name: "Алуминий 6082 T6", density: "2.70", price: "5.50", saw: "0.04" },
    { id: "al2017", name: "Алуминий 2017 / 2024", density: "2.79", price: "9.00", saw: "0.04" },
    { id: "al5083", name: "Алуминий 5083 (плоча)", density: "2.66", price: "6.50", saw: "0.04" },
    { id: "s355", name: "Стомана S235 / S355", density: "7.85", price: "1.30", saw: "0.06" },
    { id: "c45", name: "Стомана C45", density: "7.85", price: "1.60", saw: "0.06" },
    { id: "42crmo4", name: "Стомана 42CrMo4", density: "7.85", price: "2.30", saw: "0.07" },
    { id: "auto", name: "Автоматна стомана 11SMnPb30", density: "7.85", price: "1.80", saw: "0.05" },
    { id: "ss304", name: "Неръждаема 1.4301 (304)", density: "7.90", price: "4.80", saw: "0.09" },
    { id: "ss316", name: "Неръждаема 1.4404 (316L)", density: "8.00", price: "6.50", saw: "0.10" },
    { id: "brass", name: "Месинг CuZn39Pb3", density: "8.47", price: "9.50", saw: "0.04" },
    { id: "cu", name: "Мед Cu-ETP", density: "8.94", price: "13.00", saw: "0.05" },
    { id: "pom", name: "POM-C (полиацетал)", density: "1.41", price: "7.00", saw: "0.03" },
    { id: "pa6", name: "PA6 (полиамид)", density: "1.14", price: "6.00", saw: "0.03" }
  ]
};

const emptyBlank = () => ({ mat: "al7075", shape: "round", d1: "", d2: "", len: "", per: "1", saw: true, kg: "", priceKg: "", cut: "" });
const emptyOp = n => ({ name: n ? `Оп ${n}` : "", machine: "cnc", setup: "", cycle: "" });
const emptyExt = () => ({ desc: "", pc: "", batch: "" });
function freshCalc() {
  return { id: uid("c"), no: String(SX.nextNo || "1"), date: today(), client: "", part: "", drawing: "", qty: "1",
    profit: "", ship: "", vat: "", matSeparate: true, blanks: [emptyBlank()],
    ops: [{ ...emptyOp(), name: "Оп 1 – страна 1" }, { ...emptyOp(), name: "Оп 2 – страна 2" }],
    cad: "", cam: "", manPc: "", manBatch: "", ext: [], notes: "", savedAt: 0 };
}

// ---------- Съхранение ----------
const LS = {
  get(k, d) { try { const v = localStorage.getItem("mcalc." + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("mcalc." + k, JSON.stringify(v)); } catch (e) {} }
};
function mergeSettings(s) {
  const o = { ...clone(DEFAULTS), ...(s || {}) };
  if (!Array.isArray(o.machines) || !o.machines.length) o.machines = clone(DEFAULTS.machines);
  if (!Array.isArray(o.materials)) o.materials = clone(DEFAULTS.materials);
  return o;
}
let SX = mergeSettings(LS.get("settings", null));
let C = LS.get("draft", null) || freshCalc();
let ARCH = LS.get("calcs", []);       // локално огледало / резервен режим
let DEL = LS.get("deleted", {});     // изтрити калкулации (за синхронизацията)
let dirty = !!LS.get("dirty", false);
let db = null, mode = "local", readOnly = false, settingsEditT = 0;

const queues = {};
function dbWrite(path, fn) {
  const q = (queues[path] || Promise.resolve()).then(fn).catch(e => {
    if (e && (e.code === "invalid_argument" || e.code === "revoked" || e.code === "not_granted")) { readOnly = true; setSync(); toast("Нямаш права за запис – промените остават само в този браузър", 5000); }
    else if (e && e.code === "quota_exceeded") toast("Базата е пълна – изтрий стари калкулации", 5000);
    else if (e && e.code === "unavailable") return new Promise(r => setTimeout(r, 800 + Math.random() * 800)).then(fn).catch(() => toast("Няма връзка – опитай пак"));
    else toast("Грешка при запис: " + (e && e.message || e));
  });
  queues[path] = q; return q;
}
let saveSetT;
function saveSettings(noStamp) {
  if (!noStamp) SX.updatedAt = Date.now();
  LS.set("settings", SX); settingsEditT = Date.now();
  GH.schedule();
  clearTimeout(saveSetT);
  if (db && !readOnly) saveSetT = setTimeout(() => dbWrite("config/settings", () => db.doc("config/settings").set(clone(SX))), 900);
}
let draftT;
function touch() { dirty = true; LS.set("dirty", true); setState(); clearTimeout(draftT); draftT = setTimeout(() => LS.set("draft", C), 250); }

function summary(r) { return { pc: r.offerTotal / r.Q, total: r.offerTotal }; }
async function saveCalc() {
  const r = calcAll(C, SX);
  C.savedAt = Date.now();
  const doc = { ...clone(C), sum: summary(r), updated: C.savedAt };
  // номерация
  const n = parseInt(C.no, 10), nx = parseInt(SX.nextNo, 10) || 1;
  if (!isNaN(n) && n >= nx) { SX.nextNo = String(n + 1); saveSettings(true); renderSettingsInputs(); }
  const i = ARCH.findIndex(x => x.id === C.id);
  if (i >= 0) ARCH[i] = doc; else ARCH.unshift(doc);
  LS.set("calcs", ARCH);
  if (db && !readOnly) await dbWrite("calcs/" + C.id, () => db.doc("calcs/" + C.id).set(doc));
  dirty = false; LS.set("dirty", false); LS.set("draft", C); setState(); renderArch();
  toast(`Калкулация № ${C.no} е запазена`);
  GH.schedule(300);
}
async function deleteCalc(id) {
  ARCH = ARCH.filter(x => x.id !== id); LS.set("calcs", ARCH); renderArch();
  DEL[id] = Date.now(); LS.set("deleted", DEL); GH.schedule(300);
  if (db && !readOnly) await dbWrite("calcs/" + id, () => db.doc("calcs/" + id).delete());
  toast("Изтрита");
}

// ---------- UI помощни ----------
function toast(t, ms = 2600) { const m = $("msg"); m.textContent = t; m.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => m.classList.remove("on"), ms); }
function modal(title, html, buttons) {
  $("mTitle").textContent = title; $("mBody").innerHTML = html; const b = $("mBtns"); b.innerHTML = "";
  buttons.forEach(([lab, cls, fn]) => { const x = document.createElement("button"); x.textContent = lab; x.className = cls; x.onclick = () => { if (fn() !== false) $("modal").classList.remove("on"); }; b.appendChild(x); });
  $("modal").classList.add("on");
}
async function copy(text, what) {
  try { await navigator.clipboard.writeText(text); toast((what || "Текстът") + " е копиран"); }
  catch (e) {
    modal("Копирай ръчно", `<div class="hint" style="margin:0 0 6px">Маркирано е – натисни Ctrl+C.</div><textarea id="cpT" readonly></textarea>`, [["Затвори", "primary", () => {}]]);
    const t = $("cpT"); t.value = text; t.focus(); t.select();
  }
}
function armed(btn, label, fn) {   // двустъпково потвърждение
  if (btn.dataset.armed) { clearTimeout(btn._t); delete btn.dataset.armed; btn.textContent = label; btn.classList.remove("warn"); fn(); return; }
  btn.dataset.armed = 1; btn.textContent = "Сигурен ли си?"; btn.classList.add("warn");
  btn._t = setTimeout(() => { delete btn.dataset.armed; btn.textContent = label; btn.classList.remove("warn"); }, 3500);
}
function numCheck(el) { const v = num(el.value); el.classList.toggle("bad", Number.isNaN(v)); }
function setState() {
  const s = $("state");
  if (dirty) { s.textContent = C.savedAt ? "Незапазени промени" : "Незапазена"; s.className = "state dirty"; }
  else if (C.savedAt) { s.textContent = "Запазена"; s.className = "state saved"; }
  else { s.textContent = "Нова"; s.className = "state"; }
}
function setSync() {
  const el = $("sync");
  if (mode === "db") el.innerHTML = readOnly ? "Само четене" : "Записва се в <b>облака</b>";
  else if (mode === "wait") el.textContent = "Свързване…";
  else if (GH.cfg) el.innerHTML = GH.label();
  else el.textContent = "Само в този браузър";
  $("storeNote").textContent = mode === "db"
    ? "Настройките и архивът се пазят към приложението и се виждат от всяко устройство, на което го отвориш. Ако го споделиш с колега, той вижда същите калкулации. Работната калкулация се пази и в браузъра до „Запази“."
    : GH.cfg ? "Калкулациите и настройките са в общия файл и се обновяват при „Запази“, при отваряне и при връщане към страницата."
    : "Докато не поставиш ключа по-горе, данните стоят само в този браузър.";
}

// ---------- Табове ----------
document.querySelectorAll("nav button").forEach(b => b.onclick = () => {
  document.querySelectorAll("nav button").forEach(x => x.classList.toggle("on", x === b));
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("on", v.id === "v-" + b.dataset.tab));
  if (b.dataset.tab === "arch") renderArch();
  window.scrollTo(0, 0);
});

// ---------- Калкулация: заглавни полета ----------
function renderHeader() {
  document.querySelectorAll("[data-c]").forEach(el => {
    const k = el.dataset.c;
    if (el.type === "checkbox") el.checked = !!C[k]; else el.value = C[k] ?? "";
  });
  $("profitIn").placeholder = SX.profit; $("vatIn").placeholder = SX.vat;
}
document.querySelectorAll("[data-c]").forEach(el => {
  const k = el.dataset.c;
  el.addEventListener(el.type === "checkbox" ? "change" : "input", () => {
    C[k] = el.type === "checkbox" ? el.checked : el.value;
    if (el.classList.contains("n")) numCheck(el);
    touch(); update();
  });
});

// ---------- Заготовки ----------
function matOptions(sel) {
  return `<option value="">– избери –</option>` + SX.materials.map(m => `<option value="${esc(m.id)}"${m.id === sel ? " selected" : ""}>${esc(m.name)}</option>`).join("");
}
function shapeOptions(sel) { return Object.entries(SHAPES).map(([k, s]) => `<option value="${k}"${k === sel ? " selected" : ""}>${s.name}</option>`).join(""); }
function renderBlanks() {
  const box = $("blanks"); box.innerHTML = "";
  C.blanks.forEach((b, i) => {
    const sh = SHAPES[b.shape] || SHAPES.round;
    const d = document.createElement("div"); d.className = "blank";
    const dimLbl = sh.dims;
    d.innerHTML = `<div class="top"><b>Заготовка ${i + 1}</b><span class="sp"></span><label class="chk"><input type="checkbox" data-f="saw"${b.saw ? " checked" : ""}>Рязане на банциг</label><button class="ib del" data-a="del" title="Премахни" aria-label="Премахни заготовка">✕</button></div>
      <div class="bgrid">
        <div><label>Материал</label><select data-f="mat">${matOptions(b.mat)}</select></div>
        <div><label>Профил</label><select data-f="shape">${shapeOptions(b.shape)}</select></div>
        <div${dimLbl[0] ? "" : " hidden"}><label>${dimLbl[0] || ""} (мм)</label><input class="n" data-f="d1" inputmode="decimal"></div>
        <div${dimLbl[1] ? "" : " hidden"}><label>${dimLbl[1] || ""} (мм)</label><input class="n" data-f="d2" inputmode="decimal"></div>
        <div${b.shape === "kg" ? " hidden" : ""}><label>Дължина L (мм)</label><input class="n" data-f="len" inputmode="decimal"></div>
        <div><label>Бр. в 1 детайл</label><input class="n" data-f="per" inputmode="decimal"></div>
      </div>
      <div class="bgrid2">
        <div><label>Тегло кг/бр.</label><input class="n" data-f="kg" inputmode="decimal"></div>
        <div><label>Цена €/кг</label><input class="n" data-f="priceKg" inputmode="decimal"></div>
        <div><label>Рязане мин/бр.</label><input class="n" data-f="cut" inputmode="decimal"></div>
        <div><label>Цена заготовка</label><div class="outbox" data-o="price">0.00 €</div></div>
        <div><label>За поръчката</label><div class="outbox" data-o="batch">0.00 €</div></div>
      </div>`;
    d.querySelectorAll("[data-f]").forEach(el => {
      const f = el.dataset.f;
      if (el.type !== "checkbox" && el.tagName === "INPUT") el.value = b[f] ?? "";
      el.addEventListener(el.tagName === "SELECT" || el.type === "checkbox" ? "change" : "input", () => {
        b[f] = el.type === "checkbox" ? el.checked : el.value;
        if (el.classList.contains("n")) numCheck(el);
        touch();
        if (f === "shape" || f === "saw") renderBlanks(); else update();
      });
    });
    d.querySelector('[data-a="del"]').onclick = () => { C.blanks.splice(i, 1); touch(); renderBlanks(); };
    box.appendChild(d);
  });
  update();
}
$("addBlank").onclick = () => { const last = C.blanks[C.blanks.length - 1]; C.blanks.push({ ...emptyBlank(), mat: last ? last.mat : "al7075" }); touch(); renderBlanks(); };

// ---------- Операции ----------
function machOptions(sel) { return `<option value="">– избери –</option>` + SX.machines.map(m => `<option value="${esc(m.id)}"${m.id === sel ? " selected" : ""}>${esc(m.name)}</option>`).join(""); }
function renderOps() {
  const tb = $("ops"); tb.innerHTML = "";
  C.ops.forEach((o, i) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td class="idx">${i + 1}</td>
      <td><input data-f="name" placeholder="напр. страна 1, пробиване, струговане"></td>
      <td><select data-f="machine">${machOptions(o.machine)}</select></td>
      <td><input class="n" data-f="setup" inputmode="decimal" placeholder="0"></td>
      <td><input class="n" data-f="cycle" inputmode="decimal" placeholder="0"></td>
      <td class="out" data-o="rate" style="font-weight:400;color:var(--grey)"></td>
      <td class="out" data-o="sum"></td>
      <td class="act"><button class="ib" data-a="up" title="Нагоре">↑</button><button class="ib" data-a="down" title="Надолу">↓</button><button class="ib del" data-a="del" title="Премахни">✕</button></td>`;
    tr.querySelectorAll("[data-f]").forEach(el => {
      const f = el.dataset.f; if (el.tagName === "INPUT") el.value = o[f] ?? "";
      el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => { o[f] = el.value; if (el.classList.contains("n")) numCheck(el); touch(); update(); });
    });
    tr.querySelector('[data-a="up"]').onclick = () => { if (i > 0) { [C.ops[i - 1], C.ops[i]] = [C.ops[i], C.ops[i - 1]]; touch(); renderOps(); } };
    tr.querySelector('[data-a="down"]').onclick = () => { if (i < C.ops.length - 1) { [C.ops[i + 1], C.ops[i]] = [C.ops[i], C.ops[i + 1]]; touch(); renderOps(); } };
    tr.querySelector('[data-a="del"]').onclick = () => { C.ops.splice(i, 1); touch(); renderOps(); };
    tb.appendChild(tr);
  });
  update();
}
$("addOp").onclick = () => { const last = C.ops[C.ops.length - 1]; C.ops.push({ ...emptyOp(C.ops.length + 1), machine: last ? last.machine : "cnc" }); touch(); renderOps(); $("ops").lastElementChild?.querySelector("input")?.focus(); };

// ---------- Външни услуги ----------
function renderExt() {
  const tb = $("ext"); tb.innerHTML = "";
  if (!C.ext.length) tb.innerHTML = `<tr><td colspan="6" class="empty" style="padding:10px">Няма – добави, ако детайлът се анодира, закалява, боядисва и т.н.</td></tr>`;
  C.ext.forEach((e, i) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td class="idx">${i + 1}</td><td><input data-f="desc"></td>
      <td><input class="n" data-f="pc" inputmode="decimal" placeholder="0"></td><td><input class="n" data-f="batch" inputmode="decimal" placeholder="0"></td>
      <td class="out" data-o="sum"></td><td class="act"><button class="ib del" data-a="del" title="Премахни">✕</button></td>`;
    tr.querySelectorAll("[data-f]").forEach(el => { const f = el.dataset.f; el.value = e[f] ?? ""; el.addEventListener("input", () => { e[f] = el.value; if (el.classList.contains("n")) numCheck(el); touch(); update(); }); });
    tr.querySelector('[data-a="del"]').onclick = () => { C.ext.splice(i, 1); touch(); renderExt(); };
    tb.appendChild(tr);
  });
  update();
}
$("addExt").onclick = () => { C.ext.push(emptyExt()); touch(); renderExt(); $("ext").lastElementChild?.querySelector("input")?.focus(); };

// ---------- Резултати ----------
let LAST = null;
function update() {
  const r = calcAll(C, SX); LAST = r;
  const Q = r.Q, oh = nz(SX.laborOH);
  // заготовки
  [...$("blanks").children].forEach((d, i) => {
    const b = r.blanks[i], raw = C.blanks[i]; if (!b) return;
    const kgIn = d.querySelector('[data-f="kg"]'), pIn = d.querySelector('[data-f="priceKg"]'), cIn = d.querySelector('[data-f="cut"]');
    const autoKg = blankCalc({ ...raw, kg: "" }, SX).kg;
    kgIn.placeholder = raw.shape === "kg" ? "въведи" : fq(autoKg, 3);
    pIn.placeholder = b.m ? fq(nz(b.m.price)) : "0";
    cIn.placeholder = raw.saw ? fq(blankCalc({ ...raw, cut: "" }, SX).cut) : "—"; cIn.disabled = !raw.saw;
    d.querySelector('[data-o="price"]').innerHTML = `${fmt(b.price)} € <small>(${fq(b.kg, 3)} кг)</small>`;
    d.querySelector('[data-o="batch"]').innerHTML = `${fmt(b.price * b.per * Q * (1 + nz(SX.matMarkup) / 100))} € <small>+${nz(SX.matMarkup)}%</small>`;
  });
  [...$("ops").children].forEach((tr, i) => { const o = r.ops[i]; if (!o) return; tr.querySelector('[data-o="rate"]').textContent = fmt(o.rate); tr.querySelector('[data-o="sum"]').textContent = fmt(o.cost); });
  if (C.ext.length) [...$("ext").children].forEach((tr, i) => { const e = C.ext[i]; if (!e) return; tr.querySelector('[data-o="sum"]').textContent = fmt((nz(e.pc) * Q + nz(e.batch)) * (1 + nz(SX.extMarkup) / 100)); });
  $("laborTag").textContent = `CAD ${fmt(nz(SX.cadRate))} · CAM ${fmt(nz(SX.camRate))} · ръчен ${fmt(nz(SX.manRate))} €/ч, + ${oh}% доп. разходи`;
  $("extTag").textContent = `+ ${nz(SX.extMarkup)}% надценка`;

  // голямо табло
  $("rPc").textContent = fmt(r.offerTotal / Q) + " €";
  $("rQtyLbl").textContent = `Общо за ${Q} бр.`;
  $("rTot").textContent = fmt(r.offerTotal) + " €";
  $("rVatLbl").textContent = `ДДС ${r.vatRate}%`;
  $("rVat").textContent = fmt(r.vat) + " €";
  $("rWith").textContent = fmt(r.withVat) + " €";
  // за офертата
  $("oPc").textContent = fmt(r.offerPc) + " €";
  $("oMat").textContent = fmt(r.offerMat) + " €";
  $("oMatLine").hidden = !C.matSeparate;
  $("oHint").textContent = C.matSeparate
    ? `В офертата: Количество ${Q} × Изработка ${fmt(r.offerPc)} + Материал ${fmt(r.offerMat)} = ${fmt(r.offerTotal)} €. Материалът е с включена печалба.`
    : `В офертата: Количество ${Q} × Изработка ${fmt(r.offerPc)} = ${fmt(r.offerTotal)} €. Материалът е включен в цената на брой.`;
  // разбивка
  const prog = (r.cad + r.cam) * (1 + oh / 100), manual = r.man * (1 + oh / 100);
  const rows = [
    ["Материал", r.material], ["Рязане", r.saw], ["Машинни операции", r.opsCost],
    ["Програмиране CAD/CAM", prog], ["Ръчен труд", manual], ["Външни услуги", r.ext]
  ];
  const base = r.subtotal || 1;
  let h = rows.filter(x => x[1] > 0.004 || x[0] === "Материал" || x[0] === "Машинни операции")
    .map(([l, v]) => `<tr><td>${l}</td><td class="r">${fmt(v)}</td><td class="r">${fmt(v / Q)}</td><td class="r pct">${Math.round(v / base * 100)}%</td></tr>`).join("");
  h += `<tr class="sub"><td>Себестойност</td><td class="r">${fmt(r.subtotal)}</td><td class="r">${fmt(r.subtotal / Q)}</td><td></td></tr>`;
  h += `<tr><td>Печалба ${r.profitPct}%</td><td class="r">${fmt(r.profit)}</td><td class="r">${fmt(r.profit / Q)}</td><td></td></tr>`;
  if (r.ship) h += `<tr><td>Изпращане</td><td class="r">${fmt(r.ship)}</td><td class="r">${fmt(r.ship / Q)}</td><td></td></tr>`;
  const rd = r.offerTotal - r.total;
  if (Math.abs(rd) >= 0.005) h += `<tr><td>Закръгляне</td><td class="r">${fmt(rd)}</td><td class="r">${fmt(rd / Q)}</td><td></td></tr>`;
  h += `<tr class="tot"><td>Общо без ДДС</td><td class="r">${fmt(r.offerTotal)}</td><td class="r">${fmt(r.offerTotal / Q)}</td><td></td></tr>`;
  $("bd").innerHTML = h;
  const hrs = r.machMin / 60;
  const eff = hrs > 0 ? (r.offerTotal - r.material * (1 + r.profitPct / 100) - r.ext * (1 + r.profitPct / 100) - r.ship) / (hrs + (nz(C.cad) + nz(C.cam) + nz(C.manBatch) + nz(C.manPc) * Q) / 60) : 0;
  $("meta").innerHTML = `<span>Машинно време: <b>${fq(hrs, 2)} ч</b></span><span>Общо с труда: <b>${fq(hrs + (nz(C.cad) + nz(C.cam) + nz(C.manBatch) + nz(C.manPc) * Q) / 60, 2)} ч</b></span>${eff > 0 ? `<span title="Цена без материал, услуги и транспорт, разделена на всички часове">Средно: <b>${fmt(eff)} €/ч</b></span>` : ""}<span>(${fmt(toLv(r.offerTotal))} лв)</span>`;
  // предупреждения
  const w = $("warns");
  if (r.warn.length) { w.hidden = false; w.innerHTML = `<b>Провери:</b><ul>${r.warn.map(x => `<li>${esc(x)}</li>`).join("")}</ul>`; } else w.hidden = true;
  // ценови нива
  $("breaks").innerHTML = priceBreaks(C, SX).map(b => `<tr class="${b.cur ? "cur" : ""}"><td>${b.n} бр.${b.cur ? " ←" : ""}</td><td class="r">${fmt(b.pc)}</td><td class="r">${fmt(b.total)}</td></tr>`).join("");
}

// копиране към офертата
function offerDesc() { return [C.part, C.drawing ? "черт. " + C.drawing : ""].filter(Boolean).join(", ") || "Детайл"; }
const dec = v => f2(v).replace(".", ",");
document.querySelectorAll("[data-copy]").forEach(b => b.onclick = () => {
  const r = LAST || calcAll(C, SX), k = b.dataset.copy;
  if (k === "pc") copy(f2(r.offerPc), "Изработка/бр.");
  else if (k === "mat") copy(f2(r.offerMat), "Материалът");
  else if (k === "row") copy([offerDesc(), "бр.", r.Q, f2(r.offerPc), C.matSeparate ? f2(r.offerMat) : ""].join("\t"), "Редът");
  else copy(`${offerDesc()} – ${r.Q} бр.\nИзработка: ${dec(r.offerPc)} €/бр.${C.matSeparate ? `\nМатериал: ${dec(r.offerMat)} €` : ""}\nОбщо без ДДС: ${dec(r.offerTotal)} €\nС ДДС ${r.vatRate}%: ${dec(r.withVat)} €`, "Текстът");
});

// ---------- Кошница за офертата (прехвърляне към приложението „Оферти“) ----------
// Пакетът се копира като текст: първи ред OFFER_MARK, после JSON. „Оферти“ го разпознава при вмъкване.
const OFFER_MARK = "[КАЛКУЛАТОР→ОФЕРТА v1]";
let CART = LS.get("offerCart", []);
function cartText() {
  const client = CART.map(x => x.client).find(Boolean) || "";
  return OFFER_MARK + "\n" + JSON.stringify({ v: 1, client, items: CART.map(({ calcId, calcNo, desc, unit, qty, pc, mat, total }) => ({ calcId, calcNo, desc, unit, qty, pc, mat, total })) });
}
function renderCart() {
  $("cart").hidden = !CART.length; $("cartN").textContent = CART.length;
  const cls = [...new Set(CART.map(x => (x.client || "").trim()).filter(Boolean))];
  $("cartClient").textContent = cls.length ? "· " + cls.join(", ") : "";
  $("cartRows").innerHTML = CART.map((x, i) => `<tr><td>${esc(x.desc)}<br><small>№ ${esc(x.calcNo)} · ${x.qty} бр. × ${fmt(x.pc)}${x.mat ? ` + мат. ${fmt(x.mat)}` : ""}</small></td><td class="r"><b>${fmt(x.total)}</b></td><td class="r"><button class="ib del" data-i="${i}" title="Махни от списъка">✕</button></td></tr>`).join("");
  $("cartRows").querySelectorAll("[data-i]").forEach(b => b.onclick = () => { CART.splice(+b.dataset.i, 1); LS.set("offerCart", CART); renderCart(); if (CART.length) copy(cartText(), "Списъкът"); });
}
$("cartAdd").onclick = async () => {
  const r = calcAll(C, SX);
  if (!(r.offerTotal > 0)) { toast("Калкулацията е с нулева цена – няма какво да се добави"); return; }
  const other = CART.find(x => x.client && C.client && x.client.trim() !== C.client.trim());
  const go = async () => {
    if (dirty || !C.savedAt) await saveCalc();   // в офертата влиза само запазена калкулация
    const item = { calcId: C.id, calcNo: C.no, client: (C.client || "").trim(), desc: offerDesc(), unit: "бр.", qty: r.Q,
      pc: r.offerPc, mat: C.matSeparate ? r.offerMat : 0, total: r.offerTotal };
    const i = CART.findIndex(x => x.calcId === C.id);
    if (i >= 0) CART[i] = item; else CART.push(item);
    LS.set("offerCart", CART); renderCart();
    copy(cartText(), i >= 0 ? `Обновено (${CART.length} поз.) – копирано` : `Добавено (${CART.length} поз.) – копирано`);
  };
  if (other) modal("Друг клиент", `<p style="margin:0">В списъка има позиции за <b>${esc(other.client)}</b>, а тази калкулация е за <b>${esc(C.client)}</b>.</p>`,
    [["Отказ", "small", () => {}], ["Изчисти и започни нов списък", "small", () => { CART = []; go(); }], ["Добави все пак", "primary", go]]);
  else go();
};
$("cartCopy").onclick = () => copy(cartText(), "Списъкът");
$("cartClear").onclick = () => armed($("cartClear"), "Изчисти списъка", () => { CART = []; LS.set("offerCart", CART); renderCart(); toast("Списъкът е изчистен"); });
renderCart();

// ---------- Нова / Запази ----------
$("newBtn").onclick = () => {
  const go = () => { C = freshCalc(); dirty = false; LS.set("dirty", false); LS.set("draft", C); renderCalc(); toast("Нова калкулация № " + C.no); };
  if (dirty) modal("Незапазени промени", `<p style="margin:0">Текущата калкулация има незапазени промени.</p>`, [["Отказ", "small", () => {}], ["Запази и започни нова", "small", () => { saveCalc().then(go); }], ["Започни нова без запис", "primary", go]]);
  else go();
};
$("saveBtn").onclick = () => saveCalc();
document.addEventListener("keydown", e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveCalc(); } });

function renderCalc() { renderHeader(); renderBlanks(); renderOps(); renderExt(); setState(); renderClients(); }
function renderClients() { const set = [...new Set(ARCH.map(x => (x.client || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "bg")); $("clientList").innerHTML = set.map(c => `<option value="${esc(c)}"></option>`).join(""); }

// ---------- Архив ----------
function openCalc(d, asCopy) {
  const go = () => {
    const c = clone(d); delete c.sum; delete c.updated;
    if (asCopy) { c.id = uid("c"); c.no = String(SX.nextNo || "1"); c.date = today(); c.savedAt = 0; }
    C = { ...freshCalc(), ...c }; dirty = !!asCopy; LS.set("dirty", dirty); LS.set("draft", C);
    renderCalc(); document.querySelector('nav button[data-tab="calc"]').click();
    toast(asCopy ? "Копие – нов № " + C.no : "Отворена № " + C.no);
  };
  if (dirty) modal("Незапазени промени", `<p style="margin:0">Текущата калкулация има незапазени промени. Да ги загубя ли?</p>`, [["Отказ", "small", () => {}], ["Отвори без запис", "primary", go]]);
  else go();
}
function renderArch() {
  const q = $("archQ").value.trim().toLowerCase();
  const list = ARCH.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0)).filter(x => !q || [x.no, x.client, x.part, x.drawing, x.notes].join(" ").toLowerCase().includes(q));
  $("archCount").textContent = `${list.length} от ${ARCH.length}`;
  const tb = $("arch");
  if (!list.length) { tb.innerHTML = `<tr><td colspan="9" class="empty">${ARCH.length ? "Няма съвпадения" : "Още няма запазени калкулации – натисни „Запази“ в калкулацията."}</td></tr>`; return; }
  tb.innerHTML = "";
  list.forEach(x => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${esc(x.no)}</td><td>${esc(x.date)}</td><td>${esc(x.client)}</td><td>${esc(x.part)}</td><td>${esc(x.drawing)}</td><td class="r">${esc(x.qty)}</td><td class="r">${fmt(x.sum?.pc)}</td><td class="r"><b>${fmt(x.sum?.total)}</b></td>
      <td class="act"><button class="small" data-a="open">Отвори</button> <button class="small" data-a="copy">Копие</button> <button class="ib del" data-a="del" title="Изтрий">✕</button></td>`;
    tr.querySelector('[data-a="open"]').onclick = () => openCalc(x, false);
    tr.querySelector('[data-a="copy"]').onclick = () => openCalc(x, true);
    const del = tr.querySelector('[data-a="del"]');
    del.onclick = () => armed(del, "✕", () => deleteCalc(x.id));
    tb.appendChild(tr);
  });
}
$("archQ").addEventListener("input", renderArch);

// ---------- Настройки ----------
function renderSettingsInputs() {
  document.querySelectorAll("[data-s]").forEach(el => { el.value = SX[el.dataset.s] ?? ""; });
  $("laborNote").textContent = `Крайна ставка с ${nz(SX.laborOH)}% доп. разходи: CAD ${fmt(nz(SX.cadRate) * (1 + nz(SX.laborOH) / 100))} €/ч · CAM ${fmt(nz(SX.camRate) * (1 + nz(SX.laborOH) / 100))} €/ч · ръчен ${fmt(nz(SX.manRate) * (1 + nz(SX.laborOH) / 100))} €/ч (без печалбата). В лева: ${fmt(toLv(SX.cadRate))} / ${fmt(toLv(SX.camRate))} / ${fmt(toLv(SX.manRate))} лв/ч преди доп. разходи.`;
}
document.querySelectorAll("[data-s]").forEach(el => el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => {
  SX[el.dataset.s] = el.value; if (el.classList.contains("n")) numCheck(el);
  saveSettings(); renderSettingsInputs(); $("profitIn").placeholder = SX.profit; $("vatIn").placeholder = SX.vat; update();
}));
function renderMachines() {
  const tb = $("mach"); tb.innerHTML = "";
  SX.machines.forEach((m, i) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td><input data-f="name"></td><td><input class="n" data-f="rate" inputmode="decimal"></td><td><input class="n" data-f="amort" inputmode="decimal"></td>
      <td class="out" data-o="h"></td><td class="out" data-o="lv" style="font-weight:400;color:var(--grey)"></td><td class="act"><button class="ib del" data-a="del" title="Премахни">✕</button></td>`;
    const out = () => { const h = nz(m.rate) * (1 + nz(m.amort) / 100); tr.querySelector('[data-o="h"]').textContent = fmt(h); tr.querySelector('[data-o="lv"]').textContent = fmt(toLv(m.rate)); };
    tr.querySelectorAll("[data-f]").forEach(el => { const f = el.dataset.f; el.value = m[f] ?? ""; el.addEventListener("input", () => { m[f] = el.value; if (el.classList.contains("n")) numCheck(el); out(); saveSettings(); refreshSelects(); }); });
    const del = tr.querySelector('[data-a="del"]');
    del.onclick = () => armed(del, "✕", () => { SX.machines.splice(i, 1); saveSettings(); renderMachines(); refreshSelects(); });
    out(); tb.appendChild(tr);
  });
  $("sawMach").innerHTML = machOptions(SX.sawMachine);
}
$("sawMach").onchange = e => { SX.sawMachine = e.target.value; saveSettings(); update(); };
$("addMach").onclick = () => { SX.machines.push({ id: uid("m"), name: "Нова машина", rate: "", amort: "30" }); saveSettings(); renderMachines(); refreshSelects(); $("mach").lastElementChild.querySelector("input").select(); };
function renderMaterials() {
  const tb = $("mats"); tb.innerHTML = "";
  SX.materials.forEach((m, i) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td><input data-f="name"></td><td><input class="n" data-f="density" inputmode="decimal"></td><td><input class="n" data-f="price" inputmode="decimal"></td>
      <td class="out" data-o="lv" style="font-weight:400;color:var(--grey)"></td><td><input class="n" data-f="saw" inputmode="decimal"></td><td class="act"><button class="ib del" data-a="del" title="Премахни">✕</button></td>`;
    const out = () => tr.querySelector('[data-o="lv"]').textContent = fmt(toLv(m.price));
    tr.querySelectorAll("[data-f]").forEach(el => { const f = el.dataset.f; el.value = m[f] ?? ""; el.addEventListener("input", () => { m[f] = el.value; if (el.classList.contains("n")) numCheck(el); out(); saveSettings(); refreshSelects(); }); });
    const del = tr.querySelector('[data-a="del"]');
    del.onclick = () => armed(del, "✕", () => { SX.materials.splice(i, 1); saveSettings(); renderMaterials(); refreshSelects(); });
    out(); tb.appendChild(tr);
  });
}
$("addMat").onclick = () => { SX.materials.push({ id: uid("mt"), name: "Нов материал", density: "7.85", price: "", saw: "0.06" }); saveSettings(); renderMaterials(); refreshSelects(); $("mats").lastElementChild.querySelector("input").select(); };
let selT;
function refreshSelects() {   // имената в падащите менюта на калкулацията
  clearTimeout(selT); selT = setTimeout(() => {
    $("blanks").querySelectorAll('[data-f="mat"]').forEach((s, i) => s.innerHTML = matOptions(C.blanks[i]?.mat));
    $("ops").querySelectorAll('[data-f="machine"]').forEach((s, i) => s.innerHTML = machOptions(C.ops[i]?.machine));
    const sm = $("sawMach"); if (document.activeElement !== sm) sm.innerHTML = machOptions(SX.sawMachine);
    update();
  }, 300);
}
function renderSettings() { renderSettingsInputs(); renderMachines(); renderMaterials(); }
$("resetBtn").onclick = () => armed($("resetBtn"), "Върни настройките по подразбиране", () => {
  const keepNo = SX.nextNo; SX = mergeSettings(null); SX.nextNo = keepNo; saveSettings(); renderSettings(); renderCalc(); toast("Настройките са върнати");
});

// резервно копие
let downloads = null;
$("expBtn").onclick = async () => {
  const data = JSON.stringify({ app: "mcalc", v: 1, exported: new Date().toISOString(), settings: SX, calcs: ARCH }, null, 1);
  const filename = `Калкулации резервно копие ${today()}.json`;
  if (!downloads && window.claude?.use) { try { downloads = await window.claude.use("downloads"); } catch (e) {} }
  if (downloads) {
    try { const r = await downloads.save({ filename, data: new Blob([data], { type: "application/json" }) }); if (r && r.status === "saved") toast("Резервното копие е изтеглено"); }
    catch (e) { if (!(e && e.code === "declined")) toast("Изтеглянето не стана – опитай пак"); }
    return;
  }
  if (!window.claude) {
    const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast("Изтеглено в „Изтегляния“"); return;
  }
  copy(data, "Резервното копие");
};
$("impFile").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  let d; try { d = JSON.parse(await f.text()); } catch (x) { toast("Файлът не е валиден"); return; }
  if (!d || d.app !== "mcalc") { toast("Това не е резервно копие от калкулатора"); return; }
  const n = (d.calcs || []).length;
  modal("Зареждане на резервно копие", `<p style="margin:0">В копието: настройки и ${n} калкулации. Калкулациите със същия № ще бъдат заменени, а другите се добавят.</p>`, [["Отказ", "small", () => {}], ["Зареди", "primary", () => {
    SX = mergeSettings(d.settings); saveSettings();
    (d.calcs || []).forEach(c => { const i = ARCH.findIndex(x => x.id === c.id); if (i >= 0) ARCH[i] = c; else ARCH.push(c); if (db && !readOnly) dbWrite("calcs/" + c.id, () => db.doc("calcs/" + c.id).set(c)); });
    LS.set("calcs", ARCH); renderSettings(); renderCalc(); renderArch(); toast("Заредено"); GH.schedule(300);
  }]]);
};

// ---------- Синхронизация с частно GitHub хранилище ----------
function mergeData(local, remote, adopt) {
  const out = { app: "mcalc", v: 1 };
  const ls = local.settings || {}, rs = remote && remote.settings;
  out.settings = clone(rs && (adopt || (rs.updatedAt || 0) > (ls.updatedAt || 0)) ? rs : ls);
  out.settings.nextNo = String(Math.max(parseInt(ls.nextNo, 10) || 1, parseInt(rs && rs.nextNo, 10) || 1));
  const del = { ...(remote && remote.deleted || {}) };
  Object.entries(local.deleted || {}).forEach(([k, t]) => { if (!(del[k] >= t)) del[k] = t; });
  const map = new Map();
  [...(remote && remote.calcs || []), ...(local.calcs || [])].forEach(c => { if (!c || !c.id) return; const o = map.get(c.id); if (!o || (c.updated || 0) > (o.updated || 0)) map.set(c.id, c); });
  out.calcs = [...map.values()].filter(c => !(del[c.id] >= (c.updated || 0))).sort((a, b) => (b.updated || 0) - (a.updated || 0)).map(clone);
  const cut = Date.now() - 365 * 864e5; Object.keys(del).forEach(k => { if (del[k] < cut) delete del[k]; });
  out.deleted = del;
  return out;
}
const canon = d => JSON.stringify({ s: d.settings || null, c: [...(d.calcs || [])].sort((a, b) => a.id < b.id ? -1 : 1), d: d.deleted || {} });

const GH = (() => {
  let cfg = LS.get("gh", null), state = "idle", last = 0, err = "", timer = null, running = null, again = false;
  const encPath = p => p.split("/").map(encodeURIComponent).join("/");
  const api = (c, p, opt = {}) => fetch(`https://api.github.com/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}${p}`, {
    ...opt, cache: "no-store",
    headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + c.token, "X-GitHub-Api-Version": "2022-11-28", ...(opt.body ? { "Content-Type": "application/json" } : {}) }
  });
  const enc = s => { const b = new TextEncoder().encode(s); let bin = ""; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(bin); };
  const dec = b64 => new TextDecoder().decode(Uint8Array.from(atob(String(b64).replace(/\s/g, "")), ch => ch.charCodeAt(0)));
  const httpErr = (r, where) => {
    const m = { 401: "Токенът е невалиден или е изтекъл", 403: "Токенът няма право за запис (нужно е Contents: Read and write)", 404: "Хранилището или файлът не са намерени – провери името и до кои хранилища има достъп токенът" }[r.status];
    const er = new Error(m || `GitHub върна грешка ${r.status}${where ? " (" + where + ")" : ""}`); er.status = r.status; return er;
  };
  async function pull() {
    const r = await api(cfg, `/contents/${encPath(cfg.path)}?ref=${encodeURIComponent(cfg.branch)}`);
    if (r.status === 404) return { sha: null, data: null };
    if (!r.ok) throw httpErr(r, "четене");
    const j = await r.json();
    let b64 = j.content;
    if (!b64 || j.encoding === "none") { const r2 = await api(cfg, `/git/blobs/${j.sha}`); if (!r2.ok) throw httpErr(r2, "четене"); b64 = (await r2.json()).content; }
    let data = null; try { data = JSON.parse(dec(b64)); } catch (e) { throw new Error("Файлът с данни в GitHub е повреден"); }
    return { sha: j.sha, data };
  }
  async function push(data, sha) {
    const body = { message: "Калкулатор: синхронизация " + new Date().toISOString().slice(0, 16).replace("T", " "), content: enc(JSON.stringify(data, null, 1)), branch: cfg.branch };
    if (sha) body.sha = sha;
    let r = await api(cfg, `/contents/${encPath(cfg.path)}`, { method: "PUT", body: JSON.stringify(body) });
    if (r.status === 404 && !sha) { delete body.branch; r = await api(cfg, `/contents/${encPath(cfg.path)}`, { method: "PUT", body: JSON.stringify(body) }); }   // празно хранилище
    if (r.status === 409 || (r.status === 422 && sha)) { const e = new Error("conflict"); e.conflict = true; throw e; }
    if (!r.ok) throw httpErr(r, "запис");
  }
  const snapshot = () => ({ settings: SX, calcs: ARCH, deleted: DEL });
  function applyLocal(m) {
    if (canon(m) === canon(snapshot())) return;
    const setChanged = JSON.stringify(m.settings) !== JSON.stringify(SX);
    SX = mergeSettings(m.settings); ARCH = m.calcs; DEL = m.deleted;
    LS.set("settings", SX); LS.set("calcs", ARCH); LS.set("deleted", DEL);
    if (setChanged) { renderSettings(); refreshSelects(); $("profitIn").placeholder = SX.profit; $("vatIn").placeholder = SX.vat; }
    renderArch(); renderClients();
    const nx = parseInt(SX.nextNo, 10), cur = parseInt(C.no, 10);
    if (!C.savedAt && !dirty && !isNaN(nx) && !isNaN(cur) && cur < nx) { C.no = String(nx); renderHeader(); LS.set("draft", C); }
  }
  async function once(adopt) {
    const { sha, data } = await pull();
    const m = mergeData(snapshot(), data, adopt);
    applyLocal(m);
    if (!data || canon(m) !== canon(data)) await push(m, sha);
  }
  async function sync(adopt) {
    if (!cfg || mode !== "local") return;
    if (running) { again = true; return running; }
    state = "busy"; setSync(); renderCard();
    running = (async () => {
      for (let i = 0; i < 3; i++) {
        try { await once(adopt && i === 0); state = "ok"; last = Date.now(); err = ""; return; }
        catch (e) { if (e.conflict && i < 2) continue; state = "err"; err = e.message || String(e); if (e.status === 401) setTimeout(() => AUTH.expired(), 0); return; }
      }
    })();
    await running; running = null; setSync(); renderCard();
    if (state === "err") toast("Синхронизация: " + err, 5000);
    if (again) { again = false; return sync(); }
  }
  function schedule(ms) { if (!cfg || mode !== "local") return; clearTimeout(timer); timer = setTimeout(() => sync(), ms ?? 2500); }
  function label() {
    if (state === "busy") return "Синхронизиране…";
    if (state === "err") return "⚠ Синхронизацията спря";
    if (state === "ok") return "Общ файл ✓ <b>" + new Date(last).toTimeString().slice(0, 5) + "</b>";
    return "GitHub";
  }
  async function connect(c) {
    const r = await api(c, "");
    if (!r.ok) throw httpErr(r, "хранилище");
    const repo = await r.json();
    if (!repo.private) throw new Error("Хранилището е публично – данните (клиенти, цени) ще се виждат от всички. Направи го Private или избери друго.");
    if (repo.permissions && !repo.permissions.push) throw new Error("Токенът може само да чете – нужно е Contents: Read and write");
    cfg = { ...c, branch: c.branch || repo.default_branch || "main" };
    LS.set("gh", cfg);
    await sync(true);   // ако в GitHub вече има данни – настройките идват оттам
    if (state === "err") { const e = err; cfg = null; LS.set("gh", null); state = "idle"; setSync(); renderCard(); throw new Error(e); }
  }
  function disconnect() { cfg = null; LS.set("gh", null); state = "idle"; err = ""; setSync(); renderCard(); }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && cfg && Date.now() - last > 20000) sync(); });
  return { get cfg() { return cfg; }, get state() { return state; }, get err() { return err; }, get last() { return last; }, schedule, sync, connect, disconnect, label };
})();

function renderCard() {
  const card = $("ghCard"); if (!card) return;
  card.hidden = mode !== "local";
  const c = GH.cfg;
  $("ghForm").hidden = !!c; $("ghOn").hidden = !c;
  if (c) {
    $("ghWhere").textContent = `${c.owner}/${c.repo} · ${c.path}`;
    $("ghStatus").innerHTML = GH.state === "err" ? `<span style="color:var(--err)">Грешка: ${esc(GH.err)}</span>`
      : GH.state === "busy" ? "Синхронизиране…" : GH.last ? `Последна синхронизация: ${new Date(GH.last).toLocaleString("bg-BG")}` : "";
  }
}
$("ghConnect").onclick = async () => {
  const c = { owner: $("ghOwner").value.trim(), repo: $("ghRepo").value.trim(), token: $("ghToken").value.trim(), path: $("ghPath").value.trim() || "data/kalkulacii.json" };
  if (!c.token) { toast("Постави ключа"); return; }
  const b = $("ghConnect"); b.disabled = true; b.textContent = "Свързване…";
  try { await GH.connect(c); $("ghToken").value = ""; toast("Свързано – данните са общи"); }
  catch (e) { toast(e.message || String(e), 7000); }
  finally { b.disabled = false; b.textContent = "Свържи"; renderCard(); }
};
$("ghNow").onclick = () => GH.sync();
$("ghOff").onclick = () => armed($("ghOff"), "Изключи", () => { GH.disconnect(); toast("Синхронизацията е изключена – данните остават в браузъра"); });

// ---------- Вход с парола (ключът за GitHub е заключен с паролата във vault.json) ----------
const OWNER = "tenevtech-jpg", SITE_REPO = "kalkulator", DATA_REPO = "kalkulator-danni", DATA_PATH = "data/kalkulacii.json", ITER = 600000;
const AUTH = (() => {
  const te = new TextEncoder(), td = new TextDecoder();
  const b64 = u8 => { let s = ""; u8.forEach(b => s += String.fromCharCode(b)); return btoa(s); };
  const ub64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function key(pw, salt, iter) {
    const base = await crypto.subtle.importKey("raw", te.encode(pw), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function seal(pw, token) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(pw, salt, ITER), te.encode(token)));
    return { v: 1, kdf: "PBKDF2-SHA256", iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
  }
  async function open(pw, v) {
    try { return td.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: ub64(v.iv) }, await key(pw, ub64(v.salt), v.iter || ITER), ub64(v.ct))); }
    catch (e) { return null; }
  }
  async function loadVault() {
    const urls = [`https://raw.githubusercontent.com/${OWNER}/${SITE_REPO}/main/vault.json?t=${Date.now()}`, `vault.json?t=${Date.now()}`];
    let reached = false;
    for (const u of urls) {
      try { const r = await fetch(u, { cache: "no-store" }); reached = true; if (r.ok) { const j = await r.json(); if (j && j.ct) return j; } } catch (e) {}
    }
    if (!reached) throw new Error("offline");
    return null;
  }
  const gh = (token, p, opt = {}) => fetch(`https://api.github.com/repos/${OWNER}/${p}`, { ...opt, cache: "no-store",
    headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + token, "X-GitHub-Api-Version": "2022-11-28", ...(opt.body ? { "Content-Type": "application/json" } : {}) } });
  async function writeVault(token, vault) {
    const path = `${SITE_REPO}/contents/vault.json`;
    const cur = await gh(token, path + "?ref=main");
    const sha = cur.ok ? (await cur.json()).sha : undefined;
    const content = btoa(JSON.stringify(vault, null, 1));
    const r = await gh(token, path, { method: "PUT", body: JSON.stringify({ message: "Калкулатор: заключен ключ за вход", content, branch: "main", ...(sha ? { sha } : {}) }) });
    if (!r.ok) throw new Error(r.status === 403 || r.status === 404 ? "Ключът няма право за запис в хранилището „kalkulator“ – добави и него към ключа" : "GitHub върна грешка " + r.status);
  }
  let vault = null, busy = false;
  const ov = () => $("login");
  function show(view, msg) {
    ov().hidden = false; document.body.classList.add("locked");
    const map = { lgLogin: "lgForm", lgSetup: "suForm", lgWait: "lgWait" };
    Object.entries(map).forEach(([k, id]) => $(id).hidden = k !== view);
    $("lgMsg").textContent = msg || ""; $("lgMsg").hidden = !msg;
    const f = view === "lgLogin" ? $("lgPw") : view === "lgSetup" ? $("suPw") : null; if (f) setTimeout(() => f.focus(), 50);
  }
  function hide() { ov().hidden = true; document.body.classList.remove("locked"); }
  async function enter(token) {
    await GH.connect({ owner: OWNER, repo: DATA_REPO, path: DATA_PATH, token, branch: "main" });
    hide(); setSync(); toast("Влязохте – данните са заредени");
  }
  async function start() {
    if (GH.cfg) { hide(); GH.sync(); return; }
    show("lgWait");
    try { vault = await loadVault(); } catch (e) { show("lgWait", "Няма връзка с интернет – опитайте отново след малко."); setTimeout(start, 8000); return; }
    show(vault ? "lgLogin" : "lgSetup");
  }
  $("lgForm").onsubmit = async e => {
    e.preventDefault(); if (busy) return; busy = true; const b = $("lgBtn"); b.disabled = true; b.textContent = "Проверка…";
    try {
      const token = await open($("lgPw").value, vault);
      if (!token) { show("lgLogin", "Грешна парола"); $("lgPw").select(); return; }
      await enter(token); $("lgPw").value = "";
    } catch (x) { show("lgLogin", x.status === 401 ? "Ключът в GitHub е изтекъл – натиснете „Нов ключ“ отдолу." : (x.message || String(x))); }
    finally { busy = false; b.disabled = false; b.textContent = "Вход"; }
  };
  $("suForm").onsubmit = async e => {
    e.preventDefault(); if (busy) return;
    const pw = $("suPw").value, pw2 = $("suPw2").value, token = $("suTok").value.trim();
    if (pw.length < 6) { show("lgSetup", "Паролата трябва да е поне 6 знака"); return; }
    if (pw !== pw2) { show("lgSetup", "Паролите не съвпадат"); return; }
    if (!/^(github_pat_|ghp_)/.test(token)) { show("lgSetup", "Постави ключа от GitHub (започва с github_pat_)"); return; }
    busy = true; const b = $("suBtn"); b.disabled = true; b.textContent = "Настройване…";
    try {
      await enter(token);                         // проверява достъпа до данните
      await writeVault(token, await seal(pw, token));
      ["suPw", "suPw2", "suTok"].forEach(id => $(id).value = "");
      toast("Готово – на другите устройства влизате само с паролата", 5000);
    } catch (x) { GH.disconnect(); show("lgSetup", x.message || String(x)); }
    finally { busy = false; b.disabled = false; b.textContent = "Запази и влез"; }
  };
  $("lgNewKey").onclick = () => show("lgSetup", "Въведете паролата и нов ключ от GitHub.");
  $("lgBack").onclick = () => show(vault ? "lgLogin" : "lgSetup");
  function logout() { GH.disconnect(); LS.set("gh", null); start(); }
  function expired() { GH.disconnect(); vault = null; start().then(() => { if (!$("lgForm").hidden) $("lgMsg").hidden = false, $("lgMsg").textContent = "Ключът за GitHub е изтекъл или е отменен – влезте с „Нов ключ“."; }); }
  return { start, logout, expired };
})();
$("logoutBtn").onclick = () => armed($("logoutBtn"), "Изход", () => AUTH.logout());

// ---------- Облачно хранилище (db) ----------
(async () => {
  if (!window.claude?.use) { mode = "local"; setSync(); return; }
  mode = "wait"; setSync();
  try { db = await window.claude.use("db"); } catch (e) { db = null; }
  if (!db) { mode = "local"; setSync(); return; }
  mode = "db"; setSync();
  let gotS = false, gotC = false;
  const timer = setTimeout(() => { if (!gotS || !gotC) { $("sync").textContent = "Облакът не отговаря – работи се локално"; } }, 10000);
  db.doc("config/settings").onSnapshot(s => {
    if (!s.metadata.fromCache) { gotS = true; if (gotC) clearTimeout(timer); }
    if (s.metadata.hasPendingWrites || Date.now() - settingsEditT < 3000) return;
    if (s.exists) { SX = mergeSettings(clone(s.data())); LS.set("settings", SX); renderSettings(); refreshSelects(); $("profitIn").placeholder = SX.profit; $("vatIn").placeholder = SX.vat; }
    else if (!s.metadata.fromCache && LS.get("settings", null)) saveSettings();   // първо качване на локалните настройки
  }, e => { mode = "local"; setSync(); });
  db.collection("calcs").orderBy("updated", "desc").limit(1000).onSnapshot(q => {
    if (!q.metadata.fromCache) { gotC = true; if (gotS) clearTimeout(timer); setSync(); }
    const remote = q.docs.map(d => ({ ...clone(d.data()), id: d.id }));
    if (!q.metadata.fromCache && !remote.length && ARCH.length) {   // качи локалния архив веднъж
      ARCH.forEach(c => dbWrite("calcs/" + c.id, () => db.doc("calcs/" + c.id).set(c)));
      return;
    }
    if (remote.length || !q.metadata.fromCache) { ARCH = remote; LS.set("calcs", ARCH); renderArch(); renderClients(); }
  }, e => { mode = "local"; setSync(); });
})();

// ---------- Старт ----------
renderSettings(); renderCalc(); setSync(); renderCard();
AUTH.start();
