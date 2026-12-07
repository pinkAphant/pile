import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import {
  useEcctrlAnimationStore,
  type EcctrlAnimationState,
} from "@pinkaphant/ecctrl";
import { characterGlbUrl, characterYawQuarterTurns, forcedEmote } from "./state";

const GROUND_Y = -0.9;
const TARGET_HEIGHT_M = 1.35;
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
export function getGltfLoader(): GLTFLoader {
  if (!sharedLoader) {
    const draco = new DRACOLoader();
    draco.setDecoderPath("https://www.gstatic.com/draco/versioned/decoders/1.5.7/");
    sharedLoader = new GLTFLoader();
    sharedLoader.setDRACOLoader(draco);
  }
  return sharedLoader;
}

interface LoadedCharacter {
  root: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  actions: Map<string, THREE.AnimationAction>;
  fallbackClip: string | null;
}

function resolveClipName(
  state: EcctrlAnimationState,
  actions: Map<string, THREE.AnimationAction>,
  fallback: string | null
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

export function PotatoGoblin({
  mouthAnchorRef,
}: {
  mouthAnchorRef?: React.RefObject<THREE.Group | null>;
}) {
  const [glbUrl, setGlbUrl] = useState<string>(
    characterGlbUrl.value ?? DEFAULT_GOBLIN_URL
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
    const unsubEmote = forcedEmote.subscribe((next) => {
      setEmoteOverride(next);
    });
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
      if (e.repeat) return;
      const clip = DIGIT_EMOTE_CLIPS[e.code];
      if (clip) {
        forcedEmote.value = null;
        setEmoteOverride(clip);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    let cancelled = false;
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
        const maxDim = Math.max(1e-3, size.y, size.x * 0.75, size.z * 0.75);
        const s = TARGET_HEIGHT_M / maxDim;

        scene.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.frustumCulled = false;
          }
        });

        scene.scale.setScalar(s);
        scene.position.set(
          -center.x * s,
          GROUND_Y - box.min.y * s,
          -center.z * s
        );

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

        setLoaded({ root, mixer, actions, fallbackClip });
      },
      undefined,
      (err) => console.error("GLB load error:", err)
    );

    return () => {
      cancelled = true;
    };
  }, [glbUrl]);

  useEffect(() => {
    if (!loaded || !loaded.mixer || loaded.actions.size === 0) return;
    const targetName =
      emoteOverride && loaded.actions.has(emoteOverride)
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
  }, [animState, emoteOverride, loaded]);

  useFrame((_, dt) => {
    loaded?.mixer?.update(Math.min(dt, 0.05));
  });

  if (!loaded) return null;

  return (
    <group rotation={[0, (yawTurns * Math.PI) / 2, 0]}>
      <primitive object={loaded.root} />
      <group ref={mouthAnchorRef} position={[0, 0.05, 0.55]} />
    </group>
  );
}
