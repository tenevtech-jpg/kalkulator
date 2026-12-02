"""Кошница „Добави към офертата“: калкулаторът копира пакет за приложението „Оферти“.
Пускане: python3 tests/test_offer_cart.py [път до „Оферти …html“ ...]  (Playwright, симулиран GitHub)
С подадени файлове на „Оферти“ проверява и вмъкването там."""
import asyncio, json, base64, re, sys, pathlib
INDEX = str(pathlib.Path(__file__).resolve().parent.parent / "index.html")
from playwright.async_api import async_playwright
DATA = {"sha": None, "content": None, "n": 0}; VAULT = {"sha": None, "content": None}
H = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*"}
CLIP = "window.__clip=''; Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{window.__clip=t}, readText:async()=>window.__clip}});"
async def api(route):
    req = route.request; url = req.url.split("?")[0]; m = req.method
    if m == "OPTIONS": return await route.fulfill(status=204, headers=H)
    if "github_pat_GOOD" not in req.headers.get("authorization", ""): return await route.fulfill(status=401, json={}, headers=H)
    if re.search(r"/repos/tenevtech-jpg/kalkulator-danni$", url): return await route.fulfill(status=200, json={"private": True, "default_branch": "main", "permissions": {"push": True}}, headers=H)
    store = VAULT if url.endswith("/kalkulator/contents/vault.json") else DATA
    if "/contents/" in url and m == "GET":
        if store["content"] is None: return await route.fulfill(status=404, json={}, headers=H)
        return await route.fulfill(status=200, json={"sha": store["sha"], "content": store["content"], "encoding": "base64"}, headers=H)
    if "/contents/" in url and m == "PUT":
        b = json.loads(req.post_data)
        if store["sha"] and b.get("sha") != store["sha"]: return await route.fulfill(status=409, json={}, headers=H)
        DATA["n"] += 1; store["sha"] = "s%d" % DATA["n"]; store["content"] = b["content"]
        return await route.fulfill(status=200, json={}, headers=H)
    await route.fulfill(status=500, headers=H)
async def raw(route):
    if VAULT["content"] is None: return await route.fulfill(status=404, body="", headers=H)
    await route.fulfill(status=200, body=base64.b64decode(VAULT["content"]), headers={**H, "Content-Type": "application/json"})
async def calc_item(pg, client, part, qty, d1, ln, setup, mat_sep=True):
    await pg.fill('[data-c="client"]', client); await pg.fill('[data-c="part"]', part); await pg.fill('[data-c="qty"]', qty)
    await pg.fill('#blanks [data-f="d1"]', d1); await pg.fill('#blanks [data-f="len"]', ln)
    await pg.locator('#ops [data-f="setup"]').first.fill(setup)
    if await pg.is_checked('[data-c="matSeparate"]') != mat_sep: await pg.click('[data-c="matSeparate"]')
    await pg.wait_for_timeout(200)
async def main():
    errs = []; ok = True
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1300, "height": 900}); await ctx.add_init_script(CLIP)
        await ctx.route("https://api.github.com/**", api); await ctx.route("https://raw.githubusercontent.com/**", raw)
        pg = await ctx.new_page(); pg.on("pageerror", lambda e: errs.append(str(e)))
        await pg.goto("file://" + INDEX); await pg.wait_for_timeout(600)
        await pg.fill("#suPw", "test-parola-123"); await pg.fill("#suPw2", "test-parola-123"); await pg.fill("#suTok", "github_pat_GOOD")
        await pg.click("#suBtn"); await pg.wait_for_timeout(3000)
        print("cart hidden at start:", await pg.is_hidden("#cart"))
        await calc_item(pg, "Волтера България ООД", "Планка", "4", "50", "100", "60", True)
        await pg.click("#cartAdd"); await pg.wait_for_timeout(1500)
        await pg.click("#newBtn"); await pg.wait_for_timeout(300)
        await calc_item(pg, "Волтера България ООД", "Втулка", "10", "30", "40", "45", False)
        await pg.click("#cartAdd"); await pg.wait_for_timeout(1500)
        await pg.click("#cartAdd"); await pg.wait_for_timeout(800)   # повторно – обновява, не дублира
        clip = await pg.evaluate("window.__clip")
        p = json.loads(clip.split("\n", 1)[1])
        print("cart rows:", await pg.locator("#cartRows tr").count(), "| packet items:", len(p["items"]), "| client:", p["client"])
        for x in p["items"]: print("  ", x["desc"], x["qty"], x["pc"], x["mat"], x["total"])
        arch = json.loads(base64.b64decode(DATA["content"]).decode()) if DATA["content"] else {}
        saved = [c.get("part") for c in (arch.get("calcs") or {}).values()] if isinstance(arch.get("calcs"), dict) else [c.get("part") for c in arch.get("calcs", [])]
        print("calcs saved before adding:", sorted(saved))
        ok &= len(p["items"]) == 2 and p["client"] == "Волтера България ООД" and p["items"][1]["mat"] == 0
        for x in p["items"]: ok &= abs(x["qty"] * x["pc"] + x["mat"] - x["total"]) < 0.005
        # друг клиент → питане
        await pg.click("#newBtn"); await pg.wait_for_timeout(300)
        await calc_item(pg, "Друг ЕООД", "Ос", "1", "20", "50", "30")
        await pg.click("#cartAdd"); await pg.wait_for_timeout(500)
        print("other client modal:", await pg.is_visible("#modal.on"), (await pg.inner_text("#mBody"))[:60])
        await pg.click("#mBtns >> text=Отказ")
        await pg.screenshot(path="/tmp/cart.png", full_page=False)
        for f in sys.argv[1:]:
            op = await ctx.new_page(); op.on("pageerror", lambda e: errs.append(str(e)))
            await op.goto("file://" + f); await op.wait_for_timeout(500)
            await op.evaluate("window.__clip = arguments[0]" if False else "c => window.__clip = c", clip)
            await op.evaluate("localStorage.setItem(APP.store + 'clients', JSON.stringify([{name:'Волтера България ООД',vat:'BG205837459',address:'гр.София',mol:'К. Д.',contact:''}]))")
            await op.reload(); await op.wait_for_timeout(400)
            await op.evaluate("c => window.__clip = c", clip)
            await op.click("#calcBtn"); await op.wait_for_timeout(300)
            await op.click("#calcBtn"); await op.wait_for_timeout(300)  # повторно – не дублира
            S = await op.evaluate("S")
            rows = [it for it in S["items"] if it["desc"]]
            print(pathlib.Path(f).name, "| rows:", [(r["desc"], r["qty"], r["price"], r.get("mat")) for r in rows], "| client:", S["client"]["name"], S["client"]["vat"])
            print("   total:", await op.inner_text("#tBase"), "| toast:", (await op.inner_text("#msg")).replace("\n", " / "))
            ok &= len(rows) == 2 and S["client"]["vat"] == "BG205837459"
            await op.screenshot(path="/tmp/" + ("ig" if "Инженеринг" in f else "ip") + ".png", full_page=True)
    print("errors:", errs or "none"); print("RESULT:", "OK" if ok and not errs else "FAIL")
asyncio.run(main())
