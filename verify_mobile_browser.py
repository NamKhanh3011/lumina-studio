"""Real Headless Edge (Chromium CDP) Mobile Native Shell Audit at 375x812 & 390x844."""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import time
import urllib.request

from verify_headers_browser import EDGE_PATH, SimpleCDP

BASE = "http://127.0.0.1:8080"
ROUTES = ["/", "/photo/", "/vocal/", "/video/", "/ai-video/", "/deconstruct/"]
VIEWPORTS = [(375, 812), (390, 844)]
PORT = 9234

MEASURE_MOBILE_JS = r"""
(() => {
  const hdr = document.querySelector('header.studio-header');
  const hr = hdr ? hdr.getBoundingClientRect() : { height: 0 };
  const l = hdr?.querySelector('.sh-left')?.getBoundingClientRect();
  const r = hdr?.querySelector('.sh-right')?.getBoundingClientRect();
  const bnav = document.querySelector('#lumina-mobile-nav, #bottom-nav');
  const br = bnav ? bnav.getBoundingClientRect() : null;
  const scrollW = document.documentElement.scrollWidth;
  const innerW = window.innerWidth;
  const minTouchH = bnav
    ? Math.min(...Array.from(bnav.querySelectorAll('a, button')).map((el) => el.getBoundingClientRect().height))
    : 0;
  return {
    innerW,
    scrollW,
    hdrH: Number(hr.height.toFixed(1)),
    lRight: l ? Number(l.right.toFixed(1)) : 0,
    rLeft: r ? Number(r.left.toFixed(1)) : 0,
    rRight: r ? Number(r.right.toFixed(1)) : 0,
    bnavH: br ? Number(br.height.toFixed(1)) : 0,
    bnavBottomDiff: br ? Number(Math.abs(br.bottom - window.innerHeight).toFixed(1)) : 999,
    minTouchH: Number(minTouchH.toFixed(1)),
  };
})()
"""


def main() -> int:
    user_dir = tempfile.mkdtemp(prefix="lumina_mobile_audit_")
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
    fails = []
    try:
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
            raise RuntimeError("Could not connect to Edge CDP")
        ws_url = next(t["webSocketDebuggerUrl"] for t in targets if t.get("type") == "page")
        cdp = SimpleCDP(ws_url)
        cdp.call("Page.enable")
        cdp.call("Runtime.enable")

        print(f"{'Route':<15} {'VW':>4} {'ScrW':>5} {'HdrH':>5} {'L.R':>6} {'R.L':>6} {'R.R':>6} {'BNavH':>6} {'Touch':>6}  Status")
        print("-" * 88)
        for route in ROUTES:
            cdp.call("Page.navigate", {"url": BASE + route})
            time.sleep(0.55)
            for vw, vh in VIEWPORTS:
                cdp.call("Emulation.setDeviceMetricsOverride", {"width": vw, "height": vh, "deviceScaleFactor": 2, "mobile": True})
                time.sleep(0.25)
                res = cdp.call("Runtime.evaluate", {"expression": MEASURE_MOBILE_JS, "returnByValue": True})
                d = res.get("result", {}).get("result", {}).get("value", {})
                errs = []
                if d.get("scrollW", 9999) > vw + 2:
                    errs.append(f"X_OVERFLOW({d['scrollW']}>{vw})")
                if d.get("hdrH", 99) > 54:
                    errs.append(f"HDR_TALL({d['hdrH']})")
                if d.get("lRight", 999) > d.get("rLeft", 0) + 0.5:
                    errs.append(f"HDR_OVERLAP({d['lRight']}>{d['rLeft']})")
                if d.get("rRight", 999) > vw + 1:
                    errs.append(f"R_CLIP({d['rRight']}>{vw})")
                if d.get("bnavH", 0) < 56:
                    errs.append(f"NO_BNAV({d.get('bnavH')})")
                if d.get("minTouchH", 0) < 44:
                    errs.append(f"TOUCH_SMALL({d.get('minTouchH')})")
                st = "PASS" if not errs else "FAIL: " + "; ".join(errs)
                print(f"{route:<15} {vw:>4} {d.get('scrollW',0):>5} {d.get('hdrH',0):>5} {d.get('lRight',0):>6} {d.get('rLeft',0):>6} {d.get('rRight',0):>6} {d.get('bnavH',0):>6} {d.get('minTouchH',0):>6}  {st}")
                if errs:
                    fails.append(f"{route}@{vw}: {st}")
        print("-" * 88)
        if fails:
            print(f"MOBILE FAILURES: {len(fails)}")
            return 1
        print("12/12 REAL CHROMIUM MOBILE NATIVE SHELL CHECKS PASSED (375px & 390px)!")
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
