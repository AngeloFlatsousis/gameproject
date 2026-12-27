/**
 * Reproducible asset pipeline: downloads and optimises every third-party asset into public/.
 * The results are committed with the project, so players never need to run this.
 * To rebuild: in a scratch folder `npm i sharp @gltf-transform/{core,extensions,functions} meshoptimizer fbx2gltf`,
 * copy this file there and run `node fetch-assets.mjs <project>/public [textures facades models car people audio vendor]`.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune, weld, simplifyPrimitive, transformMesh, textureCompress, mergeDocuments, unpartition } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";

const OUT = path.resolve(process.argv[2] ?? "public");
const only = process.argv.slice(3);
const CACHE = path.resolve("cache");
const UA = { "User-Agent": "neontide-asset-pipeline/1.0 (open source game build)" };
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

const exists = (f) => fs.access(f).then(() => true, () => false);
async function get(url, file = path.join(CACHE, url.replace(/[^\w.]+/g, "_").slice(-180))) {
  if (await exists(file)) return fs.readFile(file);
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { headers: UA });
    if (r.ok) {
      const b = Buffer.from(await r.arrayBuffer());
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, b);
      return b;
    }
    if (attempt > 3) throw new Error(`${r.status} ${url}`);
    await new Promise((res) => setTimeout(res, 3000 * (attempt + 1)));
  }
}
const json = async (url) => JSON.parse(await get(url));
const put = async (rel, data) => {
  const f = path.join(OUT, rel);
  await fs.mkdir(path.dirname(f), { recursive: true });
  await fs.writeFile(f, data);
};

// ------------------------------------------------------------------ surfaces (Poly Haven, CC0)
const SURFACES = [
  "asphalt_02", "concrete_pavement", "concrete_wall_008", "pavement_03", "leafy_grass", "aerial_beach_01", "painted_plaster_wall",
  "red_brick_03", "wood_planks_grey", "roof_09", "corrugated_iron", "gravel_concrete_03", "palm_tree_bark", "bark_brown_02",
];
async function textures() {
  for (const slug of SURFACES) {
    const files = await json(`https://api.polyhaven.com/files/${slug}`);
    for (const [key, name] of [["Diffuse", "diff"], ["nor_gl", "nor"], ["arm", "arm"]]) {
      const src = await get(files[key]["2k"].jpg.url);
      await put(`assets/textures/${slug}/${name}.jpg`, await sharp(src).jpeg({ quality: name === "nor" ? 90 : 85 }).toBuffer());
    }
    console.log("surface", slug);
  }
}

// ------------------------------------------------------------------ facades (ambientCG, CC0)
const FACADES = ["Facade001", "Facade005", "Facade006", "Facade012", "Facade018A", "Facade020A", "Facade021A", "Facade024A"];
const hash = (a, b = 0) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
/** Night windows: connected smooth (glass) regions of the roughness map are lit at random. */
async function windowsEmissive(rough, color, seed) {
  const S = 1024;
  const r = await sharp(rough).resize(S, S).greyscale().raw().toBuffer();
  const c = await sharp(color).resize(S, S).removeAlpha().raw().toBuffer();
  const sorted = Uint8Array.from(r).sort();
  const lo = sorted[Math.floor(S * S * 0.05)], hi = sorted[Math.floor(S * S * 0.95)];
  const thr = lo + (hi - lo) * 0.42;
  const out = Buffer.alloc(S * S * 3);
  const seen = new Uint8Array(S * S);
  const WARM = [[255, 206, 140], [255, 228, 188], [205, 226, 255], [255, 188, 100]];
  let n = 0;
  for (let start = 0; start < S * S; start++) {
    if (seen[start] || r[start] > thr) continue;
    const stack = [start], cells = [];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop();
      cells.push(i);
      const x = i % S, y = (i / S) | 0;
      // break huge glass areas into 64 px "rooms"
      for (const [j, ok] of [[i - 1, x % 64 !== 0], [i + 1, x % 64 !== 63], [i - S, y % 128 !== 0], [i + S, y % 128 !== 127]])
        if (ok && j >= 0 && j < S * S && !seen[j] && r[j] <= thr) (seen[j] = 1), stack.push(j);
    }
    n++;
    if (cells.length < 120 || hash(n, seed) > 0.36) continue;
    const col = WARM[Math.floor(hash(n, seed + 1) * WARM.length)];
    const k = 0.35 + hash(n, seed + 2) * 0.65;
    for (const i of cells) {
      const y = (i / S) | 0;
      const shade = k * (0.65 + 0.35 * ((y % 128) / 128)) * (0.7 + (c[i * 3 + 1] / 255) * 0.6);
      for (let q = 0; q < 3; q++) out[i * 3 + q] = Math.min(255, col[q] * shade);
    }
  }
  return sharp(out, { raw: { width: S, height: S, channels: 3 } }).jpeg({ quality: 85 }).toBuffer();
}
async function facades() {
  let k = 0;
  for (const id of FACADES) {
    const zip = path.join(CACHE, `${id}.zip`);
    await get(`https://ambientcg.com/get?file=${id}_2K-JPG.zip`, zip);
    const dir = path.join(CACHE, id);
    await fs.mkdir(dir, { recursive: true });
    execFileSync("unzip", ["-oq", zip, "-d", dir]);
    const names = await fs.readdir(dir);
    const file = async (suffix) => {
      const n = names.find((f) => f.endsWith(`_${suffix}.jpg`));
      return n ? fs.readFile(path.join(dir, n)) : null;
    };
    const color = await file("Color"), normal = await file("NormalGL"), rough = await file("Roughness");
    const ao = await file("AmbientOcclusion"), metal = await file("Metalness");
    const S = 2048;
    const grey = async (b, v) => (b ? sharp(b).resize(S, S).greyscale().raw().toBuffer() : Buffer.alloc(S * S, v));
    const [a, rg, m] = [await grey(ao, 255), await grey(rough, 80), await grey(metal, id < "Facade006z" ? 200 : 0)];
    const orm = Buffer.alloc(S * S * 3);
    for (let i = 0; i < S * S; i++) (orm[i * 3] = a[i]), (orm[i * 3 + 1] = rg[i]), (orm[i * 3 + 2] = m[i]);
    await put(`assets/facades/${id}/color.jpg`, await sharp(color).resize(S, S).jpeg({ quality: 86 }).toBuffer());
    await put(`assets/facades/${id}/normal.jpg`, await sharp(normal).resize(S, S).jpeg({ quality: 88 }).toBuffer());
    await put(`assets/facades/${id}/orm.jpg`, await sharp(orm, { raw: { width: S, height: S, channels: 3 } }).jpeg({ quality: 85 }).toBuffer());
    let em = await file("Emission");
    if (em && (await sharp(em).stats()).channels[0].mean < 3) em = null;
    await put(`assets/facades/${id}/emissive.jpg`, em ? await sharp(em).resize(1024, 1024).jpeg({ quality: 85 }).toBuffer() : await windowsEmissive(rough, color, ++k));
    console.log("facade", id);
  }
}

// ------------------------------------------------------------------ geometry helpers
const triCount = (p) => (p.getIndices()?.getCount() ?? p.getAttribute("POSITION").getCount()) / 3;

/** Foliage LOD: drop whole leaf clusters at random and enlarge the survivors to keep canopy density. */
function thinFoliage(doc, prim, target) {
  const total = triCount(prim);
  if (total <= target) return;
  const pos = prim.getAttribute("POSITION").getArray();
  const nv = pos.length / 3;
  const src = prim.getIndices() ? prim.getIndices().getArray() : Uint32Array.from({ length: nv }, (_, i) => i);
  const parent = Int32Array.from({ length: nv }, (_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const byPos = new Map();
  for (let i = 0; i < nv; i++) {
    const key = `${Math.round(pos[i * 3] * 4000)},${Math.round(pos[i * 3 + 1] * 4000)},${Math.round(pos[i * 3 + 2] * 4000)}`;
    const j = byPos.get(key);
    if (j === undefined) byPos.set(key, i);
    else parent[find(i)] = find(j);
  }
  for (let i = 0; i < src.length; i += 3) {
    parent[find(src[i + 1])] = find(src[i]);
    parent[find(src[i + 2])] = find(src[i]);
  }
  const comps = new Map();
  for (let i = 0; i < src.length; i += 3) {
    const c = find(src[i]);
    let l = comps.get(c);
    if (!l) comps.set(c, (l = []));
    l.push(src[i], src[i + 1], src[i + 2]);
  }
  const f = target / total;
  const grow = Math.min(2.6, Math.pow(1 / f, 0.46));
  const attrs = prim.listSemantics().map((s) => [s, prim.getAttribute(s)]);
  const data = attrs.map(() => []);
  const indices = [];
  let n = 0, k = 0;
  for (const tris of comps.values()) {
    if (hash(++k, 7) > f) continue;
    const verts = [...new Set(tris)];
    const c = [0, 0, 0];
    for (const v of verts) for (let q = 0; q < 3; q++) c[q] += pos[v * 3 + q] / verts.length;
    const map = new Map();
    for (const v of verts) {
      map.set(v, n++);
      attrs.forEach(([s, a], ai) => {
        const size = a.getElementSize(), arr = a.getArray();
        for (let q = 0; q < size; q++) data[ai].push(s === "POSITION" ? c[q] + (arr[v * size + q] - c[q]) * grow : arr[v * size + q]);
      });
    }
    for (const v of tris) indices.push(map.get(v));
  }
  const buffer = doc.getRoot().listBuffers()[0];
  attrs.forEach(([s, a], ai) => {
    const Ctor = a.getArray().constructor;
    prim.setAttribute(s, doc.createAccessor().setType(a.getType()).setNormalized(a.getNormalized()).setArray(new Ctor(data[ai])).setBuffer(buffer));
  });
  prim.setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices)).setBuffer(buffer));
}

function reduce(doc, prim, target) {
  if (triCount(prim) <= target * 1.15) return;
  const mat = prim.getMaterial();
  const foliage = mat && (mat.getAlphaMode() !== "OPAQUE" || /lea|twig|branch|grass|needle/i.test(mat.getName()));
  if (foliage) return thinFoliage(doc, prim, target);
  const ratio = target / triCount(prim);
  simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio, error: 0.03, lockBorder: false });
  // disjoint geometry resists edge collapse; fall back to cluster thinning
  if (triCount(prim) > target * 2.5) thinFoliage(doc, prim, target * 1.6);
}

// ------------------------------------------------------------------ props and vegetation (Poly Haven, CC0)
/** [output name, asset id, root-node filter, lod0 tris, lod1 tris, texture size] */
const MODELS = [
  ["treeA", "tree_small_02", null, 60000, 9000, 1024],
  ["treeB", "searsia_burchellii", /large/, 55000, 9000, 1024],
  ["treeC", "island_tree_02", null, 55000, 9000, 1024],
  ["shrub", "shrub_04", null, 6000, 900, 512],
  ["fern", "fern_02", /_[ab]$/, 3500, 700, 512],
  ["grass", "grass_medium_02", /_[bde]$/, 2600, 500, 512],
  ["hydrant", "fire_hydrant", /^fire_hydrant(?!.*aged)/, 7000, 900, 512],
  ["trashcan", "metal_trash_can", /^metal_trash_can(?!_rust)/, 4000, 600, 512],
  ["barrier", "concrete_road_barrier", null, 3500, 600, 1024],
  ["aircon", "exterior_aircon_unit", /unit$/, 3000, 400, 512],
  ["utilbox", "utility_box_01", null, 2500, 300, 512],
  ["utilbox2", "utility_box_02", null, 3000, 300, 512],
  ["manhole", "water_manhole_cover", null, 700, 150, 512],
  ["planter", "planter_box_02", null, 2500, 400, 512],
  ["pottedplant", "potted_plant_02", null, 14000, 1800, 1024],
  ["picnic", "wooden_picnic_table", null, 5000, 600, 1024],
  ["cafeset", "outdoor_table_chair_set_01", null, 7000, 900, 1024],
  ["payphone", "korean_public_payphone_01", null, 6000, 500, 512],
  ["coveredcar", "covered_car", null, 9000, 1500, 1024],
  ["boulder", "boulder_01", null, 6000, 800, 1024],
  ["heritagelamp", "street_lamp_01", null, 6000, 900, 512],
  ["treeD", "jacaranda_tree", null, 48000, 8000, 1024],
  ["flowers", "flower_gazania", null, 6000, 800, 512],
  ["periwinkle", "periwinkle_plant", null, 7000, 900, 512],
  ["shrub2", "shrub_03", /_a$/, 4500, 700, 512],
  ["rock", "rock_09", null, 3500, 500, 1024],
  ["rock2", "namaqualand_boulder_05", null, 4500, 600, 1024],
  ["barrel", "barrel_03", null, 1500, 300, 512],
  ["drum", "Barrel_01", null, 2700, 400, 512],
  ["carton", "cardboard_box_01", null, 1500, 300, 512],
  ["cement", "cement_bag", null, 850, 250, 512],
  ["tyre", "old_tyre", null, 2000, 400, 512],
  ["generator", "portable_generator", null, 6000, 700, 512],
  ["lpg", "small_lpg_tank", null, 3500, 500, 512],
  ["bench", "painted_wooden_bench", null, 630, 300, 1024],
  ["walllamp", "industrial_wall_lamp", null, 2000, 400, 512],
  ["shutter", "rollershutter_door", /^rollershutter_door$/, 1100, 200, 1024],
  ["lifebuoy", "lifebuoy", null, 3500, 500, 512],
  ["buoy", "lateral_sea_marker", null, 3500, 500, 512],
  ["planterbox", "planter_box_01", null, 2500, 400, 512],
];

async function loadPH(id) {
  const files = await json(`https://api.polyhaven.com/files/${id}`);
  const g = files.gltf["1k"].gltf;
  const dir = path.join(CACHE, "ph", id);
  const main = path.join(dir, `${id}.gltf`);
  await get(g.url, main);
  for (const [rel, f] of Object.entries(g.include)) await get(f.url, path.join(dir, rel));
  return io.read(main);
}

/**
 * Poly Haven's glTF exports ship leaf colour as JPEG and keep the cut-out mask in a separate map, so
 * foliage renders as solid cards unless the mask is merged back into the base colour's alpha channel.
 */
async function restoreAlpha(doc, id, tex) {
  const files = await json(`https://api.polyhaven.com/files/${id}`);
  for (const m of doc.getRoot().listMaterials()) {
    const leaf = /lea/i.test(m.getName());
    if (m.getAlphaMode() === "OPAQUE" && !/flower/.test(id)) continue;
    const map = (leaf && files.leaves_alpha) || files.Alpha || files.Mask || files.opacity;
    const base = m.getBaseColorTexture();
    if (!map || !base) continue;
    const entry = map["1k"].png ?? map["1k"].jpg;
    const alpha = await sharp(await get(entry.url)).resize(tex, tex).greyscale().raw().toBuffer();
    const rgb = await sharp(base.getImage()).resize(tex, tex).removeAlpha().raw().toBuffer();
    const rgba = Buffer.alloc(tex * tex * 4);
    for (let i = 0; i < tex * tex; i++) {
      rgb.copy(rgba, i * 4, i * 3, i * 3 + 3);
      rgba[i * 4 + 3] = alpha[i * (alpha.length / (tex * tex))];
    }
    const png = await sharp(rgba, { raw: { width: tex, height: tex, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
    base.setImage(png).setMimeType("image/png").setURI("");
    m.setAlphaMode("MASK").setAlphaCutoff(0.4).setDoubleSided(true);
  }
}

async function models() {
  for (const [name, id, filter, t0, t1, tex] of MODELS) {
    if (await exists(path.join(OUT, `assets/models/${name}.glb`))) continue;
    const doc = await loadPH(id);
    const scene = doc.getRoot().listScenes()[0];
    const roots = scene.listChildren().filter((n) => !filter || filter.test(n.getName()));
    // bake world transforms, gather primitives by material
    const parts = [];
    const visit = (n) => {
      const mesh = n.getMesh();
      if (mesh) {
        const copy = mesh.clone();
        for (const p of copy.listPrimitives()) {
          const np = p.clone();
          for (const s of np.listSemantics()) np.setAttribute(s, np.getAttribute(s).clone());
          copy.removePrimitive(p).addPrimitive(np);
        }
        transformMesh(copy, n.getWorldMatrix());
        parts.push(...copy.listPrimitives());
      }
      n.listChildren().forEach(visit);
    };
    roots.forEach(visit);
    // recentre: footprint centre at origin, base at y=0 (variant sets are laid out side by side in the source)
    const groups = id === "fern_02" || id === "grass_medium_02" ? parts.map((p) => [p]) : [parts];
    for (const g of groups) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (const p of g) {
        const a = p.getAttribute("POSITION").getArray();
        for (let i = 0; i < a.length; i++) (min[i % 3] = Math.min(min[i % 3], a[i])), (max[i % 3] = Math.max(max[i % 3], a[i]));
      }
      // trees pivot on the trunk base rather than the canopy centre
      let cx = (min[0] + max[0]) / 2, cz = (min[2] + max[2]) / 2;
      if (name.startsWith("tree")) {
        let sx = 0, sz = 0, n = 0;
        for (const p of g) {
          const a = p.getAttribute("POSITION").getArray();
          for (let i = 0; i < a.length; i += 3) if (a[i + 1] < min[1] + 0.35) (sx += a[i]), (sz += a[i + 2]), n++;
        }
        if (n) (cx = sx / n), (cz = sz / n);
      }
      for (const p of g) {
        const acc = p.getAttribute("POSITION"), a = acc.getArray();
        for (let i = 0; i < a.length; i += 3) (a[i] -= cx), (a[i + 1] -= min[1]), (a[i + 2] -= cz);
        acc.setArray(a);
      }
    }
    for (const n of doc.getRoot().listNodes()) n.dispose();
    const total = parts.reduce((s, p) => s + triCount(p), 0);
    let info = "";
    for (const [lod, target] of [["lod0", t0], ["lod1", t1]]) {
      const mesh = doc.createMesh(lod);
      for (const p of parts) {
        const np = p.clone();
        for (const s of np.listSemantics()) np.setAttribute(s, np.getAttribute(s).clone());
        if (np.getIndices()) np.setIndices(np.getIndices().clone());
        const share = Math.max(150, (target * triCount(p)) / total);
        reduce(doc, np, share);
        mesh.addPrimitive(np);
      }
      info += ` ${lod}=${Math.round(mesh.listPrimitives().reduce((s, p) => s + triCount(p), 0))}`;
      scene.addChild(doc.createNode(lod).setMesh(mesh));
    }
    for (const m of doc.getRoot().listMeshes()) if (!["lod0", "lod1"].includes(m.getName())) m.dispose();
    await doc.transform(prune(), dedup(), textureCompress({ encoder: sharp, formats: /jpeg/, resize: [tex, tex], quality: 86 }), unpartition());
    await restoreAlpha(doc, id, tex);
    const glb = await io.writeBinary(doc);
    await put(`assets/models/${name}.glb`, glb);
    console.log("model", name, `src=${Math.round(total)}`, info, `${(glb.length / 1e6).toFixed(1)}MB`);
  }
}

// ------------------------------------------------------------------ hero car (Khronos CarConcept, CC-BY 4.0)
async function car() {
  await get("https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/CarConcept/glTF-Binary/CarConcept.glb", path.join(CACHE, "car.glb"));
  const doc = await io.read(path.join(CACHE, "car.glb"));
  await doc.transform(weld());
  for (const n of doc.getRoot().listNodes()) {
    const mesh = n.getMesh();
    if (!mesh) continue;
    // trademarked emblem / plate, and pedals that can never be seen
    if (/License|Emblem|Pedal/.test(n.getName())) {
      n.setMesh(null);
      continue;
    }
    for (const p of mesh.listPrimitives()) {
      const t = triCount(p);
      if (t > 900) simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: Math.max(/Wiper/.test(n.getName()) ? 0.04 : 0.38, 700 / t), error: 0.004 });
    }
  }
  // material variants are not used in game
  for (const e of doc.getRoot().listExtensionsUsed()) if (/variants|iridescence|transmission/.test(e.extensionName)) e.dispose();
  await doc.transform(prune(), dedup(), textureCompress({ encoder: sharp, resize: [1024, 1024], quality: 88 }));
  const glb = await io.writeBinary(doc);
  await put("assets/vehicles/concept.glb", glb);
  console.log("car", (glb.length / 1e6).toFixed(1), "MB");
}

// ------------------------------------------------------------------ people (Microsoft Rocketbox, MIT)
const RB = "https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/master/Assets/";
const PEOPLE = [
  ["player", "Adults/Male_Adult_08"], ["m1", "Adults/Male_Adult_01"], ["m2", "Adults/Male_Adult_05"], ["m3", "Adults/Male_Adult_12"],
  ["m4", "Professions/Business_Male_02"], ["f1", "Adults/Female_Adult_01"], ["f2", "Adults/Female_Adult_05"], ["f3", "Adults/Female_Adult_11"],
  ["f4", "Professions/Business_Female_02"], ["m5", "Professions/Sports_Male_02"],
];
const CLIPS = { idle: "static/%_idle_neutral_01", walk: "xy/%_walk_neutral", run: "xy/%_run_neutral" };

function decodeTGA(b) {
  const idLen = b[0], type = b[2], w = b.readUInt16LE(12), h = b.readUInt16LE(14), bpp = b[16] / 8, top = b[17] & 0x20;
  const out = Buffer.alloc(w * h * bpp);
  let o = 18 + idLen, i = 0;
  if (type === 2 || type === 3) b.copy(out, 0, o, o + out.length);
  else
    while (i < out.length) {
      const hd = b[o++], n = (hd & 127) + 1;
      if (hd & 128) {
        for (let k = 0; k < n; k++, i += bpp) b.copy(out, i, o, o + bpp);
        o += bpp;
      } else {
        b.copy(out, i, o, o + n * bpp);
        o += n * bpp;
        i += n * bpp;
      }
    }
  const flipped = Buffer.alloc(out.length);
  for (let y = 0; y < h; y++) out.copy(flipped, y * w * bpp, (top ? y : h - 1 - y) * w * bpp, (top ? y + 1 : h - y) * w * bpp);
  for (let p = 0; p < flipped.length; p += bpp) if (bpp >= 3) [flipped[p], flipped[p + 2]] = [flipped[p + 2], flipped[p]];
  return sharp(flipped, { raw: { width: w, height: h, channels: bpp } });
}

async function fbx(url) {
  const src = path.join(CACHE, "rb", path.basename(url));
  await get(url, src);
  const { createRequire } = await import("node:module");
  const dir = path.dirname(createRequire(import.meta.url).resolve("fbx2gltf/package.json"));
  const out = src.replace(/\.fbx$/, "");
  execFileSync(path.join(dir, "bin", "Linux", "FBX2glTF"), ["--binary", "-i", src, "-o", out], { stdio: "ignore" });
  return io.read(`${out}.glb`);
}

async function people() {
  const tree = await json("https://api.github.com/repos/microsoft/Microsoft-Rocketbox/git/trees/master?recursive=1");
  for (const [name, dir] of PEOPLE) {
    const base = `Assets/Avatars/${dir}/`;
    const files = tree.tree.map((t) => t.path).filter((p) => p.startsWith(base));
    const model = path.basename(dir);
    const doc = await fbx(`${RB}Avatars/${dir}/Export/${model}.fbx`);
    const tex = {};
    for (const p of files.filter((f) => /_(body|head|opacity)_(color|normal)\.tga$/.test(f))) {
      const [, part, kind] = p.match(/_(body|head|opacity)_(color|normal)\.tga$/);
      const img = decodeTGA(await get(`https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/master/${p}`, path.join(CACHE, "rb", path.basename(p))));
      const png = await img.png().toBuffer();
      const size = part === "opacity" ? 512 : name === "player" ? 2048 : 1024;
      const small = sharp(png).resize(size, size);
      const data = part === "opacity" ? await small.png({ compressionLevel: 9 }).toBuffer() : await small.removeAlpha().jpeg({ quality: 87 }).toBuffer();
      tex[`${part}_${kind}`] = doc.createTexture(`${part}_${kind}`).setImage(data).setMimeType(part === "opacity" ? "image/png" : "image/jpeg");
    }
    for (const m of doc.getRoot().listMaterials()) {
      const part = /opac/i.test(m.getName()) ? "opacity" : /head/i.test(m.getName()) ? "head" : "body";
      m.setBaseColorTexture(tex[`${part}_color`] ?? null).setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0).setRoughnessFactor(part === "head" ? 0.55 : 0.75);
      m.setNormalTexture(tex[`${part}_normal`] ?? null).setEmissiveFactor([0, 0, 0]).setEmissiveTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null);
      m.setAlphaMode(part === "opacity" ? "MASK" : "OPAQUE").setAlphaCutoff(0.4).setDoubleSided(part === "opacity");
    }
    for (const a of doc.getRoot().listAnimations()) a.dispose();
    await doc.transform(weld(), prune());
    const glb = await io.writeBinary(doc);
    await put(`assets/people/${name}.glb`, glb);
    console.log("person", name, (glb.length / 1e6).toFixed(1), "MB");
  }
  for (const g of ["m", "f"])
    for (const [clip, pattern] of Object.entries(CLIPS)) {
      const [set, file] = pattern.replace("%", g).split("/");
      const doc = await fbx(`${RB}Animations/all_animations_max_motextr_${set}/${file}.max.fbx`);
      for (const n of doc.getRoot().listNodes()) n.setMesh(null).setSkin(null);
      for (const t of doc.getRoot().listTextures()) t.dispose();
      for (const m of doc.getRoot().listMaterials()) m.dispose();
      await doc.transform(prune({ keepLeaves: true }));
      await put(`assets/people/anim_${g}_${clip}.glb`, await io.writeBinary(doc));
    }
}

// ------------------------------------------------------------------ audio (archive.org field recordings, CC0 / public domain)
async function audio() {
const dir = path.join(OUT, "assets/audio");
await fs.mkdir(dir, { recursive: true });
// [layer, archive.org item, excerpt size in bytes] - all CC0 / public domain mark
const PICKS=[["rain","relaxingrainsounds",2e6],["city","aporee_17565_20443",1.6e6],["ocean","aporee_27515_31722",1.6e6],["birds","aporee_44291_50369",1.6e6],["crickets","crickets-at-night-d.-d.-teoli-jr.-1",1.6e6]];
const credits=[];
for (const [name,id,bytes] of PICKS) {
  try {
    const m=await (await fetch(`https://archive.org/metadata/${id}`,{signal:AbortSignal.timeout(30000)})).json();
    const f=m.files.filter(f=>/\.mp3$/i.test(f.name)&&+f.size>9e4).sort((a,b)=>a.size-b.size)[0];
    const r=await fetch(`https://archive.org/download/${id}/${encodeURIComponent(f.name)}`,{headers:{Range:`bytes=0-${bytes-1}`},signal:AbortSignal.timeout(60000)});
    if(!r.ok) throw new Error(r.status);
    const data=Buffer.from(await r.arrayBuffer()).subarray(0,bytes);
    await fs.writeFile(path.join(dir,`${name}.mp3`),data);
    credits.push({name,file:`${name}.mp3`,title:m.metadata.title,creator:m.metadata.creator,license:m.metadata.licenseurl,source:`https://archive.org/details/${id}`});
    console.log(name,m.metadata.title.slice(0,60),(data.length/1e6).toFixed(2),m.metadata.licenseurl);
  } catch(e){console.log(name,"fail",e.message);}
}
await fs.writeFile(path.join(dir,"manifest.json"),JSON.stringify(credits,null,2));
}

// ------------------------------------------------------------------ WebGPU shader compilers (Babylon.js, Apache-2.0)
async function vendor() {
  for (const f of ["glslang/glslang.js", "glslang/glslang.wasm", "twgsl/twgsl.js", "twgsl/twgsl.wasm"])
    await put(`vendor/${path.basename(f)}`, await get(`https://cdn.babylonjs.com/${f}`));
  console.log("vendor ok");
}

/** 1K surface tier and the paintable masonry facade. */
async function derived() {
for (const s of await fs.readdir(path.join(OUT, "assets/")+"textures")) for (const n of ["diff","nor","arm"]) { if(!(await fs.stat(`${path.join(OUT, "assets")}/textures/${s}/${n}.jpg`).catch(()=>0)))continue; await sharp(`${path.join(OUT, "assets")}/textures/${s}/${n}.jpg`).resize(1024,1024).jpeg({quality:86}).toFile(`${path.join(OUT, "assets")}/textures/${s}/${n}_1k.jpg`); }
// paintable variant of the masonry facade: pale walls so district tints read, glazing untouched
const S=2048, src=path.join(OUT, "assets/")+"facades/Facade018A/";
const c=await sharp(src+"color.jpg").removeAlpha().raw().toBuffer(), o=await sharp(src+"orm.jpg").removeAlpha().raw().toBuffer();
for(let i=0;i<S*S;i++){ const rough=o[i*3+1]; const k=Math.min(1,Math.max(0,(rough-70)/50)); const l=c[i*3]*0.3+c[i*3+1]*0.55+c[i*3+2]*0.15; const w=Math.min(245,105+l*0.95); for(let q=0;q<3;q++) c[i*3+q]=c[i*3+q]*(1-k)+w*k; }
await sharp(c,{raw:{width:S,height:S,channels:3}}).jpeg({quality:86}).toFile(src+"color_painted.jpg");
  for (const d of await fs.readdir(path.join(OUT, "assets/facades")))
    for (const n of ["color", "color_painted", "normal", "orm"]) {
      const f = path.join(OUT, "assets/facades", d, `${n}.jpg`);
      if (await exists(f)) await sharp(f).resize(1024, 1024).jpeg({ quality: 86 }).toFile(f.replace(".jpg", "_1k.jpg"));
    }
}

const steps = { textures, facades, derived, models, car, people, audio, vendor };
for (const [k, f] of Object.entries(steps))
  if (!only.length || only.includes(k))
    try {
      await f();
    } catch (e) {
      console.error(k, "FAILED", e);
    }
