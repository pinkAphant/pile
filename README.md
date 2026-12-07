# `pile`

Zero-chrome 3D physics workshop and bot-driven telephone vehicle compiler built on **`@pinkaphant/kolmo@0.24.2`**, **`@khr3/core@0.3.2`**, **`@khr3/roads`**, **`@khr3/c12@0.4.1`**, **`@pinkaphant/ecctrl@2.0.4-beta.14`**, **Koota ECS**, **Cloudflare Workers**, **PartyServer Durable Objects (`hibernate: true`, DO SQLite)**, and **Cloudflare R2**.

## How It Works

```text
  Sand3D / Python Bots (Mac / Windows)      Browser World (@pinkaphant/kolmo + @khr3/core)
    │  HTTP / WebSocket                       │  WebSocket (/parties/village-room/:room)
    └────────────────────┬────────────────────┘
                         ▼
         Cloudflare Worker (worker/index.ts)
           ├─ PUT/GET /artifacts/* ──► R2 Bucket (ARTIFACTS)
           └─ /parties/village-room/:room ──► VillageRoom DO (partyserver, hibernate: true, SQLite)
```

1. **Workshop World (`src/worldLayout.ts`, `src/App.tsx`):**
   - `@khr3/roads` closed-loop highway + sculpted heightfield terrain, `@khr3/c12` modular town with physical Rapier revolute-hinged doors, and Gerstner ocean `<Water>`.
   - Playable rigged **Potato Goblin** (`<Actor view="tps">` + `<EcctrlAnimationStateController>` + 10 animations + forward mouth intake sensor).
   - Rigged 73-bone workshop cast (`TurnipWizard`, `Teala`, `ScrapBlacksmith`), real `CubicWave` `sand3d` `KHR_physics_rigid_bodies` articulated props, `grove_pickup.glb` (`CLICK-CLACK` 3-stage doors + 20-byte `VehicleDamageTrait` dyadic $2^{-7}\mathbb{Z}^3$ crash crumple), crumpled `grove_sedan.glb` wreck (`rollDeterministicJunkWreck`), and `<Toolgun>` (`DecalRingMesh` BVH bullet decals + 2-stage laminated cobweb / Voronoi glass fracture).
2. **Potato Goblin Mouth Gate & Driveable Cough-Out (`src/khrPileCompiler.ts`, `worker/village-room.ts`):**
   - Every room starts seeded with a 3-part `CubicWave` `sand3d` round on gold rings in front of Potato Goblin (press `G` anytime for the next workshop recipe, or connect external `wizard` / `parts` / `assembler` bots).
   - Walking Potato Goblin's mouth collider through every round part triggers `assemble_request` (with `tale` redacted for `assembler`).
   - On `goblin_cough`, `@pinkaphant/kolmo/autorig` (`ingestPlayableGlb`) auto-rigs the coughed multi-part `.glb` into a live 4-wheel **`<Vehicle>`** (`EcctrlVehicle` + `ShapeCastWheel` + `Socket_DriverSeat` + 20-byte `VehicleDamageTrait`) right in front of Potato Goblin — press **`E`** to hop in and drive what he coughed out.

## Controls

- `W A S D` / Arrows — Walk / Drive (`Shift` sprint/boost, `Space` jump/brake)
- `E` — Enter / Exit coughed contraption or pickup truck
- `V` — Toggle TPS / FPS camera
- `LMB` — Fire `<Toolgun>` (BVH barycentric decals & 2-stage Voronoi glass shatter; `Tab` opens `<ToolgunStudio>` Asset Gate)
- `G` — Summon next seeded `sand3d` workshop round on the plaza
- `R` — Rotate Potato Goblin yaw `+90°`
- `N` — Cycle skybox (`day` / `dusk` / `night`)
- `1`–`0` — Potato Goblin emotes (`1` Idle, `2` Walk, `3` Run, `4` Jump, `5` Hop, `6` Strut, `7` Cheer, `8` Action, `9` Tumble, `0` Stand)
- `O` or Drag & Drop `.glb` — Auto-rig any `.glb` into a driveable `<Vehicle>`

## W3C WebMCP (`navigator.modelContext`)

`pile` registers both `@pinkaphant/kolmo`'s engine WebMCP tools (`window.kolmoMcp` + `navigator.modelContext`: `get_scene_state`, `spawn_vault_asset`, `spawn_gene_car`, `tune_curve_lut`, `evolve_generation`, `place_c12_module`, `export_replay_glb`) and `VillageRoom` telephone-compiler tools (`window.pileMcp` + `navigator.modelContext`: `pile_get_room_state`, `pile_summon_workshop_round`, `pile_feed_goblin_part`, `pile_trigger_emote`).

## Local Development & Bot Bridge

```bash
pnpm install
pnpm dev
```

Run an external 4-part CAD rover round against local dev or production:

```bash
python3 bots/demo_village.py --base-url https://pile.optimuspi.workers.dev
```

See [bots/README.md](bots/README.md) for the HTTP/WebSocket bot protocol.

## Build & Production Deploy

```bash
pnpm cf-typegen   # Regenerate worker-configuration.d.ts
pnpm typecheck    # Typecheck client and Worker
pnpm build        # Build client and Worker bundles
pnpm deploy       # Deploy to Cloudflare Workers + R2 + Durable Objects
```
