#!/usr/bin/env python3
"""Live SRTM contour preview for topo-picker.html.

  python3 frontend/scripts/topo_preview_server.py
  → http://127.0.0.1:8765/

Serves the picker and:
  GET  /api/health
  GET  /api/contours?lat_min&lat_max&lon_min&lon_max&preview=1
  POST /api/bake   JSON body {lat_min,lat_max,lon_min,lon_max}
"""
from __future__ import annotations

import json
import sys
import threading
import traceback
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))

import gen_topo_contours as topo  # noqa: E402

HOST = "127.0.0.1"
PORT = 8765
_LOCK = threading.Lock()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(SCRIPTS), **kwargs)

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        if parsed.path in ("/", "/index.html"):
            self.path = "/topo-picker.html"
            return SimpleHTTPRequestHandler.do_GET(self)

        if parsed.path == "/api/health":
            return self._json(200, {"ok": True})

        if parsed.path == "/api/contours":
            qs = parse_qs(parsed.query)
            try:
                lat_min = float(qs["lat_min"][0])
                lat_max = float(qs["lat_max"][0])
                lon_min = float(qs["lon_min"][0])
                lon_max = float(qs["lon_max"][0])
            except (KeyError, ValueError, IndexError):
                return self._json(400, {"error": "need lat_min,lat_max,lon_min,lon_max"})

            preview = qs.get("preview", ["1"])[0] not in ("0", "false", "no")
            rows, cols, step = (90, 140, 100) if preview else (180, 280, 75)

            try:
                with _LOCK:
                    print(
                        f"contours preview={preview} "
                        f"{lat_min:.5f},{lon_min:.5f} → {lat_max:.5f},{lon_max:.5f} "
                        f"grid={rows}x{cols} step={step}m",
                        flush=True,
                    )
                    result = topo.bake_window(
                        lat_min,
                        lat_max,
                        lon_min,
                        lon_max,
                        rows=rows,
                        cols=cols,
                        step_m=step,
                        write_assets=False,
                    )
                    print(
                        f"  → {len(result['paths'])} paths, "
                        f"elev {result['zmin']:.0f}–{result['zmax']:.0f} m",
                        flush=True,
                    )
                return self._json(
                    200,
                    {
                        "vw": result["vw"],
                        "vh": result["vh"],
                        "paths": result["paths"],
                        "zmin": result["zmin"],
                        "zmax": result["zmax"],
                        "preview": preview,
                    },
                )
            except Exception as exc:  # noqa: BLE001
                traceback.print_exc()
                return self._json(
                    500,
                    {"error": str(exc), "traceback": traceback.format_exc()},
                )

        return SimpleHTTPRequestHandler.do_GET(self)

    def do_POST(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        if parsed.path != "/api/bake":
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length else b"{}"
        try:
            data = json.loads(raw.decode("utf-8"))
            lat_min = float(data["lat_min"])
            lat_max = float(data["lat_max"])
            lon_min = float(data["lon_min"])
            lon_max = float(data["lon_max"])
        except (KeyError, ValueError, json.JSONDecodeError) as exc:
            return self._json(400, {"error": f"bad body: {exc}"})

        try:
            with _LOCK:
                print(
                    f"bake {lat_min:.5f},{lon_min:.5f} → {lat_max:.5f},{lon_max:.5f}",
                    flush=True,
                )
                result = topo.bake_window(
                    lat_min,
                    lat_max,
                    lon_min,
                    lon_max,
                    rows=180,
                    cols=280,
                    step_m=75,
                    write_assets=True,
                )
                print(
                    f"  → wrote {len(result['paths'])} paths, "
                    f"elev {result['zmin']:.0f}–{result['zmax']:.0f} m",
                    flush=True,
                )
            return self._json(
                200,
                {
                    "ok": True,
                    "paths": len(result["paths"]),
                    "zmin": result["zmin"],
                    "zmax": result["zmax"],
                    "wrote": result.get("wrote"),
                    "bounds": result["bounds"],
                },
            )
        except Exception as exc:  # noqa: BLE001
            traceback.print_exc()
            return self._json(
                500,
                {"error": str(exc), "traceback": traceback.format_exc()},
            )


def main() -> None:
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Topo preview → http://{HOST}:{PORT}/")
    print("Pan, then Generate. Bake writes frontend/src/assets/topo-paths.json")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nbye")


if __name__ == "__main__":
    main()
