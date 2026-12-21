import { loadSculta, type ScultaEngine } from "sculta-3d/edge";
import { getRoomId } from "./roomClient";

let enginePromise: Promise<ScultaEngine> | null = null;

export function getBrowserScultaEngine(): Promise<ScultaEngine> {
  if (!enginePromise) {
    const wasmUrl = `${import.meta.env.BASE_URL}sculta.wasm`;
    enginePromise = loadSculta(fetch(wasmUrl)).catch((err) => {
      enginePromise = null;
      throw err;
    });
  }
  return enginePromise;
}

/**
 * Compiles a `Sculta-Pipe` script directly inside the browser via `/sculta.wasm` (~15 ms, zero server)
 * and returns a glTF 2.0 binary `ArrayBuffer`.
 */
export async function compileScultaInBrowser(
  code: string,
  unit: "m" | "cm" | "mm" = "m",
): Promise<ArrayBuffer> {
  const engine = await getBrowserScultaEngine();
  const session = engine.createSession();
  try {
    session.setUnit(unit);
    const obs = session.eval(code, { unit, strict: false });
    if (!obs.ok) {
      throw new Error(obs.text || "Sculta evaluation failed");
    }
    const parts = Object.keys(obs.parts);
    const bytes =
      parts.length > 1 ? session.exportSceneBytes("glb") : session.exportBytes("glb");
    const buf = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buf).set(bytes);
    return buf;
  } finally {
    session.free();
  }
}

/**
 * Sends a `Sculta-Pipe` script (or multi-part round) to the Cloudflare Worker's `/sculta` WASM endpoint,
 * persisting the compiled `.glb` in R2 and dropping it into the multiplayer `VillageRoom`.
 */
export async function yeetScultaToRoom(payload: {
  kind?: "part" | "slop" | "round";
  prompt?: string;
  code?: string;
  label?: string;
  roundId?: string;
  partId?: string;
  unit?: string;
  tale?: string;
  whisper?: string;
  parts?: Array<{ partId?: string; label?: string; code: string; unit?: string }>;
}): Promise<Record<string, unknown>> {
  const room = getRoomId();
  const res = await fetch(`/api/rooms/${encodeURIComponent(room)}/sculta`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(String(json.error ?? `HTTP ${res.status}`));
  }
  return json;
}

export async function checkLocalDustBridge(): Promise<{ ok: boolean; model?: string }> {
  try {
    const res = await fetch("http://127.0.0.1:5180/health", {
      signal: AbortSignal.timeout(1200),
    });
    if (!res.ok) return { ok: false };
    const json = (await res.json()) as { ok?: boolean; model?: string };
    return { ok: Boolean(json.ok), model: json.model };
  } catch {
    return { ok: false };
  }
}

export async function sendTextToLocalDustBridge(
  prompt: string,
  mode: "round" | "slop" = "round",
): Promise<Record<string, unknown>> {
  const room = getRoomId();
  const res = await fetch("http://127.0.0.1:5180/dust/text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt,
      room,
      pileUrl: window.location.origin,
      mode,
    }),
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(String(json.error ?? `Dust M1 bridge HTTP ${res.status}`));
  }
  return json;
}

/**
 * Sends a dropped/pasted image or prompt to the optional local M1 `Dust 2B` bridge (`127.0.0.1:5180`)
 * which runs `Sandflow/dust-research-v1-2b`, compiles the `sand3d` Python program, and `/yeet`s it into `pile`.
 */
export async function sendImageToLocalDustBridge(
  file: File,
  mode: "round" | "slop" = "slop",
): Promise<Record<string, unknown>> {
  const room = getRoomId();
  const form = new FormData();
  form.append("image", file);
  form.append("room", room);
  form.append("pileUrl", window.location.origin);
  form.append("mode", mode);

  const res = await fetch("http://127.0.0.1:5180/dust/image", {
    method: "POST",
    body: form,
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(String(json.error ?? `Dust M1 bridge HTTP ${res.status}`));
  }
  return json;
}
