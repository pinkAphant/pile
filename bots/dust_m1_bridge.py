#!/usr/bin/env python3
"""Local Apple Silicon M1 (`32 GB` Unified RAM) `Dust 2B` -> `pile` bridge.

Runs `Sandflow/dust-research-v1-2b` locally on macOS Metal (via `mlx-vlm` or Hugging Face
`transformers` MPS) without ComfyUI, executes the generated `sand3d` Python program in
`comfyui-dust/execute`'s confined `uv` sandbox, and `/yeet`s the compiled `.glb` directly into `pile`.

Quickstart on M1 Mac:
  # Serve HTTP bridge on 127.0.0.1:5180 so drag-and-drop pictures in `pile` browser auto-compile:
  uv run --python 3.12 --with "transformers>=4.51.0" --with torch --with torchvision --with pillow --with accelerate bots/dust_m1_bridge.py --serve

  # Or one-shot CLI from a text description or image:
  uv run --python 3.12 --with "transformers>=4.51.0" --with torch --with torchvision --with pillow --with accelerate bots/dust_m1_bridge.py --prompt "A chunky brass steam kettle cart with side exhaust pipes"
  uv run --python 3.12 --with "transformers>=4.51.0" --with torch --with torchvision --with pillow --with accelerate bots/dust_m1_bridge.py --image comfyui-dust/example_workflows/dust_example_teapot.png
"""

from __future__ import annotations

import argparse
from email.parser import BytesParser
from email.policy import default as default_email_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import math
import os
from pathlib import Path
import sys
import threading
import time
import urllib.parse
import urllib.request
import uuid
from typing import Any

MAX_REQUEST_BYTES = 20 * 1024 * 1024

REPO_ROOT = Path(__file__).resolve().parent.parent
COMFY_DUST_DIR = REPO_ROOT / "comfyui-dust"
sys.path.insert(0, str(COMFY_DUST_DIR))

from execute import execute as execute_sand3d  # type: ignore[import-not-found]  # noqa: E402
from generate.prompt import header as make_dust_header  # type: ignore[import-not-found]  # noqa: E402

PHOTO_MAX_PIXELS = 512 * 512
FACTOR = 32


def prepare_dust_pil_image(raw_bytes: bytes):
    """Exact Sandflow evaluation-harness RGBA-over-white + factor-32 LANCZOS resize."""
    from PIL import Image

    rgba = Image.open(BytesIO(raw_bytes)).convert("RGBA")
    rgb = Image.new("RGB", rgba.size, "white")
    rgb.paste(rgba, mask=rgba.getchannel("A"))
    w0, h0 = rgb.size
    w = max(FACTOR, round(w0 / FACTOR) * FACTOR)
    h = max(FACTOR, round(h0 / FACTOR) * FACTOR)
    if w * h > PHOTO_MAX_PIXELS:
        beta = math.sqrt(w0 * h0 / PHOTO_MAX_PIXELS)
        w = max(FACTOR, math.floor(w0 / beta / FACTOR) * FACTOR)
        h = max(FACTOR, math.floor(h0 / beta / FACTOR) * FACTOR)
    return rgb.resize((w, h), Image.Resampling.LANCZOS)


class Dust2BM1Runner:
    def __init__(self, model_id: str = "Sandflow/dust-research-v1-2b") -> None:
        self.model_id = model_id
        self.model: Any = None
        self.processor: Any = None
        self.device: str = "cpu"
        self._lock = threading.Lock()

    def ensure_loaded(self) -> None:
        if self.model is not None:
            return
        import torch
        from transformers import AutoModelForImageTextToText, AutoProcessor

        self.device = "mps" if torch.backends.mps.is_available() else ("cuda" if torch.cuda.is_available() else "cpu")
        dtype = torch.bfloat16 if self.device in ("mps", "cuda") else torch.float32
        print(f"[Dust 2B] Loading {self.model_id} onto {self.device} ({dtype})...")
        self.processor = AutoProcessor.from_pretrained(self.model_id)
        self.model = AutoModelForImageTextToText.from_pretrained(
            self.model_id,
            torch_dtype=dtype,
        ).to(self.device)
        self.model.eval()
        print("[Dust 2B] Ready!")

    def generate_sand3d(
        self,
        *,
        description: str | None = None,
        pil_images: list[Any] | None = None,
        form: str = "parts",
        joints: bool = False,
        temperature: float = 0.0,
        max_new_tokens: int = 4096,
    ) -> str:
        import torch

        with self._lock:
            self.ensure_loaded()
            head = make_dust_header(form=form, joints=joints)
            head_json = json.dumps(head, separators=(",", ":"), ensure_ascii=False)

            user_content: list[dict[str, Any]] = [{"type": "text", "text": head_json + "\n\n"}]
            if pil_images:
                for idx, img in enumerate(pil_images):
                    if idx > 0:
                        user_content.append({"type": "text", "text": "\n"})
                    user_content.append({"type": "image", "image": img})
            elif description:
                user_content = [{"type": "text", "text": f"{head_json}\n\n{description.strip()}"}]
            else:
                raise ValueError("Provide either description or pil_images.")

            messages = [
                {"role": "system", "content": "You are a Sandflow 3D model."},
                {"role": "user", "content": user_content},
            ]
            chat_text = self.processor.apply_chat_template(
                messages, tokenize=False, add_generation_prompt=True
            )
            inputs = self.processor(
                text=[chat_text],
                images=pil_images if pil_images else None,
                padding=True,
                return_tensors="pt",
            ).to(self.device)

            do_sample = temperature > 0.0
            gen_kwargs: dict[str, Any] = {"max_new_tokens": max_new_tokens, "do_sample": do_sample}
            if do_sample:
                gen_kwargs["temperature"] = temperature
            with torch.inference_mode():
                out_ids = self.model.generate(**inputs, **gen_kwargs)
            gen_ids = out_ids[0, inputs.input_ids.shape[1] :]
            return self.processor.decode(
                gen_ids, skip_special_tokens=True, clean_up_tokenization_spaces=False
            )


def cf_access_headers() -> dict[str, str]:
    cid = os.environ.get("CF_ACCESS_CLIENT_ID", "").strip()
    csec = os.environ.get("CF_ACCESS_CLIENT_SECRET", "").strip()
    if cid and csec:
        return {"CF-Access-Client-Id": cid, "CF-Access-Client-Secret": csec}
    return {}


def compile_and_yeet_to_pile(
    program: str,
    *,
    pile_url: str,
    room: str,
    label: str,
    mode: str = "slop",
    joints: bool = False,
) -> dict[str, Any]:
    t0 = time.monotonic()
    res = execute_sand3d(
        program,
        form="auto",
        export="sand3d" if joints else "materials",
        soft=True,
        timeout=180,
    )
    if not res.ok or not res.glb:
        raise RuntimeError(f"Sand3D execution failed ({res.status}): {res.error}\n{res.log[-1500:]}")

    base = pile_url.rstrip("/")
    room_slug = urllib.parse.quote(room, safe="")
    auth = cf_access_headers()
    if mode == "round":
        round_id = f"r-dust-{int(time.time() * 1000)}-{uuid.uuid4().hex[:6]}"
        start_req = urllib.request.Request(
            f"{base}/api/rooms/{room_slug}/event",
            data=json.dumps(
                {
                    "role": "wizard",
                    "event": {
                        "type": "wizard_tale",
                        "roundId": round_id,
                        "tale": f"Dust Two Bee forged {label} straight into editable three dee!",
                        "whisper": label,
                        "expectedParts": 1,
                    },
                }
            ).encode("utf-8"),
            method="POST",
            headers={"Content-Type": "application/json", **auth},
        )
        urllib.request.urlopen(start_req, timeout=20).read()
        qs = urllib.parse.urlencode(
            {
                "kind": "part",
                "roundId": round_id,
                "partId": "dust-core",
                "label": label,
                "pos": "0.0,3.1,-1.35",
            }
        )
    else:
        qs = urllib.parse.urlencode({"kind": "slop", "label": label, "pos": "0.0,3.4,1.2"})

    yeet_req = urllib.request.Request(
        f"{base}/api/rooms/{room_slug}/yeet?{qs}",
        data=res.glb,
        method="POST",
        headers={"Content-Type": "model/gltf-binary", **auth},
    )
    with urllib.request.urlopen(yeet_req, timeout=30) as resp:
        yeeted = json.loads(resp.read().decode("utf-8"))

    return {
        "ok": True,
        "label": label,
        "mode": mode,
        "compileSeconds": round(time.monotonic() - t0, 2),
        "glbBytes": len(res.glb),
        "program": program,
        "pile": yeeted,
    }


def _allowed_pile_url(raw_url: str, default_pile_url: str) -> str:
    parsed = urllib.parse.urlparse(raw_url)
    default_parsed = urllib.parse.urlparse(default_pile_url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("pileUrl must be an http(s) URL.")
    is_loopback = parsed.hostname in ("127.0.0.1", "localhost", "::1")
    same_origin = (parsed.scheme, parsed.netloc) == (default_parsed.scheme, default_parsed.netloc)
    if not (is_loopback or same_origin):
        raise ValueError(f"pileUrl origin not allowed (expected {default_pile_url} or localhost).")
    return raw_url


def _read_bounded_body(handler: BaseHTTPRequestHandler) -> bytes:
    raw_len = handler.headers.get("Content-Length", "0")
    try:
        length = int(raw_len)
    except ValueError as exc:
        raise ValueError("Invalid Content-Length header.") from exc
    if length < 0 or length > MAX_REQUEST_BYTES:
        raise ValueError(f"Request body exceeds {MAX_REQUEST_BYTES} bytes.")
    return handler.rfile.read(length)


def serve_bridge(runner: Dust2BM1Runner, host: str, port: int, default_pile_url: str) -> None:
    class Handler(BaseHTTPRequestHandler):
        def _send_json(self, payload: dict[str, Any], status: int = 200) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_OPTIONS(self) -> None:  # noqa: N802
            self._send_json({"ok": True}, 200)

        def do_GET(self) -> None:  # noqa: N802
            if self.path.startswith("/health"):
                self._send_json({"ok": True, "model": runner.model_id})
                return
            self._send_json({"error": "Not found"}, 404)

        def do_POST(self) -> None:  # noqa: N802
            try:
                if self.path.startswith("/dust/text"):
                    body = json.loads(_read_bounded_body(self).decode("utf-8"))
                    prompt_text = str(body.get("prompt", "")).strip()
                    room = str(body.get("room", "village"))
                    pile_url = _allowed_pile_url(
                        str(body.get("pileUrl", default_pile_url)),
                        default_pile_url,
                    )
                    mode = str(body.get("mode", "round"))
                    form = str(body.get("form", "parts"))
                    joints = bool(body.get("joints", False))
                    label = str(body.get("label") or prompt_text[:42] or "Dust Creation")
                    program = runner.generate_sand3d(
                        description=prompt_text,
                        form=form,
                        joints=joints,
                    )
                    out = compile_and_yeet_to_pile(
                        program,
                        pile_url=pile_url,
                        room=room,
                        label=label,
                        mode=mode,
                        joints=joints,
                    )
                    self._send_json(out, 201)
                    return

                if self.path.startswith("/dust/image"):
                    content_type = self.headers.get("Content-Type", "")
                    if "\r" in content_type or "\n" in content_type:
                        raise ValueError("Invalid Content-Type header.")
                    raw_body = _read_bounded_body(self)
                    header_bytes = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8")
                    msg = BytesParser(policy=default_email_policy).parsebytes(header_bytes + raw_body)

                    img_bytes: bytes | None = None
                    filename = "image.png"
                    fields: dict[str, str] = {}
                    for part in msg.iter_parts():
                        name = part.get_param("name", header="content-disposition")
                        if name == "image":
                            img_bytes = part.get_payload(decode=True)
                            filename = part.get_filename() or "image.png"
                        elif name:
                            payload = part.get_payload(decode=True)
                            if payload is not None:
                                fields[str(name)] = payload.decode("utf-8", errors="replace")

                    if not img_bytes:
                        raise ValueError("Missing 'image' file in multipart upload.")
                    label = Path(filename).stem[:42] or "Picture Contraption"
                    room = fields.get("room", "village")
                    pile_url = _allowed_pile_url(
                        fields.get("pileUrl", default_pile_url),
                        default_pile_url,
                    )
                    mode = fields.get("mode", "round")

                    pil_img = prepare_dust_pil_image(img_bytes)
                    program = runner.generate_sand3d(pil_images=[pil_img])
                    out = compile_and_yeet_to_pile(
                        program, pile_url=pile_url, room=room, label=label, mode=mode
                    )
                    self._send_json(out, 201)
                    return

                self._send_json({"error": "Not found"}, 404)
            except Exception as exc:  # noqa: BLE001
                self._send_json({"error": str(exc)}, 400)

    print(f"[Dust 2B Bridge] Listening on http://{host}:{port} -> pile={default_pile_url}")
    print("  Drag & drop ANY picture onto `pile` in your browser to turn it into a 3D Goblin car!")
    ThreadingHTTPServer((host, port), Handler).serve_forever()


def main() -> None:
    parser = argparse.ArgumentParser(description="Local M1 Dust 2B image & text bridge for pile.")
    parser.add_argument("--model", default="Sandflow/dust-research-v1-2b", help="HF model id")
    parser.add_argument("--pile-url", default="http://127.0.0.1:8000", help="pile server URL")
    parser.add_argument("--room", default="village", help="Target room")
    parser.add_argument("--mode", choices=["round", "slop"], default="round")
    parser.add_argument("--prompt", help="One-shot text description to generate and yeet")
    parser.add_argument("--image", help="One-shot image path to generate and yeet")
    parser.add_argument("--serve", action="store_true", help="Run HTTP bridge on 127.0.0.1:5180")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=5180)
    args = parser.parse_args()

    runner = Dust2BM1Runner(args.model)

    if args.image:
        img_path = Path(args.image)
        pil_img = prepare_dust_pil_image(img_path.read_bytes())
        prog = runner.generate_sand3d(pil_images=[pil_img])
        res = compile_and_yeet_to_pile(
            prog, pile_url=args.pile_url, room=args.room, label=img_path.stem, mode=args.mode
        )
        print(json.dumps({k: v for k, v in res.items() if k != "program"}, indent=2))
        return

    if args.prompt:
        prog = runner.generate_sand3d(description=args.prompt)
        res = compile_and_yeet_to_pile(
            prog,
            pile_url=args.pile_url,
            room=args.room,
            label=args.prompt[:42],
            mode=args.mode,
        )
        print(json.dumps({k: v for k, v in res.items() if k != "program"}, indent=2))
        return

    if args.serve:
        serve_bridge(runner, args.host, args.port, args.pile_url)
        return

    parser.print_help()


if __name__ == "__main__":
    main()
