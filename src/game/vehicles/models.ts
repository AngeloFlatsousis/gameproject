/** Original vehicle designs built from lofted cross-sections, plus a batched renderer for the whole fleet. */
import {
  Color3, Color4, LoadAssetContainerAsync, Material, Matrix, Mesh, PBRMaterial, Quaternion, Scene, StandardMaterial, Vector3, VertexBuffer, VertexData,
} from "@babylonjs/core";
import "@babylonjs/loaders/glTF";
import { asset } from "../assets";
import { Builder, Geo, WHITE } from "../world/builder";
import { clamp, lerp } from "../util";

export type VType = "sports" | "sedan" | "suv" | "pickup" | "moto" | "police";

export interface VSpec {
  name: string;
  length: number;
  width: number;
  height: number;
  wheelR: number;
  wheelW: number;
  /** distance of front / rear axle from centre */
  a: number;
  b: number;
  track: number;
  mass: number;
  engine: number; // peak drive acceleration m/s²
  top: number; // m/s
  grip: number;
}

export const SPECS: Record<VType, VSpec> = {
  sports: { name: "Vantari Stiletto GT", length: 4.5, width: 1.98, height: 1.22, wheelR: 0.35, wheelW: 0.3, a: 1.4, b: 1.32, track: 0.84, mass: 1450, engine: 11.5, top: 78, grip: 1.25 },
  sedan: { name: "Halden Meridian", length: 4.75, width: 1.86, height: 1.45, wheelR: 0.34, wheelW: 0.23, a: 1.45, b: 1.38, track: 0.79, mass: 1550, engine: 7, top: 55, grip: 1.02 },
  suv: { name: "Ridgeway Summit", length: 4.8, width: 2.0, height: 1.82, wheelR: 0.41, wheelW: 0.27, a: 1.45, b: 1.4, track: 0.85, mass: 2200, engine: 6.4, top: 48, grip: 0.95 },
  pickup: { name: "Bronk Hauler 2500", length: 5.45, width: 2.02, height: 1.88, wheelR: 0.43, wheelW: 0.29, a: 1.75, b: 1.65, track: 0.86, mass: 2400, engine: 6.2, top: 47, grip: 0.93 },
  moto: { name: "Kestrel 900", length: 2.15, width: 0.7, height: 1.15, wheelR: 0.33, wheelW: 0.16, a: 0.74, b: 0.7, track: 0, mass: 240, engine: 12, top: 70, grip: 1.15 },
  police: { name: "Solano PD Interceptor", length: 4.75, width: 1.88, height: 1.45, wheelR: 0.35, wheelW: 0.25, a: 1.45, b: 1.38, track: 0.8, mass: 1700, engine: 9.6, top: 62, grip: 1.18 },
};

type Part = "paint" | "glass" | "trim" | "chrome" | "head" | "tail" | "indL" | "indR" | "barR" | "barB" | "livery";

function interp(table: number[][], z: number, k: number) {
  if (z <= table[0][0]) return table[0][k];
  for (let i = 1; i < table.length; i++)
    if (z <= table[i][0]) {
      const t = (z - table[i - 1][0]) / (table[i][0] - table[i - 1][0]);
      return lerp(table[i - 1][k], table[i][k], t);
    }
  return table[table.length - 1][k];
}

/** rings must share a point count; points are ordered around +x side first. */
function skin(g: Geo, rings: number[][][], pickQuad?: (ring: number, seg: number) => Geo) {
  const geos = new Map<Geo, number[]>();
  const index = (geo: Geo) => {
    let map = geos.get(geo);
    if (!map) {
      const base = geo.count;
      for (const ring of rings) for (const p of ring) geo.vert(p[0], p[1], p[2], 0, 1, 0, p[2], p[1], WHITE);
      geos.set(geo, (map = [base]));
    }
    return map[0];
  };
  const n = rings[0].length;
  for (let r = 0; r < rings.length - 1; r++)
    for (let s = 0; s < n - 1; s++) {
      const geo = pickQuad ? pickQuad(r, s) : g;
      const base = index(geo);
      const a = base + r * n + s, b = a + n;
      geo.i.push(a, a + 1, b + 1, a, b + 1, b);
    }
}

function smoothNormals(g: Geo, center: number[]) {
  const n: number[] = [];
  VertexData.ComputeNormals(g.p, g.i, n);
  // orient outward using a majority vote against the centre
  let score = 0;
  for (let i = 0; i < g.p.length; i += 3) {
    if (!n[i] && !n[i + 1] && !n[i + 2]) continue;
    score += Math.sign(n[i] * (g.p[i] - center[0]) + n[i + 1] * (g.p[i + 1] - center[1]) + n[i + 2] * (g.p[i + 2] - center[2]) * 0.3);
  }
  if (score < 0) {
    for (let i = 0; i < n.length; i++) n[i] = -n[i];
    for (let i = 0; i < g.i.length; i += 3) [g.i[i + 1], g.i[i + 2]] = [g.i[i + 2], g.i[i + 1]];
  }
  g.n = n;
}

interface Shape {
  /** [z (fraction of length), belt height, half-width fraction] */
  body: number[][];
  /** [z (metres fraction), roof height] cabin outline */
  cabin: number[][];
  roof: [number, number];
  pillars: number[];
  floor: number;
}

const SHAPES: Record<Exclude<VType, "moto">, Shape> = {
  sports: {
    body: [[-0.5, 0.74, 0.86], [-0.46, 0.86, 0.96], [-0.3, 0.9, 1.0], [-0.1, 0.82, 0.93], [0.1, 0.8, 0.93], [0.25, 0.76, 0.99], [0.4, 0.66, 0.96], [0.47, 0.55, 0.88], [0.5, 0.42, 0.7]],
    cabin: [[-0.33, 0.9], [-0.18, 1.14], [-0.06, 1.22], [0.05, 1.19], [0.22, 0.79]],
    roof: [-0.15, 0.04], pillars: [-0.17, 0.045], floor: 0.2,
  },
  sedan: {
    body: [[-0.5, 0.8, 0.88], [-0.46, 0.99, 0.95], [-0.3, 1.0, 0.98], [-0.1, 0.94, 0.99], [0.2, 0.9, 0.99], [0.36, 0.83, 0.97], [0.47, 0.72, 0.9], [0.5, 0.55, 0.78]],
    cabin: [[-0.34, 0.99], [-0.2, 1.38], [-0.06, 1.46], [0.08, 1.41], [0.24, 0.92]],
    roof: [-0.18, 0.07], pillars: [-0.19, -0.035, 0.08], floor: 0.24,
  },
  police: {
    body: [[-0.5, 0.8, 0.88], [-0.46, 0.99, 0.95], [-0.3, 1.0, 0.98], [-0.1, 0.94, 0.99], [0.2, 0.9, 0.99], [0.36, 0.83, 0.97], [0.47, 0.72, 0.9], [0.5, 0.55, 0.78]],
    cabin: [[-0.34, 0.99], [-0.2, 1.38], [-0.06, 1.46], [0.08, 1.41], [0.24, 0.92]],
    roof: [-0.18, 0.07], pillars: [-0.19, -0.035, 0.08], floor: 0.24,
  },
  suv: {
    body: [[-0.5, 1.0, 0.92], [-0.47, 1.14, 0.97], [-0.2, 1.14, 0.98], [0.2, 1.08, 0.99], [0.38, 1.0, 0.97], [0.48, 0.88, 0.92], [0.5, 0.7, 0.84]],
    cabin: [[-0.485, 1.14], [-0.45, 1.68], [-0.3, 1.8], [0.05, 1.77], [0.22, 1.09]],
    roof: [-0.42, 0.06], pillars: [-0.44, -0.24, -0.05, 0.07], floor: 0.36,
  },
  pickup: {
    body: [[-0.5, 1.08, 0.95], [-0.48, 1.14, 0.98], [-0.1, 1.14, 0.98], [0.2, 1.14, 0.98], [0.36, 1.1, 0.98], [0.47, 1.0, 0.94], [0.5, 0.75, 0.86]],
    cabin: [[-0.09, 1.14], [-0.06, 1.8], [0.05, 1.88], [0.14, 1.83], [0.27, 1.13]],
    roof: [-0.05, 0.12], pillars: [-0.06, 0.06, 0.13], floor: 0.4,
  },
};

function buildCar(type: Exclude<VType, "moto">, parts: Record<Part, Geo>) {
  const s = SPECS[type], sh = SHAPES[type];
  const L = s.length, hwMax = s.width / 2;
  const zs: number[] = [];
  for (let i = 0; i <= 64; i++) zs.push(-L / 2 + (L * i) / 64);
  const arch = (z: number) => {
    let y = 0;
    for (const wz of [s.a, -s.b]) {
      const d = z - wz, r = s.wheelR + 0.07;
      if (Math.abs(d) < r) y = Math.max(y, s.wheelR + Math.sqrt(r * r - d * d) + 0.015);
    }
    return y;
  };
  const rings = zs.map((z) => {
    const f = z / L;
    const top = interp(sh.body, f, 1);
    const end = 1 - Math.pow(Math.abs(f * 2), 14) * 0.12;
    const hw = interp(sh.body, f, 2) * hwMax * end;
    const bot = sh.floor + Math.pow(Math.abs(f * 2), 8) * 0.16;
    const ar = arch(z);
    const side = (y: number) => Math.min(Math.max(y, ar), top - 0.1);
    const half = [
      [0, bot],
      [hw * 0.72, bot],
      [hw * 0.93, side(bot + 0.03)],
      [hw * 0.995, side(bot + 0.14)],
      [hw, side(lerp(bot, top, 0.6))],
      [hw * 0.965, top - 0.09],
      [hw * 0.9, top - 0.025],
      [hw * 0.68, top + 0.012],
      [0, top + 0.04],
    ];
    const ring = half.map(([x, y]) => [x, y, z]);
    for (let i = half.length - 2; i >= 0; i--) ring.push([-half[i][0], half[i][1], z]);
    return ring;
  });
  skin(parts.paint, rings);
  // end caps
  for (const [ring, dir] of [[rings[0], -1], [rings[rings.length - 1], 1]] as const) {
    const g = parts.paint;
    const z = ring[0][2];
    let cy = 0;
    for (const p of ring) cy += p[1] / ring.length;
    const c = g.vert(0, cy, z + dir * 0.02, 0, 0, dir, 0, 0, WHITE);
    const base = g.count;
    for (const p of ring) g.vert(p[0], p[1], p[2], 0, 0, dir, p[0], p[1], WHITE);
    for (let i = 0; i < ring.length - 1; i++) g.i.push(c, base + i, base + i + 1);
  }
  smoothNormals(parts.paint, [0, 0.55, 0]);

  // greenhouse: glass loft with painted roof panel and pillars
  const cz0 = sh.cabin[0][0], cz1 = sh.cabin[sh.cabin.length - 1][0];
  const beltAt = (f: number) => interp(sh.body, f, 1) - 0.02;
  const cab: number[][][] = [];
  const fs: number[] = [];
  for (let i = 0; i <= 28; i++) {
    const f = lerp(cz0, cz1, i / 28);
    fs.push(f);
    const belt = beltAt(f);
    const roof = Math.max(belt + 0.01, interp(sh.cabin, f, 1));
    const k = clamp((roof - belt) / (s.height - belt + 0.001), 0, 1);
    const base = interp(sh.body, f, 2) * hwMax * 0.9;
    const top = base * (1 - 0.2 * k);
    const half = [[base, belt], [lerp(base, top, 0.55), lerp(belt, roof, 0.6)], [top, roof - 0.05], [top * 0.82, roof - 0.004], [0, roof + 0.025]];
    const ring = half.map(([x, y]) => [x, y, f * L]);
    for (let j = half.length - 2; j >= 0; j--) ring.push([-half[j][0], half[j][1], f * L]);
    cab.push(ring);
  }
  skin(parts.glass, cab, (r, seg) => (seg >= 2 && seg <= 5 && fs[r] >= sh.roof[0] && fs[r] <= sh.roof[1] ? parts.paint : parts.glass));
  smoothNormals(parts.glass, [0, 0.7, 0]);
  const paintB = new Builder();
  const trimB = new Builder();
  const chromeB = new Builder();
  const lightB = new Builder();
  const extra = (b: Builder, key: string) => b.geo(key);
  // roof edge rails and pillars
  for (const sg of [-1, 1]) {
    const edge = cab.map((ring) => ring[sg > 0 ? 2 : 6]);
    paintB.tube("p", edge.map((p) => [p[0] * 1.005, p[1], p[2]]), edge.map(() => 0.032), 6);
    for (const pz of sh.pillars) {
      const i = Math.round(clamp((pz - cz0) / (cz1 - cz0), 0, 1) * 28);
      const ring = cab[i];
      const pts = (sg > 0 ? [ring[0], ring[1], ring[2]] : [ring[8], ring[7], ring[6]]).map((p) => [p[0] * 1.008, p[1], p[2]]);
      trimB.tube("t", pts, [0.045, 0.04, 0.035], 5);
    }
    // belt line trim
    const belt = cab.map((ring) => ring[sg > 0 ? 0 : 8]);
    chromeB.tube("c", belt.map((p) => [p[0] * 1.012, p[1] + 0.012, p[2]]), belt.map(() => 0.013), 5);
    // mirrors
    const mz = cz1 * L - 0.12, my = beltAt(cz1) + 0.1;
    trimB.box("t", sg * (hwMax * 0.95), my - 0.03, mz, 0.2, 0.05, 0.06);
    paintB.box("p", sg * (hwMax + 0.07), my - 0.05, mz - 0.01, 0.2, 0.13, 0.11, WHITE, 0, undefined, false);
    // handles, skirts, door seams
    for (const dz of [-0.12, 0.09]) {
      const f = dz;
      chromeB.box("c", sg * (interp(sh.body, f, 2) * hwMax + 0.008), interp(sh.body, f, 1) - 0.2, f * L, 0.02, 0.035, 0.17);
      trimB.box("t", sg * (interp(sh.body, f, 2) * hwMax - 0.002), sh.floor + 0.12, f * L + 0.55, 0.012, interp(sh.body, f, 1) - sh.floor - 0.22, 0.012);
    }
    trimB.box("t", sg * (hwMax - 0.05), sh.floor - 0.02, (s.a - s.b) / 2, 0.12, 0.12, s.a + s.b - s.wheelR * 2 - 0.2);
    // wheel wells
    for (const wz of [s.a, -s.b]) {
      const pts: number[][] = [];
      for (let k = 0; k <= 10; k++) {
        const an = (k / 10) * Math.PI;
        pts.push([sg * (hwMax - 0.04), s.wheelR + Math.sin(an) * (s.wheelR + 0.08), wz - Math.cos(an) * (s.wheelR + 0.08)]);
      }
      trimB.tube("t", pts, pts.map(() => 0.035), 5);
      trimB.box("t", sg * (hwMax - 0.42), s.wheelR - 0.05, wz, 0.08, s.wheelR + 0.08, s.wheelR * 2);
    }
    // head & tail lamps sit flush on the nose and tail faces
    const fz = L / 2, rz = -L / 2;
    const noseTop = interp(sh.body, 0.5, 1), tailTop = interp(sh.body, -0.5, 1);
    const noseHw = interp(sh.body, 0.5, 2) * hwMax * 0.88, tailHw = interp(sh.body, -0.5, 2) * hwMax * 0.88;
    const fy = noseTop - 0.13, ry = tailTop - 0.19;
    const fx = sg * noseHw * 0.66, rx = sg * tailHw * 0.68;
    trimB.box("t", fx, fy - 0.015, fz, noseHw * 0.5, 0.11, 0.045);
    lightB.box("head", fx, fy, fz + 0.012, noseHw * 0.44, 0.06, 0.035, WHITE, 0, undefined, false);
    chromeB.box("c", fx, fy + 0.084, fz + 0.012, noseHw * 0.52, 0.012, 0.035);
    trimB.box("t", rx, ry - 0.015, rz, tailHw * 0.52, 0.13, 0.045);
    lightB.box("tail", rx, ry, rz - 0.012, tailHw * 0.46, 0.085, 0.035, WHITE, 0, undefined, false);
    const ind = sg < 0 ? "indL" : "indR";
    lightB.box(ind, sg * noseHw * 0.93, fy - 0.005, fz + 0.01, 0.07, 0.06, 0.04, WHITE, 0, undefined, false);
    lightB.box(ind, sg * tailHw * 0.93, ry, rz - 0.01, 0.06, 0.085, 0.04, WHITE, 0, undefined, false);
    // bonnet shut lines
    trimB.tube("t", [0.24, 0.35, 0.45].map((f) => [sg * interp(sh.body, f, 2) * hwMax * 0.66, interp(sh.body, f, 1) + 0.022, f * L]), [0.006, 0.006, 0.006], 4);
    // exhaust
    chromeB.tube("c", [[sg * hwMax * 0.45, sh.floor + 0.06, rz + 0.25], [sg * hwMax * 0.45, sh.floor + 0.06, rz - 0.05]], [0.055, 0.062], 8);
    // seats
    const seatY = sh.floor + 0.45;
    const cabMid = ((cz0 + cz1) / 2) * L;
    trimB.box("t", sg * hwMax * 0.42, seatY, cabMid + 0.05, 0.48, 0.2, 0.5);
    trimB.box("t", sg * hwMax * 0.42, seatY + 0.1, cabMid - 0.24, 0.46, beltAt(cz0) - seatY + 0.14, 0.14);
    trimB.box("t", sg * hwMax * 0.42, beltAt(0) + 0.2, cabMid - 0.27, 0.22, 0.14, 0.1);
  }
  // fascia: grille, bumpers, splitter, plates
  const fz = L / 2, rz = -L / 2;
  trimB.box("t", 0, sh.floor + 0.12, fz - 0.08, hwMax * 1.0, 0.2, 0.14);
  for (let i = 0; i < 4; i++) chromeB.box("c", 0, sh.floor + 0.14 + i * 0.045, fz - 0.005, hwMax * 0.8, 0.008, 0.01);
  trimB.box("t", 0, sh.floor - 0.03, fz - 0.14, hwMax * 1.6, 0.07, 0.3);
  trimB.box("t", 0, sh.floor - 0.02, rz + 0.14, hwMax * 1.6, 0.2, 0.28);
  chromeB.box("c", 0, sh.floor + 0.3, rz - 0.015, 0.42, 0.14, 0.015);
  chromeB.box("c", 0, sh.floor + 0.04, fz + 0.01, 0.42, 0.11, 0.015);
  // nose and tail furniture: bumpers, grille, intake, plates and antenna
  {
    const nose = L / 2, tail = -L / 2;
    const noseTop = interp(sh.body, 0.5, 1), tailTop = interp(sh.body, -0.5, 1);
    const noseHw = interp(sh.body, 0.5, 2) * hwMax * 0.88, tailHw = interp(sh.body, -0.5, 2) * hwMax * 0.88;
    const low = sh.floor + 0.16;
    const gh = Math.max(0.1, noseTop - 0.17 - (low + 0.13));
    const gy = low + 0.13;
    trimB.box("t", 0, gy, nose + 0.005, noseHw * 0.76, gh, 0.04);
    for (let k = 0; k <= 3; k++) chromeB.box("c", 0, gy + (gh / 3) * k - 0.006, nose + 0.022, noseHw * 0.78, k === 0 || k === 3 ? 0.022 : 0.011, 0.02);
    for (const [z, hw, dir] of [[nose, noseHw, 1], [tail, tailHw, -1]] as const) {
      trimB.box("t", 0, low - 0.04, z - dir * 0.06, hw * 2.04, 0.15, 0.17, WHITE, 0, undefined, false);
      chromeB.box("c", 0, low + 0.112, z - dir * 0.02, hw * 1.8, 0.014, 0.11);
    }
    chromeB.box("c", 0, low - 0.015, nose + 0.03, 0.4, 0.11, 0.012);
    chromeB.box("c", 0, tailTop - 0.31, tail - 0.028, 0.42, 0.12, 0.012);
    chromeB.box("c", 0, tailTop - 0.07, tail - 0.02, tailHw * 0.9, 0.016, 0.03);
    if (type !== "pickup") {
      const roofZ = (sh.roof[0] + 0.04) * L;
      trimB.tube("t", [[0, interp(sh.cabin, sh.roof[0] + 0.04, 1) + 0.02, roofZ], [0, interp(sh.cabin, sh.roof[0] + 0.04, 1) + 0.11, roofZ - 0.11]], [0.035, 0.008], 6);
    }
  }
  // dashboard and steering wheel
  const dz = cz1 * L - 0.32;
  trimB.box("t", 0, beltAt(cz1) - 0.12, dz + 0.1, hwMax * 1.7, 0.16, 0.25);
  const wheel: number[][] = [];
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    wheel.push([-hwMax * 0.42 + Math.cos(a) * 0.17, beltAt(cz1) + Math.sin(a) * 0.14, dz - 0.14 - Math.sin(a) * 0.05]);
  }
  trimB.tube("t", wheel, wheel.map(() => 0.02), 5);
  if (type === "sports") {
    trimB.box("t", 0, 1.02, -L / 2 + 0.22, hwMax * 1.7, 0.035, 0.3, WHITE, 0, undefined, false);
    for (const sg of [-1, 1]) trimB.box("t", sg * hwMax * 0.6, 0.86, -L / 2 + 0.24, 0.05, 0.17, 0.12);
    for (const sg of [-1, 1]) trimB.box("t", sg * (hwMax - 0.03), 0.42, -0.55, 0.06, 0.24, 0.45);
  }
  if (type === "pickup") {
    // open cargo bed walls
    for (const sg of [-1, 1]) paintB.box("p", sg * (hwMax - 0.08), 1.14, -L * 0.3, 0.1, 0.22, L * 0.39);
    paintB.box("p", 0, 1.14, -L / 2 + 0.07, hwMax * 1.9, 0.22, 0.1);
    trimB.box("t", 0, 1.15, -L * 0.3, hwMax * 1.7, 0.02, L * 0.38);
  }
  if (type === "suv" || type === "pickup") for (const sg of [-1, 1]) {
    const y = interp(sh.cabin, sh.pillars[1], 1) + 0.07;
    chromeB.box("c", sg * hwMax * 0.55, y, sh.pillars[1] * L, 0.05, 0.04, type === "suv" ? L * 0.34 : L * 0.12);
    trimB.box("t", sg * (hwMax - 0.02), sh.floor - 0.1, (s.a - s.b) / 2, 0.22, 0.07, 1.9, WHITE, 0, undefined, false);
  }
  if (type === "police") {
    const y = interp(sh.cabin, -0.07, 1) + 0.03;
    trimB.box("t", 0, y, -0.07 * L, 1.2, 0.06, 0.3);
    lightB.box("barR", -0.36, y + 0.06, -0.07 * L, 0.5, 0.11, 0.24, WHITE, 0, undefined, false);
    lightB.box("barB", 0.36, y + 0.06, -0.07 * L, 0.5, 0.11, 0.24, WHITE, 0, undefined, false);
    for (const sg of [-1, 1]) lightB.box("livery", sg * (hwMax * 0.995 + 0.004), 0.48, -0.02 * L, 0.012, 0.42, 1.9, WHITE, 0, undefined, false);
    trimB.box("t", 0, sh.floor + 0.05, L / 2 + 0.11, hwMax * 1.1, 0.34, 0.05);
  }
  const merge = (dst: Geo, src: Geo | undefined) => {
    if (!src) return;
    const base = dst.count;
    dst.p.push(...src.p);
    dst.n.push(...src.n);
    dst.u.push(...src.u);
    dst.c.push(...src.c);
    for (const i of src.i) dst.i.push(i + base);
  };
  merge(parts.paint, extra(paintB, "p"));
  merge(parts.trim, extra(trimB, "t"));
  merge(parts.chrome, extra(chromeB, "c"));
  for (const k of ["head", "tail", "indL", "indR", "barR", "barB", "livery"] as Part[]) merge(parts[k], lightB.geos.get(k));
}

function buildMoto(parts: Record<Part, Geo>) {
  const s = SPECS.moto;
  const paint = new Builder(), trim = new Builder(), chrome = new Builder(), light = new Builder();
  const blob = (g: Geo, cy: number, z0: number, z1: number, rx: number, ry: number) => {
    const rings: number[][][] = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14, k = Math.pow(Math.sin(Math.PI * (t * 0.9 + 0.05)), 0.55);
      const z = lerp(z0, z1, t);
      const ring: number[][] = [];
      for (let j = 0; j <= 16; j++) {
        const a = (j / 16) * Math.PI * 2;
        ring.push([Math.sin(a) * rx * k, cy + Math.cos(a) * ry * k + t * 0.05, z]);
      }
      rings.push(ring);
    }
    skin(g, rings);
    smoothNormals(g, [0, cy, (z0 + z1) / 2]);
  };
  blob(parts.paint, 0.82, -0.08, 0.52, 0.2, 0.17); // tank
  blob(parts.trim, 0.74, -0.72, -0.02, 0.15, 0.08); // seat
  paint.tube("p", [[0, 0.7, -0.6], [0, 0.82, -0.85], [0, 0.9, -1.02]], [0.13, 0.08, 0.02], 8);
  paint.tube("p", [[0, 0.62, 0.74], [0, 0.72, 0.68], [0, 0.66, 0.9]], [0.09, 0.14, 0.04], 8);
  trim.box("t", 0, 0.3, 0.06, 0.3, 0.34, 0.5);
  for (let i = 0; i < 6; i++) chrome.box("c", 0, 0.34 + i * 0.05, 0.22, 0.34, 0.015, 0.22);
  for (const sg of [-1, 1]) {
    chrome.tube("c", [[sg * 0.09, s.wheelR, s.a], [sg * 0.11, 0.95, s.a - 0.27]], [0.035, 0.035], 7);
    trim.tube("t", [[sg * 0.12, s.wheelR, -s.b], [sg * 0.12, 0.45, -0.1]], [0.035, 0.045], 6);
    trim.tube("t", [[sg * 0.11, 1.0, s.a - 0.3], [sg * 0.34, 1.05, s.a - 0.36]], [0.022, 0.022], 6);
    trim.tube("t", [[sg * 0.34, 1.05, s.a - 0.36], [sg * 0.44, 1.05, s.a - 0.38]], [0.03, 0.03], 8);
    light.box(sg < 0 ? "indL" : "indR", sg * 0.17, 0.82, s.a - 0.12, 0.07, 0.05, 0.08);
    light.box(sg < 0 ? "indL" : "indR", sg * 0.13, 0.76, -0.95, 0.07, 0.05, 0.08);
  }
  trim.tube("t", [[0, 0.55, -0.1], [0, 0.95, s.a - 0.3]], [0.06, 0.05], 8);
  chrome.tube("c", [[0.17, 0.38, 0.3], [0.2, 0.3, -0.1], [0.19, 0.42, -0.95]], [0.035, 0.05, 0.075], 9);
  light.box("head", 0, 0.82, s.a - 0.1, 0.17, 0.14, 0.1, WHITE, 0, undefined, false);
  light.box("tail", 0, 0.84, -1.02, 0.12, 0.06, 0.05, WHITE, 0, undefined, false);
  const merge = (dst: Geo, src?: Geo) => {
    if (!src) return;
    const base = dst.count;
    dst.p.push(...src.p);
    dst.n.push(...src.n);
    dst.u.push(...src.u);
    dst.c.push(...src.c);
    for (const i of src.i) dst.i.push(i + base);
  };
  merge(parts.paint, paint.geos.get("p"));
  merge(parts.trim, trim.geos.get("t"));
  merge(parts.chrome, chrome.geos.get("c"));
  for (const k of ["head", "tail", "indL", "indR"] as Part[]) merge(parts[k], light.geos.get(k));
}

/** Unit wheel: radius 1, width 1 along x. */
function wheelGeos() {
  const tire = new Geo(), rim = new Builder();
  const profile = [[-0.42, 0.62], [-0.5, 0.72], [-0.48, 0.9], [-0.38, 0.985], [-0.2, 1.0], [-0.17, 0.965], [-0.13, 1.0], [0.13, 1.0], [0.17, 0.965], [0.2, 1.0], [0.38, 0.985], [0.48, 0.9], [0.5, 0.72], [0.42, 0.62]];
  const rings = profile.map(([x, r]) => {
    const ring: number[][] = [];
    for (let j = 0; j <= 28; j++) {
      const a = (j / 28) * Math.PI * 2;
      ring.push([x, Math.cos(a) * r, Math.sin(a) * r]);
    }
    return ring;
  });
  skin(tire, rings);
  smoothNormals(tire, [0, 0, 0]);
  // tyre normals must radiate from the torus core
  for (let i = 0; i < tire.p.length; i += 3) {
    const x = tire.p[i], y = tire.p[i + 1], z = tire.p[i + 2], r = Math.hypot(y, z) || 1;
    const dx = x, dy = y - (y / r) * 0.78, dz = z - (z / r) * 0.78;
    if (tire.n[i] * dx + tire.n[i + 1] * dy + tire.n[i + 2] * dz < 0) {
      tire.n[i] *= -1;
      tire.n[i + 1] *= -1;
      tire.n[i + 2] *= -1;
    }
  }
  for (const sg of [-1, 1]) {
    const lip: number[][] = [];
    for (let j = 0; j <= 28; j++) {
      const a = (j / 28) * Math.PI * 2;
      lip.push([sg * 0.4, Math.cos(a) * 0.64, Math.sin(a) * 0.64]);
    }
    rim.tube("r", lip, lip.map(() => 0.05), 6);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      for (const off of [-0.11, 0.11])
        rim.tube("r", [[sg * 0.42, Math.cos(a) * 0.1, Math.sin(a) * 0.1], [sg * 0.34, Math.cos(a + off) * 0.62, Math.sin(a + off) * 0.62]], [0.065, 0.045], 5);
    }
    rim.tube("r", [[sg * 0.3, 0, 0], [sg * 0.46, 0, 0], [sg * 0.47, 0, 0]], [0.17, 0.13, 0.01], 10);
    // brake disc
    rim.tube("r", [[sg * 0.02, 0, 0], [sg * 0.03, 0, 0], [sg * 0.06, 0, 0]], [0.01, 0.45, 0.02], 20);
  }
  return { tire, rim: rim.geos.get("r")! };
}

export interface VehicleVisual {
  type: VType;
  color: Color3;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  steer: number;
  spin: number;
  braking: boolean;
  lights: boolean;
  indicator: number; // -1 left, 1 right, 2 hazard
  siren: boolean;
  visible: boolean;
}

const PARTS: Part[] = ["paint", "glass", "trim", "chrome", "head", "tail", "indL", "indR", "barR", "barB", "livery"];
const CAP = 48;

interface Batch {
  mesh: Mesh;
  m: Float32Array;
  c: Float32Array | null;
  n: number;
}

export class FleetRenderer {
  meshes: Mesh[] = [];
  private lampMat!: Material;
  private heroTrim: string[] = [];
  paintMats: PBRMaterial[] = [];
  private batches = new Map<string, Batch>();
  private root = new Matrix();
  private body = new Matrix();
  private tmp = new Matrix();
  private wheel = new Matrix();
  private q = new Quaternion();
  private v = new Vector3();
  private s = new Vector3();

  constructor(private scene: Scene) {
    const pbr = (name: string, color: string, rough: number, metal: number) => {
      const m = new PBRMaterial(name, scene);
      m.albedoColor = Color3.FromHexString(color).toLinearSpace();
      m.roughness = rough;
      m.metallic = metal;
      m.maxSimultaneousLights = 6;
      return m;
    };
    const paint = pbr("carpaint", "#ffffff", 0.34, 0.55);
    paint.clearCoat.isEnabled = true;
    paint.clearCoat.intensity = 1;
    paint.clearCoat.roughness = 0.04;
    paint.backFaceCulling = false;
    paint.twoSidedLighting = false;
    const glass = pbr("carglass", "#0b151c", 0.02, 0.85);
    glass.alpha = 0.88;
    glass.transparencyMode = Material.MATERIAL_ALPHABLEND;
    glass.environmentIntensity = 1.4;
    glass.backFaceCulling = false;
    const trim = pbr("cartrim", "#17181b", 0.55, 0.25);
    const chrome = pbr("carchrome", "#cfd4d9", 0.16, 1);
    const tire = pbr("cartire", "#111113", 0.85, 0);
    tire.backFaceCulling = false;
    const rim = pbr("carrim", "#b9bfc6", 0.24, 1);
    this.paintMats = [paint, glass, chrome, rim];
    const lamp = (name: string) => {
      const m = new StandardMaterial(name, scene);
      m.disableLighting = true;
      m.emissiveColor = Color3.White();
      m.diffuseColor = Color3.Black();
      return m;
    };
    const lampMat = lamp("carlamps");
    this.lampMat = lampMat;
    const mats: Record<Part, Material> = {
      paint, glass, trim, chrome, head: lampMat, tail: lampMat, indL: lampMat, indR: lampMat, barR: lampMat, barB: lampMat,
      livery: pbr("carlivery", "#11151c", 0.3, 0.3),
    };
    const colored = new Set<Part>(["paint", "head", "tail", "indL", "indR", "barR", "barB"]);
    const mk = (key: string, geo: Geo, mat: Material, cap: number, color: boolean) => {
      if (!geo.i.length) return;
      const mesh = Builder.mesh(scene, key, geo, mat);
      // vertex colours are white; instance colours carry paint and lamp state
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.receiveShadows = true;
      const b: Batch = { mesh, m: new Float32Array(cap * 16), c: color ? new Float32Array(cap * 4) : null, n: 0 };
      mesh.removeVerticesData("color");
      mesh.thinInstanceSetBuffer("matrix", b.m, 16, false);
      if (b.c) mesh.thinInstanceSetBuffer("color", b.c, 4, false);
      this.batches.set(key, b);
      this.meshes.push(mesh);
    };
    for (const type of ["sports", "sedan", "suv", "pickup", "moto", "police"] as VType[]) {
      const parts = Object.fromEntries(PARTS.map((p) => [p, new Geo()])) as Record<Part, Geo>;
      if (type === "moto") buildMoto(parts);
      else buildCar(type, parts);
      for (const p of PARTS) mk(`${type}_${p}`, parts[p], mats[p], CAP, colored.has(p));
    }
    const w = wheelGeos();
    mk("tire", w.tire, tire, CAP * 6, false);
    mk("rim", w.rim, rim, CAP * 6, false);
  }

  /** Wheel hubs of the scanned sports car, once loaded. */
  private hubs: { x: number; y: number; z: number; front: boolean; key: string }[] = [];

  /**
   * Replace the lofted sports car with the Khronos "Car Concept" (CC-BY 4.0; based on a CC0 model
   * by Unity Fan). Parts are merged by material so the whole fleet stays instanced.
   */
  async loadHero() {
    const container = await LoadAssetContainerAsync(asset("assets/vehicles/concept.glb"), this.scene);
    container.addAllToScene();
    const spec = SPECS.sports;
    const parts = container.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
    const root = parts.map((m) => m.computeWorldMatrix(true).clone());
    parts.forEach((m, i) => {
      m.parent = null;
      m.position.setAll(0);
      m.rotationQuaternion = null;
      m.rotation.setAll(0);
      m.scaling.setAll(1);
      m.makeGeometryUnique();
      m.bakeTransformIntoVertices(root[i]);
    });
    const bounds = (list: Mesh[]) => {
      const min = new Vector3(1e9, 1e9, 1e9), max = new Vector3(-1e9, -1e9, -1e9);
      for (const m of list) {
        m.refreshBoundingInfo();
        min.minimizeInPlace(m.getBoundingInfo().boundingBox.minimumWorld);
        max.maximizeInPlace(m.getBoundingInfo().boundingBox.maximumWorld);
      }
      return { min, max, mid: min.add(max).scale(0.5) };
    };
    const all = bounds(parts);
    const sx = spec.width / 2.24, sy = 1.06, sz = spec.length / (all.max.z - all.min.z);
    const offset = Matrix.Translation(0, -all.min.y, -all.mid.z).multiply(Matrix.Scaling(sx, sy, sz));

    const isWheel = (m: Mesh) => /tire|rim|disc/i.test(m.material?.name ?? "");
    const groups = new Map<string, Mesh[]>();
    const corners = new Map<string, Mesh[]>();
    const push = (map: Map<string, Mesh[]>, k: string, m: Mesh) => {
      let l = map.get(k);
      if (!l) map.set(k, (l = []));
      l.push(m);
    };
    for (const m of parts) {
      const name = m.material?.name ?? "";
      if (isWheel(m)) {
        const c = bounds([m]).mid;
        push(corners, `${c.x < 0 ? "L" : "R"}${c.z > all.mid.z ? "F" : "B"}`, m);
        continue;
      }
      m.bakeTransformIntoVertices(offset);
      const role = /Paint 1/i.test(name) ? "paint" : /Headlight/i.test(name) ? "head" : /Brakelight/i.test(name) ? "tail"
        : /Signallight/i.test(name) ? "signal" : `trim:${name}`;
      push(groups, role, m);
    }

    // drop the procedural sports body
    for (const [key, b] of this.batches) {
      if (!key.startsWith("sports_")) continue;
      this.meshes.splice(this.meshes.indexOf(b.mesh), 1);
      b.mesh.dispose();
      this.batches.delete(key);
    }

    const tuned = new Set<Material>();
    const tune = (mat: PBRMaterial) => {
      if (tuned.has(mat)) return;
      tuned.add(mat);
      mat.maxSimultaneousLights = 6;
      mat.backFaceCulling = false;
      if (/Paint 1/i.test(mat.name)) {
        mat.albedoColor = Color3.White();
        mat.albedoTexture = null;
        mat.metallic = 0.6;
        mat.roughness = 0.32;
        mat.clearCoat.isEnabled = true;
        mat.clearCoat.roughness = 0.03;
        this.paintMats.push(mat);
      } else if (/Paint 2/i.test(mat.name)) {
        mat.albedoColor = new Color3(0.012, 0.012, 0.014);
        mat.albedoTexture = null;
        mat.clearCoat.isEnabled = true;
        this.paintMats.push(mat);
      } else if (/Glass/i.test(mat.name)) {
        mat.albedoColor = new Color3(0.01, 0.018, 0.022);
        mat.metallic = 0.5;
        mat.roughness = 0.02;
        mat.alpha = 0.55;
        mat.transparencyMode = Material.MATERIAL_ALPHABLEND;
        mat.environmentIntensity = 1.5;
        this.paintMats.push(mat);
      } else if (/Rim|Mirror/i.test(mat.name)) this.paintMats.push(mat);
    };

    const make = (key: string, list: Mesh[], cap: number, color: boolean, material?: Material) => {
      // merge meshes that share a vertex layout
      const layouts = new Map<string, Mesh[]>();
      for (const m of list) push(layouts, m.getVerticesDataKinds().sort().join() + m.material?.name, m);
      let n = 0;
      for (const same of layouts.values()) {
        const mat = same[0].material as PBRMaterial;
        const mesh = Mesh.MergeMeshes(same, true, true);
        if (!mesh) continue;
        tune(mat);
        mesh.material = material ?? mat;
        mesh.name = `${key}#${n}`;
        mesh.alwaysSelectAsActiveMesh = true;
        mesh.receiveShadows = true;
        mesh.isPickable = false;
        mesh.useVertexColors = color;
        if (mesh.isVerticesDataPresent(VertexBuffer.ColorKind)) mesh.removeVerticesData(VertexBuffer.ColorKind);
        const b: Batch = { mesh, m: new Float32Array(cap * 16), c: color ? new Float32Array(cap * 4) : null, n: 0 };
        mesh.thinInstanceSetBuffer("matrix", b.m, 16, false);
        if (b.c) mesh.thinInstanceSetBuffer("color", b.c, 4, false);
        this.batches.set(`${key}#${n++}`, b);
        this.meshes.push(mesh);
      }
    };

    for (const [corner, list] of corners) {
      const tyre = list.filter((m) => /tire/i.test(m.material?.name ?? ""));
      const c = bounds(tyre.length ? tyre : list).mid;
      for (const m of list) m.bakeTransformIntoVertices(Matrix.Translation(-c.x, -c.y, -c.z).multiply(Matrix.Scaling(sx, sy, sz)));
      const key = `hero_wheel${corner}`;
      this.hubs.push({ x: c.x * sx, y: (c.y - all.min.y) * sy, z: (c.z - all.mid.z) * sz, front: corner[1] === "F", key });
      make(key, list, CAP, false);
    }
    const lampMat = this.lampMat;
    for (const [role, list] of groups) {
      if (role === "signal") {
        const left = list.map((m) => m.clone(`${m.name}_l`, null, true)!);
        for (const m of left) m.makeGeometryUnique();
        make("sports_indR", list, CAP, true, lampMat);
        for (const m of left) m.dispose();
      } else if (role === "head" || role === "tail") make(`sports_${role}`, list, CAP, true, lampMat);
      else {
        const key = `sports_${role.replace("trim:", "trim_")}`;
        if (role !== "paint") this.heroTrim.push(key);
        make(key, list, CAP, role === "paint");
      }
    }
    for (const m of container.meshes) if (!m.isDisposed() && !this.meshes.includes(m as Mesh)) m.setEnabled(false);
  }

  begin() {
    for (const b of this.batches.values()) b.n = 0;
  }

  private push(key: string, m: Matrix, r = 1, g = 1, bl = 1) {
    const one = this.batches.get(key);
    if (one) this.write(one, m, r, g, bl);
    else for (let i = 0; this.batches.has(`${key}#${i}`); i++) this.write(this.batches.get(`${key}#${i}`)!, m, r, g, bl);
  }

  private write(b: Batch, m: Matrix, r: number, g: number, bl: number) {
    if (b.n * 16 >= b.m.length) return;
    b.m.set(m.m as unknown as Float32Array, b.n * 16);
    if (b.c) b.c.set([r, g, bl, 1], b.n * 4);
    b.n++;
  }

  add(v: VehicleVisual, time: number) {
    if (!v.visible) return;
    const s = SPECS[v.type];
    const lean = v.type === "moto" ? clamp(-v.roll * 4, -0.55, 0.55) : 0;
    Quaternion.RotationYawPitchRollToRef(v.yaw, 0, lean, this.q);
    Matrix.ComposeToRef(this.s.set(1, 1, 1), this.q, this.v.set(v.x, v.y, v.z), this.root);
    Quaternion.RotationYawPitchRollToRef(0, v.pitch, v.type === "moto" ? 0 : v.roll, this.q);
    Matrix.ComposeToRef(this.s.set(1, 1, 1), this.q, this.v.set(0, 0, 0), this.tmp);
    this.tmp.multiplyToRef(this.root, this.body);
    const t = v.type;
    this.push(`${t}_paint`, this.body, v.color.r, v.color.g, v.color.b);
    for (const p of ["glass", "trim", "chrome", "livery"]) this.push(`${t}_${p}`, this.body);
    const hero = t === "sports" && this.hubs.length > 0;
    if (hero) for (const k of this.heroTrim) this.push(k, this.body);
    const h = v.lights ? 7 : 0.5;
    this.push(`${t}_head`, this.body, h, h * 0.95, h * 0.85);
    const br = v.braking ? 5 : v.lights ? 1.2 : 0.22;
    this.push(`${t}_tail`, this.body, br, br * 0.02, br * 0.01);
    const blink = Math.sin(time * 9) > 0;
    for (const [side, key] of [[-1, "indL"], [1, "indR"]] as const) {
      const on = blink && (v.indicator === side || v.indicator === 2);
      this.push(`${t}_${key}`, this.body, on ? 6 : 0.25, on ? 2.2 : 0.09, 0.01);
    }
    if (t === "police") {
      const phase = Math.floor(time * 6) % 2;
      const r = v.siren && phase === 0 ? 14 : 0.15, b = v.siren && phase === 1 ? 16 : 0.15;
      this.push("police_barR", this.body, r, 0.02, 0.02);
      this.push("police_barB", this.body, 0.02, 0.06, b);
    }
    if (hero) {
      for (const hub of this.hubs) {
        Quaternion.RotationYawPitchRollToRef(hub.front ? v.steer : 0, v.spin % (Math.PI * 2), 0, this.q);
        Matrix.ComposeToRef(this.s.set(1, 1, 1), this.q, this.v.set(hub.x, hub.y, hub.z), this.tmp);
        this.tmp.multiplyToRef(this.root, this.wheel);
        this.push(hub.key, this.wheel);
      }
      return;
    }
    const wheels = v.type === "moto" ? [[0, s.a, 1], [0, -s.b, 0]] : [[-s.track, s.a, 1], [s.track, s.a, 1], [-s.track, -s.b, 0], [s.track, -s.b, 0]];
    for (const [x, z, front] of wheels) {
      Quaternion.RotationYawPitchRollToRef(front ? v.steer : 0, v.spin % (Math.PI * 2), 0, this.q);
      Matrix.ComposeToRef(this.s.set(s.wheelW, s.wheelR, s.wheelR), this.q, this.v.set(x, s.wheelR, z), this.tmp);
      this.tmp.multiplyToRef(this.root, this.wheel);
      this.push("tire", this.wheel);
      this.push("rim", this.wheel);
    }
  }

  commit() {
    for (const b of this.batches.values()) {
      const enabled = b.n > 0;
      if (b.mesh.isEnabled() !== enabled) b.mesh.setEnabled(enabled);
      if (!enabled) continue;
      b.mesh.thinInstanceCount = b.n;
      b.mesh.thinInstanceBufferUpdated("matrix");
      if (b.c) b.mesh.thinInstanceBufferUpdated("color");
    }
  }
}

export const PAINTS = ["#c1121f", "#f2f2ef", "#15161a", "#1f4e9c", "#0f8a7a", "#e8a317", "#8a8f98", "#5b2a86", "#e0567a", "#3a5a40", "#b9c2cc"].map((h) => Color3.FromHexString(h).toLinearSpace());
export const WHITE4 = new Color4(1, 1, 1, 1);
