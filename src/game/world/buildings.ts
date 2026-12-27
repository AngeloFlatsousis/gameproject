/** Modular procedural architecture. Shell = always visible massing, det = streamed close-range detail. */
import { Color4 } from "@babylonjs/core";
import { Builder, WHITE } from "./builder";
import { Colliders } from "./layout";
import { pick, range, Rng } from "../util";

export interface Ctx {
  shell: Builder;
  det: Builder;
  col: Colliders;
  r: Rng;
  inst: (proto: string, x: number, y: number, z: number, yaw?: number, scale?: number, color?: Color4) => void;
}

const hex = (h: string) => Color4.FromHexString(h + "ff").toLinearSpace();
export const PASTEL = ["#f6b8c4", "#a8e0d8", "#ffe3a8", "#c8d4ff", "#ffc9a3", "#f4f0e6", "#b9ecc0", "#e8c3f0"].map(hex);
const NEUTRAL = ["#eeeae2", "#d9cfc0", "#c6c9cc", "#e8ddc8", "#b9aea0", "#f2efe9"].map(hex);
const BRICKS = ["#ffffff", "#e8cfc2", "#d9b8a8", "#f2e2d0"].map(hex);

/** side: 0 faces -z, 1 faces +x, 2 faces +z, 3 faces -x */
export const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

export function sign(b: Builder, idx: number, x: number, y: number, z: number, w: number, h: number, side: number) {
  const [nx, nz] = DIRS[side];
  const rx = -nz, rz = nx; // viewer's right when looking at the face
  const col = idx % 2, row = Math.floor(idx / 2);
  const u0 = col * 0.5, u1 = u0 + 0.5, v1 = 1 - row / 8, v0 = v1 - 1 / 8;
  const P = (s: number, t: number) => [x + rx * s * w * 0.5 + nx * 0.06, y + t * h * 0.5, z + rz * s * w * 0.5 + nz * 0.06];
  b.quad("signs", P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), [u0, v0, u1, v1]);
}

/** Point on a face of a w×d footprint: `s` along the face, `out` away from it. */
function onFace(x: number, z: number, w: number, d: number, side: number, s: number, out: number): [number, number] {
  const [nx, nz] = DIRS[side];
  const half = side % 2 === 0 ? d / 2 : w / 2;
  return [x + nx * (half + out) - nz * s, z + nz * (half + out) + nx * s];
}
const faceLen = (w: number, d: number, side: number) => (side % 2 === 0 ? w : d);
/** box aligned to a face: len along the face, depth away from it */
function faceBox(b: Builder, key: string, x: number, z: number, w: number, d: number, side: number, s: number, out: number, y: number, len: number, h: number, depth: number, col = WHITE) {
  const [px, pz] = onFace(x, z, w, d, side, s, out);
  const even = side % 2 === 0;
  b.box(key, px, y, pz, even ? len : depth, h, even ? depth : len, col, 0, undefined, false);
}

function parapet(b: Builder, x: number, y: number, z: number, w: number, d: number, key: string, col = WHITE, h = 0.9) {
  b.box(key, x, y, z - d / 2 + 0.15, w, h, 0.3, col);
  b.box(key, x, y, z + d / 2 - 0.15, w, h, 0.3, col);
  b.box(key, x - w / 2 + 0.15, y, z, 0.3, h, d - 0.6, col);
  b.box(key, x + w / 2 - 0.15, y, z, 0.3, h, d - 0.6, col);
}

/** Poster hoarding on steel legs, lit from below. */
export function billboard(c: Ctx, x: number, y: number, z: number, w: number, side: number) {
  const { shell, det, r } = c;
  const [nx, nz] = DIRS[side];
  const rx = -nz, rz = nx;
  const h = w / 4, lift = 1.3;
  const idx = Math.floor(r() * 8);
  const u0 = (idx % 2) * 0.5, v1 = 1 - Math.floor(idx / 2) / 4;
  const P = (s: number, t: number, out: number) => [x + rx * s + nx * out, y + t, z + rz * s + nz * out];
  shell.quad("billboard", P(-w / 2, lift, 0.12), P(w / 2, lift, 0.12), P(w / 2, lift + h, 0.12), P(-w / 2, lift + h, 0.12), [u0, v1 - 0.25, u0 + 0.5, v1]);
  const even = side % 2 === 0;
  shell.box("darktrim", x, y + lift - 0.12, z, even ? w + 0.3 : 0.2, h + 0.24, even ? 0.2 : w + 0.3);
  for (const s of [-w * 0.32, w * 0.32]) {
    const p = P(s, 0, -0.1);
    det.box("darkmetal", p[0], p[1], p[2], 0.22, lift, 0.22);
    det.tube("darkmetal", [P(s, 0, -1.6), P(s, lift + h * 0.7, -0.2)], [0.07, 0.07], 5);
  }
  const walk = P(0, lift - 0.22, 0.4);
  det.box("darkmetal", walk[0], walk[1], walk[2], even ? w + 0.3 : 0.8, 0.07, even ? 0.8 : w + 0.3);
  for (let s = -w / 2 + 1; s <= w / 2 - 0.9; s += 2.4) {
    const p = P(s, lift - 0.12, 0.72);
    det.box("lampglow", p[0], p[1], p[2], 0.28, 0.1, 0.28);
  }
}

/** Plant, ducting, photovoltaics and dishes: what makes a flat roof read as a real one. */
function roofServices(c: Ctx, x: number, y: number, z: number, w: number, d: number) {
  const { det, r } = c;
  const px = () => x + range(r, -w * 0.36, w * 0.36), pz = () => z + range(r, -d * 0.36, d * 0.36);
  if (r() < 0.55 && w > 10) {
    const cols = Math.min(4, Math.floor(w / 4)), bx = x - w * 0.34, bz = z + d * 0.12;
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < 2; j++) {
        const ax = bx + i * 1.9, az = bz + j * 1.7;
        if (az + 1.2 > z + d / 2 - 0.5 || ax + 1.7 > x + w / 2 - 0.5) continue;
        det.quad("glass", [ax, y + 0.3, az], [ax + 1.7, y + 0.3, az], [ax + 1.7, y + 0.85, az + 1.1], [ax, y + 0.85, az + 1.1], [0, 0, 1, 1]);
        det.box("steel", ax + 0.85, y, az + 0.9, 1.6, 0.66, 0.08);
      }
  }
  for (let i = 0; i < 5; i++) {
    const vx = px(), vz = pz(), vh = range(r, 0.4, 1.3);
    det.cyl("steel", vx, y, vz, 0.16, 0.16, vh, 8);
    det.cyl("darkmetal", vx, y + vh, vz, 0.3, 0.12, 0.16, 8);
  }
  const ax = px(), az = pz();
  det.tube("steel", [[ax, y, az], [ax, y + 0.55, az], [x + w * 0.18, y + 0.55, az], [x + w * 0.18, y + 0.55, z - d * 0.15]], [0.24, 0.24, 0.24, 0.24], 6);
  if (r() < 0.6) {
    const sx = px(), sz = pz();
    det.cyl("darkmetal", sx, y, sz, 0.06, 0.06, 0.8, 6);
    det.tube("paint_white", [[sx, y + 0.9, sz], [sx + 0.12, y + 0.98, sz + 0.12], [sx + 0.2, y + 1.04, sz + 0.2]], [0.08, 0.55, 0.68], 14);
  }
  // stair head door
  det.box("darktrim", x + w * 0.18, y, z - d * 0.15 + Math.min(5, d * 0.3) / 2 + 0.03, 1, 2.2, 0.08);
}

function rooftop(c: Ctx, x: number, y: number, z: number, w: number, d: number) {
  const { det, r } = c;
  const n = 2 + Math.floor(r() * 5);
  for (let i = 0; i < n; i++) c.inst("ac", x + range(r, -w * 0.35, w * 0.35), y, z + range(r, -d * 0.35, d * 0.35), r() < 0.5 ? 0 : Math.PI / 2, range(r, 0.8, 1.4));
  c.shell.box("concrete", x + w * 0.18, y, z - d * 0.15, Math.min(6, w * 0.3), 3.2, Math.min(5, d * 0.3), NEUTRAL[2]);
  roofServices(c, x, y, z, w, d);
  if (r() < 0.45) {
    det.cyl("wood", x - w * 0.25, y + 2, z + d * 0.2, 1.8, 1.8, 3, 12);
    det.cyl("darkmetal", x - w * 0.25, y + 5, z + d * 0.2, 2, 0.1, 1, 12);
    for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) det.cyl("darkmetal", x - w * 0.25 + ox, y, z + d * 0.2 + oz, 0.1, 0.1, 2, 5);
  }
}

export function tower(c: Ctx, x: number, z: number, w: number, d: number, floors: number) {
  const { shell, det, r } = c;
  const style = pick(r, ["fc_glass", "fc_glass", "fc_glassdark", "fc_glassgold", "fc_office", "fc_slate", "fc_masonry"]);
  const tint = style === "fc_office" ? pick(r, NEUTRAL) : WHITE;
  const masonry = style === "fc_masonry";
  const setbacks = r() < 0.65 ? 3 : 1;
  // podium
  const pod = 7;
  shell.box("fc_shop", x, 0, z, w, pod, d, pick(r, NEUTRAL), 0, "gravel");
  det.box("trim", x, pod, z, w + 1.2, 0.4, d + 1.2);
  // stone colonnade and cornices around the podium
  for (let side = 0; side < 4; side++) {
    const len = faceLen(w, d, side);
    const n = Math.round(len / 4.5);
    for (let i = 0; i <= n; i++) {
      const s = -len / 2 + 0.4 + ((len - 0.8) / n) * i;
      if (Math.abs(s) < 3) continue;
      faceBox(det, "concrete", x, z, w, d, side, s, 0.18, 0, 0.62, pod, 0.36);
      faceBox(det, "trim", x, z, w, d, side, s, 0.24, 0, 0.82, 0.6, 0.48);
      faceBox(det, "trim", x, z, w, d, side, s, 0.24, pod - 0.45, 0.82, 0.3, 0.48);
      faceBox(det, "lampglow", x, z, w, d, side, s, 0.39, 2.9, 0.16, 0.5, 0.06);
    }
    faceBox(det, "darktrim", x, z, w, d, side, 0, 0.2, 3.45, len, 0.35, 0.4);
    // roof terrace planting on the podium
    for (let s = -len / 2 + 2; s < len / 2 - 1; s += 3.6) {
      const [qx, qz] = onFace(x, z, w, d, side, s, -0.6);
      c.inst("shrub", qx, pod + 0.4, qz, r() * 6, 0.9);
    }
  }
  let y = pod, cw = w - 3, cd = d - 3;
  let left = floors;
  for (let s = 0; s < setbacks; s++) {
    const f = s === setbacks - 1 ? left : Math.ceil(floors * (s === 0 ? 0.6 : 0.25));
    left -= f;
    if (f <= 0) break;
    const h = f * 3.5;
    shell.box(style, x, y, z, cw, h, cd, tint, 0, "gravel");
    // vertical fins and crown bands give each tower a silhouette
    if (style !== "fc_office" && !masonry) {
      const fins = Math.floor(cw / 6);
      for (let i = 0; i <= fins; i++) {
        const fx = x - cw / 2 + (cw / fins) * i;
        det.box("steel", fx, y, z - cd / 2 - 0.2, 0.18, h, 0.4);
        det.box("steel", fx, y, z + cd / 2 + 0.2, 0.18, h, 0.4);
      }
    } else {
      for (let k = 1; k < f; k++) det.box("concrete", x, y + k * 3.5 - 0.1, z, cw + 0.5, 0.2, cd + 0.5, tint);
    }
    y += h;
    shell.box("steel", x, y, z, cw + 0.4, 0.7, cd + 0.4, WHITE, 0, "gravel");
    if (s < setbacks - 1) parapet(det, x, y + 0.7, z, cw, cd, "steel");
    cw = Math.max(9, cw - 6);
    cd = Math.max(9, cd - 6);
  }
  rooftop(c, x, y + 0.7, z, cw, cd);
  if (r() < 0.6) {
    // open steel crown
    for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) shell.box("steel", x + ox * (cw / 2 + 1.4), y - 5, z + oz * (cd / 2 + 1.4), 0.4, 9, 0.4);
    for (const s of [-1, 1]) {
      shell.box("steel", x, y + 3.8, z + s * (cd / 2 + 1.4), cw + 3.2, 0.3, 0.3);
      shell.box("steel", x + s * (cw / 2 + 1.4), y + 3.8, z, 0.3, 0.3, cd + 3.2);
    }
    shell.cyl("steel", x, y, z, 0.35, 0.08, range(r, 8, 22), 6);
    c.inst("beacon", x, y + 14, z);
  }
  if (r() < 0.5) {
    const neon = pick(r, ["neon_cyan", "neon_pink", "neon_violet"]);
    shell.box(neon, x, y + 0.75, z, cw + 6.5, 0.12, cd + 6.5, WHITE);
  }
  // entrance
  for (let side = 0; side < 4; side++) {
    faceBox(det, "darkmetal", x, z, w, d, side, 0, 1.2, 3.4, 6, 0.22, 2.4);
    faceBox(det, "winroom", x, z, w, d, side, 0, 0.05, 0, 4, 3.2, 0.08);
    for (const s of [-2.05, 0, 2.05]) faceBox(det, "darktrim", x, z, w, d, side, s, 0.13, 0, 0.1, 3.3, 0.1);
  }
  c.col.add(x - w / 2, z - d / 2, x + w / 2, z + d / 2, y);
}

export function apartment(c: Ctx, x: number, z: number, w: number, d: number, floors: number, front: number) {
  const { shell, det, r } = c;
  const brick = r() < 0.3;
  const tint = brick ? pick(r, BRICKS) : pick(r, r() < 0.6 ? PASTEL : NEUTRAL);
  const h = floors * 3.5;
  shell.box(brick ? "fc_masonry" : "fc_apart", x, 0, z, w, h, d, brick ? WHITE : tint, 0, "gravel");
  if (brick) det.box("brick", x, 0, z, w + 0.1, 3.4, d + 0.1, tint);
  parapet(shell, x, h, z, w, d, "plaster", tint);
  for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) shell.box("plaster", x + (ox * w) / 2, 0, z + (oz * d) / 2, 0.7, h + 1.15, 0.7, tint);
  shell.box("trim", x, 3.45, z, w + 0.45, 0.3, d + 0.45);
  for (const side of [(front + 1) % 4, (front + 3) % 4]) {
    const len = faceLen(w, d, side);
    serviceWall(c, x, z, w, d, side, h);
    for (let f = 2; f < floors; f++) faceBox(det, "trim", x, z, w, d, side, 0, 0.09, f * 3.5 - 0.08, len, 0.14, 0.18);
    for (let s = -len / 2 + 6; s < len / 2 - 3; s += 6) faceBox(det, "plaster", x, z, w, d, side, s, 0.12, 3.5, 0.4, h - 3.5, 0.24, tint);
  }
  det.box("trim", x, h - 0.15, z, w + 0.5, 0.25, d + 0.5);
  const sides = [front, (front + 2) % 4];
  for (const side of sides) {
    const len = faceLen(w, d, side);
    const n = Math.floor(len / 6);
    for (let f = 1; f < floors; f++) {
      for (let i = 0; i < n; i++) {
        const s = -len / 2 + (len / n) * (i + 0.5);
        const y = f * 3.5;
        faceBox(det, "trim", x, z, w, d, side, s, 0.65, y - 0.08, 3.6, 0.16, 1.3);
        faceBox(det, "railglass", x, z, w, d, side, s, 1.27, y + 0.1, 3.6, 0.95, 0.04);
        faceBox(det, "steel", x, z, w, d, side, s, 1.27, y + 1.05, 3.64, 0.07, 0.07);
        if (r() < 0.18) {
          const [px, pz] = onFace(x, z, w, d, side, s + 1.1, 0.7);
          c.inst("shrub", px, y + 0.1, pz, r() * 6, 0.4);
        }
        if (r() < 0.14) {
          const [px, pz] = onFace(x, z, w, d, side, s + 2.3, 0.25);
          c.inst("ac", px, y + 1.4, pz, side % 2 ? Math.PI / 2 : 0, 0.55);
        }
      }
    }
    faceBox(det, "darktrim", x, z, w, d, side, 0, 0.1, 0, 2.4, 3, 0.2);
    faceBox(det, "trim", x, z, w, d, side, 0, 0.9, 3.1, 4, 0.2, 1.8);
  }
  rooftop(c, x, h, z, w, d);
  if (r() < 0.45) {
    const [bx, bz] = onFace(x, z, w, d, front, 0, -1);
    billboard(c, bx, h + 0.9, bz, Math.min(14, faceLen(w, d, front) - 3), front);
  }
  c.col.add(x - w / 2, z - d / 2, x + w / 2, z + d / 2, h);
}

export function shop(c: Ctx, x: number, z: number, w: number, d: number, front: number) {
  const { shell, det, r } = c;
  const floors = 1 + Math.floor(r() * 3);
  const h = floors * 3.5 + 0.8;
  const mat = pick(r, ["plaster", "plaster", "brick", "concrete"]);
  const tint = mat === "brick" ? pick(r, BRICKS) : pick(r, r() < 0.55 ? PASTEL : NEUTRAL);
  shell.box(mat, x, 3.5, z, w, h - 3.5, d, tint, 0, "gravel");
  shell.box("fc_shop", x, 0, z, w, 3.5, d, tint);
  parapet(shell, x, h, z, w, d, mat, tint, 0.6 + r() * 0.8);
  const len = faceLen(w, d, front);
  for (let f = 1; f < floors; f++)
    for (let s = -len / 2 + 2; s <= len / 2 - 2; s += 3) {
      faceBox(det, "winroom", x, z, w, d, front, s, 0.02, f * 3.5 + 0.8, 1.6, 1.9, 0.05);
      faceBox(det, "darktrim", x, z, w, d, front, s, 0.06, f * 3.5 + 0.8, 0.06, 1.9, 0.06);
      faceBox(det, "trim", x, z, w, d, front, s, 0.1, f * 3.5 + 0.68, 1.9, 0.14, 0.24);
      faceBox(det, "trim", x, z, w, d, front, s, 0.08, f * 3.5 + 2.7, 1.9, 0.16, 0.18);
    }
  for (let side = 0; side < 4; side++) {
    if (side === front) continue;
    serviceWall(c, x, z, w, d, side, h);
    const fl = faceLen(w, d, side);
    for (let f = 1; f < floors; f++)
      for (let s = -fl / 2 + 2.2; s <= fl / 2 - 2.2; s += 3.4) windowUnit(det, x, z, w, d, side, s, f * 3.5 + 0.9, 1.3, 1.7);
  }
  const rear = (front + 2) % 4;
  if (floors > 1) fireEscape(c, x, z, w, d, rear, faceLen(w, d, rear) / 2 - 3.6, floors);
  const idx = Math.floor(r() * 16);
  const [sx, sz] = onFace(x, z, w, d, front, 0, 0.16);
  faceBox(det, "darktrim", x, z, w, d, front, 0, 0.07, 3.45, Math.min(7.3, len - 1), 1.45, 0.14);
  sign(shell, idx, sx, 4.18, sz, Math.min(7, len - 1.3), 1.25, front);
  // striped awning built from alternating slats
  const stripe = hex(pick(r, ["#d93b58", "#1d8f8a", "#2751a8", "#e08a1e", "#222222"]));
  const aw = Math.min(len - 1, 10);
  for (let i = 0; i < 10; i++) {
    const s = -aw / 2 + (aw / 10) * (i + 0.5);
    const [ax, az] = onFace(x, z, w, d, front, s - aw / 20, 0);
    const [bx, bz] = onFace(x, z, w, d, front, s + aw / 20, 0);
    const [ex, ez] = onFace(x, z, w, d, front, s + aw / 20, 1.5);
    const [fx, fz] = onFace(x, z, w, d, front, s - aw / 20, 1.5);
    det.quad("plastic", [fx, 2.75, fz], [ex, 2.75, ez], [bx, 3.35, bz], [ax, 3.35, az], [0, 0, 1, 1], i % 2 ? stripe : NEUTRAL[5]);
  }
  for (const s of [-len / 2 + 0.3, len / 2 - 0.3]) faceBox(det, mat, x, z, w, d, front, s, 0.15, 0, 0.6, h, 0.3, tint);
  if (r() < 0.5) {
    const [px, pz] = onFace(x, z, w, d, front, len / 2 - 1.4, 2.4);
    c.inst("umbrella", px, 0, pz, r() * 6, 1, pick(r, PASTEL));
  }
  faceBox(det, pick(r, ["neon_pink", "neon_cyan", "neon_amber", "neon_violet"]), x, z, w, d, front, 0, 0.18, 4.95, Math.min(7.3, len - 1), 0.07, 0.07);
  rooftop(c, x, h, z, w, d);
  if (r() < 0.35) {
    const [bx, bz] = onFace(x, z, w, d, front, 0, -1.4);
    billboard(c, bx, h + 0.3, bz, Math.min(10, len - 2), front);
  }
  c.col.add(x - w / 2, z - d / 2, x + w / 2, z + d / 2, h);
}

export function nightclub(c: Ctx, x: number, z: number) {
  const { shell, det } = c;
  shell.box("plaster", x, 0, z, 24, 7, 30, NEUTRAL[4], 0, "gravel");
  faceBox(shell, "fc_shop", x, z, 24, 30, 3, 0, 0.1, 0, 22, 3.5, 0.2);
  shell.box("fc_glassdark", x, 7, z, 20, 10.5, 24, WHITE, 0, "gravel");
  for (let k = 0; k < 4; k++) shell.box(k % 2 ? "neon_pink" : "neon_violet", x, 9 + k * 2.6, z, 20.3, 0.14, 24.3);
  shell.box("neon_cyan", x, 7.05, z, 24.3, 0.1, 30.3);
  sign(shell, 2, x - 12.2, 5.4, z, 14, 2.4, 3);
  for (let side = 0; side < 3; side++) {
    serviceWall(c, x, z, 24, 30, side, 7);
    const len = faceLen(24, 30, side);
    let n = 0;
    for (let s = -len / 2 + 3; s <= len / 2 - 3; s += 4.5, n++) {
      faceBox(det, "darktrim", x, z, 24, 30, side, s, 0.1, 0, 0.5, 6.8, 0.2);
      faceBox(det, n % 2 ? "neon_pink" : "neon_violet", x, z, 24, 30, side, s, 0.22, 0.8, 0.07, 5.2, 0.05);
      if (s + 2.25 <= len / 2 - 2) {
        const [px, pz] = onFace(x, z, 24, 30, side, s + 2.25, 0.08);
        sign(det, (n + side * 3) % 16, px, 3.6, pz, 3, 1.1, side);
      }
    }
  }
  faceBox(det, "darktrim", x, z, 24, 30, 3, 0, 1.4, 3.4, 8, 0.3, 2.8);
  for (const s of [-2.2, 2.2]) faceBox(det, "neon_pink", x, z, 24, 30, 3, s, 0.3, 0, 0.14, 3.4, 0.14);
  c.col.add(x - 12, z - 15, x + 12, z + 15, 18);
}

export function deco(c: Ctx, x: number, z: number, w: number, d: number, floors: number, signIdx: number) {
  const { shell, det, r } = c;
  const tint = pick(r, PASTEL);
  const h = floors * 3.5;
  const front = 3; // hotels face the western road
  shell.box("fc_apart", x, 0, z, w, h, d, tint, 0, "gravel");
  // rounded corner columns
  for (const sz of [-1, 1]) shell.cyl("plaster", x - w / 2 + 1.2, 0, z + (sz * d) / 2 - sz * 1.2, 1.8, 1.8, h + 0.6, 18, tint);
  // eyebrow ledges
  for (let f = 1; f <= floors; f++) {
    det.box("trim", x - 0.5, f * 3.5 - 0.18, z, w + 1.6, 0.18, d + 0.4);
  }
  const neon = pick(r, ["neon_pink", "neon_cyan", "neon_violet", "neon_amber"]);
  const neon2 = neon === "neon_cyan" ? "neon_pink" : "neon_cyan";
  // central fin with stepped crown
  faceBox(shell, "plaster", x, z, w, d, front, 0, 0.5, 3.5, 3.2, h - 1, 1, NEUTRAL[5]);
  faceBox(shell, "plaster", x, z, w, d, front, 0, 0.4, h + 2.5, 2.2, 1.4, 0.8, tint);
  faceBox(shell, "plaster", x, z, w, d, front, 0, 0.35, h + 3.9, 1.1, 1.2, 0.7, NEUTRAL[5]);
  for (const s of [-1.45, 1.45]) faceBox(shell, neon, x, z, w, d, front, s, 1.05, 4, 0.1, h - 1.5, 0.1);
  shell.box(neon2, x - 0.5, h + 0.05, z, w + 1.7, 0.1, d + 0.5);
  shell.box(neon, x - 0.5, 3.55, z, w + 1.75, 0.09, d + 0.55);
  parapet(shell, x, h + 0.16, z, w, d, "plaster", tint);
  const [sx, sz] = onFace(x, z, w, d, front, 0, 2.6);
  faceBox(det, "darktrim", x, z, w, d, front, 0, 1.25, 3.7, 8.4, 1.7, 2.6);
  sign(shell, signIdx, sx, 4.55, sz, 8, 1.55, front);
  // porch terrace with columns and café furniture
  faceBox(det, "paving", x, z, w, d, front, 0, 2, 0, d - 2, 0.12, 4);
  for (let s = -d / 2 + 3; s <= d / 2 - 3; s += 5) {
    const [px, pz] = onFace(x, z, w, d, front, s, 2.6);
    if (Math.abs(s) > 3) c.inst("umbrella", px, 0.1, pz, r() * 6, 1, pick(r, PASTEL));
    const [qx, qz] = onFace(x, z, w, d, front, s + 2.5, 1.2);
    c.inst("shrub", qx, 0, qz, r() * 6, 0.8);
  }
  rooftop(c, x, h, z, w, d);
  c.col.add(x - w / 2, z - d / 2, x + w / 2, z + d / 2, h);
}

export function house(c: Ctx, x: number, z: number, front: number, lux = false) {
  const { shell, det, r } = c;
  const [nx, nz] = DIRS[front];
  const tint = pick(r, r() < 0.55 ? PASTEL : NEUTRAL);
  const even = front % 2 === 0;
  const len = lux ? 15 : 12, dep = lux ? 12 : 9;
  const w = even ? len : dep, d = even ? dep : len;
  const two = lux || r() < 0.35;
  const h = two ? 7 : 3.5;
  shell.box("plaster", x, 0, z, w, h, d, tint, 0, lux ? "gravel" : "plaster");
  det.box("concrete", x, 0, z, w + 0.12, 0.35, d + 0.12);
  for (let side = 0; side < 4; side++) {
    const fl = faceLen(w, d, side);
    const n = Math.floor((fl - 1) / 3.2);
    for (let f = 0; f < (two ? 2 : 1); f++)
      for (let i = 0; i < n; i++) {
        const s = -fl / 2 + (fl / n) * (i + 0.5);
        // keep the front door and its porch clear
        if (f === 0 && side === front && Math.abs(s + 1) < 1.8) continue;
        windowUnit(det, x, z, w, d, side, s, f * 3.5 + 0.95, 1.6, 1.5, !lux && side === front);
      }
  }
  if (lux) {
    shell.box("trim", x, h, z, w + 1.6, 0.35, d + 1.6);
    shell.box("fc_glass", x + (even ? 3 : 0), h + 0.35, z + (even ? 0 : 3), even ? 7 : w - 3, 3.5, even ? d - 3 : 7, WHITE, 0, "trim");
    for (const side of [front]) {
      faceBox(det, "trim", x, z, w, d, side, 0, 0.9, 3.4, len, 0.2, 1.8);
      faceBox(det, "railglass", x, z, w, d, side, 0, 1.75, 3.6, len, 1, 0.05);
    }
  } else {
    // gabled tile roof
    const ov = 0.6, rh = 2.2;
    const x0 = x - w / 2 - ov, x1 = x + w / 2 + ov, z0 = z - d / 2 - ov, z1 = z + d / 2 + ov;
    if (w >= d) {
      shell.quad("roof", [x0, h, z0], [x1, h, z0], [x1, h + rh, z], [x0, h + rh, z], [x0, 0, x1, d * 0.6]);
      shell.quad("roof", [x1, h, z1], [x0, h, z1], [x0, h + rh, z], [x1, h + rh, z], [x0, 0, x1, d * 0.6]);
      for (const gx of [x - w / 2, x + w / 2]) {
        const s = gx < x ? 1 : -1;
        shell.quad("plaster", [gx, h, z + (s * d) / 2], [gx, h, z - (s * d) / 2], [gx, h + rh, z], [gx, h + rh, z], [0, 0, d, rh], tint);
      }
    } else {
      shell.quad("roof", [x0, h, z1], [x0, h, z0], [x, h + rh, z0], [x, h + rh, z1], [z0, 0, z1, w * 0.6]);
      shell.quad("roof", [x1, h, z0], [x1, h, z1], [x, h + rh, z1], [x, h + rh, z0], [z0, 0, z1, w * 0.6]);
      for (const gz of [z - d / 2, z + d / 2]) {
        const s = gz < z ? 1 : -1;
        shell.quad("plaster", [x - (s * w) / 2, h, gz], [x + (s * w) / 2, h, gz], [x, h + rh, gz], [x, h + rh, gz], [0, 0, w, rh], tint);
      }
    }
  }
  if (!lux) {
    const along = w >= d;
    det.box("darktrim", x, h + 2.14, z, along ? w + 1.3 : 0.3, 0.14, along ? 0.3 : d + 1.3);
    for (const s of [-1, 1]) {
      const gx = along ? x : x + s * (w / 2 + 0.6), gz = along ? z + s * (d / 2 + 0.6) : z;
      det.box("trim", gx, h - 0.14, gz, along ? w + 1.2 : 0.14, 0.16, along ? 0.14 : d + 1.2);
      const [px, pz] = onFace(x, z, w, d, front, -1 + s * 1.2, 1.5);
      det.cyl("trim", px, 0, pz, 0.07, 0.07, 2.68, 8);
    }
  }
  faceBox(det, "wood", x, z, w, d, front, -1, 0.06, 0, 1.3, 2.5, 0.12);
  faceBox(det, "trim", x, z, w, d, front, -1, 0.8, 2.65, 2.6, 0.14, 1.6);
  faceBox(det, "steel", x, z, w, d, front, -0.6, 0.14, 1.1, 0.08, 0.2, 0.08);
  faceBox(det, "concrete", x, z, w, d, front, -1, 0.8, 0, 2.2, 0.15, 1.6);
  faceBox(det, "lampglow", x, z, w, d, front, 0.2, 0.1, 2.2, 0.18, 0.28, 0.14);
  // chimney / AC
  if (!lux && r() < 0.5) det.box("brick", x + w * 0.25, h, z + d * 0.15, 0.8, 2.6, 0.8);
  c.inst("ac", x - nx * (w / 2 + 0.7), 0, z - nz * (d / 2 + 0.7), 0, 0.8);
  for (let i = -1; i <= 1; i += 2) {
    const [px, pz] = onFace(x, z, w, d, front, i * (len / 2 - 1.2), 1);
    c.inst("shrub", px, 0, pz, r() * 6, 0.9);
  }
  c.col.add(x - w / 2, z - d / 2, x + w / 2, z + d / 2, h + 2);
}

/** A framed window with real depth: glazing, surround, projecting sill, mullion and optional shutters. */
function windowUnit(b: Builder, x: number, z: number, w: number, d: number, side: number, s: number, y: number, ww: number, wh: number, shutters = false) {
  faceBox(b, "winroom", x, z, w, d, side, s, 0.02, y, ww, wh, 0.04);
  faceBox(b, "trim", x, z, w, d, side, s, 0.09, y - 0.1, ww + 0.34, 0.1, 0.2);
  faceBox(b, "trim", x, z, w, d, side, s, 0.06, y + wh, ww + 0.24, 0.14, 0.14);
  for (const o of [-ww / 2 - 0.04, ww / 2 + 0.04]) faceBox(b, "trim", x, z, w, d, side, s + o, 0.05, y, 0.09, wh, 0.11);
  faceBox(b, "trim", x, z, w, d, side, s, 0.055, y, 0.05, wh, 0.05);
  if (shutters) for (const o of [-ww / 2 - 0.34, ww / 2 + 0.34]) faceBox(b, "wood", x, z, w, d, side, s + o, 0.07, y, 0.46, wh, 0.07);
}

/** Services that make a secondary elevation read as a real building: downpipes, cornice, conduit and vents. */
function serviceWall(c: Ctx, x: number, z: number, w: number, d: number, side: number, h: number) {
  const { det, r } = c;
  const len = faceLen(w, d, side);
  for (const s of [-len / 2 + 0.35, len / 2 - 0.35]) {
    faceBox(det, "darkmetal", x, z, w, d, side, s, 0.12, 0, 0.13, h, 0.13);
    faceBox(det, "darkmetal", x, z, w, d, side, s, 0.16, h - 0.45, 0.34, 0.4, 0.26);
  }
  faceBox(det, "trim", x, z, w, d, side, 0, 0.12, h - 0.22, len + 0.3, 0.22, 0.26);
  faceBox(det, "concrete", x, z, w, d, side, 0, 0.06, 0, len, 0.45, 0.12);
  faceBox(det, "darkmetal", x, z, w, d, side, 0, 0.08, 3.12, len - 1.4, 0.07, 0.07);
  for (let s = -len / 2 + 2; s < len / 2 - 1.5; s += range(r, 4, 7)) {
    const [px, pz] = onFace(x, z, w, d, side, s, 0.16);
    if (r() < 0.4) c.inst("walllamp", px, 2.5, pz, Math.atan2(DIRS[side][0], DIRS[side][1]), 1);
    else faceBox(det, "steel", x, z, w, d, side, s, 0.1, range(r, 0.8, 2.2), 0.55, 0.7, 0.18);
  }
}

/** Steel fire escape: a railed landing per floor linked by inclined stairs. */
function fireEscape(c: Ctx, x: number, z: number, w: number, d: number, side: number, s: number, floors: number) {
  const { det } = c;
  for (let f = 1; f < floors; f++) {
    const y = f * 3.5 + 0.35;
    faceBox(det, "darkmetal", x, z, w, d, side, s, 0.62, y, 3.2, 0.08, 1.2);
    faceBox(det, "darkmetal", x, z, w, d, side, s, 1.2, y + 1.0, 3.2, 0.06, 0.05);
    for (let k = 0; k <= 8; k++) faceBox(det, "darkmetal", x, z, w, d, side, s - 1.57 + k * 0.39, 1.2, y, 0.035, 1.0, 0.035);
    const dir = f % 2 ? 1 : -1;
    for (const out of [0.45, 1.05]) {
      const [ax, az] = onFace(x, z, w, d, side, s - 1.2 * dir, out);
      const [bx, bz] = onFace(x, z, w, d, side, s + 1.2 * dir, out);
      det.tube("darkmetal", [[ax, f === 1 ? 2.3 : y - 3.5, az], [bx, y, bz]], [0.045, 0.045], 4);
    }
    for (let k = 1; k < 11; k++) {
      const yy = (f === 1 ? 2.3 : y - 3.5) + (k / 11) * (f === 1 ? y - 2.3 : 3.5);
      faceBox(det, "darkmetal", x, z, w, d, side, s + (-1.2 + (k / 11) * 2.4) * dir, 0.75, yy, 0.22, 0.035, 0.62);
    }
  }
}

export function warehouse(c: Ctx, x: number, z: number, w: number, d: number) {
  const { shell, det, r } = c;
  const tint = pick(r, NEUTRAL);
  const h = 8 + r() * 3;
  shell.box("metalwall", x, 0, z, w, h, d, tint, 0, "metalwall");
  shell.box("darktrim", x, h, z, w + 0.6, 0.3, d + 0.6);
  det.box("concrete", x, 0, z, w + 0.3, 0.8, d + 0.3);
  for (let s = -w / 2 + 5; s <= w / 2 - 5; s += 8) {
    for (const o of [-1.15, 1.15]) {
      const [px, pz] = onFace(x, z, w, d, 2, s + o, 0.12);
      c.inst("shutter", px, 0.85, pz, 0, 1.55);
    }
    const [lx, lz] = onFace(x, z, w, d, 2, s, 0.18);
    c.inst("walllamp", lx, 5.45, lz, 0, 1.3);
    faceBox(det, "paint_yellow", x, z, w, d, 2, s - 2.5, 0.1, 0, 0.3, 5.3, 0.2);
    faceBox(det, "paint_yellow", x, z, w, d, 2, s + 2.5, 0.1, 0, 0.3, 5.3, 0.2);
    faceBox(det, "lampglow", x, z, w, d, 2, s, 0.2, 5.6, 0.8, 0.2, 0.3);
  }
  for (let i = 0; i < 4; i++) det.cyl("steel", x - w / 3 + i * (w / 5), h, z, 0.8, 0.8, 1.2, 10);
  for (let side = 0; side < 4; side++) {
    serviceWall(c, x, z, w, d, side, h);
    const len = faceLen(w, d, side);
    for (let s = -len / 2 + 3; s <= len / 2 - 3; s += 4.5) windowUnit(det, x, z, w, d, side, s, h - 2.3, 2.6, 1.05);
    faceBox(det, "brick", x, z, w, d, side, 0, 0.02, 0.45, len - 0.02, 1.5, 0.06);
  }
  billboard(c, x, h, z - d / 2 + 1.5, Math.min(16, w - 8), 0);
  c.col.add(x - w / 2, z - d / 2, x + w / 2, z + d / 2, h);
}

export function containers(c: Ctx, x: number, z: number, n: number) {
  const cols = ["#b8432f", "#2d5f8a", "#3b7a57", "#d0912a", "#8a8f96"].map(hex);
  for (let i = 0; i < n; i++) {
    const cx = x + (i % 3) * 3, levels = 1 + Math.floor(c.r() * 3);
    for (let l = 0; l < levels; l++) c.shell.box("metalwall", cx, l * 2.6, z + Math.floor(i / 3) * 7, 2.5, 2.55, 6.1, pick(c.r, cols), 0, undefined, false);
    c.col.add(cx - 1.25, z + Math.floor(i / 3) * 7 - 3.05, cx + 1.25, z + Math.floor(i / 3) * 7 + 3.05, levels * 2.6);
  }
}

export function gasStation(c: Ctx, x: number, z: number) {
  const { shell, det } = c;
  shell.box("plaster", x, 0, z - 22, 20, 4.2, 10, NEUTRAL[5], 0, "gravel");
  shell.box("fc_shop", x, 0, z - 16.9, 18, 3.5, 0.3, WHITE);
  sign(shell, 8, x, 4.9, z - 16.7, 8, 1.3, 2);
  c.col.add(x - 10, z - 27, x + 10, z - 17, 5);
  // canopy
  shell.box("trim", x, 5.2, z + 4, 30, 0.9, 16, WHITE, 0, "trim", false);
  shell.box("neon_amber", x, 5.55, z + 4, 30.2, 0.2, 16.2, WHITE);
  sign(shell, 9, x, 6.8, z + 12, 9, 1.4, 2);
  sign(shell, 9, x, 6.8, z - 4, 9, 1.4, 0);
  for (const ox of [-9, 0, 9]) {
    det.box("lampglow", x + ox, 5.12, z + 4, 3, 0.08, 1.2, WHITE, 0, undefined, false);
    for (const oz of [0, 8]) {
      det.box("concrete", x + ox, 0, z + oz, 1.4, 0.2, 2.8);
      det.box("paint_white", x + ox, 0.2, z + oz, 0.7, 1.7, 1.1);
      det.box("glass", x + ox, 1.2, z + oz, 0.75, 0.5, 0.8);
      det.box("neon_cyan", x + ox, 1.9, z + oz, 0.72, 0.1, 1.12);
      c.col.add(x + ox - 0.5, z + oz - 1, x + ox + 0.5, z + oz + 1, 2);
    }
    shell.cyl("steel", x + ox, 0, z + 4, 0.28, 0.28, 5.2, 10);
    c.col.post(x + ox, z + 4, 0.35);
  }
}

export function garage(c: Ctx, x: number, z: number) {
  const { shell, det } = c;
  const w = 48, d = 42;
  for (let f = 1; f <= 5; f++) {
    shell.box("concrete", x, f * 3.2 - 0.35, z, w, 0.35, d, NEUTRAL[2], 0, "asphalt", false);
    parapet(shell, x, f * 3.2, z, w, d, "concrete", NEUTRAL[3], 1);
    for (let ox = -w / 2 + 8; ox < w / 2 - 4; ox += 8) det.box("lampglow", x + ox, f * 3.2 - 0.45, z, 1.6, 0.1, 0.3, WHITE, 0, undefined, false);
  }
  for (let ox = -w / 2 + 0.4; ox <= w / 2; ox += (w - 0.8) / 6)
    for (const oz of [-d / 2 + 0.4, 0, d / 2 - 0.4]) {
      shell.box("concrete", x + ox, 0, z + oz, 0.6, 16, 0.6, NEUTRAL[0]);
      c.col.post(x + ox, z + oz, 0.35);
    }
  shell.box("concrete", x - w / 2 + 3, 0, z - d / 2 + 4, 6, 18.5, 8, NEUTRAL[5]);
  c.col.add(x - w / 2, z - d / 2, x - w / 2 + 6, z - d / 2 + 8, 19);
  sign(shell, 15, x - w / 2 + 3, 17, z - d / 2, 5.5, 1.4, 0);
}
