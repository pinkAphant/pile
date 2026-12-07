import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: [react(), cloudflare()],
  resolve: {
    dedupe: [
      "react",
      "react-dom",
      "three",
      "@react-three/fiber",
      "@react-three/rapier",
      "@dimforge/rapier3d-compat",
    ],
  },
  optimizeDeps: {
    exclude: ["@dimforge/rapier3d-compat"],
  },
});
