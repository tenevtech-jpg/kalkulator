"""Тест на стартовия шаблон: вход, запис, второ устройство, изтриване, изход.
Пускане: python3 starter/test_starter.py   (Playwright; GitHub е симулиран, парола и ключ са фиктивни)"""
import asyncio, json, base64, re, pathlib
from playwright.async_api import async_playwright
INDEX = str(pathlib.Path(__file__).resolve().parent / "index.html")
DATA = {"sha": None, "content": None}; VAULT = {"sha": None, "content": None}; N = [0]
H = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*"}
async def api(route):
    req = route.request; url = req.url.split("?")[0]; m = req.method
    if m == "OPTIONS": return await route.fulfill(status=204, headers=H)
    if "github_pat_GOOD" not in req.headers.get("authorization", ""): return await route.fulfill(status=401, json={}, headers=H)
    if re.search(r"/repos/[^/]+/[^/]+-danni$", url): return await route.fulfill(status=200, json={"private": True, "permissions": {"push": True}}, headers=H)
    store = VAULT if url.endswith("/contents/vault.json") else DATA
    if m == "GET":
        if store["content"] is None: return await route.fulfill(status=404, json={}, headers=H)
        return await route.fulfill(status=200, json={"sha": store["sha"], "content": store["content"], "encoding": "base64"}, headers=H)
    b = json.loads(req.post_data)
    if store["sha"] and b.get("sha") != store["sha"]: return await route.fulfill(status=409, json={}, headers=H)
    N[0] += 1; store["sha"] = "s%d" % N[0]; store["content"] = b["content"]
    await route.fulfill(status=200, json={}, headers=H)
async def raw(route):
    if VAULT["content"] is None: return await route.fulfill(status=404, body="", headers=H)
    await route.fulfill(status=200, body=base64.b64decode(VAULT["content"]), headers={**H, "Content-Type": "application/json"})
def remote(): return json.loads(base64.b64decode(DATA["content"]))
async def dev(b, errs):
    ctx = await b.new_context(); await ctx.route("https://api.github.com/**", api); await ctx.route("https://raw.githubusercontent.com/**", raw)
    pg = await ctx.new_page(); pg.on("pageerror", lambda e: errs.append(str(e)))
    await pg.goto("file://" + INDEX); await pg.wait_for_timeout(500); return pg
async def main():
    errs = []; ok = True
    def check(name, cond):
        nonlocal ok; ok &= bool(cond); print(("OK  " if cond else "FAIL") + " " + name)
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        A = await dev(b, errs)
        check("A: първоначална настройка", await A.is_visible("#cl-sf"))
        await A.fill("#cl-p1", "test-parola-123"); await A.fill("#cl-p2", "test-parola-123"); await A.fill("#cl-tk", "github_pat_GOOD")
        await A.click("#cl-sb"); await A.wait_for_timeout(3500)
        check("A: влезе, vault е записан", not await A.is_visible("#cl-login") and VAULT["content"])
        check("vault не съдържа ключа в чист вид", "GOOD" not in base64.b64decode(VAULT["content"]).decode())
        await A.fill("#name", "Детайл 1"); await A.fill("#val", "42"); await A.click("#f button"); await A.wait_for_timeout(1200)
        check("A: записът е в общия файл", [i["name"] for i in remote()["items"]] == ["Детайл 1"])
        B = await dev(b, errs)
        await B.fill("#cl-pw", "greshna"); await B.click("#cl-lb"); await B.wait_for_timeout(2500)
        check("B: грешна парола отказана", "Грешна" in await B.inner_text("#cl-m"))
        await B.fill("#cl-pw", "test-parola-123"); await B.click("#cl-lb"); await B.wait_for_timeout(3500)
        check("B: вижда записа на A", "Детайл 1" in await B.inner_text("#list"))
        await B.click("[data-del]"); await B.wait_for_timeout(1200)
        check("B: изтриването стига до файла", remote()["items"] == [])
        await A.evaluate("Cloud.sync()"); await A.wait_for_timeout(1000)
        check("A: изтриването се вижда и при A", "Детайл 1" not in await A.inner_text("#list"))
        await B.reload(); await B.wait_for_timeout(800)
        check("B: помни входа след презареждане", not await B.is_visible("#cl-login"))
        await B.click("#out"); await B.wait_for_timeout(1500)
        check("B: след изход пита паролата", await B.is_visible("#cl-lf"))
    check("без JS грешки", not errs); errs and print(errs)
    raise SystemExit(0 if ok else 1)
asyncio.run(main())
