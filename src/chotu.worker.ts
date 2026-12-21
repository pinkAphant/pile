import { chotuTts, type ChotuOptions } from "./chotuTts";

export interface ChotuWorkerRequest {
  id?: number;
  text?: string;
  options?: ChotuOptions;
  warmup?: boolean;
}

const queue: Required<Pick<ChotuWorkerRequest, "id" | "text" | "options">>[] = [];
let busy = false;

self.onmessage = async ({ data }: MessageEvent<ChotuWorkerRequest>) => {
  if (data.warmup) {
    void chotuTts.ensureLoaded();
    return;
  }
  if (data.id === undefined || !data.text || !data.options) return;

  // Cap backlog to 4 lines so rapid part drops stay responsive
  if (queue.length >= 4) {
    const dropped = queue.shift();
    if (dropped) {
      self.postMessage({ id: dropped.id, skipped: true });
    }
  }
  queue.push({ id: data.id, text: data.text, options: data.options });

  if (busy) return;
  busy = true;
  while (queue.length > 0) {
    const item = queue.shift()!;
    try {
      if (!(await chotuTts.ensureLoaded())) {
        throw new Error("Chotu-TTS model unavailable");
      }
      const result = await chotuTts.synthesize(item.text, item.options);
      if (!result?.samples.length) {
        throw new Error("Empty voice buffer");
      }
      self.postMessage(
        { id: item.id, samples: result.samples, sampleRate: result.sampleRate },
        { transfer: [result.samples.buffer] },
      );
    } catch (err) {
      self.postMessage({ id: item.id, error: String(err) });
    }
  }
  busy = false;
};
