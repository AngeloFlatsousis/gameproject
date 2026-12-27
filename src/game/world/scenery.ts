/**
 * Photo-scanned vegetation and props, drawn with thin instances. Every frame-relevant instance is
 * assigned to a detail level by distance and view direction, so only what can be seen is submitted.
 */
import {
  Color3, LoadAssetContainerAsync, Material, Matrix, Mesh, PBRMaterial, Quaternion, Scene, Texture, Vector3, VertexBuffer,
} from "@babylonjs/core";
import "@babylonjs/loaders/glTF";
import { asset } from "../assets";
import type { Materials } from "../render/materials";

export type ModelName =
  | "treeA" | "treeB" | "treeC" | "shrub" | "fern" | "grass" | "hydrant" | "trashcan" | "barrier" | "aircon" | "utilbox" | "utilbox2"
  | "manhole" | "planter" | "pottedplant" | "picnic" | "cafeset" | "payphone" | "coveredcar" | "boulder" | "heritagelamp" | "treeD" | "flowers" | "periwinkle" | "shrub2" | "rock" | "rock2" | "barrel" | "drum"
  | "carton" | "cement" | "tyre" | "generator" | "lpg" | "bench" | "walllamp" | "shutter" | "lifebuoy" | "buoy" | "planterbox";

interface Def {
  /** world height in metres (width for flat objects) */
  size: number;
  /** switch to the light mesh beyond this distance, and hide beyond `far` (metres at LOD distance 280) */
  near: number;
  far: number;
  shadow?: boolean;
  wind?: number;
  flat?: boolean;
}

const DEFS: Record<ModelName, Def> = {
  treeA: { size: 7.6, near: 48, far: 620, shadow: true, wind: 0.22 },
  treeB: { size: 8.4, near: 55, far: 650, shadow: true, wind: 0.18 },
  treeC: { size: 5.6, near: 45, far: 560, shadow: true, wind: 0.2 },
  shrub: { size: 0.85, near: 24, far: 130, shadow: true, wind: 0.5 },
  fern: { size: 0.6, near: 22, far: 90, wind: 0.6 },
  grass: { size: 0.34, near: 18, far: 70, wind: 1.6 },
  hydrant: { size: 0.82, near: 24, far: 150, shadow: true },
  trashcan: { size: 1.0, near: 24, far: 140, shadow: true },
  barrier: { size: 0.9, near: 35, far: 260, shadow: true },
  aircon: { size: 0.8, near: 28, far: 150 },
  utilbox: { size: 1.35, near: 28, far: 170, shadow: true },
  utilbox2: { size: 1.35, near: 28, far: 170, shadow: true },
  manhole: { size: 0.8, near: 20, far: 80, flat: true },
  planter: { size: 0.55, near: 28, far: 150, shadow: true },
  pottedplant: { size: 1.25, near: 22, far: 130, shadow: true, wind: 0.15 },
  picnic: { size: 0.8, near: 30, far: 160, shadow: true },
  cafeset: { size: 0.95, near: 28, far: 150, shadow: true },
  payphone: { size: 0.75, near: 25, far: 110, shadow: true },
  coveredcar: { size: 1.42, near: 40, far: 320, shadow: true },
  boulder: { size: 1.4, near: 35, far: 300, shadow: true },
  heritagelamp: { size: 4.2, near: 35, far: 320, shadow: true },
  treeD: { size: 8.2, near: 55, far: 650, shadow: true, wind: 0.16 },
  flowers: { size: 0.3, near: 24, far: 95, wind: 0.9 },
  periwinkle: { size: 0.42, near: 24, far: 95, wind: 0.9 },
  shrub2: { size: 0.95, near: 26, far: 140, shadow: true, wind: 0.4 },
  rock: { size: 0.85, near: 35, far: 280, shadow: true },
  rock2: { size: 1.3, near: 45, far: 340, shadow: true },
  barrel: { size: 0.92, near: 24, far: 130, shadow: true },
  drum: { size: 0.95, near: 24, far: 130, shadow: true },
  carton: { size: 0.45, near: 18, far: 80, shadow: true },
  cement: { size: 0.2, near: 18, far: 70 },
  tyre: { size: 0.22, near: 18, far: 80, shadow: true },
  generator: { size: 0.65, near: 20, far: 90, shadow: true },
  lpg: { size: 0.75, near: 20, far: 90, shadow: true },
  bench: { size: 0.9, near: 30, far: 160, shadow: true },
  walllamp: { size: 0.55, near: 25, far: 130 },
  shutter: { size: 2.7, near: 60, far: 300 },
  lifebuoy: { size: 0.75, near: 25, far: 110 },
  buoy: { size: 2.6, near: 45, far: 420 },
  planterbox: { size: 0.5, near: 26, far: 140, shadow: true },
};
export const isModel = (name: string): name is ModelName => name in DEFS;

interface Placement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  m?: Float32Array;
}

interface Proto {
  lods: Mesh[][];
  buffers: Float32Array[];
  counts: number[];
  unit: number;
}

export class Scenery {
  private placements = new Map<ModelName, Placement[]>();
  private protos = new Map<ModelName, Proto>();
  private lastPos = new Vector3(1e9, 0, 0);
  private lastYaw = 0;
  private lastScale = 0;
  meshes: Mesh[] = [];
  casters: Mesh[] = [];
  visible = 0;

  add(name: ModelName, x: number, y: number, z: number, yaw = 0, scale = 1) {
    let l = this.placements.get(name);
    if (!l) this.placements.set(name, (l = []));
    l.push({ x, y, z, yaw, scale });
  }

  async load(scene: Scene, mats: Materials, progress: (f: number) => void) {
    const names = [...this.placements.keys()];
    let done = 0;
    await Promise.all(
      names.map(async (name) => {
        try {
          await this.loadOne(scene, mats, name);
        } catch (e) {
          console.warn(`scenery ${name} unavailable`, e);
        }
        progress(++done / names.length);
      }),
    );
    this.lastScale = 0;
  }

  private async loadOne(scene: Scene, mats: Materials, name: ModelName) {
    const def = DEFS[name];
    const container = await LoadAssetContainerAsync(asset(`assets/models/${name}.glb`), scene);
    container.addAllToScene();
    const count = this.placements.get(name)!.length;
    const lods: Mesh[][] = [[], []];
    const materials = new Set<PBRMaterial>();
    for (const mesh of container.meshes) {
      if (!(mesh instanceof Mesh) || !mesh.getTotalVertices()) continue;
      let level = -1;
      for (let n: any = mesh; n; n = n.parent) if (/^lod\d/.test(n.name)) level = Number(n.name[3]);
      if (level < 0) continue;
      lods[level].push(mesh);
    }
    for (const mesh of [...lods[0], ...lods[1]]) {
      // flatten the glTF hierarchy (including the handedness root) into the vertices
      const world = mesh.computeWorldMatrix(true).clone();
      mesh.parent = null;
      mesh.position.setAll(0);
      mesh.rotationQuaternion = null;
      mesh.rotation.setAll(0);
      mesh.scaling.setAll(1);
      mesh.makeGeometryUnique();
      mesh.bakeTransformIntoVertices(world);
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.receiveShadows = true;
      materials.add(mesh.material as PBRMaterial);
    }
    for (const m of materials) this.tune(mats, m, def);
    let min = Infinity, max = -Infinity, width = 0;
    for (const mesh of lods[0]) {
      const p = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      for (let i = 0; i < p.length; i += 3) {
        min = Math.min(min, p[i + 1]);
        max = Math.max(max, p[i + 1]);
        width = Math.max(width, Math.abs(p[i]) * 2);
      }
    }
    const unit = def.size / Math.max(0.01, def.flat ? width : max - min);
    const buffers = [new Float32Array(count * 16), new Float32Array(count * 16)];
    lods.forEach((meshes, level) => {
      for (const mesh of meshes) {
        mesh.thinInstanceSetBuffer("matrix", buffers[level], 16, false);
        mesh.thinInstanceCount = 0;
        mesh.setEnabled(false);
        this.meshes.push(mesh);
        if (def.shadow) this.casters.push(mesh);
      }
    });
    this.protos.set(name, { lods, buffers, counts: [0, 0], unit });
  }

  private tune(mats: Materials, m: PBRMaterial, def: Def) {
    if (!m) return;
    m.maxSimultaneousLights = 6;
    m.environmentIntensity = 1;
    if (m.albedoTexture) m.albedoTexture.anisotropicFilteringLevel = 8;
    const foliage = m.transparencyMode === Material.MATERIAL_ALPHABLEND || m.transparencyMode === Material.MATERIAL_ALPHATEST;
    if (/glass/i.test(m.name)) return;
    if (foliage) {
      m.transparencyMode = Material.MATERIAL_ALPHATEST;
      m.alphaCutOff = 0.32;
      m.useAlphaFromAlbedoTexture = true;
      m.backFaceCulling = false;
      m.twoSidedLighting = true;
      m.forceIrradianceInFragment = true;
      m.subSurface.isTranslucencyEnabled = true;
      m.subSurface.translucencyIntensity = 0.45;
      m.subSurface.tintColor = new Color3(0.55, 0.8, 0.25);
      if (m.albedoTexture) (m.albedoTexture as Texture).level = 1.15;
      if (def.wind) mats.wind(m, def.wind);
    } else mats.wet(m, 0);
  }

  /** `lodScale` follows the "Detail distance" setting. */
  update(pos: Vector3, yaw: number, lodScale: number) {
    let turn = Math.abs(yaw - this.lastYaw) % (Math.PI * 2);
    if (turn > Math.PI) turn = Math.PI * 2 - turn;
    if (lodScale === this.lastScale && turn < 0.12 && Vector3.DistanceSquared(pos, this.lastPos) < 16) return;
    this.lastPos.copyFrom(pos);
    this.lastYaw = yaw;
    this.lastScale = lodScale;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const q = new Quaternion(), s = new Vector3(), t = new Vector3(), m = new Matrix();
    this.visible = 0;
    for (const [name, proto] of this.protos) {
      const def = DEFS[name];
      const near = def.near * lodScale, far = def.far * lodScale;
      proto.counts[0] = proto.counts[1] = 0;
      for (const p of this.placements.get(name)!) {
        const dx = p.x - pos.x, dz = p.z - pos.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d > far) continue;
        // behind the camera (keep a margin for shadows and fast turns)
        if (d > 40 && (dx * fx + dz * fz) / d < -0.25) continue;
        const level = d < near ? 0 : 1;
        if (!p.m) {
          const k = proto.unit * p.scale;
          Quaternion.RotationYawPitchRollToRef(p.yaw, 0, 0, q);
          Matrix.ComposeToRef(s.set(k, k, k), q, t.set(p.x, p.y, p.z), m);
          p.m = new Float32Array(m.m);
        }
        proto.buffers[level].set(p.m, proto.counts[level]++ * 16);
        this.visible++;
      }
      proto.lods.forEach((meshes, level) => {
        const n = proto.counts[level];
        for (const mesh of meshes) {
          mesh.setEnabled(n > 0);
          mesh.thinInstanceCount = n;
          if (n) mesh.thinInstanceBufferUpdated("matrix");
        }
      });
    }
  }
}
