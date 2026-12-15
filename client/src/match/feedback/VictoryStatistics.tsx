import type { MatchStatistics, PublicPlayer } from "../../../../shared/match";
import { PlayerName } from "../../players/PlayerName";

function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours && `${hours}h`, (hours || minutes) && `${minutes}m`, `${seconds % 60}s`].filter(Boolean).join(" ");
}

export function VictoryStatistics({ statistics, players }: { statistics?: MatchStatistics; players: PublicPlayer[] }) {
  const { startedAt, finishedAt, turnTimeMs, players: playerStats = {} } = statistics ?? {};
  const rows = [
    { label: "Player trades", values: players.map(({ id }) => playerStats[id]?.trades ?? 0) },
    { label: "Cards traded away", values: players.map(({ id }) => playerStats[id]?.cardsSent ?? 0) },
    { label: "Cards received in trades", values: players.map(({ id }) => playerStats[id]?.cardsReceived ?? 0) },
    { label: "Bank and port trades", values: players.map(({ id }) => playerStats[id]?.bankTrades ?? 0) },
    { label: "Cards produced", values: players.map(({ id }) => playerStats[id]?.produced ?? 0) },
    { label: "Expected production", values: players.map(({ id }) => (playerStats[id]?.expectedProductionWeight ?? 0) / 36), decimals: true },
    { label: "Production shortfall", values: players.map(({ id }) => {
      const stats = playerStats[id];
      return stats ? (stats.expectedProductionWeight - 36 * stats.produced) / 36 : 0;
    }), decimals: true },
    { label: "Development cards bought", values: players.map(({ id }) => playerStats[id]?.developmentPurchases ?? 0) },
  ];

  return (
    <>
      <div className="victory-horizontal-scroll" role="region" aria-label="Player statistics table" tabIndex={0}>
        <table className="victory-table victory-statistics-table" aria-label="Match statistics by player">
          <thead>
            <tr>
              <th scope="col">Statistic</th>
              {players.map(({ id, name }, seat) => <th key={id} scope="col"><PlayerName name={name} seat={seat} /></th>)}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Total time spent</th>
              {players.map(({ id }) => <td key={id}>{turnTimeMs ? formatDuration(turnTimeMs[id] ?? 0) : "Unavailable"}</td>)}
            </tr>
            {statistics && rows.map(({ label, values, decimals }) => {
              const highest = Math.max(0, ...values);
              return (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  {values.map((value, seat) => (
                    <td key={players[seat].id} data-leader={value > 0 && value === highest || undefined}>
                      {decimals ? value.toFixed(1) : value}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="victory-statistics-details">
        {startedAt !== undefined && finishedAt !== undefined && <p>Match duration {formatDuration(finishedAt - startedAt)}</p>}
        <p className="victory-statistics-note">
          {turnTimeMs ? "Turn time includes setup and waiting while the seat was active."
            : "This match started before turn time was recorded."}
        </p>
        {statistics && <p className="victory-statistics-note">
          The largest positive shortfall marks the unluckiest player. Expected production uses fair two-dice odds,
          the robber, and the bank supply before each roll. Production counts standard resource hexes.
        </p>}
      </div>
    </>
  );
}
