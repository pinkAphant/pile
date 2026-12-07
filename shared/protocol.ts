export type Vec3 = [number, number, number];
export type Quat4 = [number, number, number, number];

export type BotRole = "player" | "wizard" | "parts" | "assembler";
export type RoundStatus = "making_parts" | "eating" | "assembling" | "coughed";

export interface PartTransform {
  partId: string;
  position: Vec3;
  quaternion: Quat4;
  scale: Vec3;
}

export interface CompoundPartSpec {
  partId: string;
  label: string;
  glbUrl: string;
  transform: PartTransform;
}

export interface RoundSummary {
  id: string;
  tale: string;
  whisper: string;
  status: RoundStatus;
  expectedParts: number;
  artifactKey: string | null;
  artifactUrl: string | null;
  createdAt: number;
}

export interface RoundPart {
  roundId: string;
  partId: string;
  label: string;
  glbKey: string;
  glbUrl: string;
  sizeMeters: Vec3;
  eaten: boolean;
  transform?: PartTransform;
}

export interface PersistentPileItem {
  id: string;
  kind: "part" | "artifact" | "slop";
  roundId?: string;
  partId?: string;
  label: string;
  glbUrl: string;
  compoundParts?: CompoundPartSpec[];
  position: Vec3;
  rotation: Vec3;
  scale: number;
  createdAt: number;
}

export interface WizardTaleMessage {
  type: "wizard_tale";
  roundId?: string;
  tale: string;
  whisper: string;
  expectedParts: number;
}

export interface PartYeetedMessage {
  type: "part_yeeted";
  roundId: string;
  partId: string;
  label: string;
  glbKey: string;
  glbUrl: string;
  sizeMeters?: Vec3;
  position?: Vec3;
}

export interface PartsDoneMessage {
  type: "parts_done";
  roundId: string;
}

export interface SlopYeetedMessage {
  type: "slop_yeeted";
  id?: string;
  label: string;
  glbKey: string;
  glbUrl: string;
  scale?: number;
  position?: Vec3;
}

export interface GoblinEatMessage {
  type: "goblin_eat";
  roundId: string;
  partId: string;
}

export interface AssemblyReadyMessage {
  type: "assembly_ready";
  roundId: string;
  transforms: PartTransform[];
  artifactKey?: string;
  artifactUrl?: string;
}

export type ClientMessage =
  | WizardTaleMessage
  | PartYeetedMessage
  | PartsDoneMessage
  | SlopYeetedMessage
  | GoblinEatMessage
  | AssemblyReadyMessage;

export interface SnapshotMessage {
  type: "snapshot";
  roomId: string;
  activeRound: RoundSummary | null;
  parts: RoundPart[];
  pile: PersistentPileItem[];
  museum: RoundSummary[];
}

export interface RoundStartedMessage {
  type: "round_started";
  round: RoundSummary;
}

export interface PartDroppedMessage {
  type: "part_dropped";
  part: RoundPart;
  pileItem: PersistentPileItem;
}

export interface SlopDroppedMessage {
  type: "slop_dropped";
  pileItem: PersistentPileItem;
}

export interface PartEatenMessage {
  type: "part_eaten";
  roundId: string;
  partId: string;
  eatenCount: number;
  totalCount: number;
}

export interface AssembleRequestPart {
  partId: string;
  label: string;
  glbUrl: string;
  sizeMeters: Vec3;
}

export interface AssembleRequestMessage {
  type: "assemble_request";
  roundId: string;
  whisper: string;
  parts: AssembleRequestPart[];
}

export interface GoblinCoughMessage {
  type: "goblin_cough";
  round: RoundSummary;
  transforms: PartTransform[];
  pileItem: PersistentPileItem;
}

export interface ErrorMessage {
  type: "error";
  message: string;
}

export type ServerMessage =
  | SnapshotMessage
  | RoundStartedMessage
  | PartDroppedMessage
  | SlopDroppedMessage
  | PartEatenMessage
  | AssembleRequestMessage
  | GoblinCoughMessage
  | ErrorMessage;
