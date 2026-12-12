import { Hono } from "hono";

type Bindings = {
  CLIENT_ID: string;
  CLIENT_SECRET: string;
};

export const discordOAuth = new Hono<{ Bindings: Bindings }>();

discordOAuth.post("/token", async (c) => {
  c.header("Cache-Control", "no-store");
  const payload: unknown = await c.req.json().catch(() => undefined);
  const code = payload && typeof payload === "object" && "code" in payload ? payload.code : undefined;
  if (typeof code !== "string" || code.length === 0 || code.length > 1024) {
    return c.json({ error: "Invalid authorization code" }, 400);
  }

  if (!c.env.CLIENT_ID || !c.env.CLIENT_SECRET) {
    return c.json({ error: "Discord OAuth is not configured" }, 503);
  }

  const { access_token, error } = await fetch(
    `https://discord.com/api/oauth2/token`,
    {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        client_id: c.env.CLIENT_ID,
        client_secret: c.env.CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
      }),
    }
  ).then(async (response) => {
    if (!response.ok) {
      console.error({
        status: response.status,
        details: response.statusText,
      });
      return { access_token: "", error: "Failed to get access token" };
    }

    return response.json() as Promise<{ access_token: string; error: string }>;
  }).catch(() => ({ access_token: "", error: "Discord token request failed" }));

  if (error || !access_token) {
    return c.json({ error: "Failed to get access token" }, 502);
  }

  return c.json({ access_token });
});
