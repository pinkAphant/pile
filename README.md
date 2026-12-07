# `pile`

Minimal 3D character + Rapier physics testbed featuring **Potato Goblin** (`20k` tris, 54-bone humanoid rig with `LeftEye` / `RightEye` + 10 in-place locomotion & emote clips in `.glb` and `VRM 1.0` `.vrm`).

## Stack

- `three@0.184.0` + `@react-three/fiber` + `@react-three/drei`
- `@react-three/rapier` (`<Physics timeStep="vary">`)
- `@pinkaphant/ecctrl` (`<Ecctrl>`, `<EcctrlCameraControls>`, `<EcctrlAnimationStateController>`)
- `@preact/signals-core`
- `vite@8` + `typescript`

## Controls

- `WASD` / Arrows — Move (`Shift` sprint, `Space` jump)
- `1`–`0` — Emotes & clips (`1` Idle, `2` Walk, `3` Run, `4` Jump, `5` Hop, `6` Strut, `7` Cheer, `8` Action, `9` Tumble, `0` Stand)
- `E` — Drop physics batch into the pile
- `R` — Rotate character yaw `+90°`
- Drag & drop `.glb` / `.gltf` — Swap playable character (`Shift + Drop` drops convex-hull physics copies into the pile)

## Run

```bash
pnpm install
pnpm dev
```
