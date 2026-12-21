# `pile`

Zero-chrome 3D physics workshop and multiplayer "telephone game" vehicle compiler.

**Live:** `https://pile.optimuspi.workers.dev`

## How It Works (End-to-End)

```text
  Browser (/)                              Cloudflare Worker (worker/index.ts)
  ├─ Three.js + R3F + Rapier               ├─ /api/health
  ├─ Potato Goblin (mouth sensor)          ├─ /api/sculta/spec
  ├─ Sculta-Pipe WASM (/sculta.wasm)       ├─ /api/rooms/:room/sculta       ──► Sculta WASM → R2 (.glb)
  ├─ Chotu-TTS Web Worker (muted default)  ├─ /api/rooms/:room/sculta-seed  ──► built-in CAD recipes
  └─ PromptForgeBar (press /)              ├─ /api/rooms/:room/yeet         ──► raw .glb → R2
       │                                   ├─ /api/rooms/:room/event        ──► VillageRoom DO
       ▼                                   ├─ /api/rooms/:room/state        ──► role-filtered snapshot
  Optional Local M1 Bridge (:5180)         ├─ /artifacts/*                  ──► R2 bucket (ARTIFACTS)
  └─ bots/dust_m1_bridge.py                └─ /parties/village-room/:room   ──► PartyServer DO (SQLite)
     Sandflow/dust-research-v1-2b
     image/text → sand3d → .glb → /yeet
```

### The Round Loop ("Telephone Compiler")
1. **Start a round (`wizard_tale`):** Either press `G` (seeded `sand3d` round), `F` (live `Sculta-Pipe` WASM round), use the `/` prompt bar, or send a `wizard_tale` event from a bot. The full `tale` is stored; a shorter `whisper` is exposed to the assembler.
2. **Spawn parts (`part_yeeted`):** Each part compiles to a binary `.glb` (via Sculta WASM in ~15 ms, or Dust 2B locally), is stored in R2 (`ARTIFACTS`), and drops onto gold rings in front of Potato Goblin.
3. **Potato Goblin mouth gate (`goblin_eat`):** Walk Potato Goblin's mouth sensor through every part — or click **Assemble** in the bottom-left bar for 1-click eat (RSI helper).
4. **Driveable cough-out (`goblin_cough`):** Once every part is eaten, the assembler receives `assemble_request` (with `tale` **redacted** — it only sees `whisper` and part metadata). On `assembly_ready`, `src/khrPileCompiler.ts` merges the parts and auto-rigs the `.glb` via `@pinkaphant/kolmo/autorig` into a live 4-wheel driveable `<Vehicle>`. Press **`E`** near it to drive.

## Structured Prompting (`/` bar)

`worker/promptToSculta.ts` accepts freeform text, raw `Sculta-Pipe` code, **or** MangosteenTV-style structured briefs that return explicit `warnings[]` instead of silently guessing:

```text
@vehicle Rally Wagon | body=wide color=amber finish=metal nose=plow top=wing
@vehicle Brass Steam Kettle | body=boiler color=brass finish=metal nose=axle top=stack
@vehicle Lunar Drill Crawler | body=tank color=red finish=metal nose=drill top=turret
@vehicle Haunted Toaster Kart | body=tub color=white finish=metal nose=axle top=wing
@prop 20-tooth brass gear | color=brass finish=metal teeth=20
```

Valid keys:
- `body`: `standard` | `wide` | `truck` | `tank` | `boiler` | `tub`
- `nose`: `axle` | `drill` | `plow`
- `top`: `cage` | `wing` | `turret` | `stack` | `none`
- `finish`: `alloy` | `metal` | `matte`
- `color`: `red`, `blue`, `green`, `amber`, `brass`, `copper`, `violet`, `white`, `carbon`
- `teeth`: `6`–`48` (for `@prop` gears)

## Controls

- `W A S D` / Arrows — Walk / Drive (`Shift` sprint/boost, `Space` jump/brake)
- `E` — Enter / Exit coughed contraption or pickup truck
- `V` — Toggle TPS / FPS camera
- `LMB` — Fire `<Toolgun>` (`Tab` opens `<ToolgunStudio>`)
- `/` — Focus bottom-left **PromptForgeBar** (**Brief** presets, **Vehicle/Prop** toggle, **Sculta / Dust 2B** backend toggle with live health dot, **Code** editor, **Img** upload, **Build**, **Assemble**)
- `G` — Summon next seeded `sand3d` workshop round
- `F` — Compile & summon next live `Sculta-Pipe` WASM round
- `M` — Unmute / Mute **`Chotu-TTS`** (0.97 MB ONNX, **muted by default**)
- `R` — Rotate Potato Goblin yaw `+90°`
- `N` — Cycle skybox (`day` / `dusk` / `night`)
- `1`–`0` — Potato Goblin emotes
- `O` or Drag & Drop — Auto-rig `.glb`, compile `.sculta` in WASM, or send dropped images to local M1 `Dust 2B`

## Directory Map (What's Real vs Optional)

- `src/App.tsx` — Scene mount, workshop world, Potato Goblin, vehicles, glass panes, keyboard shortcuts
- `src/worldLayout.ts` — Road spline, heightfield terrain, `@khr3/c12` town, villager & prop spawns
- `src/khrPileCompiler.ts` — Loads KHR `.glb`s, merges coughed parts, auto-rigs into `<Vehicle>`
- `src/PromptForgeBar.tsx` — Bottom-left structured prompt bar + `Brief` + `Code` drawers + Dust 2B status
- `src/scultaBrowser.ts` — Browser WASM loader (`/sculta.wasm`), Worker `/sculta` client, Dust 2B bridge client
- `src/workshopVoices.ts`, `src/chotuTts.ts`, `src/chotu.worker.ts` — Local `Chotu-TTS` (0.97 MB ONNX, muted default)
- `src/pileWebMcp.ts` — `navigator.modelContext` / `window.pileMcp` tools
- `worker/index.ts` — Cloudflare Worker API routes, R2 artifact storage, PartyServer routing
- `worker/village-room.ts` — `VillageRoom` Durable Object (SQLite, `hibernate: true`)
- `worker/promptToSculta.ts` — Structured `@vehicle` / `@prop` brief parser & `Sculta-Pipe` generator
- `worker/scultaCompiler.ts` — Pure-Rust `sculta-3d` WASM compiler inside `workerd`
- `shared/protocol.ts` — WebSocket/HTTP message types shared between Worker and client
- `shared/scultaRecipes.ts` — Built-in multi-part CAD vehicle presets (`utility-tub-buggy`, `helical-drill-crawler`)
- `bots/` — Outbound Python helpers (`sculta_village.py`, `dust_m1_bridge.py`, `demo_village.py`)
- `comfyui-dust/` — **Separate cloned repo** (its own `.git/`); used by `dust_m1_bridge.py` for the `sand3d` sandbox executor
- `layer-switchboard/` — Standalone experimental PyTorch layer on/off & gain web UI (not imported by `pile`)

## Current Package Pins & Migration Note

Current working stack (zero peer warnings, `tsc` + `vite build` green):
- `@pinkaphant/ecctrl@2.0.4-beta.23` *(latest v2 beta)*
- `@pinkaphant/kolmo@0.25.10`
- `@khr3/core@0.3.3`
- `@khr3/c12@0.4.3`
- `@khr3/roads@0.1.4`
- `sculta-3d@0.4.7` *(GPL-3.0-or-later)*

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

Run a live `Sculta-Pipe` WASM round from Python (defaults to `http://127.0.0.1:8000`):

```bash
python3 bots/sculta_village.py --auto-eat
# or against production:
python3 bots/sculta_village.py --base-url https://pile.optimuspi.workers.dev --auto-eat
```

Run the optional local Apple Silicon M1 (`32 GB`) **`Sandflow/dust-research-v1-2b`** bridge on `127.0.0.1:5180`:

```bash
uv run --python 3.12 --with "transformers>=4.51.0" --with torch --with torchvision --with pillow --with accelerate bots/dust_m1_bridge.py --serve --pile-url https://pile.optimuspi.workers.dev
```

See [bots/README.md](bots/README.md) for the full HTTP/WebSocket API.
