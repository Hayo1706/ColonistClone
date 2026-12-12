export function apiRootFor(inDiscord: boolean) {
  return inDiscord ? "/.proxy/api" : "/api";
}

export function matchSocketUrl(inDiscord: boolean, instance: string) {
  const url = new URL(`${apiRootFor(inDiscord)}/match/${encodeURIComponent(instance)}`, location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url;
}
