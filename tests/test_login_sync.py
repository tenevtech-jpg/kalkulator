import asyncio, json, base64, re, pathlib
INDEX = str(pathlib.Path(__file__).resolve().parent.parent / "index.html")
from playwright.async_api import async_playwright
DATA={"sha":None,"content":None,"n":0}; VAULT={"sha":None,"content":None}
H={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"*","Access-Control-Allow-Methods":"*"}
async def api(route):
    req=route.request; url=req.url.split("?")[0]; m=req.method
    if m=="OPTIONS": return await route.fulfill(status=204, headers=H)
    auth=req.headers.get("authorization","")
    if "github_pat_GOOD" not in auth: return await route.fulfill(status=401, json={}, headers=H)
    if re.search(r"/repos/tenevtech-jpg/kalkulator-danni$", url): return await route.fulfill(status=200, json={"private":True,"default_branch":"main","permissions":{"push":True}}, headers=H)
    store = VAULT if url.endswith("/kalkulator/contents/vault.json") else DATA
    if "/contents/" in url and m=="GET":
        if store["content"] is None: return await route.fulfill(status=404, json={}, headers=H)
        return await route.fulfill(status=200, json={"sha":store["sha"],"content":store["content"],"encoding":"base64"}, headers=H)
    if "/contents/" in url and m=="PUT":
        b=json.loads(req.post_data)
        if store["sha"] and b.get("sha")!=store["sha"]: return await route.fulfill(status=409, json={}, headers=H)
        DATA["n"]+=1; store["sha"]="s%d"%DATA["n"]; store["content"]=b["content"]
        return await route.fulfill(status=200, json={}, headers=H)
    await route.fulfill(status=500, headers=H)
async def raw(route):
    if VAULT["content"] is None: return await route.fulfill(status=404, body="", headers=H)
    await route.fulfill(status=200, body=base64.b64decode(VAULT["content"]), headers={**H,"Content-Type":"application/json"})
async def dev(b, errs):
    ctx=await b.new_context(viewport={"width":1300,"height":900})
    await ctx.route("https://api.github.com/**", api); await ctx.route("https://raw.githubusercontent.com/**", raw)
    pg=await ctx.new_page(); pg.on("pageerror", lambda e: errs.append(str(e)))
    await pg.goto("file://" + INDEX + ""); await pg.wait_for_timeout(600); return pg
async def main():
    errs=[]
    async with async_playwright() as pw:
        b=await pw.chromium.launch()
        A=await dev(b,errs)
        print("A first screen setup visible:", await A.is_visible("#suForm"))
        await A.screenshot(path="/tmp/l1.png")
        await A.fill("#suPw","test-parola-123"); await A.fill("#suPw2","test-parola-123"); await A.fill("#suTok","github_pat_GOOD")
        await A.click("#suBtn"); await A.wait_for_timeout(4000)
        print("A overlay hidden:", not await A.is_visible("#login"), "| vault stored:", VAULT["content"] is not None, "| status:", await A.inner_text("#sync"))
        v=json.loads(base64.b64decode(VAULT["content"])); print("vault has token in clear?", "GOOD" in json.dumps(v), "| iter", v["iter"])
        await A.fill('[data-c="part"]','Фланец'); await A.click('#saveBtn'); await A.wait_for_timeout(1500)
        B=await dev(b,errs)
        print("B login form visible:", await B.is_visible("#lgForm"))
        await B.fill("#lgPw","greshna"); await B.click("#lgBtn"); await B.wait_for_timeout(3000)
        print("B wrong pw msg:", await B.inner_text("#lgMsg"))
        await B.fill("#lgPw","test-parola-123"); await B.click("#lgBtn"); await B.wait_for_timeout(4000)
        await B.click('nav button[data-tab="arch"]'); await B.wait_for_timeout(300)
        print("B archive:", (await B.inner_text('#arch'))[:50].replace("\n"," "))
        await B.reload(); await B.wait_for_timeout(800)
        print("B after reload overlay hidden (remembered):", not await B.is_visible("#login"))
        lo=B.locator("#logoutBtn"); await lo.click(); await lo.click(); await B.wait_for_timeout(1500)
        print("B after logout login visible:", await B.is_visible("#lgForm"))
        await B.screenshot(path="/tmp/l2.png")
    print("errors:", errs or "none")
asyncio.run(main())
