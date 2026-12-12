import type { MatchPlayer } from "../../../shared/match";

type DiscordCredentials = { CLIENT_ID: string; DISCORD_BOT_TOKEN?: string };

export async function verifyActivityPlayer(
  credentials: DiscordCredentials, instance: string, accessToken: string,
): Promise<MatchPlayer | undefined> {
  const { CLIENT_ID, DISCORD_BOT_TOKEN } = credentials;
  if (!CLIENT_ID || !DISCORD_BOT_TOKEN || !accessToken) return;

  const response = await fetch("https://discord.com/api/v10/oauth2/@me", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) return;
  const { application, user } = await response.json() as {
    application?: { id: string };
    user?: { id: string; username: string; global_name?: string; avatar?: string | null };
  };
  if (application?.id !== CLIENT_ID || !user?.id || !user.username) return;

  const instanceUrl = `https://discord.com/api/v10/applications/${encodeURIComponent(CLIENT_ID)}/activity-instances/${encodeURIComponent(instance)}`;
  const activityResponse = await fetch(instanceUrl, {
    headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` },
    signal: AbortSignal.timeout(5_000),
  });
  if (!activityResponse.ok) return;
  const activity = await activityResponse.json() as {
    application_id?: string;
    instance_id?: string;
    users?: unknown;
  };
  if (activity.application_id !== CLIENT_ID || activity.instance_id !== instance ||
      !Array.isArray(activity.users) || !activity.users.includes(user.id)) return;

  return { id: user.id, name: user.global_name || user.username, avatar: user.avatar ?? undefined };
}
