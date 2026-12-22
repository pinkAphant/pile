import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { attachStandardGltfDecoders, loadKhrGlb, type KhrAssetBundle } from "@khr3/core";
import { ingestPlayableGlb } from "@pinkaphant/kolmo/autorig";
import { bakeGateAssetGlb } from "@pinkaphant/kolmo/gate";
import type { CompoundPartSpec, PersistentPileItem } from "../shared/protocol";

export interface CompiledContraption {
  readonly kind: "vehicle" | "prop";
  readonly bundle: KhrAssetBundle;
}

const propBundleCache = new Map<string, Promise<KhrAssetBundle>>();
const contraptionCache = new Map<string, Promise<CompiledContraption>>();

let rawLoader: GLTFLoader | null = null;
function getRawLoader(): GLTFLoader {
  if (!rawLoader) {
    rawLoader = new GLTFLoader();
    attachStandardGltfDecoders(rawLoader);
  }
  return rawLoader;
}

async function fetchGlbBytes(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch GLB ${url}: HTTP ${res.status}`);
  }
  return res.arrayBuffer();
}

/**
 * Loads any `[1, 1, 1]` SI KHR `.glb` directly via `@khr3/core` `loadKhrGlb`, or normalizes & stamps
 * `KHR_physics_rigid_bodies` convex-hull colliders via `@pinkaphant/kolmo/gate` `bakeGateAssetGlb`.
 */
export function loadPilePropBundle(url: string, targetMetres = 0.72): Promise<KhrAssetBundle> {
  const cacheKey = `${url}|${targetMetres.toFixed(3)}`;
  let pending = propBundleCache.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const bytes = await fetchGlbBytes(url);
      try {
        const direct = await loadKhrGlb(bytes);
        if (direct.bodies.length > 0) {
          return direct;
        }
      } catch {
        // Untagged raw .glb from external Python/Blender bot -> bake through SI Asset Gate
      }
      const baked = await bakeGateAssetGlb(bytes, {
        kind: "prop",
        sizeAxis: "span",
        targetMetres,
      });
      return baked.bundle;
    })().catch((err) => {
      propBundleCache.delete(cacheKey);
      throw err;
    });
    propBundleCache.set(cacheKey, pending);
  }
  return pending;
}

async function exportCombinedPartsGlb(parts: readonly CompoundPartSpec[]): Promise<ArrayBuffer> {
  const loader = getRawLoader();
  const root = new THREE.Group();
  root.name = "CoughedContraption";

  const loaded = await Promise.all(
    parts.map(async (part) => {
      const bytes = await fetchGlbBytes(part.glbUrl);
      const gltf = await loader.parseAsync(bytes, "");
      return { part, scene: gltf.scene };
    }),
  );

  for (const { part, scene } of loaded) {
    const holder = new THREE.Group();
    holder.name = `Part_${part.partId}`;
    holder.position.set(
      part.transform.position[0],
      part.transform.position[1],
      part.transform.position[2],
    );
    holder.quaternion.set(
      part.transform.quaternion[0],
      part.transform.quaternion[1],
      part.transform.quaternion[2],
      part.transform.quaternion[3],
    );
    holder.scale.set(
      part.transform.scale[0],
      part.transform.scale[1],
      part.transform.scale[2],
    );
    holder.add(scene);
    root.add(holder);
  }

  root.updateMatrixWorld(true);
  const exporter = new GLTFExporter();
  try {
    const glb = await exporter.parseAsync(root, { binary: true });
    if (!(glb instanceof ArrayBuffer)) {
      throw new Error("GLTFExporter did not produce binary ArrayBuffer");
    }
    return glb;
  } finally {
    root.traverse((obj) => {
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
}

/**
 * Compiles a coughed `VillageRoom` contraption into an immediately driveable `@pinkaphant/kolmo`
 * `<Vehicle>` (`EcctrlVehicle` + `ShapeCastWheel` + `Socket_DriverSeat` + 20-byte `VehicleDamageTrait`),
 * falling back to a `<Prop>` assembly only if vehicle auto-rigging fails.
 */
export function compileCoughedContraption(item: PersistentPileItem): Promise<CompiledContraption> {
  const partsSig = item.compoundParts
    ? item.compoundParts
        .map(
          (p) =>
            `${p.partId}:${p.glbUrl}:${p.transform.position.join(",")}:${p.transform.quaternion.join(",")}:${p.transform.scale.join(",")}`,
        )
        .join(";")
    : "";
  const cacheKey = `${item.id}|${item.glbUrl}|${partsSig}`;
  let pending = contraptionCache.get(cacheKey);
  if (!pending) {
    pending = (async (): Promise<CompiledContraption> => {
      const bytes =
        item.compoundParts && item.compoundParts.length > 0
          ? await exportCombinedPartsGlb(item.compoundParts)
          : await fetchGlbBytes(item.glbUrl);

      try {
        const vehicleBundle = await ingestPlayableGlb(bytes, {
          targetLengthM: 2.75,
          massKg: 640,
          engineHorsepower: 195,
        });
        return { kind: "vehicle", bundle: vehicleBundle };
      } catch {
        const propBaked = await bakeGateAssetGlb(bytes, {
          kind: "prop",
          sizeAxis: "span",
          targetMetres: 1.4,
        });
        return { kind: "prop", bundle: propBaked.bundle };
      }
    })().catch((err) => {
      contraptionCache.delete(cacheKey);
      throw err;
    });
    contraptionCache.set(cacheKey, pending);
  }
  return pending;
}
