import { useEffect, useRef } from "react";
import type { Seat } from "../shared/insideOut";

// Two same-origin game documents keep their own Kolmo world, camera, and
// physics clock. The only local shortcut is sharing a keyboard.
const keys: Record<string, [Seat, string]> = {
  KeyW: ["driver", "KeyW"], KeyA: ["driver", "KeyA"],
  KeyS: ["driver", "KeyS"], KeyD: ["driver", "KeyD"],
  KeyH: ["driver", "KeyH"], KeyF: ["driver", "KeyF"],
  KeyR: ["driver", "KeyR"], KeyC: ["driver", "KeyC"],
  ArrowUp: ["engine", "ArrowUp"], ArrowLeft: ["engine", "ArrowLeft"],
  ArrowDown: ["engine", "ArrowDown"], ArrowRight: ["engine", "ArrowRight"],
  KeyE: ["engine", "KeyE"], KeyJ: ["engine", "KeyH"],
  Enter: ["engine", "KeyR"], Space: ["engine", "Space"],
};

export function Tandem({ id }: { id: string }) {
  const driver = useRef<HTMLIFrameElement>(null);
  const engine = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const windows = { driver, engine };
    const held = new Set<string>();
    const dispatch = (type: string, input: string) => {
      const [seat, code] = keys[input];
      const target = windows[seat].current?.contentWindow;
      const key = code.startsWith("Key") ? code.slice(3).toLowerCase() : code;
      // Start below window so capture handlers run before Kolmo polls keys.
      target?.document.dispatchEvent(new KeyboardEvent(type, { code, key, bubbles: true }));
    };
    function route(e: KeyboardEvent) {
      if (!e.isTrusted || e.metaKey || e.altKey || e.ctrlKey || !Object.hasOwn(keys, e.code)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.type === "keydown") held.add(e.code);
      else held.delete(e.code);
      dispatch(e.type, e.code);
    }
    const release = () => { held.forEach(code => dispatch("keyup", code)); held.clear(); };
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    function bind(w: Window) {
      w.addEventListener("keydown", route, options);
      w.addEventListener("keyup", route, options);
      w.addEventListener("blur", release, options);
    }
    bind(window);
    for (const ref of [driver, engine]) {
      const frame = ref.current!;
      const connect = () => { if (frame.contentWindow) bind(frame.contentWindow); };
      frame.addEventListener("load", connect, options);
      connect();
    }
    return () => { controller.abort(); release(); };
  }, []);
  return <main className="tandem">
    <iframe ref={driver} title="Pickup driver" src={`/?pair=${id}&seat=driver`} />
    <iframe ref={engine} title="Village inside the engine" src={`/?pair=${id}&seat=engine`} />
  </main>;
}
