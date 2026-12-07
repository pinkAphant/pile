import { useEffect, useState } from "react";
import type { RoundPart, RoundSummary } from "../shared/protocol";
import {
  activeRound,
  museumRounds,
  pileCount,
  roomConnected,
  roomNameSignal,
  roundParts,
} from "./state";

export function Hud() {
  const [connected, setConnected] = useState(roomConnected.value);
  const [roomName, setRoomName] = useState(roomNameSignal.value);
  const [round, setRound] = useState<RoundSummary | null>(activeRound.value);
  const [parts, setParts] = useState<RoundPart[]>(roundParts.value);
  const [museum, setMuseum] = useState<RoundSummary[]>(museumRounds.value);
  const [count, setCount] = useState(pileCount.value);

  useEffect(() => {
    const u1 = roomConnected.subscribe(setConnected);
    const u2 = roomNameSignal.subscribe(setRoomName);
    const u3 = activeRound.subscribe(setRound);
    const u4 = roundParts.subscribe(setParts);
    const u5 = museumRounds.subscribe(setMuseum);
    const u6 = pileCount.subscribe(setCount);
    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
      u6();
    };
  }, []);

  const eatenCount = parts.filter((p) => p.eaten).length;

  return (
    <div className="hud-overlay">
      <div className="hud-panel">
        <div className="hud-header">
          <span className={connected ? "status-dot online" : "status-dot offline"} />
          <span className="hud-title">pile / {roomName}</span>
          <span className="hud-meta">{count} bodies</span>
          <span className="hud-meta">{museum.length} coughed</span>
        </div>

        {round ? (
          <div className="hud-round">
            <div className="hud-phase">
              Round <code>{round.id}</code> · {round.status} ({eatenCount}/{Math.max(parts.length, round.expectedParts)})
            </div>
            {round.tale && <div className="hud-tale">Wizard: {round.tale}</div>}
            <div className="hud-whisper">Whisper: {round.whisper}</div>
            {parts.length > 0 && (
              <div className="hud-parts">
                {parts.map((p) => (
                  <span
                    key={p.partId}
                    className={p.eaten ? "part-chip eaten" : "part-chip pending"}
                  >
                    {p.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="hud-idle">
            Waiting for Wizard tale. Drop local junk with <kbd>E</kbd>.
          </div>
        )}
      </div>

      <div className="hud-controls">
        <span><kbd>WASD</kbd> Move</span>
        <span><kbd>Shift</kbd> Run</span>
        <span><kbd>Space</kbd> Jump</span>
        <span><kbd>E</kbd> Drop Junk</span>
        <span><kbd>R</kbd> Yaw</span>
        <span><kbd>1-0</kbd> Emotes</span>
      </div>
    </div>
  );
}
