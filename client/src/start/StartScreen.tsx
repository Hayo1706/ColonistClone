import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { maxPlayerNameLength } from "../../../shared/match";
import { BuildingIcon } from "../board/pieces/BuildingIcon";
import { seatColor } from "../match/seatColors";
import { PolicyLinks } from "../PolicyLinks";
import type { usePrivateRoom } from "./usePrivateRoom";
import "../match/cheats/cheats.css";
import "./start.css";

// Every step stays mounted in the same place, so one can fade out while the next fades in.
function StartStep({ open, label, children }: { open: boolean; label: string; children: ReactNode }) {
  return (
    <section className="start-step" aria-label={label} aria-hidden={!open} data-open={open || undefined}
      ref={(element) => { if (element) element.inert = !open; }}>
      {children}
    </section>
  );
}

export function StartScreen({ open, lobby, message }: {
  open: boolean;
  lobby: ReturnType<typeof usePrivateRoom>;
  message?: string;
}) {
  const { step, room, error } = lobby;
  const [name, setName] = useState(lobby.name);
  const [code, setCode] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const naming = open && step === "name";
  const busy = !!lobby.opening || !!lobby.connection;

  useEffect(() => {
    if (!naming) return;
    nameInput.current?.focus();
    nameInput.current?.select();
  }, [naming]);

  function submitName(event: FormEvent) {
    event.preventDefault();
    void lobby.submitName(name);
  }

  function submitCode(event: FormEvent) {
    event.preventDefault();
    lobby.joinCode(code);
  }

  return (
    <div className="start-screen">
      <StartStep open={open && step === "home"} label="Start">
        <h1>Play with friends</h1>
        <button type="button" className="cheat-draft-card start-card" onClick={lobby.create}>
          <span className="start-card-art" aria-hidden="true">
            {(["settlement", "castle", "city"] as const).map((kind, seat) => (
              <span key={kind} style={{ color: seatColor(seat) }}><BuildingIcon kind={kind} /></span>
            ))}
          </span>
          <strong>Private lobby</strong>
          <span>Open a lobby and share the link. Only people with the link can join.</span>
        </button>
        <form className="start-code" onSubmit={submitCode}>
          <input value={code} onChange={(event) => setCode(event.currentTarget.value)} aria-label="Lobby code or invite link"
            placeholder="Have a code?" autoComplete="off" autoCapitalize="characters" spellCheck={false} />
          <button type="submit" disabled={!code.trim()}>Join</button>
        </form>
        <p className="start-message" role="alert">{step === "home" && error}</p>
        <PolicyLinks />
      </StartStep>
      <StartStep open={naming} label="Your name">
        <h1>What's your name?</h1>
        <form className="start-name" onSubmit={submitName}>
          <input ref={nameInput} value={name} onChange={(event) => setName(event.currentTarget.value)} aria-label="Your name"
            maxLength={maxPlayerNameLength} autoComplete="nickname" spellCheck={false} readOnly={busy} />
          <div className="start-name-actions">
            <button type="button" className="cheat-map-toggle" disabled={busy} onClick={lobby.back}>Back</button>
            <button type="submit" className="end-turn-button" disabled={busy || !name.trim()}>
              {busy ? "Opening…" : room ? "Join lobby" : "Create lobby"}
            </button>
          </div>
        </form>
        <p className="start-message" role="status">{step === "name" && (error ?? message)}</p>
      </StartStep>
    </div>
  );
}
