"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
require("./static/mobile-intake.js");
const {preview} = globalThis.MealIntake;

const config = {base_url: "https://model.example/v1", model: "my-model", api_key: "test-only-key", history: "PRIVATE_DIARY"};
const jpeg = "data:image/jpeg;base64,/9j/2Q==";

function answer(data) {
  return new Response(JSON.stringify({choices: [{message: {content: JSON.stringify(data)}}]}));
}

test("mobile date arithmetic anchors meals and measurements to the selected calendar day", async () => {
  const cases = [
    ["2026-01-01", "昨晚苹果 95 kcal", "2025-12-31"],
    ["2024-03-01", "昨日苹果95 kcal", "2024-02-29"],
    ["2024-03-01", "2023-01-07 苹果95千卡", "2023-01-07"],
    ["2024-03-01", "2024年2月28日 梨90大卡", "2024-02-28"],
    ["2026-03-01", "今儿 1.5 个苹果 128 千卡", "2026-03-01"],
  ];
  for (const [ref, text, expected] of cases) {
    const result = await preview(ref, text, config);
    assert.equal(result.source, "local");
    assert.equal(result.items[0].date, expected);
  }
  const result = await preview("2026-03-01", "今天我的身高1.75米，体重136.5斤，年龄25岁", {});
  assert.deepEqual(result.items, [{kind: "profile", date: "2026-03-01", height_cm: 175, weight_kg: 68.25, age: 25}]);
});

test("invalid, ambiguous and multiple dates cannot reach the model", async t => {
  const calls = t.mock.method(globalThis, "fetch", () => { throw new Error("unexpected network"); });
  for (const note of ["昨天苹果，今天梨", "上周水果", "6.1 苹果95 kcal", "2025-02-29 鸡蛋", "那会儿", "元旦 苹果95 kcal"]) {
    await assert.rejects(preview("2026-03-01", note, config, jpeg), /日期/);
  }
  assert.equal(calls.mock.callCount(), 0);
});

test("photo request contains just this event and the compressed photo", async t => {
  const calls = t.mock.method(globalThis, "fetch", async () => answer({items: [
    {kind: "meal", label: "白米饭", portion: "约半碗", kcal: 130},
    {kind: "meal", label: "煎蛋", portion: "1 个", kcal: 95},
  ]}));
  const {source, items} = await preview("2026-12-01", "昨天午餐，饭吃了一半", config, jpeg);
  assert.equal(source, "llm");
  assert.deepEqual(items[0], {kind: "meal", date: "2026-11-30", label: "白米饭（约半碗）", kcal: 130});
  assert.equal(items.length, 2);
  const [url, req] = calls.mock.calls[0].arguments;
  assert.equal(url, "https://model.example/v1/chat/completions");
  assert.equal(req.redirect, "error");
  assert.equal(req.credentials, "omit");
  assert.equal(req.headers.Authorization, "Bearer test-only-key");
  assert.equal(req.signal.aborted, false);
  assert.doesNotMatch(req.body, /test-only-key|PRIVATE_DIARY/);
  const payload = JSON.parse(req.body);
  assert.equal(payload.model, config.model);
  assert.equal(payload.messages.length, 2);
  const [textPart, imagePart] = payload.messages[1].content;
  assert.deepEqual(JSON.parse(textPart.text), {event_date: "2026-11-30", note: "午餐,饭吃了一半"});
  assert.deepEqual(imagePart, {type: "image_url", image_url: {url: jpeg}});
  const photoAlone = await preview("2026-12-01", "", config, jpeg);
  assert.equal(photoAlone.items[1].date, "2026-12-01");
});

test("text estimate uses ordinary chat-completions text and checks the note as evidence", async t => {
  const calls = t.mock.method(globalThis, "fetch", async () => answer({items: [{kind: "meal", label: "牛肉面", kcal: 510}]}));
  const result = await preview("2026-04-15", "昨天我吃了一碗牛肉面", config);
  assert.deepEqual(result.items[0], {kind: "meal", label: "牛肉面", date: "2026-04-14", kcal: 510});
  const payload = JSON.parse(calls.mock.calls[0].arguments[1].body);
  assert.equal(typeof payload.messages[1].content, "string");
  calls.mock.mockImplementation(async () => answer({items: [{kind: "meal", label: "水饺", kcal: 400}]}));
  await assert.rejects(preview("2026-04-15", "我吃了一碗牛肉面", config), /核对/);
});

test("rejects image-derived profile, model dates, bad portions, noninteger kcal, and excessive rows", async t => {
  const calls = t.mock.method(globalThis, "fetch");
  const meal = {kind: "meal", label: "米饭", portion: "一小碗", kcal: 150};
  for (const items of [
    [{kind: "profile", weight_kg: 65}],
    [{...meal, date: "2020-01-02"}],
    [{...meal, portion: ""}],
    [{...meal, kcal: 150.5}],
    Array(33).fill(meal),
  ]) {
    calls.mock.mockImplementation(async () => answer({items}));
    await assert.rejects(preview("2026-01-01", "", config, jpeg));
  }
  calls.mock.mockImplementation(async () => answer({clarify: true}));
  await assert.rejects(preview("2026-01-01", "", config, jpeg), /看不清/);
});

test("configuration, network and authorization errors allow retry without exposing a key", async t => {
  const calls = t.mock.method(globalThis, "fetch", async () => { throw new TypeError("secret upstream error"); });
  await assert.rejects(preview("2026-01-01", "", {}, jpeg), /支持图片/);
  await assert.rejects(preview("2026-01-01", "", {...config, base_url: "http://remote.example/v1"}, jpeg), /HTTPS/);
  await assert.rejects(preview("2026-01-01", "", config, "https://example.test/photo.jpg"), /JPEG/);
  assert.equal(calls.mock.callCount(), 0);
  await assert.rejects(preview("2026-01-01", "", config, jpeg), /CORS/);
  calls.mock.mockImplementation(async () => new Response("upstream private details", {status: 401}));
  await assert.rejects(preview("2026-01-01", "", config, jpeg), error =>
    /权限/.test(error.message) && !error.message.includes("private"));
});
