/** Waterfront landmarks: amusement pier with a turning Ferris wheel, lighthouse, sailing boats and offshore islands. */
import { Color3, Color4, Constants, Matrix, Mesh, MeshBuilder, Quaternion, Scene, StandardMaterial, TransformNode, Vector3 } from "@babylonjs/core";
import { Builder, WHITE } from "./builder";
import { sign } from "./buildings";
import { makeProtos } from "./props";
import type { Colliders } from "./layout";
import type { Materials } from "../render/materials";
import { range, rng } from "../util";

const PZ = 104; // pier centre line
const DECK = 4.4;
const WHEEL_X = 512, WHEEL_R = 23, WHEEL_Y = DECK + WHEEL_R + 3.5;
const GONDOLAS = 24;

const tint = (r: number, g: number, b: number) => new Color4(r, g, b, 1);

export class Landmarks {
  /** static meshes that should cast shadows */
  meshes: Mesh[] = [];
  private wheel: TransformNode;
  private gondolas: { mesh: Mesh; buf: Float32Array; ids: number[] }[] = [];
  private boats: { mesh: Mesh; buf: Float32Array; info: { x: number; z: number; yaw: number; s: number; ph: number }[] };
  private beam: TransformNode;
  private beamMat: StandardMaterial;
  private m = new Matrix();
  private q = new Quaternion();
  private s = new Vector3();
  private t = new Vector3();

  constructor(private scene: Scene, private mats: Materials, colliders: Colliders) {
    this.pier(colliders);
    this.wheel = this.ferris();
    this.boats = this.sailboats();
    this.islands();
    const light = this.lighthouse();
    this.beam = light.node;
    this.beamMat = light.mat;
  }

  private build(b: Builder, name: string) {
    const out = b.build(this.scene, name, (k) => this.mats.m[k]);
    for (const m of out) m.receiveShadows = true;
    this.meshes.push(...out);
    return out;
  }

  private pier(col: Colliders) {
    const b = new Builder();
    const x0 = 390, x1 = 548, half = 6;
    const deck = (a: number, c: number, h: number) => {
      b.box("wood", (a + c) / 2, DECK - 0.35, PZ, c - a, 0.35, h * 2, WHITE, 0, "wood", false);
      for (const s of [-1, 1]) {
        b.box("darktrim", (a + c) / 2, DECK - 0.75, PZ + s * (h - 0.25), c - a, 0.42, 0.35);
        b.box("trim", (a + c) / 2, DECK + 1.05, PZ + s * (h - 0.1), c - a, 0.1, 0.14);
        b.box("trim", (a + c) / 2, DECK + 0.55, PZ + s * (h - 0.1), c - a, 0.05, 0.06);
        for (let x = a; x <= c; x += 2) b.box("trim", x, DECK, PZ + s * (h - 0.1), 0.09, 1.08, 0.09);
      }
    };
    deck(x0, 488, half);
    deck(488, 536, 19);
    deck(536, x1, half);
    // timber piles with cross bracing
    for (let x = x0 + 2; x <= x1; x += 9) {
      const wide = x > 488 && x < 536 ? 17.5 : half - 0.8;
      for (const o of wide > 10 ? [-wide, -wide / 3, wide / 3, wide] : [-wide, wide]) {
        b.cyl("bark", x, -4.5, PZ + o, 0.36, 0.3, DECK + 4.2, 10);
        if (x < 434) col.post(x, PZ + o, 0.4);
      }
      b.tube("bark", [[x, 0, PZ - wide], [x, DECK - 0.6, PZ + wide]], [0.1, 0.1], 6);
      b.tube("bark", [[x, 0, PZ + wide], [x, DECK - 0.6, PZ - wide]], [0.1, 0.1], 6);
      b.box("darktrim", x, DECK - 0.8, PZ, 0.45, 0.45, wide * 2);
    }
    // access stairs from the sand
    for (let k = 0; k < 16; k++) b.box("wood", x0 - 8 + k * 0.5, -0.6 + k * ((DECK + 0.6) / 16), PZ, 0.55, 0.3, 4);
    for (const s of [-1, 1]) b.tube("trim", [[x0 - 8, 0.45, PZ + s * 2], [x0, DECK + 1.05, PZ + s * 2]], [0.06, 0.06], 6);
    col.add(x0 - 8, PZ - 2.2, x0, PZ + 2.2, 4);
    // lamp posts and strings of bulbs
    for (let x = x0 + 4; x <= 484; x += 12) {
      for (const s of [-1, 1]) {
        b.cyl("darkmetal", x, DECK, PZ + s * 5.4, 0.1, 0.07, 3.6, 8);
        b.cyl("lampglow", x, DECK + 3.6, PZ + s * 5.4, 0.22, 0.14, 0.34, 8);
        b.cyl("darkmetal", x, DECK + 3.94, PZ + s * 5.4, 0.28, 0.02, 0.22, 8);
        if (x + 12 > 484) continue;
        const pts: number[][] = [];
        for (let k = 0; k <= 10; k++) pts.push([x + k * 1.2, DECK + 3.4 - Math.sin((k / 10) * Math.PI) * 0.55, PZ + s * 5.4]);
        b.tube("darktrim", pts, pts.map(() => 0.015), 3);
        for (let k = 1; k < 10; k++) b.box("lampglow", pts[k][0], pts[k][1] - 0.13, pts[k][2], 0.11, 0.13, 0.11);
      }
    }
    // striped kiosks
    const stripes = [tint(0.75, 0.05, 0.08), tint(0.02, 0.35, 0.4), tint(0.9, 0.45, 0.03)];
    [[418, -3.3], [444, 3.3], [468, -3.3], [496, 13], [496, -13], [530, -13], [530, 13]].forEach(([x, o], i) => {
      b.box("plaster", x, DECK, PZ + o, 3.4, 2.5, 2.8, tint(0.85, 0.8, 0.7));
      b.box("winroom", x, DECK + 0.9, PZ + o + (o > 0 ? -1.42 : 1.42), 2.4, 1.1, 0.06, WHITE, 0, undefined, false);
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * Math.PI * 2, a2 = ((k + 1) / 14) * Math.PI * 2;
        const P = (an: number) => [x + Math.cos(an) * 2.6, DECK + 2.5, PZ + o + Math.sin(an) * 2.3];
        const top = [x, DECK + 4.1, PZ + o];
        b.quad("plastic", P(a), P(a2), top, top, [0, 0, 1, 1], k % 2 ? stripes[i % 3] : tint(0.85, 0.83, 0.78));
      }
      b.cyl("chrome", x, DECK + 4.05, PZ + o, 0.05, 0.02, 0.8, 6);
    });
    // entrance arch
    for (const s of [-1, 1]) {
      b.box("trim", x0 + 1, DECK, PZ + s * 5.2, 0.8, 6, 0.8);
      b.box("neon_pink", x0 + 0.55, DECK, PZ + s * 5.2, 0.08, 6, 0.14);
    }
    b.box("darktrim", x0 + 1, DECK + 5.2, PZ, 0.5, 2.1, 11.2);
    sign(b, 15, x0 + 0.7, DECK + 6.25, PZ, 10, 1.7, 3);
    b.box("neon_cyan", x0 + 0.7, DECK + 7.35, PZ, 0.12, 0.12, 11.4);
    // end-of-pier pavilion
    b.cyl("plaster", 544, DECK, PZ, 4.4, 4.4, 3.4, 16, tint(0.8, 0.72, 0.62));
    b.cyl("roof", 544, DECK + 3.4, PZ, 5.6, 0.3, 3.2, 16);
    b.cyl("neon_amber", 544, DECK + 3.35, PZ, 5.65, 5.65, 0.12, 16, WHITE, false);
    this.build(b, "pier");
  }

  private ferris() {
    const node = new TransformNode("ferris", this.scene);
    node.position.set(WHEEL_X, WHEEL_Y, PZ);
    const b = new Builder();
    const circle = (x: number, r: number) => Array.from({ length: 97 }, (_, i) => {
      const a = (i / 96) * Math.PI * 2;
      return [x, Math.sin(a) * r, Math.cos(a) * r];
    });
    for (const x of [-1.5, 1.5]) {
      for (const [r, th] of [[WHEEL_R, 0.22], [WHEEL_R * 0.72, 0.11], [2.4, 0.2]] as const) {
        const pts = circle(x, r);
        b.tube("paint_white", pts, pts.map(() => th), 6);
      }
      const neon = circle(x * 1.2, WHEEL_R + 0.3);
      b.tube(x < 0 ? "neon_pink" : "neon_cyan", neon, neon.map(() => 0.11), 5);
      const inner = circle(x * 1.12, WHEEL_R * 0.72);
      b.tube("neon_violet", inner, inner.map(() => 0.07), 4);
      for (let i = 0; i < GONDOLAS; i++) {
        const a = (i / GONDOLAS) * Math.PI * 2, sy = Math.sin(a), cz = Math.cos(a);
        b.tube("paint_white", [[x, sy * 2.4, cz * 2.4], [x, sy * WHEEL_R, cz * WHEEL_R]], [0.09, 0.09], 5);
        b.tube("steel", [[x, sy * WHEEL_R * 0.72, cz * WHEEL_R * 0.72], [x, Math.sin(a + 0.26) * WHEEL_R, Math.cos(a + 0.26) * WHEEL_R]], [0.05, 0.05], 4);
        // bulbs chase along the spokes
        if (i % 2 === 0) for (let r = 5; r < WHEEL_R; r += 2.4) b.box("lampglow", x * 1.1, sy * r - 0.09, cz * r, 0.14, 0.18, 0.18, WHITE, 0, undefined, false);
      }
    }
    for (let i = 0; i < GONDOLAS; i++) {
      const a = (i / GONDOLAS) * Math.PI * 2;
      b.tube("steel", [[-1.6, Math.sin(a) * WHEEL_R, Math.cos(a) * WHEEL_R], [1.6, Math.sin(a) * WHEEL_R, Math.cos(a) * WHEEL_R]], [0.09, 0.09], 6);
    }
    b.tube("chrome", [[-2.6, 0, 0], [2.6, 0, 0]], [0.8, 0.8], 16);
    b.tube("neon_amber", [[-2.7, 0, 0], [-2.6, 0, 0]], [1.3, 1.3], 24);
    for (const [k, g] of b.geos) {
      const m = Builder.mesh(this.scene, `ferris_${k}`, g, this.mats.m[k]);
      m.parent = node;
      this.meshes.push(m);
    }

    // A-frame supports
    const f = new Builder();
    for (const x of [-3, 3]) {
      for (const z of [-11, 11]) f.tube("paint_white", [[WHEEL_X + x * 1.5, DECK, PZ + z], [WHEEL_X + x, WHEEL_Y, PZ]], [0.55, 0.38], 10);
      f.tube("paint_white", [[WHEEL_X + x * 1.25, DECK + 12, PZ - 6.2], [WHEEL_X + x * 1.25, DECK + 12, PZ + 6.2]], [0.22, 0.22], 8);
    }
    f.box("concrete", WHEEL_X, DECK, PZ, 12, 0.5, 26);
    this.build(f, "ferrisLegs");

    // gondolas hang upright: three liveries, positioned every frame
    const colours = [tint(0.8, 0.04, 0.12), tint(0.02, 0.4, 0.55), tint(0.95, 0.55, 0.02)];
    colours.forEach((c, v) => {
      const g = new Builder();
      g.tube("p", [[0, 0, 0], [0, -0.7, 0]], [0.07, 0.07], 5, c);
      g.cyl("p", 0, -1.05, 0, 1.35, 0.1, 0.5, 12, c);
      g.cyl("p", 0, -2.9, 0, 0.8, 1.2, 0.4, 12, c);
      g.cyl("p", 0, -2.5, 0, 1.2, 1.2, 0.55, 12, c, false);
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        g.cyl("p", Math.cos(a) * 1.12, -1.95, Math.sin(a) * 1.12, 0.05, 0.05, 0.95, 5, tint(0.8, 0.8, 0.8));
      }
      const mesh = Builder.mesh(this.scene, `gondola${v}`, g.geo("p"), this.mats.m.plastic);
      mesh.alwaysSelectAsActiveMesh = true;
      const ids = Array.from({ length: GONDOLAS }, (_, i) => i).filter((i) => i % 3 === v);
      const buf = new Float32Array(ids.length * 16);
      mesh.thinInstanceSetBuffer("matrix", buf, 16, false);
      this.gondolas.push({ mesh, buf, ids });
      this.meshes.push(mesh);
    });
    return node;
  }

  private sailboats() {
    const b = new Builder();
    const st = [[-4.5, 1.2], [-1.5, 1.5], [2, 1.1], [5, 0.02]];
    for (let i = 0; i < st.length - 1; i++) {
      const [z0, w0] = st[i], [z1, w1] = st[i + 1];
      b.quad("p", [w0, 1, z0], [w0 * 0.4, 0, z0], [w1 * 0.4, 0, z1], [w1, 1, z1], [0, 0, 1, 1]);
      b.quad("p", [-w0 * 0.4, 0, z0], [-w0, 1, z0], [-w1, 1, z1], [-w1 * 0.4, 0, z1], [0, 0, 1, 1]);
      b.quad("p", [-w0, 1, z0], [w0, 1, z0], [w1, 1, z1], [-w1, 1, z1], [0, 0, 1, 1], tint(0.5, 0.3, 0.16));
    }
    b.quad("p", [-1.2, 1, -4.5], [1.2, 1, -4.5], [0.5, 0, -4.5], [-0.5, 0, -4.5], [0, 0, 1, 1]);
    b.cyl("p", 0, 1, 0.5, 0.09, 0.05, 11, 6, tint(0.5, 0.5, 0.52));
    // both faces of the mainsail and jib, with a slight belly
    const sail = (a: number[], c: number[], d: number[]) => {
      b.quad("p", a, c, d, d, [0, 0, 1, 1]);
      b.quad("p", c, a, d, d, [0, 0, 1, 1]);
    };
    sail([0.05, 2.2, 0.4], [0.5, 2.3, -3.8], [0.05, 11.8, 0.5]);
    sail([0.05, 1.5, 4.6], [0.4, 2, 1.2], [0.05, 9.5, 0.6]);
    const mesh = Builder.mesh(this.scene, "sailboats", b.geo("p"), this.mats.m.plastic);
    const r = rng(311);
    const info = Array.from({ length: 16 }, (_, i) => ({
      x: range(r, 570, 920), z: -620 + i * 82 + range(r, -30, 30), yaw: r() * 6.28, s: range(r, 0.85, 1.5), ph: r() * 6.28,
    }));
    const buf = new Float32Array(info.length * 16);
    mesh.thinInstanceSetBuffer("matrix", buf, 16, false);
    mesh.alwaysSelectAsActiveMesh = true;
    return { mesh, buf, info };
  }

  /** Irregular rocky mound with a vegetated cap. */
  private mound(b: Builder, x: number, z: number, radius: number, height: number, seed: number) {
    const r = rng(seed);
    const N = 26;
    const jag = Array.from({ length: N }, () => range(r, 0.75, 1.25));
    const rows = [[1.12, -0.25], [0.95, 0.14], [0.76, 0.45], [0.48, 0.82], [0.02, 1]];
    for (let k = 0; k < rows.length - 1; k++) {
      const key = k === 0 ? "gravel" : "grass";
      for (let i = 0; i < N; i++) {
        const P = (ii: number, kk: number) => {
          const a = (ii / N) * Math.PI * 2, j = jag[ii % N];
          const [rr, h] = rows[kk];
          return [x + Math.cos(a) * radius * rr * j, -1.4 + height * h * (kk > 0 && kk < 4 ? j : 1), z + Math.sin(a) * radius * rr * j * 1.5];
        };
        const s = 0.5 + 0.35 * jag[(i + k * 7) % N];
        b.quad(key, P(i, k), P(i + 1, k), P(i + 1, k + 1), P(i, k + 1), [i * 4, k * 6, i * 4 + 4, k * 6 + 6], tint(s, s, s * 0.9));
      }
    }
  }

  private islands() {
    const b = new Builder();
    const palms = makeProtos();
    const r = rng(83);
    const list = [[1120, -620, 90, 36], [1300, -180, 150, 62], [1060, 380, 60, 24], [1240, 720, 120, 48], [640, -262, 16, 4.5]];
    list.forEach(([x, z, radius, height], n) => {
      this.mound(b, x, z, radius, height, 100 + n);
      if (n === 4) return;
      for (let k = 0; k < 14; k++) {
        const a = r() * 6.28, d = range(r, 0.7, 0.95);
        const px = x + Math.cos(a) * radius * d, pz = z + Math.sin(a) * radius * d * 1.5;
        const scale = range(r, 1.1, 1.8);
        for (const [mat, src] of (k % 2 ? palms.palmA : palms.palmB).geos) {
          const g = b.geo(mat), base = g.count;
          for (let i = 0; i < src.p.length; i += 3) g.p.push(px + src.p[i] * scale, height * 0.12 + src.p[i + 1] * scale, pz + src.p[i + 2] * scale);
          for (const v of src.n) g.n.push(v);
          for (const v of src.u) g.u.push(v);
          for (const v of src.c) g.c.push(v);
          for (const i of src.i) g.i.push(i + base);
        }
      }
    });
    for (const m of b.build(this.scene, "isles", (k) => this.mats.m[k])) m.freezeWorldMatrix();
  }

  private lighthouse() {
    const x = 640, z = -262;
    const b = new Builder();
    for (let k = 0; k < 6; k++) b.cyl(k % 2 ? "plastic" : "trim", x, 3 + k * 4.5, z, 4 - k * 0.3, 3.7 - k * 0.3, 4.5, 20, k % 2 ? tint(0.65, 0.04, 0.04) : WHITE, false);
    b.cyl("darkmetal", x, 30, z, 3.2, 3.2, 0.5, 20);
    b.cyl("lampglow", x, 30.5, z, 1.7, 1.7, 2.6, 12);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      b.box("darkmetal", x + Math.cos(a) * 3, 30.5, z + Math.sin(a) * 3, 0.1, 1.1, 0.1);
      b.box("darkmetal", x + Math.cos(a) * 1.75, 30.5, z + Math.sin(a) * 1.75, 0.14, 2.6, 0.14);
    }
    b.cyl("roof", x, 33.1, z, 2.3, 0.1, 1.9, 16);
    this.build(b, "lighthouse");

    const node = new TransformNode("lightBeam", this.scene);
    node.position.set(x, 31.8, z);
    const mat = new StandardMaterial("lightBeam", this.scene);
    mat.disableLighting = true;
    mat.emissiveColor = new Color3(1, 0.9, 0.66);
    mat.diffuseColor = Color3.Black();
    mat.alpha = 0.1;
    mat.alphaMode = Constants.ALPHA_ADD;
    mat.disableDepthWrite = true;
    mat.backFaceCulling = false;
    for (const dir of [1, -1]) {
      const cone = MeshBuilder.CreateCylinder(`beam${dir}`, { height: 110, diameterTop: 14, diameterBottom: 1.4, tessellation: 18, cap: Mesh.NO_CAP }, this.scene);
      cone.rotation.x = (dir * Math.PI) / 2;
      cone.position.z = dir * 56;
      cone.parent = node;
      cone.material = mat;
      cone.isPickable = false;
    }
    return { node, mat };
  }

  update(time: number, night: number) {
    const spin = time * 0.075;
    this.wheel.rotation.x = spin;
    for (const g of this.gondolas) {
      g.ids.forEach((id, n) => {
        const a = (id / GONDOLAS) * Math.PI * 2 - spin;
        Matrix.TranslationToRef(WHEEL_X, WHEEL_Y + Math.sin(a) * WHEEL_R, PZ + Math.cos(a) * WHEEL_R, this.m);
        this.m.copyToArray(g.buf, n * 16);
      });
      g.mesh.thinInstanceBufferUpdated("matrix");
    }
    this.boats.info.forEach((b, i) => {
      const roll = Math.sin(time * 0.9 + b.ph) * 0.05 + 0.08;
      Quaternion.RotationYawPitchRollToRef(b.yaw + Math.sin(time * 0.02 + b.ph) * 0.4, Math.sin(time * 0.7 + b.ph) * 0.025, roll, this.q);
      this.t.set(b.x + Math.sin(time * 0.012 + b.ph) * 30, -1.55 + Math.sin(time * 1.1 + b.ph) * 0.14, b.z + Math.cos(time * 0.012 + b.ph) * 45);
      Matrix.ComposeToRef(this.s.setAll(b.s), this.q, this.t, this.m);
      this.m.copyToArray(this.boats.buf, i * 16);
    });
    this.boats.mesh.thinInstanceBufferUpdated("matrix");
    this.beam.rotation.y = time * 0.5;
    this.beamMat.alpha = 0.13 * night;
    this.beam.setEnabled(night > 0.15);
  }
}
