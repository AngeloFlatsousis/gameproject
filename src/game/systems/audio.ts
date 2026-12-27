/** Fully synthesised audio: engines, tyres, weather, ocean, city ambience, sirens, music and effects. */
import type { Settings } from "../settings";
import { asset } from "../assets";

interface Loop {
  gain: GainNode;
  filter: BiquadFilterNode;
}

export class GameAudio {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private amb!: GainNode;
  private mus!: GainNode;
  private noise!: AudioBuffer;
  private rain!: Loop;
  private wind!: Loop;
  private ocean!: Loop;
  private city!: Loop;
  private skid!: Loop;
  private engine!: { o1: OscillatorNode; o2: OscillatorNode; o3: OscillatorNode; filter: BiquadFilterNode; gain: GainNode };
  private traffic: { o: OscillatorNode; gain: GainNode; pan: PannerNode }[] = [];
  private siren!: { o: OscillatorNode; gain: GainNode; pan: PannerNode };
  private club!: GainNode;
  private clubPan!: PannerNode;
  private beat = 0;
  private nextBeat = 0;
  private radioBeat = 0;
  radio = false;
  private hornCd = 0;

  start(s: Settings) {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.connect(ctx.destination);
    const gain = (to: AudioNode, v = 1) => {
      const g = ctx.createGain();
      g.gain.value = v;
      g.connect(to);
      return g;
    };
    this.master = gain(comp);
    this.sfx = gain(this.master);
    this.amb = gain(this.master);
    this.mus = gain(this.master);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      brown = (brown + 0.02 * w) / 1.02;
      d[i] = w * 0.6 + brown * 1.6;
    }
    const loop = (type: BiquadFilterType, freq: number, to: AudioNode, q = 0.7): Loop => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = gain(to, 0);
      src.connect(f).connect(g);
      src.start(0, Math.random() * 2);
      return { gain: g, filter: f };
    };
    this.rain = loop("highpass", 1400, this.amb);
    this.wind = loop("bandpass", 420, this.amb, 0.5);
    this.ocean = loop("lowpass", 520, this.amb);
    this.city = loop("lowpass", 180, this.amb);
    this.skid = loop("bandpass", 1900, this.sfx, 7);
    const osc = (type: OscillatorType, to: AudioNode) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.connect(to);
      o.start();
      return o;
    };
    const ef = ctx.createBiquadFilter();
    ef.type = "lowpass";
    const eg = gain(this.sfx, 0);
    ef.connect(eg);
    this.engine = { o1: osc("sawtooth", ef), o2: osc("square", ef), o3: osc("triangle", ef), filter: ef, gain: eg };
    const panner = () => {
      const p = ctx.createPanner();
      p.panningModel = "HRTF";
      p.distanceModel = "inverse";
      p.refDistance = 6;
      p.rolloffFactor = 1.4;
      p.connect(this.sfx);
      return p;
    };
    for (let i = 0; i < 4; i++) {
      const pan = panner();
      const g = gain(pan, 0);
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = 420;
      f.connect(g);
      this.traffic.push({ o: osc("sawtooth", f), gain: g, pan });
    }
    const sp = panner();
    sp.refDistance = 18;
    const sg = gain(sp, 0);
    this.siren = { o: osc("square", sg), gain: sg, pan: sp };
    this.clubPan = panner();
    this.clubPan.disconnect();
    this.clubPan.connect(this.mus);
    this.clubPan.refDistance = 10;
    this.clubPan.rolloffFactor = 1.8;
    this.club = gain(this.clubPan, 0.9);
    this.nextBeat = ctx.currentTime;
    this.volumes(s);
  }

  volumes(s: Settings) {
    if (!this.ctx) return;
    this.master.gain.value = s.master;
    this.sfx.gain.value = s.sfx;
    this.amb.gain.value = s.ambient;
    this.mus.gain.value = s.music;
  }

  private samples = new Map<string, GainNode>();
  private buffers = new Map<string, AudioBuffer>();
  private requested = false;

  /** Field recordings (public domain / CC0, see assets/audio/manifest.json). */
  private async loadSamples() {
    const ctx = this.ctx!;
    this.requested = true;
    try {
      const list: { name: string; file: string }[] = await (await fetch(asset("assets/audio/manifest.json"))).json();
      await Promise.all(
        list.map(async ({ name, file }) => {
          try {
            const buffer = await ctx.decodeAudioData(await (await fetch(asset(`assets/audio/${file}`))).arrayBuffer());
            this.buffers.set(name, buffer);
            if (name === "thunder") return;
            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.loop = true;
            src.loopStart = 0.4;
            src.loopEnd = Math.max(1, buffer.duration - 0.4);
            const g = ctx.createGain();
            g.gain.value = 0;
            src.connect(g).connect(this.amb);
            src.start(0, Math.random() * buffer.duration);
            this.samples.set(name, g);
          } catch {
            /* undecodable recording: the synthesised layer remains */
          }
        }),
      );
    } catch {
      /* no recordings packaged */
    }
  }

  private layer(name: string, level: number) {
    const g = this.samples.get(name);
    if (g) this.set(g.gain, level, 0.8);
    return !!g;
  }

  private set(p: AudioParam, v: number, tc = 0.08) {
    p.setTargetAtTime(v, this.ctx!.currentTime, tc);
  }

  private pos(p: PannerNode, x: number, y: number, z: number) {
    this.set(p.positionX, x, 0.05);
    this.set(p.positionY, y, 0.05);
    this.set(p.positionZ, -z, 0.05);
  }

  update(a: {
    time: number; rain: number; wind: number; night: number; camX: number; camY: number; camZ: number; fx: number; fz: number;
    inCar: boolean; rpm: number; speed: number; skid: number; throttle: number; electric: boolean;
    nearby: { x: number; z: number; speed: number }[]; siren: { x: number; z: number } | null; paused: boolean; clubX: number; clubZ: number;
  }) {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.requested) void this.loadSamples();
    const l = ctx.listener;
    if (l.positionX) {
      l.positionX.value = a.camX;
      l.positionY.value = a.camY;
      l.positionZ.value = -a.camZ;
      l.forwardX.value = a.fx;
      l.forwardY.value = 0;
      l.forwardZ.value = -a.fz;
      l.upY.value = 1;
    }
    const mute = a.paused ? 0 : 1;
    const coast = Math.max(0, Math.min(1, (a.camX - 200) / 200));
    this.set(this.rain.gain.gain, a.rain * 0.28 * mute, 0.4);
    this.set(this.wind.gain.gain, (0.02 + a.wind * 0.09 + Math.min(0.12, Math.abs(a.speed) * 0.002)) * mute, 0.4);
    this.set(this.wind.filter.frequency, 300 + Math.sin(a.time * 0.31) * 120 + Math.abs(a.speed) * 9, 0.3);
    this.set(this.ocean.gain.gain, coast * (0.16 + Math.sin(a.time * 0.7) * 0.09 + Math.sin(a.time * 0.23) * 0.05) * mute, 0.3);
    this.set(this.city.gain.gain, (0.16 - a.night * 0.07) * (1 - coast * 0.5) * mute, 0.5);
    // recordings replace (or thin out) the synthesised beds when present
    const inCabin = a.inCar ? 0.55 : 1;
    if (this.layer("rain", a.rain * 0.7 * mute * inCabin)) this.set(this.rain.gain.gain, a.rain * 0.06 * mute, 0.4);
    if (this.layer("ocean", coast * 0.6 * mute * inCabin)) this.set(this.ocean.gain.gain, coast * 0.04 * mute, 0.3);
    this.layer("city", (0.34 - a.night * 0.18) * (1 - coast * 0.5) * mute * inCabin);
    this.layer("birds", (1 - a.night) * (1 - a.rain) * 0.22 * mute * inCabin);
    this.layer("crickets", a.night * (1 - a.rain) * 0.2 * mute * inCabin);
    this.set(this.skid.gain.gain, Math.min(0.22, a.skid * 0.5) * mute, 0.04);
    const e = this.engine;
    const f = 34 + a.rpm * (a.electric ? 210 : 135);
    this.set(e.o1.frequency, f, 0.04);
    this.set(e.o2.frequency, f * 0.502, 0.04);
    this.set(e.o3.frequency, f * 2.01, 0.04);
    this.set(e.filter.frequency, 220 + a.rpm * 900 + a.throttle * 800, 0.05);
    this.set(e.gain.gain, a.inCar ? (0.05 + a.throttle * 0.055 + a.rpm * 0.03) * mute : 0, 0.08);
    this.traffic.forEach((t, i) => {
      const c = a.nearby[i];
      this.set(t.gain.gain, c ? (0.12 + Math.min(0.2, c.speed * 0.012)) * mute : 0, 0.2);
      if (c) {
        this.pos(t.pan, c.x, 0.6, c.z);
        this.set(t.o.frequency, 45 + c.speed * 6, 0.1);
      }
    });
    this.set(this.siren.gain.gain, a.siren ? 0.16 * mute : 0, 0.1);
    if (a.siren) {
      this.pos(this.siren.pan, a.siren.x, 1.5, a.siren.z);
      this.set(this.siren.o.frequency, 640 + (Math.sin(a.time * 4.2) > 0 ? 330 : 0) + Math.sin(a.time * 4.2) * 60, 0.05);
    }
    this.pos(this.clubPan, a.clubX, 2, a.clubZ);
    this.hornCd -= 0.016;
    // original synthwave patterns: positional at the club, and an in-car radio
    if (this.nextBeat < ctx.currentTime) this.nextBeat = ctx.currentTime;
    while (this.nextBeat < ctx.currentTime + 0.2) {
      const step = this.beat++ % 64;
      if (!a.paused) {
        if (Math.hypot(a.camX - a.clubX, a.camZ - a.clubZ) < 110) this.pattern(step, this.nextBeat, this.club);
        if (this.radio && a.inCar) this.pattern(this.radioBeat, this.nextBeat, this.mus, 0.45);
        this.radioBeat = (this.radioBeat + 1) % 64;
      }
      this.nextBeat += 60 / 112 / 4;
    }
  }

  private pattern(step: number, t: number, out: AudioNode, vol = 1) {
    if (step % 4 === 0) this.tone(130, 0.18, "sine", 0.7 * vol, out, t, 42);
    if (step % 4 === 2) this.hiss(0.05, 7000, 0.14 * vol, out, t);
    if (step % 8 === 4) this.hiss(0.14, 1800, 0.22 * vol, out, t);
    const roots = [55, 43.65, 65.41, 49];
    const root = roots[Math.floor(step / 16) % 4];
    if (step % 2 === 0) this.tone(root * (step % 8 === 6 ? 2 : 1), 0.14, "sawtooth", 0.16 * vol, out, t);
    const arp = [4, 6, 8, 12, 8, 6];
    if (step % 3 === 0) this.tone(root * arp[(step / 3) % 6 | 0], 0.1, "triangle", 0.09 * vol, out, t);
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, out: AudioNode, at?: number, slide?: number) {
    const ctx = this.ctx!;
    const t = at ?? ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private hiss(dur: number, freq: number, vol: number, out: AudioNode, at?: number, type: BiquadFilterType = "bandpass") {
    const ctx = this.ctx!;
    const t = at ?? ctx.currentTime;
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise;
    f.type = type;
    f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 2);
    src.stop(t + dur + 0.02);
  }

  footstep(wet: number, run: boolean) {
    if (!this.ctx) return;
    this.hiss(0.07, 500 + Math.random() * 300, run ? 0.3 : 0.18, this.sfx, undefined, "lowpass");
    if (wet > 0.3) this.hiss(0.1, 3200, 0.07 * wet, this.sfx);
  }
  crash(strength: number) {
    if (!this.ctx) return;
    const v = Math.min(0.9, strength / 18);
    this.hiss(0.35, 700, v, this.sfx, undefined, "lowpass");
    this.hiss(0.18, 3500, v * 0.4, this.sfx);
    this.tone(90, 0.25, "square", v * 0.3, this.sfx, undefined, 30);
  }
  thunder(delay: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const recorded = this.buffers.get("thunder");
    if (recorded) {
      const src = this.ctx.createBufferSource();
      src.buffer = recorded;
      src.connect(this.amb);
      src.start(t, 0, Math.min(9, recorded.duration));
      return;
    }
    this.hiss(3.2, 140, 1.1, this.amb, t, "lowpass");
    this.hiss(1.2, 420, 0.5, this.amb, t + 0.1, "lowpass");
    this.hiss(2.4, 90, 0.9, this.amb, t + 0.8, "lowpass");
  }
  horn() {
    if (!this.ctx || this.hornCd > 0) return;
    this.hornCd = 0.4;
    this.tone(392, 0.45, "sawtooth", 0.16, this.sfx);
    this.tone(466, 0.45, "sawtooth", 0.14, this.sfx);
  }
  ui(high = false) {
    if (!this.ctx) return;
    this.tone(high ? 880 : 520, 0.09, "sine", 0.14, this.sfx);
  }
  jingle() {
    if (!this.ctx) return;
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.35, "triangle", 0.22, this.sfx, this.ctx!.currentTime + i * 0.13));
  }
  door() {
    if (!this.ctx) return;
    this.hiss(0.1, 300, 0.6, this.sfx, undefined, "lowpass");
    this.tone(150, 0.08, "sine", 0.3, this.sfx, undefined, 60);
  }

  dispose() {
    void this.ctx?.close();
    this.ctx = null;
  }
}
