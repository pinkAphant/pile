export type ScultaBodyStyle = "standard" | "wide" | "truck" | "tank" | "boiler" | "tub";
export type ScultaNoseStyle = "axle" | "drill" | "plow";
export type ScultaTopStyle = "cage" | "wing" | "turret" | "stack" | "none";
export type ScultaFinishStyle = "alloy" | "metal" | "matte";

export interface StructuredPromptBrief {
  readonly kind: "round" | "slop";
  readonly title: string;
  readonly color?: string;
  readonly finish?: ScultaFinishStyle;
  readonly body?: ScultaBodyStyle;
  readonly nose?: ScultaNoseStyle;
  readonly top?: ScultaTopStyle;
  readonly tale?: string;
  readonly propKind?: "gear" | "mug" | "pipe" | "bolt" | "crate" | "toaster" | "block";
  readonly teeth?: number;
  readonly warnings: readonly string[];
}

export interface GeneratedScultaPlan {
  readonly kind: "round" | "slop";
  readonly label: string;
  readonly tale?: string;
  readonly warnings?: readonly string[];
  readonly code?: string;
  readonly parts?: ReadonlyArray<{
    readonly partId: string;
    readonly label: string;
    readonly code: string;
  }>;
}

export interface PromptPreset {
  readonly id: string;
  readonly label: string;
  readonly target: "round" | "slop";
  readonly brief: string;
}

export const SCULTA_PROMPT_PRESETS: readonly PromptPreset[] = [
  {
    id: "rally-wagon",
    label: "Rally Wagon",
    target: "round",
    brief: "@vehicle Rally Wagon | body=wide color=amber finish=metal nose=plow top=wing",
  },
  {
    id: "steam-kettle",
    label: "Steam Kettle",
    target: "round",
    brief: "@vehicle Brass Steam Kettle | body=boiler color=brass finish=metal nose=axle top=stack",
  },
  {
    id: "mars-drill",
    label: "Drill Crawler",
    target: "round",
    brief: "@vehicle Lunar Drill Crawler | body=tank color=red finish=metal nose=drill top=turret",
  },
  {
    id: "haunted-toaster",
    label: "Toaster Kart",
    target: "round",
    brief: "@vehicle Haunted Toaster Kart | body=tub color=white finish=metal nose=axle top=wing",
  },
  {
    id: "brass-gear",
    label: "20T Brass Gear",
    target: "slop",
    brief: "@prop 20-tooth brass gear | color=brass finish=metal teeth=20",
  },
];

const COLOR_MAP: ReadonlyArray<readonly [RegExp, readonly [number, number, number], string]> = [
  [/\b(red|crimson|ruby|scarlet)\b/i, [0.80, 0.20, 0.20], "red"],
  [/\b(blue|cobalt|navy|cyan|azure)\b/i, [0.20, 0.45, 0.82], "blue"],
  [/\b(green|olive|emerald|forest|lime)\b/i, [0.26, 0.56, 0.30], "green"],
  [/\b(yellow|amber|hazard)\b/i, [0.92, 0.74, 0.16], "amber"],
  [/\b(gold|brass|bronze)\b/i, [0.84, 0.64, 0.22], "brass"],
  [/\b(copper|orange|rust)\b/i, [0.78, 0.42, 0.20], "copper"],
  [/\b(purple|violet|plum)\b/i, [0.50, 0.26, 0.72], "violet"],
  [/\b(white|ivory|pearl|chrome|silver)\b/i, [0.88, 0.90, 0.93], "white"],
  [/\b(black|obsidian|dark|stealth|carbon)\b/i, [0.16, 0.18, 0.21], "carbon"],
];

const VALID_BODY: readonly ScultaBodyStyle[] = ["standard", "wide", "truck", "tank", "boiler", "tub"];
const VALID_NOSE: readonly ScultaNoseStyle[] = ["axle", "drill", "plow"];
const VALID_TOP: readonly ScultaTopStyle[] = ["cage", "wing", "turret", "stack", "none"];
const VALID_FINISH: readonly ScultaFinishStyle[] = ["alloy", "metal", "matte"];

function pickMaterial(prompt: string, brief?: Pick<StructuredPromptBrief, "color" | "finish">): {
  name: string;
  rgb: readonly [number, number, number];
  metallic: number;
  roughness: number;
} {
  const colorQuery = brief?.color || prompt;
  let rgb: readonly [number, number, number] = [0.46, 0.52, 0.58];
  let name = "alloy";
  for (const [re, c, label] of COLOR_MAP) {
    if (re.test(colorQuery)) {
      rgb = c;
      name = label;
      break;
    }
  }
  const finish =
    brief?.finish ??
    (/\b(wood|matte|rubber|plastic|concrete|stone|brick)\b/i.test(prompt)
      ? "matte"
      : /\b(steel|iron|brass|copper|gold|chrome|metal|titanium|aluminum|armor)\b/i.test(prompt)
        ? "metal"
        : "alloy");
  const metallic = finish === "matte" ? 0.08 : finish === "metal" ? 0.84 : 0.48;
  const roughness = finish === "matte" ? 0.72 : finish === "metal" ? 0.24 : 0.38;
  return { name, rgb, metallic, roughness };
}

function fmtMat(m: ReturnType<typeof pickMaterial>, suffix = ""): string {
  const [r, g, b] = m.rgb;
  return `mat("${m.name}${suffix}", color=(${r.toFixed(2)}, ${g.toFixed(2)}, ${b.toFixed(2)}), metallic=${m.metallic.toFixed(2)}, roughness=${m.roughness.toFixed(2)})`;
}

export function looksLikeScultaCode(input: string): boolean {
  const s = input.trim();
  if (!s) return false;
  if (/\|\s*(bevel|shell|cut|add|intersect|mat|move|rot|scale|subsurf)\s*\(/.test(s)) return true;
  if (/^[a-zA-Z_][a-zA-Z0-9_]*\s*=\s*(box|cyl|cone|pipe|sphere|icosphere|torus|gear|revolve|arc_tube|tube|extrude2d|loft|thread|sweep|text3d|sheet)\s*\(/m.test(s)) {
    return true;
  }
  return false;
}

/**
 * Parses a MangosteenTV-inspired structured brief such as:
 *   @vehicle Rally Wagon | body=wide color=amber finish=metal nose=plow top=wing
 *   @prop 20-tooth brass gear | color=brass finish=metal teeth=20
 * Freeform text works too — missing fields are inferred safely and reported in `warnings`.
 */
export function parseStructuredPrompt(
  rawPrompt: string,
  defaultTarget: "round" | "slop" = "round",
): StructuredPromptBrief {
  const raw = rawPrompt.trim();
  const warnings: string[] = [];

  let kind: "round" | "slop" = defaultTarget;
  let head = raw;
  let kvPart = "";

  if (/^@prop\b/i.test(raw)) {
    kind = "slop";
    head = raw.replace(/^@prop\b\s*/i, "");
  } else if (/^@vehicle\b/i.test(raw)) {
    kind = "round";
    head = raw.replace(/^@vehicle\b\s*/i, "");
  }

  const pipeIdx = head.indexOf("|");
  if (pipeIdx >= 0) {
    kvPart = head.slice(pipeIdx + 1);
    head = head.slice(0, pipeIdx).trim();
  }

  const kvs: Record<string, string> = {};
  const kvSource = `${kvPart} ${pipeIdx < 0 ? head : ""}`;
  for (const m of kvSource.matchAll(/\b([a-z]+)=([a-z0-9_-]+)/gi)) {
    kvs[m[1]!.toLowerCase()] = m[2]!.toLowerCase();
  }

  const cleanedTitle = head.replace(/\b[a-z]+=[a-z0-9_-]+/gi, "").trim();
  const title = (cleanedTitle || (kind === "round" ? "Workshop Contraption" : "Custom CAD Prop")).slice(0, 48);

  let body: ScultaBodyStyle | undefined;
  if (kvs.body) {
    if ((VALID_BODY as readonly string[]).includes(kvs.body)) {
      body = kvs.body as ScultaBodyStyle;
    } else {
      warnings.push(`unknown body="${kvs.body}" (using standard)`);
    }
  }

  let nose: ScultaNoseStyle | undefined;
  if (kvs.nose) {
    if ((VALID_NOSE as readonly string[]).includes(kvs.nose)) {
      nose = kvs.nose as ScultaNoseStyle;
    } else {
      warnings.push(`unknown nose="${kvs.nose}" (using axle)`);
    }
  }

  let top: ScultaTopStyle | undefined;
  if (kvs.top) {
    if ((VALID_TOP as readonly string[]).includes(kvs.top)) {
      top = kvs.top as ScultaTopStyle;
    } else {
      warnings.push(`unknown top="${kvs.top}" (using cage)`);
    }
  }

  let finish: ScultaFinishStyle | undefined;
  if (kvs.finish) {
    if ((VALID_FINISH as readonly string[]).includes(kvs.finish)) {
      finish = kvs.finish as ScultaFinishStyle;
    } else {
      warnings.push(`unknown finish="${kvs.finish}" (using alloy)`);
    }
  }

  const teethRaw = kvs.teeth ? Number(kvs.teeth) : NaN;
  const teeth = Number.isFinite(teethRaw)
    ? Math.max(6, Math.min(48, Math.round(teethRaw)))
    : undefined;

  return {
    kind,
    title,
    color: kvs.color,
    finish,
    body,
    nose,
    top,
    teeth,
    warnings,
  };
}

/**
 * Translates a natural-language or MangosteenTV-style structured 3D brief into executable
 * `Sculta-Pipe` CAD code for instant (<25ms) pure-Rust WASM `.glb` compilation.
 */
export function buildScultaFromPrompt(
  rawPrompt: string,
  target: "round" | "slop" = "round",
): GeneratedScultaPlan {
  const prompt = rawPrompt.trim();
  if (looksLikeScultaCode(prompt)) {
    return { kind: "slop", label: "Custom Sculta Mesh", code: prompt, warnings: [] };
  }

  const brief = parseStructuredPrompt(prompt, target);
  const mat = pickMaterial(prompt, brief);
  const matLine = fmtMat(mat);
  const label = brief.title;

  // Single mechanical component shortcuts when kind === "slop"
  if (brief.kind === "slop") {
    const teethMatch = prompt.match(/(\d+)\s*[-\s]?tooth|\bgear\s*(\d+)/i);
    if (/\bgear|cog|sprocket\b/i.test(prompt)) {
      const teeth = brief.teeth ?? Math.max(6, Math.min(48, Number(teethMatch?.[1] ?? teethMatch?.[2] ?? 16)));
      return {
        kind: "slop",
        label,
        warnings: brief.warnings,
        code: `part = gear(${teeth}, module=0.032, h=0.14, bore=0.08)\n  | ${matLine}`,
      };
    }
    if (/\btoaster\b/i.test(prompt)) {
      return {
        kind: "slop",
        label,
        warnings: brief.warnings,
        code: `toaster = box(0.38, 0.24, 0.28, z0=0.0)\n  | bevel(all, 0.04, segs=2)\n  | cut(box(0.26, 0.04, 0.16, at=(0, -0.05, 0.22)))\n  | cut(box(0.26, 0.04, 0.16, at=(0, 0.05, 0.22)))\n  | ${matLine}`,
      };
    }
    if (/\bmug|cup|goblet\b/i.test(prompt)) {
      return {
        kind: "slop",
        label,
        warnings: brief.warnings,
        code: `mug = cyl(0.22, 0.44, z0=0.0)\n  | bevel(bottom_rim, 0.03, segs=2)\n  | shell(0.032, open_top=true)\n  | add(torus(0.11, 0.026) | rot(0, 90, 0) | move(0.22, 0, 0.22))\n  | ${matLine}`,
      };
    }
    if (/\bpipe|flange|tube|valve\b/i.test(prompt)) {
      return {
        kind: "slop",
        label,
        warnings: brief.warnings,
        code: `flange_pipe = pipe(0.18, 0.12, 0.72, z0=0.0)\n  | add(pipe(0.28, 0.12, 0.06, z0=0.0))\n  | add(pipe(0.28, 0.12, 0.06, z0=0.66))\n  | ${matLine}`,
      };
    }
    if (/\bscrew|bolt|thread|auger\b/i.test(prompt)) {
      return {
        kind: "slop",
        label,
        warnings: brief.warnings,
        code: `bolt = cyl(0.10, 0.56, z0=0.0)\n  | add(thread(0.10, 0.16, 0.08, 6, segs=28))\n  | add(cyl(0.20, 0.12, segs=6, z0=0.56))\n  | ${matLine}`,
      };
    }
    if (/\bcrate|box|chest|container\b/i.test(prompt)) {
      const open = /\bopen|hollow|tray|tub\b/i.test(prompt);
      return {
        kind: "slop",
        label,
        warnings: brief.warnings,
        code: `crate = box(0.68, 0.52, 0.44, z0=0.0)\n  | bevel(all, 0.035, segs=2)${open ? "\n  | shell(0.045, open_top=true)" : ""}\n  | ${matLine}`,
      };
    }
    return {
      kind: "slop",
      label,
      warnings: brief.warnings,
      code: `part = box(0.64, 0.64, 0.48, z0=0.0)\n  | bevel(all, 0.06, segs=2)\n  | cut(cyl(0.14, 0.60, at=(0, 0, 0.24)))\n  | ${matLine}`,
    };
  }

  // Multi-part vehicle round tailored to structured brief or keywords
  const isWide = brief.body === "wide" || (!brief.body && /\b(wide|low|drift|sport|race|coupe|supercar|kart)\b/i.test(prompt));
  const isTruck = brief.body === "truck" || (!brief.body && /\b(truck|pickup|flatbed|hauler|semi|lorry|tractor)\b/i.test(prompt));
  const isTank = brief.body === "tank" || (!brief.body && /\b(tank|armored|crawler|apc|rover|lunar|mars)\b/i.test(prompt));
  const isBoiler = brief.body === "boiler" || (!brief.body && /\b(steam|boiler|locomotive|train|kettle|tanker)\b/i.test(prompt));
  const isTub = brief.body === "tub" || (!brief.body && /\b(tub|open|buggy|convertible|kart|toaster)\b/i.test(prompt));

  const w = isWide ? 0.94 : isTank ? 0.92 : 0.80;
  const l = isTruck ? 1.56 : isWide ? 1.48 : 1.34;
  const h = isWide ? 0.30 : isTruck ? 0.42 : 0.38;

  const chassisCode = isBoiler
    ? `chassis = cyl(0.30, ${l.toFixed(2)}, axis=y, at=(0, 0, 0.32))
  | add(box(${w.toFixed(2)}, ${l.toFixed(2)}, 0.10, z0=0.0))
  | ${matLine}`
    : isTruck
      ? `chassis = box(${w.toFixed(2)}, ${l.toFixed(2)}, 0.18, z0=0.0)
  | add(box(${(w * 0.94).toFixed(2)}, 0.56, 0.38, at=(0, 0.42, 0.28)) | bevel(all, 0.05, segs=2))
  | ${matLine}`
      : `chassis = box(${w.toFixed(2)}, ${l.toFixed(2)}, ${h.toFixed(2)}, z0=0.0)
  | bevel(vertical, 0.11, segs=3)
  | bevel(top_rim, 0.04, segs=2)${isTub ? "\n  | shell(0.06, open_top=true)" : ""}
  | ${matLine}`;

  const useDrill = brief.nose === "drill" || (!brief.nose && /\b(drill|auger|bore|excavat)\b/i.test(prompt));
  const usePlow = brief.nose === "plow" || (!brief.nose && /\b(plow|ram|dozer|blade|bumper)\b/i.test(prompt));

  const nosePart = useDrill
    ? {
        partId: "front-auger",
        label: "Front Helical Drill",
        code: `auger = cone(0.22, 0.03, 0.54, z0=0.06)\n  | add(thread(0.12, 0.21, 0.10, 4, segs=24))\n  | mat("steel_head", color=(0.76, 0.78, 0.82), metallic=0.86, roughness=0.24)`,
      }
    : usePlow
      ? {
          partId: "front-plow",
          label: "Angled Ram Bumper",
          code: `plow = box(${(w + 0.14).toFixed(2)}, 0.18, 0.30, z0=0.0)\n  | bevel(all, 0.035)\n  | mat("bumper_steel", color=(0.30, 0.33, 0.37), metallic=0.82, roughness=0.30)`,
        }
      : {
          partId: "drive-axle",
          label: "Forged Drive Axle",
          code: `_wl = cyl(0.22, 0.14, axis=x, at=(-${(w * 0.56).toFixed(2)}, 0, 0))\n_wr = cyl(0.22, 0.14, axis=x, at=(${(w * 0.56).toFixed(2)}, 0, 0))\naxle = cyl(0.045, ${(w * 1.15).toFixed(2)}, axis=x)\n  | add(_wl)\n  | add(_wr)\n  | mat("axle_dark", color=(0.24, 0.26, 0.30), metallic=0.72, roughness=0.38)`,
        };

  const useWing = brief.top === "wing" || (!brief.top && /\b(wing|spoiler|aero)\b/i.test(prompt));
  const useTurret = brief.top === "turret" || (!brief.top && /\b(turret|cannon|gun|radar|dish)\b/i.test(prompt));
  const useStack = brief.top === "stack" || (!brief.top && isBoiler);

  const topPart =
    brief.top === "none"
      ? null
      : useWing
        ? {
            partId: "rear-spoiler",
            label: "Rear Aero Wing",
            code: `wing = box(${(w + 0.08).toFixed(2)}, 0.22, 0.04, at=(0, 0, 0.28))\n  | bevel(all, 0.012)\n  | add(box(0.04, 0.14, 0.26, at=(-0.26, 0, 0.14)))\n  | add(box(0.04, 0.14, 0.26, at=(0.26, 0, 0.14)))\n  | ${fmtMat(mat, "_wing")}`,
          }
        : useTurret
          ? {
              partId: "roof-turret",
              label: "Roof Turret Mount",
              code: `turret = cyl(0.24, 0.18, z0=0.0)\n  | bevel(top_rim, 0.04, segs=2)\n  | add(pipe(0.05, 0.03, 0.52, axis=y, at=(0, 0.34, 0.11)))\n  | ${fmtMat(mat, "_turret")}`,
            }
          : useStack
            ? {
                partId: "steam-stack",
                label: "Flanged Steam Smokestack",
                code: `stack = pipe(0.10, 0.065, 0.46, z0=0.0)\n  | add(torus(0.11, 0.025) | move(0, 0, 0.44))\n  | mat("brass_stack", color=(0.84, 0.66, 0.22), metallic=0.86, roughness=0.24)`,
              }
            : {
                partId: "roll-cage",
                label: "Tubular Roll Cage",
                code: `cage = pipe(0.036, 0.022, 0.42, at=(-0.28, 0, 0.21))\n  | add(pipe(0.036, 0.022, 0.42, at=(0.28, 0, 0.21)))\n  | add(cyl(0.036, 0.60, axis=x, at=(0, 0, 0.42)))\n  | mat("cage_steel", color=(0.74, 0.77, 0.80), metallic=0.82, roughness=0.26)`,
              };

  const parts = [
    { partId: "main-chassis", label: `${label} Chassis`, code: chassisCode },
    nosePart,
    ...(topPart ? [topPart] : []),
  ];

  const tale = `${label} forged as a ${mat.name} ${brief.body ?? "custom"} rig (${parts.length} parts).`;
  return {
    kind: "round",
    label,
    tale,
    warnings: brief.warnings,
    parts,
  };
}
