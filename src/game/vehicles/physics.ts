/** Four-contact vehicle dynamics: tyre slip with friction limits, weight transfer, suspension body motion. */
import { Color3 } from "@babylonjs/core";
import { Colliders, groundHeight } from "../world/layout";
import { clamp, damp } from "../util";
import { SPECS, VehicleVisual, VType } from "./models";

export interface Controls {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
}

export interface Impact {
  speed: number;
  x: number;
  y: number;
  z: number;
}

export class Vehicle implements VehicleVisual {
  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  pitch = 0;
  roll = 0;
  steer = 0;
  spin = 0;
  braking = false;
  lights = false;
  indicator = 0;
  siren = false;
  visible = true;
  vx = 0;
  vz = 0;
  vy = 0;
  yawRate = 0;
  health = 100;
  engineOn = true;
  /** longitudinal speed, m/s */
  speed = 0;
  slip = 0;
  gear = 1;
  rpm = 0.2;
  private pitchV = 0;
  private rollV = 0;

  constructor(public type: VType, public color: Color3) {}

  get spec() {
    return SPECS[this.type];
  }
  /** distance from the centre line to the door-side standing spot */
  width_() {
    return this.spec.width / 2 + 0.7;
  }
  get radius() {
    return this.type === "moto" ? 0.45 : this.spec.width / 2 + 0.02;
  }

  place(x: number, z: number, yaw: number) {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.y = groundHeight(x, z);
    this.vx = this.vz = this.vy = this.yawRate = this.speed = 0;
    this.pitch = this.roll = this.pitchV = this.rollV = 0;
  }

  step(dt: number, c: Controls, wet: number) {
    const s = this.spec;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const rx = fz, rz = -fx;
    let vf = this.vx * fx + this.vz * fz;
    let vl = this.vx * rx + this.vz * rz;
    const grounded = this.y <= groundHeight(this.x, this.z) + 0.05;
    const offRoad = this.x > 370 ? 0.62 : 1;
    const mu = s.grip * 9.81 * (1 - wet * 0.28) * offRoad;
    const maxSteer = 0.62 / (1 + Math.pow(Math.abs(vf) / 17, 1.35)) + 0.035;
    this.steer = damp(this.steer, c.steer * maxSteer, c.steer ? 7 : 11, dt);

    // automatic gearbox, reverse engages when braking from rest
    const alive = this.engineOn && this.health > 0;
    let drive = 0, brake = 0;
    if (c.throttle > 0) {
      if (vf < -1) brake = c.throttle;
      else drive = c.throttle;
    }
    if (c.brake > 0) {
      if (vf > 1) brake = c.brake;
      else drive = -c.brake * 0.55;
    }
    this.braking = brake > 0 || c.handbrake;
    const ratio = clamp(Math.abs(vf) / s.top, 0, 1);
    const power = alive ? s.engine * (1 - Math.pow(ratio, 2.2)) * (this.health < 35 ? 0.6 : 1) : 0;
    let ax = drive * power * (drive < 0 && vf < -9 ? 0 : 1);
    ax = clamp(ax, -mu * 0.85, mu * 0.85);
    if (brake) ax -= Math.sign(vf) * Math.min(Math.abs(vf) / dt, brake * mu * 0.95);
    ax -= vf * 0.012 + vf * Math.abs(vf) * 0.0009 + (offRoad < 1 ? vf * 0.25 : 0);
    if (c.handbrake) ax -= Math.sign(vf) * Math.min(Math.abs(vf) / dt, 3.5);

    const L = s.a + s.b;
    // axle loads shift with acceleration
    const transfer = clamp((ax * 0.5) / (L * 9.81), -0.18, 0.18);
    const loadF = s.b / L - transfer, loadR = s.a / L + transfer;
    const vAbs = Math.max(Math.abs(vf), 4);
    const dir = vf >= -0.5 ? 1 : -1;
    const slipF = Math.atan2(vl + this.yawRate * s.a, vAbs) - this.steer * dir;
    const slipR = Math.atan2(vl - this.yawRate * s.b, vAbs);
    const stiff = 11;
    const gripR = c.handbrake ? 0.38 : 1 - (drive > 0.5 && this.type === "sports" && Math.abs(vf) < 18 ? 0.14 : 0);
    const curve = (slip: number, lim: number) => {
      const v = -slip * stiff * mu;
      return clamp(v, -lim, lim) * (Math.abs(slip) > 0.3 ? 0.9 : 1);
    };
    const ayF = curve(slipF, mu * loadF * 1.02) * (c.handbrake ? 0.9 : 1);
    const ayR = curve(slipR, mu * loadR * 1.1 * gripR);
    let ay = 0;
    if (grounded) {
      ay = ayF * Math.cos(this.steer) + ayR;
      const k = s.a * s.b * 1.05; // yaw inertia per unit mass
      this.yawRate += ((ayF * Math.cos(this.steer) * s.a - ayR * s.b) / k) * dt;
      vf += ax * dt;
      vl += ay * dt;
      // at walking pace use pure rolling kinematics
      const low = clamp(1 - (Math.abs(vf) - 1) / 4, 0, 1);
      if (low > 0) {
        const kin = (vf * Math.tan(this.steer)) / L;
        this.yawRate += (kin - this.yawRate) * low;
        vl *= 1 - low * Math.min(1, dt * 14);
      }
      if (!drive && Math.abs(vf) < 0.35) vf *= 0.85;
    }
    this.yawRate *= Math.exp(-dt * (c.handbrake ? 0.5 : 1.1));
    this.yaw += this.yawRate * dt;
    const nfx = Math.sin(this.yaw), nfz = Math.cos(this.yaw);
    // keep world velocity continuous while the body rotates
    this.vx = fx * vf + rx * vl;
    this.vz = fz * vf + rz * vl;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.speed = this.vx * nfx + this.vz * nfz;
    this.slip = grounded ? Math.max(Math.abs(slipR) * (Math.abs(vf) > 5 ? 1 : 0), drive > 0.8 && Math.abs(vf) < 7 && this.type === "sports" ? 0.3 : 0, c.handbrake && Math.abs(vf) > 6 ? 0.35 : 0) : 0;

    // vertical: follow the ground with a little air time on drops
    const g = groundHeight(this.x, this.z);
    this.vy -= 9.81 * dt;
    this.y += this.vy * dt;
    if (this.y <= g) {
      if (this.vy < -3) this.pitchV -= this.vy * 0.02;
      this.y = g;
      this.vy = Math.max(0, this.vy);
    }
    // sprung mass
    const slope = (groundHeight(this.x + nfx, this.z + nfz) - groundHeight(this.x - nfx, this.z - nfz)) / 2;
    const tp = clamp(-ax * 0.0055, -0.055, 0.055) - Math.atan(slope);
    const tr = clamp(ay * (this.type === "sports" ? 0.0038 : 0.0062), -0.09, 0.09);
    this.pitchV += ((tp - this.pitch) * 90 - this.pitchV * 11) * dt;
    this.rollV += ((tr - this.roll) * 75 - this.rollV * 10) * dt;
    this.pitch += this.pitchV * dt;
    this.roll += this.rollV * dt;
    this.spin += (this.speed / s.wheelR) * dt * (c.handbrake ? 0.1 : 1);

    const abs = Math.abs(this.speed);
    const bands = [0, 12, 22, 33, 45, 60, 100];
    let gear = 1;
    while (gear < 6 && abs > bands[gear]) gear++;
    this.gear = this.speed < -0.5 ? -1 : abs < 0.3 && !drive ? 0 : gear;
    const target = clamp(0.18 + ((abs - bands[gear - 1]) / (bands[gear] - bands[gear - 1])) * 0.75 + Math.max(0, drive) * 0.08, 0.15, 1);
    this.rpm = damp(this.rpm, target, 9, dt);
  }

  /** Three circles along the body against static geometry. */
  collideWorld(col: Colliders): Impact | null {
    const s = this.spec;
    const r = this.radius;
    let best: Impact | null = null;
    const off = s.length / 2 - r;
    for (const k of [off, 0, -off]) {
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      const p = { x: this.x + fx * k, z: this.z + fz * k };
      const hit = col.resolve(p, r, this.y + 0.3);
      if (!hit) continue;
      this.x += hit.nx * hit.depth;
      this.z += hit.nz * hit.depth;
      const vn = this.vx * hit.nx + this.vz * hit.nz;
      if (vn < 0) {
        this.vx -= hit.nx * vn * 1.25;
        this.vz -= hit.nz * vn * 1.25;
        // scrape friction and induced spin
        this.vx *= 0.985;
        this.vz *= 0.985;
        const lx = hit.x - this.x, lz = hit.z - this.z;
        this.yawRate += clamp((lz * hit.nx - lx * hit.nz) * -vn * 0.07, -1.5, 1.5);
        if (!best || -vn > best.speed) best = { speed: -vn, x: hit.x, y: this.y + 0.6, z: hit.z };
      }
    }
    return best;
  }

  static collide(a: Vehicle, b: Vehicle): Impact | null {
    const dx0 = b.x - a.x, dz0 = b.z - a.z;
    if (dx0 * dx0 + dz0 * dz0 > 40) return null;
    let best: Impact | null = null;
    const offs = (v: Vehicle) => {
      const o = v.spec.length / 2 - v.radius;
      return [o, 0, -o];
    };
    for (const i of offs(a))
      for (const j of offs(b)) {
        const ax = a.x + Math.sin(a.yaw) * i, az = a.z + Math.cos(a.yaw) * i;
        const bx = b.x + Math.sin(b.yaw) * j, bz = b.z + Math.cos(b.yaw) * j;
        const dx = bx - ax, dz = bz - az;
        const d = Math.hypot(dx, dz);
        const min = a.radius + b.radius;
        if (d >= min || d < 1e-4) continue;
        const nx = dx / d, nz = dz / d, pen = min - d;
        const ia = b.spec.mass / (a.spec.mass + b.spec.mass), ib = 1 - ia;
        a.x -= nx * pen * ia;
        a.z -= nz * pen * ia;
        b.x += nx * pen * ib;
        b.z += nz * pen * ib;
        const rel = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
        if (rel < 0) {
          const imp = -rel * 1.2;
          a.vx -= nx * imp * ia;
          a.vz -= nz * imp * ia;
          b.vx += nx * imp * ib;
          b.vz += nz * imp * ib;
          a.yawRate += (j - i) * 0.02 * -rel * ia * (nx * Math.cos(a.yaw) - nz * Math.sin(a.yaw));
          b.yawRate += (i - j) * 0.02 * -rel * ib * (nx * Math.cos(b.yaw) - nz * Math.sin(b.yaw));
          if (!best || -rel > best.speed) best = { speed: -rel, x: ax + nx * a.radius, y: a.y + 0.7, z: az + nz * a.radius };
        }
      }
    return best;
  }
}
