import { useEffect, useState } from "react";
import * as THREE from "three";
import { CuboidCollider, RigidBody } from "@react-three/rapier";
import type { CompoundPartSpec } from "../shared/protocol";
import { getGltfLoader } from "./PotatoGoblin";
import type { PileBody } from "./state";

const scenePromiseCache = new Map<string, Promise<THREE.Group>>();

function loadNormalizedScene(url: string): Promise<THREE.Group> {
  let pending = scenePromiseCache.get(url);
  if (!pending) {
    pending = new Promise((resolve, reject) => {
      getGltfLoader().load(
        url,
        (gltf) => {
          const copy = gltf.scene.clone(true);
          copy.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(copy);
          const size = box.getSize(new THREE.Vector3());
          const center = box.getCenter(new THREE.Vector3());
          const maxDim = Math.max(1e-3, size.x, size.y, size.z);
          const targetDim = THREE.MathUtils.clamp(maxDim, 0.35, 0.85);
          const s = targetDim / maxDim;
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
          resolve(holder);
        },
        undefined,
        (err) => {
          scenePromiseCache.delete(url);
          reject(err);
        }
      );
    });
    scenePromiseCache.set(url, pending);
  }
  return pending;
}

function GlbBodyMesh({ url, color }: { url: string; color: string }) {
  const [group, setGroup] = useState<THREE.Group | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadNormalizedScene(url)
      .then((template) => {
        if (!cancelled) setGroup(template.clone(true));
      })
      .catch((err) => {
        console.warn("Failed to load GLB:", url, err);
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!group) {
    return (
      <mesh castShadow receiveShadow>
        <dodecahedronGeometry args={[0.28, 0]} />
        <meshStandardMaterial color={color} roughness={0.65} flatShading />
      </mesh>
    );
  }
  return <primitive object={group} />;
}

function CompoundArtifactMesh({
  parts,
  color,
}: {
  parts: CompoundPartSpec[];
  color: string;
}) {
  const [root, setRoot] = useState<THREE.Group | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      parts.map(async (part) => {
        const scene = await loadNormalizedScene(part.glbUrl);
        return { part, scene: scene.clone(true) };
      })
    )
      .then((loaded) => {
        if (cancelled) return;
        const container = new THREE.Group();
        for (const { part, scene } of loaded) {
          const t = part.transform;
          scene.position.set(t.position[0], t.position[1], t.position[2]);
          scene.quaternion.set(
            t.quaternion[0],
            t.quaternion[1],
            t.quaternion[2],
            t.quaternion[3]
          );
          scene.scale.set(t.scale[0], t.scale[1], t.scale[2]);
          container.add(scene);
        }
        setRoot(container);
      })
      .catch((err) => {
        console.warn("Failed to assemble compound artifact:", err);
      });

    return () => {
      cancelled = true;
    };
  }, [parts]);

  if (!root) {
    return (
      <mesh castShadow receiveShadow>
        <octahedronGeometry args={[0.35, 0]} />
        <meshStandardMaterial color={color} roughness={0.5} metalness={0.25} flatShading />
      </mesh>
    );
  }
  return <primitive object={root} />;
}

function ItemVisual({ item }: { item: PileBody }) {
  if (item.shape === "compound" && item.compoundParts && item.compoundParts.length > 0) {
    return <CompoundArtifactMesh parts={item.compoundParts} color={item.color} />;
  }
  if (item.shape === "glb" && item.glbUrl) {
    return (
      <>
        <GlbBodyMesh url={item.glbUrl} color={item.color} />
        {item.kind === "part" && (
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.18, 0]}>
            <ringGeometry args={[0.32, 0.39, 18]} />
            <meshBasicMaterial color="#e0b24b" side={THREE.DoubleSide} />
          </mesh>
        )}
      </>
    );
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
          linearVelocity={item.initialLinvel}
          angularVelocity={item.initialAngvel}
          colliders="hull"
          mass={item.kind === "artifact" ? 2.4 : 1.5}
          friction={0.76}
          restitution={0.15}
          userData={
            item.kind === "part" && item.roundId && item.partId
              ? { kind: "round-part", roundId: item.roundId, partId: item.partId }
              : { kind: item.kind }
          }
        >
          <group scale={item.scale}>
            <ItemVisual item={item} />
          </group>
        </RigidBody>
      ))}
    </>
  );
}
