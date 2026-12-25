import { readdir, readFile, rename, writeFile } from "node:fs/promises";

const directory = new URL("./src/board/layouts/", import.meta.url);
const files = (await readdir(directory)).filter((file) => /^[a-z0-9-]+\.json$/.test(file)).sort();
const imports = files.map((file, index) => `import map${index} from "./layouts/${file}";`);
const entries = files.map((file, index) => `  ["${file.slice(0, -5)}", map${index}],`);

async function writeCatalog(filename, definitions) {
  const output = new URL(`./src/board/${filename}`, import.meta.url);
  const source = [...definitions, "", "export const mapCatalog = new Map([", ...entries, "]);", ""].join("\n");
  if (await readFile(output, "utf8").catch(() => undefined) === source) return;
  const temporary = new URL(`./${filename}.${process.pid}.tmp`, output);
  await writeFile(temporary, source);
  await rename(temporary, output);
}

const previews = await Promise.all(files.map(async (file, index) => {
  const layout = JSON.parse(await readFile(new URL(file, directory), "utf8"));
  // Preview data must not expose hidden terrain, or rules that narrow it down. Island ids stay.
  if (layout.map.flat().some((hex) => hex.startsWith("fog"))) {
    delete layout.minimum;
    delete layout.fogMinimum;
    // The visible tiles still use the group names.
    for (const group in layout.groupMinimum) layout.groupMinimum[group] = {};
    layout.map = layout.map.map((row) => row.map((hex) => (
      hex.startsWith("fog") ? hex.replace(/ roll \d+$/, "").replace(/ [a-z]+/g, "") : hex)));
  }
  return `const map${index} = ${JSON.stringify(layout)};`;
}));

await Promise.all([
  writeCatalog("mapCatalog.generated.js", imports),
  writeCatalog("mapPreviews.generated.js", previews),
]);
