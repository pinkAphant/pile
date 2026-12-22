import { bindings, defineConfig, exports } from "cf/config";

export default defineConfig({
  worker: {
    name: "pile",
    entrypoint: "./worker/index.ts",
    compatibilityDate: "2026-12-07",
    compatibilityFlags: ["nodejs_compat"],
    previewUrls: false,
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: true,
    },
    exports: {
      VillageRoom: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      ASSETS: bindings.assets(),
      ARTIFACTS: bindings.r2({ name: "pile-artifacts" }),
      VillageRoom: bindings.durableObject({
        worker: "pile",
        exportName: "VillageRoom",
      }),
      WRITE_LIMITER: bindings.rateLimit({
        namespace: "1001",
        simple: {
          limit: 60,
          period: 60,
        },
      }),
      CF_ACCESS_TEAM_DOMAIN: bindings.text(
        "https://optimuspi.cloudflareaccess.com",
      ),
      CF_ACCESS_AUD: bindings.text(
        "ad75afd8dd4fdf9b6cdee309b0ecdf5f9b3a6e08e15fae811f5b2e8ae99d9f14",
      ),
    },
  },
});
