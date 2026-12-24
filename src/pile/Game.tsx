import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { board, dropY, target, type Panel } from "./board";
import { Bot, bots, Goblin, Island, Potato } from "./Cast";
import { things } from "./wishes";
import { Thing } from "./Things";
import { Sky } from "./Sky";
import "@fontsource/lilita-one/latin-400.css";
import "@fontsource-variable/nunito";
import "./game.css";

const sky = <Sky />;
const island = <Island />;

function Game() {
  const [game] = useState(board);
  const [view, setView] = useState(game.state);
  const [sound, setSound] = useState(false);
  const [speaker] = useState(() => new Audio());
  const dialog = useRef<HTMLDialogElement>(null);
  const feedButton = useRef<HTMLButtonElement>(null);
  const { pieces, x, count, phase, next, turn, panel, result, best, blocked } =
    view;
  const bot = turn % bots.length;
  const wish = things[next];
  const won = count === target;
  const busy = phase !== "aim";
  const update = () => setView(game.state());
  const feed = () => {
    if (won) game.show("win");
    else game.feed();
    update();
  };
  const show = (p: Panel) => {
    game.show(p);
    update();
  };

  useEffect(() => {
    if (!sound || count === target) return;
    speaker.src = "/wishes/" + wish.name + ".mp3";
    speaker.volume = 0.75;
    void speaker.play().catch((error) => {
      if (error.name !== "AbortError") setSound(false);
    });
    return () => speaker.pause();
  }, [sound, speaker, wish, count]);

  useEffect(() => {
    let frame: number,
      last = performance.now(),
      lag = 0;
    function run(now: number) {
      lag += Math.min(100, now - last);
      last = now;
      if (lag >= 1000 / 60) {
        while (lag >= 1000 / 60) {
          game.tick();
          lag -= 1000 / 60;
        }
        const state = game.state();
        if (!state.panel || !dialog.current?.open) setView(state);
      }
      frame = requestAnimationFrame(run);
    }
    const key = (e: KeyboardEvent) => {
      if (
        e.code !== "Space" ||
        game.state().panel ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey
      )
        return;
      if (
        e.target instanceof HTMLButtonElement &&
        e.target !== feedButton.current
      )
        return;
      e.preventDefault();
      if (!e.repeat) {
        if (game.state().count === target) game.show("win");
        else game.feed();
      }
    };
    window.addEventListener("keydown", key);
    frame = requestAnimationFrame(run);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", key);
    };
  }, [game]);

  useEffect(() => {
    if (panel) dialog.current?.showModal();
    else if (dialog.current?.open) {
      dialog.current.close();
      feedButton.current?.focus({ preventScroll: true });
    }
  }, [panel]);

  return (
    <main className="game">
      {sky}
      <header>
        <h1 aria-label="Pile!">
          PILE<span>!</span>
        </h1>
        <div
          className="score"
          aria-label={`${count} of ${target} on pile. Best ${best}`}
        >
          <div>
            On pile{" "}
            <b>
              {count}
              <small> / {target}</small>
            </b>
          </div>
          <div>
            Best <b>{best}</b>
          </div>
        </div>
        <nav>
          <button
            aria-label="Restart"
            title="Restart"
            onClick={() => show("reset")}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 10a8 8 0 1 1 1 7M4 4v6h6" />
            </svg>
          </button>
          <button
            aria-label="How to play"
            title="How to play"
            onClick={() => show("help")}
          >
            ?
          </button>
        </nav>
      </header>
      <div className="wish" aria-live="polite">
        <button
          title="Bot voices"
          aria-label="Bot voices"
          aria-pressed={sound}
          onClick={() => {
            setSound(!sound);
            feedButton.current?.focus({ preventScroll: true });
          }}
        >
          <svg
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M3 9H7L13 4V20L7 15H3Z"
              fill="currentColor"
              strokeLinejoin="round"
            />
            <path
              d={
                sound
                  ? "M16 9Q19 12 16 15M19 6Q25 12 19 18"
                  : "M17 10l5 5m0-5-5 5"
              }
            />
          </svg>
        </button>
        <svg
          className="speaker"
          key={turn}
          viewBox="-44 -44 88 80"
          aria-hidden="true"
        >
          <Bot bot={busy ? 3 : bot} />
        </svg>
        <div>
          <strong>{busy ? "Bolt" : bots[bot]}</strong>
          {won ? "Save some room for dessert!" : busy ? wish.reply : wish.wish}
        </div>
      </div>
      <div className="stage" onClick={feed}>
        <svg
          className="world"
          viewBox="0 0 520 590"
          aria-label="Bolt the builder glides over a floating island. Feed to drop at the dotted line."
        >
          {island}
          {!won && (
            <g transform={`translate(${x} 0)`}>
              {phase !== "fall" && (
                <>
                  <path
                    d={`M0 155V485`}
                    stroke="#fff"
                    strokeWidth="5"
                    strokeDasharray="2 12"
                    strokeLinecap="round"
                  />
                  <path
                    d="M-9 473l9 9 9-9"
                    fill="none"
                    stroke="white"
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d={`M-26 77L${-wish.w / 2 - 8} 158H${wish.w / 2 + 8}L26 77Z`}
                    fill="#eefffd"
                    opacity=".45"
                  />
                  <g
                    transform={`translate(0 ${dropY})`}
                    opacity={phase === "build" ? 1 : blocked ? 0.2 : 0.73}
                  >
                    <Thing id={next} />
                  </g>
                </>
              )}
              <g transform="translate(0 48)">
                <Bot bot={3} />
                {phase === "build" && (
                  <g stroke="#fff" strokeWidth="6" strokeLinecap="round">
                    <path d="M-49 18l-13 9m110-9 13 9M-49 0h-20m117 0h20" />
                  </g>
                )}
              </g>
            </g>
          )}
          {pieces.map(({ id, body }) => (
            <g
              key={body.id}
              transform={`translate(${body.position.x} ${body.position.y}) rotate(${(body.angle * 180) / Math.PI})`}
            >
              <Thing id={id} />
            </g>
          ))}
          {!count && !busy && !result && (
            <text x="260" y="416" className="hint">
              Stack {target} things here!
            </text>
          )}
          {!won && result && (
            <text x="260" y="335" className="result">
              {result}
            </text>
          )}
        </svg>
      </div>
      <footer>
        <div className="goblin">
          <Goblin eating={phase === "build"} />
        </div>
        <div className="action">
          <button
            className="feed"
            ref={feedButton}
            onClick={feed}
            aria-disabled={busy || blocked}
          >
            <span className={phase === "build" ? "toss" : ""}>
              <Potato />
            </span>
            {won
              ? "You win!"
              : phase === "build"
                ? "Chomp!"
                : busy
                  ? "Building…"
                  : blocked
                    ? "No room!"
                    : "Feed Goblin"}
          </button>
          <p>
            {won
              ? "Tap to play again"
              : busy
                ? "Let's see if it sticks…"
                : "Tap or press Space to drop"}
          </p>
        </div>
        <span className="sr" role="status">
          {result} {count} of {target} stacked
        </span>
      </footer>
      <dialog
        ref={dialog}
        onCancel={(e) => {
          e.preventDefault();
          show(null);
        }}
        aria-labelledby="title"
      >
        <h2 id="title">
          {panel === "help"
            ? "How to play"
            : panel === "reset"
              ? "Start over?"
              : "Pile complete!"}
        </h2>
        {panel === "help" ? (
          <>
            <p>
              The bots make wishes. Bolt, the little builder in a hard hat,
              makes them real.
            </p>
            <p>
              Watch the dotted line. Tap the sky, feed Potato Goblin, or press
              Space to drop the wish right there.
            </p>
            <p>
              Balance {target} things at once. Anything that falls off stops
              counting. Your pile saves in this browser.
            </p>
            <button onClick={() => show(null)}>Got it</button>
            <a href="?workshop">Open the 3D workshop ↗</a>
          </>
        ) : (
          <>
            <p>
              {panel === "reset"
                ? "Clear this pile and keep your best score?"
                : `You stacked ${target} things in ${turn} wishes. The goblin would like another potato.`}
            </p>
            <button
              onClick={() => {
                game.reset();
                update();
              }}
            >
              {panel === "reset" ? "Start over" : "Play again"}
            </button>
            <button onClick={() => show(null)}>
              {panel === "reset" ? "Cancel" : "See my pile"}
            </button>
          </>
        )}
      </dialog>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Game />);
