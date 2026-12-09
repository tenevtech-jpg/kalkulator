/* cloud.js – вход с парола + една JSON „база данни“ в частно GitHub хранилище.
 * Изваден от калкулатора (tenevtech-jpg/kalkulator). Копира се в ново приложение БЕЗ промени –
 * всичко специфично се подава в Cloud.init({...}).
 *
 * Модел на данните (един файл в частното хранилище):
 *   { app, v, settings: {..., updatedAt}, items: [{ id, updated, ... }], deleted: { id: ms } }
 *
 * API:
 *   await Cloud.init({ owner, siteRepo, dataRepo, dataPath, appId, title, defaults, onChange })
 *   Cloud.data                      → { settings, items, deleted } (само за четене)
 *   Cloud.saveItem(obj)             → записва/обновява (нужно obj.id; updated се слага сам)
 *   Cloud.deleteItem(id)
 *   Cloud.saveSettings(obj)         → заменя настройките
 *   Cloud.sync()                    → ръчна синхронизация
 *   Cloud.logout()
 *   Cloud.status                    → "idle" | "busy" | "ok" | "err"
 *   onChange(data, why)             → вика се след всяка промяна (why: "local" | "remote" | "login")
 */
(function () {
  "use strict";
  const ITER = 600000;
  let C = null;                     // конфигурация
  let data = null;                  // { settings, items, deleted }
  let auth = null;                  // { token } след вход
  let state = "idle", lastSync = 0, lastErr = "", running = null, again = false, timer = null, vault = null, busy = false;

  // ---------- localStorage ----------
  const K = k => `${C.appId}.${k}`;
  const lsGet = (k, d) => { try { const v = localStorage.getItem(K(k)); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const lsSet = (k, v) => { try { if (v === null) localStorage.removeItem(K(k)); else localStorage.setItem(K(k), JSON.stringify(v)); } catch (e) {} };
  const clone = o => JSON.parse(JSON.stringify(o));
  const persist = () => lsSet("data", data);
  const emit = why => { try { C.onChange && C.onChange(data, why); } catch (e) { console.error(e); } };

  // ---------- сливане (последният записал печели, по запис) ----------
  function merge(local, remote, adopt) {
    const out = { app: C.appId, v: 1 };
    const ls = local.settings || {}, rs = remote && remote.settings;
    out.settings = clone(rs && (adopt || (rs.updatedAt || 0) > (ls.updatedAt || 0)) ? rs : ls);
    const del = { ...(remote && remote.deleted || {}) };
    Object.entries(local.deleted || {}).forEach(([k, t]) => { if (!(del[k] >= t)) del[k] = t; });
    const map = new Map();
    [...(remote && remote.items || []), ...(local.items || [])].forEach(it => {
      if (!it || !it.id) return; const o = map.get(it.id);
      if (!o || (it.updated || 0) > (o.updated || 0)) map.set(it.id, it);
    });
    out.items = [...map.values()].filter(it => !(del[it.id] >= (it.updated || 0))).sort((a, b) => (b.updated || 0) - (a.updated || 0)).map(clone);
    const cut = Date.now() - 365 * 864e5; Object.keys(del).forEach(k => { if (del[k] < cut) delete del[k]; });
    out.deleted = del;
    return out;
  }
  const canon = d => JSON.stringify({ s: d.settings || null, i: [...(d.items || [])].sort((a, b) => a.id < b.id ? -1 : 1), d: d.deleted || {} });

  // ---------- GitHub Contents API ----------
  const api = (token, repo, p, opt = {}) => fetch(`https://api.github.com/repos/${C.owner}/${repo}${p}`, {
    ...opt, cache: "no-store",
    headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + token, "X-GitHub-Api-Version": "2022-11-28", ...(opt.body ? { "Content-Type": "application/json" } : {}) }
  });
  const encPath = p => p.split("/").map(encodeURIComponent).join("/");
  const b64enc = s => { const b = new TextEncoder().encode(s); let bin = ""; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(bin); };
  const b64dec = s => new TextDecoder().decode(Uint8Array.from(atob(String(s).replace(/\s/g, "")), c => c.charCodeAt(0)));
  function httpErr(r) {
    const m = { 401: "Ключът за GitHub е невалиден или изтекъл", 403: "Ключът няма право за запис (Contents: Read and write)", 404: "Хранилището не е намерено или ключът няма достъп до него" }[r.status];
    const e = new Error(m || "GitHub върна грешка " + r.status); e.status = r.status; return e;
  }
  async function pull() {
    const r = await api(auth.token, C.dataRepo, `/contents/${encPath(C.dataPath)}?ref=main`);
    if (r.status === 404) return { sha: null, remote: null };
    if (!r.ok) throw httpErr(r);
    const j = await r.json(); let b = j.content;
    if (!b || j.encoding === "none") { const r2 = await api(auth.token, C.dataRepo, `/git/blobs/${j.sha}`); if (!r2.ok) throw httpErr(r2); b = (await r2.json()).content; }
    return { sha: j.sha, remote: JSON.parse(b64dec(b)) };
  }
  async function push(d, sha) {
    const body = { message: `${C.title}: запис ${new Date().toISOString().slice(0, 16).replace("T", " ")}`, content: b64enc(JSON.stringify(d, null, 1)), branch: "main", ...(sha ? { sha } : {}) };
    const r = await api(auth.token, C.dataRepo, `/contents/${encPath(C.dataPath)}`, { method: "PUT", body: JSON.stringify(body) });
    if (r.status === 409 || (r.status === 422 && sha)) { const e = new Error("conflict"); e.conflict = true; throw e; }
    if (!r.ok) throw httpErr(r);
  }
  async function syncOnce(adopt) {
    const { sha, remote } = await pull();
    const m = merge(data, remote, adopt);
    if (canon(m) !== canon(data)) { data = { settings: m.settings, items: m.items, deleted: m.deleted }; persist(); emit(adopt ? "login" : "remote"); }
    if (!remote || canon(m) !== canon(remote)) await push(m, sha);
  }
  async function sync(adopt) {
    if (!auth) return;
    if (running) { again = true; return running; }
    state = "busy"; status();
    running = (async () => {
      for (let i = 0; i < 3; i++) {
        try { await syncOnce(adopt && i === 0); state = "ok"; lastSync = Date.now(); lastErr = ""; return; }
        catch (e) { if (e.conflict && i < 2) continue; state = "err"; lastErr = e.message; if (e.status === 401) setTimeout(expired, 0); return; }
      }
    })();
    await running; running = null; status();
    if (again) { again = false; return sync(); }
  }
  const schedule = ms => { if (!auth) return; clearTimeout(timer); timer = setTimeout(() => sync(), ms); };

  // ---------- криптиране на ключа с паролата ----------
  const te = new TextEncoder(), td = new TextDecoder();
  const u8b64 = u8 => { let s = ""; u8.forEach(b => s += String.fromCharCode(b)); return btoa(s); };
  const b64u8 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function kdf(pw, salt, iter) {
    const base = await crypto.subtle.importKey("raw", te.encode(pw), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function seal(pw, token) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await kdf(pw, salt, ITER), te.encode(token)));
    return { v: 1, kdf: "PBKDF2-SHA256", iter: ITER, salt: u8b64(salt), iv: u8b64(iv), ct: u8b64(ct) };
  }
  async function unseal(pw, v) {
    try { return td.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64u8(v.iv) }, await kdf(pw, b64u8(v.salt), v.iter || ITER), b64u8(v.ct))); }
    catch (e) { return null; }
  }
  async function loadVault() {
    let reached = false;
    for (const u of [`https://raw.githubusercontent.com/${C.owner}/${C.siteRepo}/main/vault.json?t=${Date.now()}`, `vault.json?t=${Date.now()}`]) {
      try { const r = await fetch(u, { cache: "no-store" }); reached = true; if (r.ok) { const j = await r.json(); if (j && j.ct) return j; } } catch (e) {}
    }
    if (!reached) throw new Error("offline");
    return null;
  }
  async function writeVault(token, v) {
    const p = `/contents/vault.json`;
    const cur = await api(token, C.siteRepo, p + "?ref=main");
    const sha = cur.ok ? (await cur.json()).sha : undefined;
    const r = await api(token, C.siteRepo, p, { method: "PUT", body: JSON.stringify({ message: `${C.title}: заключен ключ за вход`, content: btoa(JSON.stringify(v, null, 1)), branch: "main", ...(sha ? { sha } : {}) }) });
    if (!r.ok) throw new Error(r.status === 403 || r.status === 404 ? `Ключът няма право за запис в „${C.siteRepo}“ – добави и него към ключа` : "GitHub върна грешка " + r.status);
  }
  async function connect(token) {
    const r = await api(token, C.dataRepo, "");
    if (!r.ok) throw httpErr(r);
    const repo = await r.json();
    if (!repo.private) throw new Error(`„${C.dataRepo}“ е публично – данните ще се виждат от всички. Направи го Private.`);
    if (repo.permissions && !repo.permissions.push) throw new Error("Ключът може само да чете – нужно е Contents: Read and write");
    auth = { token }; lsSet("auth", auth);
    await sync(true);
    if (state === "err") { const m = lastErr; auth = null; lsSet("auth", null); throw new Error(m); }
  }

  // ---------- екран за вход (вгражда се сам) ----------
  const CSS = `#cl-login{position:fixed;inset:0;z-index:9999;background:#2A2E52;display:flex;align-items:center;justify-content:center;padding:16px;font:14px system-ui,sans-serif}
#cl-login[hidden],#cl-login [hidden]{display:none!important}
#cl-login .b{background:#fff;color:#2A2E52;border-radius:14px;padding:26px 24px;width:100%;max-width:380px;box-shadow:0 10px 40px rgba(0,0,0,.3)}
#cl-login h2{margin:0 0 14px;font-size:20px}#cl-login p{margin:0 0 12px;color:#6B7375;font-size:13px}
#cl-login form{display:grid;gap:10px}#cl-login label{font-size:12px;color:#6B7375;display:block;margin-bottom:3px}
#cl-login input{width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid #D5D9DA;border-radius:8px;font:inherit}
#cl-login .go{background:#5F66AE;color:#fff;border:0;border-radius:8px;padding:10px;font:600 15px system-ui;cursor:pointer}
#cl-login .ln{background:none;border:0;color:#5F66AE;padding:4px 0;font:13px system-ui;cursor:pointer;justify-self:start}
#cl-login .m{background:#fdf3f2;color:#B3261E;border-radius:8px;padding:8px 10px;font-size:13px;margin-bottom:10px}`;
  function mount() {
    const st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
    const d = document.createElement("div"); d.id = "cl-login";
    d.innerHTML = `<div class="b"><h2></h2><div class="m" id="cl-m" hidden></div><p id="cl-w">Зареждане…</p>
<form id="cl-lf" hidden><input name="username" autocomplete="username" hidden><div><label for="cl-pw">Парола</label><input id="cl-pw" type="password" autocomplete="current-password" required></div>
<button class="go" id="cl-lb">Вход</button><button type="button" class="ln" id="cl-nk">Нов ключ от GitHub (при изтекъл ключ)</button></form>
<form id="cl-sf" hidden><p>Първоначална настройка – прави се веднъж. После навсякъде се влиза само с паролата.</p>
<div><label for="cl-p1">Парола за вход</label><input id="cl-p1" type="password" autocomplete="new-password" required></div>
<div><label for="cl-p2">Повторете паролата</label><input id="cl-p2" type="password" autocomplete="new-password" required></div>
<div><label for="cl-tk">Ключ от GitHub</label><input id="cl-tk" type="password" autocomplete="off" placeholder="github_pat_…" required></div>
<button class="go" id="cl-sb">Запази и влез</button><button type="button" class="ln" id="cl-bk">Назад</button></form></div>`;
    d.querySelector("h2").textContent = C.title;
    document.body.appendChild(d);
    const $ = id => document.getElementById(id);
    $("cl-lf").onsubmit = async e => {
      e.preventDefault(); if (busy) return; busy = true; const b = $("cl-lb"); b.disabled = true; b.textContent = "Проверка…";
      try { const tk = await unseal($("cl-pw").value, vault); if (!tk) { view("cl-lf", "Грешна парола"); return; } await connect(tk); $("cl-pw").value = ""; hide(); }
      catch (x) { view("cl-lf", x.status === 401 ? "Ключът е изтекъл – натиснете „Нов ключ от GitHub“." : x.message); }
      finally { busy = false; b.disabled = false; b.textContent = "Вход"; }
    };
    $("cl-sf").onsubmit = async e => {
      e.preventDefault(); if (busy) return;
      const p1 = $("cl-p1").value, p2 = $("cl-p2").value, tk = $("cl-tk").value.trim();
      if (p1.length < 6) return view("cl-sf", "Паролата трябва да е поне 6 знака");
      if (p1 !== p2) return view("cl-sf", "Паролите не съвпадат");
      if (!/^(github_pat_|ghp_)/.test(tk)) return view("cl-sf", "Постави ключа от GitHub (започва с github_pat_)");
      busy = true; const b = $("cl-sb"); b.disabled = true; b.textContent = "Настройване…";
      try { await connect(tk); await writeVault(tk, await seal(p1, tk)); ["cl-p1", "cl-p2", "cl-tk"].forEach(i => $(i).value = ""); hide(); }
      catch (x) { auth = null; lsSet("auth", null); view("cl-sf", x.message); }
      finally { busy = false; b.disabled = false; b.textContent = "Запази и влез"; }
    };
    $("cl-nk").onclick = () => view("cl-sf", "Въведете паролата и нов ключ от GitHub.");
    $("cl-bk").onclick = () => view(vault ? "cl-lf" : "cl-sf");
  }
  function view(id, msg) {
    const el = document.getElementById("cl-login"); el.hidden = false;
    ["cl-w", "cl-lf", "cl-sf"].forEach(x => document.getElementById(x).hidden = x !== id);
    const m = document.getElementById("cl-m"); m.textContent = msg || ""; m.hidden = !msg;
  }
  const hide = () => { document.getElementById("cl-login").hidden = true; status(); };
  async function gate() {
    if (auth) { hide(); sync(); return; }
    view("cl-w");
    try { vault = await loadVault(); } catch (e) { view("cl-w", "Няма интернет – нов опит след малко."); setTimeout(gate, 8000); return; }
    view(vault ? "cl-lf" : "cl-sf");
  }
  function expired() { auth = null; lsSet("auth", null); vault = null; gate(); }
  function status() { try { C.onStatus && C.onStatus({ state, lastSync, lastErr }); } catch (e) {} }

  // ---------- публичен API ----------
  window.Cloud = {
    async init(cfg) {
      C = { title: "Приложение", defaults: {}, ...cfg };
      ["owner", "siteRepo", "dataRepo", "dataPath", "appId"].forEach(k => { if (!C[k]) throw new Error("Cloud.init: липсва " + k); });
      data = lsGet("data", null) || { settings: { ...clone(C.defaults) }, items: [], deleted: {} };
      data.settings = { ...clone(C.defaults), ...data.settings };
      auth = lsGet("auth", null);
      mount(); emit("local");
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && auth && Date.now() - lastSync > 20000) sync(); });
      await gate();
    },
    get data() { return data; },
    get status() { return state; },
    saveItem(obj) {
      if (!obj || !obj.id) throw new Error("saveItem: нужно е id");
      const it = { ...clone(obj), updated: Date.now() };
      const i = data.items.findIndex(x => x.id === it.id);
      if (i >= 0) data.items[i] = it; else data.items.unshift(it);
      persist(); emit("local"); schedule(300); return it;
    },
    deleteItem(id) { data.items = data.items.filter(x => x.id !== id); data.deleted[id] = Date.now(); persist(); emit("local"); schedule(300); },
    saveSettings(obj) { data.settings = { ...clone(obj), updatedAt: Date.now() }; persist(); emit("local"); schedule(2500); },
    sync: () => sync(),
    logout() { auth = null; lsSet("auth", null); gate(); },
    newId: p => (p || "i") + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    _merge: merge
  };
})();
