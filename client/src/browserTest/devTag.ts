const params = new URLSearchParams(location.search);

/** Reads an on/off tag from the link, such as ?god or &test. Published builds ignore them all. */
export function devTag(name: string) {
  return import.meta.env.DEV && ["", "1", "true"].includes(params.get(name) ?? "off");
}
