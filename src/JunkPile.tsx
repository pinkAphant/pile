import { useEffect, useState } from "react";
import * as THREE from "three";
import { CuboidCollider, RigidBody } from "@react-three/rapier";
import { getGltfLoader } from "./PotatoGoblin";
import type { PileBody } from "./state";

function GlbBodyMesh({ url, color }: { url: string; color: string }) {
  const [group, setGroup] = useState<THREE.Group | null>(null);

  useEffect(() => {
    let cancelled = false;
    getGltfLoader().load(url, (gltf) => {
      if (cancelled) return;
      const copy = gltf.scene.clone(true);
      copy.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(copy);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const maxDim = Math.max(1e-3, size.x, size.y, size.z);
      const s = 0.8 / maxDim;
      copy.scale.setScalar(s);
      copy.position.set(-center.x * s, -center.y * s, -center.z * s);
      copy.traverse((c) => {
        if (c instanceof THREE.Mesh) {
          c.castShadow = true;
          c.receiveShadow = true;
        }
      });
      const holder = new THREE.Group();
      holder.add(copy);
      setGroup(holder);
    });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!group) {
    return (
      <mesh castShadow receiveShadow>
        <dodecahedronGeometry args={[0.3, 0]} />
        <meshStandardMaterial color={color} roughness={0.65} flatShading />
      </mesh>
    );
  }
  return <primitive object={group} />;
}

function PrimitiveMesh({ item }: { item: PileBody }) {
  if (item.shape === "glb" && item.glbUrl) {
    return <GlbBodyMesh url={item.glbUrl} color={item.color} />;
  }
  return (
    <mesh castShadow receiveShadow>
      {item.shape === "box" && <boxGeometry args={[0.52, 0.52, 0.52]} />}
      {item.shape === "cylinder" && <cylinderGeometry args={[0.24, 0.26, 0.56, 10]} />}
      {item.shape === "cone" && <coneGeometry args={[0.28, 0.6, 8]} />}
      {item.shape === "dodeca" && <dodecahedronGeometry args={[0.32, 0]} />}
      {item.shape === "torus" && <torusGeometry args={[0.24, 0.09, 8, 14]} />}
      <meshStandardMaterial
        color={item.color}
        roughness={0.62}
        metalness={0.18}
        flatShading
      />
    </mesh>
  );
}

export function WorkshopArena() {
  return (
    <>
      <RigidBody type="fixed" friction={0.95} restitution={0.05}>
        <CuboidCollider args={[40, 0.5, 40]} position={[0, -0.5, 0]} />
        <mesh receiveShadow position={[0, 0, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[80, 80]} />
          <meshStandardMaterial color="#1f241d" roughness={0.94} />
        </mesh>
      </RigidBody>

      <gridHelper args={[40, 40, "#3d4537", "#282e24"]} position={[0, 0.003, 0]} />

      <RigidBody
        type="fixed"
        position={[-3.4, 0.4, 3.0]}
        rotation={[0, 0, -0.26]}
        friction={0.9}
      >
        <CuboidCollider args={[1.5, 0.12, 1.1]} />
        <mesh castShadow receiveShadow>
          <boxGeometry args={[3.0, 0.24, 2.2]} />
          <meshStandardMaterial color="#4a3e31" roughness={0.82} flatShading />
        </mesh>
      </RigidBody>
    </>
  );
}

export function JunkPile({ items }: { items: PileBody[] }) {
  return (
    <>
      {items.map((item) => (
        <RigidBody
          key={item.id}
          position={item.position}
          rotation={item.rotation}
          colliders="hull"
          mass={1.5}
          friction={0.72}
          restitution={0.15}
        >
          <group scale={item.scale}>
            <PrimitiveMesh item={item} />
          </group>
        </RigidBody>
      ))}
    </>
  );
}
