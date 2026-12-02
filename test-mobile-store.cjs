// Integration tests against a real browser's IndexedDB. Supply Playwright through
// NODE_PATH (or a local installation), then run node --test test-mobile-store.cjs.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {chromium, webkit, devices} = require("playwright");

test("mobile ledger serializes writes, preserves dates and isolates settings", async () => {
  const browser = process.env.MEAL_QUEST_TEST_BROWSER === "webkit"
    ? await webkit.launch()
    : await chromium.launch({channel: "chrome"});
  try {
    const context = await browser.newContext({...devices["iPhone 13"], serviceWorkers: "block"});
    await context.route("https://diary.test/**", route => route.fulfill({
      contentType: "text/html", body: "<!doctype html><title>Test diary</title>"
    }));
    await context.addInitScript({path: path.join(__dirname, "static/mobile-store.js")});
    const first = await context.newPage();
    const second = await context.newPage();
    await Promise.all([first.goto("https://diary.test/"), second.goto("https://diary.test/")]);
    const call = (page, route, data) => page.evaluate(([r, d]) => MobileDiary.api(r, d), [route, data]);
    const api = (r, d) => call(first, r, d);
    const date = "2024-02-29";
    const meal = {kind: "meal", date, label: " 青菜\n 豆腐 ", kcal: 210};
    const patch = {kind: "profile", date, weight_kg: 66.5};
    const batch = {request_id: "from-phone", items: [meal, patch]};

    assert.deepEqual(await api("day?date=" + date), {
      date, entries: [], total_kcal: 0, profile: null, streak: 0
    });

    // Both windows retry the same operation against the same database.
    await Promise.all([api("confirm", batch), call(second, "confirm", batch)]);
    let result = await api("day?date=" + date);
    assert.equal(result.entries.length, 1);
    assert.equal(result.total_kcal, 210);
    assert.equal(result.entries[0].label, "青菜  豆腐");
    assert.equal(result.streak, 1);
    assert.deepEqual(result.profile, {height_cm: null, weight_kg: 66.5, age: null});
    await assert.rejects(api("confirm", {...batch, items: [patch]}), /标识/);
    await assert.rejects(api("confirm", {request_id: "invalid", items: [meal, {...patch, weight_kg: true}]}), /数值/);
    await assert.rejects(api("confirm", {request_id: "extra", items: [{...meal, photo: "data:"}]}), /名称/);
    for (const invalid of ["0000-01-01", "2023-02-29", "2024-2-9", "2024-01-01T00:00:00Z"]) {
      await assert.rejects(api("day?date=" + invalid), /日期/);
    }
    await assert.rejects(api("history?end=0001-01-01&days=2"), /范围/);
    await assert.rejects(api("history?end=2024-02-01&days=1.1"), /整数/);
    await api("profile", {date: "2024-02-26", height_cm: 173, weight_kg: 67, age: 30});
    await api("confirm", {request_id: "changes", items: [
      {...meal, date: "2024-02-28", kcal: 0}, {kind: "profile", date: "2024-03-02", age: 31},
      {kind: "profile", date, weight_kg: 68}
    ]});
    await api("confirm", batch); // A committed retry must not reapply the prior weight.
    await first.reload();
    result = await api("day?date=" + date);
    assert.equal(result.streak, 2);
    assert.deepEqual(result.profile, {height_cm: 173, weight_kg: 68, age: 30});
    assert.equal((await api("day?date=2024-03-01")).streak, 0);
    assert.equal((await api("day?date=2024-03-02")).profile.age, 31);
    assert.deepEqual(await api("history?end=2024-03-01&days=3"), {
      days: [
        {date: "2024-02-28", count: 1, total_kcal: 0},
        {date, count: 1, total_kcal: 210},
        {date: "2024-03-01", count: 0, total_kcal: 0}
      ], weights: [{date, weight_kg: 68}]
    });

    const service = {base_url: "https://example.test/v1", model: "vision"};
    await api("settings", {...service, api_key: "test-key"});
    await api("settings", service);
    assert.deepEqual(await api("settings"), {...service, has_key: true});
    await first.evaluate(() => {
      globalThis.MealIntake = {preview: (date, text, settings, photo) =>
        ({date, text, key: settings.api_key, photo})};
    });
    assert.deepEqual(await api("preview", {date, text: "苹果", photo: "sample"}), {
      date, text: "苹果", key: "test-key", photo: "sample"
    });
    await api("settings", {...service, base_url: "http://127.0.0.1:1000/v1"});
    assert.equal((await api("settings")).has_key, false);
    await assert.rejects(api("settings", {...service, base_url: "http://example.test/v1"}), /HTTPS/);
    await assert.rejects(api("settings", {...service, base_url: "https://user:pass@example.test/v1"}), /凭据/);
    await api("settings", {base_url: "", model: ""});
    assert.deepEqual(await api("settings"), {base_url: "", model: "", has_key: false});
  } finally {
    await browser.close();
  }
});
