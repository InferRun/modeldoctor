// Build a portable preview without adding dependencies to the console.
import { mkdir, readFile, writeFile } from "node:fs/promises";

const base = new URL("../website/", import.meta.url);
const read = (name) => readFile(new URL(name, base), "utf8");
const [page, css, js, logo] = await Promise.all(
  ["index.html", "style.css", "site.js", "mark.svg"].map(read),
);
const portable = page
  .replace(/<link rel="stylesheet" href="style\.css"\s*\/?>/, () => `<style>\n${css}</style>`)
  .replace('<script src="site.js" defer></script>', "")
  .replace("</body>", () => `<script>\n${js}</script>\n</body>`)
  .replaceAll("mark.svg", "data:image/svg+xml;base64," + Buffer.from(logo).toString("base64"));
if (/(?:href|src)="(?:style\.css|site\.js|mark\.svg)"/.test(portable)) {
  throw new Error("Website asset was not inlined");
}
const out = new URL("../dist/ModelDoctor.html", import.meta.url);
await mkdir(new URL(".", out), { recursive: true });
await writeFile(out, portable);
console.log(out.pathname);
