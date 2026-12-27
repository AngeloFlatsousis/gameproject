/** Accumulates geometry per material, producing one draw call per material. UVs are in metres. */
import { Color4, Mesh, Scene, VertexData, type Material } from "@babylonjs/core";

export class Geo {
  p: number[] = [];
  n: number[] = [];
  u: number[] = [];
  c: number[] = [];
  i: number[] = [];
  get count() {
    return this.p.length / 3;
  }
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, col: Color4) {
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    this.u.push(u, v);
    this.c.push(col.r, col.g, col.b, col.a);
    return this.p.length / 3 - 1;
  }
}

export const WHITE = new Color4(1, 1, 1, 1);

export class Builder {
  geos = new Map<string, Geo>();
  geo(key: string) {
    let g = this.geos.get(key);
    if (!g) this.geos.set(key, (g = new Geo()));
    return g;
  }

  /** Quad with corners counter-clockwise as seen from the front: bl, br, tr, tl. */
  quad(key: string, a: number[], b: number[], c: number[], d: number[], uv: number[], col = WHITE) {
    const g = this.geo(key);
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    const l = Math.hypot(nx, ny, nz) || 1;
    // left handed: outward normal is the negated cross product of the CCW edges
    nx /= -l;
    ny /= -l;
    nz /= -l;
    const s = g.vert(a[0], a[1], a[2], nx, ny, nz, uv[0], uv[1], col);
    g.vert(b[0], b[1], b[2], nx, ny, nz, uv[2], uv[1], col);
    g.vert(c[0], c[1], c[2], nx, ny, nz, uv[2], uv[3], col);
    g.vert(d[0], d[1], d[2], nx, ny, nz, uv[0], uv[3], col);
    g.i.push(s, s + 1, s + 2, s, s + 2, s + 3);
  }

  /** Axis box, optional yaw. `top` overrides the material of the top face. */
  box(key: string, x: number, y: number, z: number, w: number, h: number, d: number, col = WHITE, yaw = 0, top?: string, noBottom = true, uvOff = 0) {
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const P = (lx: number, ly: number, lz: number) => [x + lx * cs + lz * sn, y + ly, z - lx * sn + lz * cs];
    const hw = w / 2, hd = d / 2;
    const y0 = 0, y1 = h;
    const v0 = y, v1 = y + h;
    // front (-z), right (+x), back (+z), left (-x)
    this.quad(key, P(-hw, y0, -hd), P(hw, y0, -hd), P(hw, y1, -hd), P(-hw, y1, -hd), [uvOff, v0, uvOff + w, v1], col);
    this.quad(key, P(hw, y0, -hd), P(hw, y0, hd), P(hw, y1, hd), P(hw, y1, -hd), [uvOff + w, v0, uvOff + w + d, v1], col);
    this.quad(key, P(hw, y0, hd), P(-hw, y0, hd), P(-hw, y1, hd), P(hw, y1, hd), [uvOff, v0, uvOff + w, v1], col);
    this.quad(key, P(-hw, y0, hd), P(-hw, y0, -hd), P(-hw, y1, -hd), P(-hw, y1, hd), [uvOff + w, v0, uvOff + w + d, v1], col);
    this.quad(top ?? key, P(-hw, y1, -hd), P(hw, y1, -hd), P(hw, y1, hd), P(-hw, y1, hd), [x - hw, z - hd, x + hw, z + hd], col);
    if (!noBottom) this.quad(key, P(-hw, y0, hd), P(hw, y0, hd), P(hw, y0, -hd), P(-hw, y0, -hd), [0, 0, w, d], col);
  }

  /** Flat horizontal rectangle facing up, with world-space UVs. */
  plane(key: string, x0: number, z0: number, x1: number, z1: number, y: number, col = WHITE) {
    this.quad(key, [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [x0, z0, x1, z1], col);
  }

  /** Tapered cylinder between two heights. */
  cyl(key: string, x: number, y: number, z: number, r0: number, r1: number, h: number, seg = 8, col = WHITE, cap = true) {
    const g = this.geo(key);
    const s = g.count;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const cx = Math.cos(a), cz = Math.sin(a);
      g.vert(x + cx * r0, y, z + cz * r0, cx, 0, cz, (i / seg) * 2, 0, col);
      g.vert(x + cx * r1, y + h, z + cz * r1, cx, 0, cz, (i / seg) * 2, h / 2, col);
    }
    for (let i = 0; i < seg; i++) {
      const a = s + i * 2;
      g.i.push(a, a + 2, a + 3, a, a + 3, a + 1);
    }
    if (cap) {
      const c = g.vert(x, y + h, z, 0, 1, 0, 0.5, 0.5, col);
      const s2 = g.count;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        g.vert(x + Math.cos(a) * r1, y + h, z + Math.sin(a) * r1, 0, 1, 0, 0.5, 0.5, col);
      }
      for (let i = 0; i < seg; i++) g.i.push(c, s2 + i + 1, s2 + i);
    }
  }

  /** Tube along points (world coordinates) with per point radius. */
  tube(key: string, pts: number[][], radii: number[], seg = 6, col = WHITE) {
    const g = this.geo(key);
    const s = g.count;
    let len = 0;
    for (let k = 0; k < pts.length; k++) {
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
      let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      let ux = 0, uy = 0, uz = 1;
      if (Math.abs(tz) > 0.9) { ux = 1; uz = 0; }
      let sx = ty * uz - tz * uy, sy = tz * ux - tx * uz, sz = tx * uy - ty * ux;
      const sl = Math.hypot(sx, sy, sz) || 1;
      sx /= sl; sy /= sl; sz /= sl;
      const bx = ty * sz - tz * sy, by = tz * sx - tx * sz, bz = tx * sy - ty * sx;
      if (k) len += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1], pts[k][2] - pts[k - 1][2]);
      for (let i = 0; i <= seg; i++) {
        const an = (i / seg) * Math.PI * 2;
        const nx = sx * Math.cos(an) + bx * Math.sin(an), ny = sy * Math.cos(an) + by * Math.sin(an), nz = sz * Math.cos(an) + bz * Math.sin(an);
        g.vert(pts[k][0] + nx * radii[k], pts[k][1] + ny * radii[k], pts[k][2] + nz * radii[k], nx, ny, nz, i / seg, len, col);
      }
    }
    for (let k = 0; k < pts.length - 1; k++)
      for (let i = 0; i < seg; i++) {
        const a = s + k * (seg + 1) + i, b = a + seg + 1;
        g.i.push(a, b, b + 1, a, b + 1, a + 1);
      }
  }

  static mesh(scene: Scene, name: string, g: Geo, mat: Material) {
    const m = new Mesh(name, scene);
    const vd = new VertexData();
    vd.positions = g.p;
    vd.normals = g.n;
    // tiling is baked into the UVs so every map shares one varying (WebGPU allows only 16)
    const tile = mat.metadata?.tile as [number, number] | undefined;
    vd.uvs = tile ? g.u.map((v, i) => v / tile[i & 1]) : g.u;
    vd.colors = g.c;
    vd.indices = g.i;
    vd.applyToMesh(m, false);
    m.material = mat;
    m.hasVertexAlpha = false;
    m.isPickable = false;
    return m;
  }

  build(scene: Scene, name: string, mats: (k: string) => Material) {
    const out: Mesh[] = [];
    for (const [k, g] of this.geos) {
      if (!g.i.length) continue;
      const m = Builder.mesh(scene, `${name}_${k}`, g, mats(k));
      m.freezeWorldMatrix();
      m.doNotSyncBoundingInfo = true;
      out.push(m);
    }
    return out;
  }
}
