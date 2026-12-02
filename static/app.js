"use strict";

(() => {
  const el = id => document.getElementById(id);
  const pages = { day: "食迹手账", history: "历史足迹", profile: "冒险者档案", settings: "模型设置" };
  const fields = {
    date: ["记账日期", "date"],
    label: ["餐食名称", "text"],
    kcal: ["估算热量（kcal）", "number", 0, 20000],
    height_cm: ["身高（cm）", "number", 30, 300],
    weight_kg: ["实测体重（kg）", "number", 1, 700],
    age: ["年龄（岁）", "number", 1, 120]
  };
  const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
  const showNumber = value => number.format(value);
  let panel = "day";
  let dayVersion = 0, historyVersion = 0;
  let history = null;
  let settingsLoaded = false, settingsLoading = false;
  const visionModels = globalThis.VISION_MODELS || [];
  let savedSettings = null, formBase = "";
  let customModel = null;
  let previewing = false, confirming = false, pending = null;
  let previewText = "";
  let dayReady = false;
  const serverMode = new URLSearchParams(location.search).get("storage") === "server";
  let photo = null, draftPhoto = null;
  let preparingPhoto = false;
  let photoVersion = 0;


  function html(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function put(id, value) {
    if (el(id)) el(id).textContent = value;
  }

  function notice(message = "", tone = "info", intendedPanel = panel) {
    if (panel !== intendedPanel) return;
    const target = el("notice");
    target.hidden = !message;
    target.dataset.tone = tone;
    target.textContent = message;
  }

  async function api(path, payload) {
    if (!serverMode) {
      if (!window.MobileDiary) throw new Error("手机账本未加载，请刷新页面后再试。");
      return window.MobileDiary.api(path, payload);
    }
    let response;
    try {
      response = await fetch("/api/" + path, payload === undefined ? { cache: "no-store" } : {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
      });
    } catch {
      throw new Error("无法连接本机服务，请检查连接后重试。");
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      const error = new Error(data?.error || "本机服务未返回有效数据，请重试。");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function localISO(date) {
    const yy = String(date.getFullYear()).padStart(4, "0");
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    return [yy, mm, dd].join("-");
  }

  function selectedDate() {
    const date = el("date");
    if (!date.value || !/^\d{4}-\d{2}-\d{2}$/.test(date.value) || !date.reportValidity()) {
      throw new Error("请先选择有效的记账日期。");
    }
    return date.value;
  }

  function renderDay(data) {
    const completed = !!data?.entries.length;
    put("total-kcal", data ? showNumber(data.total_kcal) : "—");
    put("entry-count", data?.entries.length ?? "—");
    put("streak", data?.streak ?? "—");
    el("monster-card").classList.toggle("complete", completed);
    put("monster-progress", data ? (completed ? "1 / 1" : "0 / 1") : "—");
    put("monster-status", data ? (completed ? "讨伐完成" : "等待挑战") : "读取中");
    put("monster-note", completed ? "餐食已记录，获得了当天的讨伐印记。" : "确认一笔餐食记录，就能完成当天的讨伐。");

    const list = el("entry-list");
    list.replaceChildren();
    if (!data) {
      list.append(html("p", "chart-empty", "正在读取当日账本…"));
    } else if (!completed) {
      const empty = html("div", "empty-ledger");
      const icon = html("img");
      icon.src = "./journal.png";
      icon.alt = "";
      empty.append(icon, html("strong", "", "账本还是空的"), html("p", "", "确认一笔餐食后，会在这里出现。"));
      list.append(empty);
    } else {
      for (const entry of data.entries) {
        const row = html("div", "entry-row");
        row.append(html("span", "entry-label", entry.label), html("strong", "entry-kcal", showNumber(entry.kcal) + " kcal"));
        list.append(row);
      }
    }
    const p = data?.profile;
    el("profile-setup").hidden = !data || [p?.height_cm, p?.weight_kg, p?.age].every(Number.isFinite);
    el("height").value = p?.height_cm ?? "";
    el("weight").value = "";
    el("weight").placeholder = p?.weight_kg == null ? "例如 65" : "上次 " + p.weight_kg + " kg";
    el("age").value = p?.age ?? "";
    const snapshot = p ? [
      p.height_cm == null ? "" : p.height_cm + " cm",
      p.weight_kg == null ? "" : p.weight_kg + " kg",
      p.age == null ? "" : p.age + " 岁"
    ].filter(Boolean).join(" · ") : "";
    put("profile-note", !data ? "正在读取档案…" : snapshot ? "截至 " + data.date + " 的档案为 " + snapshot + "。请输入所选日期的实测体重后保存。" : "填写所选日期的身高、实测体重和年龄，建立第一份档案。");
  }

  async function loadDay() {
    const version = ++dayVersion;
    dayReady = false;
    renderDay(null);
    try {
      const date = selectedDate();
      const data = await api("day?" + new URLSearchParams({ date }));
      if (version !== dayVersion) return;
      dayReady = true;
      renderDay(data);
    } catch (error) {
      if (version !== dayVersion) return;
      el("entry-list").replaceChildren(html("p", "chart-empty", error.message));
      put("monster-status", "未能读取");
      put("profile-note", "未能读取档案，请重新选择日期或再次打开此页重试。");
      if (panel === "day" || panel === "profile") notice(error.message, "error");
    }
  }

  function draftInput(name, value) {
    const [title, type, min, max] = fields[name];
    const label = html("label", "draft-field" + (name === "label" ? " draft-label" : ""));
    const input = html("input");
    input.type = type;
    input.dataset.field = name;
    input.required = true;
    if (type === "number") {
      input.min = min;
      input.max = max;
      input.step = name === "age" || name === "kcal" ? "1" : "any";
    } else if (name === "label") {
      input.maxLength = 120;
      input.placeholder = "例如 番茄鸡蛋面";
    }
    input.value = value ?? "";
    label.append(html("span", "", title), input);
    return label;
  }

  function addCalculator(row) {
    const details = html("details", "draft-calculator");
    details.append(html("summary", "", "按包装换算"));
    const body = html("div", "draft-fields");
    const inputs = ["食用重量（g）", "每 100 g 热量（kcal）"].map(title => {
      const label = html("label", "draft-field");
      const input = html("input");
      input.type = "number";
      input.min = "0";
      input.step = "any";
      label.append(html("span", "", title), input);
      body.append(label);
      return input;
    });
    const button = html("button", "draft-apply", "填入换算值");
    button.type = "button";
    button.addEventListener("click", () => {
      const invalid = inputs.find(input => !Number.isFinite(input.valueAsNumber) || !input.validity.valid);
      if (invalid) {
        invalid.focus();
        notice("请填写包装热量和实际食用克数。", "error");
        return;
      }
      const total = inputs[0].valueAsNumber * inputs[1].valueAsNumber / 100;
      const kcal = row.querySelector('[data-field="kcal"]');
      if (!Number.isFinite(total) || total > Number(kcal.max)) {
        notice("换算值超出了单笔记录范围，请核对克数和每百克热量。", "error");
        return;
      }
      kcal.value = Math.round(total);
      kcal.reportValidity();
      notice("已换算为 " + kcal.value + " kcal，可继续核对。");
    });
    details.append(body, button);
    row.append(details);
  }

  function updateDraftControls() {
    const hasRows = el("draft-list").children.length > 0;
    const locked = confirming || !!pending;
    el("drafts").hidden = !hasRows;
    const photoLocked = previewing || locked || hasRows;
    for (const id of ["camera-button", "album-button", "remove-photo"]) el(id).disabled = photoLocked;
    el("preview-button").disabled = previewing || preparingPhoto || hasRows;
    put("preview-label", previewing ? "正在生成候选…" : photo ? "识别餐食并预览" : "预览文字记录");
    el("manual-button").disabled = previewing || locked;
    el("confirm-button").disabled = confirming || !hasRows;
    el("discard-button").disabled = locked;
    el("draft-list").querySelectorAll("input,button").forEach(control => { control.disabled = locked; });
    if (hasRows) put("confirm-button", confirming ? "正在保存…" : pending ? "重试同一笔确认" : "确认入账");
  }

  function addDraft(item) {
    const row = html("div", "draft-row");
    row.dataset.kind = item.kind;
    const head = html("div", "draft-head");
    const remove = html("button", "draft-remove", "移除");
    remove.type = "button";
    remove.addEventListener("click", () => {
      row.remove();
      if (!el("draft-list").children.length) { previewText = ""; draftPhoto = null; }
      updateDraftControls();
    });
    head.append(html("strong", "", item.kind === "meal" ? "餐食条目" : "实测档案"), remove);
    const body = html("div", "draft-fields");
    const names = item.kind === "meal" ? ["date", "label", "kcal"] :
      ["date", ...["height_cm", "weight_kg", "age"].filter(name => item[name] != null)];
    names.forEach(name => body.append(draftInput(name, item[name])));
    row.append(head, body);
    if (item.kind === "meal") addCalculator(row);
    el("draft-list").append(row);
    return row;
  }

  async function preview() {
    if (previewing || el("draft-list").children.length) return;
    const input = el("meal-text");
    const text = input.value.trim();
    const image = photo;
    if (!text && !image) {
      notice("先写下这次的餐食或实测数据。", "error");
      input.focus();
      return;
    }
    previewing = true;
    updateDraftControls();
    const label = el("preview-button");
    label.setAttribute("aria-busy", "true");
    notice("正在生成候选…");
    try {
      const body = { date: selectedDate(), text };
      if (image) body.photo = image.data;
      const data = await api("preview", body);
      if (!Array.isArray(data.items) || !data.items.length) throw new Error("没有可确认的条目，请补充日期和份量。");
      data.items.forEach(addDraft);
      previewText = text;
      draftPhoto = image;
      put("draft-source", image ? "照片估算 · 请核对份量" : data.source === "llm" ? "模型估算 · 请核对" : "本地解析 · 请核对");
      notice("请核对候选的日期、名称和数值，再确认入账。", "info", "day");
    } catch (error) {
      notice(error.message, "error", "day");
    } finally {
      previewing = false;
      label.removeAttribute("aria-busy");
      updateDraftControls();
      if (panel === "day" && el("draft-list").children.length) el("draft-list").querySelector("input")?.focus();
    }
  }

  function manual() {
    try {
      const date = selectedDate();
      const hadDraft = el("draft-list").children.length > 0;
      const row = addDraft({ kind: "meal", date });
      put("draft-source", hadDraft ? "候选已补充 · 请核对" : "手动估算 · 请核对");
      updateDraftControls();
      row.querySelector('[data-field="label"]').focus();
      notice();
    } catch (error) { notice(error.message, "error"); }
  }

  function collectItems() {
    return Array.from(el("draft-list").children, row => {
      const item = { kind: row.dataset.kind };
      for (const input of row.querySelectorAll("[data-field]")) {
        if (!input.reportValidity() || !input.value.trim()) {
          input.focus();
          throw new Error("请补全候选条目的日期、名称和数值。");
        }
        item[input.dataset.field] = input.type === "number" ? input.valueAsNumber : input.value.trim();
      }
      return item;
    });
  }

  async function confirmItems() {
    if (confirming) return;
    confirming = true;
    try {
      if (!pending) {
        const items = collectItems();
        if (!items.length) return;
        // randomUUID is restricted to HTTPS; random bytes also work on local Wi-Fi HTTP.
        const requestId = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
        pending = { request_id: requestId, items };
      }
      updateDraftControls();
      const dates = [...new Set(pending.items.map(item => item.date))];
      await api("confirm", pending);
      pending = null;
      if (draftPhoto && photo === draftPhoto) resetPhoto();
      draftPhoto = null;
      el("draft-list").replaceChildren();
      if (previewText && el("meal-text").value.trim() === previewText) el("meal-text").value = "";
      previewText = "";
      notice("已记入 " + dates.join("、") + " 的手账。", "success", "day");
      await loadDay();
      if (panel === "history") await loadHistory();
    } catch (error) {
      // A 4xx response rejected this transaction. For ambiguous transport failures
      // keep the exact payload and id together so a retry cannot write twice.
      if (error.status >= 400 && error.status < 500) pending = null;
      notice(error.message + (pending ? " 可重试同一笔确认。" : ""), "error", "day");
    } finally {
      confirming = false;
      updateDraftControls();
    }
  }

  const NS = "http://www.w3.org/2000/svg";
  function svg(tag, attrs, title) {
    const node = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
    if (title !== undefined) node.textContent = title;
    return node;
  }

  function dataTable(series, title) {
    const details = html("details", "chart-data");
    const table = html("table");
    const header = table.createTHead().insertRow();
    ["日期", title].forEach(text => header.append(html("th", "", text)));
    const body = table.createTBody();
    series.forEach(({ date, value }) => {
      const row = body.insertRow();
      row.insertCell().textContent = date;
      row.insertCell().textContent = value == null ? "缺记" : showNumber(value);
    });
    details.append(html("summary", "", "查看逐日数据"), table);
    return details;
  }

  function chart(id, series, kind, title, unit, emptyText) {
    const container = el(id);
    const valid = series.filter(point => Number.isFinite(point.value));
    container.replaceChildren();
    if (!valid.length) {
      container.append(html("p", "chart-empty", emptyText));
      return;
    }
    const plot = svg("svg", { viewBox: "0 0 600 185", width: "100%", class: "chart-plot", role: "img", "aria-label": title });
    const left = 57, right = 585, top = 16, bottom = 150;
    const values = valid.map(point => point.value);
    const low = Math.min(...values), high = Math.max(...values);
    const pad = Math.max((high - low) * 0.15, 0.5);
    const min = kind === "intake" ? 0 : low - pad;
    const max = kind === "intake" ? Math.max(high, 1) : high + pad;
    const spacing = (right - left) / Math.max(series.length, 1);
    const x = index => left + (index + 0.5) * spacing;
    const y = value => bottom - (value - min) / (max - min) * (bottom - top);
    for (let i = 0; i <= 2; i++) {
      const axis = min + (max - min) * i / 2;
      plot.append(svg("line", { x1: left, x2: right, y1: y(axis), y2: y(axis), class: "chart-grid", stroke: "#dddcd0" }));
      plot.append(svg("text", { x: left - 6, y: y(axis) + 4, "text-anchor": "end", class: "chart-axis", fill: "#575f51", "font-size": 12 }, showNumber(axis)));
    }
    plot.append(svg("text", { x: left, y: 177, class: "chart-label", fill: "#575f51", "font-size": 12 }, series[0].date));
    if (series.length > 1) plot.append(svg("text", { x: right, y: 177, "text-anchor": "end", class: "chart-label", fill: "#575f51", "font-size": 12 }, series.at(-1).date));
    const points = [];
    series.forEach(({ date, value }, i) => {
      if (!Number.isFinite(value)) return;
      let mark;
      if (kind === "intake") {
        const width = Math.min(28, spacing * 0.75);
        const height = Math.max(2, bottom - y(value));
        mark = svg("rect", { x: x(i) - width / 2, y: bottom - height, width, height, rx: Math.min(2, width / 2), fill: "#627746", class: "chart-bar" });
      } else {
        points.push([x(i), y(value)].join(","));
        mark = svg("circle", { cx: x(i), cy: y(value), r: 4, fill: kind === "scenario" ? "#b66436" : "#476962", class: kind === "scenario" ? "chart-projected" : "chart-point" });
      }
      mark.append(svg("title", {}, date + " · " + showNumber(value) + " " + unit));
      plot.append(mark);
    });
    if (kind === "scenario" && points.length > 1) {
      plot.insertBefore(svg("polyline", { points: points.join(" "), fill: "none", stroke: "#b66436", "stroke-width": 2, "stroke-dasharray": "5 5", class: "chart-line" }), plot.querySelector("circle"));
    }
    const latest = valid.at(-1);
    let summary;
    if (kind === "intake") summary = series.length + " 天中有 " + valid.length + " 天记录饮食，空白日期表示摄入未知。";
    else if (kind === "weight") summary = "本时段实测 " + valid.length + " 次，最近一次于 " + latest.date + " 测得 " + showNumber(latest.value) + " kg。";
    else summary = latest.date + " 的情景推演值为 " + showNumber(latest.value) + " kg。";
    container.append(html("p", "chart-summary", summary), plot, dataTable(series, title + "（" + unit + "）"));
  }

  function scenario() {
    if (!history) return;
    el("scenario-week").hidden = true;
    const input = el("maintenance");
    const maintenance = input.valueAsNumber;
    const base = history.weights[0];
    const items = base ? history.days.filter(d => d.date >= base.date && d.count > 0) : [];
    el("scenario-chart").replaceChildren();
    if (!Number.isFinite(maintenance) || maintenance <= 0 || !input.validity.valid) {
      put("scenario-note", "填写你假设的每日维持热量（kcal/天）后，可查看这一假设下的体重变化。");
      return;
    }
    if (!base || !items.length) {
      put("scenario-note", "本时段需要至少一个实测体重点，以及从该日起至少一天的饮食记录。可扩大查看范围。");
      return;
    }
    let cumulative = 0;
    const series = history.days.filter(d => d.date >= base.date).map(d => {
      if (d.count === 0) return { date: d.date, value: null };
      cumulative += d.total_kcal - maintenance;
      return { date: d.date, value: base.weight_kg + cumulative / 7700 };
    });
    put("scenario-note", "假设 " + base.date + " 的实测 " + base.weight_kg + " kg 为当日起点，每日维持热量为 " + showNumber(maintenance) + " kcal。仅累加 " + items.length + " 个有记录日的「已记摄入 − 维持热量」，按 7700 kcal/kg 粗略折算。漏记餐食会影响结果。");
    if (series.some(point => point.value !== null && (!Number.isFinite(point.value) || point.value <= 0))) {
      put("scenario-note", "这组输入超出简单换算的适用范围，请核对维持热量、单位和饮食记录。");
      return;
    }
    chart("scenario-chart", series, "scenario", "假设情景推演", "kg", "");
    // Extrapolate only when the user explicitly treats these days as complete.
    // Missing days stay out of the average, so a gap never creates a deficit.
    el("scenario-week").hidden = false;
    const averageIntake = maintenance + cumulative / items.length;
    const delta = 7 * (averageIntake - maintenance) / 7700;
    const trend = Math.abs(delta) < 0.05 ? "约持平" : (delta > 0 ? "约增加 " : "约减少 ") + Math.abs(delta).toFixed(1) + " kg";
    put("week-result", el("whole-days").checked
      ? "若未来 7 天每天都按记录日均值 " + Math.round(averageIntake) + " kcal 摄入，且维持热量不变，简化换算的体重变化为" + trend + "。实际体重也受水分和代谢变化影响。"
      : "确认记录完整后，可查看维持相同平均摄入 7 天的假设变化。");
  }

  async function loadHistory() {
    const version = ++historyVersion;
    history = null;
    el("whole-days").checked = false;
    el("scenario-week").hidden = true;
    ["history-chart", "weight-chart", "scenario-chart"].forEach(id => el(id).replaceChildren());
    put("history-chart", "正在读取历史…");
    put("scenario-note", "");
    try {
      const end = selectedDate();
      const days = el("history-days").value || "30";
      const result = await api("history?" + new URLSearchParams({ end, days }));
      if (version !== historyVersion) return;
      history = result;
      const weights = new Map(result.weights.map(w => [w.date, w.weight_kg]));
      chart("history-chart", result.days.map(d => ({ date: d.date, value: d.count ? d.total_kcal : null })), "intake", "已记摄入", "kcal", "这段时间还没有餐食记录。");
      chart("weight-chart", result.days.map(d => ({ date: d.date, value: weights.get(d.date) ?? null })), "weight", "实测体重", "kg", "这段时间还没有实测体重记录。");
      scenario();
    } catch (error) {
      if (version !== historyVersion) return;
      put("history-chart", error.message);
      notice(error.message, "error", "history");
    }
  }

  function lockForm(form, locked) {
    Array.from(form.elements).forEach(control => { control.disabled = locked; });
  }

  async function saveProfile(event) {
    event.preventDefault();
    if (!dayReady) { notice("请先读取所选日期的档案。", "error"); return; }
    const form = event.currentTarget;
    try {
      const data = { date: selectedDate(), height_cm: el("height").valueAsNumber, weight_kg: el("weight").valueAsNumber, age: el("age").valueAsNumber };
      if (![data.height_cm, data.weight_kg, data.age].every(Number.isFinite)) throw new Error("请补全身高、实测体重和年龄。");
      lockForm(form, true);
      await api("profile", data);
      notice("已保存 " + data.date + " 的实测档案。", "success", "profile");
      await loadDay();
      if (panel === "history") await loadHistory();
    } catch (error) { notice(error.message, "error", "profile"); }
    finally { lockForm(form, false); }
  }

  // Presets only fill the form. Credentials remain scoped to a single endpoint.
  function cleanBase(value) {
    return value.trim().replace(/\/+$/, "");
  }

  function updateKeyHint() {
    const base = cleanBase(el("base-url").value);
    if (formBase !== base && el("api-key").value) {
      el("api-key").value = "";
      put("key-note", "接口已更换，已清除尚未保存的密钥。请填写对应服务的密钥。");
    } else if (savedSettings?.has_key && cleanBase(savedSettings.base_url) === base) {
      put("key-note", "此接口已保存密钥。留空保存会沿用现有密钥。");
    } else {
      put("key-note", "请使用此接口对应的密钥。免密服务可留空。");
    }
    formBase = base;
  }

  function showPresetDetails() {
    const item = visionModels[el("model-preset").value];
    el("preset-info").hidden = !item;
    if (!item) return;
    put("preset-note", item.note);
    const statuses = {
      true: "公开站点的跨域预检已通过。调用时仍需有效密钥和模型权限。",
      false: "公开站点的跨域预检未通过。手机网页直连此接口可能受限。"
    };
    put("preset-connection", serverMode ? "" : statuses[item.direct] || "此接口的网页跨域预检结果尚待确认。");
    el("preset-docs").href = item.docs;
  }

  function matchSettingsPreset() {
    const base = cleanBase(el("base-url").value);
    const model = el("model").value.trim();
    const index = visionModels.findIndex(item => cleanBase(item.base) === base && item.model === model);
    el("model-preset").value = index < 0 ? "custom" : String(index);
    if (index < 0) customModel = { base: el("base-url").value, model: el("model").value };
    showPresetDetails();
    updateKeyHint();
  }

  function chooseSettingsPreset() {
    const selected = visionModels[el("model-preset").value] || customModel;
    if (selected) {
      el("base-url").value = selected.base;
      el("model").value = selected.model;
    }
    showPresetDetails();
    updateKeyHint();
  }

  async function loadSettings() {
    if (settingsLoading || settingsLoaded) return;
    settingsLoading = true;
    const form = el("settings-form");
    lockForm(form, true);
    try {
      const settings = await api("settings");
      el("base-url").value = settings.base_url;
      el("model").value = settings.model;
      el("api-key").value = "";
      savedSettings = settings;
      matchSettingsPreset();
      settingsLoaded = true;
    } catch (error) { notice(error.message, "error", "settings"); }
    finally { settingsLoading = false; lockForm(form, false); }
  }

  async function saveSettings(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!settingsLoaded) { await loadSettings(); return; }
    const data = { base_url: el("base-url").value.trim(), model: el("model").value.trim() };
    const key = el("api-key").value.trim();
    if (key) data.api_key = key;
    try {
      lockForm(form, true);
      await api("settings", data);
      el("api-key").value = "";
      settingsLoaded = false;
      notice(data.base_url ? "模型设置已保存。" : "已切换到本地解析。", "success", "settings");
      await loadSettings();
    } catch (error) { notice(error.message, "error", "settings"); }
    finally { lockForm(form, false); }
  }

  function navigate(name) {
    const next = Object.hasOwn(pages, name) ? name : "day";
    if (panel !== next) notice();
    panel = next;
    for (const node of document.querySelectorAll("[data-panel]")) node.hidden = node.dataset.panel !== panel;
    for (const link of document.querySelectorAll("[data-nav]")) {
      const active = link.dataset.nav === panel;
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    put("page-title", pages[panel]);
    put("crumb-label", pages[panel]);
    document.title = pages[panel] + " · 逆袭之书";
    if (panel === "history") loadHistory();
    if (panel === "settings") loadSettings();
    if ((panel === "profile" || panel === "day") && !dayReady) loadDay();
  }

  function dateChanged() {
    notice();
    loadDay();
    if (panel === "history") loadHistory();
  }

  function resetPhoto() {
    ++photoVersion;
    preparingPhoto = false;
    photo = null;
    el("photo-thumb").removeAttribute("src");
    el("photo-panel").hidden = true;
    put("camera-label", "拍照记餐");
    put("photo-status", "选好照片后，点「识别餐食」才会发给你的模型。");
    put("text-label", "写下餐食或体重");
    el("meal-text").placeholder = "例如：昨天吃了半碗米饭，或今天体重 68 kg";
    updateDraftControls();
  }

  async function choosePhoto(event) {
    const file = event.target.files[0];
    // Reset native input so selecting the same photo twice still fires change.
    event.target.value = "";
    if (!file) return;
    const version = ++photoVersion;
    preparingPhoto = true;
    updateDraftControls();
    put("photo-status", "正在本机处理照片…");
    try {
      const prepared = await window.prepareMealPhoto(file);
      if (version !== photoVersion) return;
      photo = prepared;
      el("photo-thumb").src = prepared.data;
      el("photo-panel").hidden = false;
      put("photo-info", prepared.width + " × " + prepared.height + " · 已在本机缩放");
      put("photo-status", "核对参考日期。点「识别餐食」会将照片和补充说明发送至所设模型。");
      put("camera-label", "重新拍照");
      put("text-label", "补充餐食说明（选填）");
      el("meal-text").placeholder = "例如：米饭只吃了一半，汤没有喝";
      notice();
    } catch (error) {
      if (version === photoVersion) put("photo-status", error.message || "照片读取失败，请重试。");
    } finally {
      if (version === photoVersion) { preparingPhoto = false; updateDraftControls(); }
    }
  }

  if (serverMode) {
    el("photo-controls").hidden = true;
    put("model-help", "当前使用桌面 SQLite 账本。配置兼容 OpenAI 接口的模型后，可预览自由文字描述。");
    put("key-storage", "密钥保存在运行服务的电脑上。");
  } else {
    for (const source of ["camera", "album"]) {
      const input = el(source + "-input");
      el(source + "-button").addEventListener("click", () => input.click());
      input.addEventListener("change", choosePhoto);
    }
    el("remove-photo").addEventListener("click", resetPhoto);
  }

  el("date").value = localISO(new Date());
  el("date").addEventListener("change", dateChanged);
  document.querySelectorAll("[data-date-shift]").forEach(button => button.addEventListener("click", () => {
    const shift = Number(button.dataset.dateShift);
    if (!shift) el("date").value = localISO(new Date());
    else {
      if (!el("date").value) el("date").value = localISO(new Date());
      el("date").stepUp(shift);
    }
    dateChanged();
  }));
  document.querySelectorAll("[data-nav]").forEach(link => link.addEventListener("click", event => {
    event.preventDefault();
    const name = link.dataset.nav;
    if (location.hash.slice(1) !== name) window.history.pushState(null, "", "#" + name);
    navigate(name);
    window.scrollTo(0, 0);
  }));
  window.addEventListener("hashchange", () => {
    const name = location.hash.slice(1);
    if (!name || Object.hasOwn(pages, name)) navigate(name);
  });
  document.querySelectorAll("[data-example]").forEach(button => button.addEventListener("click", () => {
    el("meal-text").value = button.dataset.example || button.textContent.trim();
    el("meal-text").focus();
  }));
  el("preview-button").addEventListener("click", event => { event.preventDefault(); preview(); });
  el("manual-button").addEventListener("click", event => { event.preventDefault(); manual(); });
  el("discard-button").addEventListener("click", () => {
    el("draft-list").replaceChildren(); previewText = ""; draftPhoto = null; updateDraftControls(); notice();
  });
  el("confirm-button").addEventListener("click", confirmItems);
  el("profile-form").addEventListener("submit", saveProfile);
  const groups = new Map();
  for (const [index, preset] of visionModels.entries()) {
    if (!groups.has(preset.group)) {
      const group = document.createElement("optgroup");
      group.label = preset.group;
      el("model-preset").append(group);
      groups.set(preset.group, group);
    }
    groups.get(preset.group).append(new Option(preset.provider + " · " + preset.model, String(index)));
  }
  el("model-preset").addEventListener("change", chooseSettingsPreset);
  el("base-url").addEventListener("input", matchSettingsPreset);
  el("model").addEventListener("input", matchSettingsPreset);
  el("settings-form").addEventListener("submit", saveSettings);
  el("history-days").addEventListener("change", loadHistory);
  el("maintenance").addEventListener("input", scenario);
  el("whole-days").addEventListener("change", scenario);
  updateDraftControls();
  navigate(location.hash.slice(1));
})();
