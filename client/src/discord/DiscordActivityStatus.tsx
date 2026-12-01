export function DiscordActivityStatus({ message }: { message: string }) {
  return (
    <aside className="discord-status" aria-label="Discord connection">
      <p role="status">{message}</p>
    </aside>
  );
}
