import type { CSSProperties } from "react";
import { seatColor } from "../match/seatColors";
import "./player-name.css";

export function PlayerName({ name, seat }: { name: string; seat: number }) {
  return <span className="player-name" style={{ "--name-seat-color": seatColor(seat) } as CSSProperties}>{name}</span>;
}
