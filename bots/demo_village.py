#!/usr/bin/env python3
"""End-to-end reference bot runner for the pile village telephone loop.

Runs three isolated bot roles against a running pile Worker (local or Cloudflare production):
1. Wizard: emits a tale and a telephone whisper.
2. Parts Maker: generates multi-part PBR CAD .glb components and yeets them to R2 + DO.
3. Assembler: waits until Potato Goblin eats every part, receives ONLY the
   whisper + swallowed part labels/bounds, and returns rover chassis transforms so
   Potato Goblin coughs out a driveable 4-wheel @pinkaphant/kolmo <Vehicle> contraption.
"""

from __future__ import annotations

import argparse
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from typing import Any

from make_sample_glb import (
    make_brass_turret_glb,
    make_copper_boiler_glb,
    make_wheel_bogie_glb,
)


def cf_access_headers() -> dict[str, str]:
    cid = os.environ.get("CF_ACCESS_CLIENT_ID", "").strip()
    csec = os.environ.get("CF_ACCESS_CLIENT_SECRET", "").strip()
    if cid and csec:
        return {"CF-Access-Client-Id": cid, "CF-Access-Client-Secret": csec}
    return {}


def request_json(
    url: str,
    *,
    method: str = "GET",
    body: bytes | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, Any]:
    merged_headers = {"User-Agent": "pile-village-bot/1.0", **(headers or {})}
    req = urllib.request.Request(url, data=body, method=method, headers=merged_headers)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"{method} {url} -> HTTP {exc.code}: {detail}") from exc


def main() -> None:
    parser = argparse.ArgumentParser(description="Run a village telephone round against pile.")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000", help="Worker base URL")
    parser.add_argument("--room", default="village", help="Room name")
    parser.add_argument(
        "--auto-eat",
        action="store_true",
        help="Simulate Potato Goblin eating all parts immediately (for CI/smoke tests)",
    )
    parser.add_argument(
        "--slop",
        action="store_true",
        help="Also yeet one extra non-round CAD part onto the permanent workshop pile",
    )
    args = parser.parse_args()

    base = args.base_url.rstrip("/")
    auth = cf_access_headers()
    bot_headers = {
        "Content-Type": "application/json",
        **auth,
    }
    round_id = f"r-{int(time.time() * 1000)}-{uuid.uuid4().hex[:6]}"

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
                    "tale": "A copper pressure-boiler rover rolling on twin forged wheel bogies with a whistling brass steam turret.",
                    "whisper": "copper boiler steam rover",
                    "expectedParts": 4,
                },
            }
        ).encode("utf-8"),
    )
    print(f"[wizard] Round started: {started['round']['id']}")

    specs = [
        (
            "copper-boiler",
            "Copper Pressure Boiler",
            (0.62, 0.62, 1.12),
            make_copper_boiler_glb("copper_boiler"),
            (-1.15, 3.2, -0.85),
        ),
        (
            "front-bogie",
            "Front Wheel Bogie",
            (0.90, 0.44, 0.44),
            make_wheel_bogie_glb("front_bogie"),
            (1.15, 3.3, -0.85),
        ),
        (
            "rear-bogie",
            "Rear Wheel Bogie",
            (0.90, 0.44, 0.44),
            make_wheel_bogie_glb("rear_bogie"),
            (-0.65, 3.4, -1.85),
        ),
        (
            "steam-turret",
            "Brass Whistle Turret",
            (0.40, 0.62, 0.40),
            make_brass_turret_glb("steam_turret"),
            (0.65, 3.5, -1.85),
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
                **auth,
            },
            body=glb_bytes,
        )
        print(f"[parts] Yeeted {part_id} -> {yeet_res['url']} ({yeet_res['bytes']} bytes)")

    if args.slop:
        slop_glb = make_brass_turret_glb("spare_brass_valve")
        qs = urllib.parse.urlencode({"kind": "slop", "label": "Spare Brass Valve", "pos": "2.4,3.8,2.6"})
        _, slop_res = request_json(
            f"{base}/api/rooms/{args.room}/yeet?{qs}",
            method="POST",
            headers={
                "Content-Type": "model/gltf-binary",
                **auth,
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

    print("[assembler] Waiting for Potato Goblin to eat all round pieces...")
    deadline = time.monotonic() + 180.0
    while True:
        if time.monotonic() > deadline:
            raise RuntimeError(f"Timed out waiting for round {round_id} to enter 'assembling'.")
        _, state = request_json(
            f"{base}/api/rooms/{args.room}/state?role=assembler",
            method="GET",
            headers=auth,
        )
        active = state.get("activeRound")
        if active and active["id"] == round_id and active["status"] == "assembling":
            assert active["tale"] == "", "Assembler should receive redacted tale"
            eaten_parts = state["parts"]
            print(f"[assembler] Received {len(eaten_parts)} eaten pieces for '{active['whisper']}'")
            break
        if active and active["id"] != round_id:
            raise RuntimeError(f"Round {round_id} was superseded by {active['id']}.")
        time.sleep(0.5)

    pose_by_id = {
        "copper-boiler": ([0.0, 0.34, 0.0], [0.0, 0.0, 0.0, 1.0], [1.0, 1.0, 1.0]),
        "front-bogie": ([0.0, 0.0, 0.36], [0.0, 0.0, 0.0, 1.0], [1.0, 1.0, 1.0]),
        "rear-bogie": ([0.0, 0.0, -0.36], [0.0, 0.0, 0.0, 1.0], [1.0, 1.0, 1.0]),
        "steam-turret": ([0.0, 0.72, -0.06], [0.0, 0.0, 0.0, 1.0], [1.0, 1.0, 1.0]),
    }

    transforms = []
    for idx, part in enumerate(eaten_parts):
        pid = part["partId"]
        pos, quat, scl = pose_by_id.get(pid, ([0.0, idx * 0.28, 0.0], [0.0, 0.0, 0.0, 1.0], [1.0, 1.0, 1.0]))
        transforms.append(
            {
                "partId": pid,
                "position": pos,
                "quaternion": quat,
                "scale": scl,
            }
        )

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
    print(f"[assembler] Coughed driveable contraption: {cough_res['pileItem']['id']} ({cough_res['round']['status']})")


if __name__ == "__main__":
    main()
