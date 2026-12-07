import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";
import { KOLMO_SINGLETON_DEDUPE, kolmoMcpBridgePlugin } from "@pinkaphant/kolmo/vite";
import { defineConfig, type Plugin } from "vite";

/** Bridges `@khr3/body@0.2.1` HeldItem React imports to `@khr3/core@0.3.2` modular `@khr3/core/react`. */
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
  plugins: [khrBodyCoreReactShim(), react(), kolmoMcpBridgePlugin(), cloudflare()],
  resolve: {
    dedupe: KOLMO_SINGLETON_DEDUPE,
  },
  optimizeDeps: {
    exclude: ["@dimforge/rapier3d-compat"],
  },
});
