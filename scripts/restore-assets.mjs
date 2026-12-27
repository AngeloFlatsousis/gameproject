// Repairs a copy of the game whose export dropped files. No dependencies (Node 18+).
// Only downloads what is missing; does nothing on a complete copy.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(here, "..", "public");
const manifest = JSON.parse(fs.readFileSync(path.join(here, "asset-manifest.json"), "utf8"));
const missing = Object.keys(manifest).filter((f) => {
  try { return fs.statSync(path.join(pub, f)).size === 0; } catch { return true; }
});

const UA = { "User-Agent": "neontide-asset-restore/1.0" };
async function get(url) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r;
}
async function source(f) {
  let m;
  if ((m = f.match(/^assets\/textures\/([^/]+)\/(diff|nor|arm)(_1k)?\.jpg$/))) {
    const files = await (await get(`https://api.polyhaven.com/files/${m[1]}`)).json();
    return files[{ diff: "Diffuse", nor: "nor_gl", arm: "arm" }[m[2]]][m[3] ? "1k" : "2k"].jpg.url;
  }
  if (/^vendor\/(glslang|twgsl)\./.test(f)) {
    const name = path.basename(f);
    return `https://cdn.babylonjs.com/${name.split(".")[0]}/${name}`;
  }
  // unoptimised original of the player car (CC-BY 4.0, Khronos)
  if (f === "assets/vehicles/concept.glb")
    return "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/CarConcept/glTF-Binary/CarConcept.glb";
  return null;
}

if (missing.length) console.log(`${missing.length} game files are missing, downloading...`);
const failed = [];
for (const f of missing) {
  try {
    const url = await source(f);
    if (!url) throw new Error("no automatic source");
    const data = Buffer.from(await (await get(url)).arrayBuffer());
    fs.mkdirSync(path.dirname(path.join(pub, f)), { recursive: true });
    fs.writeFileSync(path.join(pub, f), data);
    console.log("  restored", f);
  } catch (e) {
    failed.push(`${f} (${e.message})`);
  }
}
if (failed.length) console.warn(`\nCould not restore ${failed.length} file(s):\n  ${failed.join("\n  ")}\n`);
