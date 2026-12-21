import { getServerByName, routePartykitRequest } from "partyserver";
import type { ClientMessage, Vec3 } from "../shared/protocol";
import { SCULTA_WORKSHOP_RECIPES } from "../shared/scultaRecipes";
import { buildScultaFromPrompt, looksLikeScultaCode } from "./promptToSculta";
import { compileScultaScriptToGlb, getScultaLanguageSpec } from "./scultaCompiler";
import { VillageRoom } from "./village-room";

export { VillageRoom };

const MAX_GLB_BYTES = 25 * 1024 * 1024;
const GLB_MAGIC = 0x46546c67; // "glTF" little-endian

let scultaRecipeCursor = 0;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

function sanitizeKey(rawKey: string): string | null {
  const cleaned = rawKey.replace(/^\/+/, "").trim();
  if (!cleaned || cleaned.includes("..") || cleaned.includes("\\")) return null;
  if (!/^[a-zA-Z0-9._/-]+\.glb$/i.test(cleaned)) return null;
  return cleaned;
}

function isValidGlb(bytes: ArrayBuffer): boolean {
  if (bytes.byteLength < 12 || bytes.byteLength > MAX_GLB_BYTES) return false;
  const view = new DataView(bytes);
  return view.getUint32(0, true) === GLB_MAGIC;
}

function parseVec3Param(raw: string | null): Vec3 | undefined {
  if (!raw) return undefined;
  const parts = raw.split(",").map((v) => Number(v.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return undefined;
  return [parts[0]!, parts[1]!, parts[2]!];
}

function toExactArrayBuffer(u8: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(u8.byteLength);
  new Uint8Array(out).set(u8);
  return out;
}

async function storeGlb(
  env: Env,
  key: string,
  bytes: ArrayBuffer,
): Promise<{ key: string; url: string; bytes: number }> {
  await env.ARTIFACTS.put(key, bytes, {
    httpMetadata: {
      contentType: "model/gltf-binary",
      cacheControl: "public, max-age=31536000, immutable",
    },
  });
  return {
    key,
    url: `/artifacts/${key}`,
    bytes: bytes.byteLength,
  };
}

interface ScultaPartRequest {
  partId?: string;
  label?: string;
  code: string;
  unit?: string;
  strict?: boolean;
  position?: Vec3;
}

interface ScultaEndpointPayload {
  kind?: "part" | "slop" | "round";
  prompt?: string;
  code?: string;
  label?: string;
  roundId?: string;
  partId?: string;
  unit?: string;
  strict?: boolean;
  scale?: number;
  position?: Vec3;
  tale?: string;
  whisper?: string;
  parts?: ScultaPartRequest[];
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (url.pathname === "/api/health" && request.method === "GET") {
      return jsonResponse({
        ok: true,
        service: "pile",
        scultaWasm: true,
        timestamp: Date.now(),
      });
    }

    if (url.pathname === "/api/sculta/spec" && request.method === "GET") {
      const spec = await getScultaLanguageSpec();
      return new Response(spec, {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS_HEADERS },
      });
    }

    if (url.pathname.startsWith("/api/artifacts/") && request.method === "PUT") {
      const rawKey = decodeURIComponent(url.pathname.slice("/api/artifacts/".length));
      const key = sanitizeKey(rawKey);
      if (!key) {
        return jsonResponse({ error: "Invalid .glb object key." }, 400);
      }
      const bytes = await request.arrayBuffer();
      if (!isValidGlb(bytes)) {
        return jsonResponse(
          { error: "Payload must be a valid binary .glb (max 25 MB)." },
          400,
        );
      }
      const stored = await storeGlb(env, key, bytes);
      return jsonResponse(stored, 201);
    }

    if (
      url.pathname.startsWith("/artifacts/") &&
      (request.method === "GET" || request.method === "HEAD")
    ) {
      const rawKey = decodeURIComponent(url.pathname.slice("/artifacts/".length));
      const key = sanitizeKey(rawKey);
      if (!key) {
        return jsonResponse({ error: "Invalid artifact key." }, 400);
      }
      const obj = await env.ARTIFACTS.get(key);
      if (!obj) {
        return jsonResponse({ error: "Artifact not found." }, 404);
      }
      const headers = new Headers(CORS_HEADERS);
      obj.writeHttpMetadata(headers);
      if (!headers.has("Content-Type")) {
        headers.set("Content-Type", "model/gltf-binary");
      }
      if (!headers.has("Cache-Control")) {
        headers.set("Cache-Control", "public, max-age=31536000, immutable");
      }
      headers.set("ETag", obj.httpEtag);
      return new Response(request.method === "HEAD" ? null : obj.body, { headers });
    }

    const roomMatch = url.pathname.match(
      /^\/api\/rooms\/([a-zA-Z0-9_-]{1,48})\/(yeet|event|state|seed|sculta|sculta-seed)$/,
    );
    if (roomMatch) {
      const [, roomId, action] = roomMatch;
      const stub = await getServerByName(env.VillageRoom, roomId!);

      if (action === "seed" && request.method === "POST") {
        const reset = url.searchParams.get("reset") === "1" ? "?reset=1" : "";
        const res = await stub.fetch(`https://room.internal/seed${reset}`, { method: "POST" });
        return new Response(res.body, {
          status: res.status,
          headers: { "Content-Type": "application/json", ...CORS_HEADERS },
        });
      }

      if (action === "sculta-seed" && request.method === "POST") {
        try {
          const slugParam = url.searchParams.get("slug");
          const matched = slugParam
            ? SCULTA_WORKSHOP_RECIPES.find((r) => r.slug === slugParam)
            : undefined;
          const recipe =
            matched ??
            SCULTA_WORKSHOP_RECIPES[scultaRecipeCursor++ % SCULTA_WORKSHOP_RECIPES.length]!;
          const roundId = `r-sculta-${recipe.slug}-${Date.now().toString(36)}`;

          const startRes = await stub.fetch("https://room.internal/event", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              role: "wizard",
              event: {
                type: "wizard_tale",
                roundId,
                tale: recipe.tale,
                whisper: recipe.whisper,
                expectedParts: recipe.parts.length,
              } satisfies ClientMessage,
            }),
          });
          if (!startRes.ok) {
            return new Response(startRes.body, {
              status: startRes.status,
              headers: { "Content-Type": "application/json", ...CORS_HEADERS },
            });
          }

          const compiledParts = [];
          for (const bp of recipe.parts) {
            const compiled = await compileScultaScriptToGlb(bp.code, {
              unit: bp.unit ?? "m",
              strict: false,
            });
            const key = `rooms/${roomId}/rounds/${roundId}/parts/${bp.partId}.glb`;
            const stored = await storeGlb(env, key, toExactArrayBuffer(compiled.glbBytes));

            await stub.fetch("https://room.internal/event", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                role: "parts",
                event: {
                  type: "part_yeeted",
                  roundId,
                  partId: bp.partId,
                  label: bp.label,
                  glbKey: stored.key,
                  glbUrl: stored.url,
                  sizeMeters: compiled.sizeMeters,
                  position: bp.position,
                } satisfies ClientMessage,
              }),
            });

            compiledParts.push({
              partId: bp.partId,
              label: bp.label,
              url: stored.url,
              bytes: stored.bytes,
              sizeMeters: compiled.sizeMeters,
              verts: compiled.verts,
              tris: compiled.tris,
              watertight: compiled.watertight,
              elapsedMs: compiled.elapsedMs,
            });
          }

          return jsonResponse(
            {
              ok: true,
              engine: "sculta-3d-wasm",
              roundId,
              slug: recipe.slug,
              tale: recipe.tale,
              whisper: recipe.whisper,
              parts: compiledParts,
            },
            201,
          );
        } catch (err) {
          return jsonResponse({ error: String(err) }, 400);
        }
      }

      if (action === "sculta" && request.method === "POST") {
        let payload: ScultaEndpointPayload;
        try {
          const ct = request.headers.get("Content-Type") ?? "";
          if (ct.includes("application/json")) {
            payload = (await request.json()) as ScultaEndpointPayload;
          } else {
            const rawCode = await request.text();
            payload = {
              code: rawCode,
              kind: url.searchParams.get("kind") === "part" ? "part" : "slop",
              label: url.searchParams.get("label") ?? undefined,
              roundId: url.searchParams.get("roundId") ?? undefined,
              partId: url.searchParams.get("partId") ?? undefined,
              unit: url.searchParams.get("unit") ?? undefined,
              position: parseVec3Param(url.searchParams.get("pos")),
            };
          }
        } catch {
          return jsonResponse({ error: "Invalid Sculta request payload." }, 400);
        }

        try {
          let generatedCodePreview: string | undefined;
          let planWarnings: readonly string[] = [];
          if (payload.prompt && !payload.code && !payload.parts?.length) {
            const raw = payload.prompt.trim();
            if (looksLikeScultaCode(raw)) {
              payload = {
                ...payload,
                kind: payload.kind === "round" ? "slop" : (payload.kind ?? "slop"),
                code: raw,
                label: payload.label ?? "Custom Sculta CAD",
              };
              generatedCodePreview = raw;
            } else {
              const plan = buildScultaFromPrompt(
                raw,
                payload.kind === "slop" ? "slop" : "round",
              );
              planWarnings = plan.warnings ?? [];
              if (plan.kind === "round" && plan.parts) {
                payload = {
                  ...payload,
                  kind: "round",
                  tale: plan.tale ?? raw,
                  whisper: plan.label,
                  parts: plan.parts.map((p) => ({
                    partId: p.partId,
                    label: p.label,
                    code: p.code,
                  })),
                };
                generatedCodePreview = plan.parts.map((p) => `# ${p.label}\n${p.code.trim()}`).join("\n\n");
              } else {
                payload = {
                  ...payload,
                  kind: "slop",
                  label: plan.label,
                  code: plan.code,
                };
                generatedCodePreview = plan.code;
              }
            }
          }

          // Multi-part full Sculta round in one shot
          if ((payload.kind === "round" || Array.isArray(payload.parts)) && payload.parts?.length) {
            const roundId = (payload.roundId ?? `r-sculta-custom-${Date.now().toString(36)}`).replace(
              /[^a-zA-Z0-9_-]/g,
              "",
            );
            const whisper = (payload.whisper ?? payload.label ?? "Sculta Custom Contraption").trim();
            const tale = (payload.tale ?? whisper).trim();

            await stub.fetch("https://room.internal/event", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                role: "wizard",
                event: {
                  type: "wizard_tale",
                  roundId,
                  tale,
                  whisper,
                  expectedParts: payload.parts.length,
                } satisfies ClientMessage,
              }),
            });

            const ringSpots: readonly Vec3[] = [
              [-1.2, 2.95, -0.85],
              [0.0, 2.95, -1.85],
              [1.2, 2.95, -0.85],
              [-0.65, 3.15, -1.9],
              [0.65, 3.15, -1.9],
            ];
            const results = [];

            for (let i = 0; i < payload.parts.length; i++) {
              const p = payload.parts[i]!;
              const partId = (p.partId ?? `part-${i + 1}`).replace(/[^a-zA-Z0-9_-]/g, "");
              const label = (p.label ?? partId).slice(0, 64);
              const compiled = await compileScultaScriptToGlb(p.code, {
                unit: p.unit ?? payload.unit ?? "m",
                strict: p.strict ?? payload.strict ?? false,
              });
              const key = `rooms/${roomId}/rounds/${roundId}/parts/${partId}.glb`;
              const stored = await storeGlb(env, key, toExactArrayBuffer(compiled.glbBytes));
              const pos = p.position ?? ringSpots[i % ringSpots.length];

              await stub.fetch("https://room.internal/event", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  role: "parts",
                  event: {
                    type: "part_yeeted",
                    roundId,
                    partId,
                    label,
                    glbKey: stored.key,
                    glbUrl: stored.url,
                    sizeMeters: compiled.sizeMeters,
                    position: pos,
                  } satisfies ClientMessage,
                }),
              });

              results.push({
                partId,
                label,
                url: stored.url,
                bytes: stored.bytes,
                sizeMeters: compiled.sizeMeters,
                verts: compiled.verts,
                tris: compiled.tris,
                watertight: compiled.watertight,
                elapsedMs: compiled.elapsedMs,
              });
            }

            return jsonResponse(
              {
                ok: true,
                roundId,
                whisper,
                generatedCode: generatedCodePreview,
                warnings: planWarnings,
                parts: results,
              },
              201,
            );
          }

          // Single part or slop Sculta compile + yeet
          if (!payload.code) {
            return jsonResponse({ error: "Provide `code` or `parts[]`." }, 400);
          }
          const compiled = await compileScultaScriptToGlb(payload.code, {
            unit: payload.unit ?? "m",
            strict: payload.strict ?? false,
          });
          const label = (payload.label ?? "Sculta CAD Mesh").slice(0, 64);

          if (payload.kind === "part" && payload.roundId) {
            const roundId = payload.roundId.replace(/[^a-zA-Z0-9_-]/g, "");
            const partId = (payload.partId ?? `p-${crypto.randomUUID().slice(0, 6)}`).replace(
              /[^a-zA-Z0-9_-]/g,
              "",
            );
            const key = `rooms/${roomId}/rounds/${roundId}/parts/${partId}.glb`;
            const stored = await storeGlb(env, key, toExactArrayBuffer(compiled.glbBytes));

            const res = await stub.fetch("https://room.internal/event", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                role: "parts",
                event: {
                  type: "part_yeeted",
                  roundId,
                  partId,
                  label,
                  glbKey: stored.key,
                  glbUrl: stored.url,
                  sizeMeters: compiled.sizeMeters,
                  position: payload.position,
                } satisfies ClientMessage,
              }),
            });
            const eventData = (await res.json()) as Record<string, unknown>;
            return jsonResponse(
              {
                ...stored,
                sizeMeters: compiled.sizeMeters,
                verts: compiled.verts,
                tris: compiled.tris,
                watertight: compiled.watertight,
                elapsedMs: compiled.elapsedMs,
                ...eventData,
              },
              res.ok ? 201 : res.status,
            );
          }

          const slopId = `sculta-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
          const key = `rooms/${roomId}/slop/${slopId}.glb`;
          const stored = await storeGlb(env, key, toExactArrayBuffer(compiled.glbBytes));
          const res = await stub.fetch("https://room.internal/event", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              role: "parts",
              event: {
                type: "slop_yeeted",
                id: slopId,
                label,
                glbKey: stored.key,
                glbUrl: stored.url,
                scale: Number.isFinite(payload.scale) ? payload.scale : 1.0,
                position: payload.position ?? [0, 3.3, 1.5],
              } satisfies ClientMessage,
            }),
          });
          const eventData = (await res.json()) as Record<string, unknown>;
          return jsonResponse(
            {
              ...stored,
              sizeMeters: compiled.sizeMeters,
              verts: compiled.verts,
              tris: compiled.tris,
              watertight: compiled.watertight,
              elapsedMs: compiled.elapsedMs,
              generatedCode: generatedCodePreview,
              warnings: planWarnings,
              ...eventData,
            },
            res.ok ? 201 : res.status,
          );
        } catch (err) {
          return jsonResponse({ error: String(err) }, 400);
        }
      }

      if (action === "state" && request.method === "GET") {
        const role = url.searchParams.get("role") ?? "player";
        const res = await stub.fetch(
          `https://room.internal/state?role=${encodeURIComponent(role)}`,
        );
        return new Response(res.body, {
          status: res.status,
          headers: { "Content-Type": "application/json", ...CORS_HEADERS },
        });
      }

      if (action === "event" && request.method === "POST") {
        const body = await request.text();
        const res = await stub.fetch("https://room.internal/event", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        });
        return new Response(res.body, {
          status: res.status,
          headers: { "Content-Type": "application/json", ...CORS_HEADERS },
        });
      }

      if (action === "yeet" && request.method === "POST") {
        const bytes = await request.arrayBuffer();
        if (!isValidGlb(bytes)) {
          return jsonResponse(
            { error: "Request body must be a valid binary .glb (max 25 MB)." },
            400,
          );
        }

        const kind = url.searchParams.get("kind") === "part" ? "part" : "slop";
        const label = (url.searchParams.get("label") ?? "mesh").slice(0, 64);
        const position = parseVec3Param(url.searchParams.get("pos"));

        if (kind === "part") {
          const roundId = (url.searchParams.get("roundId") ?? "").replace(/[^a-zA-Z0-9_-]/g, "");
          const partId = (
            url.searchParams.get("partId") ?? `p-${crypto.randomUUID().slice(0, 6)}`
          ).replace(/[^a-zA-Z0-9_-]/g, "");
          if (!roundId) {
            return jsonResponse(
              { error: "roundId query parameter is required for kind=part." },
              400,
            );
          }
          const sizeMeters = parseVec3Param(url.searchParams.get("size"));
          const key = `rooms/${roomId}/rounds/${roundId}/parts/${partId}.glb`;
          const stored = await storeGlb(env, key, bytes);

          const event: ClientMessage = {
            type: "part_yeeted",
            roundId,
            partId,
            label,
            glbKey: stored.key,
            glbUrl: stored.url,
            sizeMeters,
            position,
          };
          const res = await stub.fetch("https://room.internal/event", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ role: "parts", event }),
          });
          const payload = (await res.json()) as Record<string, unknown>;
          return jsonResponse({ ...stored, ...payload }, res.ok ? 201 : res.status);
        }

        const slopId = (
          url.searchParams.get("id") ?? `slop-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`
        ).replace(/[^a-zA-Z0-9_-]/g, "");
        const scale = Number(url.searchParams.get("scale") ?? "1");
        const key = `rooms/${roomId}/slop/${slopId}.glb`;
        const stored = await storeGlb(env, key, bytes);

        const event: ClientMessage = {
          type: "slop_yeeted",
          id: slopId,
          label,
          glbKey: stored.key,
          glbUrl: stored.url,
          scale: Number.isFinite(scale) ? scale : 1.0,
          position,
        };
        const res = await stub.fetch("https://room.internal/event", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: "parts", event }),
        });
        const payload = (await res.json()) as Record<string, unknown>;
        return jsonResponse({ ...stored, ...payload }, res.ok ? 201 : res.status);
      }
    }

    if (url.pathname.startsWith("/parties/")) {
      const partyResponse = await routePartykitRequest(request, env, {
        cors: true,
      });
      if (partyResponse) return partyResponse;
    }

    return jsonResponse({ error: "Not found" }, 404);
  },
};
