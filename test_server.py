"""Exercise the same HTTP boundary the browser uses, with a temporary diary."""

import http.client
import json
import tempfile
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from threading import Thread

from server import create_server


class ApiTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        server = create_server(Path(tmp.name), 0)
        self.port = server.server_port
        thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01})
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)

    def call(self, route, body=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            connection.request("GET" if body is None else "POST", route,
                               None if body is None else json.dumps(body),
                               {"Content-Type": "application/json", **(headers or {})})
            response = connection.getresponse()
            return response.status, json.loads(response.read())
        finally:
            connection.close()

    def test_backfill_preview_confirm_and_retry(self):
        self.assertEqual(self.call("/api/profile", {"date": "2026-11-30", "age": 35,
                                                    "weight_kg": 70, "height_cm": 175})[0], 200)
        day = "/api/day?date=2026-11-30"
        status, result = self.call("/api/preview", {"date": "2026-12-01", "text": "昨天 苹果 95 kcal"})
        self.assertEqual(status, 200, result)
        self.assertEqual(result["items"][0]["date"], "2026-11-30")
        self.assertEqual(self.call(day)[1]["entries"], [])
        payload = {"request_id": "api-test-1", "items": result["items"]}
        for _ in range(2):
            self.assertEqual(self.call("/api/confirm", payload)[0], 200)
        self.assertEqual(self.call(day)[1]["total_kcal"], 95)
        self.assertEqual(self.call("/api/day?date=2026-12-01")[1]["total_kcal"], 0)
        history = self.call("/api/history?end=2026-12-01&days=2")[1]
        self.assertEqual([d["count"] for d in history["days"]], [1, 0])
        self.assertEqual(history["weights"][0]["weight_kg"], 70)

    def test_compatible_provider_over_http(self):
        calls = []

        class Provider(BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                pass

            def do_POST(self):
                payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                calls.append((self.path, self.headers.get("Authorization"), payload))
                reply = {"items": [{"kind": "meal", "label": "牛肉面", "kcal": 540}]}
                body = json.dumps({"choices": [{"message": {"content": json.dumps(reply)}}]}).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        with HTTPServer(("127.0.0.1", 0), Provider) as provider:
            thread = Thread(target=provider.serve_forever, kwargs={"poll_interval": 0.01})
            thread.start()
            try:
                settings = {"base_url": f"http://127.0.0.1:{provider.server_port}/v1",
                            "model": "fixture", "api_key": "fixture-key"}
                self.assertEqual(self.call("/api/settings", settings)[0], 200)
                status, result = self.call("/api/preview", {"date": "2026-01-01", "text": "昨晚吃了一碗牛肉面"})
            finally:
                provider.shutdown()
                thread.join()
        self.assertEqual(status, 200, result)
        self.assertEqual(result["source"], "llm")
        self.assertEqual(result["items"][0]["date"], "2025-12-31")
        path, auth, payload = calls[0]
        self.assertEqual((path, auth, payload["model"]), ("/v1/chat/completions", "Bearer fixture-key", "fixture"))
        self.assertEqual([m["role"] for m in payload["messages"]], ["system", "user"])

    def test_secret_scoped_to_endpoint(self):
        body = {"base_url": "https://example.org/v1", "model": "demo", "api_key": "example-key"}
        self.assertEqual(self.call("/api/settings", body)[0], 200)
        del body["api_key"]
        self.assertEqual(self.call("/api/settings", body)[0], 200)
        self.assertEqual(self.call("/api/settings")[1], {**body, "has_key": True})
        body["base_url"] = "http://localhost:1234/v1"
        self.assertEqual(self.call("/api/settings", body)[0], 200)
        self.assertFalse(self.call("/api/settings")[1]["has_key"])
        body["base_url"] = "http://remote.example/v1"
        self.assertEqual(self.call("/api/settings", body)[0], 400)

    def test_local_only(self):
        self.assertEqual(self.call("/api/settings", headers={"Host": "external.example"})[0], 403)
        self.assertEqual(self.call("/api/settings", {}, {"Origin": "https://external.example"})[0], 403)
        self.assertEqual(self.call("/../data/settings.json")[0], 404)
        self.assertEqual(self.call("/api/day?date=2026-02-29")[0], 400)
