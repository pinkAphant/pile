import Matter from "matter-js";
import { things } from "./wishes.ts";

const { Bodies, Composite, Engine } = Matter;
export const target = things.length;
export const dropY = 126;
const key = "pile:wishes:v1";
type Piece = { id: number; x: number; y: number; angle: number };
type Save = { pile: Piece[]; next: number; best: number; turn: number };
export type Panel = "help" | "reset" | "win" | null;

function load(): Save {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      data &&
      [data.next, data.best, data.turn].every(Number.isSafeInteger) &&
      data.turn >= 0 &&
      data.best >= 0 &&
      things[data.next] &&
      Array.isArray(data.pile) &&
      data.pile.length <= target &&
      data.pile.every(
        (p: Piece) =>
          Number.isInteger(p.id) &&
          things[p.id] &&
          [p.x, p.y, p.angle].every(Number.isFinite),
      )
    )
      return data;
  } catch {
    /* Storage is optional. */
  }
  return { next: 0, turn: 0, best: 0, pile: [] };
}

function makeBody({ id, x, y, angle }: Piece) {
  const { w, h, round } = things[id];
  const opts = { angle, friction: 0.83, restitution: 0.12, frictionAir: 0.007 };
  const body = round
    ? Bodies.circle(x, y, w / 2, opts)
    : Bodies.rectangle(x, y, w, h, { ...opts, chamfer: { radius: 6 } });
  return { id, body };
}

export function board() {
  const save = load();
  const engine = Engine.create({
    positionIterations: 10,
    velocityIterations: 8,
    enableSleeping: true,
  });
  const platform = Bodies.rectangle(260, 502, 308, 34, {
    isStatic: true,
    friction: 0.95,
  });
  let pieces = save.pile.map(makeBody);
  Composite.add(engine.world, [platform, ...pieces.map((p) => p.body)]);
  let phase: "aim" | "build" | "fall" = "aim";
  let panel: Panel = pieces.length === target ? "win" : null;
  let x = 260,
    time = 0,
    clock = 0,
    count = pieces.length,
    still = 0;
  let blocked = false;
  let result = "";
  const state = () => ({
    pieces,
    count,
    x,
    blocked,
    phase,
    panel,
    result,
    next: save.next,
    turn: save.turn,
    best: save.best,
  });
  function persist() {
    save.pile = pieces.map(({ id, body }) => ({
      id,
      x: body.position.x,
      y: body.position.y,
      angle: body.angle,
    }));
    try {
      localStorage.setItem(key, JSON.stringify(save));
    } catch {
      /* Private browsing. */
    }
  }
  function feed() {
    if (count === target || panel || phase !== "aim" || blocked) return;
    phase = "build";
    time = 0;
    result = "";
  }
  function finish() {
    const change = pieces.length - count;
    count = pieces.length;
    save.best = Math.max(save.best, count);
    save.turn++;
    result = change > 0 ? "+1" : change < 0 ? "Avalanche!" : "Whoops!";
    if (count === target) panel = "win";
    // Give every design a turn, even if a previous one fell off.
    save.next = (save.next + 1) % target;
    phase = "aim";
    time = still = clock = 0;
    aim();
    persist();
  }
  function aim() {
    x = 260 + Math.sin(clock * (1.36 + count * 0.052)) * 180;
    const { w, h } = things[save.next];
    blocked = pieces.some(
      ({ body: { bounds: b } }) =>
        b.min.y <= dropY + h / 2 + 5 &&
        x + w / 2 > b.min.x &&
        x - w / 2 < b.max.x,
    );
  }
  aim();
  function tick() {
    if (panel || count === target) return;
    time += 1 / 60;
    if (phase === "aim") {
      clock += 1 / 60;
      aim();
      if (time > 1) result = "";
      return;
    }
    if (phase === "build") {
      if (time < 0.32) return;
      const part = makeBody({ id: save.next, x, y: dropY, angle: 0 });
      pieces = [...pieces, part];
      Composite.add(engine.world, part.body);
      phase = "fall";
      time = 0;
    }
    Engine.update(engine, 1000 / 60);
    const gone = pieces.filter((p) => p.body.position.y > 610);
    if (gone.length) {
      for (const p of gone) Composite.remove(engine.world, p.body);
      pieces = pieces.filter((p) => !gone.includes(p));
    }
    still = pieces.every(
      ({ body: b }) => b.speed < 0.16 && b.angularSpeed < 0.01,
    )
      ? still + 1
      : 0;
    if (still >= 15 || time > 5) {
      // A rolling piece may still be moving at the timeout. Don't award airborne points.
      pieces = pieces.filter((p) => {
        if (
          p.body.bounds.min.y < 486 &&
          p.body.bounds.max.x >= 106 &&
          p.body.bounds.min.x <= 414
        )
          return true;
        Composite.remove(engine.world, p.body);
        return false;
      });
      finish();
    }
  }
  function reset() {
    Composite.clear(engine.world, true);
    Engine.clear(engine);
    pieces = [];
    save.next = save.turn = count = time = still = clock = 0;
    phase = "aim";
    panel = null;
    result = "";
    aim();
    persist();
  }
  return {
    state,
    tick,
    reset,
    feed,
    show: (p: Panel) => {
      panel = p;
    },
  };
}
