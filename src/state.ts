import { signal } from "@preact/signals-core";
import type {
  RoundPart,
  RoundSummary,
} from "../shared/protocol";

export const characterGlbUrl = signal<string | null>(null);
export const characterYawQuarterTurns = signal<number>(0);
export const forcedEmote = signal<string | null>(null);

export const roomConnected = signal<boolean>(false);
export const roomNameSignal = signal<string>("village");
export const activeRound = signal<RoundSummary | null>(null);
export const roundParts = signal<RoundPart[]>([]);
export const museumRounds = signal<RoundSummary[]>([]);
