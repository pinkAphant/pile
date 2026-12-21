import type { PartTransform, Vec3 } from "./protocol";

export interface ScultaPartBlueprint {
  readonly partId: string;
  readonly label: string;
  readonly code: string;
  readonly unit?: "m" | "mm" | "cm";
  readonly position: Vec3;
  readonly assemblyPose?: Omit<PartTransform, "partId">;
}

export interface ScultaRoundRecipe {
  readonly slug: string;
  readonly tale: string;
  readonly whisper: string;
  readonly parts: readonly ScultaPartBlueprint[];
}

/**
 * Clean mechanical CAD vehicle presets compiled live via pure-Rust Sculta WASM (~15ms).
 */
export const SCULTA_WORKSHOP_RECIPES: readonly ScultaRoundRecipe[] = [
  {
    slug: "utility-tub-buggy",
    tale: "Open-top utility buggy with beveled tub chassis, geared drive axle, and twin rollbar intakes.",
    whisper: "Utility Tub Buggy",
    parts: [
      {
        partId: "tub-chassis",
        label: "Beveled Tub Chassis",
        position: [-1.2, 2.95, -0.85],
        assemblyPose: {
          position: [0, 0.32, 0],
          quaternion: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
        code: `
chassis = box(0.78, 1.38, 0.38, z0=0.0)
  | bevel(vertical, 0.12, segs=3)
  | bevel(bottom_rim, 0.05, segs=2)
  | shell(0.065, open_top=true)
  | mat("chassis_olive", color=(0.32, 0.40, 0.28), metallic=0.35, roughness=0.42)
`,
      },
      {
        partId: "geared-axle",
        label: "Geared Drive Axle",
        position: [0.0, 2.95, -1.85],
        assemblyPose: {
          position: [0, 0.14, 0.44],
          quaternion: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
        code: `
_wl = gear(14, module=0.032, h=0.14, bore=0.045) | rot(0, 90, 0) | move(-0.46, 0, 0)
_wr = gear(14, module=0.032, h=0.14, bore=0.045) | rot(0, 90, 0) | move(0.46, 0, 0)
bogie = cyl(0.045, 0.98, axis=x)
  | add(_wl)
  | add(_wr)
  | mat("steel_dark", color=(0.34, 0.37, 0.42), metallic=0.78, roughness=0.32)
`,
      },
      {
        partId: "rollbar-rack",
        label: "Rollbar Intake Rack",
        position: [1.2, 2.95, -0.85],
        assemblyPose: {
          position: [0, 0.68, -0.16],
          quaternion: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
        code: `
rack = pipe(0.04, 0.025, 0.46, at=(-0.28, 0, 0.23))
  | add(pipe(0.04, 0.025, 0.46, at=(0.28, 0, 0.23)))
  | add(cyl(0.04, 0.62, axis=x, at=(0, 0, 0.46)))
  | mat("rollbar_steel", color=(0.72, 0.75, 0.78), metallic=0.82, roughness=0.26)
`,
      },
    ],
  },
  {
    slug: "helical-drill-crawler",
    tale: "Armored excavation crawler with a helical auger nosecone, beveled cab hull, and twin rear thrusters.",
    whisper: "Helical Drill Crawler",
    parts: [
      {
        partId: "auger-nose",
        label: "Helical Auger Cone",
        position: [-1.2, 2.95, -0.85],
        assemblyPose: {
          position: [0, 0.34, 0.72],
          quaternion: [0.7071, 0, 0, 0.7071],
          scale: [1, 1, 1],
        },
        code: `
auger = cone(0.24, 0.03, 0.58, z0=0.08)
  | add(thread(0.13, 0.23, 0.11, 4, segs=28))
  | add(cyl(0.25, 0.08, z0=0.0))
  | mat("tungsten", color=(0.82, 0.62, 0.18), metallic=0.85, roughness=0.24)
`,
      },
      {
        partId: "armored-cab",
        label: "Beveled Cab Hull",
        position: [0.0, 2.95, -1.85],
        assemblyPose: {
          position: [0, 0.32, -0.05],
          quaternion: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
        code: `
hull = box(0.84, 1.24, 0.44, z0=0.0)
  | bevel(all, 0.09, segs=2)
  | cut(box(0.56, 0.54, 0.26, at=(0, 0.10, 0.28)))
  | mat("slate_steel", color=(0.22, 0.26, 0.32), metallic=0.75, roughness=0.30)
`,
      },
      {
        partId: "twin-turbines",
        label: "Twin Thruster Pods",
        position: [1.2, 2.95, -0.85],
        assemblyPose: {
          position: [0, 0.44, -0.62],
          quaternion: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
        code: `
_pod = pipe(0.16, 0.10, 0.46, axis=y)
  | add(torus(0.16, 0.025) | rot(90, 0, 0) | move(0, -0.20, 0))
pods = _pod | move(-0.28, 0, 0)
  | add(_pod | move(0.28, 0, 0))
  | add(box(0.56, 0.14, 0.07))
  | mat("oxide_red", color=(0.76, 0.24, 0.22), metallic=0.65, roughness=0.32)
`,
      },
    ],
  },
];
