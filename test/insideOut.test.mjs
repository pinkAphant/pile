import assert from "node:assert/strict";
import test from "node:test";
import { decodePulse, gates, Lap, parsePair } from "../shared/insideOut.ts";

test("only explicit pair links opt into nested rooms", () => {
  assert.deepEqual(parsePair("moon-juice_48", "engine"), { id: "moon-juice_48", seat: "engine" });
  for (const id of [null, "", "/village", "has space", "A".repeat(37)]) {
    assert.equal(parsePair(id, "driver"), null);
  }
  assert.equal(parsePair("apple", "both"), null);
});

test("the link accepts only its own direction and no workshop operations", () => {
  for (const [seat, other, types] of [["driver", "engine", ["horn"]], ["engine", "driver", ["turnip", "lap"]]]) {
    for (const type of types) {
      const payload = JSON.stringify({ type, extra: "ignore" });
      assert.deepEqual(decodePulse(seat, payload), { type });
      assert.equal(decodePulse(other, payload), null);
    }
    for (const bad of ["null", "{", "[]", '{"type":"goblin_eat"}', " ".repeat(220)]) {
      assert.equal(decodePulse(seat, bad), null);
    }
  }
});

test("reject malformed motion and clamp impacts on both axes", () => {
  const packet = { type: "motion", right: -35, forward: 67, airborne: true, wet: false };
  assert.deepEqual(decodePulse("driver", JSON.stringify(packet)), { ...packet, right: -16, forward: 16 });
  assert.equal(decodePulse("engine", JSON.stringify(packet)), null);
  for (const invalid of [{ wet: 1 }, { airborne: undefined }, { forward: null }, { right: "0" }]) {
    assert.equal(decodePulse("driver", JSON.stringify({ ...packet, ...invalid })), null);
  }
});

test("plaza, shortcuts, and repeated gate contacts never pay for a lap", () => {
  const lap = new Lap();
  for (const gate of [gates[0], gates[0], gates[4], gates[7], gates[0]]) {
    assert.equal(lap.visit(...gate), false);
  }
  for (let n = 0; n < 2; n++) {
    for (const gate of gates.slice(1)) assert.equal(lap.visit(...gate), false);
    assert.equal(lap.visit(0, 0), true);
    assert.equal(lap.visit(0, 0), false);
  }
});
