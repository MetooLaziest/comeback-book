// Exercise an actual service worker on a nested path like a GitHub Pages project.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {createServer} = require("node:http");
const {readFile} = require("node:fs/promises");
const path = require("node:path");
const {chromium} = require("playwright");

test("installed shell reopens offline and keeps the correct day's diary", async () => {
  const files = path.join(__dirname, "static");
  const types = {".js":"text/javascript", ".html":"text/html", ".css":"text/css",
                 ".png":"image/png", ".webmanifest":"application/manifest+json"};
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const match = /^\/book\/([A-Za-z0-9.-]*)$/.exec(pathname);
    if (!match) { res.writeHead(404).end(); return; }
    const name = match[1] || "index.html";
    try {
      const data = await readFile(path.join(files, name));
      res.writeHead(200, {"Content-Type": types[path.extname(name)]}).end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({channel:"chrome"});
    const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true});
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("http://127.0.0.1:" + server.address().port + "/book/");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const manifest = await page.evaluate(async () => (await fetch(document.querySelector('link[rel="manifest"]').href)).json());
    assert.equal(manifest.name, "逆袭之书");
    await context.setOffline(true);
    await page.reload();
    // The catalogue is part of the installed shell, including after a cold offline reload.
    await page.locator('[data-nav="settings"]').first().click();
    const preset = page.locator("#model-preset");
    const flash = "阿里云百炼（北京） · qwen3-vl-flash";
    const plus = "阿里云百炼（北京） · qwen3-vl-plus";
    await preset.selectOption({label: flash});
    assert.equal(await page.locator("#base-url").inputValue(), "https://dashscope.aliyuncs.com/compatible-mode/v1");
    await page.locator("#api-key").fill("test-only");
    await preset.selectOption({label: plus});
    assert.equal(await page.locator("#api-key").inputValue(), "test-only");
    await preset.selectOption({label: "OpenAI · gpt-4.1-mini"});
    assert.equal(await page.locator("#api-key").inputValue(), "");
    await page.locator('#settings-form [type="submit"]').click();
    await page.waitForFunction(async () => (await MobileDiary.api("settings")).model === "gpt-4.1-mini");
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#model-preset")?.selectedOptions[0]?.textContent === "OpenAI · gpt-4.1-mini");

    const dates = await page.evaluate(async () => {
      const reference = "2026-01-01";
      const {items} = await MobileDiary.api("preview", {date:reference,text:"昨天 苹果 95 kcal"});
      await MobileDiary.api("confirm", {request_id:"offline-test",items});
      return Promise.all(["2025-12-31",reference].map(date => MobileDiary.api("day?date=" + date)));
    });
    assert.deepEqual(dates.map(day => day.total_kcal), [95,0]);
    await page.reload();
    assert.equal(await page.evaluate(async () => (await MobileDiary.api("day?date=2025-12-31")).entries.length),1);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
