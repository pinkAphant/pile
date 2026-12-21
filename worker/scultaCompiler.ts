import { loadSculta, type ScultaUnit } from "sculta-3d/workerd";
import type { Vec3 } from "../shared/protocol";

export interface CompiledScultaGlb {
  readonly glbBytes: Uint8Array;
  readonly sizeMeters: Vec3;
  readonly verts: number;
  readonly tris: number;
  readonly watertight: boolean;
  readonly elapsedMs: number;
}

const UNIT_TO_METERS: Record<string, number> = {
  m: 1,
  cm: 0.01,
  mm: 0.001,
  um: 1e-6,
  in: 0.0254,
  ft: 0.3048,
};

/**
 * Evaluates a `Sculta-Pipe` script in pure-Rust WebAssembly inside Cloudflare Workers (`workerd`)
 * and exports a watertight glTF 2.0 binary (`.glb`) in SI meters (`+Y` up).
 */
export async function compileScultaScriptToGlb(
  code: string,
  opts?: { unit?: ScultaUnit | string; strict?: boolean; scene?: boolean },
): Promise<CompiledScultaGlb> {
  const trimmed = code.trim();
  if (!trimmed) {
    throw new Error("Sculta-Pipe script is empty.");
  }

  const engine = await loadSculta();
  const session = engine.createSession();
  try {
    const unit = opts?.unit ?? "m";
    session.setUnit(unit);
    const obs = session.eval(trimmed, {
      unit,
      strict: opts?.strict ?? false,
    });
    if (!obs.ok) {
      throw new Error(`Sculta eval failed: ${obs.text || "invalid script"}`);
    }

    const partNames = Object.keys(obs.parts);
    if (partNames.length === 0) {
      throw new Error(
        "Sculta script assigned no named part (assign at least one part, e.g. `part = box(0.5, 0.5, 0.5)`).",
      );
    }

    const exportScene = opts?.scene ?? partNames.length > 1;
    const glbBytes = exportScene
      ? session.exportSceneBytes("glb")
      : session.exportBytes("glb");

    // Sculta models in Z-up (sx, sy, sz) and rotates to glTF Y-up on GLB export: (X -> X, Z -> Y, Y -> Z)
    const scaleToM = UNIT_TO_METERS[unit] ?? 1;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let totalVerts = 0;
    let totalTris = 0;
    let allWatertight = true;

    const targetParts = exportScene ? partNames : [partNames[partNames.length - 1]!];
    for (const pName of targetParts) {
      const inv = obs.parts[pName];
      if (!inv) continue;
      totalVerts += inv.verts;
      totalTris += inv.tris;
      if (!inv.watertight) allWatertight = false;
      minX = Math.min(minX, inv.bbox_min[0] * scaleToM);
      minY = Math.min(minY, inv.bbox_min[1] * scaleToM);
      minZ = Math.min(minZ, inv.bbox_min[2] * scaleToM);
      maxX = Math.max(maxX, inv.bbox_max[0] * scaleToM);
      maxY = Math.max(maxY, inv.bbox_max[1] * scaleToM);
      maxZ = Math.max(maxZ, inv.bbox_max[2] * scaleToM);
    }

    const sizeMeters: Vec3 = Number.isFinite(minX)
      ? [
          Number(Math.max(0.05, maxX - minX).toFixed(3)),
          Number(Math.max(0.05, maxZ - minZ).toFixed(3)),
          Number(Math.max(0.05, maxY - minY).toFixed(3)),
        ]
      : [0.5, 0.5, 0.5];

    return {
      glbBytes,
      sizeMeters,
      verts: totalVerts,
      tris: totalTris,
      watertight: allWatertight,
      elapsedMs: obs.elapsed_ms,
    };
  } finally {
    session.free();
  }
}

export async function getScultaLanguageSpec(): Promise<string> {
  const engine = await loadSculta();
  return engine.spec();
}
