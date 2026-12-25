// Forwards /api on the website to the game server. Inside Discord, the /api URL mapping does this instead.
type Context = { request: Request; env: { GAME_SERVER: { fetch: (request: Request) => Promise<Response> } } };

export function onRequest({ request, env }: Context) {
  const url = new URL(request.url);
  url.pathname = url.pathname.slice("/api".length) || "/";
  return env.GAME_SERVER.fetch(new Request(url, request));
}
