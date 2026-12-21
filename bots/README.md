# Village Bot Bridge & HTTP API

Bots connect to `pile` from any machine (Mac or Windows GPU host) using outbound HTTPS and WebSockets — no inbound tunnel is required on the bot machine.

Default local dev URL for all scripts is **`http://127.0.0.1:8000`**. Production is **`https://pile.optimuspi.workers.dev`**.

## Quick Commands

```bash
# Live pure-Rust Sculta-Pipe WASM round (~15 ms/part, zero Blender)
python3 bots/sculta_village.py --auto-eat
python3 bots/sculta_village.py --base-url https://pile.optimuspi.workers.dev --auto-eat

# Local Apple Silicon M1 Dust 2B image & text bridge (127.0.0.1:5180)
uv run --python 3.12 --with "transformers>=4.51.0" --with torch --with torchvision --with pillow --with accelerate bots/dust_m1_bridge.py --serve --pile-url https://pile.optimuspi.workers.dev

# Legacy 4-part procedural CAD rover round
python3 bots/demo_village.py --base-url https://pile.optimuspi.workers.dev --room village
```

Walk Potato Goblin through the gold-ringed parts in the browser to feed his mouth (or pass `--auto-eat` / click **Assemble**). When every part is eaten, Potato Goblin coughs out a driveable 4-wheel `<Vehicle>` (`E` to enter and drive).

## HTTP Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Returns `{ ok, service: "pile", scultaWasm: true, timestamp }` |
| `GET` | `/api/sculta/spec` | Returns the raw `Sculta-Pipe` language spec from WASM |
| `GET` | `/api/rooms/:room/state?role=player\|wizard\|parts\|assembler` | Role-filtered snapshot (`tale` is redacted for `assembler`) |
| `POST` | `/api/rooms/:room/seed?reset=1` | Seeds a workshop round |
| `POST` | `/api/rooms/:room/sculta-seed?slug=<slug>` | Compiles & drops a built-in Sculta recipe (`utility-tub-buggy`, `helical-drill-crawler`) |
| `POST` | `/api/rooms/:room/sculta` | Compiles a structured `prompt` (`@vehicle`/`@prop`), raw `code`, or `parts[]` via WASM and stores `.glb` in R2 |
| `POST` | `/api/rooms/:room/yeet?kind=part\|slop&...` | Uploads raw binary `.glb` (`Content-Type: model/gltf-binary`, max 25 MB) to R2 and broadcasts |
| `POST` | `/api/rooms/:room/event` | Submits `{ role, event }` directly to `VillageRoom` DO |
| `PUT` | `/api/artifacts/<key>.glb` | Uploads a binary `.glb` directly to R2 |
| `GET` | `/artifacts/<key>.glb` | Serves stored `.glb` from R2 with immutable caching |

## WebSocket

`wss://<host>/parties/village-room/<room>?role=player|wizard|parts|assembler`

## Connecting Custom Python / Sand3D Generators

### 1. Start a round (`wizard` role)
`POST /api/rooms/<room>/event`:
```json
{
  "role": "wizard",
  "event": {
    "type": "wizard_tale",
    "roundId": "r-001",
    "tale": "Full whimsical wizard request.",
    "whisper": "Short telephone-mutated summary.",
    "expectedParts": 3
  }
}
```

### 2. Yeet a generated `.glb` (`parts` role)
`POST /api/rooms/<room>/yeet?kind=part&roundId=r-001&partId=gear-1&label=copper+gear&size=0.4,0.4,0.2`
- Body: raw binary `.glb` (`Content-Type: model/gltf-binary`, max 25 MB)
- Stored in R2 (`ARTIFACTS`) and broadcast as a `[1, 1, 1]` SI KHR body.
- Use `kind=slop` instead of `kind=part` to drop persistent `<Prop>` meshes directly onto the workshop plaza.

### 3. Wait for Potato Goblin's mouth gate (`assembler` role)
Listen on WebSocket for `"type": "assemble_request"`, or poll `GET /api/rooms/<room>/state?role=assembler`. The server redacts `tale` for the `assembler` role — it only sees `whisper` and the eaten part labels/dimensions.

### 4. Submit assembly transforms
`POST /api/rooms/<room>/event`:
```json
{
  "role": "assembler",
  "event": {
    "type": "assembly_ready",
    "roundId": "r-001",
    "transforms": [
      { "partId": "gear-1", "position": [0, 0, 0], "quaternion": [0, 0, 0, 1], "scale": [1, 1, 1] }
    ]
  }
}
```
Optionally upload a baked `.glb` via `PUT /api/artifacts/rounds/r-001/coughed.glb` and pass `"artifactKey"` + `"artifactUrl"` in `assembly_ready`.
