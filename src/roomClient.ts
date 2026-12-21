import PartySocket from "partysocket";
import type {
  ClientMessage,
  GoblinCoughMessage,
  PartDroppedMessage,
  PartEatenMessage,
  RoundStartedMessage,
  ServerMessage,
  SlopDroppedMessage,
  SnapshotMessage,
} from "../shared/protocol";
import {
  activeRound,
  museumRounds,
  roomConnected,
  roomNameSignal,
  roundParts,
} from "./state";

export interface RoomCallbacks {
  onSnapshot: (msg: SnapshotMessage) => void;
  onPartDropped: (msg: PartDroppedMessage) => void;
  onSlopDropped: (msg: SlopDroppedMessage) => void;
  onPartEaten: (msg: PartEatenMessage) => void;
  onRoundStarted: (msg: RoundStartedMessage) => void;
  onGoblinCough: (msg: GoblinCoughMessage) => void;
}

export function getRoomId(): string {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("room")?.trim() || "village";
  return raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "village";
}

let activeSocket: PartySocket | null = null;
const sentEatKeys = new Set<string>();

export function connectVillageRoom(callbacks: RoomCallbacks): () => void {
  const room = getRoomId();
  roomNameSignal.value = room;

  const socket = new PartySocket({
    host: window.location.host,
    party: "village-room",
    room,
    query: { role: "player" },
    minReconnectionDelay: 2000,
    maxReconnectionDelay: 15000,
    reconnectionDelayGrowFactor: 1.6,
  });

  activeSocket = socket;

  const onOpen = () => {
    roomConnected.value = true;
  };

  const onClose = () => {
    roomConnected.value = false;
  };

  const onMessage = (event: MessageEvent) => {
    if (typeof event.data !== "string") return;
    let msg: ServerMessage;
    try {
      msg = JSON.parse(event.data) as ServerMessage;
    } catch {
      return;
    }

    switch (msg.type) {
      case "snapshot": {
        activeRound.value = msg.activeRound;
        roundParts.value = msg.parts;
        museumRounds.value = msg.museum;
        sentEatKeys.clear();
        callbacks.onSnapshot(msg);
        break;
      }
      case "round_started": {
        activeRound.value = msg.round;
        roundParts.value = [];
        sentEatKeys.clear();
        callbacks.onRoundStarted(msg);
        break;
      }
      case "part_dropped": {
        const existing = roundParts.value.filter((p) => p.partId !== msg.part.partId);
        roundParts.value = [...existing, msg.part];
        if (activeRound.value && activeRound.value.id === msg.part.roundId) {
          activeRound.value = {
            ...activeRound.value,
            status:
              roundParts.value.length >= activeRound.value.expectedParts
                ? "eating"
                : activeRound.value.status,
          };
        }
        callbacks.onPartDropped(msg);
        break;
      }
      case "slop_dropped": {
        callbacks.onSlopDropped(msg);
        break;
      }
      case "part_eaten": {
        roundParts.value = roundParts.value.map((p) =>
          p.roundId === msg.roundId && p.partId === msg.partId ? { ...p, eaten: true } : p,
        );
        if (activeRound.value && activeRound.value.id === msg.roundId) {
          const allDropped = activeRound.value.status === "eating";
          activeRound.value = {
            ...activeRound.value,
            status:
              allDropped && msg.totalCount > 0 && msg.eatenCount >= msg.totalCount
                ? "assembling"
                : activeRound.value.status,
          };
        }
        callbacks.onPartEaten(msg);
        break;
      }
      case "assemble_request": {
        if (activeRound.value && activeRound.value.id === msg.roundId) {
          activeRound.value = { ...activeRound.value, status: "assembling" };
        }
        break;
      }
      case "goblin_cough": {
        activeRound.value = msg.round;
        roundParts.value = roundParts.value.map((p) => ({ ...p, eaten: true }));
        museumRounds.value = [
          msg.round,
          ...museumRounds.value.filter((r) => r.id !== msg.round.id),
        ].slice(0, 25);
        callbacks.onGoblinCough(msg);
        break;
      }
      case "error": {
        console.warn("[VillageRoom]", msg.message);
        break;
      }
    }
  };

  socket.addEventListener("open", onOpen);
  socket.addEventListener("close", onClose);
  socket.addEventListener("message", onMessage);

  return () => {
    socket.removeEventListener("open", onOpen);
    socket.removeEventListener("close", onClose);
    socket.removeEventListener("message", onMessage);
    socket.close();
    if (activeSocket === socket) activeSocket = null;
    roomConnected.value = false;
  };
}

export function sendGoblinEat(roundId: string, partId: string): void {
  const key = `${roundId}:${partId}`;
  if (sentEatKeys.has(key)) return;
  sentEatKeys.add(key);

  if (!activeSocket || activeSocket.readyState !== WebSocket.OPEN) {
    sentEatKeys.delete(key);
    return;
  }

  const msg: ClientMessage = {
    type: "goblin_eat",
    roundId,
    partId,
  };
  activeSocket.send(JSON.stringify(msg));
}

export async function requestNextWorkshopRound(): Promise<void> {
  const room = getRoomId();
  await fetch(`/api/rooms/${encodeURIComponent(room)}/seed`, {
    method: "POST",
  }).catch(() => undefined);
}

export async function requestNextScultaRound(slug?: string): Promise<Record<string, unknown> | null> {
  const room = getRoomId();
  const qs = slug ? `?slug=${encodeURIComponent(slug)}` : "";
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(room)}/sculta-seed${qs}`, {
      method: "POST",
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}
