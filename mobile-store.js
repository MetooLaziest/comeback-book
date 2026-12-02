"use strict";

(() => {
  const fields = ["height_cm", "weight_kg", "age"];
  const bounds = {height_cm: [30, 300], weight_kg: [1, 700], age: [1, 120], kcal: [0, 20000]};
  const emptySettings = {base_url: "", model: "", api_key: ""};
  const dayMs = 86400000;

  function invalid(message) {
    return Object.assign(new Error(message), {status: 400});
  }

  function dateValue(value) {
    const time = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? Date.parse(value + "T00:00:00Z") : NaN;
    if (!Number.isFinite(time) || value.startsWith("0000") || isoDate(time) !== value) {
      throw invalid("请选择 YYYY-MM-DD 格式的有效日历日期");
    }
    return time;
  }

  function isoDate(time) {
    return new Date(time).toISOString().slice(0, 10);
  }

  function singleLine(value, name, limit) {
    if (typeof value !== "string") throw invalid(name + "应为单行文字");
    const line = value.replace(/[\t\n\r]+/g, " ");
    if (/[\p{Cc}\p{Cs}]/u.test(line)) throw invalid(name + "含有无效字符");
    const result = line.trim();
    if (!result || [...result].length > limit) throw invalid(name + "需要 1 至 " + limit + " 个字符");
    return result;
  }

  function numeric(field, value) {
    const [min, max] = bounds[field];
    if (!Number.isFinite(value) || value < min || value > max) {
      throw invalid("记录数值需要在 " + min + " 至 " + max + " 之间，请检查数字和单位");
    }
    if ((field === "age" || field === "kcal") && !Number.isInteger(value)) {
      throw invalid("年龄与千卡数请使用整数");
    }
    return value;
  }

  // 用固定的键顺序规范化确认内容，重试时允许字段顺序不同。
  function normalize(item) {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw invalid("请输入有效的候选记录");
    const {kind, date} = item;
    dateValue(date);
    if (kind === "meal") {
      if (Object.keys(item).some(k => !["kind", "date", "label", "kcal"].includes(k))) {
        throw invalid("饮食记录仅接受名称、热量与日期");
      }
      return {kind, date, label: singleLine(item.label, "饮食名称", 120), kcal: numeric("kcal", item.kcal)};
    }
    if (kind !== "profile" || Object.keys(item).some(k => !["kind", "date", ...fields].includes(k))) {
      throw invalid("请检查候选记录类型及资料字段");
    }
    const result = {kind, date};
    const present = fields.filter(field => Object.hasOwn(item, field));
    if (!present.length) throw invalid("请至少填写身高、体重或年龄中的一项");
    for (const field of present) result[field] = numeric(field, item[field]);
    return result;
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open("meal-quest-diary", 1);
      let blocked = false;
      open.onblocked = () => {
        blocked = true;
        reject(new Error("请关闭其他食迹页面，再打开本页以更新账本"));
      };
      open.onupgradeneeded = () => {
        const db = open.result;
        const meals = db.createObjectStore("meals", {keyPath: "id", autoIncrement: true});
        meals.createIndex("date", "date");
        // 每个字段独立带生效日期。补填旧体重不会覆盖未来更新的身高。
        db.createObjectStore("profile", {keyPath: ["field", "date"]});
        db.createObjectStore("confirmations");
        db.createObjectStore("settings");
      };
      open.onsuccess = () => {
        if (blocked) open.result.close();
        else resolve(open.result);
      };
      open.onerror = () => reject(open.error);
    });
  }

  function read(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function transaction(tables, mode, operation) {
    let db;
    try {
      db = await openDatabase();
      const tx = db.transaction(tables, mode);
      const committed = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || new Error("设备存储中断，请重试"));
      });
      const work = (async () => {
        try {
          return await operation(tx);
        } catch (error) {
          try { tx.abort(); } catch { /* 浏览器已回滚。 */ }
          throw error;
        }
      })();
      // 只有浏览器真正提交持久化事务后才向界面返回成功。
      const [result] = await Promise.all([work, committed]);
      return result;
    } catch (error) {
      if (error?.status || (error instanceof Error && /[\u4e00-\u9fff]/.test(error.message))) throw error;
      const message = error?.name === "QuotaExceededError"
        ? "设备存储空间不足，请释放空间后重试"
        : "无法读写本机账本，请检查浏览器的网站存储权限和剩余空间后重试";
      throw new Error(message);
    } finally {
      if (db) db.close();
    }
  }

  function writeProfile(store, item) {
    for (const field of fields) {
      if (Object.hasOwn(item, field)) store.put({field, date: item.date, value: item[field]});
    }
  }

  async function confirm(payload) {
    const {request_id: id, items} = payload;
    if (singleLine(id, "确认标识", 256) !== id) throw invalid("确认标识不能含首尾空白或换行");
    if (!Array.isArray(items) || !items.length) throw invalid("请至少确认一条候选记录");
    const normalized = items.map(normalize);
    const signature = JSON.stringify(normalized);
    return transaction(["meals", "profile", "confirmations"], "readwrite", async tx => {
      const confirmations = tx.objectStore("confirmations");
      // 检查和写入共享写事务。多个标签页并发重试只能有一个写入者。
      const previous = await read(confirmations.get(id));
      if (previous !== undefined && previous !== signature) throw invalid("此标识已确认过其他内容，请重新确认");
      if (previous === undefined) {
        confirmations.add(signature, id);
        for (const item of normalized) {
          if (item.kind === "profile") writeProfile(tx.objectStore("profile"), item);
          else tx.objectStore("meals").add({date: item.date, label: item.label, kcal: item.kcal});
        }
      }
      return {ok: true};
    });
  }

  function countStreak(index, end, time) {
    return new Promise((resolve, reject) => {
      let streak = 0;
      const request = index.openKeyCursor(IDBKeyRange.upperBound(end), "prevunique");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor || cursor.key !== isoDate(time - streak * dayMs)) return resolve(streak);
        streak++;
        cursor.continue();
      };
    });
  }

  async function day(date) {
    const time = dateValue(date);
    return transaction(["meals", "profile"], "readonly", async tx => {
      const index = tx.objectStore("meals").index("date");
      const profileStore = tx.objectStore("profile");
      const latest = fields.map(field => {
        const range = IDBKeyRange.bound([field, ""], [field, date]);
        return read(profileStore.openCursor(range, "prev")).then(cursor => cursor?.value.value ?? null);
      });
      const [entries, values] = await Promise.all([read(index.getAll(date)), Promise.all(latest)]);
      // 某些 WebKit 版本打开空索引的反向游标会报错。当天缺记时连续天数必为零。
      const streak = entries.length ? await countStreak(index, date, time) : 0;
      const profile = values.some(value => value !== null)
        ? Object.fromEntries(fields.map((field, i) => [field, values[i]])) : null;
      return {date, entries, total_kcal: entries.reduce((sum, meal) => sum + meal.kcal, 0), profile, streak};
    });
  }

  async function history(end, rawDays) {
    const last = dateValue(end);
    const days = Number(rawDays);
    if (!/^\d+$/.test(rawDays) || !Number.isInteger(days) || days < 1 || days > 3660) {
      throw invalid("查询天数需要是 1 至 3660 之间的整数");
    }
    const first = last - (days - 1) * dayMs;
    if (first < dateValue("0001-01-01")) throw invalid("查询范围超出了有效的日历日期");
    const start = isoDate(first);
    return transaction(["meals", "profile"], "readonly", async tx => {
      const [meals, measurements] = await Promise.all([
        read(tx.objectStore("meals").index("date").getAll(IDBKeyRange.bound(start, end))),
        read(tx.objectStore("profile").getAll(IDBKeyRange.bound(["weight_kg", start], ["weight_kg", end])))
      ]);
      const daily = new Map();
      for (let time = first; time <= last; time += dayMs) {
        const date = isoDate(time);
        daily.set(date, {date, count: 0, total_kcal: 0});
      }
      for (const meal of meals) {
        const row = daily.get(meal.date);
        row.count++;
        row.total_kcal += meal.kcal;
      }
      const weights = measurements.map(({date, value}) => ({date, weight_kg: value}));
      return {days: [...daily.values()], weights};
    });
  }

  function settingsFrom(input, old) {
    for (const key of ["base_url", "model", "api_key"]) {
      if (!Object.hasOwn(input, key)) continue;
      if (typeof input[key] !== "string" || input[key].length > 4096 || /[\x00-\x1f\x7f]/.test(input[key])) {
        throw invalid("请检查模型地址、模型名和密钥的格式");
      }
    }
    let base = (input.base_url || "").trim().replace(/\/+$/, "");
    const model = (input.model || "").trim();
    if (!!base !== !!model) throw invalid("请同时填写接口地址和模型名，或将两项留空以使用离线模式");
    if (base) {
      let url;
      try { url = new URL(base); } catch { throw invalid("请输入完整的模型接口地址"); }
      if (url.username || url.password || /[?#\\]/.test(base)) throw invalid("请输入不含凭据、查询参数或片段的接口地址");
      const loopback = ["localhost", "[::1]"].includes(url.hostname) || /^127\.\d+\.\d+\.\d+$/.test(url.hostname);
      if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
        throw invalid("远程模型接口需要 HTTPS，本机模型可以使用 HTTP");
      }
      base = url.href.replace(/\/+$/, "");
    }
    // 换供应商时切断旧凭据，只有显式提供的新密钥才跟随新地址。
    const key = input.api_key ?? (base === old.base_url ? old.api_key : "");
    return {base_url: base, model, api_key: base ? key.trim() : ""};
  }

  function privateSettings() {
    return transaction(["settings"], "readonly", async tx =>
      (await read(tx.objectStore("settings").get("model"))) || {...emptySettings}
    );
  }

  async function api(path, payload) {
    const [route, query] = path.split("?");
    const params = new URLSearchParams(query);
    if (payload === undefined) {
      if (route === "day") return day(params.get("date"));
      if (route === "history") return history(params.get("end"), params.get("days") ?? "30");
      if (route === "settings") {
        const {base_url, model, api_key} = await privateSettings();
        return {base_url, model, has_key: Boolean(api_key)};
      }
    } else {
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw invalid("请输入有效记录");
      if (route === "confirm") return confirm(payload);
      if (route === "profile") {
        const {date, height_cm, weight_kg, age} = payload;
        const item = normalize({kind: "profile", date, height_cm, weight_kg, age});
        return transaction(["profile"], "readwrite", tx => {
          writeProfile(tx.objectStore("profile"), item);
          return {ok: true};
        });
      }
      if (route === "settings") {
        return transaction(["settings"], "readwrite", async tx => {
          const store = tx.objectStore("settings");
          const old = await read(store.get("model")) || emptySettings;
          store.put(settingsFrom(payload, old), "model");
          return {ok: true};
        });
      }
      if (route === "preview") {
        dateValue(payload.date);
        const settings = await privateSettings();
        // 照片只经过内存中的解析器，不进入 IndexedDB。
        return globalThis.MealIntake.preview(payload.date, payload.text, settings, payload.photo);
      }
    }
    throw invalid("未知的账本操作");
  }

  globalThis.MobileDiary = Object.freeze({api});
})();
