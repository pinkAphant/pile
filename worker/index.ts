import { getServerByName, routePartykitRequest } from "partyserver";
import type { ClientMessage, Vec3 } from "../shared/protocol";
import { getBotSecret } from "./env";
import { VillageRoom } from "./village-room";

export { VillageRoom };

const MAX_GLB_BYTES = 25 * 1024 * 1024;
const GLB_MAGIC = 0x46546c67; // "glTF" little-endian

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Bot-Secret",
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

function isAuthorizedBot(request: Request, env: Env): boolean {
  const secret = getBotSecret(env);
  if (!secret) return true;
  const headerSecret = request.headers.get("X-Bot-Secret");
  if (headerSecret === secret) return true;
  const url = new URL(request.url);
  return url.searchParams.get("token") === secret;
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

async function storeGlb(
  env: Env,
  key: string,
  bytes: ArrayBuffer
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
        timestamp: Date.now(),
      });
    }

    if (url.pathname.startsWith("/api/artifacts/") && request.method === "PUT") {
      if (!isAuthorizedBot(request, env)) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      const rawKey = decodeURIComponent(url.pathname.slice("/api/artifacts/".length));
      const key = sanitizeKey(rawKey);
      if (!key) {
        return jsonResponse({ error: "Invalid .glb object key." }, 400);
      }
      const bytes = await request.arrayBuffer();
      if (!isValidGlb(bytes)) {
        return jsonResponse(
          { error: "Payload must be a valid binary .glb (max 25 MB)." },
          400
        );
      }
      const stored = await storeGlb(env, key, bytes);
      return jsonResponse(stored, 201);
    }

    if (url.pathname.startsWith("/artifacts/") && (request.method === "GET" || request.method === "HEAD")) {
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

    const roomMatch = url.pathname.match(/^\/api\/rooms\/([a-zA-Z0-9_-]{1,48})\/(yeet|event|state)$/);
    if (roomMatch) {
      const [, roomId, action] = roomMatch;
      const stub = await getServerByName(env.VillageRoom, roomId!);

      if (action === "state" && request.method === "GET") {
        const role = url.searchParams.get("role") ?? "player";
        const res = await stub.fetch(`https://room.internal/state?role=${encodeURIComponent(role)}`);
        return new Response(res.body, {
          status: res.status,
          headers: { "Content-Type": "application/json", ...CORS_HEADERS },
        });
      }

      if (action === "event" && request.method === "POST") {
        if (!isAuthorizedBot(request, env)) {
          return jsonResponse({ error: "Unauthorized" }, 401);
        }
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
        if (!isAuthorizedBot(request, env)) {
          return jsonResponse({ error: "Unauthorized" }, 401);
        }
        const bytes = await request.arrayBuffer();
        if (!isValidGlb(bytes)) {
          return jsonResponse(
            { error: "Request body must be a valid binary .glb (max 25 MB)." },
            400
          );
        }

        const kind = url.searchParams.get("kind") === "part" ? "part" : "slop";
        const label = (url.searchParams.get("label") ?? "mesh").slice(0, 64);
        const position = parseVec3Param(url.searchParams.get("pos"));

        if (kind === "part") {
          const roundId = (url.searchParams.get("roundId") ?? "").replace(/[^a-zA-Z0-9_-]/g, "");
          const partId = (url.searchParams.get("partId") ?? `p-${crypto.randomUUID().slice(0, 6)}`).replace(
            /[^a-zA-Z0-9_-]/g,
            ""
          );
          if (!roundId) {
            return jsonResponse({ error: "roundId query parameter is required for kind=part." }, 400);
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

        const slopId = (url.searchParams.get("id") ?? `slop-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`).replace(
          /[^a-zA-Z0-9_-]/g,
          ""
        );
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
        onBeforeConnect: (req) => {
          const partyUrl = new URL(req.url);
          const role = partyUrl.searchParams.get("role") ?? "player";
          if (role !== "player" && !isAuthorizedBot(req, env)) {
            return new Response("Unauthorized bot role", { status: 401 });
          }
        },
      });
      if (partyResponse) return partyResponse;
    }

    return jsonResponse({ error: "Not found" }, 404);
  },
};
