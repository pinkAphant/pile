#!/usr/bin/env python3
"""Zero-Blender Sculta-Pipe WASM bot runner for `pile`.

Sends compact declarative `Sculta-Pipe` 3D CAD code directly to `pile`'s Cloudflare Worker
(`POST /api/rooms/:room/sculta`), which compiles watertight PBR `.glb` meshes in ~15 ms via
pure-Rust WebAssembly (`sculta-3d`), stores them in R2, and drops them in front of Potato Goblin.
"""

from __future__ import annotations

import argparse
import json
import time
import urllib.error
import urllib.request
from typing import Any


def request_json(
    url: str,
    *,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    body = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"User-Agent": "pile-sculta-bot/1.0"}
    if body is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"{method} {url} -> HTTP {exc.code}: {detail}") from exc


def main() -> None:
    parser = argparse.ArgumentParser(description="Run a zero-Blender Sculta WASM round against pile.")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000", help="pile base URL")
    parser.add_argument("--room", default="village", help="Room name")
    parser.add_argument("--auto-eat", action="store_true", help="Auto-feed all parts to Potato Goblin")
    args = parser.parse_args()

    base = args.base_url.rstrip("/")
    round_id = f"r-sculta-bot-{int(time.time())}"

    round_payload = {
        "kind": "round",
        "roundId": round_id,
        "tale": "Modular utility roadster with beveled chassis tub, twin involute gear axles, and a flanged exhaust turret.",
        "whisper": "Modular Gear Roadster",
        "parts": [
            {
                "partId": "ruby-chassis",
                "label": "Beveled Ruby Tub Chassis",
                "code": """
chassis = box(0.82, 1.38, 0.38, z0=0.0)
  | bevel(vertical, 0.14, segs=3)
  | shell(0.065, open_top=true)
  | mat("joker_ruby", color=(0.84, 0.18, 0.26), metallic=0.45, roughness=0.28)
""",
            },
            {
                "partId": "front-gear-axle",
                "label": "Twin Brass Involute Gear Axle",
                "code": """
_g1 = gear(16, module=0.028, h=0.14, bore=0.04) | rot(0, 90, 0) | move(-0.46, 0, 0)
_g2 = gear(16, module=0.028, h=0.14, bore=0.04) | rot(0, 90, 0) | move(0.46, 0, 0)
axle = cyl(0.042, 0.98, axis=x)
  | add(_g1)
  | add(_g2)
  | mat("royal_brass", color=(0.88, 0.68, 0.22), metallic=0.86, roughness=0.24)
""",
            },
            {
                "partId": "crown-turret",
                "label": "Golden Joker Crown Stack",
                "code": """
crown = pipe(0.22, 0.16, 0.26, z0=0.0)
  | add(cone(0.06, 0.01, 0.18, at=(0.18, 0, 0.32)))
  | add(cone(0.06, 0.01, 0.18, at=(-0.18, 0, 0.32)))
  | add(cone(0.06, 0.01, 0.18, at=(0, 0.18, 0.32)))
  | add(cone(0.06, 0.01, 0.18, at=(0, -0.18, 0.32)))
  | mat("crown_gold", color=(0.95, 0.78, 0.20), metallic=0.88, roughness=0.20)
""",
            },
        ],
    }

    print(f"[sculta] Compiling 3-part Sculta-Pipe round in Worker WASM -> room '{args.room}'...")
    res = request_json(f"{base}/api/rooms/{args.room}/sculta", method="POST", payload=round_payload)
    for p in res.get("parts", []):
        print(
            f"  + {p['partId']}: {p['verts']}V/{p['tris']}T watertight={p['watertight']} "
            f"({p['bytes']} B in {p['elapsedMs']:.1f} ms) -> {p['url']}"
        )

    if args.auto_eat:
        for p in res.get("parts", []):
            eat = request_json(
                f"{base}/api/rooms/{args.room}/event",
                method="POST",
                payload={
                    "role": "player",
                    "event": {"type": "goblin_eat", "roundId": round_id, "partId": p["partId"]},
                },
            )
            print(f"[goblin] Ate {p['partId']} ({eat['eatenCount']}/{eat['totalCount']})")
        print("[sculta] Potato Goblin coughed a live 4-wheel driveable <Vehicle>!")


if __name__ == "__main__":
    main()
