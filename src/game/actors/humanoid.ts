/** Procedurally modelled, jointed people rendered with thin instances: one draw call per body part for the whole crowd. */
import { Matrix, Mesh, PBRMaterial, Quaternion, Scene, Vector3, VertexData, Color3 } from "@babylonjs/core";

/** Loft of ellipses along Y. rings: [y, radiusX, radiusZ, offsetZ] */
function loft(scene: Scene, name: string, rings: number[][], seg = 14) {
  const pos: number[] = [], idx: number[] = [], nrm: number[] = [];
  const all = [[rings[0][0], 0.001, 0.001, rings[0][3] ?? 0], ...rings, [rings[rings.length - 1][0], 0.001, 0.001, rings[rings.length - 1][3] ?? 0]];
  all.forEach(([y, rx, rz, oz = 0]) => {
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      pos.push(Math.cos(a) * rx, y, Math.sin(a) * rz + oz);
    }
  });
  const up = rings[rings.length - 1][0] > rings[0][0];
  for (let k = 0; k < all.length - 1; k++)
    for (let i = 0; i < seg; i++) {
      const a = k * (seg + 1) + i, b = a + seg + 1;
      if (up) idx.push(a, a + 1, b + 1, a, b + 1, b);
      else idx.push(a, b + 1, a + 1, a, b, b + 1);
    }
  VertexData.ComputeNormals(pos, idx, nrm);
  // make sure normals point away from the axis
  const mid = Math.floor(all.length / 2) * (seg + 1);
  if (nrm[mid * 3] * pos[mid * 3] < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    for (let i = 0; i < nrm.length; i++) nrm[i] = -nrm[i];
  }
  const m = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = pos;
  vd.indices = idx;
  vd.normals = nrm;
  vd.applyToMesh(m);
  return m;
}

export interface Look {
  skin: string;
  shirt: string;
  pants: string;
  shoes: string;
  hair: string;
  height: number;
  build: number;
  shorts: boolean;
  longHair: boolean;
}

export interface Pose {
  x: number; y: number; z: number; yaw: number;
  phase: number;
  /** 0 idle, 1 walk, 2 run */
  gait: number;
  fall: number;
  sit: number;
}

type Part = "pelvis" | "torso" | "neck" | "head" | "hair" | "longhair" | "uarm" | "farm" | "thigh" | "shin" | "foot";
const PER: Record<Part, number> = { pelvis: 1, torso: 1, neck: 1, head: 1, hair: 1, longhair: 1, uarm: 2, farm: 2, thigh: 2, shin: 2, foot: 2 };

const tmpQ = new Quaternion(), tmpV = new Vector3(), one = new Vector3(1, 1, 1);
function local(out: Matrix, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  Quaternion.RotationYawPitchRollToRef(ry, rx, rz, tmpQ);
  tmpV.set(x, y, z);
  one.set(sx, sy, sz);
  return Matrix.ComposeToRef(one, tmpQ, tmpV, out), out;
}

export class Crowd {
  meshes = {} as Record<Part, Mesh>;
  private mats: Record<string, Float32Array> = {};
  private cols: Record<string, Float32Array> = {};
  private looks: (Look | null)[];
  private root = new Matrix();
  private pelvis = new Matrix();
  private torso = new Matrix();
  private l = new Matrix();
  private a = new Matrix();
  private b = new Matrix();

  constructor(scene: Scene, public capacity: number, name = "crowd") {
    this.looks = new Array(capacity).fill(null);
    const mk = (p: Part, rings: number[][], rough: number) => {
      const m = loft(scene, `${name}_${p}`, rings);
      const mat = new PBRMaterial(`${name}_${p}`, scene);
      mat.metallic = 0;
      mat.roughness = rough;
      mat.maxSimultaneousLights = 6;
      m.material = mat;
      m.alwaysSelectAsActiveMesh = true;
      m.receiveShadows = true;
      m.isPickable = false;
      this.meshes[p] = m;
      const n = capacity * PER[p];
      this.mats[p] = new Float32Array(n * 16);
      this.cols[p] = new Float32Array(n * 4).fill(1);
      m.thinInstanceSetBuffer("matrix", this.mats[p], 16, false);
      m.thinInstanceSetBuffer("color", this.cols[p], 4, false);
    };
    mk("pelvis", [[-0.11, 0.11, 0.09], [-0.04, 0.165, 0.11], [0.08, 0.145, 0.095]], 0.8);
    mk("torso", [[0, 0.135, 0.09], [0.1, 0.13, 0.088], [0.28, 0.165, 0.115, 0.01], [0.4, 0.19, 0.11, 0.005], [0.49, 0.175, 0.085], [0.54, 0.07, 0.055]], 0.85);
    mk("neck", [[-0.03, 0.05, 0.05], [0.09, 0.045, 0.045]], 0.55);
    mk("head", [[0, 0.05, 0.055, 0.015], [0.04, 0.08, 0.09, 0.015], [0.1, 0.092, 0.105], [0.17, 0.09, 0.102], [0.22, 0.06, 0.07]], 0.5);
    mk("hair", [[0.13, 0.1, 0.105, -0.022], [0.19, 0.102, 0.114, -0.008], [0.235, 0.076, 0.086, -0.004], [0.255, 0.03, 0.035]], 0.6);
    mk("longhair", [[-0.11, 0.09, 0.045, -0.085], [0.04, 0.11, 0.07, -0.06], [0.14, 0.105, 0.075, -0.045]], 0.6);
    mk("uarm", [[0.03, 0.045, 0.045], [-0.02, 0.064, 0.06], [-0.16, 0.046, 0.046], [-0.29, 0.037, 0.037]], 0.85);
    mk("farm", [[0.015, 0.037, 0.037], [-0.09, 0.043, 0.04], [-0.24, 0.026, 0.024], [-0.28, 0.037, 0.022], [-0.35, 0.028, 0.016]], 0.55);
    mk("thigh", [[0.03, 0.075, 0.075], [-0.08, 0.088, 0.088], [-0.3, 0.063, 0.065], [-0.43, 0.05, 0.053]], 0.85);
    mk("shin", [[0.015, 0.05, 0.052], [-0.12, 0.059, 0.062, -0.012], [-0.34, 0.038, 0.04], [-0.43, 0.042, 0.046]], 0.75);
    mk("foot", [[0.02, 0.045, 0.06, 0], [-0.03, 0.058, 0.12, 0.05], [-0.075, 0.058, 0.13, 0.055]], 0.5);
  }

  private color(p: Part, i: number, hex: string) {
    const c = Color3.FromHexString(hex).toLinearSpace();
    this.cols[p].set([c.r, c.g, c.b, 1], i * 4);
  }

  setLook(i: number, look: Look) {
    this.looks[i] = look;
    this.color("pelvis", i, look.pants);
    this.color("torso", i, look.shirt);
    this.color("neck", i, look.skin);
    this.color("head", i, look.skin);
    this.color("hair", i, look.hair);
    this.color("longhair", i, look.hair);
    for (let s = 0; s < 2; s++) {
      this.color("uarm", i * 2 + s, look.shirt);
      this.color("farm", i * 2 + s, look.skin);
      this.color("thigh", i * 2 + s, look.pants);
      this.color("shin", i * 2 + s, look.shorts ? look.skin : look.pants);
      this.color("foot", i * 2 + s, look.shoes);
    }
    for (const p of Object.keys(this.meshes) as Part[]) this.meshes[p].thinInstanceBufferUpdated("color");
  }

  hide(i: number) {
    for (const p of Object.keys(this.meshes) as Part[]) {
      const n = PER[p];
      this.mats[p].fill(0, i * n * 16, (i + 1) * n * 16);
    }
  }

  pose(i: number, s: Pose) {
    const look = this.looks[i];
    if (!look) return;
    const h = look.height, w = look.build;
    const g = s.gait, run = Math.max(0, g - 1), walk = Math.min(1, g);
    const ph = s.phase;
    const swing = Math.sin(ph) * (0.48 * walk + 0.38 * run);
    const bob = Math.abs(Math.cos(ph)) * (0.035 * walk + 0.045 * run) + Math.sin(ph * 0.35) * 0.004 * (1 - walk);
    local(this.root, s.x, s.y, s.z, 0, s.yaw, 0, h, h, h);
    if (s.fall > 0) {
      local(this.a, 0, 0.14 * s.fall, 0, -s.fall * 1.52, 0, 0);
      this.a.multiplyToRef(this.root, this.b);
      this.root.copyFrom(this.b);
    }
    const py = 0.95 - s.sit * 0.28 + bob - run * 0.03;
    local(this.l, 0, py, 0, 0, Math.sin(ph) * 0.08 * walk, Math.sin(ph) * 0.03 * walk);
    this.l.multiplyToRef(this.root, this.pelvis);
    this.write("pelvis", i, this.pelvis, w);
    local(this.l, 0, 0.04, 0, 0.03 + run * 0.2 + s.sit * 0.45, -Math.sin(ph) * 0.14 * walk, 0);
    this.l.multiplyToRef(this.pelvis, this.torso);
    this.write("torso", i, this.torso, w);
    local(this.l, 0, 0.52, 0, -run * 0.1 - s.sit * 0.2, 0, 0);
    this.l.multiplyToRef(this.torso, this.a);
    this.write("neck", i, this.a, 1);
    local(this.l, 0, 0.045, 0);
    this.l.multiplyToRef(this.a, this.b);
    this.write("head", i, this.b, 1);
    this.write("hair", i, this.b, 1);
    if (look.longHair) this.write("longhair", i, this.b, 1);
    else this.mats.longhair.fill(0, i * 16, (i + 1) * 16);

    for (let side = 0; side < 2; side++) {
      const sg = side === 0 ? -1 : 1;
      const n = i * 2 + side;
      // arms swing opposite to the leg on the same side
      const armSwing = swing * sg * 0.85;
      local(this.l, sg * 0.215 * w, 0.44, 0, armSwing - s.sit * 0.95, 0, sg * (0.09 + run * 0.08) * (1 - s.sit));
      this.l.multiplyToRef(this.torso, this.a);
      this.write("uarm", n, this.a, w);
      local(this.l, 0, -0.29, 0, -0.14 - run * 1.25 - Math.max(0, -armSwing) * 0.5 - s.sit * 0.35, 0, 0);
      this.l.multiplyToRef(this.a, this.b);
      this.write("farm", n, this.b, w);

      const legSwing = -swing * sg;
      const knee = Math.max(0, Math.sin(ph + (sg > 0 ? 0 : Math.PI) + 1.9)) * (0.85 * walk + 0.9 * run);
      local(this.l, sg * 0.092 * w, -0.04, 0, legSwing - run * 0.12 - s.sit * 1.35, 0, -sg * s.sit * 0.18);
      this.l.multiplyToRef(this.pelvis, this.a);
      this.write("thigh", n, this.a, w);
      local(this.l, 0, -0.43, 0, knee + s.sit * 1.45, 0, 0);
      this.l.multiplyToRef(this.a, this.b);
      this.write("shin", n, this.b, w);
      local(this.l, 0, -0.43, 0, -knee * 0.35 - legSwing * 0.3, 0, 0);
      this.l.multiplyToRef(this.b, this.a);
      this.write("foot", n, this.a, 1);
    }
  }

  private write(p: Part, i: number, m: Matrix, width: number) {
    const o = i * 16;
    const buf = this.mats[p];
    buf.set(m.m as unknown as Float32Array, o);
    if (width !== 1) {
      // scale local X and Z for body build
      for (const c of [0, 1, 2, 8, 9, 10]) buf[o + c] *= width;
    }
  }

  commit() {
    for (const p of Object.keys(this.meshes) as Part[]) this.meshes[p].thinInstanceBufferUpdated("matrix");
  }

  get all() {
    return Object.values(this.meshes);
  }
}

const SKINS = ["#f1c7a3", "#dcaa82", "#b97f57", "#8d5a3b", "#5e3a26", "#e8b996"];
const SHIRTS = ["#f4f1ea", "#1d1f24", "#e8556d", "#2a9d8f", "#3557a8", "#f2b134", "#7b4ea3", "#9fb8c8", "#b23a2e", "#d9c7a3"];
const PANTS = ["#232a3a", "#3d5478", "#1b1b1d", "#c3b091", "#6b6f76", "#e8e4da", "#5a4636"];
const HAIR = ["#14100d", "#3b2416", "#6e4a28", "#b98d4f", "#8a2f1d", "#c9c5be"];
export function randomLook(r: () => number): Look {
  const p = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const female = r() < 0.5;
  return {
    skin: p(SKINS), shirt: p(SHIRTS), pants: p(PANTS), shoes: p(["#eeeeee", "#1a1a1a", "#7a5236", "#c23b3b"]), hair: p(HAIR),
    height: (female ? 0.95 : 1.01) + (r() - 0.5) * 0.09, build: (female ? 0.9 : 1.03) + (r() - 0.5) * 0.16, shorts: r() < 0.35, longHair: female && r() < 0.75,
  };
}
