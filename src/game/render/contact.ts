/** Soft ambient-occlusion blobs that ground vehicles and people, even where shadow maps are too coarse. */
import { Color3, Matrix, Mesh, MeshBuilder, Quaternion, Scene, StandardMaterial, Texture, Vector3 } from "@babylonjs/core";
import { canvasTex } from "./textures";
import { groundHeight } from "../world/layout";
import type { Car } from "../vehicles/traffic";

const CAP = 160;

export class ContactShadows {
  private mesh: Mesh;
  private buf = new Float32Array(CAP * 16);
  private m = new Matrix();
  private q = new Quaternion();
  private s = new Vector3();
  private t = new Vector3();
  private n = 0;

  constructor(scene: Scene) {
    const tex = canvasTex(scene, "contact_t", 128, 128, (c) => {
      c.clearRect(0, 0, 128, 128);
      // rounded rectangle core with a wide soft falloff
      c.shadowColor = "rgba(0,0,0,1)";
      c.shadowBlur = 22;
      c.shadowOffsetX = 200;
      c.fillStyle = "#000";
      c.beginPath();
      c.roundRect(-200 + 26, 22, 76, 84, 22);
      c.fill();
    }, true);
    tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    const mat = new StandardMaterial("contact", scene);
    mat.disableLighting = true;
    mat.diffuseColor = Color3.Black();
    mat.emissiveColor = Color3.Black();
    mat.opacityTexture = tex;
    mat.alpha = 0.55;
    mat.disableDepthWrite = true;
    mat.zOffset = -3;
    this.mesh = MeshBuilder.CreateGround("contactShadows", { width: 1, height: 1 }, scene);
    this.mesh.material = mat;
    this.mesh.isPickable = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.mesh.thinInstanceSetBuffer("matrix", this.buf, 16, false);
  }

  private put(x: number, y: number, z: number, yaw: number, w: number, l: number) {
    if (this.n >= CAP) return;
    Quaternion.RotationYawPitchRollToRef(yaw, 0, 0, this.q);
    Matrix.ComposeToRef(this.s.set(w, 1, l), this.q, this.t.set(x, y, z), this.m);
    this.m.copyToArray(this.buf, this.n++ * 16);
  }

  update(cam: Vector3, cars: Car[], peds: { active: boolean; x: number; z: number; fall: number; yaw: number }[], player: { x: number; z: number } | null) {
    this.n = 0;
    const near = (x: number, z: number, d: number) => (x - cam.x) ** 2 + (z - cam.z) ** 2 < d * d;
    for (const { v } of cars) {
      if (!v.visible || !near(v.x, v.z, 180)) continue;
      this.put(v.x, v.y + 0.085, v.z, v.yaw, v.spec.width * 1.45, v.spec.length * 1.3);
    }
    for (const p of peds) {
      if (!p.active || !near(p.x, p.z, 70)) continue;
      this.put(p.x, groundHeight(p.x, p.z) + 0.09, p.z, p.yaw, 0.95, p.fall > 0.5 ? 2 : 0.95);
    }
    if (player) this.put(player.x, groundHeight(player.x, player.z) + 0.09, player.z, 0, 0.95, 0.95);
    this.mesh.setEnabled(this.n > 0);
    this.mesh.thinInstanceCount = this.n;
    if (this.n) this.mesh.thinInstanceBufferUpdated("matrix");
  }
}
