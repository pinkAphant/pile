import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import {
  CuboidCollider,
  RigidBody,
  type RapierRigidBody,
} from "@react-three/rapier";
import {
  cloneKhrBundle,
  disposeKhrBundle,
  rollDeterministicJunkWreck,
  type KhrAssetBundle,
} from "@khr3/core";
import {
  Actor,
  DamageDirty,
  Game,
  Prop,
  RoadRibbon,
  Settlement,
  Terrain,
  Toolgun,
  TransformTrait,
  Vehicle,
  VehicleDamageTrait,
  VehicleTelemetryTrait,
  VehicleTrait,
  VelocityTrait,
  Water,
  kolmoWorld,
  usePilotSession,
  useWorld,
  type EcctrlHandle,
} from "@pinkaphant/kolmo";
import { ECCTRL_EXCLUDE_RAY_USERDATA } from "@pinkaphant/kolmo/shatter";
import { EcctrlAnimationStateController } from "@pinkaphant/ecctrl";
import type { PersistentPileItem } from "../shared/protocol";
import { InsideOut } from "./InsideOut";
import { PotatoGoblin, SeatedPotatoDriver } from "./PotatoGoblin";
import { PromptForgeBar } from "./PromptForgeBar";
import { PileWebMcpRegistrar } from "./pileWebMcp";
import { Villager } from "./Villager";
import {
  compileCoughedContraption,
  loadPilePropBundle,
  type CompiledContraption,
} from "./khrPileCompiler";
import {
  connectVillageRoom,
  pair,
  requestNextWorkshopRound,
  sendGoblinEat,
} from "./roomClient";
import { sendImageToLocalDustBridge } from "./dustBridge";
import { activeRound, characterYawQuarterTurns, forcedEmote } from "./state";
import { workshopVoices } from "./workshopVoices";
import {
  PILE_TERRAIN_SEGMENTS,
  PILE_TERRAIN_SIZE_M,
  PILE_WATER_LEVEL_M,
  createPileWorldLayout,
  type GlassPaneSpawn,
  type PileWorldLayout,
} from "./worldLayout";

const _mouthPos = new THREE.Vector3();

// Pre-register Koota SoA stores before frame 1 so usePilotDriver never hits an uninitialized trait store while GLBs stream in
{
  const warm = kolmoWorld.spawn(TransformTrait, VelocityTrait, VehicleTelemetryTrait);
  warm.destroy();
}
const _mouthDir = new THREE.Vector3();

function BreakableGlassPane({ pane }: { readonly pane: GlassPaneSpawn }) {
  // Handled natively by @pinkaphant/kolmo <Toolgun mode="shatter"> via mesh name (`glass_*`) + transmission.
  return (
    <RigidBody
      type="fixed"
      colliders={false}
      position={pane.position}
      rotation={[0, pane.rotationY, 0]}
    >
      <CuboidCollider args={[pane.widthM * 0.5, pane.heightM * 0.5, 0.015]} />
      <mesh name={`glass_${pane.id}`} castShadow receiveShadow>
        <boxGeometry args={[pane.widthM, pane.heightM, 0.016, 2, 2, 1]} />
        <meshPhysicalMaterial
          color="#dbeafe"
          roughness={0.12}
          metalness={0.05}
          transmission={0.55}
          transparent
          opacity={0.78}
        />
      </mesh>
    </RigidBody>
  );
}

function RoundPartBody({
  item,
  partBodiesRef,
}: {
  readonly item: PersistentPileItem;
  readonly partBodiesRef: React.RefObject<Map<string, { roundId: string; partId: string; body: RapierRigidBody }>>;
}) {
  const rbRef = useRef<RapierRigidBody | null>(null);
  const [loaded, setLoaded] = useState<{
    readonly bundle: KhrAssetBundle;
    readonly halfExtents: [number, number, number];
    readonly center: [number, number, number];
    readonly ringY: number;
    readonly ringRadius: number;
  } | null>(null);

  useEffect(() => {
    const key = item.id;
    return () => {
      partBodiesRef.current.delete(key);
    };
  }, [item.id, partBodiesRef]);

  useEffect(() => {
    let cancelled = false;
    let instance: KhrAssetBundle | null = null;
    loadPilePropBundle(item.glbUrl, 0.72)
      .then((template) => {
        if (cancelled) return;
        instance = cloneKhrBundle(template);
        instance.scene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(instance.scene);
        const size = box.isEmpty()
          ? new THREE.Vector3(0.44, 0.44, 0.44)
          : box.getSize(new THREE.Vector3());
        const center = box.isEmpty()
          ? new THREE.Vector3(0, 0.22, 0)
          : box.getCenter(new THREE.Vector3());
        const minY = box.isEmpty() ? 0 : box.min.y;
        instance.scene.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });
        const hx = Math.max(0.08, size.x * 0.5);
        const hy = Math.max(0.08, size.y * 0.5);
        const hz = Math.max(0.08, size.z * 0.5);
        setLoaded({
          bundle: instance,
          halfExtents: [hx, hy, hz],
          center: [center.x, center.y, center.z],
          ringY: minY + 0.012,
          ringRadius: Math.max(0.32, Math.hypot(hx, hz) * 1.12),
        });
      })
      .catch((err) => {
        console.warn("Failed to load round part GLB:", item.glbUrl, err);
      });

    return () => {
      cancelled = true;
      if (instance) {
        disposeKhrBundle(instance);
      }
    };
  }, [item.glbUrl]);

  if (!loaded) return null;

  return (
    <RigidBody
      ref={(body) => {
        rbRef.current = body;
        if (body && item.roundId && item.partId) {
          partBodiesRef.current.set(item.id, {
            roundId: item.roundId,
            partId: item.partId,
            body,
          });
        } else {
          partBodiesRef.current.delete(item.id);
        }
      }}
      type="dynamic"
      colliders={false}
      position={item.position}
      rotation={item.rotation}
      mass={2.2}
      friction={0.78}
      restitution={0.12}
      userData={ECCTRL_EXCLUDE_RAY_USERDATA}
    >
      <CuboidCollider
        args={loaded.halfExtents}
        position={loaded.center}
        friction={0.78}
        restitution={0.12}
      />
      <primitive object={loaded.bundle.scene} dispose={null} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[loaded.center[0], loaded.ringY, loaded.center[2]]}>
        <ringGeometry args={[loaded.ringRadius * 0.82, loaded.ringRadius, 24]} />
        <meshBasicMaterial color="#e0b24b" side={THREE.DoubleSide} />
      </mesh>
    </RigidBody>
  );
}

function SlopPropBody({ item }: { readonly item: PersistentPileItem }) {
  const [bundle, setBundle] = useState<KhrAssetBundle | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadPilePropBundle(item.glbUrl, 0.85 * (item.scale || 1))
      .then((b) => {
        if (!cancelled) setBundle(b);
      })
      .catch((err) => {
        console.warn("Failed to load slop prop GLB:", item.glbUrl, err);
      });
    return () => {
      cancelled = true;
    };
  }, [item.glbUrl, item.scale]);

  if (!bundle) return null;

  return (
    <Prop
      id={item.id}
      bundle={bundle}
      position={item.position}
      rotation={item.rotation}
    />
  );
}

function CoughedContraptionBody({ item }: { readonly item: PersistentPileItem }) {
  const [compiled, setCompiled] = useState<CompiledContraption | null>(null);

  useEffect(() => {
    let cancelled = false;
    compileCoughedContraption(item)
      .then((res) => {
        if (!cancelled) setCompiled(res);
      })
      .catch((err) => {
        console.warn("Failed to compile coughed contraption:", item.id, err);
      });
    return () => {
      cancelled = true;
    };
  }, [item]);

  if (!compiled) return null;

  if (compiled.kind === "vehicle") {
    return (
      <Vehicle
        id={item.id}
        label={item.label || "Goblin Contraption"}
        bundle={compiled.bundle}
        position={item.position}
        rotation={item.rotation}
        buoyant
      />
    );
  }

  return (
    <Prop
      id={item.id}
      bundle={compiled.bundle}
      position={item.position}
      rotation={item.rotation}
      buoyant
    />
  );
}

function WorkshopScene({
  layout,
  roomItems,
  actorRef,
  mouthAnchorRef,
}: {
  readonly layout: PileWorldLayout;
  readonly roomItems: readonly PersistentPileItem[];
  readonly actorRef: React.RefObject<EcctrlHandle | null>;
  readonly mouthAnchorRef: React.RefObject<THREE.Group | null>;
}) {
  const world = useWorld();
  const session = usePilotSession();
  const wreckInitializedRef = useRef(false);
  const partBodiesRef = useRef(
    new Map<string, { roundId: string; partId: string; body: RapierRigidBody }>(),
  );

  useFrame(() => {
    if (!wreckInitializedRef.current) {
      for (const ent of world.query(VehicleTrait)) {
        if (ent.get(VehicleTrait)?.id === "workshop-wreck" && ent.isAlive()) {
          wreckInitializedRef.current = true;
          ent.set(VehicleDamageTrait, rollDeterministicJunkWreck(42069));
          if (!ent.has(DamageDirty)) ent.add(DamageDirty);
          break;
        }
      }
    }

    // Pure distance mouth intake check in useFrame — zero extra colliders on Ecctrl's capsule RigidBody
    const actor = actorRef.current;
    const round = activeRound.value;
    if (actor && round && session.mode === "foot" && partBodiesRef.current.size > 0) {
      const mx = actor.currPos.x + actor.bodyZAxis.x * 0.26;
      const my = actor.currPos.y - 0.35;
      const mz = actor.currPos.z + actor.bodyZAxis.z * 0.26;
      for (const entry of partBodiesRef.current.values()) {
        if (entry.roundId !== round.id) continue;
        try {
          const t = entry.body.translation();
          const dx = t.x - mx;
          const dy = t.y - my;
          const dz = t.z - mz;
          if (dx * dx + dy * dy + dz * dz <= 0.96 * 0.96) {
            sendGoblinEat(round.id, entry.partId);
          }
        } catch {
          // Body already removed on eat frame
        }
      }
    }
  });

  return (
    <>
      <Terrain
        heights={layout.heights}
        segments={PILE_TERRAIN_SEGMENTS}
        size={[PILE_TERRAIN_SIZE_M, PILE_TERRAIN_SIZE_M]}
      />
      <RoadRibbon road={layout.road} />
      {pair && <InsideOut pair={pair} layout={layout} parts={partBodiesRef} />}
      <Settlement batches={layout.batches} />
      <Water level={PILE_WATER_LEVEL_M} />

      <EcctrlAnimationStateController ecctrl={actorRef} />
      <Actor ref={actorRef} position={layout.playerPos} view="tps">
        <PotatoGoblin mouthAnchorRef={mouthAnchorRef} />
      </Actor>
      <SeatedPotatoDriver />

      <Vehicle
        id="workshop-pickup"
        label="Workshop Pickup"
        src="/models/grove_pickup.glb"
        defaultPiloted={pair?.seat === "driver"}
        position={layout.pickupPose.position}
        quaternion={layout.pickupPose.quaternion}
        buoyant
      />
      <Vehicle
        id="workshop-wreck"
        label="Salvage Sedan"
        src="/models/grove_sedan.glb"
        position={layout.wreckPose.position}
        quaternion={layout.wreckPose.quaternion}
      />

      {layout.villagers.map((v) => (
        <Villager key={v.id} villager={v} />
      ))}

      {layout.workshopProps.map((p) => (
        <Prop
          key={p.id}
          id={p.id}
          src={p.src}
          position={p.position}
          rotation={[0, p.rotationY, 0]}
        />
      ))}

      {layout.glassPanes.map((pane) => (
        <BreakableGlassPane key={pane.id} pane={pane} />
      ))}

      {roomItems.map((item) => {
        if (item.kind === "part") {
          return <RoundPartBody key={item.id} item={item} partBodiesRef={partBodiesRef} />;
        }
        if (item.kind === "artifact") {
          return <CoughedContraptionBody key={item.id} item={item} />;
        }
        return <SlopPropBody key={item.id} item={item} />;
      })}

      <Toolgun actorRef={actorRef} defaultMode="decal" />
    </>
  );
}

export default function App() {
  const layout = useMemo(() => createPileWorldLayout(73), []);
  const actorRef = useRef<EcctrlHandle | null>(null);
  const mouthAnchorRef = useRef<THREE.Group | null>(null);
  const coughTimerRef = useRef<number | null>(null);
  const [roomItems, setRoomItems] = useState<PersistentPileItem[]>([]);

  useEffect(() => {
    const disconnect = connectVillageRoom({
      onSnapshot: (msg) => {
        setRoomItems(msg.pile);
      },
      onRoundStarted: (msg) => {
        setRoomItems((prev) => prev.filter((item) => item.kind !== "part"));
        workshopVoices.speak("turnip-wizard", msg.round.whisper, { interrupt: true });
      },
      onPartDropped: (msg) => {
        setRoomItems((prev) => {
          const rest = prev.filter((i) => i.id !== msg.pileItem.id);
          return [...rest, msg.pileItem];
        });
      },
      onSlopDropped: (msg) => {
        setRoomItems((prev) => {
          if (prev.some((i) => i.id === msg.pileItem.id)) return prev;
          return [...prev, msg.pileItem];
        });
      },
      onPartEaten: (msg) => {
        const targetId = `part:${msg.roundId}:${msg.partId}`;
        setRoomItems((prev) => prev.filter((item) => item.id !== targetId));
        if (forcedEmote.value !== "Action") {
          forcedEmote.value = "Hop";
          if (coughTimerRef.current !== null) {
            window.clearTimeout(coughTimerRef.current);
          }
          coughTimerRef.current = window.setTimeout(() => {
            if (forcedEmote.value === "Hop") {
              forcedEmote.value = null;
            }
          }, 480);
        }
      },
      onGoblinCough: (msg) => {
        const c = actorRef.current;
        const anchor = mouthAnchorRef.current;
        let spawnPos: [number, number, number] = msg.pileItem.position;
        let spawnRot: [number, number, number] = msg.pileItem.rotation;

        if (anchor) {
          anchor.getWorldPosition(_mouthPos);
          anchor.getWorldDirection(_mouthDir);
          _mouthDir.y = 0;
          if (_mouthDir.lengthSq() < 1e-5) _mouthDir.set(0, 0, 1);
          else _mouthDir.normalize();
          const sx = _mouthPos.x + _mouthDir.x * 2.6;
          const sz = _mouthPos.z + _mouthDir.z * 2.6;
          spawnPos = [sx, Math.max(layout.groundY(sx, sz) + 0.65, _mouthPos.y + 0.25), sz];
          spawnRot = [0, Math.atan2(_mouthDir.x, _mouthDir.z), 0];
        } else if (c) {
          const sx = c.currPos.x;
          const sz = c.currPos.z + 2.6;
          spawnPos = [sx, Math.max(layout.groundY(sx, sz) + 0.65, c.currPos.y + 0.25), sz];
        }

        const coughedItem: PersistentPileItem = {
          ...msg.pileItem,
          position: spawnPos,
          rotation: spawnRot,
        };

        setRoomItems((prev) => [
          ...prev.filter((i) => i.id !== coughedItem.id && i.roundId !== msg.round.id),
          coughedItem,
        ]);

        forcedEmote.value = "Action";
        if (coughTimerRef.current !== null) {
          window.clearTimeout(coughTimerRef.current);
        }
        coughTimerRef.current = window.setTimeout(() => {
          if (forcedEmote.value === "Action") {
            forcedEmote.value = null;
          }
        }, 1150);
      },
    });

    return () => {
      disconnect();
      if (coughTimerRef.current !== null) {
        window.clearTimeout(coughTimerRef.current);
      }
    };
  }, [layout]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (e.code === "KeyG") {
        void requestNextWorkshopRound();
      } else if (e.code === "KeyM") {
        workshopVoices.toggleMute();
      } else if (e.code === "KeyR") {
        characterYawQuarterTurns.value = (characterYawQuarterTurns.value + 1) % 4;
      }
    };

    const handleIncomingFiles = async (files: FileList | File[]) => {
      for (const file of Array.from(files)) {
        if (file.type.startsWith("image/")) {
          sendImageToLocalDustBridge(file, "round").catch((err) => {
            console.warn("[Dust M1 Bridge]", err);
          });
        }
      }
    };

    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes("Files")) {
        e.preventDefault();
      }
    };

    const onDrop = (e: DragEvent) => {
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      const hasImages = Array.from(files).some((f) => f.type.startsWith("image/"));
      if (!hasImages) return; // let <Game dropSpawn> handle .glb drops natively
      e.preventDefault();
      e.stopPropagation();
      void handleIncomingFiles(files);
    };

    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      const files = e.clipboardData?.files;
      if (files && files.length > 0) {
        void handleIncomingFiles(files);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop, { capture: true });
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop, { capture: true });
      window.removeEventListener("paste", onPaste);
    };
  }, []);

  return (
    <div className="stage-shell">
      <Game skybox="day" dropSpawn={true} webMcp={true}>
        <PileWebMcpRegistrar />
        <WorkshopScene
          layout={layout}
          roomItems={roomItems}
          actorRef={actorRef}
          mouthAnchorRef={mouthAnchorRef}
        />
      </Game>
      {!(pair && window.self !== window.top) && <PromptForgeBar />}
    </div>
  );
}
