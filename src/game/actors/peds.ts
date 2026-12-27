/** Pedestrians walk the sidewalk loops, cross at corners with the signals, flee danger and can be knocked down. */
import { Scene } from "@babylonjs/core";
import { Crowd, Pose, randomLook } from "./humanoid";
import { PeopleCrowd, PeopleLibrary } from "./people";
import { BLOCK, districtOf, IMAX, IMIN, JMAX, JMIN, ROAD_HALF } from "../world/layout";
import { signal } from "../vehicles/traffic";
import { angleDiff, clamp, rng } from "../util";
import type { Vehicle } from "../vehicles/physics";

interface Ped extends Pose {
  active: boolean;
  i: number;
  j: number;
  corner: number;
  dir: number;
  speed: number;
  state: "walk" | "wait" | "cross" | "flee" | "down" | "static";
  timer: number;
  cross: [number, number, number] | null; // destination block and corner
  vx: number;
  vz: number;
}

const INSET = 2.7;
function cornerPos(i: number, j: number, c: number): [number, number] {
  const x0 = i * BLOCK + ROAD_HALF + INSET, x1 = (i + 1) * BLOCK - ROAD_HALF - INSET;
  const z0 = j * BLOCK + ROAD_HALF + INSET, z1 = (j + 1) * BLOCK - ROAD_HALF - INSET;
  return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]][c] as [number, number];
}
const walkable = (i: number, j: number) => i >= IMIN && i < IMAX && j >= JMIN && j < JMAX && !["canal", "marina", "industrial"].includes(districtOf(i, j));

export class Pedestrians {
  crowd: Crowd | PeopleCrowd;
  list: Ped[] = [];
  density = 40;
  private r = rng(91);
  private frame = 0;

  constructor(scene: Scene, people: PeopleLibrary, public capacity = 64) {
    this.crowd = people.ready ? new PeopleCrowd(people) : new Crowd(scene, capacity, "peds");
    for (let n = 0; n < capacity; n++) {
      this.list.push({ active: false, x: 0, y: 0, z: 0, yaw: 0, phase: 0, gait: 1, fall: 0, sit: 0, i: 0, j: 0, corner: 0, dir: 1, speed: 1.4, state: "walk", timer: 0, cross: null, vx: 0, vz: 0 });
      this.crowd.hide(n);
    }
  }

  /** Stationary named character (mission contacts). */
  addStatic(x: number, z: number, yaw: number, shirt: string) {
    const n = this.capacity - 1;
    const p = this.list[n];
    Object.assign(p, { active: true, state: "static", x, z, yaw, gait: 0 });
    this.crowd.setLook(n, { skin: "#8d5a3b", shirt, pants: "#e8e4da", shoes: "#7a5236", hair: "#14100d", height: 1.04, build: 1.08, shorts: false, longHair: false });
  }

  private spawn(n: number, px: number, pz: number, near: boolean) {
    for (let t = 0; t < 8; t++) {
      const i = Math.floor(px / BLOCK) + Math.floor(this.r() * 5) - 2;
      const j = Math.floor(pz / BLOCK) + Math.floor(this.r() * 5) - 2;
      if (!walkable(i, j)) continue;
      const corner = Math.floor(this.r() * 4), dir = this.r() < 0.5 ? 1 : -1;
      const a = cornerPos(i, j, corner), b = cornerPos(i, j, (corner + dir + 4) % 4);
      const f = this.r();
      const x = a[0] + (b[0] - a[0]) * f + (this.r() - 0.5) * 1.2, z = a[1] + (b[1] - a[1]) * f + (this.r() - 0.5) * 1.2;
      const d = Math.hypot(x - px, z - pz);
      if (d > 150 || d < (near ? 6 : 55)) continue;
      const p = this.list[n];
      Object.assign(p, { active: true, x, y: 0, z, i, j, corner: (corner + dir + 4) % 4, dir, speed: 1.1 + this.r() * 0.6, state: "walk", timer: 0, fall: 0, phase: this.r() * 6, cross: null, sit: 0 });
      this.crowd.setLook(n, randomLook(this.r));
      return;
    }
  }

  /** Returns true when a vehicle strikes someone. */
  update(dt: number, t: number, px: number, pz: number, vehicles: Vehicle[], onHit: (x: number, z: number, speed: number, v: Vehicle) => void) {
    this.frame++;
    let active = 0;
    for (let n = 0; n < this.capacity; n++) {
      const p = this.list[n];
      if (!p.active) continue;
      if (p.state !== "static") {
        active++;
        if (Math.hypot(p.x - px, p.z - pz) > 170 || (active > this.density && Math.hypot(p.x - px, p.z - pz) > 60)) {
          p.active = false;
          this.crowd.hide(n);
          continue;
        }
      }
    }
    for (let n = 0; n < this.capacity - 1 && active < this.density; n++)
      if (!this.list[n].active) {
        this.spawn(n, px, pz, t < 3);
        active++;
      }

    for (let n = 0; n < this.capacity; n++) {
      const p = this.list[n];
      if (!p.active) continue;
      const dist = Math.hypot(p.x - px, p.z - pz);
      // vehicle reactions
      if (dist < 90)
        for (const v of vehicles) {
          const dx = p.x - v.x, dz = p.z - v.z;
          const d2 = dx * dx + dz * dz;
          if (d2 > 225) continue;
          const spd = Math.hypot(v.vx, v.vz);
          const lf = dx * Math.sin(v.yaw) + dz * Math.cos(v.yaw), lr = dx * Math.cos(v.yaw) - dz * Math.sin(v.yaw);
          if (Math.abs(lf) < v.spec.length / 2 + 0.25 && Math.abs(lr) < v.spec.width / 2 + 0.25) {
            if (spd > 3 && p.state !== "down") {
              p.state = "down";
              p.timer = 0;
              p.vx = v.vx * 0.7;
              p.vz = v.vz * 0.7;
              p.yaw = Math.atan2(-v.vx, -v.vz);
              onHit(p.x, p.z, spd, v);
            } else if (p.state !== "down") {
              p.x += (lr >= 0 ? 1 : -1) * Math.cos(v.yaw) * dt * 2;
              p.z -= (lr >= 0 ? 1 : -1) * Math.sin(v.yaw) * dt * 2;
            }
          } else if (spd > 9 && d2 < 110 && p.state !== "down" && p.state !== "static" && lf > 0) {
            p.state = "flee";
            p.timer = 3;
            const side = lr >= 0 ? 1 : -1;
            p.vx = Math.cos(v.yaw) * side;
            p.vz = -Math.sin(v.yaw) * side;
          }
        }

      switch (p.state) {
        case "down":
          p.timer += dt;
          p.fall = Math.min(1, p.fall + dt * 3.5);
          p.x += p.vx * dt;
          p.z += p.vz * dt;
          p.vx *= Math.exp(-dt * 3);
          p.vz *= Math.exp(-dt * 3);
          p.gait = 0;
          if (p.timer > 7) {
            p.fall = Math.max(0, p.fall - dt * 5);
            if (p.timer > 7.6) {
              p.fall = 0;
              p.state = "flee";
              p.timer = 3;
              p.vx = Math.sin(p.yaw);
              p.vz = Math.cos(p.yaw);
            }
          }
          break;
        case "flee": {
          p.timer -= dt;
          p.yaw += angleDiff(p.yaw, Math.atan2(p.vx, p.vz)) * Math.min(1, dt * 10);
          p.x += p.vx * 4.6 * dt;
          p.z += p.vz * 4.6 * dt;
          p.gait = 2;
          if (p.timer <= 0) p.state = "walk";
          break;
        }
        case "static":
          p.phase += dt * 1.5;
          p.gait = 0;
          if (dist < 8) p.yaw += angleDiff(p.yaw, Math.atan2(px - p.x, pz - p.z)) * Math.min(1, dt * 4);
          break;
        default: {
          const tgt = p.cross ? cornerPos(p.cross[0], p.cross[1], p.cross[2]) : cornerPos(p.i, p.j, p.corner);
          if (p.state === "wait") {
            p.gait = 0;
            p.timer += dt;
            // cross on the parallel green
            const ns = Math.abs(tgt[1] - p.z) > Math.abs(tgt[0] - p.x);
            const gi = Math.round((p.x + tgt[0]) / 2 / BLOCK), gj = Math.round((p.z + tgt[1]) / 2 / BLOCK);
            const ii = ns ? Math.round(p.x / BLOCK) : gi, jj = ns ? gj : Math.round(p.z / BLOCK);
            if (signal(ii, jj, ns, t) === 0 || p.timer > 20) p.state = "cross";
            break;
          }
          const dx = tgt[0] - p.x, dz = tgt[1] - p.z;
          const d = Math.hypot(dx, dz);
          if (d < 0.8) {
            if (p.cross) {
              [p.i, p.j, p.corner] = p.cross;
              p.cross = null;
              p.state = "walk";
            } else if (this.r() < 0.35) {
              // pick the mirrored corner across one of the streets
              const c = p.corner;
              const ox = c === 0 || c === 3 ? -1 : 1, oz = c < 2 ? -1 : 1;
              const alongX = this.r() < 0.5;
              const ni = p.i + (alongX ? ox : 0), nj = p.j + (alongX ? 0 : oz);
              if (walkable(ni, nj)) {
                p.cross = [ni, nj, alongX ? [1, 0, 3, 2][c] : [3, 2, 1, 0][c]];
                p.state = "wait";
                p.timer = 0;
              } else p.corner = (p.corner + p.dir + 4) % 4;
            } else p.corner = (p.corner + p.dir + 4) % 4;
          } else {
            const spd = p.state === "cross" ? p.speed * 1.25 : p.speed;
            p.yaw += angleDiff(p.yaw, Math.atan2(dx, dz)) * Math.min(1, dt * 7);
            p.x += (dx / d) * spd * dt;
            p.z += (dz / d) * spd * dt;
            p.gait = clamp(spd / 1.4, 0, 1.1);
          }
        }
      }
      if (p.state !== "down" && p.state !== "static") p.phase += dt * (p.gait > 1.5 ? 10 : 3.2 + p.speed * 1.15);
      // LOD: distant people animate at a third of the rate
      if (dist < 45 || (n + this.frame) % (dist < 100 ? 2 : 4) === 0) this.crowd.pose(n, p);
    }
    this.crowd.commit();
  }

  scare(x: number, z: number, radius: number) {
    for (const p of this.list) {
      if (!p.active || p.state === "down" || p.state === "static") continue;
      const dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz);
      if (d < radius) {
        p.state = "flee";
        p.timer = 4;
        p.vx = dx / (d || 1);
        p.vz = dz / (d || 1);
      }
    }
  }
}
