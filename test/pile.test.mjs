import assert from "node:assert/strict";
import test from "node:test";
import { board, target } from "../src/pile/board.ts";

function storage(initial = null) {
  let value = initial;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => value,
      setItem: (_, next) => {
        value = next;
      },
    },
  });
}

function drop(game, x) {
  for (
    let i = 0;
    i < 320 && (Math.abs(game.state().x - x) > 3 || game.state().blocked);
    i++
  )
    game.tick();
  game.feed();
  assert.equal(game.state().phase, "build");
  game.feed();
  for (let i = 0; i < 340 && game.state().phase !== "aim"; i++) game.tick();
  assert.equal(game.state().phase, "aim");
  return game.state().count;
}

test("pause freezes aim, feeding locks it, and a double feed builds only once", () => {
  storage();
  const game = board();
  game.show("help");
  game.tick();
  game.feed();
  assert.equal(game.state().x, 260);
  assert.equal(game.state().phase, "aim");
  game.show(null);
  assert.equal(drop(game, 260), 1);
  assert.equal(game.state().turn, 1);
  const resumed = board();
  assert.equal(resumed.state().count, 1);
  assert.equal(resumed.state().next, 1);
  resumed.reset();
  assert.equal(board().state().count, 0);
  assert.equal(board().state().best, 1);
});

test("a missed drop advances the wish but earns no points", () => {
  storage("invalid");
  const game = board();
  assert.equal(drop(game, 440), 0);
  assert.equal(game.state().turn, 1);
  assert.equal(game.state().pieces.length, 0);
});

test("a pile can tumble and recover to a win through normal timed drops", () => {
  storage();
  const game = board();
  const aims = [165, 264, 355, 260, 160, 365, 165, 260, 368, 258, 160, 357];
  let tumbled = false;
  for (let i = 0; i < 36 && !game.state().panel; i++) {
    const before = game.state().count;
    if (drop(game, aims[i % aims.length]) < before) tumbled = true;
  }
  assert.ok(tumbled);
  assert.equal(game.state().count, target);
  assert.equal(game.state().panel, "win");
  assert.equal(board().state().panel, "win");
  game.reset();
  assert.equal(game.state().panel, null);
  assert.equal(drop(game, 260), 1);
});
