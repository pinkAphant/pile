import { useEffect, useRef, useState } from "react";
import { SCULTA_PROMPT_PRESETS } from "../worker/promptToSculta";
import { sendGoblinEat } from "./roomClient";
import {
  checkLocalDustBridge,
  sendImageToLocalDustBridge,
  sendTextToLocalDustBridge,
  yeetScultaToRoom,
} from "./scultaBrowser";
import { activeRound, roundParts } from "./state";

export function PromptForgeBar() {
  const [text, setText] = useState("");
  const [target, setTarget] = useState<"round" | "slop">("round");
  const [backend, setBackend] = useState<"sculta" | "dust">("sculta");
  const [showCode, setShowCode] = useState(false);
  const [showBriefs, setShowBriefs] = useState(false);
  const [dustOnline, setDustOnline] = useState<boolean | null>(null);
  const [codeDraft, setCodeDraft] = useState(
    `part = box(0.72, 1.15, 0.36, z0=0.0)\n  | bevel(all, 0.08, segs=2)\n  | shell(0.055, open_top=true)\n  | mat("steel", color=(0.35, 0.45, 0.58), metallic=0.75, roughness=0.28)`,
  );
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
    if (backend !== "dust") return;
    let alive = true;
    checkLocalDustBridge().then((res) => {
      if (alive) setDustOnline(res.ok);
    });
    return () => {
      alive = false;
    };
  }, [backend]);

  const stopGameKeyPropagation = (e: React.KeyboardEvent) => {
    e.stopPropagation();
  };

  const runPrompt = async (promptValue: string, modeOverride?: "round" | "slop") => {
    if (busy) return;
    const mode = modeOverride ?? target;
    const prompt = promptValue.trim();
    if (!prompt && !showCode) return;

    setBusy(true);
    setStatus("Compiling...");
    try {
      if (showCode && !prompt) {
        const res = await yeetScultaToRoom({
          kind: "slop",
          label: "Custom Sculta CAD",
          code: codeDraft,
        });
        setStatus(
          `Spawned (${res.verts ?? "?"}V, ${Number(res.elapsedMs ?? 0).toFixed(1)}ms)`,
        );
      } else if (backend === "dust") {
        const res = await sendTextToLocalDustBridge(prompt, mode);
        setDustOnline(true);
        setStatus(`Dust 2B compiled (${res.compileSeconds ?? "?"}s)`);
        setText("");
      } else {
        const res = await yeetScultaToRoom({
          kind: mode,
          prompt,
        });
        if (typeof res.generatedCode === "string" && res.generatedCode.trim()) {
          setCodeDraft(res.generatedCode);
        }
        const warnings = Array.isArray(res.warnings) ? (res.warnings as string[]) : [];
        const warnSuffix = warnings.length > 0 ? ` · warn: ${warnings[0]}` : "";
        const parts = Array.isArray(res.parts) ? res.parts.length : 1;
        setStatus(
          mode === "round" && !/^@prop\b/i.test(prompt)
            ? `Dropped ${parts} parts — walk over or click Assemble${warnSuffix}`
            : `Spawned prop (${Number(res.elapsedMs ?? 0).toFixed(1)}ms)${warnSuffix}`,
        );
        setText("");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (backend === "dust") setDustOnline(false);
      setStatus(
        backend === "dust" && msg.includes("Failed to fetch")
          ? "Dust 2B offline (127.0.0.1:5180) — switch to Sculta or run bots/dust_m1_bridge.py --serve"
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
    for (const p of uneaten) {
      sendGoblinEat(round.id, p.partId);
    }
    setStatus("Assembled vehicle — press E to drive");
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
      {showBriefs && (
        <div
          style={{
            background: "rgba(15, 23, 42, 0.90)",
            border: "1px solid rgba(148, 163, 184, 0.28)",
            borderRadius: 8,
            padding: 8,
            display: "flex",
            flexDirection: "column",
            gap: 6,
            backdropFilter: "blur(8px)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ color: "#94a3b8", fontSize: 11 }}>
              Structured Briefs (@vehicle / @prop · body, color, finish, nose, top, teeth)
            </span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {SCULTA_PROMPT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                disabled={busy}
                onClick={() => {
                  setTarget(preset.target);
                  setText(preset.brief);
                  setBackend("sculta");
                  inputRef.current?.focus();
                }}
                style={{
                  background: "rgba(30, 41, 59, 0.92)",
                  color: "#e2e8f0",
                  border: "1px solid rgba(148, 163, 184, 0.25)",
                  borderRadius: 5,
                  padding: "3px 8px",
                  cursor: "pointer",
                  fontFamily: "inherit",
                  fontSize: 11,
                }}
                title={preset.brief}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div style={{ color: "#64748b", fontSize: 10.5 }}>
            Example: @vehicle Rally Wagon | body=wide color=amber finish=metal nose=plow top=wing
          </div>
        </div>
      )}

      {showCode && (
        <div
          style={{
            background: "rgba(15, 23, 42, 0.90)",
            border: "1px solid rgba(148, 163, 184, 0.28)",
            borderRadius: 8,
            padding: 8,
            display: "flex",
            flexDirection: "column",
            gap: 6,
            backdropFilter: "blur(8px)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ color: "#94a3b8", fontSize: 11 }}>Sculta-Pipe CAD (WASM ~15ms)</span>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await yeetScultaToRoom({
                    kind: "slop",
                    label: "Edited Sculta CAD",
                    code: codeDraft,
                  });
                  setStatus(
                    `Compiled ${res.verts ?? "?"}V in ${Number(res.elapsedMs ?? 0).toFixed(1)}ms`,
                  );
                } catch (err) {
                  setStatus(`Error: ${String(err).slice(0, 80)}`);
                } finally {
                  setBusy(false);
                }
              }}
              style={{
                background: "#2563eb",
                color: "#fff",
                border: "none",
                borderRadius: 5,
                padding: "3px 8px",
                cursor: "pointer",
                fontFamily: "inherit",
                fontSize: 11,
              }}
            >
              Run Code
            </button>
          </div>
          <textarea
            value={codeDraft}
            onChange={(e) => setCodeDraft(e.target.value)}
            rows={5}
            spellCheck={false}
            style={{
              width: "100%",
              boxSizing: "border-box",
              background: "rgba(2, 6, 23, 0.75)",
              color: "#f8fafc",
              border: "1px solid rgba(148, 163, 184, 0.22)",
              borderRadius: 5,
              padding: 6,
              fontFamily: "inherit",
              fontSize: 11.5,
              resize: "vertical",
            }}
          />
        </div>
      )}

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
          placeholder={
            backend === "dust"
              ? "Prompt Dust 2B (or drop image)..."
              : "@vehicle / @prop brief or Sculta code (/ to focus)"
          }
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

        <button
          type="button"
          onClick={() => setShowBriefs((v) => !v)}
          title="Open structured @vehicle / @prop brief presets"
          style={{
            background: showBriefs ? "rgba(71, 85, 105, 0.95)" : "rgba(30, 41, 59, 0.8)",
            color: "#cbd5e1",
            border: "1px solid rgba(148, 163, 184, 0.22)",
            borderRadius: 5,
            padding: "3px 7px",
            cursor: "pointer",
            fontFamily: "inherit",
            fontSize: 11,
          }}
        >
          Brief
        </button>

        <button
          type="button"
          onClick={() => setTarget((t) => (t === "round" ? "slop" : "round"))}
          title="Toggle output: 3-part driveable Vehicle round vs single physics Prop"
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
          onClick={() => setBackend((b) => (b === "sculta" ? "dust" : "sculta"))}
          title="Toggle engine: instant Sculta WASM vs local M1 Dust 2B (127.0.0.1:5180)"
          style={{
            background:
              backend === "sculta" ? "rgba(30, 64, 175, 0.65)" : "rgba(109, 40, 217, 0.65)",
            color: "#e2e8f0",
            border: "1px solid rgba(148, 163, 184, 0.25)",
            borderRadius: 5,
            padding: "3px 7px",
            cursor: "pointer",
            fontFamily: "inherit",
            fontSize: 11,
          }}
        >
          {backend === "sculta"
            ? "Sculta"
            : dustOnline === true
              ? "Dust 2B ●"
              : dustOnline === false
                ? "Dust 2B ○"
                : "Dust 2B"}
        </button>

        <button
          type="button"
          onClick={() => setShowCode((v) => !v)}
          title="Inspect or edit Sculta-Pipe CAD code"
          style={{
            background: showCode ? "rgba(71, 85, 105, 0.95)" : "rgba(30, 41, 59, 0.8)",
            color: "#cbd5e1",
            border: "1px solid rgba(148, 163, 184, 0.22)",
            borderRadius: 5,
            padding: "3px 7px",
            cursor: "pointer",
            fontFamily: "inherit",
            fontSize: 11,
          }}
        >
          Code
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
