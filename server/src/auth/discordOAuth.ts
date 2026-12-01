import { Hono } from "hono";

type Bindings = {
  CLIENT_ID: string;
  CLIENT_SECRET: string;
};

export const discordOAuth = new Hono<{ Bindings: Bindings }>();

discordOAuth.post("/token", async (c) => {
  const code = await c.req
    .json()
    .then(({ code }) => {
      return code;
    })
    .catch(() => {
      return undefined;
    });

  if (code === undefined) {
    return c.json({ error: "Code is undefined" });
  }

  if (code === null) {
    return c.json({ error: "Code is null" });
  }

  if (typeof code !== "string") {
    return c.json({ error: "Code is not a string" });
  }

  if (!c.env.CLIENT_ID || !c.env.CLIENT_SECRET) {
    return c.json({ error: "Discord OAuth is not configured" }, 503);
  }

  const { access_token, error } = await fetch(
    `https://discord.com/api/oauth2/token`,
    {
      method: "POST",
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
  });

  if (error || !access_token) {
    return c.json({ error: "Failed to get access token" }, 502);
  }

  return c.json({ access_token });
});
