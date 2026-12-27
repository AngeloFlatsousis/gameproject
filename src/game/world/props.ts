/** Prototype meshes for instanced vegetation, street furniture and props. */
import { Color4 } from "@babylonjs/core";
import { Builder, WHITE } from "./builder";
import { rng } from "../util";

/** Curved, textured frond strip with a drooping, twisting tip. */
function frond(b: Builder, cx: number, cy: number, cz: number, yaw: number, lift: number, len: number, width: number, col = WHITE, twist = 0) {
  const g = b.geo("frond");
  const s = g.count;
  const N = 14;
  const dx = Math.sin(yaw), dz = Math.cos(yaw), rx = dz, rz = -dx;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const out = len * t * (1 - 0.16 * t);
    const y = cy + len * (lift * t - (0.42 + lift * 0.3) * t * t - 0.2 * t * t * t * t);
    const wd = width * (0.3 + Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.08)) * 0.8);
    const px = cx + dx * out, pz = cz + dz * out;
    const roll = twist * t;
    // V cross-section: centre spine raised above both edges, leaflets hanging further toward the tip
    const fold = wd * (0.3 + 0.35 * t);
    g.vert(px - rx * wd, y - fold - roll * wd, pz - rz * wd, -rx * 0.4, 0.9, -rz * 0.4, t, 0, col);
    g.vert(px, y, pz, 0, 1, 0, t, 0.5, col);
    g.vert(px + rx * wd, y - fold + roll * wd, pz + rz * wd, rx * 0.4, 0.9, rz * 0.4, t, 1, col);
  }
  for (let i = 0; i < N; i++) {
    const a = s + i * 3, n = a + 3;
    g.i.push(a, a + 1, n + 1, a, n + 1, n, a + 1, a + 2, n + 2, a + 1, n + 2, n + 1);
  }
}

function palm(seed: number, height: number, lean: number) {
  const b = new Builder();
  const r = rng(seed);
  const pts: number[][] = [], rad: number[] = [];
  const N = 36;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    pts.push([lean * t * t, height * t, lean * 0.35 * t * t]);
    // flared root boss, slight waist and leaf-scar rings
    rad.push((0.3 - 0.13 * t) * (i % 2 ? 1.0 : 1.16) + 0.22 * Math.pow(1 - t, 8));
  }
  b.tube("bark", pts, rad, 12);
  const [tx, ty, tz] = pts[N];
  // green crownshaft and the boot of old leaf bases below it
  b.tube("plastic", [[tx, ty - 0.2, tz], [tx, ty + 0.25, tz], [tx, ty + 0.85, tz]], [0.2, 0.27, 0.08], 10, new Color4(0.13, 0.22, 0.04, 1));
  b.tube("bark", [[tx, ty - 0.75, tz], [tx, ty - 0.3, tz], [tx, ty - 0.05, tz]], [0.19, 0.33, 0.21], 12);
  // coconut cluster
  for (let k = 0; k < 6; k++) {
    const a = k * 1.9 + r(), cx = tx + Math.cos(a) * 0.29, cz = tz + Math.sin(a) * 0.29, cy = ty - 0.08 - r() * 0.3;
    const nut = new Color4(0.55 + r() * 0.4, 0.5 + r() * 0.25, 0.22, 1);
    b.tube("plastic", [[cx, cy - 0.17, cz], [cx, cy - 0.12, cz], [cx, cy, cz], [cx, cy + 0.12, cz], [cx, cy + 0.16, cz]], [0.02, 0.12, 0.15, 0.11, 0.02], 8, new Color4(nut.r * 0.22, nut.g * 0.22, nut.b * 0.12, 1));
  }
  // young upright fronds, the spreading canopy, then a few older drooping ones
  for (let i = 0; i < 23; i++) {
    const yaw = i * 2.39996 + r() * 0.3;
    const tier = i < 6 ? 2 : i < 16 ? 1 : 0;
    const shade = 0.82 + r() * 0.3 + tier * 0.08;
    frond(b, tx, ty + 0.1 + tier * 0.2, tz, yaw, -0.05 + tier * 0.42 + r() * 0.22, 3.5 + r() * 1.3 - (tier === 2 ? 0.5 : 0), 0.82, new Color4(shade, shade, shade * 0.95, 1), r() - 0.5);
  }
  for (let i = 0; i < 4; i++)
    frond(b, tx, ty - 0.25, tz, i * 1.7 + r(), -0.55 - r() * 0.3, 2.6 + r(), 0.5, new Color4(1.5, 0.85, 0.35, 1), r() - 0.5);
  return b;
}

function cards(b: Builder, cx: number, cy: number, cz: number, rx: number, ry: number, n: number, size: number, seed: number) {
  const r = rng(seed);
  const g = b.geo("leaves");
  for (let i = 0; i < n; i++) {
    const u = r() * 2 - 1, a = r() * Math.PI * 2, q = Math.sqrt(1 - u * u), rad = 0.55 + r() * 0.45;
    const nx = q * Math.cos(a), ny = u, nz = q * Math.sin(a);
    const px = cx + nx * rx * rad, py = cy + ny * ry * rad, pz = cz + nz * rx * rad;
    const yaw = r() * 6.28, tilt = r() * 1.6 - 0.8;
    const ax = Math.cos(yaw) * size, az = Math.sin(yaw) * size;
    const bx = -Math.sin(yaw) * Math.sin(tilt) * size, by = Math.cos(tilt) * size, bz = Math.cos(yaw) * Math.sin(tilt) * size;
    const sh = 0.7 + 0.45 * ((ny + 1) / 2);
    const col = new Color4(sh, sh, sh * 0.9, 1);
    const s = g.count;
    g.vert(px - ax - bx, py - by, pz - az - bz, nx, ny + 0.4, nz, 0, 0, col);
    g.vert(px + ax - bx, py - by, pz + az - bz, nx, ny + 0.4, nz, 1, 0, col);
    g.vert(px + ax + bx, py + by, pz + az + bz, nx, ny + 0.4, nz, 1, 1, col);
    g.vert(px - ax + bx, py + by, pz - az + bz, nx, ny + 0.4, nz, 0, 1, col);
    g.i.push(s, s + 1, s + 2, s, s + 2, s + 3);
  }
}

export function makeProtos(): Record<string, Builder> {
  const P: Record<string, Builder> = {};
  const make = (name: string, f: (b: Builder) => void) => {
    const b = new Builder();
    f(b);
    P[name] = b;
  };
  P.palmA = palm(1, 9.5, 1.2);
  P.palmB = palm(2, 12.5, 2.2);
  P.palmC = palm(3, 7, 0.5);
  make("tree", (b) => {
    b.tube("bark", [[0, 0, 0], [0.1, 1.8, 0], [0, 3.2, 0.1]], [0.3, 0.22, 0.16], 8);
    for (const [x, y, z] of [[1.3, 4.4, 0.4], [-1.1, 4.2, -0.8], [0.1, 5.2, 0.3], [-0.4, 3.9, 1.2]]) {
      b.tube("bark", [[0, 2.6, 0], [x * 0.6, y - 0.6, z * 0.6]], [0.13, 0.06], 5);
      cards(b, x, y, z, 1.7, 1.25, 90, 0.42, Math.round(x * 100 + 500));
    }
  });
  make("shrub", (b) => cards(b, 0, 0.5, 0, 0.75, 0.55, 60, 0.22, 8));
  make("hedge", (b) => {
    for (let x = -1; x <= 1; x++) cards(b, x * 0.7, 0.55, 0, 0.55, 0.55, 45, 0.2, 30 + x);
  });
  make("grass", (b) => {
    const r = rng(4);
    const g = b.geo("leaves");
    for (let i = 0; i < 26; i++) {
      const a = r() * 6.28, d = r() * 0.7, x = Math.cos(a) * d, z = Math.sin(a) * d, h = 0.18 + r() * 0.22, y = r() * 6.28;
      const s = g.count;
      const col = new Color4(0.9, 1, 0.55, 1);
      g.vert(x - Math.cos(y) * 0.025, 0, z - Math.sin(y) * 0.025, 0, 1, 0, 0.45, 0.45, col);
      g.vert(x + Math.cos(y) * 0.025, 0, z + Math.sin(y) * 0.025, 0, 1, 0, 0.55, 0.45, col);
      g.vert(x + (r() - 0.5) * 0.2, h, z + (r() - 0.5) * 0.2, 0, 1, 0, 0.5, 0.55, col);
      g.i.push(s, s + 1, s + 2);
    }
  });
  make("lamp", (b) => {
    b.cyl("darkmetal", 0, 0, 0, 0.2, 0.16, 0.6, 10);
    b.cyl("darkmetal", 0, 0.6, 0, 0.1, 0.07, 6.2, 8);
    b.tube("darkmetal", [[0, 6.7, 0], [0, 7.3, 0.4], [0, 7.4, 1.2], [0, 7.3, 1.9]], [0.07, 0.06, 0.05, 0.05], 6);
    b.box("darkmetal", 0, 7.22, 2.1, 0.42, 0.16, 0.75);
    b.box("lampglow", 0, 7.16, 2.1, 0.32, 0.07, 0.6, WHITE, 0, undefined, false);
  });
  make("bench", (b) => {
    for (let i = 0; i < 4; i++) b.box("wood", 0, 0.45, -0.2 + i * 0.13, 1.8, 0.04, 0.11, WHITE, 0, undefined, false);
    for (let i = 0; i < 3; i++) b.box("wood", 0, 0.62 + i * 0.14, 0.27 + i * 0.03, 1.8, 0.1, 0.04, WHITE, 0, undefined, false);
    for (const x of [-0.8, 0.8]) {
      b.box("darkmetal", x, 0, -0.2, 0.08, 0.45, 0.08);
      b.box("darkmetal", x, 0, 0.27, 0.08, 1, 0.08);
      b.box("darkmetal", x, 0.66, 0.02, 0.06, 0.05, 0.56);
    }
  });
  make("bin", (b) => {
    b.cyl("darkmetal", 0, 0, 0, 0.3, 0.35, 0.95, 14, WHITE, false);
    b.cyl("steel", 0, 0.95, 0, 0.38, 0.28, 0.12, 14);
  });
  make("hydrant", (b) => {
    const red = new Color4(0.55, 0.03, 0.02, 1);
    b.cyl("plastic", 0, 0, 0, 0.18, 0.15, 0.62, 10, red);
    b.cyl("plastic", 0, 0.62, 0, 0.17, 0.05, 0.16, 10, red);
    b.box("plastic", 0, 0.34, 0, 0.5, 0.14, 0.14, red);
  });
  make("meter", (b) => {
    b.cyl("steel", 0, 0, 0, 0.04, 0.04, 1.05, 6);
    b.box("darkmetal", 0, 1.05, 0, 0.2, 0.34, 0.14);
    b.box("glass", 0, 1.2, -0.075, 0.13, 0.12, 0.01);
  });
  make("pole", (b) => {
    b.cyl("wood", 0, 0, 0, 0.18, 0.12, 10.5, 8);
    b.box("wood", 0, 9.6, 0, 2.2, 0.12, 0.12);
    b.box("wood", 0, 8.9, 0, 1.6, 0.1, 0.1);
    for (const x of [-0.95, -0.4, 0.4, 0.95]) b.cyl("glass", x, 9.72, 0, 0.05, 0.03, 0.16, 6);
    b.cyl("steel", 0.3, 7.6, 0, 0.26, 0.26, 0.8, 10);
  });
  make("ac", (b) => {
    b.box("paint_white", 0, 0, 0, 1.3, 0.75, 0.8);
    b.cyl("darktrim", -0.25, 0.75, 0, 0.3, 0.3, 0.04, 12);
    for (let i = 0; i < 5; i++) b.box("darktrim", 0.1, 0.14 + i * 0.11, -0.41, 0.85, 0.035, 0.02);
  });
  make("busstop", (b) => {
    for (const x of [-1.8, 1.8]) b.cyl("darkmetal", x, 0, 0.7, 0.06, 0.06, 2.5, 8);
    b.box("darkmetal", 0, 2.5, 0.15, 4, 0.12, 1.5);
    b.box("railglass", 0, 0.3, 0.72, 3.5, 2, 0.05);
    b.box("wood", 0, 0.5, 0.45, 2.8, 0.06, 0.4);
    b.box("neon_cyan", 1.95, 0.5, 0.25, 0.08, 1.7, 0.9);
  });
  make("umbrella", (b) => {
    b.cyl("steel", 0, 0, 0, 0.03, 0.03, 2.4, 8);
    b.cyl("plastic", 0, 2.05, 0, 1.45, 0.05, 0.55, 20, WHITE, false);
    b.cyl("steel", 0, 0, 0, 0.3, 0.08, 0.1, 12);
  });
  make("lounger", (b) => {
    b.box("wood", 0, 0.28, 0, 0.7, 0.1, 1.5);
    b.quad("plastic", [-0.33, 0.4, 0.3], [0.33, 0.4, 0.3], [0.33, 0.95, 0.95], [-0.33, 0.95, 0.95], [0, 0, 1, 1]);
    b.box("plastic", 0, 0.38, -0.2, 0.66, 0.08, 1.05);
    for (const z of [-0.65, 0.65]) b.box("darkmetal", 0, 0, z, 0.6, 0.28, 0.06);
  });
  make("beacon", (b) => b.box("neon_pink", 0, 0, 0, 0.5, 0.5, 0.5));
  return P;
}
