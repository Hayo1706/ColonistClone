import { Hono } from "hono";
import { discordOAuth } from "./auth/discordOAuth";
import { getDefaultBoardLayout } from "./board/findBoardLayout";
import { createBoard } from "./board/createBoard";
import { visibleBoard } from "../../shared/board";
import { validMatchInstance } from "../../shared/match";
export { MatchRoom } from "./rooms/MatchRoom";

const app = new Hono<{ Bindings: { MATCHES: DurableObjectNamespace; LOCAL_MATCHES?: string } }>();

app.get("/", (c) => c.json({ service: "Hex board API", status: "ok" }));
app.get("/board", (c) => {
  if (c.env.LOCAL_MATCHES !== "true") return c.notFound();
  return c.json(visibleBoard(createBoard(getDefaultBoardLayout())), 200, { "Cache-Control": "no-store" });
});
app.get("/avatar/:id/:hash", async (c) => {
  const { id, hash } = c.req.param();
  if (!/^\d{17,20}$/.test(id) || !/^(?:a_)?[a-f0-9]{32}$/.test(hash)) return c.notFound();
  const avatar = await fetch(`https://cdn.discordapp.com/avatars/${id}/${hash}.png?size=64`, {
    redirect: "manual",
    signal: AbortSignal.timeout(5_000),
  }).catch(() => undefined);
  if (!avatar?.ok) return c.notFound();
  return new Response(await avatar.arrayBuffer(), {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=43200" },
  });
});
app.get("/match/:instance", (c) => {
  const instance = c.req.param("instance");
  const local = instance.startsWith("local-");
  if (!validMatchInstance(instance) || (local && c.env.LOCAL_MATCHES !== "true")) {
    return c.text("Match not found", 404);
  }
  const id = c.env.MATCHES.idFromName(instance);
  return c.env.MATCHES.get(id).fetch(c.req.raw);
});
app.route("/", discordOAuth);

export default app;
