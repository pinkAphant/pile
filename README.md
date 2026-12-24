# `pile`

[Play Pile!](https://pile.optimuspi.workers.dev/) · [Open the 3D workshop](https://pile.optimuspi.workers.dev/?workshop)

Pip, Bleep and Momo make wishes. Tap the speaker to hear them. Watch Bolt's
dotted line and tap the sky, click **Feed Goblin** or press **Space** to
spend a potato and drop the build. Keep 12 things on the island at once to win.
Potatoes are unlimited. Each browser saves its pile and best score locally.

Run `pnpm dev --host 127.0.0.1` to play locally and `node --test test/pile.test.mjs`
to exercise the physics and saves. The stacking game lives in `src/pile/`.
The wish list and collision sizes are in `wishes.ts`, with matching SVG art
in `Things.tsx` and optional Sound voice clips in `public/wishes/`.

## 3D physics workshop and multiplayer vehicle compiler

Use `?workshop` to enter the workshop. Existing links with a room query
also open the workshop.

## Pile, All the Way Down

Run `pnpm dev --host 127.0.0.1` and open [Route 106](http://127.0.0.1:8000/?pair=route106).
Use a different pair name for each game. Names accept 1–36 letters, digits, underscores or hyphens.
Use `?workshop` for the original workshop.

| Seat | Shared keyboard | What happens |
| --- | --- | --- |
| Outside pickup | WASD, H | Drive the sky. Corner to send the village cargo rolling. H gives the Turnip Wizard a prophecy and launches the cargo. |
| Engine village | Arrows, E, J | Walk as Potato Goblin. E boards the pickup. J kicks the outside truck forward and gives it three seconds of extra thrust. |
| Engine circuit | Arrows, Space | Drive the gold gates in order and return to the plaza to give the outside player 15 seconds of extra thrust. Space brakes. |

The two views have independent Rapier worlds. For separate keyboards, open the
[driver](http://127.0.0.1:8000/?pair=route106&seat=driver) and
[engine](http://127.0.0.1:8000/?pair=route106&seat=engine) URLs in separate windows.
Both use normal Pile movement keys and H sends the signal for the current seat.
Keep both windows visible so the browser runs both simulations.

The paired workshops keep their own inventories. A separate PartySocket carries
bounded acceleration and short events. No motion is stored. The village stops
applying motion after 450 ms without a sample. The link trusts the engine
client to report laps. Run `node --test test/insideOut.test.mjs` to check the
message directions, bounds and gate order.

## How It Works (End-to-End)

```text
  Browser (/?workshop)                     Cloudflare Worker (worker/index.ts)
  ├─ Three.js + R3F + Rapier               ├─ /api/health
  ├─ Potato Goblin (mouth sensor)          ├─ /api/rooms/:room/seed       ──► seeded workshop rounds
  ├─ Chotu-TTS Web Worker (muted default)  ├─ /api/rooms/:room/yeet       ──► raw .glb → R2
  └─ PromptForgeBar (press /)              ├─ /api/rooms/:room/event      ──► VillageRoom DO
       │                                   ├─ /api/rooms/:room/state      ──► role-filtered snapshot
       ▼                                   ├─ /artifacts/*                ──► R2 bucket (ARTIFACTS)
  Optional Local M1 Bridge (:5180)         └─ /parties/village-room/:room ──► PartyServer DO (SQLite)
  └─ bots/dust_m1_bridge.py
     Sandflow/dust-research-v1-2b
     image/text → sand3d → .glb → /yeet
```

### The Round Loop ("Telephone Compiler")
1. **Start a round (`wizard_tale`):** Either press `G` (seeded workshop round), use the `/` prompt bar (with local M1 Dust 2B running), or send a `wizard_tale` event from a bot. The full `tale` is stored; a shorter `whisper` is exposed to the assembler.
2. **Spawn parts (`part_yeeted`):** Each part compiles to a binary `.glb` (via local Dust 2B + `sand3d` or any external bot calling `/yeet`), is stored in R2 (`ARTIFACTS`), and drops onto gold rings in front of Potato Goblin.
3. **Potato Goblin mouth gate (`goblin_eat`):** Walk Potato Goblin's mouth sensor through every part — or click **Assemble** in the bottom-left bar for 1-click eat (RSI helper).
4. **Driveable cough-out (`goblin_cough`):** Once every part is eaten, the assembler receives `assemble_request` (with `tale` **redacted** — it only sees `whisper` and part metadata). On `assembly_ready`, `src/khrPileCompiler.ts` merges the parts and auto-rigs the `.glb` via `@pinkaphant/kolmo/autorig` into a live 4-wheel driveable `<Vehicle>`. Press **`E`** near it to drive.

## Controls

- `W A S D` / Arrows — Walk / Drive (`Shift` sprint/boost, `Space` jump/brake)
- `E` — Enter / Exit coughed contraption or pickup truck
- `V` — Toggle TPS / FPS camera
- `LMB` — Fire `<Toolgun>` (`Tab` opens `<ToolgunStudio>`)
- `/` — Focus bottom-left **PromptForgeBar** (local Dust 2B status dot, **Vehicle/Prop** toggle, **Img** upload, **Build**, **Assemble**)
- `G` — Summon next seeded workshop round
- `M` — Unmute / Mute **`Chotu-TTS`** (0.97 MB ONNX, **muted by default**)
- `R` — Rotate Potato Goblin yaw `+90°`
- `N` — Cycle skybox (`day` / `dusk` / `night`)
- `1`–`0` — Potato Goblin emotes
- `O` or Drag & Drop — Auto-rig `.glb` or send dropped images to local M1 `Dust 2B`

## Directory Map (What's Real vs Optional)

- `src/App.tsx` — Scene mount, workshop world, Potato Goblin, vehicles, glass panes, keyboard shortcuts
- `src/worldLayout.ts` — Road spline, heightfield terrain, `@khr3/c12` town, villager & prop spawns
- `src/khrPileCompiler.ts` — Loads KHR `.glb`s, merges coughed parts, auto-rigs into `<Vehicle>`
- `src/PromptForgeBar.tsx` — Bottom-left Dust 2B prompt bar + image upload + 1-click Assemble
- `src/dustBridge.ts` — Local M1 Dust 2B bridge client (`127.0.0.1:5180`)
- `src/workshopVoices.ts`, `src/chotuTts.ts`, `src/chotu.worker.ts` — Local `Chotu-TTS` (0.97 MB ONNX, muted default)
- `src/pileWebMcp.ts` — `navigator.modelContext` / `window.pileMcp` tools
- `worker/index.ts` — Cloudflare Worker API routes, Access JWT auth, rate limiting, R2 artifact storage, PartyServer routing
- `worker/village-room.ts` — `VillageRoom` Durable Object (SQLite, `hibernate: true`)
- `shared/protocol.ts` — WebSocket/HTTP message types shared between Worker and client
- `bots/` — Outbound Python helpers (`dust_m1_bridge.py`, `demo_village.py`, `make_sample_glb.py`)
- `comfyui-dust/` — **Separate cloned repo** (its own `.git/`); used by `dust_m1_bridge.py` for the `sand3d` sandbox executor
- `layer-switchboard/` — Standalone experimental PyTorch layer on/off & gain web UI (not imported by `pile`)

## Current Package Pins & Migration Note

Current working stack (zero peer warnings, `tsc` + `vite build` green):
- `@pinkaphant/ecctrl@2.0.4-beta.23` *(latest v2 beta)*
- `@pinkaphant/kolmo@0.25.10`
- `@khr3/core@0.3.3`
- `@khr3/c12@0.4.3`
- `@khr3/roads@0.1.4`

> **Note for next session:** `@khr3/*@0.18.0` and `@pinkaphant/kolmo@0.30.2` are a breaking API wave:
> - `GLASS_PANE`, `createPristineVehicleDamage`, `getGlassPaneState`, `ratchetGlassHit`, `rollDeterministicJunkWreck`, `VehicleDamageWords` moved from `@khr3/core` into `@pinkaphant/kolmo` (`./vehicle-damage`).
> - `makeTerrain` and `sampleRapierHeightfield` moved into `@khr3/world`.
> - `RoadRibbon`, `computeSplineSpawnPose`, `settlementShoulderWidth`, `planSettlement`, `frontage`, and `@pinkaphant/kolmo/autorig` (`ingestPlayableGlb`) were reorganized/removed and require a dedicated migration pass before bumping past `0.25.10` / `0.3.3`.

## Local Dev, Bots & Deploy

```bash
pnpm install
pnpm dev              # Vite dev server on http://127.0.0.1:8000
pnpm typecheck        # tsc -b --noEmit
pnpm build            # typecheck + Worker & client bundles
pnpm deploy           # build + wrangler deploy -> https://pile.optimuspi.workers.dev
```

Run the optional local Apple Silicon M1 (`32 GB`) **`Sandflow/dust-research-v1-2b`** bridge on `127.0.0.1:5180`:

```bash
uv run --python 3.12 --with "transformers>=4.51.0" --with torch --with torchvision --with pillow --with accelerate bots/dust_m1_bridge.py --serve --pile-url https://pile.optimuspi.workers.dev
```

See [bots/README.md](bots/README.md) for the full HTTP/WebSocket API.
