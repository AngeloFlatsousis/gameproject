/**
 * Interior-mapped glazing: every window ray-marches a virtual room behind the glass, so shopfronts and homes
 * show parallax-correct shelves, furniture and ceiling lights without any extra geometry.
 */
import { MaterialDefines, MaterialPluginBase, PBRMaterial, ShaderLanguage, UniformBuffer } from "@babylonjs/core";

/** Night factor shared by all glazing; written by the lighting update. */
export const glazing = { night: 0 };

export class InteriorPlugin extends MaterialPluginBase {
  /** `shop` draws retail interiors plus world-aligned frames and stall risers. */
  constructor(m: PBRMaterial, private shop: boolean) {
    super(m, "Interior", 190, { INTERIOR: false });
    this._enable(true);
  }
  isCompatible() {
    return true;
  }
  prepareDefines(d: MaterialDefines) {
    (d as any).INTERIOR = true;
  }
  getClassName() {
    return "InteriorPlugin";
  }
  getUniforms() {
    return { ubo: [{ name: "roomParams", size: 4, type: "vec4" }], fragment: "uniform vec4 roomParams;" };
  }
  bindForSubMesh(u: UniformBuffer) {
    u.updateFloat4("roomParams", glazing.night, this.shop ? 1 : 0, 0, 0);
  }
  getCustomCode(type: string, lang?: ShaderLanguage) {
    if (type !== "fragment") return null;
    const wgsl = lang === ShaderLanguage.WGSL;
    // one body, two dialects: the maths is identical, only declarations differ
    const body = `
  $v3 wp = $P; $v3 n = normalize($N);
  $v3 t = normalize($v3(n.z, 0.0, -n.x) + $v3(0.00001, 0.0, 0.0));
  $f u = dot(wp, t);
  $v2 size = $v2(3.0, 3.5);
  $v2 cell = floor($v2(u, wp.y) / size);
  $f px = u - cell.x*size.x; $f py = wp.y - cell.y*size.y;
  $v2 id = cell + $v2(floor(dot(wp.xz, n.xz)*0.5)*17.0, 3.0);
  $f h = iHash(id); $f h2 = iHash(id + $v2(7.3, 1.9)); $f h3 = iHash(id + $v2(2.1, 9.4));
  $v3 rd = normalize(wp - $E);
  $v3 d = $v3(dot(rd, t), rd.y, max(-dot(rd, n), 0.04));
  if (abs(d.x) < 0.0001) { d.x = 0.0001; }
  if (abs(d.y) < 0.0001) { d.y = 0.0001; }
  $f shop = $U.y;
  $f depth = 3.4 + 1.6*shop;
  $f tx = -px/d.x; if (d.x > 0.0) { tx = (size.x - px)/d.x; }
  $f ty = -py/d.y; if (d.y > 0.0) { ty = (size.y - py)/d.y; }
  $f tz = depth/d.z;
  $f tm = min(min(tx, ty), tz);
  $v3 q = $v3(px, py, 0.0) + d*tm;
  $v3 wall = mix($v3(0.62, 0.52, 0.40), $v3(0.34, 0.46, 0.50), $f(h > 0.5));
  wall = mix(wall, $v3(0.70, 0.66, 0.60), $f(h3 > 0.6));
  $v3 col = wall;
  $f back = $f(tz <= tm);
  $f along = mix(q.z, q.x, back);
  if (tz <= tm || tm < ty) {
    if (tz > tm) { col = wall*0.62; }
    if (shop > 0.5) {
      $f row = fract(q.y/0.55);
      $f g = iHash($v2(floor(along*5.0), floor(q.y/0.55)) + id);
      if (q.y > 0.35 && q.y < 2.5) {
        col = wall*0.3;
        if (row < 0.3 + g*0.55 && abs(fract(along*5.0) - 0.5) < 0.4) { col = 0.36 + 0.2*cos(6.2831*(g*3.7 + $v3(0.0, 0.33, 0.67))); }
        if (row < 0.08) { col = $v3(0.62, 0.48, 0.30); }
      }
    } else {
      if (back > 0.5 && abs(q.x - 1.5 - (h - 0.5)) < 0.5 && abs(q.y - 1.9) < 0.35) { col = 0.3 + 0.25*cos(6.2831*(h2 + $v3(0.0, 0.3, 0.6) + q.x*0.4)); }
      if (back > 0.5 && abs(q.x - 1.5) < 1.1 && q.y < 0.85) { col = mix($v3(0.16, 0.19, 0.27), $v3(0.42, 0.18, 0.14), $f(h3 > 0.5)); }
    }
  } else if (ty <= tm) {
    if (d.y < 0.0) {
      $v2 tile = floor($v2(q.x, q.z)/0.6);
      col = $v3(0.23, 0.20, 0.17) + 0.06*$f(fract((tile.x + tile.y)*0.5) > 0.25);
    } else {
      col = $v3(0.55, 0.53, 0.50);
      if (abs(fract(q.x/1.5) - 0.5) < 0.2 && abs(fract(q.z/1.7) - 0.5) < 0.09) { col = $v3(2.6, 2.45, 2.1); }
    }
  }
  col = col * (1.0 - 0.45*clamp(q.z/depth, 0.0, 1.0));
  col = col * (0.6 + 0.4*smoothstep(0.0, 0.45, min(q.y, size.y - q.y)));
  $f mid = 1.3/d.z;
  if (shop > 0.5 && mid < tm && h3 > 0.3) {
    $v2 m = $v2(px, py) + d.xy*mid;
    if (m.y < 0.9 && abs(m.x - 1.5) < 0.85) { col = mix($v3(0.30, 0.18, 0.09), $v3(0.62, 0.60, 0.56), $f(h > 0.5)) * (0.55 + 0.45*$f(m.y > 0.78)); }
    $f head = length(($v2(m.x - 0.55 - h2*1.9, (m.y - 1.62)*0.8)));
    if (h2 > 0.45 && (head < 0.13 || (abs(m.x - 0.55 - h2*1.9) < 0.21*smoothstep(0.55, 1.1, m.y) && m.y > 0.9 && m.y < 1.47))) { col = $v3(0.12, 0.12, 0.14); }
  }
  $f lit = $f(h2 > mix(0.55, 0.1, shop));
  $f light = mix(0.5 + 0.35*shop, mix(0.035, 1.25, lit), $U.x);
  $v3 tone = mix($v3(1.0, 0.86, 0.66), $v3(0.84, 0.93, 1.0), $f(h3 > 0.72));
  $f ndv = clamp(-dot(rd, n), 0.0, 1.0);
  gRoom = col * tone * light * (1.0 - 0.75*pow(1.0 - ndv, 4.0));
  $v3 alb = $v3(0.11, 0.14, 0.17);
  gKind = 0.0;
  if (shop > 0.5) {
    if (px < 0.07 || px > 2.93 || (abs(px - 1.5) < 0.03 && py < 2.72) || abs(py - 2.72) < 0.05 || py > 3.22) { gKind = 1.0; alb = $v3(0.028, 0.032, 0.036); }
    if (py < 0.42) { gKind = 2.0; alb = $v3(0.16, 0.15, 0.14) * (0.85 + 0.3*iHash(floor($v2(u*9.0, py*9.0)))); }
  }
  if (abs(n.y) > 0.5) { gKind = 1.0; alb = $v3(0.05, 0.05, 0.055); }
  if (gKind > 0.5) { gRoom = $v3(0.0, 0.0, 0.0); }
  surfaceAlbedo = alb;
`;
    const sub = (map: Record<string, string>) => body.replace(/\$(v3|v2|f|P|N|E|U)\b/g, (_, k) => map[k]);
    if (wgsl) {
      const code = sub({ v3: "vec3f", v2: "vec2f", f: "f32", P: "fragmentInputs.vPositionW", N: "fragmentInputs.vNormalW", E: "scene.vEyePosition.xyz", U: "uniforms.roomParams" })
        // declarations: "vec3f name = …" → "var name = …"
        .replace(/^(\s*)(?:vec3f|vec2f|f32) (\w+) =/gm, "$1var $2 =")
        .replace(/; (?:vec3f|vec2f|f32) (\w+) =/g, "; var $1 =");
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: `
var<private> gRoom: vec3f;
var<private> gKind: f32;
fn iHash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(41.7, 289.3))) * 43758.5453); }
`,
        CUSTOM_FRAGMENT_UPDATE_ALBEDO: `{${code}}`,
        CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
if (gKind < 0.5) { metallicRoughness = vec2f(0.22, 0.045); }
else if (gKind < 1.5) { metallicRoughness = vec2f(0.7, 0.38); }
else { metallicRoughness = vec2f(0.0, 0.75); }
`,
        CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `finalEmissive = finalEmissive + gRoom;`,
      };
    }
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
vec3 gRoom;
float gKind;
float iHash(vec2 p){ return fract(sin(dot(p, vec2(41.7, 289.3))) * 43758.5453); }
`,
      CUSTOM_FRAGMENT_UPDATE_ALBEDO: `{${sub({ v3: "vec3", v2: "vec2", f: "float", P: "vPositionW", N: "vNormalW", E: "vEyePosition.xyz", U: "roomParams" })}}`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
if (gKind < 0.5) metallicRoughness = vec2(0.22, 0.045);
else if (gKind < 1.5) metallicRoughness = vec2(0.7, 0.38);
else metallicRoughness = vec2(0.0, 0.75);
`,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `finalEmissive += gRoom;`,
    };
  }
}
