import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { SkeletonUtils } from "three-stdlib";
import { preserveNearestTextures } from "@pinkaphant/kolmo";
import { ECCTRL_EXCLUDE_RAY_USERDATA } from "@pinkaphant/kolmo/shatter";
import type { VillagerSpawn } from "./worldLayout";
import { activeSpeakerSignal } from "./workshopVoices";

const _box = new THREE.Box3();
const _npcPos = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _armPos = new THREE.Vector3();
const _forePos = new THREE.Vector3();
const _curDir = new THREE.Vector3();
const _desDir = new THREE.Vector3();
const _dq = new THREE.Quaternion();
const _pw = new THREE.Quaternion();

function relaxUpperArm(upper: THREE.Object3D | null, lower: THREE.Object3D | null, sideSign: 1 | -1): void {
  if (!upper || !lower) return;
  upper.updateWorldMatrix(true, true);
  upper.getWorldPosition(_armPos);
  lower.getWorldPosition(_forePos);
  _curDir.subVectors(_forePos, _armPos);
  const len = _curDir.length();
  if (len < 1e-4) return;
  _curDir.divideScalar(len);
  // Natural relaxed arm hang: slightly outward (sideSign * 0.22), slightly forward (+0.08), mostly down (-0.97)
  _desDir.set(sideSign * 0.22, -0.96, 0.1).normalize();
  _dq.setFromUnitVectors(_curDir, _desDir);
  if (upper.parent) {
    upper.parent.getWorldQuaternion(_pw).invert();
  } else {
    _pw.identity();
  }
  const worldQ = upper.getWorldQuaternion(new THREE.Quaternion());
  upper.quaternion.copy(_dq.multiply(worldQ).premultiply(_pw)).normalize();
  upper.updateMatrixWorld(true);
}

export function Villager({ villager }: { readonly villager: VillagerSpawn }) {
  const gltf = useGLTF(villager.src);
  const camera = useThree((s) => s.camera);
  const phaseRef = useRef(villager.position[0] * 0.37 + villager.position[2] * 0.21);

  const { clonedScene, soleOffsetY, headBone, spineBone, leftForeBone, rightForeBone } = useMemo(() => {
    const cloned = SkeletonUtils.clone(gltf.scene);
    cloned.scale.set(1, 1, 1);
    cloned.updateMatrixWorld(true);
    _box.setFromObject(cloned);
    const minY = !_box.isEmpty() && Number.isFinite(_box.min.y) ? _box.min.y : 0;

    let head: THREE.Object3D | null = null;
    let spine: THREE.Object3D | null = null;
    let lUp: THREE.Object3D | null = null;
    let lLow: THREE.Object3D | null = null;
    let rUp: THREE.Object3D | null = null;
    let rLow: THREE.Object3D | null = null;

    cloned.traverse((obj) => {
      Object.assign(obj.userData, ECCTRL_EXCLUDE_RAY_USERDATA);
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
      const low = obj.name.toLowerCase();
      if (!head && (low === "head" || low === "mixamorighead" || low.includes("head"))) {
        head = obj;
      } else if (!spine && (low === "spine" || low === "spine1" || low.includes("chest"))) {
        spine = obj;
      } else if (!lUp && (low === "leftupperarm" || low === "leftarm" || low === "mixamorigleftarm")) {
        lUp = obj;
      } else if (!lLow && (low === "leftlowerarm" || low === "leftforearm" || low === "mixamorigleftforearm")) {
        lLow = obj;
      } else if (!rUp && (low === "rightupperarm" || low === "rightarm" || low === "mixamorigrightarm")) {
        rUp = obj;
      } else if (!rLow && (low === "rightlowerarm" || low === "rightforearm" || low === "mixamorigrightforearm")) {
        rLow = obj;
      }
    });

    // Drop arms out of bind A-pose into natural relaxed workshop stance
    relaxUpperArm(lUp, lLow, 1);
    relaxUpperArm(rUp, rLow, -1);

    preserveNearestTextures(cloned, false);
    return {
      clonedScene: cloned,
      soleOffsetY: -minY,
      headBone: head as THREE.Object3D | null,
      spineBone: spine as THREE.Object3D | null,
      leftForeBone: lLow as THREE.Object3D | null,
      rightForeBone: rLow as THREE.Object3D | null,
    };
  }, [gltf.scene]);

  const baseHeadY = useRef(0);
  const baseSpineX = useRef(0);
  const baseLForeX = useRef(0);
  const baseRForeX = useRef(0);
  useEffect(() => {
    if (headBone) baseHeadY.current = headBone.rotation.y;
    if (spineBone) baseSpineX.current = spineBone.rotation.x;
    if (leftForeBone) baseLForeX.current = leftForeBone.rotation.x;
    if (rightForeBone) baseRForeX.current = rightForeBone.rotation.x;
  }, [headBone, spineBone, leftForeBone, rightForeBone]);

  useFrame((_, rawDt) => {
    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    phaseRef.current += dt;

    const isSpeaking = activeSpeakerSignal.peek() === villager.id;
    const talkAmp = isSpeaking ? 1 : 0;

    if (headBone) {
      _npcPos.set(villager.position[0], villager.position[1], villager.position[2]);
      if (_npcPos.distanceTo(camera.position) < 18) {
        _toCam.subVectors(camera.position, _npcPos);
        let wrapped = Math.atan2(_toCam.x, _toCam.z) - villager.yaw;
        while (wrapped > Math.PI) wrapped -= Math.PI * 2;
        while (wrapped < -Math.PI) wrapped += Math.PI * 2;
        const clamped = Math.max(-0.55, Math.min(0.55, wrapped));
        headBone.rotation.y += (baseHeadY.current + clamped - headBone.rotation.y) * Math.min(1, dt * 6);
      } else {
        headBone.rotation.y += (baseHeadY.current - headBone.rotation.y) * Math.min(1, dt * 4);
      }
      headBone.rotation.x = talkAmp * Math.sin(phaseRef.current * 14.0) * 0.085;
    }

    if (spineBone) {
      spineBone.rotation.x =
        baseSpineX.current +
        Math.sin(phaseRef.current * (isSpeaking ? 6.5 : 1.9)) * (isSpeaking ? 0.065 : 0.025);
    }
    if (leftForeBone) {
      leftForeBone.rotation.x =
        baseLForeX.current -
        (isSpeaking ? 0.42 : 0.18) +
        Math.sin(phaseRef.current * (isSpeaking ? 8.2 : 1.3)) * (isSpeaking ? 0.16 : 0.03);
    }
    if (rightForeBone) {
      rightForeBone.rotation.x =
        baseRForeX.current -
        (isSpeaking ? 0.42 : 0.18) -
        Math.sin(phaseRef.current * (isSpeaking ? 8.2 : 1.3)) * (isSpeaking ? 0.16 : 0.03);
    }
  });

  return (
    <group
      position={villager.position}
      rotation={[0, villager.yaw, 0]}
      userData={ECCTRL_EXCLUDE_RAY_USERDATA}
    >
      <group position={[0, soleOffsetY, 0]} userData={ECCTRL_EXCLUDE_RAY_USERDATA}>
        <primitive object={clonedScene} dispose={null} />
      </group>
    </group>
  );
}
