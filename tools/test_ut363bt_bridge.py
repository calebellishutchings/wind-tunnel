"""Contract tests: real loopback HTTP, no BLE adapter or scan."""
import http.client
import json
from pathlib import Path
import tempfile
import threading
import unittest
import ut363bt_bridge as bridge


class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        bridge.csv_path = Path(self.temp.name) / "sample.csv"
        bridge.csv_path.write_text("timestamp_local,wind_speed_m_s\nnow,12.34\n")
        bridge.csv_file = None
        bridge.allowed_origins = {"https://calebellishutchings.github.io"}
        bridge.latest = {"type": "status", "connected": False, "ever_seen": False}
        self.server = bridge.ThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler)
        self.server.daemon_threads = True
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.client = http.client.HTTPConnection(*self.server.server_address, timeout=2)

    def tearDown(self):
        self.client.close()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.temp.cleanup()

    def get(self, path, origin="https://calebellishutchings.github.io"):
        self.client.request("GET", path, headers={"Origin": origin})
        return self.client.getresponse()

    def test_status_has_valid_http_status_and_cors(self):
        response = self.get("/api/status")
        self.assertEqual(response.status, 200)
        self.assertEqual(response.getheader("Access-Control-Allow-Origin"), "https://calebellishutchings.github.io")
        self.assertFalse(json.loads(response.read())["connected"])

    def test_csv_download_returns_complete_rows(self):
        response = self.get("/download.csv")
        self.assertEqual(response.status, 200)
        self.assertEqual(response.getheader("Content-Type"), "text/csv; charset=utf-8")
        self.assertEqual(response.read().decode().splitlines()[-1], "now,12.34")

    def test_rejects_other_origins(self):
        response = self.get("/events", "https://unrelated.example")
        self.assertEqual(response.status, 403)
        self.assertIsNone(response.getheader("Access-Control-Allow-Origin"))
        response.read()

    def test_preflight(self):
        self.client.request("OPTIONS", "/events", headers={"Origin": "https://calebellishutchings.github.io"})
        response = self.client.getresponse()
        self.assertEqual(response.status, 204)
        self.assertEqual(response.getheader("Access-Control-Allow-Private-Network"), "true")

    def test_event_stream_initial_message(self):
        response = self.get("/events")
        self.assertEqual(response.status, 200)
        self.assertEqual(response.getheader("Content-Type"), "text/event-stream")
        self.assertEqual(json.loads(response.readline()[6:])["type"], "status")

    def test_supported_advertisement_shape_and_invalid_frames(self):
        self.assertEqual(bridge.decode_speed(bridge.PREFIX + b" 12.34"), 12.34)
        self.assertEqual(bridge.decode_speed(bridge.PREFIX + b"  0.00"), 0)
        self.assertIsNone(bridge.decode_speed(b"unrelated 12.34"))
        self.assertIsNone(bridge.decode_speed(bridge.PREFIX + b"invalid"))


if __name__ == "__main__":
    unittest.main()
