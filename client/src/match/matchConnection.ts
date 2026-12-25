import type { MatchCommand } from "../../../shared/match";
import { matchSocketUrl } from "../apiUrls";

export type MatchConnection = { send: (command: string) => boolean; close: () => void };
export type OpenMatchConnection = (onMessage: (data: string) => void, onClose: (code: number) => void) => MatchConnection;

export type MatchConnectionOptions = {
  open: OpenMatchConnection;
  fallback?: OpenMatchConnection;
};

export function webSocketMatchConnection(apiRoot: string, instance: string, token: string, name?: string): OpenMatchConnection {
  return (onMessage, onClose) => {
    const socket = new WebSocket(matchSocketUrl(apiRoot, instance).href);
    socket.onopen = () => socket.send(JSON.stringify({ type: "join", token, name } satisfies MatchCommand));
    socket.onmessage = ({ data }) => {
      if (typeof data === "string") onMessage(data);
    };
    socket.onclose = ({ code }) => onClose(code);

    return {
      send(data) {
        if (socket.readyState !== WebSocket.OPEN) return false;
        socket.send(data);
        return true;
      },
      close() {
        socket.onopen = null;
        socket.close();
      },
    };
  };
}
