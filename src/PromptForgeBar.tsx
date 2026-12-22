import { useEffect, useRef, useState } from "react";
import {
  checkLocalDustBridge,
  sendImageToLocalDustBridge,
  sendTextToLocalDustBridge,
} from "./dustBridge";
import { sendGoblinEat } from "./roomClient";
import { activeRound, roundParts } from "./state";

export function PromptForgeBar() {
  const [text, setText] = useState("");
  const [target, setTarget] = useState<"round" | "slop">("round");
  const [dustOnline, setDustOnline] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const inField =
        el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (!inField && e.key === "/") {
        e.preventDefault();
        if (document.pointerLockElement) {
          document.exitPointerLock();
        }
        inputRef.current?.focus();
      } else if (inField && e.key === "Escape") {
        (el as HTMLElement).blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    let alive = true;
    checkLocalDustBridge().then((res) => {
      if (alive) setDustOnline(res.ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  const stopGameKeyPropagation = (e: React.KeyboardEvent) => {
    e.stopPropagation();
  };

  const runPrompt = async (promptValue: string) => {
    if (busy) return;
    const prompt = promptValue.trim();
    if (!prompt) return;

    setBusy(true);
    setStatus("Dust 2B compiling...");
    try {
      const res = await sendTextToLocalDustBridge(prompt, target);
      setDustOnline(true);
      setStatus(`Dust 2B compiled (${res.compileSeconds ?? "?"}s)`);
      setText("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setDustOnline(false);
      const isOffline = /failed to fetch|load failed|networkerror/i.test(msg);
      setStatus(
        isOffline
          ? "Dust 2B offline (127.0.0.1:5180) — run bots/dust_m1_bridge.py --serve"
          : `Error: ${msg.slice(0, 100)}`,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runPrompt(text);
  };

  const handleAssembleNow = () => {
    const round = activeRound.value;
    if (!round) {
      setStatus("No active round parts on plaza");
      return;
    }
    const uneaten = roundParts.value.filter((p) => !p.eaten);
    if (uneaten.length === 0) {
      setStatus("Round already assembled — press E near vehicle to drive");
      return;
    }
    let sent = 0;
    for (const p of uneaten) {
      if (sendGoblinEat(round.id, p.partId)) sent++;
    }
    setStatus(
      sent > 0
        ? "Assembled vehicle — press E to drive"
        : "Room disconnected — wait to reconnect and retry",
    );
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || busy) return;
    setBusy(true);
    setStatus(`Dust 2B reading ${file.name}...`);
    try {
      const res = await sendImageToLocalDustBridge(file, target);
      setDustOnline(true);
      setStatus(`Compiled ${file.name} (${res.compileSeconds ?? "?"}s)`);
    } catch {
      setDustOnline(false);
      setStatus("Start bots/dust_m1_bridge.py --serve on M1 for image-to-3D");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      onKeyDown={stopGameKeyPropagation}
      onKeyUp={stopGameKeyPropagation}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: "fixed",
        left: 14,
        bottom: 14,
        zIndex: 40,
        display: "flex",
        flexDirection: "column",
        gap: 6,
        maxWidth: "min(620px, calc(100vw - 28px))",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: 12,
        color: "#e2e8f0",
      }}
    >
      <form
        onSubmit={handleSubmit}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          background: "rgba(15, 23, 42, 0.86)",
          border: "1px solid rgba(148, 163, 184, 0.28)",
          borderRadius: 8,
          padding: "5px 7px",
          boxShadow: "0 10px 30px rgba(0, 0, 0, 0.35)",
          backdropFilter: "blur(8px)",
        }}
      >
        <input
          ref={inputRef}
          type="text"
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          placeholder="Prompt local Dust 2B or drop image (/ to focus)"
          style={{
            flex: 1,
            minWidth: 190,
            background: "transparent",
            border: "none",
            outline: "none",
            color: "#f8fafc",
            fontFamily: "inherit",
            fontSize: 12,
          }}
        />

        <span
          title="Local M1 Dust 2B bridge status (127.0.0.1:5180)"
          style={{
            background: "rgba(109, 40, 217, 0.55)",
            color: "#e2e8f0",
            border: "1px solid rgba(148, 163, 184, 0.25)",
            borderRadius: 5,
            padding: "3px 7px",
            fontSize: 11,
            whiteSpace: "nowrap",
          }}
        >
          {dustOnline === true ? "Dust 2B ●" : dustOnline === false ? "Dust 2B ○" : "Dust 2B"}
        </span>

        <button
          type="button"
          onClick={() => setTarget((t) => (t === "round" ? "slop" : "round"))}
          title="Toggle output: Vehicle round vs single physics Prop"
          style={{
            background: "rgba(51, 65, 85, 0.85)",
            color: "#cbd5e1",
            border: "1px solid rgba(148, 163, 184, 0.22)",
            borderRadius: 5,
            padding: "3px 7px",
            cursor: "pointer",
            fontFamily: "inherit",
            fontSize: 11,
          }}
        >
          {target === "round" ? "Vehicle" : "Prop"}
        </button>

        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          title="Upload image for local M1 Dust 2B image-to-3D"
          style={{
            background: "rgba(30, 41, 59, 0.8)",
            color: "#cbd5e1",
            border: "1px solid rgba(148, 163, 184, 0.22)",
            borderRadius: 5,
            padding: "3px 7px",
            cursor: "pointer",
            fontFamily: "inherit",
            fontSize: 11,
          }}
        >
          Img
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          onChange={handleImagePick}
          style={{ display: "none" }}
        />

        <button
          type="submit"
          disabled={busy}
          style={{
            background: "#0284c7",
            color: "#fff",
            border: "none",
            borderRadius: 5,
            padding: "3px 9px",
            cursor: "pointer",
            fontFamily: "inherit",
            fontSize: 11,
            fontWeight: 600,
          }}
        >
          {busy ? "..." : "Build"}
        </button>

        <button
          type="button"
          onClick={handleAssembleNow}
          title="One-click eat & assemble active plaza parts into a driveable vehicle (RSI helper)"
          style={{
            background: "rgba(21, 128, 61, 0.85)",
            color: "#f0fdf4",
            border: "1px solid rgba(134, 239, 172, 0.25)",
            borderRadius: 5,
            padding: "3px 7px",
            cursor: "pointer",
            fontFamily: "inherit",
            fontSize: 11,
          }}
        >
          Assemble
        </button>
      </form>

      {status && (
        <div
          style={{
            fontSize: 11,
            color: "#94a3b8",
            background: "rgba(15, 23, 42, 0.72)",
            padding: "2px 8px",
            borderRadius: 5,
            alignSelf: "flex-start",
          }}
        >
          {status}
        </div>
      )}
    </div>
  );
}
