"""Meal Quest's loopback HTTP entry point. Run with python3 server.py."""

import ipaddress
import json
import logging
import mimetypes
import os
import re
import sqlite3
import tempfile
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from urllib.parse import parse_qs, urlsplit

from intake import preview
from ledger import Ledger

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
MAX_BODY = 64 * 1024


class Settings:
    def __init__(self, path):
        self.path = path
        self.lock = Lock()

    def _read(self):
        if not self.path.exists():
            return {"base_url": "", "model": "", "api_key": ""}
        return json.loads(self.path.read_text(encoding="utf-8"))

    def read(self):
        with self.lock:
            return self._read()

    def public(self):
        config = self.read()
        return {k: config[k] for k in ("base_url", "model")} | {"has_key": bool(config["api_key"])}

    def save(self, data):
        for key in ("base_url", "model", "api_key"):
            value = data.get(key, "")
            if not isinstance(value, str) or len(value) > 4096 or any(ord(c) < 32 for c in value):
                raise ValueError("请检查模型地址、模型名和密钥的格式")
        base = data.get("base_url", "").strip().rstrip("/")
        model = data.get("model", "").strip()
        if bool(base) != bool(model):
            raise ValueError("请同时填写接口地址和模型名，或将两项留空以使用离线模式")
        if base:
            url = urlsplit(base)
            try:
                local = ipaddress.ip_address(url.hostname or "").is_loopback
            except ValueError:
                local = url.hostname == "localhost"
            if not url.hostname or url.username is not None or url.password is not None or url.query or url.fragment:
                raise ValueError("请输入不含凭据、查询参数或片段的接口地址")
            if url.scheme != "https" and not (url.scheme == "http" and local):
                raise ValueError("远程模型接口需要 HTTPS，本机模型可以使用 HTTP")
            # Accessing port checks malformed or out-of-range port numbers.
            _ = url.port
        with self.lock:
            old = self._read()
            # A saved secret belongs to its endpoint. Switching providers must never
            # forward the old key, even if the browser left the key input untouched.
            key = data.get("api_key", old["api_key"] if base == old["base_url"] else "")
            config = {"base_url": base, "model": model, "api_key": key.strip() if base else ""}
            with tempfile.NamedTemporaryFile(mode="w", dir=self.path.parent, encoding="utf-8", delete=False) as f:
                path = Path(f.name)
                try:
                    json.dump(config, f, ensure_ascii=False)
                    f.flush()
                    os.fsync(f.fileno())
                except BaseException:
                    path.unlink(missing_ok=True)
                    raise
            try:
                os.replace(path, self.path)
            finally:
                path.unlink(missing_ok=True)


def iso_day(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("请选择 YYYY-MM-DD 格式的记账日期")
    try:
        date.fromisoformat(value)
    except ValueError:
        raise ValueError("请选择有效的日历日期") from None
    return value


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # Access logs can reveal the dates someone is tracking.
        pass

    def send_bytes(self, code, body, content_type):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)

    def respond(self, code, data):
        self.send_bytes(code, json.dumps(data, ensure_ascii=False, allow_nan=False).encode(), "application/json; charset=utf-8")

    def local_origin(self):
        # Origin and Host are both checked to keep a user's local diary private.
        port = self.server.server_port
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        if port == 80:
            hosts.update({"127.0.0.1", "localhost"})
        host = self.headers.get("Host")
        origin = self.headers.get("Origin")
        if host not in hosts or (origin is not None and origin != f"http://{host}"):
            self.respond(403, {"error": "请从本机食迹页面访问"})
            return False
        return True

    def read_json(self):
        if self.headers.get_content_type() != "application/json":
            raise ValueError("请求格式应为 JSON")
        size = int(self.headers.get("Content-Length", "0"))
        if not 0 < size <= MAX_BODY:
            raise ValueError("请求过大或为空")
        try:
            payload = json.loads(self.rfile.read(size))
        except (ValueError, UnicodeError):
            raise ValueError("无法读取请求内容") from None
        if not isinstance(payload, dict):
            raise ValueError("请求应为 JSON 对象")
        return payload

    def do_GET(self):
        self.dispatch(False)

    def do_POST(self):
        self.dispatch(True)

    def dispatch(self, post):
        try:
            if not self.local_origin():
                return
            parsed = urlsplit(self.path)
            path = parsed.path
            ledger = self.server.ledger
            settings = self.server.settings
            if post:
                body = self.read_json()
                if path == "/api/settings":
                    settings.save(body)
                elif path == "/api/preview":
                    result = preview(iso_day(body.get("date")), body.get("text"), settings.read())
                    return self.respond(200, result)
                elif path == "/api/confirm":
                    ledger.confirm(body.get("request_id"), body.get("items"))
                elif path == "/api/profile":
                    ledger.profile(iso_day(body.get("date")), body.get("height_cm"), body.get("weight_kg"), body.get("age"))
                else:
                    return self.respond(404, {"error": "接口不存在"})
                return self.respond(200, {"ok": True})

            query = parse_qs(parsed.query)
            if path == "/api/day":
                return self.respond(200, ledger.day(iso_day(query.get("date", [None])[0])))
            if path == "/api/history":
                end = iso_day(query.get("end", [None])[0])
                days = query.get("days", ["30"])[0]
                if not re.fullmatch(r"[0-9]{1,4}", days):
                    raise ValueError("查询天数须为 1 至 3660 的整数")
                return self.respond(200, ledger.history(end, int(days)))
            if path == "/api/settings":
                return self.respond(200, settings.public())
            # Only files in the bundled static directory are public. Private data
            # and source code live beside that directory and cannot be served.
            asset = (STATIC / (path.lstrip("/") or "index.html")).resolve()
            if not asset.is_relative_to(STATIC) or not asset.is_file():
                return self.respond(404, {"error": "页面不存在"})
            mime = mimetypes.guess_type(asset.name)[0] or "application/octet-stream"
            self.send_bytes(200, asset.read_bytes(), mime)
        except (ValueError, OverflowError) as err:
            self.respond(400, {"error": str(err)})
        except (BrokenPipeError, ConnectionResetError):
            return
        except sqlite3.Error:
            self.respond(503, {"error": "本地数据库暂时不可用，请稍后重试"})
        except Exception:
            logging.exception("本地服务处理请求失败")
            self.respond(500, {"error": "处理请求时出错，请查看服务端日志"})


def create_server(data_dir, port):
    data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    ledger = Ledger(data_dir / "mealquest.sqlite3")
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.ledger = ledger
    server.settings = Settings(data_dir / "settings.json")
    return server


if __name__ == "__main__":
    os.umask(0o077)
    with create_server(Path(os.environ.get("MEALQUEST_DATA_DIR", ROOT / "data")), int(os.environ.get("MEALQUEST_PORT", "8765"))) as server:
        print(f"逆袭之书 · 食迹已启动  http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
