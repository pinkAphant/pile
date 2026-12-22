import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { attachStandardGltfDecoders } from "@khr3/core";
import {
  useEcctrlAnimationStore,
  type EcctrlAnimationState,
} from "@pinkaphant/ecctrl";
import {
  ACTOR_GROUND_CLEARANCE,
  ActorTrait,
  PilotLink,
  VehicleTrait,
  usePilotSession,
  useWorld,
} from "@pinkaphant/kolmo";
import { characterGlbUrl, characterYawQuarterTurns, forcedEmote } from "./state";

const GROUND_Y = -ACTOR_GROUND_CLEARANCE;
const TARGET_HEIGHT_M = 1.2;
const DEFAULT_GOBLIN_URL = "/potato-goblin.glb";

const DIGIT_EMOTE_CLIPS: Record<string, string> = {
  Digit1: "Idle",
  Digit2: "Walk",
  Digit3: "Run",
  Digit4: "Jump",
  Digit5: "Hop",
  Digit6: "Strut",
  Digit7: "Cheer",
  Digit8: "Action",
  Digit9: "Tumble",
  Digit0: "Stand",
};

let sharedLoader: GLTFLoader | null = null;
function getGltfLoader(): GLTFLoader {
  if (!sharedLoader) {
    sharedLoader = new GLTFLoader();
    attachStandardGltfDecoders(sharedLoader);
  }
  return sharedLoader;
}

interface LoadedCharacter {
  root: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  actions: Map<string, THREE.AnimationAction>;
  fallbackClip: string | null;
  bones: GoblinDriverBones;
}

function resolveClipName(
  state: EcctrlAnimationState,
  actions: Map<string, THREE.AnimationAction>,
  fallback: string | null,
): string | null {
  const pick = (...candidates: string[]) => {
    for (const c of candidates) {
      if (actions.has(c)) return c;
    }
    return fallback;
  };

  switch (state) {
    case "WALK":
      return pick("Walk", "Strut", "Run");
    case "RUN":
      return pick("Run", "Walk");
    case "JUMP_START":
    case "JUMP_IDLE":
    case "JUMP_FALL":
      return pick("Jump", "Hop", "Run");
    case "JUMP_LAND":
      return pick("Hop", "Idle");
    case "IDLE":
    default:
      return pick("Idle", "Stand");
  }
}

const _seatLocal = new THREE.Vector3();
const _ikP1 = new THREE.Vector3();
const _ikP2 = new THREE.Vector3();
const _ikP3 = new THREE.Vector3();
const _ikTargetW = new THREE.Vector3();
const _ikPoleW = new THREE.Vector3();
const _ikVrt = new THREE.Vector3();
const _ikDirT = new THREE.Vector3();
const _ikPole = new THREE.Vector3();
const _ikDesMid = new THREE.Vector3();
const _ikCurMid = new THREE.Vector3();
const _ikCurEnd = new THREE.Vector3();
const _ikDesEnd = new THREE.Vector3();
const _ikDq = new THREE.Quaternion();
const _ikPw = new THREE.Quaternion();
const _ikWq = new THREE.Quaternion();

function solve2BoneWorld(
  rootB: THREE.Bone | undefined,
  midB: THREE.Bone | undefined,
  endB: THREE.Bone | undefined,
  targetW: THREE.Vector3,
  poleW: THREE.Vector3,
): void {
  if (!rootB || !midB || !endB) return;
  rootB.updateWorldMatrix(true, true);
  rootB.getWorldPosition(_ikP1);
  midB.getWorldPosition(_ikP2);
  endB.getWorldPosition(_ikP3);
  const l1 = _ikP2.distanceTo(_ikP1);
  const l2 = _ikP3.distanceTo(_ikP2);
  if (l1 < 1e-4 || l2 < 1e-4) return;
  _ikVrt.subVectors(targetW, _ikP1);
  const rawD = _ikVrt.length();
  if (rawD < 1e-4) return;
  const d = THREE.MathUtils.clamp(rawD, Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.995);
  _ikDirT.copy(_ikVrt).divideScalar(rawD);
  const alpha = Math.acos(THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
  _ikPole.subVectors(poleW, _ikP1).addScaledVector(_ikDirT, -_ikPole.subVectors(poleW, _ikP1).dot(_ikDirT));
  if (_ikPole.lengthSq() < 1e-6) _ikPole.set(0, 1, 0);
  _ikPole.normalize();
  _ikDesMid.copy(_ikDirT).multiplyScalar(Math.cos(alpha)).addScaledVector(_ikPole, Math.sin(alpha)).normalize();
  _ikCurMid.subVectors(_ikP2, _ikP1).divideScalar(l1);
  _ikDq.setFromUnitVectors(_ikCurMid, _ikDesMid);
  if (rootB.parent) rootB.parent.getWorldQuaternion(_ikPw).invert();
  else _ikPw.identity();
  rootB.getWorldQuaternion(_ikWq);
  rootB.quaternion.copy(_ikDq.multiply(_ikWq).premultiply(_ikPw)).normalize();
  rootB.updateMatrixWorld(true);

  midB.getWorldPosition(_ikP2);
  endB.getWorldPosition(_ikP3);
  _ikCurEnd.subVectors(_ikP3, _ikP2).normalize();
  _ikDesEnd.subVectors(targetW, _ikP2).normalize();
  _ikDq.setFromUnitVectors(_ikCurEnd, _ikDesEnd);
  if (midB.parent) midB.parent.getWorldQuaternion(_ikPw).invert();
  else _ikPw.identity();
  midB.getWorldQuaternion(_ikWq);
  midB.quaternion.copy(_ikDq.multiply(_ikWq).premultiply(_ikPw)).normalize();
  midB.updateMatrixWorld(true);
}

interface GoblinDriverBones {
  lUpArm?: THREE.Bone;
  lForeArm?: THREE.Bone;
  lHand?: THREE.Bone;
  rUpArm?: THREE.Bone;
  rForeArm?: THREE.Bone;
  rHand?: THREE.Bone;
  lUpLeg?: THREE.Bone;
  lLeg?: THREE.Bone;
  lFoot?: THREE.Bone;
  rUpLeg?: THREE.Bone;
  rLeg?: THREE.Bone;
  rFoot?: THREE.Bone;
}

export function PotatoGoblin({
  mouthAnchorRef,
  seated = false,
  steerRef,
}: {
  mouthAnchorRef?: React.RefObject<THREE.Group | null>;
  seated?: boolean;
  steerRef?: React.RefObject<number>;
}) {
  const session = usePilotSession();
  const [glbUrl, setGlbUrl] = useState<string>(
    characterGlbUrl.value ?? DEFAULT_GOBLIN_URL,
  );
  const [yawTurns, setYawTurns] = useState<number>(characterYawQuarterTurns.value);
  const [loaded, setLoaded] = useState<LoadedCharacter | null>(null);
  const [emoteOverride, setEmoteOverride] = useState<string | null>(forcedEmote.value);

  const animState = useEcctrlAnimationStore((s) => s.animationState);
  const activeActionRef = useRef<THREE.AnimationAction | null>(null);

  useEffect(() => {
    const unsubUrl = characterGlbUrl.subscribe((next) => {
      setGlbUrl(next ?? DEFAULT_GOBLIN_URL);
    });
    const unsubYaw = characterYawQuarterTurns.subscribe(setYawTurns);
    const unsubEmote = forcedEmote.subscribe(setEmoteOverride);
    return () => {
      unsubUrl();
      unsubYaw();
      unsubEmote();
    };
  }, []);

  useEffect(() => {
    if (animState !== "IDLE" && emoteOverride) {
      setEmoteOverride(null);
      if (forcedEmote.value) forcedEmote.value = null;
    }
  }, [animState, emoteOverride]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || seated || session.mode !== "foot") return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      const clip = DIGIT_EMOTE_CLIPS[e.code];
      if (clip) {
        forcedEmote.value = null;
        setEmoteOverride(clip);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [seated, session.mode]);

  useEffect(() => {
    let cancelled = false;
    let instance: LoadedCharacter | null = null;
    activeActionRef.current = null;

    getGltfLoader().load(
      glbUrl,
      (gltf) => {
        if (cancelled) return;
        const scene = gltf.scene;
        scene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(scene);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const rawHeight = Math.max(1e-3, size.y);
        const s = Math.abs(rawHeight - TARGET_HEIGHT_M) < 0.05 ? 1 : TARGET_HEIGHT_M / rawHeight;

        const bones: GoblinDriverBones = {};
        scene.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.frustumCulled = false;
          }
          if ((child as THREE.Bone).isBone) {
            const b = child as THREE.Bone;
            if (b.name === "LeftArm") bones.lUpArm = b;
            else if (b.name === "LeftForeArm") bones.lForeArm = b;
            else if (b.name === "LeftHand") bones.lHand = b;
            else if (b.name === "RightArm") bones.rUpArm = b;
            else if (b.name === "RightForeArm") bones.rForeArm = b;
            else if (b.name === "RightHand") bones.rHand = b;
            else if (b.name === "LeftUpLeg") bones.lUpLeg = b;
            else if (b.name === "LeftLeg") bones.lLeg = b;
            else if (b.name === "LeftFoot") bones.lFoot = b;
            else if (b.name === "RightUpLeg") bones.rUpLeg = b;
            else if (b.name === "RightLeg") bones.rLeg = b;
            else if (b.name === "RightFoot") bones.rFoot = b;
          }
        });

        scene.scale.setScalar(s);
        scene.position.set(-center.x * s, GROUND_Y - box.min.y * s, -center.z * s);

        const root = new THREE.Group();
        root.add(scene);

        let mixer: THREE.AnimationMixer | null = null;
        const actions = new Map<string, THREE.AnimationAction>();
        let fallbackClip: string | null = null;

        if (gltf.animations && gltf.animations.length > 0) {
          mixer = new THREE.AnimationMixer(scene);
          for (const clip of gltf.animations) {
            const act = mixer.clipAction(clip);
            actions.set(clip.name, act);
            if (!fallbackClip) fallbackClip = clip.name;
          }
          const initialName = actions.has("Idle") ? "Idle" : fallbackClip;
          const initial = initialName ? actions.get(initialName) ?? null : null;
          if (initial) {
            initial.reset().fadeIn(0.1).play();
            activeActionRef.current = initial;
          }
        }

        instance = { root, mixer, actions, fallbackClip, bones };
        setLoaded(instance);
      },
      undefined,
      (err) => console.error("GLB load error:", err),
    );

    return () => {
      cancelled = true;
      if (instance) {
        instance.mixer?.stopAllAction();
        instance.mixer?.uncacheRoot(instance.root.children[0] ?? instance.root);
        instance.root.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.geometry?.dispose();
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            if (!mat) continue;
            for (const val of Object.values(mat)) {
              if (val && typeof val === "object" && "isTexture" in val) {
                (val as THREE.Texture).dispose();
              }
            }
            mat.dispose();
          }
        });
      }
    };
  }, [glbUrl]);

  useEffect(() => {
    if (!loaded || !loaded.mixer || loaded.actions.size === 0) return;
    const targetName = seated
      ? loaded.actions.has("Idle")
        ? "Idle"
        : loaded.fallbackClip
      : emoteOverride && loaded.actions.has(emoteOverride)
        ? emoteOverride
        : resolveClipName(animState, loaded.actions, loaded.fallbackClip);
    if (!targetName) return;

    const nextAction = loaded.actions.get(targetName);
    if (!nextAction || nextAction === activeActionRef.current) return;

    const prev = activeActionRef.current;
    nextAction.reset();
    nextAction.setEffectiveTimeScale(targetName === "Jump" ? 1.05 : 1.0);
    nextAction.play();

    if (prev) {
      prev.crossFadeTo(nextAction, 0.16, false);
    } else {
      nextAction.fadeIn(0.16);
    }
    activeActionRef.current = nextAction;
  }, [animState, emoteOverride, loaded, seated]);

  useFrame((_, dt) => {
    loaded?.mixer?.update(Math.min(dt, 0.05));
    if (seated && loaded) {
      const rootObj = loaded.root;
      rootObj.updateWorldMatrix(true, false);
      const steer = steerRef?.current ?? 0;
      const wheelTurnY = steer * 0.11;
      const b = loaded.bones;

      // Feet planted forward on pedals, knees bent upward
      _ikTargetW.set(0.14, -0.34, 0.36).applyMatrix4(rootObj.matrixWorld);
      _ikPoleW.set(0.18, 0.16, 0.32).applyMatrix4(rootObj.matrixWorld);
      solve2BoneWorld(b.lUpLeg, b.lLeg, b.lFoot, _ikTargetW, _ikPoleW);

      _ikTargetW.set(-0.14, -0.34, 0.36).applyMatrix4(rootObj.matrixWorld);
      _ikPoleW.set(-0.18, 0.16, 0.32).applyMatrix4(rootObj.matrixWorld);
      solve2BoneWorld(b.rUpLeg, b.rLeg, b.rFoot, _ikTargetW, _ikPoleW);

      // Hands gripping & counter-rotating steering wheel / handlebars
      _ikTargetW.set(0.18, -0.02 - wheelTurnY, 0.34).applyMatrix4(rootObj.matrixWorld);
      _ikPoleW.set(0.36, -0.14, 0.04).applyMatrix4(rootObj.matrixWorld);
      solve2BoneWorld(b.lUpArm, b.lForeArm, b.lHand, _ikTargetW, _ikPoleW);

      _ikTargetW.set(-0.18, -0.02 + wheelTurnY, 0.34).applyMatrix4(rootObj.matrixWorld);
      _ikPoleW.set(-0.36, -0.14, 0.04).applyMatrix4(rootObj.matrixWorld);
      solve2BoneWorld(b.rUpArm, b.rForeArm, b.rHand, _ikTargetW, _ikPoleW);
    }
  });

  if (!loaded) return null;

  return (
    <group rotation={[0, seated ? 0 : (yawTurns * Math.PI) / 2, 0]}>
      <primitive object={loaded.root} />
      {!seated && <group ref={mouthAnchorRef} position={[0, 0.05, 0.55]} />}
    </group>
  );
}

export function SeatedPotatoDriver() {
  const world = useWorld();
  const session = usePilotSession();
  const driverGroupRef = useRef<THREE.Group>(null);
  const leanGroupRef = useRef<THREE.Group>(null);
  const steerRef = useRef<number>(0);

  const visible = session.mode !== "foot" && session.perspective !== "fps";

  useFrame((_, rawDt) => {
    const g = driverGroupRef.current;
    if (!g || !visible) return;
    const actorEnt = world.queryFirst(ActorTrait);
    const pilotedEnt = actorEnt?.isAlive() ? actorEnt.targetFor(PilotLink) : undefined;
    const vt = pilotedEnt?.isAlive() ? pilotedEnt.get(VehicleTrait) : undefined;
    const vh = vt?.handle;
    if (!vh || !vt) return;

    _seatLocal.set(vt.seatOffset[0], vt.seatOffset[1] + 0.54, vt.seatOffset[2]);
    _seatLocal.applyQuaternion(vh.currQuat);
    g.position.set(
      vh.currPos.x + _seatLocal.x,
      vh.currPos.y + _seatLocal.y,
      vh.currPos.z + _seatLocal.z,
    );
    g.quaternion.copy(vh.currQuat);

    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    const rawSteer = (vh.input.steerLeft ? 1 : 0) + (vh.input.steerRight ? -1 : 0);
    steerRef.current += (rawSteer - steerRef.current) * Math.min(1, dt * 12);

    const lean = leanGroupRef.current;
    if (lean) {
      const steerTarget = steerRef.current * 0.14;
      const pitchTarget = vh.input.forward ? 0.07 : vh.input.backward ? -0.05 : 0;
      lean.rotation.z += (steerTarget - lean.rotation.z) * Math.min(1, dt * 10);
      lean.rotation.x += (pitchTarget - lean.rotation.x) * Math.min(1, dt * 10);
    }
  });

  return (
    <group ref={driverGroupRef} visible={visible}>
      <group ref={leanGroupRef} scale={0.82}>
        <PotatoGoblin seated steerRef={steerRef} />
      </group>
    </group>
  );
}
