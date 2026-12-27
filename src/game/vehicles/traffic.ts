/** Road-network traffic with signals, car following and turning; parked cars; police pursuit units. */
import { Color3, Constants, Mesh, Scene, StandardMaterial } from "@babylonjs/core";
import { BLOCK, Colliders, IMAX, IMIN, JMAX, JMIN, ROAD_HALF } from "../world/layout";
import { Builder } from "../world/builder";
import { Materials } from "../render/materials";
import { PAINTS, VType } from "./models";
import { Impact, Vehicle } from "./physics";
import { angleDiff, clamp, pick, rng } from "../util";

export type Mode = "traffic" | "parked" | "player" | "loose" | "police" | "mission";
export interface Car {
  v: Vehicle;
  mode: Mode;
  path: number[][];
  k: number;
  cruise: number;
  from: [number, number];
  to: [number, number];
  stopAt: number; // index in path where the stop line is
  idle: number;
  stuck: number;
  reverse: number;
}

const PHASE = 18;
/** 0 green, 1 yellow, 2 red */
export function signal(i: number, j: number, ns: boolean, t: number) {
  const p = (t + ((i * 5 + j * 3 + 40) % 7) * 2.5) % PHASE;
  const half = p < PHASE / 2;
  const local = p % (PHASE / 2);
  if (half !== ns) return 2;
  return local < 6.6 ? 0 : local < 8.2 ? 1 : 2;
}

const LANE = 2.9;
const valid = (i: number, j: number) => i >= IMIN && i <= IMAX && j >= JMIN && j <= JMAX;

export class Traffic {
  cars: Car[] = [];
  density = 18;
  private r = rng(4242);
  private lampMesh: Mesh;
  private lampColors: Float32Array;
  private lampInfo: [number, number, boolean, number][] = [];
  private lampTimer = 0;

  constructor(private scene: Scene, mats: Materials, private colliders: Colliders) {
    // traffic light poles at every intersection
    const b = new Builder();
    const head = new Builder();
    const m: number[] = [];
    for (let i = IMIN; i <= IMAX; i++)
      for (let j = JMIN; j <= JMAX; j++) {
        const x = i * BLOCK, z = j * BLOCK;
        // one signal per approach: [dirX, dirZ] is the travel direction it controls
        for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
          if (!valid(i - dx, j - dz)) continue;
          const rx = dz, rz = -dx;
          const px = x + dx * (ROAD_HALF + 0.8) + rx * (ROAD_HALF + 0.7);
          const pz = z + dz * (ROAD_HALF + 0.8) + rz * (ROAD_HALF + 0.7);
          b.cyl("darkmetal", px, 0, pz, 0.16, 0.12, 6.4, 8);
          b.tube("darkmetal", [[px, 6.1, pz], [px - rx * 5.6, 6.3, pz - rz * 5.6]], [0.08, 0.06], 6);
          const hx = px - rx * 5.4, hz = pz - rz * 5.4;
          b.box("darktrim", hx, 5.2, hz, 0.42, 1.2, 0.42);
          colliders.post(px, pz, 0.2);
          for (let c = 0; c < 3; c++) {
            m.push(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, hx - dx * 0.23, 6.12 - c * 0.37, hz - dz * 0.23, 1);
            this.lampInfo.push([i, j, dz !== 0, c]);
          }
        }
      }
    b.build(scene, "signals", (k) => mats.m[k]);
    head.box("l", 0, -0.12, 0, 0.24, 0.24, 0.24, undefined, 0, undefined, false);
    const lm = new StandardMaterial("signalLamp", scene);
    lm.disableLighting = true;
    lm.emissiveColor = Color3.White();
    lm.diffuseColor = Color3.Black();
    lm.alphaMode = Constants.ALPHA_COMBINE;
    this.lampMesh = Builder.mesh(scene, "signalLamps", head.geos.get("l")!, lm);
    this.lampMesh.removeVerticesData("color");
    this.lampColors = new Float32Array(this.lampInfo.length * 4);
    this.lampMesh.thinInstanceSetBuffer("matrix", new Float32Array(m), 16, true);
    this.lampMesh.thinInstanceSetBuffer("color", this.lampColors, 4, false);
    this.lampMesh.alwaysSelectAsActiveMesh = true;
  }

  private updateLamps(t: number) {
    const on = [[5, 0.15, 0.1], [5, 3, 0.1], [0.1, 4.5, 1.2]];
    this.lampInfo.forEach(([i, j, ns, c], n) => {
      const state = signal(i, j, ns, t); // 0 green
      const lit = (c === 0 && state === 2) || (c === 1 && state === 1) || (c === 2 && state === 0);
      const col = on[c];
      const k = lit ? 1 : 0.025;
      this.lampColors.set([col[0] * k, col[1] * k, col[2] * k, 1], n * 4);
    });
    this.lampMesh.thinInstanceBufferUpdated("color");
  }

  create(type: VType, color: Color3, x: number, z: number, yaw: number, mode: Mode) {
    const v = new Vehicle(type, color);
    v.place(x, z, yaw);
    const car: Car = { v, mode, path: [], k: 0, cruise: 10, from: [0, 0], to: [0, 0], stopAt: 0, idle: 0, stuck: 0, reverse: 0 };
    this.cars.push(car);
    return car;
  }

  remove(c: Car) {
    const i = this.cars.indexOf(c);
    if (i >= 0) this.cars.splice(i, 1);
  }

  private lanePoint(node: [number, number], d: number[], along: number) {
    return [node[0] * BLOCK + d[0] * along + d[1] * LANE, node[1] * BLOCK + d[1] * along - d[0] * LANE];
  }

  /** Build the polyline for the current segment plus the turn into the next one. */
  private route(c: Car, startIndex = true) {
    const [ai, aj] = c.from, [bi, bj] = c.to;
    const d = [Math.sign(bi - ai), Math.sign(bj - aj)];
    const options = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([x, z]) => !(x === -d[0] && z === -d[1]) && valid(bi + x, bj + z));
    const straight = options.find(([x, z]) => x === d[0] && z === d[1]);
    const nd = straight && this.r() < 0.6 ? straight : options.length ? pick(this.r, options) : [-d[0], -d[1]];
    const s = startIndex ? this.lanePoint(c.from, d, ROAD_HALF) : [c.v.x, c.v.z];
    const e = this.lanePoint(c.to, d, -ROAD_HALF - 0.8);
    const n = this.lanePoint(c.to, nd, ROAD_HALF);
    // control point of the turn: where the two lane lines meet
    const ctrl = d[0] === nd[0] && d[1] === nd[1] ? [(e[0] + n[0]) / 2, (e[1] + n[1]) / 2] : d[0] !== 0 ? [n[0], e[1]] : [e[0], n[1]];
    const path = [s, e];
    for (let i = 1; i <= 8; i++) {
      const t = i / 8, u = 1 - t;
      path.push([u * u * e[0] + 2 * u * t * ctrl[0] + t * t * n[0], u * u * e[1] + 2 * u * t * ctrl[1] + t * t * n[1]]);
    }
    c.path = path;
    c.k = 1;
    c.stopAt = 1;
    return [bi, bj, bi + nd[0], bj + nd[1]];
  }

  private nextNodes = new WeakMap<Car, number[]>();

  spawnTraffic(px: number, pz: number, minDist: number) {
    for (let tries = 0; tries < 12; tries++) {
      const i = Math.round(px / BLOCK) + Math.floor(this.r() * 7) - 3;
      const j = Math.round(pz / BLOCK) + Math.floor(this.r() * 7) - 3;
      const d = pick(this.r, [[1, 0], [-1, 0], [0, 1], [0, -1]]);
      if (!valid(i, j) || !valid(i + d[0], j + d[1])) continue;
      const along = 14 + this.r() * 60;
      const [x, z] = this.lanePoint([i, j], d, along);
      const dist = Math.hypot(x - px, z - pz);
      if (dist < minDist || dist > 280) continue;
      if (this.cars.some((c) => Math.hypot(c.v.x - x, c.v.z - z) < 12)) continue;
      const type = pick<VType>(this.r, ["sedan", "sedan", "sedan", "suv", "suv", "pickup", "sports", "moto"]);
      const car = this.create(type, type === "sedan" && this.r() < 0.18 ? Color3.FromHexString("#f2b705").toLinearSpace() : pick(this.r, PAINTS), x, z, Math.atan2(d[0], d[1]), "traffic");
      car.from = [i, j];
      car.to = [i + d[0], j + d[1]];
      car.cruise = 9 + this.r() * 5;
      this.nextNodes.set(car, this.route(car, false));
      return car;
    }
    return null;
  }

  spawnParked(px: number, pz: number) {
    const spots: [number, number, number, VType, number][] = [
      // x, z, yaw, type, paint
      [283.9, 8, 0, "sedan", 4], [283.9, 66, 0, "sports", 5], [283.9, -40, 0, "suv", 1], [353.8, 20, Math.PI, "moto", 0],
      [-96, 40, Math.PI, "pickup", 6], [96.5, 130, 0, "sports", 7], [6.5, -60, 0, "sedan", 2], [186, -130, 0, "suv", 3], [-366, -340, 0, "pickup", 9],
      [283.9, -300, 0, "moto", 3], [96.5, -20, 0, "suv", 8], [-186, 60, 0, "sedan", 10], [30, -77, -Math.PI / 2, "police", 1],
    ];
    for (const [x, z, yaw, type, paint] of spots) {
      if (Math.hypot(x - px, z - pz) > 1200) continue;
      this.create(type, PAINTS[paint], x, z, yaw, "parked");
    }
  }

  /** Obstacle distance straight ahead of a car. */
  private gap(c: Car, others: { x: number; z: number; r: number }[]) {
    const fx = Math.sin(c.v.yaw), fz = Math.cos(c.v.yaw);
    let best = 99;
    const test = (x: number, z: number, r: number) => {
      const dx = x - c.v.x, dz = z - c.v.z;
      const f = dx * fx + dz * fz;
      if (f < 0.5 || f > 22) return;
      if (Math.abs(dx * fz - dz * fx) > 1.2 + r) return;
      best = Math.min(best, f - c.v.spec.length / 2 - r);
    };
    for (const o of this.cars)
      if (o !== c) {
        // ignore oncoming traffic to avoid deadlocks while turning
        if (o.mode === "traffic" && Math.cos(o.v.yaw - c.v.yaw) < -0.5) continue;
        test(o.v.x, o.v.z, o.v.spec.length * 0.42);
      }
    for (const o of others) test(o.x, o.z, o.r);
    return best;
  }

  private drive(c: Car, dt: number, t: number, others: { x: number; z: number; r: number }[]) {
    const v = c.v;
    let target = c.cruise;
    const tgt = c.path[c.k];
    if (!tgt) return;
    let dx = tgt[0] - v.x, dz = tgt[1] - v.z;
    let dist = Math.hypot(dx, dz);
    if (c.k === c.stopAt) {
      const d = [Math.sign(c.to[0] - c.from[0]), Math.sign(c.to[1] - c.from[1])];
      const st = signal(c.to[0], c.to[1], d[1] !== 0, t);
      if (st === 2 || (st === 1 && dist > 8)) target = Math.min(target, Math.max(0, (dist - 0.8) * 0.8));
    } else if (c.k > 1) target = Math.min(target, 7);
    const gap = this.gap(c, others);
    if (gap < 14) target = Math.min(target, Math.max(0, (gap - 2) * 0.9));
    // give up waiting behind a permanent blockage
    c.idle = target < 0.3 && gap < 5 ? c.idle + dt : 0;
    if (c.idle > 7) target = 3;
    const prev = v.speed;
    v.speed += clamp(target - v.speed, -12 * dt, 3.2 * dt);
    v.braking = v.speed < prev - 0.01 || v.speed < 0.3;
    let move = v.speed * dt;
    while (move > 0 && c.k < c.path.length) {
      dx = c.path[c.k][0] - v.x;
      dz = c.path[c.k][1] - v.z;
      dist = Math.hypot(dx, dz);
      if (dist <= move) {
        if (c.k === c.stopAt && target < 0.3) break;
        v.x = c.path[c.k][0];
        v.z = c.path[c.k][1];
        move -= dist;
        c.k++;
      } else {
        v.x += (dx / dist) * move;
        v.z += (dz / dist) * move;
        move = 0;
      }
    }
    const next = c.path[Math.min(c.k, c.path.length - 1)];
    const nx = next[0] - v.x, nz = next[1] - v.z;
    if (nx * nx + nz * nz > 0.04) {
      const turn = angleDiff(v.yaw, Math.atan2(nx, nz));
      v.yaw += clamp(turn, -3 * dt, 3 * dt);
      v.steer = clamp(turn * 1.4, -0.5, 0.5);
      v.roll += (clamp(turn * v.speed * 0.012, -0.05, 0.05) - v.roll) * Math.min(1, dt * 5);
    }
    v.indicator = 0;
    if (c.k >= c.stopAt) {
      const end = c.path[c.path.length - 1], a = c.path[c.stopAt];
      const turn = angleDiff(Math.atan2(a[0] - c.path[0][0], a[1] - c.path[0][1]), Math.atan2(end[0] - c.path[8][0], end[1] - c.path[8][1]));
      if (Math.abs(turn) > 0.6) v.indicator = turn > 0 ? 1 : -1;
    }
    v.vx = Math.sin(v.yaw) * v.speed;
    v.vz = Math.cos(v.yaw) * v.speed;
    v.spin += (v.speed / v.spec.wheelR) * dt;
    if (c.k >= c.path.length) {
      const n = this.nextNodes.get(c)!;
      c.from = [n[0], n[1]];
      c.to = [n[2], n[3]];
      this.nextNodes.set(c, this.route(c, false));
    }
  }

  private chase(c: Car, dt: number, px: number, pz: number, wet: number) {
    const v = c.v;
    let tx = px, tz = pz;
    const dist = Math.hypot(px - v.x, pz - v.z);
    const dirx = (px - v.x) / (dist || 1), dirz = (pz - v.z) / (dist || 1);
    const sight = this.colliders.raycast(v.x, 1.5, v.z, dirx, 0, dirz, Math.min(dist, 120)) >= Math.min(dist, 120) - 0.5;
    if (!sight || dist > 110) {
      // follow the street grid toward the suspect
      const onX = Math.abs(v.x - Math.round(v.x / BLOCK) * BLOCK) < ROAD_HALF + 2;
      const onZ = Math.abs(v.z - Math.round(v.z / BLOCK) * BLOCK) < ROAD_HALF + 2;
      const ex = px - v.x, ez = pz - v.z;
      if (onX && onZ) {
        if (Math.abs(ex) > Math.abs(ez)) {
          tx = v.x + Math.sign(ex) * 30;
          tz = Math.round(v.z / BLOCK) * BLOCK;
        } else {
          tz = v.z + Math.sign(ez) * 30;
          tx = Math.round(v.x / BLOCK) * BLOCK;
        }
      } else if (onX) {
        tx = Math.round(v.x / BLOCK) * BLOCK;
        tz = Math.round((v.z + Math.sign(ez || 1) * 48) / BLOCK) * BLOCK;
      } else if (onZ) {
        tz = Math.round(v.z / BLOCK) * BLOCK;
        tx = Math.round((v.x + Math.sign(ex || 1) * 48) / BLOCK) * BLOCK;
      } else {
        tx = Math.round(v.x / BLOCK) * BLOCK;
        tz = v.z;
      }
    }
    const turn = angleDiff(v.yaw, Math.atan2(tx - v.x, tz - v.z));
    let throttle = Math.abs(turn) > 1 && v.speed > 9 ? 0 : 1;
    let brake = Math.abs(turn) > 0.7 && v.speed > 16 ? 1 : 0;
    let steer = clamp(turn * 1.8, -1, 1);
    if (dist < 8 && v.speed > 3) {
      throttle = 0;
      brake = 0.7;
    }
    c.stuck = Math.abs(v.speed) < 1.2 && dist > 9 ? c.stuck + dt : 0;
    if (c.stuck > 1.6) {
      c.reverse = 1.3;
      c.stuck = 0;
    }
    if (c.reverse > 0) {
      c.reverse -= dt;
      throttle = 0;
      brake = 1;
      steer = -steer;
    }
    v.lights = true;
    v.siren = true;
    v.step(dt, { throttle, brake, steer, handbrake: false }, wet);
    return v.collideWorld(this.colliders);
  }

  update(dt: number, t: number, px: number, pz: number, night: number, wet: number, others: { x: number; z: number; r: number }[], onImpact: (c: Car, i: Impact) => void) {
    this.lampTimer -= dt;
    if (this.lampTimer <= 0) {
      this.lampTimer = 0.4;
      this.updateLamps(t);
    }
    let moving = 0;
    for (let n = this.cars.length - 1; n >= 0; n--) {
      const c = this.cars[n];
      const dist = Math.hypot(c.v.x - px, c.v.z - pz);
      if (c.mode === "traffic") {
        moving++;
        if (dist > 320 || (moving > this.density && dist > 90)) {
          this.cars.splice(n, 1);
          continue;
        }
        c.v.lights = night > 0.35;
        // distant cars are simulated at a lower rate
        if (dist > 160 && (n + Math.floor(t * 30)) % 3) continue;
        this.drive(c, dist > 160 ? dt * 3 : dt, t, others);
      } else if (c.mode === "loose") {
        c.v.indicator = 2;
        c.v.step(dt, { throttle: 0, brake: 0, steer: 0, handbrake: Math.abs(c.v.speed) < 6 }, wet);
        const hit = c.v.collideWorld(this.colliders);
        if (hit) onImpact(c, hit);
        c.idle += dt;
        if (c.idle > 14 && dist > 70) this.cars.splice(n, 1);
      } else if (c.mode === "police") {
        const hit = this.chase(c, dt, px, pz, wet);
        if (hit) onImpact(c, hit);
      }
    }
    if (moving < this.density) this.spawnTraffic(px, pz, t < 2 ? 25 : 90);
    // car to car contacts
    for (let i = 0; i < this.cars.length; i++)
      for (let j = i + 1; j < this.cars.length; j++) {
        const a = this.cars[i], b = this.cars[j];
        if (a.mode === "traffic" && b.mode === "traffic") continue;
        const hit = Vehicle.collide(a.v, b.v);
        if (!hit) continue;
        for (const c of [a, b])
          if (c.mode === "traffic" || (c.mode === "parked" && hit.speed > 1)) {
            if (hit.speed > 2.5 || c.mode === "parked") {
              c.mode = "loose";
              c.idle = 0;
            }
          }
        const primary = a.mode === "player" ? a : b.mode === "player" ? b : null;
        if (primary) onImpact(primary === a ? b : a, hit);
      }
    void this.scene;
  }
}
