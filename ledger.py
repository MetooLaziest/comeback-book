"""食迹的本地 SQLite 账本。所有业务日期都是调用者已经确认的日历日。"""

import hashlib
import json
import re
import sqlite3
import unicodedata
import weakref
from contextlib import contextmanager
from datetime import date as Date
from threading import Lock


_PROFILE_FIELDS = ("height_cm", "weight_kg", "age")
_BOUNDS = {"height_cm": (30, 300), "weight_kg": (1, 700), "age": (1, 120), "kcal": (0, 20000)}
_SCHEMA = """
CREATE TABLE IF NOT EXISTS meals (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    label TEXT NOT NULL,
    kcal INTEGER NOT NULL CHECK (kcal >= 0)
);
CREATE INDEX IF NOT EXISTS meals_by_date ON meals(date);

-- 只保存当天明确输入的字段。回填旧档案时，较晚日期仍能继承修正后的值。
CREATE TABLE IF NOT EXISTS profile_updates (
    date TEXT PRIMARY KEY NOT NULL,
    height_cm REAL CHECK (height_cm > 0),
    weight_kg REAL CHECK (weight_kg > 0),
    age INTEGER CHECK (age > 0),
    CHECK (height_cm IS NOT NULL OR weight_kg IS NOT NULL OR age IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS confirmations (
    request_id TEXT PRIMARY KEY NOT NULL,
    digest BLOB NOT NULL
);
"""


def _date(value):
    if isinstance(value, str) and len(value) == 10:
        try:
            parsed = Date.fromisoformat(value)
        except ValueError:
            pass
        else:
            if parsed.isoformat() == value:
                return parsed
    raise ValueError("请使用 YYYY-MM-DD 格式的有效日期")


def _text(value, name, limit):
    if isinstance(value, str):
        # 粘贴的餐名可能带有换行或制表符，存储为单行文字。
        value = re.sub(r"[\t\r\n]+", " ", value)
    if not isinstance(value, str) or any(
        unicodedata.category(char) in ("Cc", "Cs") for char in value
    ):
        raise ValueError(f"{name}必须是有效的单行文字")
    value = value.strip()
    if not 1 <= len(value) <= limit:
        raise ValueError(f"{name}需要 1 至 {limit} 个字符")
    return value


def validate_number(field, value):
    """校验记账数值，并统一整数的表示，确保相同内容重试时产生同一摘要。"""
    # bool 是 int 的子类，但 JSON 布尔值不能用作测量值。
    low, high = _BOUNDS[field]
    if type(value) not in (int, float) or not low <= value <= high:
        raise ValueError(f"记录数值需要在 {low} 至 {high} 之间，请检查数字和单位")
    if int(value) == value:
        return int(value)
    if field in ("age", "kcal"):
        raise ValueError("年龄与千卡数请使用整数")
    return value


def _item(raw):
    if not isinstance(raw, dict):
        raise ValueError("每条候选记录必须是对象")
    kind = raw.get("kind")
    date = _date(raw.get("date")).isoformat()
    if kind == "meal":
        if raw.keys() != {"kind", "date", "label", "kcal"}:
            raise ValueError("饮食记录需要日期、名称和热量，请检查字段")
        return {"kind": kind, "date": date,
                "label": _text(raw["label"], "饮食名称", 120),
                "kcal": validate_number("kcal", raw["kcal"])}
    if kind != "profile":
        raise ValueError("请选择有效的记录类型")
    fields = raw.keys() - {"kind", "date"}
    if not fields or not fields.issubset(_PROFILE_FIELDS):
        raise ValueError("资料记录需要填写身高、体重或年龄，请检查字段")
    values = {field: validate_number(field, raw[field]) for field in fields}
    return {"kind": kind, "date": date, **values}


def _save_profile(db, item):
    db.execute(
        """INSERT INTO profile_updates(date, height_cm, weight_kg, age)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(date) DO UPDATE SET
               height_cm = COALESCE(excluded.height_cm, profile_updates.height_cm),
               weight_kg = COALESCE(excluded.weight_kg, profile_updates.weight_kg),
               age = COALESCE(excluded.age, profile_updates.age)""",
        (item["date"], *(item.get(field) for field in _PROFILE_FIELDS)),
    )


class Ledger:
    """供本机 HTTP 线程共享的账本，多个实例可以打开同一个数据库文件。"""

    def __init__(self, path):
        self._lock = Lock()
        self._db = sqlite3.connect(path, timeout=10, isolation_level=None,
                                   check_same_thread=False)
        self._cleanup = weakref.finalize(self, self._db.close)
        self._db.row_factory = sqlite3.Row
        self._db.executescript(_SCHEMA)

    def close(self):
        with self._lock:
            self._cleanup()

    @contextmanager
    def _transaction(self, *, write=False):
        # 每个 HTTP 请求独占本实例的连接。SQLite 的写锁还覆盖其他实例和进程。
        # 显式读事务保证同一响应中的明细、资料和连续天数来自同一快照。
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield self._db

    def profile(self, date, height_cm, weight_kg, age):
        """表单保存完整档案，生效日由用户选择。"""
        item = _item({"kind": "profile", "date": date, "height_cm": height_cm,
                      "weight_kg": weight_kg, "age": age})
        with self._transaction(write=True) as db:
            _save_profile(db, item)

    def confirm(self, request_id, items):
        """整批写入已确认的候选。同一标识可安全重试，内容变更需要新标识。"""
        if _text(request_id, "确认请求标识", 256) != request_id:
            raise ValueError("确认请求标识需要是单行文字，首尾不能含有空白")
        if not isinstance(items, list) or not items:
            raise ValueError("请至少确认一条候选记录")
        items = [_item(item) for item in items]
        canonical = json.dumps(items, sort_keys=True, separators=(",", ":"))
        digest = hashlib.sha256(canonical.encode("ascii")).digest()

        with self._transaction(write=True) as db:
            previous = db.execute("SELECT digest FROM confirmations WHERE request_id = ?",
                                  (request_id,)).fetchone()
            if previous is not None:
                if previous["digest"] != digest:
                    raise ValueError("此请求标识已确认过其他内容，请使用新的标识")
                return
            db.execute("INSERT INTO confirmations(request_id, digest) VALUES (?, ?)",
                       (request_id, digest))
            for item in items:
                if item["kind"] == "meal":
                    db.execute("INSERT INTO meals(date, label, kcal) "
                               "VALUES (:date, :label, :kcal)", item)
                else:
                    _save_profile(db, item)

    def day(self, date):
        """返回指定日期的餐食、截至当天的档案和以当天结束的连续记餐天数。"""
        selected = _date(date)
        with self._transaction() as db:
            entries = [dict(row) for row in db.execute(
                "SELECT id, date, label, kcal FROM meals WHERE date = ? ORDER BY id", (date,)
            )]
            profile = {}
            for field in _PROFILE_FIELDS:
                # 列名仅取自模块常量。各字段独立生效，未来输入不会进入过去的档案。
                row = db.execute(
                    f"SELECT {field} FROM profile_updates WHERE date <= ? "
                    f"AND {field} IS NOT NULL ORDER BY date DESC LIMIT 1", (date,)
                ).fetchone()
                profile[field] = row[field] if row else None

            streak = 0
            for row in db.execute("SELECT DISTINCT date FROM meals WHERE date <= ? "
                                  "ORDER BY date DESC", (date,)):
                if Date.fromisoformat(row["date"]).toordinal() != selected.toordinal() - streak:
                    break
                streak += 1
        return {
            "date": date,
            "entries": entries,
            "total_kcal": sum(entry["kcal"] for entry in entries),
            "profile": profile if any(value is not None for value in profile.values()) else None,
            "streak": streak,
        }

    def history(self, end, days):
        """按日升序返回含结束日在内的窗口，体重只列窗口内的实际输入。"""
        last = _date(end).toordinal()
        if type(days) is not int or not 1 <= days <= 3660:
            raise ValueError("查询天数需要是 1 至 3660 之间的整数")
        first = last - days + 1
        if first < 1:
            raise ValueError("查询范围超出了有效的日历日期")
        bounds = (Date.fromordinal(first).isoformat(), end)
        with self._transaction() as db:
            totals = {row["date"]: dict(row) for row in db.execute(
                "SELECT date, SUM(kcal) AS total_kcal, COUNT(*) AS count FROM meals "
                "WHERE date BETWEEN ? AND ? GROUP BY date", bounds
            )}
            weights = [dict(row) for row in db.execute(
                "SELECT date, weight_kg FROM profile_updates WHERE date BETWEEN ? AND ? "
                "AND weight_kg IS NOT NULL ORDER BY date", bounds
            )]
        daily = []
        for ordinal in range(first, last + 1):
            date = Date.fromordinal(ordinal).isoformat()
            daily.append(totals.get(date, {"date": date, "total_kcal": 0, "count": 0}))
        return {"days": daily, "weights": weights}
