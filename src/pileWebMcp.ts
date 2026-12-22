import { useEffect } from "react";
import type { KolmoMcpToolDefinition } from "@pinkaphant/kolmo/mcp";
import {
  getRoomId,
  requestNextWorkshopRound,
  sendGoblinEat,
} from "./roomClient";
import {
  activeRound,
  forcedEmote,
  museumRounds,
  roomConnected,
  roundParts,
} from "./state";
import {
  WORKSHOP_VOICE_CAST,
  workshopVoices,
  type WorkshopCharacterId,
} from "./workshopVoices";

interface ModelContextLike {
  registerTool?: (tool: KolmoMcpToolDefinition) => void;
  unregisterTool?: (name: string) => void;
}

declare global {
  interface Window {
    pileMcp?: {
      readonly tools: readonly KolmoMcpToolDefinition[];
      readonly call: (name: string, args?: Record<string, unknown>) => Promise<unknown>;
    };
  }
}

const VALID_EMOTES = new Set([
  "Idle",
  "Walk",
  "Run",
  "Jump",
  "Hop",
  "Strut",
  "Cheer",
  "Action",
  "Tumble",
  "Stand",
]);

const VALID_SPEAKERS = new Set<WorkshopCharacterId>(
  Object.keys(WORKSHOP_VOICE_CAST) as WorkshopCharacterId[],
);

export function createPileWebMcpTools(): readonly KolmoMcpToolDefinition[] {
  return [
    {
      name: "pile_get_room_state",
      description:
        "Read live Potato Goblin VillageRoom state: active telephone round, dropped/eaten parts, and coughed drivable contraptions.",
      inputSchema: {
        type: "object",
        properties: {},
      },
      execute: async () => ({
        roomId: getRoomId(),
        connected: roomConnected.value,
        activeRound: activeRound.value,
        parts: roundParts.value,
        coughedCount: museumRounds.value.length,
        museum: museumRounds.value,
      }),
    },
    {
      name: "pile_summon_workshop_round",
      description:
        "Drop the next 3-part CubicWave sand3d workshop recipe onto the plaza in front of Potato Goblin.",
      inputSchema: {
        type: "object",
        properties: {
          reset: {
            type: "boolean",
            description: "Optional: clear all prior room items before seeding.",
          },
        },
      },
      execute: async (args: Record<string, unknown> | undefined) => {
        const room = getRoomId();
        const qs = args?.reset === true ? "?reset=1" : "";
        const res = await fetch(`/api/rooms/${encodeURIComponent(room)}/seed${qs}`, {
          method: "POST",
        });
        return await res.json();
      },
    },
    {
      name: "pile_speak",
      description:
        "Synthesize character speech in the browser using KingNish/Chotu-TTS (~0.97 MB ONNX) for Turnip Wizard, Teala, Scrap Blacksmith, or Potato Goblin.",
      inputSchema: {
        type: "object",
        properties: {
          speaker: {
            type: "string",
            enum: Array.from(VALID_SPEAKERS),
          },
          text: {
            type: "string",
            description: "Line of dialogue to speak aloud.",
          },
        },
        required: ["speaker", "text"],
      },
      execute: async (args: Record<string, unknown> | undefined) => {
        const speakerRaw = String(args?.speaker ?? "turnip-wizard") as WorkshopCharacterId;
        const speaker: WorkshopCharacterId = VALID_SPEAKERS.has(speakerRaw)
          ? speakerRaw
          : "turnip-wizard";
        const text = String(args?.text ?? "").trim();
        workshopVoices.speak(speaker, text, { interrupt: true, force: true });
        return { ok: true, speaker, text };
      },
    },
    {
      name: "pile_feed_goblin_part",
      description:
        "Feed an active round partId (or 'all' uneaten parts) into Potato Goblin's mouth gate to trigger vehicle assembly and cough-out.",
      inputSchema: {
        type: "object",
        properties: {
          partId: {
            type: "string",
            description: "Target partId from pile_get_room_state, or 'all' to feed every uneaten part.",
          },
        },
        required: ["partId"],
      },
      execute: async (args: Record<string, unknown> | undefined) => {
        const round = activeRound.value;
        if (!round) {
          throw new Error("No active round in VillageRoom; call pile_summon_workshop_round first.");
        }
        const wanted = String(args?.partId ?? "all").trim();
        const targets =
          wanted === "all"
            ? roundParts.value.filter((p) => !p.eaten).map((p) => p.partId)
            : [wanted];
        const fedParts = targets.filter((pid) => sendGoblinEat(round.id, pid));
        if (fedParts.length === 0 && targets.length > 0) {
          throw new Error("Room WebSocket not connected (or parts already fed).");
        }
        return { roundId: round.id, fedParts };
      },
    },
    {
      name: "pile_trigger_emote",
      description:
        "Trigger one of Potato Goblin's 10 rigged animation clips (Idle, Walk, Run, Jump, Hop, Strut, Cheer, Action, Tumble, Stand).",
      inputSchema: {
        type: "object",
        properties: {
          clip: {
            type: "string",
            enum: Array.from(VALID_EMOTES),
          },
        },
        required: ["clip"],
      },
      execute: async (args: Record<string, unknown> | undefined) => {
        const clip = String(args?.clip ?? "Cheer");
        if (!VALID_EMOTES.has(clip)) {
          throw new Error(`Unsupported clip "${clip}"`);
        }
        forcedEmote.value = clip;
        return { ok: true, clip };
      },
    },
  ];
}

export function PileWebMcpRegistrar(): null {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const tools = createPileWebMcpTools();
    const toolMap = new Map(tools.map((t) => [t.name, t]));
    const ctx =
      ((navigator as unknown as { modelContext?: ModelContextLike }).modelContext ??
        (document as unknown as { modelContext?: ModelContextLike }).modelContext) ||
      null;

    if (typeof ctx?.registerTool === "function") {
      for (const tool of tools) {
        try {
          ctx.registerTool(tool);
        } catch {
          // Ignore duplicate registrations on HMR reload
        }
      }
    }

    window.pileMcp = {
      tools,
      call: async (name: string, args: Record<string, unknown> = {}) => {
        if (name === "pile_summon_workshop_round" && !args.reset) {
          await requestNextWorkshopRound();
          return { ok: true, roomId: getRoomId() };
        }
        const tool = toolMap.get(name);
        if (!tool) throw new Error(`Unknown pile WebMCP tool "${name}"`);
        return await tool.execute(args);
      },
    };

    return () => {
      for (const tool of tools) {
        try {
          ctx?.unregisterTool?.(tool.name);
        } catch {
          // Ignore if host lacks unregisterTool
        }
      }
    };
  }, []);

  return null;
}
