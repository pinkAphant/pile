#!/usr/bin/env python3
"""End-to-end reference bot runner for the pile village telephone loop.

Runs three isolated bot roles against a running pile Worker:
1. Wizard: emits a tale and a telephone whisper.
2. Parts Maker: generates N disconnected .glb parts and yeets them to R2 + DO.
3. Assembler: waits until Potato Goblin eats every part, receives ONLY the
   whisper + swallowed part labels/bounds, and returns rigid transforms so
   Potato Goblin coughs out the assembled artifact onto the persistent pile.
"""

from __future__ import annotations

import argparse
import json
import math
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from make_sample_glb import make_box_glb, make_pyramid_glb


def request_json(
    url: str,
    *,
    method: str = "GET",
    body: bytes | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, Any]:
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"{method} {url} -> HTTP {exc.code}: {detail}") from exc


def main() -> None:
    parser = argparse.ArgumentParser(description="Run a sample village round against pile.")
    parser.add_argument("--base-url", default="http://127.0.0.1:5179", help="Worker base URL")
    parser.add_argument("--room", default="village", help="Room name")
    parser.add_argument("--secret", default="dev-goblin-secret", help="BOT_SECRET value")
    parser.add_argument(
        "--auto-eat",
        action="store_true",
        help="Simulate Potato Goblin eating all parts immediately (for CI/smoke tests)",
    )
    parser.add_argument(
        "--slop",
        action="store_true",
        help="Also yeet one extra non-round slop mesh onto the permanent pile",
    )
    args = parser.parse_args()

    base = args.base_url.rstrip("/")
    bot_headers = {
        "Content-Type": "application/json",
        "X-Bot-Secret": args.secret,
    }
    round_id = f"r-{int(time.time())}"

    # 1. Wizard Bot tells a tale + telephone whisper
    print(f"[wizard] Starting round {round_id} in room '{args.room}'...")
    _, started = request_json(
        f"{base}/api/rooms/{args.room}/event",
        method="POST",
        headers=bot_headers,
        body=json.dumps(
            {
                "role": "wizard",
                "event": {
                    "type": "wizard_tale",
                    "roundId": round_id,
                    "tale": "A brass teapot that walks on three spoon legs whenever rain hits copper.",
                    "whisper": "three-legged walking copper kettle",
                    "expectedParts": 3,
                },
            }
        ).encode("utf-8"),
    )
    print(f"[wizard] Round started: {started['round']['id']}")

    # 2. Parts Maker Bot generates 3 disconnected .glb meshes and yeets them into R2
    specs = [
        (
            "kettle-body",
            "brass kettle hull",
            (0.55, 0.42, 0.55),
            make_box_glb((0.55, 0.42, 0.55), (0.76, 0.48, 0.21, 1.0), "kettle_body"),
            (-0.9, 3.8, 2.2),
        ),
        (
            "spoon-leg",
            "bent spoon leg",
            (0.22, 0.58, 0.22),
            make_box_glb((0.22, 0.58, 0.22), (0.62, 0.66, 0.70, 1.0), "spoon_leg"),
            (0.8, 4.1, 2.6),
        ),
        (
            "spire-lid",
            "mossy whistle lid",
            (0.42, 0.38, 0.42),
            make_pyramid_glb(0.24, 0.38, 6, (0.48, 0.67, 0.27, 1.0), "spire_lid"),
            (0.0, 4.5, 3.1),
        ),
    ]

    for part_id, label, size_m, glb_bytes, pos in specs:
        qs = urllib.parse.urlencode(
            {
                "kind": "part",
                "roundId": round_id,
                "partId": part_id,
                "label": label,
                "size": f"{size_m[0]},{size_m[1]},{size_m[2]}",
                "pos": f"{pos[0]},{pos[1]},{pos[2]}",
            }
        )
        _, yeet_res = request_json(
            f"{base}/api/rooms/{args.room}/yeet?{qs}",
            method="POST",
            headers={
                "Content-Type": "model/gltf-binary",
                "X-Bot-Secret": args.secret,
            },
            body=glb_bytes,
        )
        print(f"[parts] Yeeted {part_id} -> {yeet_res['url']} ({yeet_res['bytes']} bytes)")

    if args.slop:
        slop_glb = make_pyramid_glb(0.32, 0.55, 4, (0.76, 0.36, 0.21, 1.0), "stray_slop")
        qs = urllib.parse.urlencode({"kind": "slop", "label": "stray goblin slop", "pos": "1.6,5.2,2.4"})
        _, slop_res = request_json(
            f"{base}/api/rooms/{args.room}/yeet?{qs}",
            method="POST",
            headers={
                "Content-Type": "model/gltf-binary",
                "X-Bot-Secret": args.secret,
            },
            body=slop_glb,
        )
        print(f"[parts] Yeeted slop -> {slop_res['url']}")

    if args.auto_eat:
        for part_id, *_ in specs:
            _, eat_res = request_json(
                f"{base}/api/rooms/{args.room}/event",
                method="POST",
                headers=bot_headers,
                body=json.dumps(
                    {
                        "role": "player",
                        "event": {
                            "type": "goblin_eat",
                            "roundId": round_id,
                            "partId": part_id,
                        },
                    }
                ).encode("utf-8"),
            )
            print(f"[goblin] Ate {part_id} ({eat_res['eatenCount']}/{eat_res['totalCount']})")

    # 3. Assembler Bot polls state as role=assembler (never sees Wizard's full tale)
    print("[assembler] Waiting for Potato Goblin to eat all round pieces...")
    while True:
        _, state = request_json(
            f"{base}/api/rooms/{args.room}/state?role=assembler",
            method="GET",
        )
        active = state.get("activeRound")
        if active and active["id"] == round_id and active["status"] == "assembling":
            assert active["tale"] == "", "Assembler should receive redacted tale"
            eaten_parts = state["parts"]
            print(f"[assembler] Received {len(eaten_parts)} eaten pieces for '{active['whisper']}'")
            break
        time.sleep(0.5)

    # Assemble stacked transforms around origin
    transforms = []
    y_cursor = -0.15
    for idx, part in enumerate(eaten_parts):
        angle = idx * 0.45
        transforms.append(
            {
                "partId": part["partId"],
                "position": [0.0 if idx == 0 else math.cos(angle) * 0.16, y_cursor, 0.0],
                "quaternion": [0.0, math.sin(angle * 0.5), 0.0, math.cos(angle * 0.5)],
                "scale": [1.0, 1.0, 1.0],
            }
        )
        y_cursor += 0.28

    _, cough_res = request_json(
        f"{base}/api/rooms/{args.room}/event",
        method="POST",
        headers=bot_headers,
        body=json.dumps(
            {
                "role": "assembler",
                "event": {
                    "type": "assembly_ready",
                    "roundId": round_id,
                    "transforms": transforms,
                },
            }
        ).encode("utf-8"),
    )
    print(f"[assembler] Coughed artifact: {cough_res['pileItem']['id']} ({cough_res['round']['status']})")


if __name__ == "__main__":
    main()
