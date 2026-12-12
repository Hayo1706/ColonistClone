import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import WebSocket from "ws";
import { validMatchInstance } from "../../shared/match";

type Client = {
  socket: WebSocket;
  messages: string[];
  lastPoll: number;
  closeCode?: number;
};

const clientTimeoutMs = 15_000;
const maxClients = 24;
const maxQueuedMessages = 32;

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

async function readPoll(request: IncomingMessage) {
  let body = "";
  for await (const chunk of request) {
    body += String(chunk);
    if (body.length > 24_000) throw new Error("Poll is too large");
  }
  return JSON.parse(body) as { instance?: unknown; token?: unknown; commands?: unknown };
}

export function localMatchHttp(workerPort: string): Plugin {
  const clients = new Map<string, Client>();

  function remove(id: string) {
    const client = clients.get(id);
    if (!client) return;
    clients.delete(id);
    client.socket.close();
  }

  return {
    name: "local-match-http",
    configureServer({ httpServer, middlewares }) {
      const expiration = setInterval(() => {
        for (const [id, client] of clients) {
          if (Date.now() - client.lastPoll > clientTimeoutMs) remove(id);
        }
      }, 2_000);
      expiration.unref();
      httpServer?.once("close", () => {
        clearInterval(expiration);
        for (const id of clients.keys()) remove(id);
      });

      middlewares.use("/__local-match", async (request, response) => {
        const id = request.url?.slice(1) ?? "";
        const origin = request.headers.origin;
        if (!/^[\da-f-]{36}$/i.test(id) || (origin && origin !== `http://${request.headers.host}`)) {
          json(response, 403, { error: "Invalid local match request." });
          return;
        }
        if (request.method === "DELETE") {
          remove(id);
          response.writeHead(204).end();
          return;
        }
        if (request.method !== "POST") {
          json(response, 405, { error: "Expected a match poll." });
          return;
        }

        const poll = await readPoll(request).catch(() => undefined);
        if (!poll || !Array.isArray(poll.commands) || poll.commands.length > 16 ||
            !poll.commands.every((command) => typeof command === "string" && command.length <= 4096)) {
          json(response, 400, { error: "Invalid match poll." });
          return;
        }

        let client = clients.get(id);
        if (!client) {
          const { instance, token } = poll;
          if (typeof instance !== "string" || !instance.startsWith("local-") || !validMatchInstance(instance) ||
              typeof token !== "string" || !/^guest:[\da-f-]{36}$/i.test(token)) {
            json(response, 404, { error: "Local match connection expired." });
            return;
          }
          if (clients.size >= maxClients) {
            json(response, 429, { error: "Too many local match connections." });
            return;
          }

          const socket = new WebSocket(`ws://127.0.0.1:${workerPort}/match/${instance}`);
          const connection: Client = { socket, messages: [], lastPoll: Date.now() };
          clients.set(id, connection);
          socket.on("open", () => socket.send(JSON.stringify({ type: "join", token })));
          socket.on("message", (data) => {
            if (connection.messages.length === maxQueuedMessages) connection.messages.shift();
            connection.messages.push(data.toString());
          });
          socket.on("close", (code) => { connection.closeCode = code; });
          socket.on("error", () => { connection.closeCode = 1011; });
          client = connection;
        }
        client.lastPoll = Date.now();
        if (client.socket.readyState === WebSocket.OPEN) {
          for (const command of poll.commands) client.socket.send(command);
        }

        const { closeCode } = client;
        json(response, 200, { messages: client.messages.splice(0), closeCode });
        if (closeCode !== undefined) remove(id);
      });
    },
  };
}
