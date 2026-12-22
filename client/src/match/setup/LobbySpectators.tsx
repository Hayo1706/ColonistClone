import type { LobbySnapshot } from "../../../../shared/match";
import { matchConfig } from "../../../../shared/match";
import { PlayerAvatar } from "../../players/PlayerAvatar";

export function LobbySpectators({ lobby, viewerId, apiRoot, connected, takeSeat }: {
  lobby: LobbySnapshot;
  viewerId?: string;
  apiRoot: string;
  connected: boolean;
  takeSeat: (playerId: string) => void;
}) {
  if (!lobby.spectators.length) return null;
  const full = lobby.players.length >= matchConfig.maxSeatCount;
  return (
    <div className="lobby-spectators">
      <h3 className="setting-group-title">Spectators</h3>
      <ul>
        {lobby.spectators.map((player) => {
          const you = player.id === viewerId;
          return (
            <li key={player.id}>
              <PlayerAvatar player={player} apiRoot={apiRoot} seat={-1} className="lobby-spectator-avatar" />
              <span className="lobby-spectator-name" title={player.name}>{you ? "You" : player.name}</span>
              {(you || viewerId !== undefined && viewerId === lobby.hostId) && (
                <button type="button" disabled={!connected || full} title={full ? "Every seat is taken" : undefined}
                  aria-label={you ? "Take a seat" : `Give ${player.name} a seat`} onClick={() => takeSeat(player.id)}>
                  {you ? "Take a seat" : "Seat"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
