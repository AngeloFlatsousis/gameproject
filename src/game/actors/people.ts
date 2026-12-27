/**
 * Skinned Microsoft Rocketbox humans (MIT) with motion-capture idle / walk / run.
 * Clips are pre-sampled once and written straight onto the joints, so dozens of people stay cheap.
 */
import {
  AbstractMesh, AssetContainer, LoadAssetContainerAsync, Material, PBRMaterial, Quaternion, Scene, TransformNode, Vector3,
} from "@babylonjs/core";
import "@babylonjs/loaders/glTF";
import { asset } from "../assets";
import type { Look, Pose } from "./humanoid";

export const MODELS = ["m1", "m2", "m3", "m4", "m5", "f1", "f2", "f3", "f4"] as const;
export type PersonModel = (typeof MODELS)[number] | "player";
const CLIPS = ["idle", "walk", "run"] as const;
/** ground speed of the captured cycles (m/s) */
export const WALK_SPEED = 1.41, RUN_SPEED = 3.16;
const FPS = 30;

interface Clip {
  frames: number;
  rot: Map<string, Float32Array>;
  pos: Map<string, Float32Array>;
  hip: number;
}

export class PeopleLibrary {
  private containers = new Map<PersonModel, AssetContainer>();
  private clips: Record<string, Clip> = {};
  onCreate: (meshes: AbstractMesh[]) => void = () => {};
  ready = false;

  constructor(private scene: Scene) {}

  async load(progress: (f: number) => void) {
    const models: PersonModel[] = ["player", ...MODELS];
    let done = 0;
    const tick = () => progress(++done / (models.length + 6));
    await Promise.all([
      ...models.map(async (name) => {
        const c = await LoadAssetContainerAsync(asset(`assets/people/${name}.glb`), this.scene);
        for (const m of c.materials as PBRMaterial[]) {
          m.maxSimultaneousLights = 6;
          m.environmentIntensity = 0.95;
          if (/opacity/i.test(m.name)) {
            m.transparencyMode = Material.MATERIAL_ALPHATEST;
            m.alphaCutOff = 0.38;
            m.backFaceCulling = false;
          }
        }
        this.containers.set(name, c);
        tick();
      }),
      ...["m", "f"].flatMap((g) =>
        CLIPS.map(async (clip) => {
          this.clips[`${g}_${clip}`] = await this.sample(asset(`assets/people/anim_${g}_${clip}.glb`));
          tick();
        }),
      ),
    ]);
    this.ready = true;
  }

  private async sample(url: string): Promise<Clip> {
    const c = await LoadAssetContainerAsync(url, this.scene);
    const g = c.animationGroups[0];
    const fr = g.targetedAnimations[0].animation.framePerSecond;
    const frames = Math.max(2, Math.round(((g.to - g.from) / fr) * FPS));
    const rot = new Map<string, Float32Array>(), pos = new Map<string, Float32Array>();
    let hip = 0.9;
    for (const ta of g.targetedAnimations) {
      const bone = (ta.target as TransformNode).name;
      const a = ta.animation;
      const isRot = a.targetProperty === "rotationQuaternion";
      if (!isRot && !(a.targetProperty === "position" && /^Bip01( Pelvis)?$/.test(bone))) continue;
      const size = isRot ? 4 : 3;
      const data = new Float32Array(frames * size);
      for (let i = 0; i < frames; i++) {
        const v = a.evaluate(g.from + ((g.to - g.from) * i) / frames) as Quaternion & Vector3;
        data.set(isRot ? [v.x, v.y, v.z, v.w] : [v.x, v.y, v.z], i * size);
      }
      if (!isRot && bone === "Bip01") {
        // remove the root travel so the cycle plays in place
        const end = a.evaluate(g.to) as Vector3, start = a.evaluate(g.from) as Vector3;
        for (let i = 0; i < frames; i++) {
          data[i * 3] -= ((end.x - start.x) * i) / frames + start.x;
          data[i * 3 + 2] -= ((end.z - start.z) * i) / frames + start.z;
        }
        hip = data[1];
      }
      (isRot ? rot : pos).set(bone, data);
    }
    c.dispose();
    return { frames, rot, pos, hip };
  }

  create(model: PersonModel) {
    const c = this.containers.get(model)!;
    const inst = c.instantiateModelsToScene((n) => n, false, { doNotInstantiate: true });
    const holder = new TransformNode(`person_${model}`, this.scene);
    for (const r of inst.rootNodes) r.parent = holder;
    const meshes = holder.getChildMeshes(false).filter((m) => m.getTotalVertices() > 0);
    for (const m of meshes) {
      m.receiveShadows = true;
      m.isPickable = false;
    }
    const joints = new Map<string, TransformNode>();
    for (const n of holder.getChildTransformNodes(false)) if (n.name.startsWith("Bip01")) joints.set(n.name, n);
    this.onCreate(meshes);
    const female = model.startsWith("f");
    return new Human(holder, meshes, joints, CLIPS.map((k) => this.clips[`${female ? "f" : "m"}_${k}`]));
  }
}

export class Human {
  private t = [Math.random() * 10, 0, 0];
  private w = [1, 0, 0];
  private bindHip: number;
  private visible = true;
  private joints: { node: TransformNode; rot: (Float32Array | undefined)[]; pos: (Float32Array | undefined)[] }[] = [];
  last = 0;

  constructor(public root: TransformNode, public meshes: AbstractMesh[], joints: Map<string, TransformNode>, private clips: Clip[]) {
    this.bindHip = joints.get("Bip01")?.position.y ?? 0.9;
    for (const [name, node] of joints) {
      node.rotationQuaternion ??= Quaternion.FromEulerVector(node.rotation);
      if (clips.some((c) => c.rot.has(name))) this.joints.push({ node, rot: clips.map((c) => c.rot.get(name)), pos: clips.map((c) => c.pos.get(name)) });
    }
    root.rotationQuaternion = Quaternion.Identity();
  }

  setVisible(v: boolean) {
    if (v !== this.visible) this.root.setEnabled((this.visible = v));
  }

  place(x: number, y: number, z: number, yaw: number, fall: number) {
    this.root.position.set(x, y + fall * 0.14, z);
    Quaternion.RotationYawPitchRollToRef(yaw, -fall * 1.52, 0, this.root.rotationQuaternion!);
  }

  animate(dt: number, speed: number, airborne = 0) {
    const target = [0, 0, 0];
    if (speed < 0.15) target[0] = 1;
    else if (speed < 1.2) {
      target[1] = speed / 1.2;
      target[0] = 1 - target[1];
    } else {
      target[2] = Math.min(1, Math.max(0, (speed - 1.9) / 1.6));
      target[1] = 1 - target[2];
    }
    const k = 1 - Math.exp(-dt * 9);
    let sum = 0;
    for (let i = 0; i < 3; i++) sum += this.w[i] += (target[i] - this.w[i]) * k;
    if (airborne > 0.5) this.w.splice(0, 3, 0, 0, 1), (sum = 1);
    this.t[0] += dt;
    // walk and run share a normalised phase so blending never crosses the feet
    const walkLen = this.clips[1].frames / FPS, runLen = this.clips[2].frames / FPS;
    const run = this.w[2] / sum;
    const cycles = ((1 - run) * Math.max(0.6, Math.min(1.5, speed / WALK_SPEED))) / walkLen + (run * Math.max(0.8, Math.min(1.65, speed / RUN_SPEED))) / runLen;
    if (airborne <= 0.5) this.t[1] = (this.t[1] + dt * cycles) % 1;

    const f0 = [0, 0, 0], f1 = [0, 0, 0], a = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const n = this.clips[c].frames;
      const f = c === 0 ? (this.t[0] * FPS) % n : this.t[1] * n;
      f0[c] = Math.floor(f) % n;
      f1[c] = (f0[c] + 1) % n;
      a[c] = f - Math.floor(f);
    }
    for (const j of this.joints) {
      let x = 0, y = 0, z = 0, w = 0, px = 0, py = 0, pz = 0;
      for (let c = 0; c < 3; c++) {
        const wt = this.w[c] / sum;
        const r = j.rot[c];
        if (wt < 0.01 || !r) continue;
        for (const [frame, fw] of [[f0[c], 1 - a[c]], [f1[c], a[c]]]) {
          const i = frame * 4;
          const s = x * r[i] + y * r[i + 1] + z * r[i + 2] + w * r[i + 3] < 0 ? -wt * fw : wt * fw;
          x += r[i] * s;
          y += r[i + 1] * s;
          z += r[i + 2] * s;
          w += r[i + 3] * s;
        }
        const p = j.pos[c];
        if (p) {
          const i = f0[c] * 3, hip = this.bindHip / this.clips[c].hip;
          px += p[i] * wt;
          py += p[i + 1] * wt * hip;
          pz += p[i + 2] * wt;
        }
      }
      const l = Math.hypot(x, y, z, w);
      if (l > 0.001) j.node.rotationQuaternion!.set(x / l, y / l, z / l, w / l);
      if (j.node.name === "Bip01" && j.pos[0]) j.node.position.set(px, py, pz);
    }
  }
}

/** Drop-in renderer for the pedestrian simulation: pools one skinned body per visible person. */
export class PeopleCrowd {
  all: AbstractMesh[] = [];
  private looks: number[] = [];
  private used = new Map<number, { model: number; human: Human }>();
  private free: Human[][] = MODELS.map(() => []);

  constructor(private lib: PeopleLibrary) {}

  setLook(i: number, look: Look) {
    let h = 0;
    for (const ch of look.shirt + look.pants + look.hair + look.skin) h = (h * 31 + ch.charCodeAt(0)) | 0;
    this.hide(i);
    this.looks[i] = Math.abs(h) % MODELS.length;
  }

  hide(i: number) {
    const e = this.used.get(i);
    if (!e) return;
    e.human.setVisible(false);
    this.free[e.model].push(e.human);
    this.used.delete(i);
  }

  pose(i: number, p: Pose) {
    let e = this.used.get(i);
    if (!e) {
      const model = this.looks[i] ?? 0;
      const human = this.free[model].pop() ?? this.lib.create(MODELS[model]);
      human.setVisible(true);
      human.last = performance.now();
      this.used.set(i, (e = { model, human }));
    }
    const now = performance.now();
    const dt = Math.min(0.1, (now - e.human.last) / 1000);
    e.human.last = now;
    const speed = p.gait >= 1.5 ? 4.4 : p.gait * 1.4;
    e.human.place(p.x, p.y, p.z, p.yaw, p.fall);
    e.human.animate(dt, p.fall > 0.3 ? 0 : speed);
  }

  commit() {}
}
