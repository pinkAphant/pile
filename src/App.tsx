import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
} from "react";
import * as THREE from "three";
import { Canvas, useFrame } from "@react-three/fiber";
import { KeyboardControls, useKeyboardControls } from "@react-three/drei";
import {
  BallCollider,
  Physics,
  type IntersectionEnterPayload,
} from "@react-three/rapier";
import {
  Ecctrl,
  EcctrlAnimationStateController,
  type EcctrlHandle,
} from "@pinkaphant/ecctrl";
import {
  EcctrlCameraControls,
  type EcctrlCameraControlsHandle,
} from "@pinkaphant/ecctrl/camera";
import { PotatoGoblin } from "./PotatoGoblin";
import { JunkPile, WorkshopArena } from "./JunkPile";
import { Hud } from "./Hud";
import { connectVillageRoom, sendGoblinEat } from "./roomClient";
import {
  activeRound,
  characterGlbUrl,
  characterYawQuarterTurns,
  createPileBatch,
  forcedEmote,
  fromPersistentPileItem,
  pileCount,
  type PileBody,
} from "./state";

type ControlKey =
  | "forward"
  | "backward"
  | "leftward"
  | "rightward"
  | "run"
  | "jump";

const KEYBOARD_MAP = [
  { name: "forward", keys: ["KeyW", "ArrowUp"] },
  { name: "backward", keys: ["KeyS", "ArrowDown"] },
  { name: "leftward", keys: ["KeyA", "ArrowLeft"] },
  { name: "rightward", keys: ["KeyD", "ArrowRight"] },
  { name: "run", keys: ["ShiftLeft", "ShiftRight"] },
  { name: "jump", keys: ["Space"] },
];

const _cameraTarget = new THREE.Vector3();
const _upY = new THREE.Vector3(0, 1, 0);
const _mouthPos = new THREE.Vector3();
const _mouthDir = new THREE.Vector3();

function Scene({
  items,
  ecctrlRef,
  mouthAnchorRef,
}: {
  items: PileBody[];
  ecctrlRef: React.RefObject<EcctrlHandle | null>;
  mouthAnchorRef: React.RefObject<THREE.Group | null>;
}) {
  const [, getKeys] = useKeyboardControls<ControlKey>();
  const cameraControlsRef = useRef<EcctrlCameraControlsHandle>(null);

  useFrame(() => {
    const c = ecctrlRef.current;
    const cam = cameraControlsRef.current;
    const keys = getKeys();

    if (c?.body) {
      c.setMovement({
        forward: keys.forward,
        backward: keys.backward,
        leftward: keys.leftward,
        rightward: keys.rightward,
        run: keys.run,
        jump: keys.jump,
      });
      _cameraTarget.set(c.currPos.x, c.currPos.y + 0.35, c.currPos.z);
      if (cam) {
        cam.moveTo(_cameraTarget.x, _cameraTarget.y, _cameraTarget.z, true);
        cam.setUp(_upY);
      }

      if (c.currPos.y < -12) {
        c.body.setTranslation({ x: 0, y: 2.0, z: -2.0 }, true);
        c.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      }
    }
  });

  const handleMouthEnter = useCallback((payload: IntersectionEnterPayload) => {
    const data = payload.other.rigidBodyObject?.userData as
      | { kind?: string; roundId?: string; partId?: string }
      | undefined;
    if (!data || data.kind !== "round-part") return;
    const currentRound = activeRound.value;
    if (!currentRound || data.roundId !== currentRound.id || !data.partId) return;
    sendGoblinEat(currentRound.id, data.partId);
  }, []);

  return (
    <>
      <color attach="background" args={["#151714"]} />
      <fog attach="fog" args={["#151714", 28, 72]} />

      <ambientLight intensity={0.55} color="#fff6e5" />
      <hemisphereLight args={["#f5e8cf", "#22261e", 0.8]} />
      <directionalLight
        castShadow
        position={[14, 24, 12]}
        intensity={2.2}
        color="#fff2d6"
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0002}
      >
        <orthographicCamera
          attach="shadow-camera"
          args={[-22, 22, 22, -22, 1, 70]}
        />
      </directionalLight>

      <EcctrlCameraControls
        ref={cameraControlsRef}
        makeDefault
        minPolarAngle={0.15}
        maxPolarAngle={Math.PI * 0.48}
        minDistance={2.0}
        maxDistance={24}
        smoothTime={0.09}
      />

      <Physics timeStep="vary" gravity={[0, -9.81, 0]}>
        <WorkshopArena />
        <JunkPile items={items} />

        <EcctrlAnimationStateController ecctrl={ecctrlRef} />
        <Ecctrl
          ref={ecctrlRef}
          position={[0, 1.6, -2.4]}
          capsuleHalfHeight={0.3}
          capsuleRadius={0.3}
          floatHeight={0.3}
          density={200}
          springK={6400}
          dampingC={860}
          autoBalanceSpringK={50}
          autoBalanceDampingC={3}
          autoBalanceSpringOnY={8}
          autoBalanceDampingOnY={0.76}
          maxWalkVel={2.4}
          maxRunVel={6.4}
          jumpVel={6.5}
          enableToggleRun={false}
        >
          <BallCollider
            sensor
            args={[0.7]}
            position={[0, 0.05, 0]}
            onIntersectionEnter={handleMouthEnter}
          />
          <PotatoGoblin mouthAnchorRef={mouthAnchorRef} />
        </Ecctrl>
      </Physics>
    </>
  );
}

export default function App() {
  const ecctrlRef = useRef<EcctrlHandle | null>(null);
  const mouthAnchorRef = useRef<THREE.Group | null>(null);
  const coughTimerRef = useRef<number | null>(null);

  const [items, setItems] = useState<PileBody[]>(() =>
    createPileBatch(12, [0, 2.4, 3.0])
  );
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    pileCount.value = items.length;
  }, [items]);

  useEffect(() => {
    const disconnect = connectVillageRoom({
      onSnapshot: (msg) => {
        const persisted = msg.pile.map((item) => fromPersistentPileItem(item));
        setItems((prev) => {
          const localOnly = prev.filter((item) => item.kind === "local");
          if (persisted.length > 0) {
            return [...localOnly, ...persisted];
          }
          return localOnly.length > 0 ? localOnly : createPileBatch(12, [0, 2.4, 3.0]);
        });
      },
      onRoundStarted: () => {
        setItems((prev) => prev.filter((item) => item.kind !== "part"));
      },
      onPartDropped: (msg) => {
        const body = fromPersistentPileItem(msg.pileItem);
        setItems((prev) => {
          if (prev.some((i) => i.id === body.id)) return prev;
          return [...prev, body];
        });
      },
      onSlopDropped: (msg) => {
        const body = fromPersistentPileItem(msg.pileItem);
        setItems((prev) => {
          if (prev.some((i) => i.id === body.id)) return prev;
          return [...prev, body];
        });
      },
      onPartEaten: (msg) => {
        const targetId = `part:${msg.roundId}:${msg.partId}`;
        setItems((prev) => prev.filter((item) => item.id !== targetId));
      },
      onGoblinCough: (msg) => {
        const c = ecctrlRef.current;
        const anchor = mouthAnchorRef.current;
        let spawnPos: [number, number, number] = msg.pileItem.position;
        let linvel: [number, number, number] = [0.6, 3.0, 2.8];

        if (anchor) {
          anchor.getWorldPosition(_mouthPos);
          anchor.getWorldDirection(_mouthDir);
          spawnPos = [
            _mouthPos.x + _mouthDir.x * 0.45,
            Math.max(0.8, _mouthPos.y + 0.25),
            _mouthPos.z + _mouthDir.z * 0.45,
          ];
          linvel = [_mouthDir.x * 3.4, 3.1, _mouthDir.z * 3.4];
        } else if (c) {
          spawnPos = [c.currPos.x, Math.max(0.9, c.currPos.y + 0.35), c.currPos.z + 0.75];
          linvel = [0.4, 3.1, 3.2];
        }

        const coughedBody = fromPersistentPileItem(msg.pileItem, {
          position: spawnPos,
          initialLinvel: linvel,
          initialAngvel: [2.4, 3.6, -1.8],
        });

        setItems((prev) => [
          ...prev.filter((i) => i.id !== coughedBody.id && i.roundId !== msg.round.id),
          coughedBody,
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
  }, []);

  const spawnBatch = useCallback((glbUrl?: string) => {
    const pos = ecctrlRef.current?.currPos;
    const origin: [number, number, number] = pos
      ? [pos.x, Math.max(3.2, pos.y + 3.0), pos.z + 2.0]
      : [0, 3.6, 3.0];
    setItems((prev) => [...prev, ...createPileBatch(glbUrl ? 6 : 12, origin, glbUrl)]);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === "KeyE") {
        spawnBatch();
      } else if (e.code === "KeyR") {
        characterYawQuarterTurns.value = (characterYawQuarterTurns.value + 1) % 4;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [spawnBatch]);

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!dragging) setDragging(true);
  };

  const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget === e.target) setDragging(false);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files).filter((f) =>
      /\.(glb|gltf)$/i.test(f.name)
    );
    if (files.length === 0) return;
    const asPile = e.shiftKey;
    for (const file of files) {
      const url = URL.createObjectURL(file);
      if (asPile) {
        spawnBatch(url);
      } else {
        characterGlbUrl.value = url;
      }
    }
  };

  return (
    <div
      className={dragging ? "stage-shell is-dragging" : "stage-shell"}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <Canvas
        shadows={{ type: THREE.PCFShadowMap }}
        dpr={[1, 2]}
        camera={{ fov: 48, near: 0.1, far: 250, position: [0, 3.0, -7.0] }}
      >
        <Suspense fallback={null}>
          <KeyboardControls map={KEYBOARD_MAP}>
            <Scene
              items={items}
              ecctrlRef={ecctrlRef}
              mouthAnchorRef={mouthAnchorRef}
            />
          </KeyboardControls>
        </Suspense>
      </Canvas>
      <Hud />
    </div>
  );
}
