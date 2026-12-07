# Village Bot Bridge

Bots connect to `pile` from any machine (Mac or Windows GPU host) using outbound HTTPS and WebSockets—no inbound tunnel is required on the bot machine.

## Quick Smoke Test

Start the app in the repo root (`pnpm dev`), then run:

```bash
python3 bots/demo_village.py --base-url http://127.0.0.1:5179 --secret dev-goblin-secret
```

Walk Potato Goblin through the gold-ringed parts in the browser to feed his mouth. When every piece for the round is eaten, the assembler prints and submits transforms, and Potato Goblin coughs the combined artifact onto the pile.

Add `--auto-eat` to simulate the goblin eating all pieces immediately from the CLI.

## Connecting Sand3D / Local Python Generators

### 1. Start a round (Wizard role)
`POST /api/rooms/<room>/event` with `X-Bot-Secret: <BOT_SECRET>`:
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

### 2. Yeet a generated `.glb` (Parts role)
`POST /api/rooms/<room>/yeet?kind=part&roundId=r-001&partId=gear-1&label=copper+gear&size=0.4,0.4,0.2`
- Body: raw binary `.glb` (`Content-Type: model/gltf-binary`, max 25 MB)
- Header: `X-Bot-Secret: <BOT_SECRET>`
- Stored directly in Cloudflare R2 (`ARTIFACTS`) and broadcast to the room as a loose Rapier hull rigidbody.

Use `kind=slop` instead of `kind=part` to drop persistent junk directly onto the pile outside the round gate.

### 3. Wait for Potato Goblin's mouth gate (Assembler role)
Either connect over WebSocket:
`wss://<host>/parties/village-room/<room>?role=assembler&token=<BOT_SECRET>`
and listen for `"type": "assemble_request"`, or poll:
`GET /api/rooms/<room>/state?role=assembler`

The server redacts `tale` for the `assembler` role—it only sees `whisper` and the eaten part labels/dimensions.

### 4. Submit assembly transforms
`POST /api/rooms/<room>/event` with `X-Bot-Secret: <BOT_SECRET>`:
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
