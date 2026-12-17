export function apiRootFor(inDiscord: boolean) {
  return inDiscord ? "/.proxy/api" : "/api";
}

export function matchSocketUrl(apiRoot: string, instance: string) {
  const url = new URL(`${apiRoot}/match/${encodeURIComponent(instance)}`, location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url;
}
