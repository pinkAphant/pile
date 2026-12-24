// The workshops keep separate inventories. Only the moving reference frame
// and short-lived events go through the third, stateless socket channel.
export type Seat = "driver" | "engine";
export type Pair = { id: string; seat: Seat };
export type Motion = {
  type: "motion";
  right: number;
  forward: number;
  airborne: boolean;
  wet: boolean;
};
export type Pulse = Motion | { type: "horn" | "turnip" | "lap" };

export function parsePair(id: string | null, seat: string | null): Pair | null {
  return id && /^[a-zA-Z0-9_-]{1,36}$/.test(id) && (seat === "driver" || seat === "engine")
    ? { id, seat } : null;
}

export function acceleration(a: number) {
  return Math.min(16, Math.max(-16, a));
}

export function decodePulse(seat: Seat, raw: string): Pulse | null {
  if (raw.length > 200) return null;
  let data;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!data || typeof data !== "object") return null;
  if (seat === "engine") {
    return data.type === "turnip" || data.type === "lap" ? { type: data.type } : null;
  }
  if (data.type === "horn") return { type: "horn" };
  if (data.type !== "motion" || !Number.isFinite(data.right) || !Number.isFinite(data.forward)
      || typeof data.airborne !== "boolean" || typeof data.wet !== "boolean") return null;
  return {
    type: "motion",
    right: acceleration(data.right),
    forward: acceleration(data.forward),
    airborne: data.airborne,
    wet: data.wet,
  };
}

// Ordered gates on the workshop road. Start at the plaza and return there.
// The final crossing is also the start of the next lap.
export const gates = [[0, 0], [0, 36], [48, 88], [120, 72], [144, 0],
  [120, -72], [48, -88], [0, -36]] as const;

export class Lap {
  next = 0;
  private started = false;

  visit(x: number, z: number) {
    const [gx, gz] = gates[this.next];
    if (Math.hypot(gx - x, gz - z) > 12) return false;
    const complete = this.next === 0 && this.started;
    this.started = true;
    this.next = (this.next + 1) % gates.length;
    return complete;
  }
}
