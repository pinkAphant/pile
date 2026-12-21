/// <reference types="vite/client" />
import * as ort from "onnxruntime-web/wasm";

// Official upstream model & voice embeddings: KingNish/Chotu-TTS-v0.3 (Apache-2.0)
// https://huggingface.co/KingNish/Chotu-TTS-v0.3
export const CHOTU_VOICES = [
  "af_heart",
  "af_bella",
  "af_nicole",
  "bf_emma",
  "am_adam",
  "am_fenrir",
  "am_michael",
  "bm_lewis",
] as const;

export type ChotuVoice = (typeof CHOTU_VOICES)[number];
export type LegacyVoice = "EN_F1" | "EN_F2" | "EN_M1";
export type TtsVoice = ChotuVoice | LegacyVoice;

export type TtsStyle = string | Record<string, number>;

export interface ChotuOptions {
  voice: TtsVoice;
  style: TtsStyle;
  speed?: number;
  pitchSemitones?: number;
  pitchRange?: number;
}

interface ChotuIoSpec {
  name: string;
  type: string;
  shape: (number | string)[];
}

interface ChotuConfig {
  sample_rate: number;
  chunk_size_default: number;
  lookahead_halo_phonemes: number;
  voices: string[];
  io_schema: {
    inputs: ChotuIoSpec[];
    outputs: ChotuIoSpec[];
  };
}

const UNITS = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen",
  "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function numberWords(n: number): string {
  if (n < 20) return UNITS[n] ?? "zero";
  const step = n < 100 ? 10 : 100;
  const prefix =
    step === 10
      ? (TENS[Math.floor(n / 10)] ?? "")
      : `${UNITS[Math.floor(n / 100)] ?? "one"} hundred`;
  return n % step ? `${prefix} ${numberWords(n % step)}` : prefix;
}

export function speechParts(text: string): string[] {
  const normalized = text
    .replace(/[’‘]/g, "'")
    .replace(/\.{3,}/g, "…")
    .replace(/\bV8\b/gi, "vee eight")
    .replace(/\b3D\b/gi, "three dee")
    .replace(/\bGLB\b/gi, "gee el bee")
    .replace(/(\d{1,2}):(\d\d)\b/g, (_, hour: string, minute: string) =>
      `${hour} ${minute === "00" ? "o'clock" : Number(minute) < 10 ? `oh ${Number(minute)}` : minute}`,
    )
    .replace(/\d+/g, (digits) =>
      digits.length > 3 || digits.startsWith("0")
        ? Array.from(digits, (d) => UNITS[Number(d)] ?? "zero").join(" ")
        : numberWords(Number(digits)),
    );
  return normalized.match(/[A-Za-z]+(?:'[A-Za-z]+)*|[,.;:?!—…]/g) ?? [];
}

const CHAR_FALLBACK_IPA: Record<string, string> = {
  a: "æ", b: "b", c: "k", d: "d", e: "ɛ", f: "f", g: "ɡ", h: "h",
  i: "ɪ", j: "ʤ", k: "k", l: "l", m: "m", n: "n", o: "ɑ", p: "p",
  q: "k", r: "ɹ", s: "s", t: "t", u: "ʌ", v: "v", w: "w", x: "ks",
  y: "j", z: "z",
};

const IPA_PAIRS: readonly (readonly [string, string])[] = [
  ["tʃ", "ʧ"],
  ["dʒ", "ʤ"],
  ["eɪ", "A"],
  ["aɪ", "I"],
  ["aʊ", "W"],
  ["ɔɪ", "Y"],
  ["ʲo", "jo"],
  ["ʲə", "jə"],
  ["ʲ", ""],
  ["ɚ", "əɹ"],
  ["g", "ɡ"],
  ["r", "ɹ"],
  ["x", "k"],
  ["ç", "k"],
  ["ɬ", "l"],
  ["̃", ""],
];

function toMisakiIpa(raw: string): string {
  let e = raw;
  for (const [from, to] of IPA_PAIRS) e = e.split(from).join(to);
  e = e.replace(/(\S)\u0329/gu, "ᵊ$1").replace(/\u0329/g, "");
  e = e.replace(/əl(?=[\s;:,.!?—…"“”()]|$)/gu, "ᵊl");
  e = e.replace(/ɐ(?![\s;:,.!?—…"“”()]|$)/gu, "ə");
  e = e
    .split("oʊ").join("O")
    .split("ɜːɹ").join("ɜɹ")
    .split("ɜː").join("ɜɹ")
    .split("ɪə").join("iə")
    .split("ː").join("");
  e = e.split("o").join("ɔ");
  return e.split("ɾ").join("T").split("ʔ").join("t");
}

function isChotuVoice(v: string): v is ChotuVoice {
  return (CHOTU_VOICES as readonly string[]).includes(v);
}

function styleWeight(style: TtsStyle | undefined, key: string): number {
  if (!style) return 0;
  if (typeof style === "string") return style === key ? 1 : 0;
  return Number.isFinite(style[key]) ? (style[key] ?? 0) : 0;
}

function voiceBlendFor(opts: ChotuOptions): Partial<Record<ChotuVoice, number>> {
  const pitch = opts.pitchSemitones ?? 0;
  const soft =
    styleWeight(opts.style, "soft") +
    styleWeight(opts.style, "whisper") +
    styleWeight(opts.style, "tender");
  const grit = styleWeight(opts.style, "angry") + styleWeight(opts.style, "loud");
  const bright = styleWeight(opts.style, "excited") + styleWeight(opts.style, "happy");
  const dry = styleWeight(opts.style, "tired") + styleWeight(opts.style, "sad");

  if (isChotuVoice(opts.voice)) {
    const out: Partial<Record<ChotuVoice, number>> = { [opts.voice]: 1 };
    const fem = opts.voice.startsWith("af_") || opts.voice.startsWith("bf_");
    if (pitch > 1.5) {
      const k = fem ? "af_bella" : "am_adam";
      out[k] = (out[k] ?? 0) + Math.min(0.45, pitch * 0.07);
    }
    if (pitch < -1.5) {
      const k = fem ? "bf_emma" : "bm_lewis";
      out[k] = (out[k] ?? 0) + Math.min(0.45, -pitch * 0.07);
    }
    if (soft > 0.4 && fem) out.af_nicole = (out.af_nicole ?? 0) + Math.min(0.35, soft * 0.2);
    if (grit > 0.4 && !fem) out.am_fenrir = (out.am_fenrir ?? 0) + Math.min(0.4, grit * 0.22);
    return out;
  }

  if (opts.voice === "EN_F1") {
    return {
      af_heart: 1.0 + bright * 0.3,
      bf_emma: 0.25 + dry * 0.55 + Math.max(0, -pitch) * 0.14,
      af_nicole: 0.15 + soft * 0.5,
      af_bella: Math.max(0, pitch) * 0.16,
    };
  }
  if (opts.voice === "EN_F2") {
    return {
      af_bella: 1.0 + bright * 0.45 + Math.max(0, pitch) * 0.15,
      af_heart: 0.3 + soft * 0.3,
      bf_emma: 0.15 + dry * 0.4 + Math.max(0, -pitch) * 0.14,
      af_nicole: soft * 0.35,
    };
  }
  return {
    am_fenrir: 0.75 + grit * 0.6 + Math.max(0, -pitch - 1) * 0.12,
    am_michael: 0.85 + soft * 0.35,
    am_adam: 0.3 + bright * 0.55 + Math.max(0, pitch) * 0.22,
    bm_lewis: 0.2 + dry * 0.6 + Math.max(0, -pitch) * 0.18,
  };
}

function disposeMap(map: Record<string, ort.Tensor> | null | undefined): void {
  if (!map) return;
  for (const t of Object.values(map)) {
    try {
      t.dispose();
    } catch {
      // already disposed
    }
  }
}

class ChotuEngine {
  private session: ort.InferenceSession | null = null;
  private config: ChotuConfig | null = null;
  private vocab: Record<string, number> = {};
  private lexicon = new Map<string, string>();
  private voices = new Map<string, Float32Array>();
  private initPromise: Promise<boolean> | null = null;
  private ready = false;
  private retryAfter = 0;

  async ensureLoaded(): Promise<boolean> {
    if (this.ready) return true;
    if (this.initPromise) return this.initPromise;
    if (Date.now() < this.retryAfter) return false;

    this.initPromise = (async () => {
      try {
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.proxy = false;
        const ortBase = new URL(`${import.meta.env.BASE_URL}ort-chotu/`, self.location.href).href;
        ort.env.wasm.wasmPaths = {
          mjs: `${ortBase}ort-wasm-simd-threaded.mjs`,
          wasm: `${ortBase}ort-wasm-simd-threaded.wasm`,
        };
        const base = import.meta.env.BASE_URL;
        const [cfgRes, vocabRes, lexRes, modelRes, ...voiceRes] = await Promise.all([
          fetch(`${base}chotu/config.json`),
          fetch(`${base}chotu/vocab.json`),
          fetch(`${base}chotu/lexicon.tsv`),
          fetch(`${base}chotu/chotu_tts_v0_3_int8_all.onnx`),
          ...CHOTU_VOICES.map((v) => fetch(`${base}chotu/voices/${v}.bin`)),
        ]);
        if (!cfgRes.ok || !vocabRes.ok || !lexRes.ok || !modelRes.ok) {
          throw new Error(
            `Failed to fetch Chotu assets (${cfgRes.status}/${vocabRes.status}/${lexRes.status}/${modelRes.status})`,
          );
        }
        this.config = (await cfgRes.json()) as ChotuConfig;
        this.vocab = (await vocabRes.json()) as Record<string, number>;

        const lexText = await lexRes.text();
        const lines = lexText.split("\n");
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]!;
          const tab = line.indexOf("\t");
          if (tab > 0) {
            const word = line.slice(0, tab).trim().toLowerCase();
            const ipa = line.slice(tab + 1).trim();
            if (word && ipa && !this.lexicon.has(word)) this.lexicon.set(word, ipa);
          }
        }

        for (let i = 0; i < CHOTU_VOICES.length; i++) {
          const res = voiceRes[i]!;
          const vName = CHOTU_VOICES[i]!;
          if (!res.ok) throw new Error(`Failed to fetch Chotu voice ${vName} (${res.status})`);
          this.voices.set(vName, new Float32Array(await res.arrayBuffer()));
        }

        const modelBuf = await modelRes.arrayBuffer();
        this.session = await ort.InferenceSession.create(modelBuf, {
          executionProviders: ["wasm"],
          enableCpuMemArena: false,
          enableMemPattern: false,
        });
        this.ready = true;
        return true;
      } catch (err) {
        console.warn("[ChotuTTS] Load failed:", err);
        this.initPromise = null;
        this.retryAfter = Date.now() + 2500;
        return false;
      }
    })();

    return this.initPromise;
  }

  blendVoices(weights: Partial<Record<ChotuVoice, number>>): Float32Array {
    const out = new Float32Array(224);
    let total = 0;
    for (const [name, w] of Object.entries(weights)) {
      const vec = this.voices.get(name);
      if (!vec || !Number.isFinite(w) || (w ?? 0) <= 0) continue;
      total += w!;
      for (let i = 0; i < 224; i++) out[i]! += (vec[i] ?? 0) * w!;
    }
    if (total === 0) {
      const fallback = this.voices.get("af_heart");
      if (fallback) out.set(fallback);
      return out;
    }
    for (let i = 0; i < 224; i++) out[i]! /= total;
    return out;
  }

  private phonemizeWord(word: string): string {
    const clean = word.toLowerCase().replace(/[^a-z']/g, "");
    if (!clean) return "";
    const hit = this.lexicon.get(clean) ?? this.lexicon.get(clean.replace(/'/g, ""));
    if (hit) return hit.replace(/\s+/g, "");
    return clean
      .replace(/'/g, "")
      .split("")
      .map((ch) => CHAR_FALLBACK_IPA[ch] ?? "")
      .join("");
  }

  private encodeText(text: string): BigInt64Array {
    const parts = speechParts(text);
    let raw = "";
    let afterWord = false;
    for (const part of parts) {
      if (/^[,.;:?!—…]$/.test(part)) {
        raw += part;
        afterWord = false;
        continue;
      }
      const w = this.phonemizeWord(part);
      if (!w) continue;
      if (afterWord) raw += " ";
      raw += w;
      afterWord = true;
    }
    const ipa = toMisakiIpa(raw);
    const ids: bigint[] = [0n];
    for (const ch of ipa) {
      const id = this.vocab[ch];
      if (id !== undefined) ids.push(BigInt(id));
    }
    ids.push(0n);
    return BigInt64Array.from(ids);
  }

  async synthesize(
    text: string,
    opts: ChotuOptions,
  ): Promise<{ samples: Float32Array; sampleRate: number } | null> {
    if (!this.ready || !this.session || !this.config) return null;
    const ids = this.encodeText(text);
    if (ids.length <= 2) return null;

    const voiceVec = this.blendVoices(voiceBlendFor(opts));
    const fixed = new Set(["phoneme_chunk", "voice_vec", "commit_len"]);
    const stateSpecs = this.config.io_schema.inputs.filter((inp) => !fixed.has(inp.name));
    const stateNames = stateSpecs.map((inp) => inp.name);
    const outputNames = this.config.io_schema.outputs.map((out) => out.name);

    let states: Record<string, ort.Tensor> = {};
    for (const spec of stateSpecs) {
      const dims = spec.shape.map((d) => (typeof d === "number" ? d : 1));
      const size = dims.reduce((a, b) => a * b, 1);
      states[spec.name] = spec.type.includes("int64")
        ? new ort.Tensor("int64", new BigInt64Array(size), dims)
        : new ort.Tensor("float32", new Float32Array(size), dims);
    }

    const voiceTensor = new ort.Tensor("float32", voiceVec, [1, 224]);
    const chunks: Float32Array[] = [];
    let totalSamples = 0;
    let step = 0;

    try {
      for (let pos = 0; pos < ids.length; ) {
        const commit = Math.min(step === 0 ? 4 : 64, ids.length - pos);
        const lookahead = step === 0 ? 4 : this.config.lookahead_halo_phonemes || 8;
        const slice = ids.subarray(pos, Math.min(ids.length, pos + commit + lookahead));
        const chunkTensor = new ort.Tensor("int64", slice, [1, slice.length]);
        const commitTensor = new ort.Tensor("int64", BigInt64Array.from([BigInt(commit)]), [1]);
        const prevStates = states;

        let out: ort.InferenceSession.ReturnType;
        try {
          out = await this.session.run({
            phoneme_chunk: chunkTensor,
            voice_vec: voiceTensor,
            commit_len: commitTensor,
            ...prevStates,
          });
        } finally {
          chunkTensor.dispose();
          commitTensor.dispose();
        }

        const nextStates: Record<string, ort.Tensor> = {};
        for (let i = 0; i < stateNames.length; i++) {
          const sName = stateNames[i]!;
          const outName = outputNames[i + 1];
          if (outName && out[outName]) {
            nextStates[sName] = out[outName]!;
          }
        }
        states = nextStates;
        disposeMap(prevStates);

        const audioName = outputNames[0];
        const audioTensor = audioName ? out[audioName] : undefined;
        const audio = audioTensor?.data as Float32Array | undefined;
        if (audio?.length) {
          const copy = new Float32Array(audio.length);
          for (let i = 0; i < audio.length; i++) {
            const s = audio[i] ?? 0;
            copy[i] = s < -1 ? -1 : s > 1 ? 1 : s;
          }
          chunks.push(copy);
          totalSamples += copy.length;
        }
        try {
          audioTensor?.dispose();
        } catch {
          // ignore
        }

        pos += commit;
        step++;
      }
    } finally {
      disposeMap(states);
      try {
        voiceTensor.dispose();
      } catch {
        // ignore
      }
    }

    if (!totalSamples) return null;
    const samples = new Float32Array(totalSamples);
    let offset = 0;
    for (const c of chunks) {
      samples.set(c, offset);
      offset += c.length;
    }
    return { samples, sampleRate: this.config.sample_rate };
  }
}

export const chotuTts = new ChotuEngine();
