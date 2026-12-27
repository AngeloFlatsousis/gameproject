/** Builds Port Solano deterministically and streams close-range detail per chunk. */
import { Color4, Matrix, Mesh, Quaternion, Scene, Vector3, VertexData } from "@babylonjs/core";
import { isModel, type ModelName, type Scenery } from "./scenery";
import { Builder, Geo, WHITE } from "./builder";
import * as A from "./buildings";
import { makeProtos } from "./props";
import {
  BLOCK, CANAL_HALF, CANAL_X, Colliders, District, districtOf, IMAX, IMIN, JMAX, JMIN, ROAD_HALF, SIDEWALK, BOUNDS,
} from "./layout";
import { Materials } from "../render/materials";
import { pick, range, rng } from "../util";

interface Inst {
  m: number[];
}
interface Chunk {
  cx: number;
  cz: number;
  shellB: Builder;
  detB: Builder;
  inst: Map<string, Inst>;
  shell: Mesh[];
  detail: Mesh[] | null;
}

const CHUNK = BLOCK * 2;
const YELLOW = "paint_yellow", PAINT = "paint_white";
const INSTANCED = new Set(["palmA", "palmB", "palmC", "hedge"]);

export class World {
  colliders = new Colliders();
  lamps: Vector3[] = [];
  chunks = new Map<string, Chunk>();
  private protos = makeProtos();
  private protoGeos: Record<string, [string, Geo][]> = {};
  streamed = 0;
  private terrain = new Builder();

  constructor(private scene: Scene, private mats: Materials, readonly scenery: Scenery, private onDetail: (meshes: Mesh[], add: boolean) => void) {
    for (const [k, b] of Object.entries(this.protos)) this.protoGeos[k] = [...b.geos];
    for (const k of ["paint_white", "paint_yellow"]) mats.m[k].zOffset = -2;
    mats.m.signs.zOffset = -1;
    mats.m.roadpatch.zOffset = -1;
  }

  private chunk(x: number, z: number) {
    const i = Math.floor((x + 5 * BLOCK) / CHUNK), j = Math.floor((z + 5 * BLOCK) / CHUNK);
    const k = `${i},${j}`;
    let c = this.chunks.get(k);
    if (!c) {
      c = { cx: -5 * BLOCK + (i + 0.5) * CHUNK, cz: -5 * BLOCK + (j + 0.5) * CHUNK, shellB: new Builder(), detB: new Builder(), inst: new Map(), shell: [], detail: null };
      this.chunks.set(k, c);
    }
    return c;
  }

  private ctx(x: number, z: number, seed: number): A.Ctx {
    const c = this.chunk(x, z);
    return {
      shell: c.shellB,
      det: c.detB,
      col: this.colliders,
      r: rng(seed),
      inst: (proto, px, py, pz, yaw = 0, scale = 1, color) => {
        if (this.scanned(proto, px, py, pz, yaw, scale)) return;
        // low-poly furniture is merged into the chunk (fewer draw calls); only vegetation is instanced
        if (!INSTANCED.has(proto)) return this.bake(c.detB, proto, px, py, pz, yaw, scale, color);
        let l = c.inst.get(proto);
        if (!l) c.inst.set(proto, (l = { m: [] }));
        const m = Matrix.Compose(new Vector3(scale, scale, scale), Quaternion.RotationYawPitchRoll(yaw, 0, 0), new Vector3(px, py, pz));
        for (let i = 0; i < 16; i++) l.m.push(m.m[i]);
      },
    };
  }

  /** Route a placement to a photo scanned model where one exists. Returns true when fully replaced. */
  private scanned(proto: string, x: number, y: number, z: number, yaw: number, scale: number) {
    const S = this.scenery;
    const h = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
    switch (proto) {
      case "tree":
        // flowering jacarandas are the accent species among the broadleaves
        S.add(h < 0.36 ? "treeA" : h < 0.6 ? "treeB" : h < 0.82 ? "treeC" : "treeD", x, y, z, yaw, scale);
        return true;
      case "shrub":
        S.add(h < 0.5 ? "fern" : "shrub", x, y, z, yaw, Math.min(1.3, scale * (h < 0.5 ? 1 : 1.1)));
        return true;
      case "hedge":
        // clipped hedge core dressed with scanned foliage
        S.add("shrub", x - Math.cos(yaw) * 0.6, y, z + Math.sin(yaw) * 0.6, yaw + h, 0.9 + h * 0.35);
        S.add(h < 0.3 ? "fern" : "shrub", x + Math.cos(yaw) * 0.55, y, z - Math.sin(yaw) * 0.55, yaw + 3 + h, 0.8 + h * 0.3);
        return false;
      case "grass":
        for (let k = 0; k < 3; k++) S.add("grass", x + Math.cos(k * 2.1 + h * 6) * 0.55 * k, y, z + Math.sin(k * 2.1 + h * 6) * 0.55 * k, yaw + k, scale * (0.8 + h * 0.5));
        return true;
      case "hydrant":
        S.add("hydrant", x, y, z, yaw);
        return true;
      case "bin":
        S.add("trashcan", x, y, z, yaw);
        return true;
      case "ac":
        S.add("aircon", x, y, z, yaw, scale);
        return true;
      case "umbrella":
        S.add("cafeset", x + 0.15, y, z, yaw);
        return false;
      case "bench":
        S.add("bench", x, y, z, yaw, scale);
        return true;
    }
    if (isModel(proto)) {
      S.add(proto, x, y, z, yaw, scale);
      return true;
    }
    return false;
  }

  private bake(b: Builder, proto: string, x: number, y: number, z: number, yaw: number, scale: number, color?: Color4) {
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    for (const [mat, src] of this.protoGeos[proto]) {
      const g = b.geo(mat);
      const base = g.count;
      const tint = color && mat === "plastic" ? color : null;
      for (let i = 0; i < src.p.length; i += 3) {
        const lx = src.p[i] * scale, lz = src.p[i + 2] * scale;
        g.p.push(x + lx * cs + lz * sn, y + src.p[i + 1] * scale, z - lx * sn + lz * cs);
        g.n.push(src.n[i] * cs + src.n[i + 2] * sn, src.n[i + 1], -src.n[i] * sn + src.n[i + 2] * cs);
      }
      for (const v of src.u) g.u.push(v);
      for (let i = 0; i < src.c.length; i += 4) g.c.push(src.c[i] * (tint?.r ?? 1), src.c[i + 1] * (tint?.g ?? 1), src.c[i + 2] * (tint?.b ?? 1), 1);
      for (const i of src.i) g.i.push(i + base);
    }
  }

  generate() {
    for (let i = IMIN; i < IMAX; i++) for (let j = JMIN; j < JMAX; j++) this.block(i, j);
    this.roads();
    this.outskirts();
    const C = this.colliders;
    C.add(BOUNDS.x0 - 20, -500, BOUNDS.x0, 500);
    C.add(BOUNDS.x1, -500, BOUNDS.x1 + 20, 500);
    C.add(-500, BOUNDS.z0 - 20, 500, BOUNDS.z0);
    C.add(-500, BOUNDS.z1, 500, BOUNDS.z1 + 20);
  }

  /** Ridge line behind the city (the eastern side is open ocean). */
  private mountains() {
    const b = new Builder();
    const r = rng(5);
    const N = 240;
    // two ridges: a forested near range and a bluer, taller one behind it
    for (const [radius, height, blue] of [[880, 1, 0], [1420, 1.75, 1]]) {
      const g = new Builder();
      const geo = g.geo("grass");
      const rows = [[0, 0], [45, 0.17], [95, 0.36], [140, 0.6], [195, 0.82], [255, 1], [340, 0.55], [450, 0.1]];
      const phase = [r() * 6, r() * 6, r() * 6, r() * 6];
      for (let i = 0; i <= N; i++) {
        // sweep from the north-east round the west to the south-east
        const a = Math.PI * (0.3 + (1.4 * i) / N);
        const peak = 68 + 44 * Math.sin(a * 5.3 + phase[0]) + 26 * Math.sin(a * 13.1 + phase[1]) + 13 * Math.sin(a * 31 + phase[2]) + 6 * Math.sin(a * 71 + phase[3]);
        const fade = Math.min(1, Math.min(i, N - i) / 24);
        rows.forEach(([out, h], k) => {
          const rad = radius + out + (k ? (r() - 0.5) * 30 : 0);
          // gullies cut the flanks
          const gully = 1 - 0.22 * Math.abs(Math.sin(a * 44 + k * 0.6 + phase[1])) * (k < 5 ? 1 : 0);
          const y = k === 0 ? -0.5 : Math.max(0, peak * height * h * fade * gully * (0.9 + r() * 0.2));
          const rock = Math.max(0, (y - 85 * height) / (50 * height));
          const shade = 0.22 + 0.16 * r() + 0.1 * (gully - 0.78);
          const col = new Color4(shade * (1 + rock * 1.2), shade * (1.05 + rock * 0.65) , shade * (0.9 + rock * 0.8 + blue * 0.45), 1);
          geo.vert(Math.cos(a) * rad, y, Math.sin(a) * rad, 0, 1, 0, (Math.cos(a) * rad) / 9, (Math.sin(a) * rad) / 9, col);
        });
      }
      const R = rows.length;
      for (let i = 0; i < N; i++)
        for (let k = 0; k < R - 1; k++) {
          const p = i * R + k, q = p + R;
          geo.i.push(p, q, q + 1, p, q + 1, p + 1);
        }
      const n: number[] = [];
      VertexData.ComputeNormals(geo.p, geo.i, n);
      geo.n = n.map((v, i) => (n[i - (i % 3) + 1] < 0 ? -v : v));
      const out = b.geo("grass"), base = out.count;
      out.p.push(...geo.p);
      out.n.push(...geo.n);
      out.u.push(...geo.u);
      out.c.push(...geo.c);
      for (const i of geo.i) out.i.push(i + base);
    }
    for (const m of b.build(this.scene, "ridge", (k) => this.mats.m[k])) {
      m.freezeWorldMatrix();
      (m.material as { backFaceCulling: boolean }).backFaceCulling = false;
    }
  }

  /** Create shell meshes (kept for the whole session; toggled by view distance). */
  realise() {
    this.mountains();
    for (const m of this.terrain.build(this.scene, "terrain", (k) => this.mats.m[k])) {
      m.receiveShadows = true;
      m.freezeWorldMatrix();
    }
    for (const [k, c] of this.chunks) {
      c.shell = c.shellB.build(this.scene, `shell_${k}`, (m) => this.mats.m[m]);
      for (const m of c.shell) m.receiveShadows = true;
    }
  }

  private lamp(ctx: A.Ctx, x: number, z: number, yaw: number) {
    ctx.inst("lamp", x, 0, z, yaw);
    this.lamps.push(new Vector3(x + Math.sin(yaw) * 2.1, 7.15, z + Math.cos(yaw) * 2.1));
    this.colliders.post(x, z, 0.18);
  }

  private tree(ctx: A.Ctx, type: string, x: number, z: number, y = 0, scale = 1) {
    ctx.inst(type, x, y, z, ctx.r() * 6.28, scale * range(ctx.r, 0.85, 1.15));
    this.colliders.post(x, z, type === "tree" ? 0.32 : 0.36);
  }

  private block(i: number, j: number) {
    const x0 = i * BLOCK + ROAD_HALF, x1 = (i + 1) * BLOCK - ROAD_HALF;
    const z0 = j * BLOCK + ROAD_HALF, z1 = (j + 1) * BLOCK - ROAD_HALF;
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    const type = districtOf(i, j);
    const ctx = this.ctx(mx, mz, (i + 20) * 7919 + (j + 20) * 104729);
    const { shell, r } = ctx;

    if (type === "canal") return this.canalBlock(ctx, x0, x1, z0, z1);
    if (type === "marina") return this.marinaBlock(ctx, x0, x1, z0, z1, j);

    // sidewalk ring with curb
    const s = SIDEWALK;
    shell.plane("sidewalk", x0, z0, x1, z0 + s, 0.07);
    shell.plane("sidewalk", x0, z1 - s, x1, z1, 0.07);
    shell.plane("sidewalk", x0, z0 + s, x0 + s, z1 - s, 0.07);
    shell.plane("sidewalk", x1 - s, z0 + s, x1, z1 - s, 0.07);
    this.curbs(ctx, x0, z0, x1, z1);
    const inner: Record<string, string> = { residential: "grass", park: "grass", industrial: "gravel", gas: "asphalt", parking: "asphalt" };
    shell.plane(inner[type] ?? "paving", x0 + s, z0 + s, x1 - s, z1 - s, 0.05);

    this.streetFurniture(ctx, x0, z0, x1, z1, type);
    const L = 66; // buildable square
    const bx0 = mx - L / 2, bz0 = mz - L / 2;

    switch (type) {
      case "downtown": {
        if (r() < 0.45) {
          A.tower(ctx, mx, mz, 36, 36, 28 + Math.floor(r() * 24));
          for (const [ox, oz] of [[-27, -27], [27, -27], [-27, 27], [27, 27]]) this.tree(ctx, "palmB", mx + ox, mz + oz);
          for (let k = -2; k <= 2; k++) {
            ctx.inst("hedge", mx + k * 7, 0.05, mz - 27);
            ctx.inst("bench", mx + k * 7, 0.05, mz + 27);
          }
        } else {
          A.tower(ctx, mx - 17, mz - 15, 27, 30, 14 + Math.floor(r() * 22));
          A.tower(ctx, mx + 18, mz + 14, 27, 30, 10 + Math.floor(r() * 30));
          for (let k = 0; k < 4; k++) this.tree(ctx, "palmA", mx + 8 + k * 7, mz - 24);
          for (let k = 0; k < 4; k++) this.tree(ctx, "tree", mx - 29 + k * 7, mz + 22);
        }
        break;
      }
      case "commercial": {
        if (r() < 0.55) {
          for (let k = 0; k < 4; k++) {
            A.shop(ctx, bx0 + 8.25 + k * 16.5, bz0 + 7, 15.6, 12, 0);
            A.shop(ctx, bx0 + 8.25 + k * 16.5, bz0 + L - 7, 15.6, 12, 2);
          }
          for (let k = -2; k <= 2; k++) {
            this.scenery.add("cafeset", mx + (k % 2) * 3, 0.06, mz + k * 6, r() * 6);
            this.scenery.add("pottedplant", mx - 8, 0.06, mz + k * 6 + 3, r() * 6);
            this.scenery.add("pottedplant", mx + 8, 0.06, mz + k * 6 + 3, r() * 6);
          }
          A.apartment(ctx, mx - 22, mz, 18, 24, 4 + Math.floor(r() * 5), 3);
          A.apartment(ctx, mx + 22, mz, 18, 24, 4 + Math.floor(r() * 7), 1);
          this.tree(ctx, "palmC", mx, mz - 8);
          this.tree(ctx, "palmC", mx, mz + 8);
        } else {
          A.apartment(ctx, mx - 17, mz - 18, 27, 18, 5 + Math.floor(r() * 7), 0);
          A.apartment(ctx, mx + 17, mz + 18, 27, 18, 4 + Math.floor(r() * 6), 2);
          A.shop(ctx, mx + 24, mz - 18, 15, 18, 1);
          A.shop(ctx, mx - 24, mz + 18, 15, 18, 3);
          for (let k = -1; k <= 1; k++) this.tree(ctx, "tree", mx + k * 11, mz);
        }
        break;
      }
      case "beach":
      case "club": {
        const names = [0, 1, 5, 6, 13, 3, 4, 14];
        if (type === "club") {
          A.nightclub(ctx, mx - 16, mz);
          A.deco(ctx, mx + 17, mz, 24, 48, 6, 7);
        } else {
          A.deco(ctx, mx - 15, mz - 17, 24, 27, 4 + Math.floor(r() * 4), pick(r, names));
          A.deco(ctx, mx - 15, mz + 17, 24, 27, 4 + Math.floor(r() * 4), pick(r, names));
          if (r() < 0.5) A.apartment(ctx, mx + 18, mz, 21, 48, 8 + Math.floor(r() * 9), 1);
          else {
            A.deco(ctx, mx + 17, mz - 17, 24, 27, 5, pick(r, names));
            A.shop(ctx, mx + 17, mz + 17, 24, 27, 1);
          }
        }
        for (let z = z0 + 6; z < z1; z += 11) this.tree(ctx, r() < 0.5 ? "palmA" : "palmB", x1 - 2.6, z);
        break;
      }
      case "residential": {
        for (const [ox, oz, front] of [[-17, -19, 0], [17, -19, 0], [-17, 19, 2], [17, 19, 2]]) {
          const hx = mx + ox, hz = mz + oz;
          const dir = front === 0 ? -1 : 1;
          A.house(ctx, hx, hz, front);
          // driveway + garage
          shell.plane("concrete", hx + 8, Math.min(hz, hz + dir * 18), hx + 12.5, Math.max(hz, hz + dir * 18), 0.065);
          for (let k = -14; k < 6; k += 2.3) ctx.inst("hedge", hx + k, 0, hz + dir * 13.6);
          if (r() < 0.7) this.tree(ctx, r() < 0.6 ? "palmC" : "tree", hx - 10, hz + dir * 9);
          for (let k = 0; k < 16; k++) ctx.inst("grass", hx + range(r, -13, 7), 0.02, hz + dir * range(r, 5.5, 12));
          for (let k = -5; k <= 4; k += 1.5) if (Math.abs(k + 1) > 1.6) this.scenery.add(r() < 0.5 ? "flowers" : "periwinkle", hx + k, 0.03, hz + dir * 5.6, r() * 6, range(r, 0.8, 1.2));
          for (const k of [-12, 6.5]) this.scenery.add("shrub2", hx + k, 0.02, hz + dir * 7, r() * 6, range(r, 0.8, 1.2));
          this.scenery.add("planterbox", hx - 3.4, 0.05, hz + dir * 5.2, 0);
          if (r() < 0.55) {
            const pz = hz - dir * 10.5;
            shell.plane("trim", hx - 6, pz - 3.5, hx + 4, pz + 3.5, 0.08);
            shell.plane("pool", hx - 5, pz - 2.6, hx + 3, pz + 2.6, 0.11);
            ctx.inst("lounger", hx + 5.5, 0, pz, Math.PI / 2);
            ctx.inst("umbrella", hx - 8, 0, pz, 0, 1, pick(r, A.PASTEL));
          }
        }
        // fence through the middle and along sides
        ctx.det.box("wood", mx, 0, mz, L, 1.6, 0.12);
        ctx.det.box("wood", mx, 0, mz - 17, 0.12, 1.4, 32);
        ctx.det.box("wood", mx, 0, mz + 17, 0.12, 1.4, 32);
        // posts and capping rails turn the panels into fencing
        for (let k = 0; k <= L; k += 2.2) {
          ctx.det.box("wood", bx0 + k, 0, mz, 0.16, 1.76, 0.2);
          if (Math.abs(k - L / 2) > 1) ctx.det.box("wood", mx, 0, bz0 + k, 0.2, 1.56, 0.16);
        }
        ctx.det.box("trim", mx, 1.6, mz, L, 0.07, 0.22);
        for (const o of [-17, 17]) ctx.det.box("trim", mx, 1.4, mz + o, 0.22, 0.07, 32);
        this.colliders.add(bx0, mz - 0.1, bx0 + L, mz + 0.1, 1.6);
        this.colliders.add(mx - 0.1, bz0, mx + 0.1, bz0 + L, 1.4);
        for (let k = 0; k < 5; k++) this.tree(ctx, "tree", bx0 + 4 + k * 14.5, mz + (k % 2 ? 3.5 : -3.5), 0, 0.8);
        break;
      }
      case "industrial": {
        for (let k = 0; k < 9; k++) {
          const bx = x0 + 10 + k * 3.2;
          this.scenery.add("barrier", bx, 0.06, z1 - 6, 0);
          this.colliders.add(bx - 0.9, z1 - 6.4, bx + 0.9, z1 - 5.6, 1);
        }
        for (const [ox, oz] of [[-26, -4], [-20, -4], [28, 4]]) {
          this.scenery.add("coveredcar", mx + ox, 0.05, mz + oz, r() < 0.5 ? 0 : Math.PI);
          this.colliders.add(mx + ox - 1, mz + oz - 2.2, mx + ox + 1, mz + oz + 2.2, 1.5);
        }
        for (let k = 0; k < 24; k++) this.scenery.add("grass", mx + range(r, -31, 31), 0.03, mz + range(r, -31, 31), r() * 6, 0.9);
        // working-yard clutter in loose, believable heaps
        for (const [ox, oz] of [[-29, -26], [16, -5], [-6, 2], [28, 27], [-30, 18], [2, -1]]) {
          const cx = mx + ox, cz = mz + oz;
          for (let k = 0; k < 7; k++) {
            const kind = pick(r, ["barrel", "drum", "drum", "carton", "tyre", "cement", "lpg", "generator"] as const);
            this.scenery.add(kind, cx + range(r, -2.2, 2.2), 0.05, cz + range(r, -1.6, 1.6), r() * 6, range(r, 0.92, 1.08));
          }
          this.colliders.post(cx, cz, 1.4);
        }
        A.warehouse(ctx, mx - 8, mz - 18, 42, 22);
        A.containers(ctx, mx + 22, mz - 27, 9);
        A.containers(ctx, mx - 28, mz + 8, 6);
        if (!(i === -4 && j === -5)) {
          A.warehouse(ctx, mx + 8, mz + 21, 36, 18);
          for (const ox of [-24, -17]) {
            shell.cyl("metalwall", mx + ox, 0, mz + 27, 3, 3, 12, 20);
            shell.cyl("steel", mx + ox, 12, mz + 27, 3.1, 0.4, 1.4, 20);
            this.colliders.add(mx + ox - 3, mz + 24, mx + ox + 3, mz + 30, 13);
          }
        }
        break;
      }
      case "park": {
        shell.plane("paving", mx - 2.5, z0 + s, mx + 2.5, z1 - s, 0.075);
        shell.plane("paving", x0 + s, mz - 2.5, mx - 2.5, mz + 2.5, 0.075);
        shell.plane("paving", mx + 2.5, mz - 2.5, x1 - s, mz + 2.5, 0.075);
        shell.cyl("concrete", mx, 0, mz, 7, 6.8, 0.7, 28);
        shell.cyl("pool", mx, 0.71, mz, 6.2, 6.2, 0.02, 28);
        shell.cyl("concrete", mx, 0.7, mz, 0.8, 0.5, 2, 12);
        shell.cyl("trim", mx, 2.7, mz, 1.8, 2, 0.25, 16);
        this.colliders.add(mx - 6, mz - 6, mx + 6, mz + 6, 1);
        for (let k = 0; k < 34; k++) {
          const tx = mx + (r() < 0.5 ? -1 : 1) * range(r, 9, 31), tz = mz + (r() < 0.5 ? -1 : 1) * range(r, 6, 31);
          this.tree(ctx, pick(r, ["tree", "tree", "palmA", "palmC", "palmB"]), tx, tz);
        }
        for (const [ox, oz] of [[-20, -20], [20, 21], [-21, 22]]) {
          this.scenery.add("picnic", mx + ox, 0.05, mz + oz, r() * 6);
          this.colliders.add(mx + ox - 1, mz + oz - 1, mx + ox + 1, mz + oz + 1, 1);
        }
        // flower ring around the fountain and beds beside the paths
        for (let k = 0; k < 40; k++) {
          const a = (k / 40) * Math.PI * 2;
          if (Math.min(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))) > 0.3)
            this.scenery.add(k % 8 < 4 ? "flowers" : "periwinkle", mx + Math.cos(a) * 8.2, 0.02, mz + Math.sin(a) * 8.2, r() * 6, range(r, 0.8, 1.15));
        }
        for (let t = -28; t <= 28; t += 3.5)
          if (Math.abs(t) > 10) for (const o of [-3.8, 3.8]) this.scenery.add(o > 0 ? "flowers" : "periwinkle", mx + o, 0.02, mz + t, r() * 6, range(r, 0.8, 1.2));
        for (let k = 0; k < 30; k++) this.scenery.add("shrub2", mx + (r() < 0.5 ? -1 : 1) * range(r, 9, 32), 0.02, mz + (r() < 0.5 ? -1 : 1) * range(r, 7, 32), r() * 6, range(r, 0.8, 1.5));
        for (let k = 0; k < 9; k++) {
          const bx = mx + (r() < 0.5 ? -1 : 1) * range(r, 12, 30), bz = mz + (r() < 0.5 ? -1 : 1) * range(r, 10, 30);
          const sc = range(r, 0.35, 0.8);
          this.scenery.add("boulder", bx, -0.1, bz, r() * 6, sc);
          this.colliders.post(bx, bz, sc * 0.7);
          for (let q = 0; q < 5; q++) this.scenery.add("fern", bx + range(r, -2, 2), 0.02, bz + range(r, -2, 2), r() * 6, range(r, 0.8, 1.5));
        }
        for (const [ox, oz] of [[3.2, -10], [-3.2, 10], [3.2, 30], [-3.2, -30]]) {
          this.scenery.add("heritagelamp", mx + ox, 0.07, mz + oz, 0);
          this.colliders.post(mx + ox, mz + oz, 0.2);
        }
        for (let k = 0; k < 900; k++) {
          const tx = mx + range(r, -32, 32), tz = mz + range(r, -32, 32);
          if (Math.abs(tx - mx) > 4 && Math.abs(tz - mz) > 4) ctx.inst(k % 9 === 0 ? "shrub" : "grass", tx, 0.03, tz, r() * 6);
        }
        for (const [ox, oz, yaw] of [[4, -16, -Math.PI / 2], [-4, -16, Math.PI / 2], [4, 16, -Math.PI / 2], [-4, 16, Math.PI / 2], [-18, 4, 0], [18, -4, Math.PI]]) ctx.inst("bench", mx + ox, 0.08, mz + oz, yaw);
        for (const [ox, oz, yaw] of [[3.5, -25, -1.57], [-3.5, 25, 1.57], [-25, 3.5, 3.14], [25, -3.5, 0]]) this.lamp(ctx, mx + ox, mz + oz, yaw);
        break;
      }
      case "gas": {
        A.gasStation(ctx, mx, mz);
        A.shop(ctx, mx - 22, mz + 25, 18, 12, 2);
        this.tree(ctx, "palmB", mx + 28, mz + 28);
        this.tree(ctx, "palmB", mx + 28, mz - 28);
        break;
      }
      case "parking": {
        A.garage(ctx, mx, mz);
        for (let k = -3; k <= 3; k++) this.tree(ctx, "palmC", mx + k * 9, mz + 28);
        break;
      }
      case "clinic":
      case "police": {
        const clinic = type === "clinic";
        A.apartment(ctx, mx, mz - 14, 42, 24, clinic ? 5 : 4, 2);
        A.sign(shell, clinic ? 11 : 12, mx, 6, mz - 0.4, 11, 2.2, 2);
        for (let k = -3; k <= 3; k++) {
          if (k) this.tree(ctx, "palmA", mx + k * 9, mz + 22);
          ctx.inst("hedge", mx + k * 8, 0.05, mz + 27);
        }
        break;
      }
    }
  }

  private curbs(ctx: A.Ctx, x0: number, z0: number, x1: number, z1: number) {
    const b = ctx.shell, h = 0.09, t = 0.3;
    b.box("concrete", (x0 + x1) / 2, 0, z0, x1 - x0 + t, h, t);
    b.box("concrete", (x0 + x1) / 2, 0, z1, x1 - x0 + t, h, t);
    b.box("concrete", x0, 0, (z0 + z1) / 2, t, h, z1 - z0);
    b.box("concrete", x1, 0, (z0 + z1) / 2, t, h, z1 - z0);
  }

  private streetFurniture(ctx: A.Ctx, x0: number, z0: number, x1: number, z1: number, type: District) {
    const r = ctx.r;
    const sides = [
      { p: (t: number, o: number) => [x0 + t, z0 + o], yaw: Math.PI },
      { p: (t: number, o: number) => [x1 - o, z0 + t], yaw: Math.PI / 2 },
      { p: (t: number, o: number) => [x1 - t, z1 - o], yaw: 0 },
      { p: (t: number, o: number) => [x0 + o, z1 - t], yaw: -Math.PI / 2 },
    ];
    const len = x1 - x0;
    const palms = type === "beach" || type === "club" || type === "downtown" || type === "clinic";
    sides.forEach((s, k) => {
      for (const t of [14, 58]) {
        const [x, z] = s.p(t, 0.8);
        this.lamp(ctx, x, z, s.yaw);
      }
      for (const t of [28, 44]) {
        const [x, z] = s.p(t, 1.1);
        if (type === "industrial") continue;
        if (palms) this.tree(ctx, k % 2 ? "palmA" : "palmB", x, z);
        else if (type === "residential" || type === "police") this.tree(ctx, type === "police" ? "tree" : "palmA", x, z, 0, 0.85);
        else this.tree(ctx, "tree", x, z, 0, 0.75);
      }
      const prop = (name: string, t: number, o: number, turn = 0) => {
        const [x, z] = s.p(t, o);
        ctx.inst(name, x, 0.07, z, s.yaw + Math.PI + turn);
      };
      const put = (name: ModelName, t: number, o: number, turn = 0, scale = 1, post = 0) => {
        const [x, z] = s.p(t, o);
        this.scenery.add(name, x, 0.07, z, s.yaw + turn, scale);
        if (post) this.colliders.post(x, z, post);
      };
      // tree grates, corner bollards and a street-name blade
      const slab = (key: string, t: number, o: number, sz: number, y: number) => {
        const [x, z] = s.p(t, o);
        ctx.det.plane(key, x - sz / 2, z - sz / 2, x + sz / 2, z + sz / 2, y);
      };
      if (type !== "industrial" && type !== "residential") for (const t of [28, 44]) slab("darkmetal", t, 1.1, 1.5, 0.082);
      if (type === "downtown" || type === "commercial" || type === "club" || type === "beach")
        for (const t of [1.2, 2.8, 4.4, len - 4.4, len - 2.8, len - 1.2]) {
          const [x, z] = s.p(t, 0.45);
          ctx.det.cyl("darkmetal", x, 0.07, z, 0.09, 0.08, 0.85, 8);
          ctx.det.cyl("chrome", x, 0.92, z, 0.095, 0.04, 0.07, 8);
        }
      {
        const [x, z] = s.p(5.6, 0.7);
        ctx.det.cyl("steel", x, 0.07, z, 0.045, 0.045, 3, 8);
        const even = k % 2 === 0;
        ctx.det.box("paint_white", x, 3.05, z, even ? 1.1 : 0.06, 0.28, even ? 0.06 : 1.1);
        ctx.det.box("neon_cyan", x, 3.1, z, even ? 0.9 : 0.08, 0.05, even ? 0.08 : 0.9);
      }
      if (r() < 0.6) put(r() < 0.5 ? "utilbox" : "utilbox2", 63, 3.4, 0, 1, 0.4);
      if ((type === "commercial" || type === "downtown" || type === "club" || type === "beach") && r() < 0.8)
        for (const t of [22, 33, 50]) put("planter", t, 3.3, 0, 1, 0.45);
      if ((type === "commercial" || type === "downtown") && r() < 0.22) put("payphone", 11, 3.2, Math.PI, 1, 0.3);
      if (type === "residential" || type === "park")
        for (let k = 0; k < 26; k++) put(k % 7 ? "grass" : "fern", 6 + r() * (len - 12), 3.9 + r() * 0.7, r() * 6, 0.8);
      if (r() < 0.6) prop("bin", 19, 1);
      if (r() < 0.45) prop("bench", 36, 1.2, Math.PI);
      if (r() < 0.5) prop("hydrant", 7, 0.7);
      if (type === "commercial" || type === "downtown") for (let t = 20; t < 52; t += 6.5) prop("meter", t + 2, 0.55);
      if (k === 0 && r() < 0.35) {
        prop("busstop", 51, 1.6, Math.PI);
      }
      if (type === "residential" && k % 2 === 0) {
        // utility poles with sagging wires
        for (const t of [3, 37, len - 3]) {
          const [x, z] = s.p(t, 3.4);
          ctx.inst("pole", x, 0, z, s.yaw);
          this.colliders.post(x, z, 0.18);
        }
        for (const off of [-0.9, 0.4, 0.95]) {
          for (const [a, b] of [[3, 37], [37, len - 3]]) {
            const pts: number[][] = [];
            for (let q = 0; q <= 8; q++) {
              const f = q / 8;
              const [x, z] = s.p(a + (b - a) * f, 3.4 + off * (k === 0 ? -1 : 1));
              pts.push([x, 9.75 - Math.sin(f * Math.PI) * 0.55, z]);
            }
            ctx.det.tube("darktrim", pts, pts.map(() => 0.015), 3);
          }
        }
      }
    });
  }

  private canalBlock(ctx: A.Ctx, x0: number, x1: number, z0: number, z1: number) {
    const { shell, r } = ctx;
    const w0 = CANAL_X - CANAL_HALF, w1 = CANAL_X + CANAL_HALF;
    for (const [a, b, side] of [[x0, w0, 1], [w1, x1, -1]] as const) {
      shell.plane("grass", a, z0, b, z1, 0.05);
      shell.plane("sidewalk", side > 0 ? a : b - SIDEWALK, z0, side > 0 ? a + SIDEWALK : b, z1, 0.07);
      const edge = side > 0 ? b : a;
      shell.plane("wood", Math.min(edge, edge - side * 2.5), z0, Math.max(edge, edge - side * 2.5), z1, 0.075);
      const hx = side > 0 ? a + 13.5 : b - 13.5;
      for (const hz of [z0 + 18, z1 - 18]) {
        A.house(ctx, hx, hz, side > 0 ? 3 : 1, true);
        this.tree(ctx, "palmB", edge - side * 4, hz + 10);
        this.tree(ctx, "palmC", edge - side * 4, hz - 10);
        ctx.inst("lounger", edge - side * 4.5, 0.05, hz, side > 0 ? -Math.PI / 2 : Math.PI / 2);
      }
      this.tree(ctx, "palmA", edge - side * 4, (z0 + z1) / 2);
      for (let z = z0 + 3; z < z1; z += 2.4) if (Math.abs(z - (z0 + z1) / 2) < 8) ctx.inst("hedge", side > 0 ? a + 6 : b - 6, 0, z, Math.PI / 2);
      this.lamp(ctx, side > 0 ? a + 0.8 : b - 0.8, z0 + 20, side > 0 ? -Math.PI / 2 : Math.PI / 2);
      this.lamp(ctx, side > 0 ? a + 0.8 : b - 0.8, z1 - 20, side > 0 ? -Math.PI / 2 : Math.PI / 2);
      // small boat moored by each bank
      if (r() < 0.7) this.boat(ctx, edge + side * 3.2, z0 + range(r, 20, 50), 0.55);
    }
    this.colliders.add(w0, z0 + 3, w1, z1 - 3, 2);
  }

  private boat(ctx: A.Ctx, x: number, z: number, s: number, alongX = false) {
    const b = ctx.shell;
    const P = (lx: number, ly: number, lz: number) => (alongX ? [x + lz * s, ly * s - 1.35, z - lx * s] : [x + lx * s, ly * s - 1.35, z + lz * s]);
    // hull stations: z, half beam, deck height
    const st = [[-7, 2.2, 1.5], [-3, 2.6, 1.55], [2, 2.4, 1.65], [5.5, 1.4, 1.85], [8, 0.05, 2.1]];
    for (let i = 0; i < st.length - 1; i++) {
      const [z0, w0, h0] = st[i], [z1, w1, h1] = st[i + 1];
      b.quad("paint_white", P(w0, h0, z0), P(w0 * 0.6, -0.2, z0), P(w1 * 0.6, -0.2, z1), P(w1, h1, z1), [0, 0, 1, 1]);
      b.quad("paint_white", P(-w0 * 0.6, -0.2, z0), P(-w0, h0, z0), P(-w1, h1, z1), P(-w1 * 0.6, -0.2, z1), [0, 0, 1, 1]);
      b.quad("wood", P(-w0, h0, z0), P(w0, h0, z0), P(w1, h1, z1), P(-w1, h1, z1), [z0, -w0, z1, w0]);
    }
    b.quad("paint_white", P(-2.2, 1.5, -7), P(2.2, 1.5, -7), P(1.3, -0.2, -7), P(-1.3, -0.2, -7), [0, 0, 1, 1]);
    const box = (key: string, lx: number, ly: number, lz: number, w: number, h: number, d: number) => {
      const p = P(lx, ly, lz);
      b.box(key, p[0], p[1], p[2], (alongX ? d : w) * s, h * s, (alongX ? w : d) * s);
    };
    box("paint_white", 0, 1.5, -1.5, 3.4, 1.4, 6);
    box("glass", 0, 2.2, -1.5, 3.45, 0.55, 5.6);
    box("paint_white", 0, 2.9, -2.4, 2.6, 0.8, 3.2);
    box("glass", 0, 3.15, -2.4, 2.65, 0.4, 3);
    box("steel", 0, 3.7, -3.4, 0.08, 1.6, 0.08);
  }

  private marinaBlock(ctx: A.Ctx, x0: number, x1: number, z0: number, z1: number, j: number) {
    const { shell, det, r } = ctx;
    const quay = x0 + 14;
    shell.plane("paving", x0, z0, quay, z1, 0.06);
    const piers = [z0 + 6, (z0 + z1) / 2, z1 - 6];
    for (const pz of piers) {
      shell.box("wood", (quay + x1) / 2, -0.35, pz, x1 - quay, 0.4, 4.4, WHITE, 0, "wood", false);
      for (let x = quay + 4; x < x1; x += 9) for (const o of [-2.1, 2.1]) det.cyl("wood", x, -3, pz + o, 0.2, 0.2, 3.9, 8);
    }
    shell.box("wood", x1 - 2, -0.35, (z0 + z1) / 2, 4, 0.39, z1 - z0, WHITE, 0, "wood", false);
    shell.box("concrete", quay - 0.2, -4, (z0 + z1) / 2, 0.4, 4.05, z1 - z0);
    // water areas are blocked, piers stay walkable
    const gaps = [[piers[0] + 2.2, piers[1] - 2.2], [piers[1] + 2.2, piers[2] - 2.2]];
    for (const [a, b] of gaps) {
      this.colliders.add(quay, a, x1 - 4, b, 2);
      for (const bz of [a + 5, (a + b) / 2 + 2, b - 4]) if (r() < 0.82) this.boat(ctx, quay + range(r, 20, 32), bz, range(r, 0.5, 0.78), true);
    }
    for (let z = z0 + 8; z < z1; z += 14) {
      this.tree(ctx, "palmA", x0 + 3, z);
      this.lamp(ctx, quay - 1, z + 7, Math.PI / 2);
      ctx.inst("bench", quay - 3, 0.06, z + 2, -Math.PI / 2);
    }
    if (j === -4) {
      A.shop(ctx, x0 + 6, (z0 + z1) / 2 + 10, 9, 16, 3);
    }
  }

  private roads() {
    const xa = IMIN * BLOCK - ROAD_HALF, xb = IMAX * BLOCK + ROAD_HALF;
    // east-west roads run continuously; north-south segments fill between them
    for (let j = JMIN; j <= JMAX; j++) {
      const z = j * BLOCK;
      for (let i = IMIN; i < IMAX; i++) {
        const ctx = this.ctx(i * BLOCK + 45, z, 1);
        const b = ctx.shell;
        const a = i === IMIN ? xa : i * BLOCK, e = i === IMAX - 1 ? xb : (i + 1) * BLOCK;
        b.plane("asphalt", a, z - ROAD_HALF, e, z + ROAD_HALF, 0);
        this.marks(ctx, i * BLOCK + ROAD_HALF, (i + 1) * BLOCK - ROAD_HALF, z, false);
        if (districtOf(i, Math.min(JMAX - 1, Math.max(JMIN, j))) === "canal") this.bridge(ctx, z);
      }
    }
    for (let i = IMIN; i <= IMAX; i++) {
      const x = i * BLOCK;
      for (let j = JMIN; j < JMAX; j++) {
        const ctx = this.ctx(x, j * BLOCK + 45, 2);
        ctx.shell.plane("asphalt", x - ROAD_HALF, j * BLOCK + ROAD_HALF, x + ROAD_HALF, (j + 1) * BLOCK - ROAD_HALF, 0);
        this.marks(ctx, j * BLOCK + ROAD_HALF, (j + 1) * BLOCK - ROAD_HALF, x, true);
      }
    }
  }

  private marks(ctx: A.Ctx, a: number, b: number, c: number, ns: boolean) {
    const B = ctx.shell;
    const strip = (key: string, s0: number, s1: number, o: number, w: number) => {
      if (ns) B.plane(key, c + o - w / 2, s0, c + o + w / 2, s1, 0.012);
      else B.plane(key, s0, c + o - w / 2, s1, c + o + w / 2, 0.012);
    };
    const a1 = a + 5.2, b1 = b - 5.2;
    strip(YELLOW, a1, b1, -0.16, 0.12);
    strip(YELLOW, a1, b1, 0.16, 0.12);
    strip(PAINT, a1, b1, -5.4, 0.12);
    strip(PAINT, a1, b1, 5.4, 0.12);
    // stop lines (right hand traffic) and crosswalks
    strip(PAINT, a1 - 0.6, a1, ns ? 2.8 : -2.8, 5.2);
    strip(PAINT, b1, b1 + 0.6, ns ? -2.8 : 2.8, 5.2);
    for (let o = -6.8; o <= 7; o += 1.35) {
      strip(PAINT, a + 0.8, a + 3.8, o, 0.6);
      strip(PAINT, b - 3.8, b - 0.8, o, 0.6);
    }
    // lane arrows ahead of each stop line
    const arrow = (s: number, o: number, dir: number) => {
      const P = (ds: number, dt: number) => (ns ? [c + o + dt, 0.014, s + ds * dir] : [s + ds * dir, 0.014, c + o + dt]);
      const q = (p0: number[], p1: number[], p2: number[], p3: number[]) => {
        // keep the face upward whichever way the road runs
        const up = (p1[0] - p0[0]) * (p3[2] - p0[2]) - (p1[2] - p0[2]) * (p3[0] - p0[0]) > 0;
        if (up) B.quad(PAINT, p0, p1, p2, p3, [0, 0, 1, 1]);
        else B.quad(PAINT, p1, p0, p3, p2, [0, 0, 1, 1]);
      };
      q(P(-1.6, -0.11), P(-1.6, 0.11), P(0.4, 0.11), P(0.4, -0.11));
      q(P(0.4, -0.45), P(0.4, 0.45), P(1.5, 0), P(1.5, 0));
    };
    for (const o of [-2.8, 2.8]) {
      const forward = (ns ? o > 0 : o < 0) ? 1 : -1;
      arrow(forward > 0 ? b1 - 4 : a1 + 4, o, forward);
    }
    // utility trench repairs, crack sealant and oil drips break up the tarmac
    const wear = rng(Math.floor((a + 700) * 13 + (c + 700) * 7 + (ns ? 1 : 0)));
    const patch = (s: number, o: number, len: number, wid: number, shade: number, y: number) => {
      const col = new Color4(shade, shade, shade * 1.03, 1);
      if (ns) B.plane("roadpatch", c + o - wid / 2, s, c + o + wid / 2, s + len, y, col);
      else B.plane("roadpatch", s, c + o - wid / 2, s + len, c + o + wid / 2, y, col);
    };
    for (let k = 0; k < 4; k++) patch(range(wear, a1 + 2, b1 - 9), range(wear, -5, 5), range(wear, 1.5, 7), range(wear, 0.8, 2.4), range(wear, 0.6, 1.3), 0.003 + k * 0.0006);
    for (let k = 0; k < 7; k++) {
      let s = range(wear, a1, b1 - 8), o = range(wear, -6, 6);
      for (let n = 0; n < 6; n++) {
        const len = range(wear, 0.4, 1.3);
        patch(s, o, len, 0.035, 0.25, 0.006);
        s += len;
        o += range(wear, -0.25, 0.25);
      }
    }
    for (let k = 0; k < 8; k++) patch(range(wear, a1, a1 + 14), (k % 2 ? 2.9 : -2.9) + range(wear, -0.2, 0.2), range(wear, 0.2, 0.6), range(wear, 0.15, 0.4), 0.3, 0.007);
    // gutters
    for (const o of [-7.65, 7.65]) patch(a + 0.2, o, b - a - 0.4, 0.55, 0.55, 0.008);
    // manholes and drains
    for (let sp = a + 17; sp < b - 10; sp += 31) {
      if (ns) this.scenery.add("manhole", c + 2.7, 0.002, sp, sp);
      else this.scenery.add("manhole", sp, 0.002, c - 2.7, sp);
    }
  }

  private bridge(ctx: A.Ctx, z: number) {
    const w0 = CANAL_X - CANAL_HALF, w1 = CANAL_X + CANAL_HALF;
    const { shell, det } = ctx;
    shell.box("concrete", CANAL_X, -0.75, z, w1 - w0, 0.73, 22, WHITE, 0, undefined, false);
    for (const s of [-1, 1]) {
      shell.plane("sidewalk", w0, Math.min(z + s * 8, z + s * 11), w1, Math.max(z + s * 8, z + s * 11), 0.07);
      shell.box("concrete", CANAL_X, 0, z + s * 11, w1 - w0, 0.45, 0.4);
      det.box("steel", CANAL_X, 1.05, z + s * 11, w1 - w0, 0.1, 0.14);
      for (let x = w0; x <= w1; x += 2.6) det.box("steel", x, 0.45, z + s * 11, 0.09, 0.62, 0.09);
      this.colliders.add(w0, z + s * 11 - 0.3, w1, z + s * 11 + 0.3, 1.2);
      this.lamp(ctx, CANAL_X, z + s * 10.4, s > 0 ? Math.PI : 0);
    }
    for (const x of [w0 + 9, w1 - 9]) shell.cyl("concrete", x, -4, z, 1.4, 1.4, 3.3, 14);
  }

  private outskirts() {
    const xa = IMIN * BLOCK - ROAD_HALF, xb = IMAX * BLOCK + ROAD_HALF;
    const za = JMIN * BLOCK - ROAD_HALF, zb = JMAX * BLOCK + ROAD_HALF;
    const w0 = CANAL_X - CANAL_HALF, w1 = CANAL_X + CANAL_HALF;
    const far = 700;
    // terrain spans the whole map, so it must never be streamed out with a single chunk
    const ground = this.terrain;
    ground.plane("grass", -far - 300, -far, xa, far, -0.02);
    for (const [z0, z1] of [[-far, za], [zb, far]]) {
      ground.plane("grass", xa, z0, w0, z1, -0.02);
      ground.plane("grass", w1, z0, xb, z1, -0.02);
    }
    // beach sloping into the ocean
    const slope = (x0: number, x1: number, y0: number, y1: number) => ground.quad("sand", [x0, y0, -far], [x1, y1, -far], [x1, y1, far], [x0, y0, far], [x0, -far, x1, far]);
    slope(xb, 369, 0.04, 0.03);
    slope(369, 460, 0.03, -2.5);
    // canal walls and end caps
    for (const x of [w0, w1]) ground.box("concrete", x, -4, 0, 0.6, 4.1, zb - za);
    const r = rng(99);
    // boardwalk promenade where the city meets the sand
    for (let z = -450; z < 450; z += 30) {
      const c = this.ctx(372, z, 2000 + z);
      c.shell.plane("wood", xb, z, xb + 4.5, z + 30, 0.075);
      c.shell.box("concrete", xb + 4.65, -0.25, z + 15, 0.3, 0.45, 30);
      this.scenery.add("heritagelamp", xb + 4.1, 0.07, z + 4, 0);
      this.colliders.post(xb + 4.1, z + 4, 0.2);
      for (const o of [11, 22]) this.scenery.add("bench", xb + 3.4, 0.08, z + o, -Math.PI / 2);
      this.scenery.add("trashcan", xb + 3.6, 0.08, z + 16.5, 0);
      for (let k = 0; k < 14; k++) this.scenery.add(k % 5 === 0 ? "shrub2" : "grass", range(r, xb + 5.5, xb + 9), -0.12, z + range(r, 0, 30), r() * 6, range(r, 0.8, 1.5));
      // towels, coolers and the odd volleyball court
      const sandY = (x: number) => 0.03 - Math.max(0, x - 369) * 0.0278;
      for (let k = 0; k < 4; k++) {
        const tx = range(r, 384, 408), tz = z + range(r, 1, 29), y = sandY(tx) + 0.05, col = pick(r, A.PASTEL);
        c.det.quad("plastic", [tx - 1, y + 0.028, tz - 0.55], [tx + 1, y - 0.028, tz - 0.55], [tx + 1, y - 0.028, tz + 0.55], [tx - 1, y + 0.028, tz + 0.55], [0, 0, 2, 1], col);
        if (k === 0) this.scenery.add("carton", tx + 0.4, y, tz + 1, r() * 6, 0.8);
      }
      if (Math.abs(z % 180) < 30) {
        const y = sandY(384);
        for (const o of [-4.5, 4.5]) c.det.cyl("wood", 384, y - 0.1, z + 15 + o, 0.08, 0.07, 2.6, 8);
        for (let k = 0; k < 6; k++) c.det.box("darktrim", 384, y + 1.45 + k * 0.17, z + 15, 0.025, 0.018, 9);
        for (let k = 0; k <= 36; k++) c.det.box("darktrim", 384, y + 1.45, z + 10.5 + k * 0.25, 0.02, 0.87, 0.018);
        c.det.box("trim", 384, y + 2.32, z + 15, 0.04, 0.09, 9);
        this.scenery.add("lifebuoy", 384, y + 1.1, z + 19.6, 0);
      }
    }
    // beach furniture and palms
    for (let z = -440; z <= 440; z += 9) {
      const c = this.ctx(380, z, 1000 + z);
      const pier = Math.abs(z - 104) < 12;
      if (r() < 0.55 && !pier) this.tree(c, r() < 0.5 ? "palmA" : "palmB", 372 + r() * 9, z + r() * 4, -0.2);
      // a second, staggered row of sunshades closer to the promenade
      if (r() < 0.4 && !pier) {
        const x = 378 + r() * 6, y = -(x - 369) * 0.028;
        c.inst("umbrella", x, y, z + 4.5, r() * 6, 0.9, pick(r, A.PASTEL));
        c.inst("lounger", x + 1.5, y, z + 4.5, Math.PI / 2);
      }
      if (r() < 0.75) {
        const x = 388 + r() * 14;
        const y = -(x - 369) * 0.028;
        c.inst("umbrella", x, y, z, r() * 6, 1, pick(r, A.PASTEL));
        c.inst("lounger", x + 1.6, y, z + 1.4, Math.PI / 2);
        c.inst("lounger", x + 1.6, y, z - 1.4, Math.PI / 2);
      }
      if (r() < 0.3) c.inst("grass", 372 + r() * 8, -0.1, z, r() * 6, 1.4);
    }
    for (let k = 0; k < 130; k++) {
      const z = range(r, -460, 460), x = range(r, 396, 428);
      if (k % 4 === 0) this.scenery.add("boulder", x, -(x - 369) * 0.028 - 0.25, z, r() * 6, range(r, 0.2, 0.75));
      for (let q = 0; q < 4; q++) this.scenery.add("grass", range(r, 369.5, 378), -0.15, z + range(r, -2, 2), r() * 6, range(r, 1, 1.8));
    }
    for (let k = 0; k < 700; k++) {
      const west_ = k % 2 === 0;
      const x = west_ ? range(r, -600, -462) : range(r, -440, 340);
      const z = west_ ? range(r, -520, 520) : (k % 4 === 1 ? 1 : -1) * range(r, 462, 540);
      if (x > w0 - 4 && x < w1 + 4) continue;
      this.scenery.add(k % 5 === 0 ? "treeB" : k % 3 === 0 ? "shrub" : "grass", x, 0, z, r() * 6, range(r, 0.9, 1.8));
    }
    // lifeguard towers
    for (let z = -360; z <= 360; z += 180) {
      const c = this.ctx(405, z, 3);
      const y = -1;
      for (const [ox, oz] of [[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]]) c.det.cyl("wood", 405 + ox, y, z + oz, 0.12, 0.12, 2.4, 6);
      c.shell.box("plaster", 405, y + 2.4, z, 3.4, 2.2, 3.4, pick(r, A.PASTEL), 0, "trim", false);
      c.shell.box("trim", 405, y + 4.7, z, 4.4, 0.25, 4.4);
      this.colliders.add(403.5, z - 1.6, 406.5, z + 1.6, 4);
      this.scenery.add("lifebuoy", 403.2, y + 3.1, z, -Math.PI / 2);
    }
    // weathered rock groups along the tide line, navigation marks offshore
    for (let z = -450; z < 450; z += range(r, 24, 55)) {
      const x = range(r, 418, 429);
      for (let k = 0; k < 6; k++)
        this.scenery.add(k < 2 ? "rock2" : "rock", x + range(r, -3, 3), -1.15 + range(r, -0.25, 0.1), z + range(r, -4, 4), r() * 6, range(r, 0.6, k < 2 ? 1.5 : 1.1));
      this.colliders.post(x, z, 1.6);
    }
    for (let z = -400; z <= 400; z += 160) this.scenery.add("buoy", 480 + (z % 320 ? 18 : 0), -1.9, z, r() * 6);
    // distant skyline and tree belt beyond the playable area
    for (let k = 0; k < 90; k++) {
      const side = k % 3;
      const x = side === 0 ? range(r, -680, -480) : range(r, -430, 330);
      const z = side === 0 ? range(r, -600, 600) : (side === 1 ? 1 : -1) * range(r, 485, 660);
      const c = this.ctx(x, z, k);
      const h = 3.5 * Math.floor(range(r, 2, 12));
      c.shell.box(pick(r, ["fc_apart", "fc_office", "fc_glass", "fc_glassdark", "fc_slate", "fc_masonry"]), x, 0, z, 3 * Math.floor(range(r, 5, 11)), h, 3 * Math.floor(range(r, 5, 11)), pick(r, A.PASTEL), 0, "gravel");
    }
    for (let k = 0; k < 420; k++) {
      const side = k % 3;
      const x = side === 0 ? range(r, -520, -468) : range(r, -450, 355);
      const z = side === 0 ? range(r, -500, 500) : (side === 1 ? 1 : -1) * range(r, 466, 520);
      if (x > w0 - 3 && x < w1 + 3) continue;
      this.ctx(x, z, k).inst(pick(r, ["tree", "tree", "palmA"]), x, 0, z, r() * 6, range(r, 0.9, 1.5));
    }
  }

  private buildDetail(c: Chunk, key: string) {
    const meshes = c.detB.build(this.scene, `det_${key}`, (m) => this.mats.m[m]);
    for (const m of meshes) m.receiveShadows = true;
    for (const [proto, data] of c.inst) {
      const buf = new Float32Array(data.m);
      for (const [mat, geo] of this.protoGeos[proto]) {
        const m = Builder.mesh(this.scene, `${proto}_${key}_${mat}`, geo, this.mats.m[mat]);
        m.thinInstanceSetBuffer("matrix", buf, 16, true);
        m.thinInstanceRefreshBoundingInfo(false);
        m.receiveShadows = mat !== "frond" && mat !== "leaves";
        m.freezeWorldMatrix();
        meshes.push(m);
      }
    }
    return meshes;
  }

  /** Load/unload detail and toggle shells around the viewer. At most `budget` chunks are built per call. */
  stream(px: number, pz: number, view: number, lod: number, budget = 1) {
    this.streamed = 0;
    for (const [k, c] of this.chunks) {
      const d = Math.hypot(Math.max(0, Math.abs(px - c.cx) - CHUNK / 2), Math.max(0, Math.abs(pz - c.cz) - CHUNK / 2));
      const visible = d < view;
      for (const m of c.shell) if (m.isEnabled(false) !== visible) m.setEnabled(visible);
      if (d < lod && !c.detail && budget > 0) {
        budget--;
        c.detail = this.buildDetail(c, k);
        this.onDetail(c.detail, true);
      } else if (d > lod + 70 && c.detail) {
        this.onDetail(c.detail, false);
        for (const m of c.detail) m.dispose();
        c.detail = null;
      }
      if (c.detail) this.streamed++;
    }
  }
}
