import fs from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";
import { KOLMO_SINGLETON_DEDUPE, kolmoMcpBridgePlugin } from "@pinkaphant/kolmo/vite";
import { defineConfig, type Plugin } from "vite";

const root = process.cwd();

const chotuOrtDir = [
  "node_modules/onnxruntime-web/dist",
  "node_modules/.pnpm/onnxruntime-web@1.31.1/node_modules/onnxruntime-web/dist",
]
  .map((p) => path.join(root, p))
  .find((p) => fs.existsSync(path.join(p, "ort-wasm-simd-threaded.wasm")));

const scultaWasmPath = [
  "node_modules/sculta-3d/wasm/sculta.wasm",
  "node_modules/.pnpm/sculta-3d@0.4.7/node_modules/sculta-3d/wasm/sculta.wasm",
]
  .map((p) => path.join(root, p))
  .find((p) => fs.existsSync(p));

if (!chotuOrtDir) {
  throw new Error("onnxruntime-web dist not found. Run pnpm install.");
}
if (!scultaWasmPath) {
  throw new Error("sculta-3d wasm not found. Run pnpm install.");
}

/**
 * Stock ort-wasm-simd-threaded allocates `new WebAssembly.Memory({initial:256,maximum:65536,shared:true})`,
 * forcing Safari/iOS WebKit to mmap 4 GiB shared memory upfront and require COOP/COEP headers.
 * Patch the single-thread WASM + MJS pair to non-shared growable memory (`shared: false`).
 */
function buildSingleThreadOrt(dir: string): Record<string, Buffer> {
  const mjsRaw = fs.readFileSync(path.join(dir, "ort-wasm-simd-threaded.mjs"), "utf8");
  const wasmRaw = fs.readFileSync(path.join(dir, "ort-wasm-simd-threaded.wasm"));

  const importHeader = Buffer.from([
    0x01, 0x61, 0x01, 0x61, 0x02, 0x03, 0x80, 0x02, 0x80, 0x80, 0x04,
  ]);
  const headerIdx = wasmRaw.indexOf(importHeader);
  if (headerIdx < 0) {
    throw new Error(`ORT WASM memory import descriptor not found in ${dir}`);
  }
  const wasm = Buffer.from(wasmRaw);
  wasm[headerIdx + 5] = 0x01; // clear IS_SHARED (0x02), retain HAS_MAX (0x01)
  if (!WebAssembly.validate(wasm)) {
    throw new Error(`Patched ORT WASM failed WebAssembly.validate in ${dir}`);
  }

  const sharedMemCall = "new WebAssembly.Memory({initial:256,maximum:65536,shared:!0})";
  if (!mjsRaw.includes(sharedMemCall)) {
    throw new Error(`ORT MJS shared WebAssembly.Memory call not found in ${dir}`);
  }
  const mjs = mjsRaw
    .replace(
      "globalThis.SharedArrayBuffer??(new WebAssembly.Memory({initial:0,maximum:0,shared:!0})).buffer.constructor",
      "globalThis.SharedArrayBuffer",
    )
    .replace("!Atomics.waitAsync", "!0")
    .replace(sharedMemCall, "new WebAssembly.Memory({initial:256,maximum:32768,shared:!1})");

  return {
    "ort-wasm-simd-threaded.mjs": Buffer.from(mjs, "utf8"),
    "ort-wasm-simd-threaded.wasm": wasm,
  };
}

const ORT_FILES = ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"];

/** Serves & emits `/ort-chotu/*` (Chotu-TTS ONNX runtime) and `/sculta.wasm` (Sculta 3D CAD engine). */
function pileWasmAssetsPlugin(): Plugin {
  const chotuOrt = buildSingleThreadOrt(chotuOrtDir!);
  const scultaWasm = fs.readFileSync(scultaWasmPath!);

  return {
    name: "pile-wasm-assets",
    configureServer(server) {
      server.middlewares.use("/ort-chotu", (req, res) => {
        const name = decodeURIComponent((req.url ?? "").split("?")[0] ?? "").replace(/^\//, "");
        const payload = chotuOrt[name];
        if (!ORT_FILES.includes(name) || !payload) {
          res.statusCode = 404;
          res.end("Not found");
          return;
        }
        res.setHeader(
          "Content-Type",
          name.endsWith(".wasm") ? "application/wasm" : "text/javascript",
        );
        res.setHeader("Content-Length", payload.byteLength);
        res.end(payload);
      });

      server.middlewares.use("/sculta.wasm", (_req, res) => {
        res.setHeader("Content-Type", "application/wasm");
        res.setHeader("Content-Length", scultaWasm.byteLength);
        res.end(scultaWasm);
      });
    },
    generateBundle(_, bundle) {
      // Only emit client static WASM assets into the client environment, never into the Cloudflare Worker (`pile`) environment
      const envName = (this as unknown as { environment?: { name?: string } }).environment?.name;
      const isWorkerEntry = "index.js" in bundle;
      if (envName !== "client" || isWorkerEntry) return;
      // Skip nested Web Worker sub-bundles (e.g. chotu.worker) so we emit once on main client bundle
      if (Object.keys(bundle).every((k) => k.includes("worker"))) return;

      for (const name of Object.keys(bundle)) {
        if (/ort-wasm-simd-threaded.*\.wasm$/.test(name)) {
          delete bundle[name];
        }
      }
      for (const name of ORT_FILES) {
        const src = chotuOrt[name];
        if (src) {
          this.emitFile({ type: "asset", fileName: `ort-chotu/${name}`, source: src });
        }
      }
      this.emitFile({ type: "asset", fileName: "sculta.wasm", source: scultaWasm });
    },
  };
}

/** Bridges `@khr3/body@0.2.1` HeldItem React imports to `@khr3/core@0.3.3` modular `@khr3/core/react`. */
function khrBodyCoreReactShim(): Plugin {
  return {
    name: "khr-body-core-react-shim",
    transform(code, id) {
      if (!id.includes("@khr3/body/dist/HeldItem.js")) return null;
      return code.replace(
        /import\s*\{\s*JointRegistryContext,\s*KhrCollider,\s*KhrValidationError,\s*claimBundleMount,\s*releaseBundleMount,?\s*\}\s*from\s*["']@khr3\/core["'];/,
        'import { JointRegistryContext, KhrCollider } from "@khr3/core/react";\nimport { KhrValidationError, claimBundleMount, releaseBundleMount } from "@khr3/core";',
      );
    },
  };
}

export default defineConfig({
  plugins: [
    khrBodyCoreReactShim(),
    pileWasmAssetsPlugin(),
    react(),
    kolmoMcpBridgePlugin(),
    cloudflare(),
  ],
  server: {
    allowedHosts: true,
  },
  resolve: {
    dedupe: KOLMO_SINGLETON_DEDUPE,
  },
  optimizeDeps: {
    exclude: ["@dimforge/rapier3d-compat", "sculta-3d"],
  },
});
