import { signal } from "@preact/signals-core";
import type { ChotuOptions } from "./chotuTts";
import type { Vec3 } from "../shared/protocol";

export type WorkshopCharacterId =
  | "turnip-wizard"
  | "teala-parts"
  | "scrap-blacksmith"
  | "potato-goblin";

export const activeSpeakerSignal = signal<WorkshopCharacterId | null>(null);
/** Quiet by default so movement/events never synthesize audio unless unmuted with `M` or called via WebMCP. */
export const voiceMutedSignal = signal<boolean>(true);

export const WORKSHOP_VOICE_CAST: Record<
  WorkshopCharacterId,
  {
    readonly displayName: string;
    readonly defaultPos: Vec3;
    readonly options: ChotuOptions;
  }
> = {
  "turnip-wizard": {
    displayName: "Turnip Wizard",
    defaultPos: [-4.6, 2.2, -1.4],
    options: {
      voice: "bm_lewis",
      style: { tender: 0.4 },
      pitchSemitones: -1.0,
      speed: 1.0,
    },
  },
  "teala-parts": {
    displayName: "Teala",
    defaultPos: [4.6, 2.2, -1.2],
    options: {
      voice: "af_bella",
      style: { happy: 0.5 },
      pitchSemitones: 1.0,
      speed: 1.02,
    },
  },
  "scrap-blacksmith": {
    displayName: "Scrap Blacksmith",
    defaultPos: [-4.5, 2.2, -5.2],
    options: {
      voice: "am_fenrir",
      style: { loud: 0.6 },
      pitchSemitones: -2.5,
      speed: 0.98,
    },
  },
  "potato-goblin": {
    displayName: "Potato Goblin",
    defaultPos: [0, 2.2, 4.2],
    options: {
      voice: "am_adam",
      style: { excited: 0.6 },
      pitchSemitones: 3.0,
      speed: 1.05,
    },
  },
};

interface PendingSpeech {
  readonly id: number;
  readonly speaker: WorkshopCharacterId;
  readonly options: ChotuOptions;
  samples?: Float32Array;
  sampleRate?: number;
}

class WorkshopVoiceDirector {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private worker: Worker | null = null;
  private nextId = 1;
  private playQueue: PendingSpeech[] = [];
  private pendingById = new Map<number, PendingSpeech>();
  private playing = false;
  private currentSource: AudioBufferSourceNode | null = null;
  private unlocked = false;

  constructor() {
    if (typeof window !== "undefined") {
      const unlock = () => {
        if (this.unlocked) return;
        this.unlocked = true;
        window.removeEventListener("pointerdown", unlock);
        window.removeEventListener("keydown", unlock);
        void this.pumpPlayback();
      };
      window.addEventListener("pointerdown", unlock, { once: true, passive: true });
      window.addEventListener("keydown", unlock, { once: true, passive: true });
    }
  }

  toggleMute(): boolean {
    const next = !voiceMutedSignal.value;
    voiceMutedSignal.value = next;
    if (next) {
      this.stopAll();
    } else {
      this.ensureAudioContext();
      this.ensureWorker()?.postMessage({ warmup: true });
    }
    return next;
  }

  stopAll(): void {
    this.playQueue = [];
    this.pendingById.clear();
    if (this.currentSource) {
      try {
        this.currentSource.stop();
        this.currentSource.disconnect();
      } catch {
        // ignore
      }
      this.currentSource = null;
    }
    this.playing = false;
    activeSpeakerSignal.value = null;
  }

  speak(
    speaker: WorkshopCharacterId,
    text: string,
    opts?: { interrupt?: boolean; force?: boolean; overrideOptions?: Partial<ChotuOptions> },
  ): void {
    if (typeof window === "undefined") return;
    if (voiceMutedSignal.value && !opts?.force) return;
    const trimmed = text.trim();
    if (!trimmed) return;

    if (opts?.interrupt) {
      this.stopAll();
    }

    const cast = WORKSHOP_VOICE_CAST[speaker];
    const mergedOptions: ChotuOptions = {
      ...cast.options,
      ...opts?.overrideOptions,
    };

    const worker = this.ensureWorker();
    if (!worker) return;

    while (this.playQueue.length >= 2) {
      const dropped = this.playQueue.shift();
      if (dropped) this.pendingById.delete(dropped.id);
    }

    const id = this.nextId++;
    const item: PendingSpeech = {
      id,
      speaker,
      options: mergedOptions,
    };
    this.playQueue.push(item);
    this.pendingById.set(id, item);

    worker.postMessage({
      id,
      text: trimmed.slice(0, 180),
      options: mergedOptions,
    });
  }

  private ensureAudioContext(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === "suspended" && this.unlocked) {
        void this.ctx.resume();
      }
      return this.ctx;
    }
    if (typeof window === "undefined") return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.75;
    this.masterGain.connect(this.ctx.destination);
    return this.ctx;
  }

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    if (typeof Worker === "undefined") return null;
    const worker = new Worker(new URL("./chotu.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({
      data,
    }: MessageEvent<{
      id: number;
      samples?: Float32Array;
      sampleRate?: number;
      error?: string;
      skipped?: boolean;
    }>) => {
      const entry = this.pendingById.get(data.id);
      if (!entry) return;
      if (data.error || data.skipped || !data.samples || !data.sampleRate) {
        this.pendingById.delete(data.id);
        this.playQueue = this.playQueue.filter((q) => q.id !== data.id);
        void this.pumpPlayback();
        return;
      }
      entry.samples = data.samples;
      entry.sampleRate = data.sampleRate;
      void this.pumpPlayback();
    };
    worker.onerror = (e) => {
      console.warn("[WorkshopVoices] Chotu worker error:", e.message || e);
    };
    this.worker = worker;
    return worker;
  }

  private async pumpPlayback(): Promise<void> {
    if (this.playing) return;
    const head = this.playQueue[0];
    if (!head || !head.samples || !head.sampleRate) return;

    const ctx = this.ensureAudioContext();
    if (!ctx || !this.masterGain) return;
    if (ctx.state === "suspended") {
      if (!this.unlocked) return;
      try {
        await ctx.resume();
      } catch {
        return;
      }
    }

    this.playQueue.shift();
    this.pendingById.delete(head.id);
    this.playing = true;
    activeSpeakerSignal.value = head.speaker;

    const buffer = ctx.createBuffer(1, head.samples.length, head.sampleRate);
    buffer.getChannelData(0).set(head.samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = Math.max(0.88, Math.min(1.18, head.options.speed ?? 1.0));
    if (source.detune && head.options.pitchSemitones) {
      source.detune.value = head.options.pitchSemitones * 85;
    }
    source.connect(this.masterGain);

    this.currentSource = source;
    source.onended = () => {
      if (this.currentSource === source) {
        this.currentSource = null;
      }
      this.playing = false;
      if (activeSpeakerSignal.value === head.speaker) {
        activeSpeakerSignal.value = null;
      }
      void this.pumpPlayback();
    };
    source.start();
  }
}

export const workshopVoices = new WorkshopVoiceDirector();
