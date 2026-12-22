import { getRoomId } from "./roomClient";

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
 * Sends a dropped/pasted image to the optional local M1 `Dust 2B` bridge (`127.0.0.1:5180`)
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
