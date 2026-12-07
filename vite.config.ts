import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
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
