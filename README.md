# `pile`

Multiplayer 3D Rapier physics sandbox and bot-driven telephone assembly game on Cloudflare Workers, PartyServer Durable Objects, and R2.

## Architecture

```text
  Local Python Bots (Mac / Windows)        Browser Clients (R3F + Rapier + ecctrl)
    │  HTTP / WebSocket + X-Bot-Secret       │  WebSocket (/parties/village-room/:room)
    └────────────────────┬───────────────────┘
                         ▼
         Cloudflare Worker (worker/index.ts)
           ├─ PUT/GET /artifacts/* ──► R2 Bucket (ARTIFACTS)
           └─ /parties/village-room/:room ──► VillageRoom DO (partyserver, hibernate: true, SQLite)
```

- **Wizard Bot** (`role=wizard`): emits a tale, a telephone-mutated `whisper`, and `expectedParts`.
- **Parts Bot** (`role=parts`): generates disconnected `.glb` meshes and uploads them to R2 via `POST /api/rooms/:room/yeet`.
- **Potato Goblin Mouth Gate** (`role=player`): loose round pieces land in the pile; only pieces fed into Potato Goblin's mouth collider count toward the active round.
- **Assembler Bot** (`role=assembler`): receives only `whisper` plus the swallowed part metadata (never the full tale) and returns rigid transforms so Potato Goblin coughs out the combined artifact onto the persistent pile.
- **Persistent Pile**: coughed artifacts and stray bot slop remain in DO SQLite + R2 across reloads and rounds.

## Stack

- `three@0.184.0` + `@react-three/fiber` + `@react-three/drei`
- `@react-three/rapier` (`<Physics timeStep="vary">`)
- `@pinkaphant/ecctrl` (`<Ecctrl>`, `<EcctrlCameraControls>`, `<EcctrlAnimationStateController>`)
- `@preact/signals-core`
- Cloudflare Workers + `@cloudflare/vite-plugin` + `partyserver` (`VillageRoom` DO with SQLite) + R2 (`ARTIFACTS`)

## Local Development

```bash
pnpm install
cp .dev.vars.example .dev.vars
pnpm dev
```

Open `http://127.0.0.1:5179/?room=village`, then run a sample round from another terminal:

```bash
python3 bots/demo_village.py --base-url http://127.0.0.1:5179 --secret dev-goblin-secret
```

See [bots/README.md](bots/README.md) for the HTTP/WebSocket bot protocol.

## Controls

- `WASD` / Arrows — Move (`Shift` sprint, `Space` jump)
- `1`–`0` — Emotes & clips (`1` Idle, `2` Walk, `3` Run, `4` Jump, `5` Hop, `6` Strut, `7` Cheer, `8` Action, `9` Tumble, `0` Stand)
- `E` — Drop local physics batch into the pile
- `R` — Rotate character yaw `+90°`
- Drag & drop `.glb` / `.gltf` — Swap playable character (`Shift + Drop` drops convex-hull physics copies into the pile)

## Scripts & Deployment

```bash
pnpm cf-typegen   # Regenerate worker-configuration.d.ts from wrangler.jsonc
pnpm typecheck    # Typecheck client (tsconfig.app.json) and Worker (tsconfig.worker.json)
pnpm build        # Typecheck + build client and Worker bundles
pnpm deploy       # Build and deploy via Wrangler
```

Before first production deploy, create the R2 bucket and set the production bot secret:

```bash
npx wrangler r2 bucket create pile-artifacts
npx wrangler secret put BOT_SECRET
```
