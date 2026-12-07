import { signal } from "@preact/signals-core";
import type {
  CompoundPartSpec,
  PersistentPileItem,
  RoundPart,
  RoundSummary,
  Vec3,
} from "../shared/protocol";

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

export function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface PileBody {
  id: string;
  kind: "local" | "part" | "artifact" | "slop";
  shape: "box" | "cylinder" | "cone" | "dodeca" | "torus" | "glb" | "compound";
  position: Vec3;
  rotation: Vec3;
  scale: number;
  color: string;
  glbUrl?: string;
  roundId?: string;
  partId?: string;
  label?: string;
  compoundParts?: CompoundPartSpec[];
  initialLinvel?: Vec3;
  initialAngvel?: Vec3;
}

export const characterGlbUrl = signal<string | null>(null);
export const characterYawQuarterTurns = signal<number>(0);
export const forcedEmote = signal<string | null>(null);

export const roomConnected = signal<boolean>(false);
export const roomNameSignal = signal<string>("village");
export const activeRound = signal<RoundSummary | null>(null);
export const roundParts = signal<RoundPart[]>([]);
export const museumRounds = signal<RoundSummary[]>([]);
export const pileCount = signal<number>(0);

let nextId = 1;

const SHAPES: Array<"box" | "cylinder" | "cone" | "dodeca" | "torus"> = [
  "box",
  "cylinder",
  "cone",
  "dodeca",
  "torus",
];

export function fromPersistentPileItem(
  item: PersistentPileItem,
  overrides?: Partial<Pick<PileBody, "position" | "rotation" | "initialLinvel" | "initialAngvel">>
): PileBody {
  const hash = hashString(item.id);
  const isCompound = item.kind === "artifact" && item.compoundParts && item.compoundParts.length > 0;
  return {
    id: item.id,
    kind: item.kind,
    shape: isCompound ? "compound" : "glb",
    position: overrides?.position ?? item.position,
    rotation: overrides?.rotation ?? item.rotation,
    scale: item.scale,
    color: pickColor(hash),
    glbUrl: item.glbUrl,
    roundId: item.roundId,
    partId: item.partId,
    label: item.label,
    compoundParts: item.compoundParts,
    initialLinvel: overrides?.initialLinvel,
    initialAngvel: overrides?.initialAngvel,
  };
}

export function createPileBatch(
  count: number,
  origin: Vec3 = [0, 2.5, 3.0],
  glbUrl?: string
): PileBody[] {
  const items: PileBody[] = [];
  for (let i = 0; i < count; i++) {
    const seq = nextId++;
    const angle = i * 2.399963;
    const radius = Math.sqrt(i / Math.max(1, count)) * 1.6;
    items.push({
      id: `local-${Date.now()}-${seq}`,
      kind: "local",
      shape: glbUrl ? "glb" : SHAPES[seq % SHAPES.length]!,
      position: [
        origin[0] + Math.cos(angle) * radius,
        origin[1] + i * 0.36,
        origin[2] + Math.sin(angle) * radius,
      ],
      rotation: [
        (seq * 0.7) % Math.PI,
        (seq * 1.3) % (Math.PI * 2),
        (seq * 0.5) % Math.PI,
      ],
      scale: 0.75 + ((seq * 37) % 100) / 220,
      color: pickColor(seq),
      glbUrl,
    });
  }
  return items;
}
