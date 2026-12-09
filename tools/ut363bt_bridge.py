"""Read UT363BT Bluetooth advertisements and expose them to the Wind Tunnel site."""

from __future__ import annotations

import argparse
import asyncio
import csv
import json
import queue
import re
import threading
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

PREFIX = bytes.fromhex("AA BB 10 05 37")
SPEED_PATTERN = re.compile(rb"\s*(\d{1,3}\.\d{2})")
COMPANY_ID = 0xBBAA
MPH_PER_MPS = 2.2369362921

state_lock = threading.Lock()
clients_lock = threading.Lock()
clients: set[queue.Queue[str]] = set()
latest: dict[str, object] = {
    "type": "status",
    "connected": False,
    "ever_seen": False,
    "timestamp": None,
}
sample_count = 0
csv_writer: csv.writer | None = None
csv_file = None
csv_path: Path | None = None
allowed_origins: set[str] = set()


def decode_speed(payload: bytes) -> float | None:
    if not payload.startswith(PREFIX):
        return None
    match = SPEED_PATTERN.match(payload[len(PREFIX) :])
    if match is None:
        return None
    try:
        return float(match.group(1).decode("ascii"))
    except (UnicodeDecodeError, ValueError):
        return None


def publish(message: dict[str, object]) -> None:
    data = json.dumps(message, separators=(",", ":"))
    with clients_lock:
        subscribers = tuple(clients)
    for subscriber in subscribers:
        try:
            subscriber.put_nowait(data)
        except queue.Full:
            try:
                subscriber.get_nowait()
                subscriber.put_nowait(data)
            except (queue.Empty, queue.Full):
                pass


class Handler(BaseHTTPRequestHandler):
    server_version = "WindTunnelUT363BTBridge/1.0"

    def log_message(self, format: str, *args: object) -> None:
        pass

    def origin_allowed(self) -> bool:
        origin = self.headers.get("Origin", "")
        if origin not in allowed_origins:
            self.send_error(403, "This site origin is not allowed")
            return False
        return True

    def add_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
        self.send_header("Vary", "Origin")

    def do_OPTIONS(self) -> None:
        if not self.origin_allowed():
            return
        self.send_response(204)
        self.add_cors_headers()
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()

    def do_GET(self) -> None:
        if not self.origin_allowed():
            return
        path = urlsplit(self.path).path
        if path == "/api/status":
            with state_lock:
                payload = json.dumps({**latest, "sample_count": sample_count}).encode("utf-8")
            self.send_response(200)
            self.add_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return

        if path == "/download.csv":
            with state_lock:
                if csv_file is not None:
                    csv_file.flush()
                if csv_path is None or not csv_path.exists():
                    self.send_error(404, "No meter readings have been logged yet")
                    return
                payload = csv_path.read_bytes()
            self.send_response(200)
            self.add_cors_headers()
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.send_header("Content-Disposition", f'attachment; filename="{csv_path.name}"')
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return

        if path == "/events":
            self.send_response(200)
            self.add_cors_headers()
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()
            subscriber: queue.Queue[str] = queue.Queue(maxsize=32)
            with clients_lock:
                clients.add(subscriber)
            try:
                with state_lock:
                    initial = json.dumps({**latest, "sample_count": sample_count})
                self.wfile.write(f"data: {initial}\n\n".encode("utf-8"))
                self.wfile.flush()
                while True:
                    try:
                        message = subscriber.get(timeout=15)
                        packet = f"data: {message}\n\n"
                    except queue.Empty:
                        packet = ": keep-alive\n\n"
                    self.wfile.write(packet.encode("utf-8"))
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass
            finally:
                with clients_lock:
                    clients.discard(subscriber)
            return

        self.send_error(404)


async def scan(name_filter: str) -> None:
    from bleak import BleakScanner
    global latest, sample_count

    def on_advertisement(device, advertisement) -> None:
        global latest, sample_count
        name = device.name or advertisement.local_name or ""
        if name_filter.lower() not in name.lower():
            return
        for company_id, manufacturer_data in advertisement.manufacturer_data.items():
            packet = bytes(manufacturer_data)
            if company_id == COMPANY_ID:
                packet = company_id.to_bytes(2, "little") + packet
            speed = decode_speed(packet)
            if speed is None:
                continue

            timestamp = datetime.now().astimezone().isoformat(timespec="milliseconds")
            reading = {
                "type": "reading",
                "timestamp": timestamp,
                "speed_m_s": speed,
                "speed_mph": speed * MPH_PER_MPS,
                "rssi_dbm": advertisement.rssi,
                "device_name": name,
            }
            with state_lock:
                latest = {**reading, "connected": True, "ever_seen": True}
                sample_count += 1
                csv_writer.writerow(
                    [timestamp, f"{speed:.2f}", f"{speed * MPH_PER_MPS:.2f}", advertisement.rssi, name, packet.hex()]
                )
                csv_file.flush()
            publish(reading)

    scanner = BleakScanner(detection_callback=on_advertisement)
    print("Scanning for UT363BT advertisements. Keep the meter powered and Bluetooth enabled.")
    try:
        await scanner.start()
        while True:
            await asyncio.sleep(1)
            with state_lock:
                last_reading = latest.get("timestamp")
                if not last_reading:
                    continue
                age = (datetime.now().astimezone() - datetime.fromisoformat(str(last_reading))).total_seconds()
                is_recent = age <= 5
                if latest.get("connected") != is_recent:
                    latest = {**latest, "connected": is_recent}
                    publish({"type": "status", "connected": is_recent, "ever_seen": True})
    finally:
        await scanner.stop()


async def main() -> None:
    global allowed_origins, csv_file, csv_path, csv_writer

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1", help="Listen only on this computer by default.")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument(
        "--output-directory",
        type=Path,
        default=Path.home() / "Documents" / "ENS-WindTunnel-Logs",
    )
    parser.add_argument(
        "--origin",
        action="append",
        default=[],
        help="Allowed Wind Tunnel site origin, for example https://calebellishutchings.github.io",
    )
    args = parser.parse_args()
    allowed_origins = {
        "https://calebellishutchings.github.io",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        *args.origin,
    }

    args.output_directory.mkdir(parents=True, exist_ok=True)
    csv_path = args.output_directory / f"ut363bt-{datetime.now():%Y%m%d-%H%M%S-%f}.csv"
    csv_file = csv_path.open("x", newline="", encoding="utf-8")
    csv_writer = csv.writer(csv_file)
    csv_writer.writerow(
        ["timestamp_local", "wind_speed_m_s", "wind_speed_mph", "rssi_dbm", "device_name", "manufacturer_data_hex"]
    )
    csv_file.flush()

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.daemon_threads = True
    http_thread = threading.Thread(target=server.serve_forever, name="ut363bt-bridge-http", daemon=True)
    http_thread.start()
    print(f"Local listener ready on http://{args.host}:{args.port}")
    print(f"CSV readings will be saved to {csv_path}")
    print("Press Ctrl+C to stop.")
    try:
        await scan("UT363BT")
    finally:
        server.shutdown()
        server.server_close()
        csv_file.close()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
