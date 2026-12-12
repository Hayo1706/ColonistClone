const pollIntervalMs = 350;

export type LocalMatchConnection = { send: (command: string) => boolean; close: () => void };

export function connectLocalMatchHttp(
  id: string, instance: string, token: string,
  onMessage: (data: string) => void, onClose: (code: number) => void,
): LocalMatchConnection {
  const url = `/__local-match/${id}`;
  const commands: string[] = [];
  let active = true;
  let polling = false;
  let first = true;
  let timer: ReturnType<typeof setTimeout>;
  const controller = new AbortController();

  function close() {
    if (!active) return;
    active = false;
    clearTimeout(timer);
    controller.abort();
    void fetch(url, { method: "DELETE", keepalive: true }).catch(() => undefined);
  }

  async function poll() {
    if (!active || polling) return;
    polling = true;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(first ? { instance, token } : {}), commands: commands.splice(0, 16) }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Local match poll failed");
      first = false;
      const result = await response.json() as { messages: string[]; closeCode?: number };
      if (!active) return;
      result.messages.forEach(onMessage);
      if (result.closeCode !== undefined) {
        close();
        onClose(result.closeCode);
      }
    } catch {
      if (!active) return;
      close();
      onClose(1011);
    } finally {
      polling = false;
      if (active) timer = setTimeout(poll, commands.length ? 0 : pollIntervalMs);
    }
  }

  void poll();

  return {
    send(command) {
      if (!active) return false;
      commands.push(command);
      clearTimeout(timer);
      void poll();
      return true;
    },
    close,
  };
}
