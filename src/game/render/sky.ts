/** Time-of-day atmosphere, raymarched cloud skydome, sky reflection probe (IBL) and water. */
import {
  Color3, Effect, Mesh, MeshBuilder, RawTexture, ReflectionProbe, Scene, ShaderMaterial,
  SphericalHarmonics, SphericalPolynomial, Texture, Vector3, VertexData,
} from "@babylonjs/core";
import { lerp, smooth, rng } from "../util";
import { env } from "./materials";

export interface WeatherParams {
  cover: number;
  rain: number;
  fog: number;
  storm: number;
  wind: number;
}

export class Atmosphere {
  sunDir = new Vector3(0, 1, 0);
  lightDir = new Vector3(0, 1, 0);
  sunColor = new Color3(1, 1, 1);
  lightIntensity = 3;
  zenith = new Color3();
  horizon = new Color3();
  ground = new Color3(0.1, 0.09, 0.08);
  night = 0;
  elevation = 1;

  update(hours: number, w: WeatherParams) {
    const day = (hours - 6) / 13.6; // sunrise 06:00, sunset 19:36
    const a = day * Math.PI;
    const el = day >= 0 && day <= 1 ? Math.sin(a) : -Math.sin((((hours - 19.6 + 24) % 24) / 10.4) * Math.PI);
    this.elevation = el;
    this.sunDir.set(Math.cos(a) * 0.85, el * 0.92, -0.38 - 0.1 * Math.sin(a)).normalize();
    this.night = 1 - smooth(-0.12, 0.16, el);
    const golden = (1 - smooth(0.05, 0.5, el)) * smooth(-0.14, 0.02, el);
    const overcast = smooth(0.45, 0.95, w.cover);
    const mix3 = (out: Color3, n: number[], g: number[], d: number[]) => {
      const dayW = smooth(0.02, 0.5, el);
      const nightW = this.night;
      for (let i = 0; i < 3; i++) {
        let v = lerp(g[i], d[i], dayW);
        v = lerp(v, n[i], nightW);
        const lum = lerp(0.012, 0.42, 1 - nightW) * (1 - 0.45 * w.storm);
        v = lerp(v, lum * [0.92, 0.98, 1.08][i], overcast * 0.85);
        if (i === 0) out.r = v;
        else if (i === 1) out.g = v;
        else out.b = v;
      }
    };
    mix3(this.zenith, [0.004, 0.007, 0.022], [0.09, 0.14, 0.34], [0.075, 0.23, 0.62]);
    mix3(this.horizon, [0.028, 0.022, 0.05], [1.05, 0.4, 0.2], [0.5, 0.68, 0.88]);
    const sunUp = smooth(-0.04, 0.12, el);
    this.sunColor.set(1, lerp(0.45, 0.94, smooth(0, 0.45, el)), lerp(0.2, 0.86, smooth(0, 0.55, el)));
    if (sunUp > 0.01) {
      this.lightDir.copyFrom(this.sunDir);
      this.lightDir.y = Math.max(this.lightDir.y, 0.07);
      this.lightDir.normalize();
      this.lightIntensity = sunUp * (3.6 + golden * 0.6) * (1 - 0.82 * overcast);
    } else {
      // moonlight
      this.lightDir.set(-0.4, 0.75, 0.45).normalize();
      this.lightIntensity = 0.62 * (1 - 0.6 * overcast) * this.night;
      this.sunColor.set(0.45, 0.6, 1);
    }
    this.ground.set(0.11, 0.095, 0.08).scaleInPlace(1 - this.night * 0.93);
  }

  /** JS twin of the sky gradient, used to derive diffuse irradiance. */
  sample(d: Vector3, out: Color3) {
    if (d.y < 0) return out.copyFrom(this.ground);
    const t = Math.pow(d.y, 0.45);
    Color3.LerpToRef(this.horizon, this.zenith, t, out);
    const c = Math.max(0, Vector3.Dot(d, this.sunDir));
    const k = Math.pow(c, 6) * 0.35 * (1 - this.night);
    out.r += this.sunColor.r * k;
    out.g += this.sunColor.g * k;
    out.b += this.sunColor.b * k;
    return out;
  }
}

const SKY_VS = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vDir;
void main(){ vDir = position; gl_Position = worldViewProjection * vec4(position, 1.0); }
`;

const SKY_FS = `
precision highp float;
varying vec3 vDir;
uniform vec3 sunDir; uniform vec3 sunColor; uniform vec3 zenith; uniform vec3 horizon; uniform vec3 ground;
uniform float night; uniform float cover; uniform float time; uniform float steps; uniform float flash; uniform float storm;
uniform sampler2D noiseTex;

float noise3(vec3 x){
  vec3 p = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
  vec2 uv = (p.xy + vec2(37.0,17.0)*p.z) + f.xy;
  vec2 rg = textureLod(noiseTex, (uv+0.5)/256.0, 0.0).yx;
  return mix(rg.x, rg.y, f.z);
}
float density(vec3 p, float h){
  float n = noise3(p)*0.55 + noise3(p*2.7+1.3)*0.27 + noise3(p*6.9+4.1)*0.12 + noise3(p*16.0)*0.06;
  float profile = smoothstep(0.0, 0.2, h) * smoothstep(1.0, 0.45, h);
  return clamp((n - (1.0 - cover*0.78 - 0.12)) * 3.2, 0.0, 1.0) * profile;
}
void main(){
  vec3 d = normalize(vDir);
  float up = max(d.y, 0.0);
  float cs = max(dot(d, sunDir), 0.0);
  vec3 col = mix(horizon, zenith, pow(up, 0.45));
  float sunVis = (1.0 - night) * (1.0 - smoothstep(0.5, 0.95, cover));
  col += sunColor * (pow(cs, 6.0)*0.18 + pow(cs, 48.0)*0.35) * (1.0 - night) * (1.0 - cover*0.6);
  col += sunColor * smoothstep(0.99955, 0.99975, cs) * 14.0 * sunVis;
  // moon and stars
  vec3 md = normalize(vec3(-0.4, 0.55, 0.45));
  float mc = dot(d, md);
  col += vec3(0.75,0.82,1.0) * (smoothstep(0.99972, 0.9998, mc)*1.6 + pow(max(mc,0.0), 300.0)*0.12) * night;
  vec3 sp = d*220.0; vec3 cell = floor(sp);
  float h = fract(sin(dot(cell, vec3(12.99,78.23,37.71)))*43758.5453);
  col += vec3(step(0.9965, h)) * smoothstep(0.45, 0.0, length(fract(sp)-0.5)) * night * up * (1.0-cover) * 1.3;
  // high cirrus, wind stretched, lit by the low sun
  if (d.y > 0.02 && steps > 10.0) {
    vec2 cp = d.xz/(d.y+0.18);
    vec2 q = vec2(cp.x*1.1 + cp.y*0.45, cp.y*4.2 - cp.x*0.7) + vec2(time*0.004, 0.0);
    float warp = noise3(vec3(cp*1.7, 3.0));
    float c = noise3(vec3(q + warp*1.4, 0.5))*0.55 + noise3(vec3(q*2.9 + warp*2.0, 1.5))*0.3 + noise3(vec3(q*8.0, 2.5))*0.15;
    float wisps = smoothstep(0.52, 0.86, c) * smoothstep(0.02, 0.2, d.y) * (1.0 - smoothstep(0.6, 0.95, cover));
    vec3 ice = mix(horizon*0.7 + zenith*0.3 + sunColor*(0.45 + pow(cs, 6.0)*0.8), vec3(0.03,0.035,0.06), night);
    col = mix(col, ice, wisps*0.55);
  }
  // volumetric cloud slab
  if (d.y > 0.012 && steps > 0.5) {
    float t0 = 1.0/(d.y+0.09); float t1 = 1.45/(d.y+0.09);
    float dt = (t1-t0)/steps;
    float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233)))*43758.5453);
    vec3 wind = vec3(time*0.008, 0.0, time*0.003);
    float T = 1.0; vec3 acc = vec3(0.0);
    vec3 lit = mix(sunColor*1.15*(1.0-night*0.93), vec3(0.5,0.53,0.58)*(1.0-night*0.95), smoothstep(0.55,0.95,cover)) + horizon*0.25;
    vec3 shade = mix(zenith*0.75 + horizon*0.35, vec3(0.16,0.18,0.22)*(1.0-night*0.93), smoothstep(0.55,0.95,cover)) * (1.0-0.55*storm);
    for (int i = 0; i < 48; i++) {
      if (float(i) >= steps || T < 0.04) break;
      float t = t0 + dt*(float(i)+jitter);
      float hh = (t - t0)/(t1 - t0);
      vec3 p = d*t*2.4 + wind*4.0;
      float dn = density(p, hh);
      // billowy edge erosion
      if (dn > 0.001 && steps > 20.0) dn = clamp(dn - (1.0 - dn)*(noise3(p*11.0 + wind*9.0)*0.55 + noise3(p*27.0)*0.25 - 0.25)*0.45, 0.0, 1.0);
      if (dn > 0.001) {
        float ld = density(p + sunDir*0.22, hh + sunDir.y*0.25) + density(p + sunDir*0.55, hh + sunDir.y*0.6)*0.6;
        float light = exp(-ld*2.1);
        vec3 c = shade*(0.75 + 0.4*hh) + lit*light*(0.75 + pow(cs, 8.0)*1.4) + lit*pow(cs, 24.0)*(1.0-dn)*1.2;
        c += vec3(0.7,0.75,1.0)*flash*3.0*noise3(p*0.6);
        float a = 1.0 - exp(-dn*dt*16.0);
        acc += T*a*c; T *= 1.0 - a;
      }
    }
    float fade = smoothstep(0.012, 0.16, d.y);
    col = mix(col, col*T + acc, fade);
  }
  col = mix(col, horizon*0.9, smoothstep(0.06, 0.0, d.y)*0.6);
  col = mix(col, ground, smoothstep(0.0, -0.12, d.y));
  col += vec3(0.35,0.4,0.55)*flash;
  gl_FragColor = vec4(col, 1.0);
}
`;

const WATER_VS = `
precision highp float;
attribute vec3 position;
uniform mat4 world; uniform mat4 viewProjection; uniform float time; uniform float swell;
varying vec3 vPos;
void main(){
  vec4 w = world * vec4(position, 1.0);
  float a = smoothstep(422.0, 475.0, w.x) * swell;
  float bend = sin(w.z*0.023)*3.0 + sin(w.z*0.061)*1.2;
  float breaker = pow(0.5 + 0.5*sin((w.x + bend)*0.21 + time*0.95), 4.0) * 0.55 * (1.0 - smoothstep(465.0, 560.0, w.x));
  w.y += (sin(w.x*0.19 + time*1.3 + w.z*0.03)*0.16 + sin(w.z*0.11 + time*0.9)*0.1
    + sin(w.x*0.07 - w.z*0.05 + time*0.8)*0.24 + breaker) * a;
  vPos = w.xyz;
  gl_Position = viewProjection * w;
}
`;

const WATER_FS = `
precision highp float;
varying vec3 vPos;
uniform vec3 cameraPos; uniform vec3 sunDir; uniform vec3 sunColor; uniform vec3 zenith; uniform vec3 horizon;
uniform float time; uniform float night; uniform float rain; uniform float ocean; uniform float wind;
uniform sampler2D noiseTex; uniform samplerCube skyTex;

// C1 continuous value noise: smooth interpolation avoids the faceted, speckled look of raw bilinear lookups
float n2(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p); f = f*f*(3.0-2.0*f);
  return textureLod(noiseTex, (i + f + 0.5)/256.0, 0.0).x;
}
// slope of one directional wave; short waves fade out before they can alias
vec2 wave(vec2 p, vec2 dir, float len, float slope, float speed, float dist, inout float lost){
  float k = 6.2831/len;
  float keep = 1.0 - smoothstep(len*45.0, len*160.0, dist);
  lost += slope*slope*(1.0-keep);
  float phase = dot(p, dir)*k + time*speed + n2(p*(0.7/len))*5.0;
  return dir * cos(phase) * slope * keep;
}
float lace(vec2 p){
  float a = 1.0 - abs(n2(p) - 0.5)*2.0;
  float b = 1.0 - abs(n2(p*2.3 + 17.0) - 0.5)*2.0;
  return a*a*0.6 + b*b*b*0.55;
}
void main(){
  vec2 p = vPos.xz;
  float dist = length(cameraPos - vPos);
  float lost = 0.0;
  vec2 g = vec2(0.0);
  float chop = (0.75 + wind*0.7) * mix(0.55, 1.0, ocean);
  g += wave(p, vec2(-0.98, 0.2), 17.0, 0.055, 1.7, dist, lost);
  g += wave(p, vec2(-0.83, -0.56), 9.3, 0.055, 2.2, dist, lost);
  g += wave(p, vec2(-0.6, 0.8), 5.1, 0.06, 2.9, dist, lost);
  g += wave(p, vec2(0.2, -0.98), 2.9, 0.055, 3.7, dist, lost);
  g += wave(p, vec2(-0.36, -0.93), 1.6, 0.05, 4.8, dist, lost);
  g += wave(p, vec2(0.71, 0.7), 0.83, 0.045, 6.4, dist, lost);
  // capillary ripples from noise gradients
  float rk = 1.0 - smoothstep(25.0, 130.0, dist);
  if (rk > 0.0) {
    vec2 q = p*2.4 + vec2(time*1.1, -time*0.7);
    float h0 = n2(q);
    g += vec2(n2(q + vec2(0.35, 0.0)) - h0, n2(q + vec2(0.0, 0.35)) - h0) * (0.22 + rain*0.35) * rk;
  }
  g *= chop;
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 V = normalize(cameraPos - vPos);
  float ndv = max(dot(N,V), 0.0);
  float fres = 0.02 + 0.98*pow(1.0 - ndv, 5.0);
  fres = min(fres, 0.72 + 0.2*(1.0-ocean));
  vec3 R = reflect(-V, N); R.y = abs(R.y) + 0.015;
  float rough = clamp(lost*60.0*chop, 0.0, 1.0);
  vec3 refl = textureLod(skyTex, normalize(R), rough*2.5).rgb;
  float day = 1.0 - night*0.88;
  float wd = mix(1.0, smoothstep(417.0, 468.0, vPos.x), ocean);
  float patches = n2(p*0.045 + 3.0);
  vec3 shallow = mix(vec3(0.075,0.36,0.29), vec3(0.035,0.24,0.23), patches);
  vec3 mid = vec3(0.004,0.13,0.17);
  vec3 deep = mix(vec3(0.006,0.045,0.05), mix(vec3(0.003,0.05,0.1), vec3(0.004,0.075,0.11), patches), ocean);
  vec3 body = wd < 0.45 ? mix(shallow, mid, wd/0.45) : mix(mid, deep, (wd-0.45)/0.55);
  body *= day * (0.55 + 0.6*max(sunDir.y, 0.0));
  // light through the crests facing away from the sun
  float crestLit = max(dot(g, normalize(sunDir.xz + 0.001)), 0.0);
  body += vec3(0.0,0.14,0.11) * crestLit * day * (0.4 + pow(max(dot(-V, sunDir),0.0), 3.0));
  vec3 col = mix(body, refl, fres);
  vec3 H = normalize(V + sunDir);
  float nh = max(dot(N,H), 0.0);
  float spec = pow(nh, mix(900.0, 90.0, rough)) * mix(9.0, 1.3, rough) + pow(nh, 60.0)*0.12;
  col += sunColor * spec * (1.0 - night*0.8) * smoothstep(-0.02, 0.1, sunDir.y);
  // sparse sparkle in the sun path
  if (dist < 350.0) col += sunColor * step(0.83, n2(p*5.0 + vec2(time*2.3, time*1.4))) * pow(nh, 90.0) * 2.5 * (1.0-night) * (1.0 - dist/350.0);
  float foam = 0.0;
  if (ocean > 0.5) {
    float drift = n2(p*0.09)*3.0 + n2(p*0.31)*1.2;
    float surge = sin(time*0.55 + p.y*0.035)*2.2 + sin(time*0.9 + p.y*0.11)*0.7;
    float edge = vPos.x - (415.6 + surge + drift*0.5);
    float pat = lace(p*0.9 + vec2(time*0.35, 0.0));
    foam = smoothstep(1.1, 0.0, abs(edge - 0.5)) + smoothstep(9.0, 0.5, edge)*smoothstep(0.62, 1.0, pat)*0.8;
    float bend = sin(p.y*0.023)*3.0 + sin(p.y*0.061)*1.2;
    float crest = pow(0.5 + 0.5*sin((vPos.x + bend)*0.21 + time*0.95), 14.0);
    float zone = smoothstep(505.0, 440.0, vPos.x) * smoothstep(418.0, 428.0, vPos.x);
    float broken = smoothstep(0.3, 0.65, n2(vec2(p.y*0.055, floor(((vPos.x+bend)*0.21 + time*0.95)/6.2831))));
    foam += crest * zone * broken * (0.45 + pat);
    // whitecaps offshore in a breeze
    foam += smoothstep(0.8, 0.95, n2(p*0.06 + vec2(time*0.12,0.0))) * smoothstep(0.75, 1.1, pat) * wind * (1.0 - smoothstep(250.0, 700.0, dist)) * step(480.0, vPos.x);
    foam = clamp(foam, 0.0, 1.0);
  }
  vec3 foamCol = (vec3(0.42,0.45,0.47) + sunColor*0.4*max(sunDir.y,0.0) + horizon*0.15) * day;
  col = mix(col, foamCol, foam*0.92);
  float alpha = mix(1.0, clamp(smoothstep(415.0, 445.0, vPos.x)*0.8 + 0.18 + fres + foam, 0.0, 1.0), ocean);
  gl_FragColor = vec4(col, alpha);
}
`;

export function noiseTexture(scene: Scene) {
  const r = rng(777);
  const base = new Float32Array(256 * 256).map(() => r());
  const data = new Uint8Array(256 * 256 * 4);
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++) {
      const i = y * 256 + x;
      data[i * 4] = base[i] * 255;
      data[i * 4 + 1] = base[((y - 17 + 256) % 256) * 256 + ((x - 37 + 256) % 256)] * 255;
      data[i * 4 + 3] = 255;
    }
  const t = RawTexture.CreateRGBATexture(data, 256, 256, scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
  t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
  return t;
}

export class Sky {
  dome: Mesh;
  probe: ReflectionProbe;
  mat: ShaderMaterial;
  water: ShaderMaterial[] = [];
  waterMeshes: Mesh[] = [];
  noise: RawTexture;
  cloudSteps = 24;
  private probeKey = "";
  private sh = new SphericalPolynomial();
  private dirs: Vector3[] = [];
  private tmp = new Color3();

  constructor(private scene: Scene, public atm: Atmosphere) {
    Effect.ShadersStore.ntSkyVertexShader = SKY_VS;
    Effect.ShadersStore.ntSkyFragmentShader = SKY_FS;
    Effect.ShadersStore.ntWaterVertexShader = WATER_VS;
    Effect.ShadersStore.ntWaterFragmentShader = WATER_FS;
    this.noise = noiseTexture(scene);
    this.mat = new ShaderMaterial("sky", scene, { vertex: "ntSky", fragment: "ntSky" }, {
      attributes: ["position"],
      uniforms: ["worldViewProjection", "sunDir", "sunColor", "zenith", "horizon", "ground", "night", "cover", "time", "steps", "flash", "storm"],
      samplers: ["noiseTex"],
    });
    this.mat.setTexture("noiseTex", this.noise);
    this.mat.backFaceCulling = false;
    this.mat.disableDepthWrite = true;
    this.dome = MeshBuilder.CreateSphere("skydome", { diameter: 2000, segments: 24 }, scene);
    this.dome.material = this.mat;
    this.dome.infiniteDistance = true;
    this.dome.isPickable = false;
    this.probe = new ReflectionProbe("skyProbe", 256, scene, true, true, true);
    this.probe.renderList!.push(this.dome);
    this.probe.refreshRate = 0;
    this.probe.cubeTexture.gammaSpace = false;
    for (let i = 0; i < 64; i++) {
      const y = 1 - (2 * (i + 0.5)) / 64, q = Math.sqrt(1 - y * y), a = i * 2.39996;
      this.dirs.push(new Vector3(q * Math.cos(a), y, q * Math.sin(a)));
    }
  }

  buildWater() {
    const make = (name: string, x0: number, z0: number, x1: number, z1: number, sx: number, sz: number, ocean: boolean) => {
      const m = new Mesh(name, this.scene);
      const pos: number[] = [], idx: number[] = [];
      for (let j = 0; j <= sz; j++)
        for (let i = 0; i <= sx; i++) pos.push(x0 + ((x1 - x0) * i) / sx, -1.35, z0 + ((z1 - z0) * j) / sz);
      for (let j = 0; j < sz; j++)
        for (let i = 0; i < sx; i++) {
          const a = j * (sx + 1) + i, b = a + 1, c = a + sx + 2, d = a + sx + 1;
          idx.push(a, b, c, a, c, d);
        }
      const vd = new VertexData();
      vd.positions = pos;
      vd.indices = idx;
      vd.applyToMesh(m);
      const mat = new ShaderMaterial(name, this.scene, { vertex: "ntWater", fragment: "ntWater" }, {
        attributes: ["position"],
        uniforms: ["world", "viewProjection", "time", "swell", "cameraPos", "sunDir", "sunColor", "zenith", "horizon", "night", "rain", "ocean", "wind"],
        samplers: ["noiseTex", "skyTex"],
        needAlphaBlending: ocean,
      });
      mat.setTexture("noiseTex", this.noise);
      mat.setTexture("skyTex", this.probe.cubeTexture);
      mat.setFloat("ocean", ocean ? 1 : 0);
      mat.setFloat("swell", ocean ? 1 : 0);
      mat.backFaceCulling = false;
      m.material = mat;
      m.isPickable = false;
      this.water.push(mat);
      this.waterMeshes.push(m);
    };
    make("canal", -151.2, -700, -118.8, 700, 2, 2, false);
    make("marina", 281.8, -442, 358, -278, 2, 2, false);
    make("ocean", 402, -1100, 1700, 1100, 330, 440, true);
  }

  /** Per frame: push uniforms. Re-render the environment only when lighting changed noticeably. */
  update(time: number, cover: number, storm: number, flash: number, cameraPos: Vector3) {
    const a = this.atm;
    const m = this.mat;
    m.setVector3("sunDir", a.night > 0.98 ? new Vector3(0, -1, 0) : a.sunDir);
    m.setColor3("sunColor", a.sunColor);
    m.setColor3("zenith", a.zenith);
    m.setColor3("horizon", a.horizon);
    m.setColor3("ground", a.ground);
    m.setFloat("night", a.night);
    m.setFloat("cover", cover);
    m.setFloat("storm", storm);
    m.setFloat("time", time);
    m.setFloat("steps", this.cloudSteps);
    m.setFloat("flash", flash);
    for (const w of this.water) {
      w.setFloat("time", time);
      w.setVector3("cameraPos", cameraPos);
      w.setVector3("sunDir", a.lightDir);
      w.setColor3("sunColor", a.sunColor.scale(Math.min(1, a.lightIntensity)));
      w.setColor3("zenith", a.zenith);
      w.setColor3("horizon", a.horizon);
      w.setFloat("night", a.night);
      w.setFloat("rain", env.rain);
      w.setFloat("wind", env.wind);
    }
    const key = `${Math.round(a.sunDir.y * 45)}|${Math.round(a.sunDir.x * 30)}|${Math.round(cover * 12)}|${Math.round(storm * 4)}`;
    if (key !== this.probeKey) {
      this.probeKey = key;
      this.probe.cubeTexture.resetRefreshCounter();
      this.updateIrradiance();
    }
  }

  private updateIrradiance() {
    const sh = new SphericalHarmonics();
    const solid = (4 * Math.PI) / this.dirs.length;
    for (const d of this.dirs) sh.addLight(d, this.atm.sample(d, this.tmp), solid);
    sh.convertIncidentRadianceToIrradiance();
    sh.convertIrradianceToLambertianRadiance();
    this.sh = SphericalPolynomial.FromHarmonics(sh);
    this.probe.cubeTexture.sphericalPolynomial = this.sh;
  }

  dispose() {
    this.probe.dispose();
  }
}

