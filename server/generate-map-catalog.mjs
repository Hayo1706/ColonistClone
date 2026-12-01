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
  const cells = (layout.tiles ?? []).flat();
  // Preview data must not expose rules that narrow down the hidden terrain.
  if (cells.some((cell) => cell?.fog) || layout.fog?.length) delete layout.labelModifiers;
  for (const cell of cells) {
    if (cell?.type === "land" && cell.fog) cell.resource = "random";
  }
  for (const { q, r } of layout.fog ?? []) {
    const row = layout.rows[r];
    const offset = q - row?.startQ;
    if (!row?.tiles[offset] || ["sea", "ocean", "trader"].includes(row.tiles[offset])) {
      throw new Error(`${file}: fog needs a land tile at (${q},${r})`);
    }
    // The browser only needs an opaque land tile to render its preview.
    row.tiles[offset] = "random";
  }
  return `const map${index} = ${JSON.stringify(layout)};`;
}));

await Promise.all([
  writeCatalog("mapCatalog.generated.js", imports),
  writeCatalog("mapPreviews.generated.js", previews),
]);
