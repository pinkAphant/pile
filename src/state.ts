import { signal } from "@preact/signals-core";

export const PALETTE = [
  "#b87333",
  "#9ab93c",
  "#c9963b",
  "#7d5638",
  "#c45c35",
  "#8e8c42",
  "#5d6e32",
  "#b8a17a",
  "#4a453e",
] as const;

export function pickColor(index: number): string {
  return PALETTE[Math.abs(index) % PALETTE.length]!;
}

export interface PileBody {
  id: number;
  shape: "box" | "cylinder" | "cone" | "dodeca" | "torus" | "glb";
  position: [number, number, number];
  rotation: [number, number, number];
  scale: number;
  color: string;
  glbUrl?: string;
}

export const characterGlbUrl = signal<string | null>(null);
export const characterYawQuarterTurns = signal<number>(0);

let nextId = 1;

const SHAPES: Exclude<PileBody["shape"], "glb">[] = [
  "box",
  "cylinder",
  "cone",
  "dodeca",
  "torus",
];

export function createPileBatch(
  count: number,
  origin: [number, number, number] = [0, 2.5, 3.0],
  glbUrl?: string
): PileBody[] {
  const items: PileBody[] = [];
  for (let i = 0; i < count; i++) {
    const id = nextId++;
    const angle = i * 2.399963;
    const radius = Math.sqrt(i / Math.max(1, count)) * 1.6;
    items.push({
      id,
      shape: glbUrl ? "glb" : SHAPES[id % SHAPES.length]!,
      position: [
        origin[0] + Math.cos(angle) * radius,
        origin[1] + i * 0.36,
        origin[2] + Math.sin(angle) * radius,
      ],
      rotation: [
        (id * 0.7) % Math.PI,
        (id * 1.3) % (Math.PI * 2),
        (id * 0.5) % Math.PI,
      ],
      scale: 0.75 + ((id * 37) % 100) / 220,
      color: pickColor(id),
      glbUrl,
    });
  }
  return items;
}
