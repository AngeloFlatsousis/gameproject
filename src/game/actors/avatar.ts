/** Player character: a Rocketbox adult driven by the shared motion-capture library. */
import { AbstractMesh } from "@babylonjs/core";
import type { Human, PeopleLibrary } from "./people";
import { damp } from "../util";

export class Avatar {
  meshes: AbstractMesh[] = [];
  private human: Human | null = null;
  private air = 0;

  constructor(private lib: PeopleLibrary) {}

  load() {
    if (!this.lib.ready) return;
    this.human = this.lib.create("player");
    this.meshes = this.human.meshes;
    for (const m of this.meshes) m.alwaysSelectAsActiveMesh = true;
  }

  setVisible(v: boolean) {
    this.human?.setVisible(v);
  }

  update(dt: number, x: number, y: number, z: number, yaw: number, speed: number, airborne: boolean, fall: number) {
    if (!this.human) return;
    this.air = damp(this.air, airborne ? 1 : 0, 12, dt);
    this.human.place(x, y, z, yaw, fall);
    this.human.animate(dt, speed, this.air);
  }
}
