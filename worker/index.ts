import { getServerByName, routePartykitRequest } from "partyserver";
import type { ClientMessage, Vec3 } from "../shared/protocol";
import { SCULTA_WORKSHOP_RECIPES } from "../shared/scultaRecipes";
import { buildScultaFromPrompt, looksLikeScultaCode } from "./promptToSculta";
import { compileScultaScriptToGlb, getScultaLanguageSpec, type CompiledScultaGlb } from "./scultaCompiler";
import { VillageRoom } from "./village-room";

export { VillageRoom };

type PileEnv = Env & {
  ASSETS: Fetcher;
  /** Cloudflare Zero Trust team URL, e.g. `https://<team>.cloudflareaccess.com` */
  CF_ACCESS_TEAM_DOMAIN?: string;
  /** Cloudflare Access Application Audience (AUD) tag */
  CF_ACCESS_AUD?: string;
  WRITE_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
};

const PUBLIC_ROOM = "village";
const MAX_GLB_BYTES = 25 * 1024 * 1024;
const MAX_SCULTA_BODY_BYTES = 64 * 1024;
const MAX_SCULTA_CODE_CHARS = 16_384;
const MAX_PROMPT_CHARS = 2_000;
const MAX_ROUND_PARTS = 16;
const GLB_MAGIC = 0x46546c67; // "glTF" little-endian

const RING_SPOTS: readonly Vec3[] = [
  [-1.2, 2.95, -0.85],
  [0.0, 2.95, -1.85],
  [1.2, 2.95, -0.85],
  [-0.65, 3.15, -1.9],
  [0.65, 3.15, -1.9],
];

let scultaRecipeCursor = 0;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Cf-Access-Jwt-Assertion",
};

interface CachedJwks {
  issuer: string;
  fetchedAt: number;
  keys: Map<string, CryptoKey>;
}

let jwksCache: CachedJwks | null = null;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

function safeDecode(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
}

function sanitizeKey(rawKey: string): string | null {
  const cleaned = rawKey.replace(/^\/+/, "").trim();
  if (!cleaned || cleaned.includes("..") || cleaned.includes("\\")) return null;
  return /^[a-zA-Z0-9._/-]+\.glb$/i.test(cleaned) ? cleaned : null;
}

function isValidGlb(bytes: ArrayBuffer): boolean {
  if (bytes.byteLength < 12 || bytes.byteLength > MAX_GLB_BYTES) return false;
  return new DataView(bytes).getUint32(0, true) === GLB_MAGIC;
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

function decodeBase64Url(b64url: string): Uint8Array {
  const pad = "=".repeat((4 - (b64url.length % 4)) % 4);
  const b64 = (b64url + pad).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function extractCookie(cookieHeader: string | null, name: string): string {
  if (!cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) {
      return part.slice(eq + 1).trim();
    }
  }
  return "";
}

async function getAccessKey(issuer: string, kid: string): Promise<CryptoKey | null> {
  const now = Date.now();
  if (!jwksCache || jwksCache.issuer !== issuer || now - jwksCache.fetchedAt > 300_000 || !jwksCache.keys.has(kid)) {
    const res = await fetch(`${issuer}/cdn-cgi/access/certs`);
    if (!res.ok) return null;
    const data = (await res.json()) as { keys?: Array<JsonWebKey & { kid?: string }> };
    const keys = new Map<string, CryptoKey>();
    for (const jwk of data.keys ?? []) {
      if (jwk.kid && jwk.kty === "RSA") {
        const key = await crypto.subtle.importKey(
          "jwk",
          jwk,
          { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
          false,
          ["verify"],
        );
        keys.set(jwk.kid, key);
      }
    }
    jwksCache = { issuer, fetchedAt: now, keys };
  }
  return jwksCache.keys.get(kid) ?? null;
}

/**
 * Verifies Cloudflare Access RS256 JWTs (`Cf-Access-Jwt-Assertion` header or `CF_Authorization` cookie,
 * covering both Zero Trust OAuth/Passkey browser sessions and `CF-Access-Client-Id` bot service tokens)
 * against `<CF_ACCESS_TEAM_DOMAIN>/cdn-cgi/access/certs`. Falls back to loopback-only in local dev.
 */
async function isAccessAuthorized(request: Request, url: URL, env: PileEnv): Promise<boolean> {
  if (request.headers.get("X-Pile-Public-Only") === "1") return false;
  if (
    !request.headers.get("CF-Connecting-IP") &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost")
  ) {
    return true;
  }

  const rawTeam = env.CF_ACCESS_TEAM_DOMAIN?.trim().replace(/\/+$/, "");
  const expectedAud = env.CF_ACCESS_AUD?.trim();

  if (rawTeam && expectedAud) {
    const issuer = rawTeam.startsWith("http") ? rawTeam : `https://${rawTeam}`;
    const jwt =
      request.headers.get("Cf-Access-Jwt-Assertion")?.trim() ||
      extractCookie(request.headers.get("Cookie"), "CF_Authorization");
    if (!jwt) return false;

    const segments = jwt.split(".");
    if (segments.length !== 3) return false;
    try {
      const dec = new TextDecoder();
      const header = JSON.parse(dec.decode(decodeBase64Url(segments[0]!))) as {
        alg?: string;
        kid?: string;
      };
      if (header.alg !== "RS256" || !header.kid) return false;

      const payload = JSON.parse(dec.decode(decodeBase64Url(segments[1]!))) as {
        iss?: string;
        aud?: string | string[];
        exp?: number;
        nbf?: number;
      };
      const nowSec = Math.floor(Date.now() / 1000);
      if (payload.iss !== issuer) return false;
      const audList = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
      if (!audList.includes(expectedAud)) return false;
      if (typeof payload.exp !== "number" || payload.exp <= nowSec - 30) return false;
      if (typeof payload.nbf === "number" && payload.nbf > nowSec + 30) return false;

      const key = await getAccessKey(issuer, header.kid);
      if (!key) return false;
      const signed = new TextEncoder().encode(`${segments[0]}.${segments[1]}`);
      const sig = decodeBase64Url(segments[2]!);
      return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, signed);
    } catch {
      return false;
    }
  }

  return false;
}

async function checkPublicWriteQuota(
  request: Request,
  env: PileEnv,
  stub: DurableObjectStub,
): Promise<Response | null> {
  if (env.WRITE_LIMITER) {
    const ip = request.headers.get("CF-Connecting-IP") ?? "anon";
    const { success } = await env.WRITE_LIMITER.limit({ key: `write:${ip}` });
    if (!success) {
      return jsonResponse({ error: "Rate limit exceeded. Try again in a minute." }, 429);
    }
  }
  const roomQuota = await stub.fetch("https://room.internal/rate-check", { method: "POST" });
  if (!roomQuota.ok) {
    return new Response(roomQuota.body, {
      status: roomQuota.status,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }
  return null;
}

function postRoomEvent(
  stub: DurableObjectStub,
  role: "player" | "wizard" | "parts" | "assembler",
  event: ClientMessage,
): Promise<Response> {
  return stub.fetch("https://room.internal/event", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role, event }),
  });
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
  return { key, url: `/artifacts/${key}`, bytes: bytes.byteLength };
}

interface PreparedPart {
  partId: string;
  label: string;
  position: Vec3 | undefined;
  compiled: CompiledScultaGlb;
}

async function executeCompiledRound(
  env: Env,
  stub: DurableObjectStub,
  roomId: string,
  roundId: string,
  tale: string,
  whisper: string,
  preparedParts: readonly PreparedPart[],
  extra: Record<string, unknown>,
): Promise<Response> {
  const startRes = await postRoomEvent(stub, "wizard", {
    type: "wizard_tale",
    roundId,
    tale,
    whisper,
    expectedParts: preparedParts.length,
  });
  if (!startRes.ok) {
    return new Response(startRes.body, {
      status: startRes.status,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }

  const parts = [];
  for (const { partId, label, position, compiled } of preparedParts) {
    const key = `rooms/${roomId}/rounds/${roundId}/parts/${partId}.glb`;
    const stored = await storeGlb(env, key, toExactArrayBuffer(compiled.glbBytes));
    const partRes = await postRoomEvent(stub, "parts", {
      type: "part_yeeted",
      roundId,
      partId,
      label,
      glbKey: stored.key,
      glbUrl: stored.url,
      sizeMeters: compiled.sizeMeters,
      position,
    });
    if (!partRes.ok) {
      await env.ARTIFACTS.delete(key);
      return new Response(partRes.body, {
        status: partRes.status,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS },
      });
    }
    parts.push({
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

  return jsonResponse({ ok: true, roundId, tale, whisper, ...extra, parts }, 201);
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
  async fetch(request: Request, env: PileEnv): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const authed = await isAccessAuthorized(request, url, env);
    if (!authed) {
      return jsonResponse({ error: "Cloudflare Access required." }, 403);
    }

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
      if (!authed) {
        return jsonResponse({ error: "Cloudflare Access required for raw artifact uploads." }, 403);
      }
      const decoded = safeDecode(url.pathname.slice("/api/artifacts/".length));
      const key = decoded ? sanitizeKey(decoded) : null;
      if (!key) return jsonResponse({ error: "Invalid .glb object key." }, 400);
      const bytes = await request.arrayBuffer();
      if (!isValidGlb(bytes)) {
        return jsonResponse({ error: "Payload must be a valid binary .glb (max 25 MB)." }, 400);
      }
      return jsonResponse(await storeGlb(env, key, bytes), 201);
    }

    if (
      url.pathname.startsWith("/artifacts/") &&
      (request.method === "GET" || request.method === "HEAD")
    ) {
      const decoded = safeDecode(url.pathname.slice("/artifacts/".length));
      const key = decoded ? sanitizeKey(decoded) : null;
      if (!key) return jsonResponse({ error: "Invalid artifact key." }, 400);
      const obj = await env.ARTIFACTS.get(key);
      if (!obj) return jsonResponse({ error: "Artifact not found." }, 404);
      const headers = new Headers(CORS_HEADERS);
      obj.writeHttpMetadata(headers);
      if (!headers.has("Content-Type")) headers.set("Content-Type", "model/gltf-binary");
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
      if (roomId !== PUBLIC_ROOM && !authed) {
        return jsonResponse({ error: `Public access is restricted to room "${PUBLIC_ROOM}".` }, 403);
      }

      if ((action === "yeet" || action === "event") && !authed) {
        return jsonResponse({ error: `Cloudflare Access required for /${action}.` }, 403);
      }

      const stub = await getServerByName(env.VillageRoom, roomId!);

      if (action === "seed" && request.method === "POST") {
        const wantsReset = url.searchParams.get("reset") === "1";
        if (wantsReset && !authed) {
          return jsonResponse({ error: "Cloudflare Access required for seed?reset=1." }, 403);
        }
        if (!authed) {
          const blocked = await checkPublicWriteQuota(request, env, stub);
          if (blocked) return blocked;
        }
        const res = await stub.fetch(`https://room.internal/seed${wantsReset ? "?reset=1" : ""}`, {
          method: "POST",
        });
        return new Response(res.body, {
          status: res.status,
          headers: { "Content-Type": "application/json", ...CORS_HEADERS },
        });
      }

      if (action === "sculta-seed" && request.method === "POST") {
        if (!authed) {
          const blocked = await checkPublicWriteQuota(request, env, stub);
          if (blocked) return blocked;
        }
        try {
          const slugParam = url.searchParams.get("slug");
          const matched = slugParam
            ? SCULTA_WORKSHOP_RECIPES.find((r) => r.slug === slugParam)
            : undefined;
          const recipe =
            matched ??
            SCULTA_WORKSHOP_RECIPES[scultaRecipeCursor++ % SCULTA_WORKSHOP_RECIPES.length]!;
          const roundId = `r-sculta-${recipe.slug}-${Date.now().toString(36)}`;
          const prepared = await Promise.all(
            recipe.parts.map(async (bp) => ({
              partId: bp.partId,
              label: bp.label,
              position: bp.position,
              compiled: await compileScultaScriptToGlb(bp.code, {
                unit: bp.unit ?? "m",
                strict: false,
              }),
            })),
          );
          return await executeCompiledRound(
            env,
            stub,
            roomId!,
            roundId,
            recipe.tale,
            recipe.whisper,
            prepared,
            { engine: "sculta-3d-wasm", slug: recipe.slug },
          );
        } catch (err) {
          return jsonResponse({ error: String(err) }, 400);
        }
      }

      if (action === "sculta" && request.method === "POST") {
        const rawText = await request.text();
        if (rawText.length > MAX_SCULTA_BODY_BYTES && !authed) {
          return jsonResponse({ error: "Sculta request exceeds 16 KB public limit." }, 413);
        }
        if (!authed) {
          const blocked = await checkPublicWriteQuota(request, env, stub);
          if (blocked) return blocked;
        }

        let payload: ScultaEndpointPayload;
        try {
          const ct = request.headers.get("Content-Type") ?? "";
          payload = ct.includes("application/json")
            ? (JSON.parse(rawText) as ScultaEndpointPayload)
            : {
                code: rawText,
                kind: url.searchParams.get("kind") === "part" ? "part" : "slop",
                label: url.searchParams.get("label") ?? undefined,
                roundId: url.searchParams.get("roundId") ?? undefined,
                partId: url.searchParams.get("partId") ?? undefined,
                unit: url.searchParams.get("unit") ?? undefined,
                position: parseVec3Param(url.searchParams.get("pos")),
              };
        } catch {
          return jsonResponse({ error: "Invalid Sculta request payload." }, 400);
        }

        try {
          let generatedCodePreview: string | undefined;
          let planWarnings: readonly string[] = [];
          if (payload.prompt && !payload.code && !payload.parts?.length) {
            const raw = payload.prompt.trim();
            if (!authed && raw.length > MAX_PROMPT_CHARS) {
              return jsonResponse({ error: `Prompt exceeds ${MAX_PROMPT_CHARS} chars.` }, 400);
            }
            if (looksLikeScultaCode(raw)) {
              payload = {
                ...payload,
                kind: payload.kind === "round" ? "slop" : (payload.kind ?? "slop"),
                code: raw,
                label: payload.label ?? "Custom Sculta CAD",
              };
              generatedCodePreview = raw;
            } else {
              const plan = buildScultaFromPrompt(raw, payload.kind === "slop" ? "slop" : "round");
              planWarnings = plan.warnings ?? [];
              if (plan.kind === "round" && plan.parts) {
                payload = {
                  ...payload,
                  kind: "round",
                  tale: plan.tale ?? raw,
                  whisper: plan.label,
                  parts: plan.parts.map((p) => ({ partId: p.partId, label: p.label, code: p.code })),
                };
                generatedCodePreview = plan.parts
                  .map((p) => `# ${p.label}\n${p.code.trim()}`)
                  .join("\n\n");
              } else {
                payload = { ...payload, kind: "slop", label: plan.label, code: plan.code };
                generatedCodePreview = plan.code;
              }
            }
          }

          if ((payload.kind === "round" || Array.isArray(payload.parts)) && payload.parts?.length) {
            if (payload.parts.length > MAX_ROUND_PARTS) {
              return jsonResponse({ error: `Maximum ${MAX_ROUND_PARTS} parts per round.` }, 400);
            }
            const roundId = sanitizeId(
              payload.roundId ?? `r-sculta-custom-${Date.now().toString(36)}`,
            );
            if (!roundId) return jsonResponse({ error: "Invalid roundId." }, 400);
            const whisper = (payload.whisper ?? payload.label ?? "Sculta Custom Contraption").trim();
            const tale = (payload.tale ?? whisper).trim();

            const seenPartIds = new Set<string>();
            const prepared: PreparedPart[] = [];
            for (let i = 0; i < payload.parts.length; i++) {
              const p = payload.parts[i]!;
              if (!authed && p.code.length > MAX_SCULTA_CODE_CHARS) {
                return jsonResponse({ error: `Part code exceeds ${MAX_SCULTA_CODE_CHARS} chars.` }, 400);
              }
              const partId = sanitizeId(p.partId ?? `part-${i + 1}`);
              if (!partId || seenPartIds.has(partId)) {
                return jsonResponse({ error: `Invalid or duplicate partId: "${p.partId ?? partId}"` }, 400);
              }
              seenPartIds.add(partId);
              prepared.push({
                partId,
                label: (p.label ?? partId).slice(0, 64),
                position: p.position ?? RING_SPOTS[i % RING_SPOTS.length],
                compiled: await compileScultaScriptToGlb(p.code, {
                  unit: p.unit ?? payload.unit ?? "m",
                  strict: p.strict ?? payload.strict ?? false,
                }),
              });
            }

            return await executeCompiledRound(
              env,
              stub,
              roomId!,
              roundId,
              tale,
              whisper,
              prepared,
              { generatedCode: generatedCodePreview, warnings: planWarnings },
            );
          }

          if (!payload.code) return jsonResponse({ error: "Provide `code` or `parts[]`." }, 400);
          if (!authed && payload.code.length > MAX_SCULTA_CODE_CHARS) {
            return jsonResponse({ error: `Code exceeds ${MAX_SCULTA_CODE_CHARS} chars.` }, 400);
          }
          const compiled = await compileScultaScriptToGlb(payload.code, {
            unit: payload.unit ?? "m",
            strict: payload.strict ?? false,
          });
          const label = (payload.label ?? "Sculta CAD Mesh").slice(0, 64);

          if (payload.kind === "part" && payload.roundId) {
            if (!authed) {
              return jsonResponse({ error: "Cloudflare Access required for kind=part." }, 403);
            }
            const roundId = sanitizeId(payload.roundId);
            const partId = sanitizeId(payload.partId ?? `p-${crypto.randomUUID().slice(0, 6)}`);
            if (!roundId || !partId) return jsonResponse({ error: "Invalid roundId or partId." }, 400);
            const key = `rooms/${roomId}/rounds/${roundId}/parts/${partId}.glb`;
            const res = await postRoomEvent(stub, "parts", {
              type: "part_yeeted",
              roundId,
              partId,
              label,
              glbKey: key,
              glbUrl: `/artifacts/${key}`,
              sizeMeters: compiled.sizeMeters,
              position: payload.position,
            });
            const eventData = (await res.json()) as Record<string, unknown>;
            if (!res.ok) return jsonResponse(eventData, res.status);
            const stored = await storeGlb(env, key, toExactArrayBuffer(compiled.glbBytes));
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
              201,
            );
          }

          const slopId = sanitizeId(`sculta-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`);
          const key = `rooms/${roomId}/slop/${slopId}.glb`;
          const stored = await storeGlb(env, key, toExactArrayBuffer(compiled.glbBytes));
          const res = await postRoomEvent(stub, "parts", {
            type: "slop_yeeted",
            id: slopId,
            label,
            glbKey: stored.key,
            glbUrl: stored.url,
            scale: Number.isFinite(payload.scale) ? payload.scale : 1.0,
            position: payload.position ?? [0, 3.3, 1.5],
          });
          const eventData = (await res.json()) as Record<string, unknown>;
          if (!res.ok) await env.ARTIFACTS.delete(key);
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
        const requestedRole = url.searchParams.get("role") ?? "player";
        const role = authed ? requestedRole : "player";
        const res = await stub.fetch(`https://room.internal/state?role=${encodeURIComponent(role)}`);
        return new Response(res.body, {
          status: res.status,
          headers: { "Content-Type": "application/json", ...CORS_HEADERS },
        });
      }

      if (action === "event" && request.method === "POST") {
        const res = await stub.fetch("https://room.internal/event", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: await request.text(),
        });
        return new Response(res.body, {
          status: res.status,
          headers: { "Content-Type": "application/json", ...CORS_HEADERS },
        });
      }

      if (action === "yeet" && request.method === "POST") {
        const bytes = await request.arrayBuffer();
        if (!isValidGlb(bytes)) {
          return jsonResponse({ error: "Request body must be a valid binary .glb (max 25 MB)." }, 400);
        }
        const kind = url.searchParams.get("kind") === "part" ? "part" : "slop";
        const label = (url.searchParams.get("label") ?? "mesh").slice(0, 64);
        const position = parseVec3Param(url.searchParams.get("pos"));

        if (kind === "part") {
          const roundId = sanitizeId(url.searchParams.get("roundId") ?? "");
          const partId = sanitizeId(
            url.searchParams.get("partId") ?? `p-${crypto.randomUUID().slice(0, 6)}`,
          );
          if (!roundId || !partId) {
            return jsonResponse({ error: "Valid roundId and partId are required for kind=part." }, 400);
          }
          const key = `rooms/${roomId}/rounds/${roundId}/parts/${partId}.glb`;
          const stored = { key, url: `/artifacts/${key}`, bytes: bytes.byteLength };
          const res = await postRoomEvent(stub, "parts", {
            type: "part_yeeted",
            roundId,
            partId,
            label,
            glbKey: stored.key,
            glbUrl: stored.url,
            sizeMeters: parseVec3Param(url.searchParams.get("size")),
            position,
          });
          const payload = (await res.json()) as Record<string, unknown>;
          if (!res.ok) return jsonResponse(payload, res.status);
          await storeGlb(env, key, bytes);
          return jsonResponse({ ...stored, ...payload }, 201);
        }

        const slopId = sanitizeId(
          url.searchParams.get("id") ?? `slop-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        );
        if (!slopId) return jsonResponse({ error: "Invalid slop id." }, 400);
        const scale = Number(url.searchParams.get("scale") ?? "1");
        const key = `rooms/${roomId}/slop/${slopId}.glb`;
        const stored = await storeGlb(env, key, bytes);
        const res = await postRoomEvent(stub, "parts", {
          type: "slop_yeeted",
          id: slopId,
          label,
          glbKey: stored.key,
          glbUrl: stored.url,
          scale: Number.isFinite(scale) ? scale : 1.0,
          position,
        });
        const payload = (await res.json()) as Record<string, unknown>;
        if (!res.ok) await env.ARTIFACTS.delete(key);
        return jsonResponse({ ...stored, ...payload }, res.ok ? 201 : res.status);
      }
    }

    if (url.pathname.startsWith("/parties/")) {
      const partyMatch = url.pathname.match(/^\/parties\/village-room\/([a-zA-Z0-9_-]{1,48})$/);
      if (!partyMatch) return jsonResponse({ error: "Invalid party path." }, 404);
      const wsRoom = partyMatch[1]!;
      const wsRole = url.searchParams.get("role") ?? "player";
      if ((wsRoom !== PUBLIC_ROOM || wsRole !== "player") && !authed) {
        return jsonResponse({ error: "Cloudflare Access required for non-player or custom rooms." }, 403);
      }
      const partyResponse = await routePartykitRequest(request, env, { cors: true });
      if (partyResponse) return partyResponse;
    }

    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/parties/") || url.pathname.startsWith("/artifacts/")) {
      return jsonResponse({ error: "Not found" }, 404);
    }
    return env.ASSETS.fetch(request);
  },
};
