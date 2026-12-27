/** Weather and effect particles. GPU systems for dense effects, small CPU systems for bursts. */
import {
  BoxParticleEmitter, Color4, GPUParticleSystem, IParticleSystem, ParticleSystem, Scene, Texture, Vector3,
} from "@babylonjs/core";
import { canvasTex } from "./textures";

export class Particles {
  rain: IParticleSystem;
  splash: IParticleSystem;
  spray: IParticleSystem;
  motes: IParticleSystem;
  private smoke: ParticleSystem;
  private sparks: ParticleSystem;
  private dust: ParticleSystem;
  private fire: ParticleSystem;
  private rainE = new Vector3();
  private splashE = new Vector3();
  private sprayE = new Vector3();
  private moteE = new Vector3();
  private quality = 2;
  gpu: boolean;

  constructor(private scene: Scene) {
    const streak = canvasTex(scene, "streak", 16, 128, (c) => {
      c.clearRect(0, 0, 16, 128);
      const g = c.createLinearGradient(0, 0, 0, 128);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.5, "rgba(255,255,255,0.9)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = g;
      c.fillRect(7, 0, 2, 128);
    }, true);
    const puff = canvasTex(scene, "puff", 64, 64, (c) => {
      c.clearRect(0, 0, 64, 64);
      const g = c.createRadialGradient(32, 32, 2, 32, 32, 30);
      g.addColorStop(0, "rgba(255,255,255,0.75)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, 64, 64);
    }, true);
    const ring = canvasTex(scene, "ring", 64, 64, (c) => {
      c.clearRect(0, 0, 64, 64);
      c.strokeStyle = "rgba(255,255,255,0.9)";
      c.lineWidth = 3;
      c.beginPath();
      c.ellipse(32, 40, 22, 9, 0, 0, Math.PI * 2);
      c.stroke();
      c.fillRect(31, 22, 2, 12);
    }, true);

    this.gpu = GPUParticleSystem.IsSupported;
    const gpu = (name: string, cap: number, tex: Texture): IParticleSystem => {
      let s: IParticleSystem;
      try {
        s = this.gpu ? new GPUParticleSystem(name, { capacity: cap }, scene) : new ParticleSystem(name, Math.min(cap, 3000), scene);
      } catch {
        this.gpu = false;
        s = new ParticleSystem(name, Math.min(cap, 3000), scene);
      }
      s.particleTexture = tex;
      s.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      return s;
    };
    const box = (s: IParticleSystem, min: Vector3, max: Vector3, d1: Vector3, d2: Vector3) => {
      const e = new BoxParticleEmitter();
      e.minEmitBox = min;
      e.maxEmitBox = max;
      e.direction1 = d1;
      e.direction2 = d2;
      s.particleEmitterType = e;
    };

    const rain = (this.rain = gpu("rain", 30000, streak));
    rain.emitter = this.rainE;
    box(rain, new Vector3(-28, 10, -28), new Vector3(28, 18, 28), new Vector3(-0.05, -1, 0), new Vector3(0.05, -1, 0));
    rain.minEmitPower = 24;
    rain.maxEmitPower = 30;
    rain.minLifeTime = 0.5;
    rain.maxLifeTime = 0.75;
    rain.minSize = 0.5;
    rain.maxSize = 0.9;
    rain.minScaleX = 0.24;
    rain.maxScaleX = 0.34;
    rain.color1 = rain.color2 = new Color4(0.65, 0.73, 0.85, 0.55);
    rain.colorDead = new Color4(0.6, 0.68, 0.8, 0.2);
    rain.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED;

    const sp = (this.splash = gpu("splash", 6000, ring));
    sp.emitter = this.splashE;
    box(sp, new Vector3(-18, 0.05, -18), new Vector3(18, 0.1, 18), new Vector3(0, 1, 0), new Vector3(0, 1, 0));
    sp.minEmitPower = 0;
    sp.maxEmitPower = 0.3;
    sp.minLifeTime = 0.12;
    sp.maxLifeTime = 0.24;
    sp.minSize = 0.07;
    sp.maxSize = 0.2;
    sp.color1 = sp.color2 = new Color4(0.7, 0.78, 0.9, 0.55);
    sp.colorDead = new Color4(0.7, 0.78, 0.9, 0);

    const os = (this.spray = gpu("spray", 2500, puff));
    os.emitter = this.sprayE;
    box(os, new Vector3(-4, -0.3, -50), new Vector3(3, 0, 50), new Vector3(-0.8, 1, -0.3), new Vector3(0.1, 1.6, 0.3));
    os.minEmitPower = 0.3;
    os.maxEmitPower = 1.1;
    os.minLifeTime = 0.6;
    os.maxLifeTime = 1.6;
    os.minSize = 0.3;
    os.maxSize = 1.4;
    os.gravity = new Vector3(0, -1.1, 0);
    os.color1 = os.color2 = new Color4(0.85, 0.9, 0.95, 0.12);
    os.colorDead = new Color4(0.85, 0.9, 0.95, 0);
    os.emitRate = 500;

    const mo = (this.motes = gpu("motes", 1500, puff));
    mo.emitter = this.moteE;
    box(mo, new Vector3(-16, 0.2, -16), new Vector3(16, 5, 16), new Vector3(-0.4, -0.1, -0.2), new Vector3(0.6, 0.25, 0.4));
    mo.minEmitPower = 0.1;
    mo.maxEmitPower = 0.5;
    mo.minLifeTime = 3;
    mo.maxLifeTime = 7;
    mo.minSize = 0.015;
    mo.maxSize = 0.045;
    mo.color1 = mo.color2 = new Color4(1, 0.88, 0.65, 0.4);
    mo.colorDead = new Color4(1, 0.88, 0.65, 0);
    mo.blendMode = ParticleSystem.BLENDMODE_ADD;
    mo.emitRate = 90;

    const burst = (name: string, cap: number, c1: Color4, c2: Color4, life: [number, number], size: [number, number], grav: number, power: [number, number], add = false, grow = 0) => {
      const s = new ParticleSystem(name, cap, scene);
      s.particleTexture = puff;
      s.emitter = new Vector3();
      s.minEmitBox = new Vector3(-0.15, 0, -0.15);
      s.maxEmitBox = new Vector3(0.15, 0.1, 0.15);
      s.direction1 = new Vector3(-1, 0.2, -1);
      s.direction2 = new Vector3(1, 1.4, 1);
      s.color1 = c1;
      s.color2 = c2;
      s.colorDead = new Color4(c2.r, c2.g, c2.b, 0);
      s.minLifeTime = life[0];
      s.maxLifeTime = life[1];
      s.minSize = size[0];
      s.maxSize = size[1];
      s.gravity = new Vector3(0, grav, 0);
      s.minEmitPower = power[0];
      s.maxEmitPower = power[1];
      s.blendMode = add ? ParticleSystem.BLENDMODE_ADD : ParticleSystem.BLENDMODE_STANDARD;
      if (grow) {
        s.addSizeGradient(0, size[0]);
        s.addSizeGradient(1, size[1] * grow);
      }
      s.emitRate = 0;
      s.manualEmitCount = 0;
      s.start();
      return s;
    };
    this.smoke = burst("smoke", 600, new Color4(0.55, 0.55, 0.58, 0.28), new Color4(0.3, 0.3, 0.32, 0.18), [0.8, 2], [0.25, 0.6], 0.7, [0.2, 1], false, 3);
    this.sparks = burst("sparks", 500, new Color4(4, 2.4, 0.8, 1), new Color4(3, 1, 0.2, 1), [0.15, 0.6], [0.03, 0.09], -12, [3, 9], true);
    this.dust = burst("dust", 400, new Color4(0.6, 0.5, 0.36, 0.25), new Color4(0.5, 0.42, 0.3, 0.14), [0.5, 1.4], [0.3, 0.9], 0.1, [0.3, 1.4], false, 2);
    this.fire = burst("fire", 400, new Color4(4, 1.6, 0.3, 0.9), new Color4(2, 0.4, 0.05, 0.7), [0.2, 0.6], [0.3, 0.8], 3, [0.3, 1.2], true);

    for (const s of [rain, sp, os, mo]) {
      s.emitRate = s === os ? 500 : s === mo ? 90 : 0;
      s.start();
    }
  }

  /** GPU particles recycle forever once active, so the system must be stopped, not just set to rate 0. */
  private stopped = new Set<IParticleSystem>();
  private feed(s: IParticleSystem, rate: number, life: number) {
    s.emitRate = rate;
    if (rate <= 0) {
      if (!this.stopped.has(s)) {
        s.stop();
        this.stopped.add(s);
      }
      return;
    }
    if (this.stopped.delete(s)) s.start();
    if (s instanceof GPUParticleSystem) s.maxActiveParticleCount = Math.max(1, Math.min(s.getCapacity(), Math.ceil(rate * life)));
  }

  setQuality(q: number) {
    this.quality = q;
  }

  private burst(s: ParticleSystem, x: number, y: number, z: number, n: number) {
    (s.emitter as Vector3).set(x, y, z);
    s.manualEmitCount = Math.ceil(n * [0.35, 0.6, 1, 1.3][this.quality]);
  }
  emitSmoke(x: number, y: number, z: number, n = 2) {
    this.burst(this.smoke, x, y, z, n);
  }
  emitSparks(x: number, y: number, z: number, n = 20) {
    this.burst(this.sparks, x, y, z, n);
  }
  emitDust(x: number, y: number, z: number, n = 3) {
    this.burst(this.dust, x, y, z, n);
  }
  emitFire(x: number, y: number, z: number, n = 4) {
    this.burst(this.fire, x, y, z, n);
  }

  update(cam: Vector3, fwd: Vector3, rain: number, wind: number, night: number) {
    const q = [0.25, 0.5, 0.8, 1][this.quality];
    const cap = this.gpu ? 1 : 0.1;
    this.rainE.set(cam.x + fwd.x * 14, cam.y - 4, cam.z + fwd.z * 14);
    this.feed(this.rain, rain > 0.03 ? rain * 42000 * q * cap : 0, 0.65);
    this.rain.gravity.set(wind * 16, 0, wind * 6);
    this.splashE.set(cam.x + fwd.x * 12, 0, cam.z + fwd.z * 12);
    this.feed(this.splash, rain > 0.03 ? rain * 14000 * q * cap : 0, 0.2);
    this.sprayE.set(419, -1.2, cam.z);
    this.feed(this.spray, cam.x > 250 ? 420 * q * (0.6 + wind) : 0, 1.2);
    this.feed(this.motes, rain > 0.05 || night > 0.6 ? 0 : 80 * q, 5);
    this.moteE.set(cam.x + fwd.x * 10, 0, cam.z + fwd.z * 10);
  }

  dispose() {
    for (const s of [this.rain, this.splash, this.spray, this.motes, this.smoke, this.sparks, this.dust, this.fire]) s.dispose();
    void this.scene;
  }
}
