"""Real Headless Edge (Chromium CDP) Header Geometry Audit.

Measures getBoundingClientRect() on ALL 6 routes at 1024px, 1280px, and 1440px:
  - left.right <= center.left + 0.5  (0px overlap between Brand & Nav)
  - center.right <= right.left + 0.5 (0px overlap between Nav & Right Controls)
  - right.right <= viewportWidth + 1 (0px right overflow)
  - header.height <= 58              (strict 56px single-row bar)
  - visible buttons/links height <= 38 & no horizontal text clipping/ellipsis
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import shutil
import socket
import struct
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

EDGE_PATH = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
BASE = "http://127.0.0.1:8080"
ROUTES = ["/", "/photo/", "/vocal/", "/video/", "/ai-video/", "/deconstruct/"]
WIDTHS = [1024, 1280, 1440]
PORT = 9233


class SimpleCDP:
    def __init__(self, ws_url: str):
        # ws://127.0.0.1:PORT/devtools/...
        no_scheme = ws_url.split("ws://", 1)[1]
        host_port, path = no_scheme.split("/", 1)
        host, port_s = host_port.split(":")
        self.sock = socket.create_connection((host, int(port_s)), timeout=15)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        req = (
            f"GET /{path} HTTP/1.1\r\n"
            f"Host: {host_port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(req.encode("ascii"))
        buf = b""
        while b"\r\n\r\n" not in buf:
            buf += self.sock.recv(4096)
        self.extra = buf.split(b"\r\n\r\n", 1)[1]
        self.msg_id = 0

    def _recv_exact(self, n: int) -> bytes:
        while len(self.extra) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError("WebSocket closed")
            self.extra += chunk
        out = self.extra[:n]
        self.extra = self.extra[n:]
        return out

    def _recv_frame(self) -> str:
        while True:
            hdr = self._recv_exact(2)
            opcode = hdr[0] & 0x0F
            length = hdr[1] & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._recv_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._recv_exact(8))[0]
            payload = self._recv_exact(length)
            if opcode == 0x8:
                raise ConnectionError("WS closed by server")
            if opcode == 0x1:
                return payload.decode("utf-8", errors="ignore")

    def call(self, method: str, params: dict | None = None) -> dict:
        self.msg_id += 1
        mid = self.msg_id
        data = json.dumps({"id": mid, "method": method, "params": params or {}}).encode("utf-8")
        mask = os.urandom(4)
        frame = bytearray([0x81])
        ln = len(data)
        if ln < 126:
            frame.append(0x80 | ln)
        elif ln < 65536:
            frame.append(0x80 | 126)
            frame.extend(struct.pack("!H", ln))
        else:
            frame.append(0x80 | 127)
            frame.extend(struct.pack("!Q", ln))
        frame.extend(mask)
        frame.extend(bytes(b ^ mask[i % 4] for i, b in enumerate(data)))
        self.sock.sendall(frame)

        while True:
            msg = json.loads(self._recv_frame())
            if msg.get("id") == mid:
                return msg

    def close(self):
        try:
            self.sock.close()
        except Exception:
            pass


MEASURE_JS = r"""
(() => {
  const hdr = document.querySelector('header.studio-header');
  if (!hdr) return { ok: false, err: 'missing header.studio-header' };
  const hr = hdr.getBoundingClientRect();
  const l = hdr.querySelector('.sh-left')?.getBoundingClientRect();
  const c = hdr.querySelector('.sh-center')?.getBoundingClientRect();
  const r = hdr.querySelector('.sh-right')?.getBoundingClientRect();
  const sw = hdr.querySelector('.suite-switcher')?.getBoundingClientRect();
  const badItems = [];
  for (const el of hdr.querySelectorAll('a, button, label.btn-upload')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const br = el.getBoundingClientRect();
    if (br.width === 0 || br.height === 0) continue;
    if (br.height > 39) badItems.push(`TALL(${el.textContent.trim()}:${br.height.toFixed(1)})`);
    if (el.scrollWidth > el.clientWidth + 3) badItems.push(`CLIP(${el.textContent.trim()}:${el.scrollWidth}>${el.clientWidth})`);
  }
  const cScrollOverflow = hdr.querySelector('.sh-center')
    ? hdr.querySelector('.sh-center').scrollWidth > hdr.querySelector('.sh-center').clientWidth + 2
    : false;
  return {
    ok: true,
    vw: window.innerWidth,
    hdrH: Number(hr.height.toFixed(1)),
    lRight: l ? Number(l.right.toFixed(1)) : 0,
    cLeft: c ? Number(c.left.toFixed(1)) : 0,
    cRight: c ? Number(c.right.toFixed(1)) : 0,
    swW: sw ? Number(sw.width.toFixed(1)) : 0,
    rLeft: r ? Number(r.left.toFixed(1)) : 0,
    rRight: r ? Number(r.right.toFixed(1)) : 0,
    cScrollOverflow,
    badItems,
  };
})()
"""


def main() -> int:
    user_dir = tempfile.mkdtemp(prefix="lumina_edge_audit_")
    proc = subprocess.Popen(
        [
            EDGE_PATH,
            "--headless=new",
            f"--remote-debugging-port={PORT}",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            f"--user-data-dir={user_dir}",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    cdp = None
    failures: list[str] = []
    try:
        # Wait for CDP HTTP endpoint
        targets = None
        for _ in range(40):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=2) as r:
                    targets = json.loads(r.read())
                    if targets:
                        break
            except Exception:
                time.sleep(0.25)
        if not targets:
            raise RuntimeError("Could not connect to Headless Edge CDP")

        ws_url = next(t["webSocketDebuggerUrl"] for t in targets if t.get("type") == "page")
        cdp = SimpleCDP(ws_url)
        cdp.call("Page.enable")
        cdp.call("Runtime.enable")

        print(f"{'Route':<15} {'W':>5} {'HdrH':>6} {'L.R':>6} {'C.L':>6} {'C.R':>6} {'R.L':>6} {'R.R':>6}  Status")
        print("-" * 82)
        for route in ROUTES:
            cdp.call("Page.navigate", {"url": BASE + route})
            time.sleep(0.55)
            for w in WIDTHS:
                cdp.call("Emulation.setDeviceMetricsOverride", {"width": w, "height": 820, "deviceScaleFactor": 1, "mobile": False})
                time.sleep(0.2)
                res = cdp.call("Runtime.evaluate", {"expression": MEASURE_JS, "returnByValue": True})
                d = res.get("result", {}).get("result", {}).get("value", {})
                errs = []
                if not d.get("ok"):
                    errs.append(d.get("err", "eval fail"))
                else:
                    if d["hdrH"] > 58:
                        errs.append(f"hdrH={d['hdrH']}")
                    if d["lRight"] > d["cLeft"] + 0.5:
                        errs.append(f"L>C({d['lRight']}>{d['cLeft']})")
                    if d["cRight"] > d["rLeft"] + 0.5:
                        errs.append(f"C>R({d['cRight']}>{d['rLeft']})")
                    if d["rRight"] > w + 1:
                        errs.append(f"OVERFLOW({d['rRight']}>{w})")
                    if d.get("badItems"):
                        errs.extend(d["badItems"])
                    if d.get("cScrollOverflow"):
                        errs.append("NAV_SCROLL")
                status = "PASS" if not errs else "FAIL: " + "; ".join(errs)
                print(f"{route:<15} {w:>5} {d.get('hdrH',0):>6} {d.get('lRight',0):>6} {d.get('cLeft',0):>6} {d.get('cRight',0):>6} {d.get('rLeft',0):>6} {d.get('rRight',0):>6}  {status}")
                if errs:
                    failures.append(f"{route}@{w}: {status}")
        print("-" * 82)
        if failures:
            print(f"TOTAL FAILURES: {len(failures)}")
            return 1
        print("18/18 REAL CHROMIUM HEADER GEOMETRY CHECKS PASSED (0px OVERLAP, 0 TRUNCATION)!")
        return 0
    finally:
        if cdp:
            cdp.close()
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        shutil.rmtree(user_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
