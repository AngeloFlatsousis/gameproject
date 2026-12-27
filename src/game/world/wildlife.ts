/** Ambient bird flocks: three thin-instanced meshes (body and two hinged wings), animated on the CPU. */
import { Color3, Matrix, Mesh, PBRMaterial, Quaternion, Scene, Vector3, VertexData } from "@babylonjs/core";
import { rng } from "../util";

/** Flock anchors: x, z, roaming radius, altitude, birds. */
const FLOCKS = [
  [405, -260, 40, 17, 9],
  [400, -40, 34, 14, 11],
  [410, 190, 46, 21, 9],
  [330, -400, 38, 16, 8],
  [45, -135, 28, 24, 6],
  [-135, 90, 30, 19, 5],
] as const;

export class Birds {
  private parts: Mesh[];
  private buffers: Float32Array[];
  private birds: { flock: number; phase: number; r: number; h: number; speed: number; size: number }[] = [];
  private q = new Quaternion();
  private m = new Matrix();
  private local = new Matrix();
  private s = new Vector3();
  private t = new Vector3();

  constructor(scene: Scene) {
    const r = rng(41);
    FLOCKS.forEach(([, , radius, , n], flock) => {
      for (let i = 0; i < n; i++)
        this.birds.push({ flock, phase: r() * 6.28, r: radius * (0.35 + r() * 0.75), h: r() * 5 - 2.5, speed: (5.5 + r() * 3) * (flock % 2 ? 1 : -1), size: 0.8 + r() * 0.4 });
    });

    const material = new PBRMaterial("gull", scene);
    material.albedoColor = new Color3(0.72, 0.74, 0.76);
    material.roughness = 0.8;
    material.metallic = 0;
    material.backFaceCulling = false;
    material.twoSidedLighting = true;

    const mesh = (name: string, positions: number[], indices: number[]) => {
      const out = new Mesh(name, scene);
      const data = new VertexData();
      data.positions = positions;
      data.indices = indices;
      const normals: number[] = [];
      VertexData.ComputeNormals(positions, indices, normals);
      data.normals = normals;
      data.applyToMesh(out);
      out.material = material;
      out.isPickable = false;
      out.alwaysSelectAsActiveMesh = true;
      return out;
    };
    // nose +z; wings hinge on the body axis
    const body = mesh(
      "gullBody",
      [0, 0, 0.32, 0.07, 0, 0.08, 0, 0.07, 0.06, -0.07, 0, 0.08, 0, -0.06, 0.06, 0, 0.01, -0.3, 0.09, 0.01, -0.38, -0.09, 0.01, -0.38],
      [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1, 5, 2, 1, 5, 3, 2, 5, 4, 3, 5, 1, 4, 5, 6, 7],
    );
    const wing = (side: number) =>
      mesh(
        `gullWing${side}`,
        [0, 0, 0.13, side * 0.38, 0, 0.1, side * 0.78, 0, -0.08, side * 0.36, 0, -0.07, 0, 0, -0.1],
        [0, 1, 3, 0, 3, 4, 1, 2, 3],
      );
    this.parts = [body, wing(-1), wing(1)];
    this.buffers = this.parts.map((p) => {
      const b = new Float32Array(this.birds.length * 16);
      p.thinInstanceSetBuffer("matrix", b, 16, false);
      return b;
    });
  }

  update(time: number, active: boolean) {
    for (const p of this.parts) p.setEnabled(active);
    if (!active) return;
    this.birds.forEach((b, i) => {
      const [cx, cz, , alt] = FLOCKS[b.flock];
      const a = b.phase + (time * b.speed) / b.r;
      const x = cx + Math.cos(a) * b.r, z = cz + Math.sin(a) * b.r * 0.8;
      const y = alt + b.h + Math.sin(time * 0.7 + b.phase * 3) * 1.4;
      const dir = Math.sign(b.speed);
      const yaw = Math.atan2(-Math.sin(a) * dir, Math.cos(a) * 0.8 * dir);
      Quaternion.RotationYawPitchRollToRef(yaw, 0, 0.28 * dir, this.q);
      Matrix.ComposeToRef(this.s.setAll(b.size * 1.15), this.q, this.t.set(x, y, z), this.m);
      this.m.copyToArray(this.buffers[0], i * 16);
      // bursts of flapping between glides
      const glide = Math.sin(time * 0.45 + b.phase * 5) > 0.2;
      const flap = glide ? 0.12 : Math.sin(time * 11 + b.phase * 7) * 0.65;
      for (const side of [-1, 1]) {
        Matrix.RotationZToRef(side * flap, this.local);
        this.local.multiplyToRef(this.m, this.local);
        this.local.copyToArray(this.buffers[side < 0 ? 1 : 2], i * 16);
      }
    });
    for (const p of this.parts) p.thinInstanceBufferUpdated("matrix");
  }
}
