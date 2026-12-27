/** Shared PBR material library + material plugins (wet surfaces, vegetation wind). GLSL for WebGL2, WGSL for WebGPU. */
import {
  Color3, Material, MaterialDefines, MaterialPluginBase, PBRMaterial, Scene, ShaderLanguage, StandardMaterial,
  Texture, UniformBuffer, Constants,
} from "@babylonjs/core";
import { canvasTex, loadPolyHaven, loadTex, noiseFill, normalFromHeight } from "./textures";
import { rng } from "../util";
import { InteriorPlugin } from "./interior";

/** Values shared with all shaders; written once per frame by the weather system. */
export const env = { wetness: 0, rain: 0, time: 0, wind: 0.4 };

class WetPlugin extends MaterialPluginBase {
  constructor(m: PBRMaterial, public puddles: number) {
    super(m, "Wet", 200, { WETSURF: false });
    this._enable(true);
  }
  isCompatible() {
    return true;
  }
  prepareDefines(d: MaterialDefines) {
    (d as any).WETSURF = true;
  }
  getClassName() {
    return "WetPlugin";
  }
  getUniforms() {
    return {
      ubo: [{ name: "wetParams", size: 4, type: "vec4" }],
      fragment: "uniform vec4 wetParams;",
    };
  }
  bindForSubMesh(u: UniformBuffer) {
    u.updateFloat4("wetParams", env.wetness, env.rain, env.time, this.puddles);
  }
  getCustomCode(type: string, lang?: ShaderLanguage) {
    if (type !== "fragment") return null;
    if (lang === ShaderLanguage.WGSL) {
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: `
fn wHash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1,311.7))) * 43758.5453); }
fn wNoise(p: vec2f) -> f32 { let i = floor(p); var f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(wHash(i), wHash(i+vec2f(1.0,0.0)), f.x), mix(wHash(i+vec2f(0.0,1.0)), wHash(i+vec2f(1.0,1.0)), f.x), f.y); }
fn wPuddle() -> f32 { let p = fragmentInputs.vPositionW.xz;
  return smoothstep(0.52, 0.66, wNoise(p*0.11)*0.7 + wNoise(p*0.43)*0.3) * uniforms.wetParams.w; }
`,
        CUSTOM_FRAGMENT_UPDATE_ALBEDO: `
surfaceAlbedo = surfaceAlbedo * mix(1.0, mix(0.55, 0.32, wPuddle()), uniforms.wetParams.x);
if (uniforms.wetParams.w >= 0.5) {
  let q = fragmentInputs.vPositionW.xz;
  surfaceAlbedo = surfaceAlbedo * (0.8 + 0.28*wNoise(q*0.047) + 0.14*wNoise(q*0.31));
}
if (uniforms.wetParams.w >= 0.99) {
  let q = fragmentInputs.vPositionW.xz;
  let r = abs(q - 90.0*floor((q + vec2f(45.0))/90.0));
  var wear = 0.0;
  if (r.x < 7.0) { let a = (abs(r.x - 2.9) - 0.8)/0.34; wear = exp(-a*a); }
  if (r.y < 7.0) { let a = (abs(r.y - 2.9) - 0.8)/0.34; wear = max(wear, exp(-a*a)); }
  surfaceAlbedo = surfaceAlbedo * (1.0 - 0.2*wear*(0.6 + 0.4*wNoise(q*0.6)));
}
`,
        CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
metallicRoughness.g = mix(metallicRoughness.g, mix(metallicRoughness.g*0.35, 0.03, wPuddle()), uniforms.wetParams.x);
`,
        CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
{ let wp = wPuddle() * uniforms.wetParams.x;
  if (wp > 0.0) {
    var rn = vec3f(0.0, 1.0, 0.0);
    let p = fragmentInputs.vPositionW.xz * 2.2; let c = floor(p);
    for (var i = -1; i <= 1; i++) { for (var j = -1; j <= 1; j++) {
      let cc = c + vec2f(f32(i), f32(j));
      let o = vec2f(wHash(cc), wHash(cc+vec2f(3.7,1.3)));
      let ph = fract(uniforms.wetParams.z*1.3 + wHash(cc+vec2f(9.1,2.2)));
      let d = p - cc - o; let l = length(d);
      let w = sin((l - ph*0.9)*28.0) * smoothstep(0.14, 0.0, abs(l - ph*0.9)) * (1.0-ph);
      rn = vec3f(rn.x + d.x/(l+0.001)*w*0.35*uniforms.wetParams.y, rn.y, rn.z + d.y/(l+0.001)*w*0.35*uniforms.wetParams.y);
    } }
    normalW = normalize(mix(normalW, normalize(rn), wp));
  }
}
`,
      };
    }
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
float wHash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float wNoise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(wHash(i), wHash(i+vec2(1.0,0.0)), f.x), mix(wHash(i+vec2(0.0,1.0)), wHash(i+vec2(1.0,1.0)), f.x), f.y); }
float wPuddle(){ vec2 p = vPositionW.xz;
  return smoothstep(0.52, 0.66, wNoise(p*0.11)*0.7 + wNoise(p*0.43)*0.3) * wetParams.w; }
`,
      CUSTOM_FRAGMENT_UPDATE_ALBEDO: `
surfaceAlbedo *= mix(1.0, mix(0.55, 0.32, wPuddle()), wetParams.x);
if (wetParams.w >= 0.5) surfaceAlbedo *= 0.8 + 0.28*wNoise(vPositionW.xz*0.047) + 0.14*wNoise(vPositionW.xz*0.31);
if (wetParams.w >= 0.99) {
  vec2 q = vPositionW.xz;
  vec2 r = abs(q - 90.0*floor((q + 45.0)/90.0));
  float wear = 0.0;
  if (r.x < 7.0) { float a = (abs(r.x - 2.9) - 0.8)/0.34; wear = exp(-a*a); }
  if (r.y < 7.0) { float a = (abs(r.y - 2.9) - 0.8)/0.34; wear = max(wear, exp(-a*a)); }
  surfaceAlbedo *= 1.0 - 0.2*wear*(0.6 + 0.4*wNoise(q*0.6));
}
`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
metallicRoughness.g = mix(metallicRoughness.g, mix(metallicRoughness.g*0.35, 0.03, wPuddle()), wetParams.x);
`,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
{ float wp = wPuddle() * wetParams.x;
  if (wp > 0.0) {
    vec3 rn = vec3(0.0, 1.0, 0.0);
    vec2 p = vPositionW.xz * 2.2; vec2 c = floor(p);
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
      vec2 cc = c + vec2(float(i), float(j));
      vec2 o = vec2(wHash(cc), wHash(cc+vec2(3.7,1.3)));
      float ph = fract(wetParams.z*1.3 + wHash(cc+vec2(9.1,2.2)));
      vec2 d = p - cc - o; float l = length(d);
      float w = sin((l - ph*0.9)*28.0) * smoothstep(0.14, 0.0, abs(l - ph*0.9)) * (1.0-ph);
      rn.xz += d/(l+0.001)*w*0.35*wetParams.y;
    }
    normalW = normalize(mix(normalW, normalize(rn), wp));
  }
}
`,
    };
  }
}

class WindPlugin extends MaterialPluginBase {
  constructor(m: PBRMaterial, public strength: number) {
    super(m, "Wind", 210, { WINDSWAY: false });
    this._enable(true);
  }
  isCompatible() {
    return true;
  }
  prepareDefines(d: MaterialDefines) {
    (d as any).WINDSWAY = true;
  }
  getClassName() {
    return "WindPlugin";
  }
  getUniforms() {
    return { ubo: [{ name: "windParams", size: 4, type: "vec4" }], vertex: "uniform vec4 windParams;" };
  }
  bindForSubMesh(u: UniformBuffer) {
    u.updateFloat4("windParams", env.time, env.wind * this.strength, 0, 0);
  }
  getCustomCode(type: string, lang?: ShaderLanguage) {
    if (type !== "vertex") return null;
    if (lang === ShaderLanguage.WGSL)
      return {
        CUSTOM_VERTEX_UPDATE_WORLDPOS: `
{ let k = max(positionUpdated.y - 0.3, 0.0); let t = uniforms.windParams.x;
  let ph = worldPos.x*0.21 + worldPos.z*0.17;
  let s = (sin(t*1.7+ph) + 0.4*sin(t*4.3+ph*3.0+positionUpdated.x*2.0)) * uniforms.windParams.y * min(k*0.12, 1.0);
  worldPos = vec4f(worldPos.x + s, worldPos.y + s*0.25, worldPos.z + s*0.6, worldPos.w);
  vertexOutputs.vPositionW = worldPos.xyz; }
`,
      };
    return {
      CUSTOM_VERTEX_UPDATE_WORLDPOS: `
{ float k = max(positionUpdated.y - 0.3, 0.0); float t = windParams.x;
  float ph = worldPos.x*0.21 + worldPos.z*0.17;
  float s = (sin(t*1.7+ph) + 0.4*sin(t*4.3+ph*3.0+positionUpdated.x*2.0)) * windParams.y * min(k*0.12, 1.0);
  worldPos.xyz += vec3(s, s*0.25, s*0.6);
  vPositionW = worldPos.xyz; }
`,
    };
  }
}

/** Beach shading: wind ripples, trampled patches, a glossy wet band at the tide line and shell grit. */
class SandPlugin extends MaterialPluginBase {
  constructor(m: PBRMaterial) {
    super(m, "Sand", 220, { SANDSURF: false });
    this._enable(true);
  }
  isCompatible() {
    return true;
  }
  prepareDefines(d: MaterialDefines) {
    (d as any).SANDSURF = true;
  }
  getClassName() {
    return "SandPlugin";
  }
  getUniforms() {
    return { ubo: [{ name: "sandParams", size: 4, type: "vec4" }], fragment: "uniform vec4 sandParams;" };
  }
  bindForSubMesh(u: UniformBuffer) {
    u.updateFloat4("sandParams", env.time, 0, 0, 0);
  }
  getCustomCode(type: string, lang?: ShaderLanguage) {
    if (type !== "fragment") return null;
    const wgsl = lang === ShaderLanguage.WGSL;
    const P = wgsl ? "fragmentInputs.vPositionW" : "vPositionW";
    const T = wgsl ? "uniforms.sandParams.x" : "sandParams.x";
    const f = wgsl ? "let" : "float", v2 = wgsl ? "let" : "vec2", vf = wgsl ? "var" : "float";
    const V2 = wgsl ? "vec2f" : "vec2", V3 = wgsl ? "vec3f" : "vec3";
    const defs = wgsl
      ? `fn sHash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(41.3,289.1))) * 43758.5453); }
fn sNoise(p: vec2f) -> f32 { let i = floor(p); var f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(sHash(i), sHash(i+vec2f(1.0,0.0)), f.x), mix(sHash(i+vec2f(0.0,1.0)), sHash(i+vec2f(1.0,1.0)), f.x), f.y); }
fn sHeight(p: vec2f) -> f32 {
  let ripple = sin(p.x*9.0 + sNoise(p*0.6)*7.0 + p.y*1.3);
  return ripple*0.012*smoothstep(0.35, 0.7, sNoise(p*0.13)) + sNoise(p*2.6)*0.07 + sNoise(p*0.7)*0.1; }`
      : `float sHash(vec2 p){ return fract(sin(dot(p, vec2(41.3,289.1))) * 43758.5453); }
float sNoise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(sHash(i), sHash(i+vec2(1.0,0.0)), f.x), mix(sHash(i+vec2(0.0,1.0)), sHash(i+vec2(1.0,1.0)), f.x), f.y); }
float sHeight(vec2 p){
  float ripple = sin(p.x*9.0 + sNoise(p*0.6)*7.0 + p.y*1.3);
  return ripple*0.012*smoothstep(0.35, 0.7, sNoise(p*0.13)) + sNoise(p*2.6)*0.07 + sNoise(p*0.7)*0.1; }`;
    const wet = `${f} sq = ${P}.x - sin(${T}*0.55 + ${P}.z*0.035)*1.4 - sNoise(${P}.xz*0.12)*3.0;
  ${f} swet = smoothstep(404.0, 413.0, sq);`;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: defs,
      CUSTOM_FRAGMENT_UPDATE_ALBEDO: `
{ ${v2} q = ${P}.xz;
  ${wet}
  surfaceAlbedo = surfaceAlbedo * (0.78 + 0.3*sNoise(q*0.055) + 0.16*sNoise(q*0.29));
  surfaceAlbedo = surfaceAlbedo * mix(${V3}(1.0), ${V3}(0.46, 0.4, 0.34), swet);
  ${f} grit = sHash(floor(q*17.0));
  if (grit > 0.985) { surfaceAlbedo = surfaceAlbedo * 1.9; }
  if (grit < 0.02) { surfaceAlbedo = surfaceAlbedo * 0.45; }
  ${f} wd = (sq - 403.0)/0.8;
  ${f} wrack = exp(-wd*wd) * smoothstep(0.5, 0.75, sNoise(q*1.7));
  surfaceAlbedo = surfaceAlbedo * (1.0 - wrack*0.55);
}`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
{ ${wet}
  metallicRoughness.g = mix(metallicRoughness.g, 0.12, swet); }`,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
{ ${v2} q = ${P}.xz;
  ${wet}
  ${f} h = sHeight(q);
  ${vf} k = 1.5 * (1.0 - swet*0.92);
  normalW = normalize(normalW + ${V3}((h - sHeight(q + ${V2}(0.07, 0.0)))/0.07*k, 0.0, (h - sHeight(q + ${V2}(0.0, 0.07)))/0.07*k));
}`,
    };
  }
}

interface MatOpts {
  color?: string;
  rough?: number;
  metal?: number;
  tile?: number;
  wet?: number;
  emissive?: string;
  env?: number;
}

export class Materials {
  m: Record<string, PBRMaterial> = {};
  unlit: Record<string, StandardMaterial> = {};
  /** emissive materials scaled by night factor */
  private night: { mat: PBRMaterial; base: Color3; day: number; night: number }[] = [];
  private upgrades: { key: string; slug: string; tile: number; tint?: string }[] = [];

  constructor(public scene: Scene) {
    this.build();
  }

  pbr(key: string, o: MatOpts = {}): PBRMaterial {
    const m = new PBRMaterial(key, this.scene);
    m.albedoColor = Color3.FromHexString(o.color ?? "#ffffff").toLinearSpace();
    m.roughness = o.rough ?? 0.7;
    m.metallic = o.metal ?? 0;
    m.maxSimultaneousLights = 6;
    if (o.emissive) m.emissiveColor = Color3.FromHexString(o.emissive).toLinearSpace();
    if (o.env !== undefined) m.environmentIntensity = o.env;
    if (o.wet !== undefined) new WetPlugin(m, o.wet);
    this.m[key] = m;
    return m;
  }

  wet(m: PBRMaterial, puddles: number) {
    new WetPlugin(m, puddles);
  }

  wind(m: PBRMaterial, strength: number) {
    new WindPlugin(m, strength);
  }

  flat(key: string, hex: string, intensity = 1) {
    const m = new StandardMaterial(key, this.scene);
    m.disableLighting = true;
    m.emissiveColor = Color3.FromHexString(hex).toLinearSpace().scale(intensity);
    m.diffuseColor = Color3.Black();
    this.unlit[key] = m;
    return m;
  }

  private nightEmissive(mat: PBRMaterial, hex: string, day: number, night: number) {
    this.night.push({ mat, base: Color3.FromHexString(hex).toLinearSpace(), day, night });
  }

  setNight(f: number) {
    for (const e of this.night) e.mat.emissiveColor.copyFrom(e.base).scaleInPlace(e.day + (e.night - e.day) * f);
  }

  private textured(key: string, slug: string, tile: number, base: [number, number, number], o: MatOpts, tint?: string) {
    const m = this.pbr(key, o);
    const seed = key.length * 97 + key.charCodeAt(0);
    const t = canvasTex(this.scene, key + "_a", 256, 256, (c) => noiseFill(c, 256, 256, base, 34, seed, 90));
    m.metadata = { tile: [tile, tile] };
    m.albedoTexture = t;
    this.upgrades.push({ key, slug, tile, tint });
  }

  /** Photographed facade (ambientCG CC0). `size` is the real world span of one texture tile in metres. */
  private photoFacade(key: string, id: string, size: [number, number], tint: string, o: { color?: string; metal?: number; rough?: number } = {}) {
    const m = this.pbr(key, { color: tint, rough: o.rough ?? 1, metal: o.metal ?? 1, env: 1.15 });
    m.metadata = { tile: size };
    const dir = `assets/facades/${id}`;
    this.facadeQueue.push(async (s: string) => {
      const [a, n, orm, e] = await Promise.all(
        [o.color ?? "color", "normal", "orm", "emissive"].map((f) => loadTex(this.scene, `${dir}/${f}${f === "emissive" ? "" : s}.jpg`)),
      );
      m.albedoTexture = a;
      m.bumpTexture = n;
      m.metallicTexture = orm;
      m.useAmbientOcclusionFromMetallicTextureRed = true;
      m.useRoughnessFromMetallicTextureGreen = true;
      m.useRoughnessFromMetallicTextureAlpha = false;
      m.useMetallnessFromMetallicTextureBlue = true;
      m.emissiveTexture = e;
    });
    this.nightEmissive(m, "#ffffff", 0, 1.35);
  }
  private facadeQueue: ((suffix: string) => Promise<void>)[] = [];

  async loadFacades(res: "1k" | "2k") {
    await Promise.all(this.facadeQueue.splice(0).map((f) => f(res === "1k" ? "_1k" : "")));
  }

  /** Swap in the photo scanned PBR sets; materials keep the procedural fallback on failure. */
  async upgradeTextures(res: "1k" | "2k", progress: (f: number) => void) {
    let done = 0;
    const cache = new Map<string, ReturnType<typeof loadPolyHaven>>();
    await Promise.all(
      this.upgrades.map(async (u) => {
        if (!cache.has(u.slug)) cache.set(u.slug, loadPolyHaven(this.scene, u.slug, res));
        const set = await cache.get(u.slug)!;
        progress(++done / this.upgrades.length);
        if (!set) return;
        const m = this.m[u.key];
        m.albedoTexture?.dispose();
        m.albedoTexture = set.albedo;
        m.bumpTexture = set.normal;
        // glTF style normal maps in a left handed scene
        m.invertNormalMapX = false;
        m.invertNormalMapY = false;
        m.metallicTexture = set.arm;
        m.useAmbientOcclusionFromMetallicTextureRed = true;
        m.useRoughnessFromMetallicTextureGreen = true;
        m.useRoughnessFromMetallicTextureAlpha = false;
        m.useMetallnessFromMetallicTextureBlue = true;
        m.roughness = 1;
        m.metallic = 1;
        if (u.tint) m.albedoColor = Color3.FromHexString(u.tint).toLinearSpace();
        else m.albedoColor = Color3.White();
      }),
    );
  }

  private build() {
    // ground
    this.textured("asphalt", "asphalt_02", 7, [58, 58, 62], { rough: 0.85, wet: 1 }, "#b9b9c0");
    // trench repairs and crack sealant laid over the carriageway
    this.textured("roadpatch", "asphalt_02", 7, [52, 52, 56], { rough: 0.8, wet: 1 }, "#b9b9c0");
    this.textured("sidewalk", "concrete_pavement", 4, [150, 146, 138], { rough: 0.8, wet: 0.65 }, "#d9d4ca");
    this.textured("concrete", "concrete_wall_008", 4, [160, 156, 148], { rough: 0.75, wet: 0.1 });
    this.textured("paving", "pavement_03", 3, [140, 122, 108], { rough: 0.75, wet: 0.6 });
    this.textured("grass", "leafy_grass", 4, [62, 92, 40], { rough: 0.95, wet: 0.15 }, "#b6d69a");
    this.textured("sand", "aerial_beach_01", 14, [196, 172, 132], { rough: 1, wet: 0.05, env: 0.75 }, "#ffe2b8");
    new SandPlugin(this.m.sand);
    // building surfaces (vertex colors tint these)
    this.textured("plaster", "painted_plaster_wall", 4, [205, 202, 196], { rough: 0.82 });
    this.textured("brick", "red_brick_03", 3, [140, 80, 60], { rough: 0.85 });
    this.textured("wood", "wood_planks_grey", 2.5, [130, 112, 90], { rough: 0.7, wet: 0.2 });
    this.textured("roof", "roof_09", 3, [120, 70, 55], { rough: 0.7 });
    this.textured("metalwall", "corrugated_iron", 3, [130, 135, 140], { rough: 0.55, metal: 0.6 });
    this.textured("gravel", "gravel_concrete_03", 5, [105, 100, 95], { rough: 0.9, wet: 0.3 });

    this.pbr("paint_white", { color: "#c4c2bb", rough: 0.6, wet: 0.5 });
    this.pbr("paint_yellow", { color: "#d8a21e", rough: 0.6, wet: 0.5 });
    this.pbr("darkmetal", { color: "#2b2e33", rough: 0.42, metal: 0.85 });
    this.pbr("chrome", { color: "#d8dde2", rough: 0.12, metal: 1 });
    this.pbr("steel", { color: "#8b929a", rough: 0.35, metal: 0.9 });
    this.pbr("trim", { color: "#f1ede4", rough: 0.55 });
    this.pbr("darktrim", { color: "#23252a", rough: 0.5 });
    this.pbr("plastic", { color: "#ffffff", rough: 0.45 });
    this.pbr("rubber", { color: "#141416", rough: 0.85 });
    this.pbr("glass", { color: "#0e1a22", rough: 0.04, metal: 0.9, env: 1.3 });
    const gr = this.pbr("railglass", { color: "#8fc4cc", rough: 0.03, metal: 0.2 });
    gr.alpha = 0.32;
    gr.transparencyMode = Material.MATERIAL_ALPHABLEND;
    gr.backFaceCulling = false;
    const pool = this.pbr("pool", { color: "#1aa6b8", rough: 0.03, metal: 0.1, emissive: "#043840" });
    this.nightEmissive(pool, "#19c7d9", 0.04, 0.55);
    pool.metadata = { tile: [3, 3] };
    pool.bumpTexture = this.waterNormal();

    this.photoFacade("fc_glass", "Facade001", [24, 35], "#b9d6e8", { rough: 0.55 });
    this.photoFacade("fc_glassdark", "Facade005", [36, 38.5], "#a9c2c8", { rough: 0.6 });
    this.photoFacade("fc_glassgold", "Facade021A", [40, 52.5], "#fff0d8");
    this.photoFacade("fc_office", "Facade006", [22, 28], "#ffffff", { metal: 0.45 });
    this.photoFacade("fc_slate", "Facade024A", [32, 52.5], "#ffffff");
    this.photoFacade("fc_masonry", "Facade020A", [26, 28], "#ffffff");
    this.photoFacade("fc_apart", "Facade018A", [26, 28], "#ffffff", { color: "color_painted" });
    new InteriorPlugin(this.pbr("fc_shop", { env: 0.85 }), true);
    new InteriorPlugin(this.pbr("winroom", { env: 0.95 }), false);

    // roadside and rooftop advertising
    const bill = this.pbr("billboard", { rough: 0.55 });
    const bt = this.adAtlas();
    bill.albedoTexture = bt;
    bill.emissiveTexture = bt;
    this.nightEmissive(bill, "#ffffff", 0.06, 1.25);

    // neon / signage
    const sign = this.pbr("signs", { rough: 0.4 });
    const st = this.signAtlas();
    sign.albedoTexture = st;
    sign.emissiveTexture = st;
    this.nightEmissive(sign, "#ffffff", 0.25, 2.6);
    for (const [k, hex] of Object.entries({ neon_pink: "#ff2d8f", neon_cyan: "#16e0ff", neon_violet: "#9b4dff", neon_amber: "#ffab2e" })) {
      const n = this.pbr(k, { color: "#333333", rough: 0.3, emissive: hex });
      this.nightEmissive(n, hex, 0.15, 3.4);
    }
    const lamp = this.pbr("lampglow", { color: "#dddddd", emissive: "#ffcf8a" });
    this.nightEmissive(lamp, "#ffd59a", 0.05, 6);

    this.textured("bark", "palm_tree_bark", 1.6, [110, 96, 78], { rough: 0.95, wet: 0 });
    this.leafMaterial("frond", this.frondTexture(), 1);
    this.leafMaterial("leaves", this.leafTexture(), 0.45);
  }

  private leafMaterial(key: string, tex: Texture, wind: number) {
    const m = this.pbr(key, { rough: 0.62 });
    m.albedoTexture = tex;
    m.transparencyMode = Material.MATERIAL_ALPHATEST;
    m.alphaCutOff = 0.45;
    m.useAlphaFromAlbedoTexture = true;
    m.backFaceCulling = false;
    m.twoSidedLighting = true;
    m.subSurface.isTranslucencyEnabled = true;
    m.subSurface.translucencyIntensity = 0.5;
    m.subSurface.tintColor = new Color3(0.5, 0.75, 0.2);
    this.wind(m, wind);
  }

  private frondTexture() {
    const t = canvasTex(this.scene, "frond_t", 1024, 512, (c) => {
      c.clearRect(0, 0, 1024, 512);
      const r = rng(11);
      for (let i = 0; i < 92; i++) {
        const x = 16 + i * 10;
        for (const side of [-1, 1]) {
          const len = (240 - Math.abs(i - 34) * 2.4) * (0.82 + r() * 0.24);
          const ex = x + 110 + r() * 30, ey = 256 + side * len;
          const dead = r() < 0.04;
          const hue = dead ? 38 + r() * 10 : 76 + r() * 26;
          const g = c.createLinearGradient(x, 256, ex, ey);
          g.addColorStop(0, `hsl(${hue},${dead ? 45 : 52}%,${17 + r() * 9}%)`);
          g.addColorStop(1, `hsl(${hue - 14},${dead ? 40 : 55}%,${30 + r() * 10}%)`);
          // tapered leaflet with a lighter midrib
          c.fillStyle = g;
          c.beginPath();
          c.moveTo(x, 256);
          c.quadraticCurveTo(x + 66, 256 + side * len * 0.42, ex, ey);
          c.quadraticCurveTo(x + 34, 256 + side * len * 0.55, x - 6, 256);
          c.fill();
          c.strokeStyle = "rgba(200,205,120,0.4)";
          c.lineWidth = 1.4;
          c.beginPath();
          c.moveTo(x, 256);
          c.quadraticCurveTo(x + 50, 256 + side * len * 0.5, ex, ey);
          c.stroke();
        }
      }
      c.strokeStyle = "#8d8c45";
      c.lineWidth = 11;
      c.beginPath();
      c.moveTo(0, 256);
      c.lineTo(970, 256);
      c.stroke();
    }, true);
    t.wrapU = t.wrapV = Texture.CLAMP_ADDRESSMODE;
    t.anisotropicFilteringLevel = 16;
    return t;
  }

  private leafTexture() {
    return canvasTex(this.scene, "leaf_t", 256, 256, (c) => {
      c.clearRect(0, 0, 256, 256);
      const r = rng(23);
      for (let i = 0; i < 520; i++) {
        const a = r() * 7, d = Math.sqrt(r()) * 112;
        c.save();
        c.translate(128 + Math.cos(a) * d, 128 + Math.sin(a) * d);
        c.rotate(r() * 7);
        c.fillStyle = `rgb(${35 + r() * 50},${75 + r() * 75},${25 + r() * 30})`;
        c.beginPath();
        c.ellipse(0, 0, 11, 5, 0, 0, Math.PI * 2);
        c.fill();
        c.restore();
      }
    }, true);
  }

  waterNormal() {
    const cv = new OffscreenCanvas(256, 256);
    const c = cv.getContext("2d")!;
    const img = c.createImageData(256, 256);
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++) {
        const u = (x / 256) * Math.PI * 2, v = (y / 256) * Math.PI * 2;
        const h = Math.sin(3 * u + 2 * v) + 0.7 * Math.sin(-5 * u + 4 * v + 1) + 0.4 * Math.sin(9 * u + 7 * v + 2) + 0.3 * Math.sin(4 * u - 11 * v);
        const i = (y * 256 + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 128 + h * 45;
        img.data[i + 3] = 255;
      }
    c.putImageData(img, 0, 0);
    return normalFromHeight(this.scene, cv, 3);
  }

  private adAtlas() {
    const t = canvasTex(this.scene, "ads_t", 2048, 1024, (c) => {
      ADS.forEach(([title, sub, bg0, bg1, ink, art], i) => {
        const x = (i % 2) * 1024, y = Math.floor(i / 2) * 256;
        c.save();
        c.translate(x, y);
        c.beginPath();
        c.rect(0, 0, 1024, 256);
        c.clip();
        const g = c.createLinearGradient(0, 0, 1024, 256);
        g.addColorStop(0, bg0);
        g.addColorStop(1, bg1);
        c.fillStyle = g;
        c.fillRect(0, 0, 1024, 256);
        // simple poster art on the right hand third
        c.fillStyle = art;
        c.beginPath();
        c.arc(850, 150, 100, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = bg0;
        for (let k = 0; k < 5; k++) c.fillRect(740, 140 + k * 22, 220, 5 + k * 2);
        c.strokeStyle = ink;
        c.lineWidth = 9;
        c.beginPath();
        c.moveTo(860, 250);
        c.quadraticCurveTo(880, 150, 910, 90);
        for (const [dx, dy] of [[-80, 0], [-60, -45], [10, -60], [70, -30], [80, 25]]) {
          c.moveTo(910, 90);
          c.quadraticCurveTo(910 + dx * 0.6, 90 + dy - 20, 910 + dx, 90 + dy + 15);
        }
        c.stroke();
        c.fillStyle = ink;
        c.textBaseline = "alphabetic";
        c.font = "italic 900 108px 'Trebuchet MS', sans-serif";
        c.fillText(title, 44, 142, 660);
        c.font = "600 40px 'Trebuchet MS', sans-serif";
        c.fillText(sub, 48, 208, 640);
        c.restore();
      });
    });
    t.anisotropicFilteringLevel = 16;
    return t;
  }

  private signAtlas() {
    return canvasTex(this.scene, "signs_t", 1024, 1024, (c) => {
      SIGNS.forEach((s, i) => {
        const x = (i % 2) * 512, y = Math.floor(i / 2) * 128;
        c.fillStyle = s[2];
        c.fillRect(x, y, 512, 128);
        c.strokeStyle = s[1];
        c.lineWidth = 6;
        c.strokeRect(x + 10, y + 10, 492, 108);
        c.fillStyle = s[1];
        c.font = `italic 900 ${s[0].length > 12 ? 48 : 62}px 'Trebuchet MS', sans-serif`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.shadowColor = s[1];
        c.shadowBlur = 18;
        c.fillText(s[0], x + 256, y + 68, 470);
        c.shadowBlur = 0;
      });
    });
  }

  glowTexture() {
    const t = canvasTex(this.scene, "glow_t", 128, 128, (c) => {
      const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.35, "rgba(255,255,255,0.45)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, 128, 128);
    }, true);
    t.wrapU = t.wrapV = Texture.CLAMP_ADDRESSMODE;
    return t;
  }

  additive(key: string, tex: Texture) {
    const m = new StandardMaterial(key, this.scene);
    m.disableLighting = true;
    m.emissiveColor = Color3.Black();
    m.diffuseColor = Color3.Black();
    m.opacityTexture = tex;
    m.alphaMode = Constants.ALPHA_ADD;
    m.disableDepthWrite = true;
    m.backFaceCulling = false;
    this.unlit[key] = m;
    return m;
  }
}

export const SIGNS: [string, string, string][] = [
  ["THE FLAMINGO ARMS", "#ff5fae", "#1a0b1f"], ["MAREA HOTEL", "#3ff0ff", "#071a26"], ["CLUB ULTRAVIOLET", "#c07bff", "#0c0618"], ["CAFECITO 305", "#ffd25e", "#2a1206"],
  ["SOLANO SURF CO.", "#7dffcf", "#06211c"], ["PALM & PEARL", "#ffe6f0", "#4a1230"], ["BAYSIDE GRILL", "#ff8b4a", "#1f0d05"], ["NEON TIDE", "#ff3d9a", "#090b1d"],
  ["24/7 MARKET", "#8dff6a", "#0d2009"], ["GULFSTAR FUEL", "#ffe04a", "#0a1c45"], ["VEGA PAWN", "#ff6a5a", "#1c0806"], ["CORAL CLINIC", "#ffffff", "#0b5c70"],
  ["SOLANO P.D.", "#bcd8ff", "#0c1a3c"], ["MANGO TANGO", "#ffb02e", "#2b0a33"], ["DRIFTWOOD BOOKS", "#ffe9c2", "#26170c"], ["PORT SOLANO", "#66c8ff", "#04121f"],
];

/** [headline, strapline, gradient from, gradient to, ink, artwork] */
const ADS: [string, string, string, string, string, string][] = [
  ["SOLANO COLA", "Ice cold since 1962", "#b80f2a", "#f0552e", "#fff6e8", "#ffc43d"],
  ["VISIT THE PIER", "Rides · Lights · Ocean air", "#06466b", "#12a6b5", "#f4fffd", "#ffd873"],
  ["KESTREL 900", "Outrun the sunset", "#111318", "#3a3f4b", "#f4f4f2", "#ff5a2a"],
  ["MAREA HOTEL", "Ocean Mile, from $189", "#f4a7b9", "#ffd9a8", "#3a1840", "#ff6f8d"],
  ["SUNSCREEN 50", "Stay golden, not red", "#f7b31c", "#ffe27a", "#173a57", "#ff7a3d"],
  ["NEON TIDE FM", "101.5 · all night long", "#1a0b3d", "#6b1f8f", "#4ff2ff", "#ff3d9a"],
  ["HALDEN", "The Meridian. Quietly quick.", "#d8dde2", "#8d98a4", "#12161c", "#2b6cb0"],
  ["MANGO TANGO", "Frozen drinks on the sand", "#067a5b", "#7ccf4a", "#fffbe6", "#ffab2e"],
];
