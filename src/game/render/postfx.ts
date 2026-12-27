/**
 * HDR chain: composite pass (AO, contact + cloud shadows, screen-space reflections on wet ground and water,
 * motion blur, height fog, god rays, lens flare) followed by Babylon's bloom / ACES / FXAA / grain pipeline.
 */
import {
  Camera, ColorCurves, Constants, DefaultRenderingPipeline, DepthOfFieldEffectBlurLevel, DepthRenderer, Effect,
  ImageProcessingConfiguration, Matrix, PostProcess, RawTexture, Scene, Texture, Vector2, Vector3, Vector4, Color3,
} from "@babylonjs/core";
import type { Settings } from "../settings";

/** Half resolution pass: horizon style ambient occlusion plus one bounce of screen space indirect light. */
const GI_FS = `
precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler; uniform sampler2D depthSampler;
uniform mat4 camWorld;
uniform vec2 tanHalf; uniform vec2 texel;
uniform float samples;

float depthAt(vec2 uv){ return textureLod(depthSampler, uv, 0.0).r; }
vec3 viewPos(vec2 uv, float z){ return vec3((uv*2.0-1.0)*tanHalf*z, z); }

void main(){
  vec2 uv = vUV;
  float z = depthAt(uv);
  if (z <= 0.0 || z > 220.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 0.0); return; }
  vec3 vp = viewPos(uv, z);
  vec2 dx = vec2(texel.x, 0.0), dy = vec2(0.0, texel.y);
  vec3 r = viewPos(uv+dx, depthAt(uv+dx)) - vp, l = vp - viewPos(uv-dx, depthAt(uv-dx));
  vec3 t = viewPos(uv+dy, depthAt(uv+dy)) - vp, b = vp - viewPos(uv-dy, depthAt(uv-dy));
  vec3 cr = cross(abs(t.z) < abs(b.z) ? t : b, abs(r.z) < abs(l.z) ? r : l);
  // thin foliage can give a degenerate basis; a NaN here would bloom into black blocks
  if (dot(cr, cr) < 1e-14) { gl_FragColor = vec4(0.0); return; }
  vec3 vn = normalize(cr);
  if (dot(vn, vp) > 0.0) vn = -vn;
  // interleaved gradient noise resolves cleanly under the bilateral upsample
  float jitter = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float radius = clamp(1.8/(z*tanHalf.y), texel.y*4.0, 0.22);
  float occ = 0.0;
  vec3 gi = vec3(0.0);
  for (int i = 0; i < 28; i++) {
    if (float(i) >= samples) break;
    float a = (float(i) + jitter) * 2.39996 + jitter*6.2831;
    float s = (float(i)+jitter)/samples;
    vec2 o = vec2(cos(a)*tanHalf.y/tanHalf.x, sin(a)) * radius * (0.04 + 0.96*s*s);
    vec2 q = uv + o;
    if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) continue;
    vec3 d = viewPos(q, depthAt(q)) - vp;
    float d2 = dot(d,d);
    float ndl = max(0.0, dot(vn, d)/sqrt(d2+1e-4) - 0.08);
    occ += ndl / (1.0 + d2*0.9);
    gi += clamp(textureLod(textureSampler, q, 0.0).rgb, vec3(0.0), vec3(4.0)) * ndl * smoothstep(9.0, 0.6, d2);
  }
  float fade = 1.0 - smoothstep(150.0, 220.0, z);
  gl_FragColor = vec4(gi/samples*fade, clamp(occ/samples*2.6, 0.0, 0.85)*fade);
}
`;

const FS = `
precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler; uniform sampler2D depthSampler; uniform sampler2D noiseTex;
uniform mat4 camWorld; uniform mat4 viewMat; uniform mat4 prevVP;
uniform vec2 tanHalf; uniform vec2 texel;
uniform vec3 camPos; uniform vec3 sunDir; uniform vec3 sunColor; uniform vec3 fogColor; uniform vec3 sunUV;
uniform vec4 fogP;   // density, height falloff, weather fog, sun scatter
uniform vec4 fxP;    // ao samples, ssr steps, god ray samples, motion blur
uniform vec4 wx;     // wetness, rain, time, cloud cover
uniform vec4 lightP; // contact shadow strength, cloud shadow strength, god ray strength, flash

float wHash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float wNoise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(wHash(i), wHash(i+vec2(1.0,0.0)), f.x), mix(wHash(i+vec2(0.0,1.0)), wHash(i+vec2(1.0,1.0)), f.x), f.y); }

float depthAt(vec2 uv){ return textureLod(depthSampler, uv, 0.0).r; }
vec3 viewPos(vec2 uv, float z){ return vec3((uv*2.0-1.0)*tanHalf*z, z); }
// a single NaN / Inf pixel would be smeared into a black block by bloom
vec3 finite(vec3 c){ return vec3(c.r >= 0.0 && c.r < 2000.0 ? c.r : 0.0, c.g >= 0.0 && c.g < 2000.0 ? c.g : 0.0, c.b >= 0.0 && c.b < 2000.0 ? c.b : 0.0); }
vec2 projectView(vec3 v){ return v.xy/(v.z*tanHalf)*0.5+0.5; }
#ifdef SSGI
uniform sampler2D sceneSampler;
#define SCENE sceneSampler
#else
#define SCENE textureSampler
#endif

void main(){
  vec2 uv = vUV;
  float z = depthAt(uv);
  bool sky = z > 4000.0 || z <= 0.0;
  if (sky) z = 4000.0;
  vec3 vp = viewPos(uv, z);
  vec3 wp = (camWorld * vec4(vp,1.0)).xyz;
  vec3 ray = normalize(wp - camPos);
  vec3 col = finite(textureLod(SCENE, uv, 0.0).rgb);
  float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233)))*43758.5453);

  // camera motion blur by reprojection (skips the near field so the player and car stay sharp)
  if (fxP.w > 0.001 && z > 9.0) {
    vec4 pc = prevVP * vec4(wp,1.0);
    vec2 vel = (uv - (pc.xy/pc.w*0.5+0.5)) * fxP.w;
    float l = length(vel);
    if (l > texel.x*1.5) {
      vel *= min(l, 0.022)/l;
      vec3 acc = col;
      for (int i = 1; i <= 7; i++) acc += textureLod(SCENE, uv - vel*((float(i)+jitter-0.5)/7.0 - 0.5), 0.0).rgb;
      col = acc/8.0;
    }
  }

  if (!sky) {
    // normal from depth, choosing the closer neighbour to keep edges clean
    vec2 dx = vec2(texel.x, 0.0), dy = vec2(0.0, texel.y);
    vec3 r = viewPos(uv+dx, depthAt(uv+dx)) - vp, l = vp - viewPos(uv-dx, depthAt(uv-dx));
    vec3 t = viewPos(uv+dy, depthAt(uv+dy)) - vp, b = vp - viewPos(uv-dy, depthAt(uv-dy));
    vec3 ex = abs(r.z) < abs(l.z) ? r : l;
    vec3 ey = abs(t.z) < abs(b.z) ? t : b;
    vec3 cr = cross(ey, ex);
    vec3 vn = dot(cr, cr) > 1e-14 ? normalize(cr) : vec3(0.0, 0.0, -1.0);
    if (dot(vn, vp) > 0.0) vn = -vn;
    vec3 wn = normalize((camWorld * vec4(vn,0.0)).xyz);

#ifdef SSGI
    // depth aware upsample of the half resolution occlusion / bounce buffer
    {
      vec4 acc = vec4(0.0);
      float total = 0.0;
      for (int i = -2; i <= 1; i++) for (int j = -2; j <= 1; j++) {
        vec2 o = (vec2(float(i), float(j)) + 0.5) * texel * 2.0;
        float dz = abs(depthAt(uv+o) - z);
        float w = 1.0 / (1.0 + dz*dz*400.0/(z*z*0.04 + 1.0)) + 0.0005;
        acc += textureLod(textureSampler, uv+o, 0.0) * w;
        total += w;
      }
      acc /= total;
      col *= 1.0 - acc.a*0.92;
      col += acc.rgb * (col*1.3 + 0.025);
    }
#endif

    // short screen-space contact shadows toward the sun
    if (lightP.x > 0.01 && z < 45.0 && dot(wn, sunDir) > 0.05) {
      vec3 ld = (viewMat * vec4(sunDir,0.0)).xyz;
      for (int i = 1; i <= 8; i++) {
        vec3 q = vp + vn*0.03 + ld*(float(i)+jitter)*0.075;
        vec2 quv = projectView(q);
        float dz = q.z - depthAt(quv);
        if (dz > 0.035 && dz < 0.35) { col *= 1.0 - lightP.x*(1.0 - float(i)/10.0); break; }
      }
    }

    // moving cloud shadows
    if (lightP.y > 0.01) {
      vec2 cp = wp.xz*0.006 + vec2(wx.z*0.02, wx.z*0.008);
      float n = wNoise(cp)*0.65 + wNoise(cp*2.7)*0.35;
      col *= 1.0 - lightP.y * smoothstep(0.75 - wx.w*0.5, 0.95 - wx.w*0.4, n);
    }

    // screen-space reflections: wet ground, puddles and water
    bool water = abs(wp.y + 1.35) < 0.28 && wn.y > 0.8;
    bool wetGround = wx.x > 0.02 && abs(wp.y) < 0.2 && wn.y > 0.85;
    if (fxP.y > 0.5 && (water || wetGround)) {
      vec3 n = vec3(0.0,1.0,0.0);
      float strength = 1.0;
      if (water) {
        n = normalize(vec3((wNoise(wp.xz*1.3 + wx.z)-0.5)*0.09, 1.0, (wNoise(wp.xz*1.3 - wx.z + 7.0)-0.5)*0.09));
        strength = 0.85;
      } else {
        float puddle = smoothstep(0.52, 0.66, wNoise(wp.xz*0.11)*0.7 + wNoise(wp.xz*0.43)*0.3);
        float rough = (1.0-puddle)*0.11 + wx.y*0.018;
        n = normalize(vec3((wNoise(wp.xz*9.0 + wx.z*wx.y*6.0)-0.5)*rough, 1.0, (wNoise(wp.xz*9.0 + 31.0 - wx.z*wx.y*6.0)-0.5)*rough));
        strength = wx.x * mix(0.28, 1.0, puddle);
      }
      vec3 R = reflect(ray, n);
      float fres = 0.04 + 0.96*pow(1.0 - clamp(-dot(ray, n), 0.0, 1.0), 4.0);
      vec3 o = (viewMat * vec4(wp + n*0.04, 1.0)).xyz;
      vec3 d = (viewMat * vec4(R, 0.0)).xyz;
      float stepLen = 0.25 + z*0.008;
      float tt = stepLen*(0.3+jitter*0.7);
      float prev = 0.0;
      for (int i = 0; i < 64; i++) {
        if (float(i) >= fxP.y) break;
        vec3 q = o + d*tt;
        if (q.z < 0.3) break;
        vec2 quv = projectView(q);
        if (quv.x < 0.0 || quv.x > 1.0 || quv.y < 0.0 || quv.y > 1.0) break;
        float sd = depthAt(quv);
        float diff = q.z - sd;
        if (sd < 4000.0 && diff > 0.0 && diff < stepLen*1.8 + 0.4) {
          // refine
          float lo = prev, hi = tt;
          for (int k = 0; k < 5; k++) {
            float m = (lo+hi)*0.5; vec3 mq = o + d*m;
            if (mq.z - depthAt(projectView(mq)) > 0.0) hi = m; else lo = m;
          }
          quv = projectView(o + d*hi);
          vec2 edge = smoothstep(vec2(0.0), vec2(0.08), quv) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - quv);
          vec3 rc = textureLod(SCENE, quv, 0.0).rgb;
          col = mix(col, rc, clamp(fres*strength*edge.x*edge.y*1.25, 0.0, 0.92));
          break;
        }
        prev = tt;
        stepLen *= 1.09;
        tt += stepLen;
      }
    }
  }

  // humid height fog with forward scattering
  float dist = sky ? 1500.0 : length(wp - camPos);
  float cs = max(dot(ray, sunDir), 0.0);
  float h = max((camPos.y + (sky ? max(ray.y,0.0)*350.0 : wp.y))*0.5, 0.0);
  float dens = fogP.x * exp(-h*fogP.y) + fogP.z;
  float f = 1.0 - exp(-dist*dens);
  if (sky) f *= clamp(fogP.z*220.0 + (1.0 - smoothstep(0.0, 0.25, ray.y))*0.25, 0.0, 1.0);
  vec3 ins = fogColor + sunColor * pow(cs, 7.0) * fogP.w;
  col = mix(col, ins, clamp(f, 0.0, 0.97));

  // god rays + flare, occluded by scene depth
  if (lightP.z > 0.001 && sunUV.z > 0.0 && fxP.z > 0.5) {
    vec2 delta = (sunUV.xy - uv) / fxP.z;
    float len = length(sunUV.xy - uv);
    delta *= min(1.0, 0.75/max(len, 0.001));
    vec2 p = uv + delta*jitter;
    float acc = 0.0, decay = 1.0;
    for (int i = 0; i < 64; i++) {
      if (float(i) >= fxP.z) break;
      float d = depthAt(p);
      float inside = step(0.0,p.x)*step(p.x,1.0)*step(0.0,p.y)*step(p.y,1.0);
      acc += step(3000.0, d) * decay * inside;
      decay *= 1.0 - 1.6/fxP.z;
      p += delta;
    }
    vec2 asp = vec2(tanHalf.x/tanHalf.y, 1.0);
    float prox = exp(-length((uv - sunUV.xy)*asp)*2.6);
    col += sunColor * (acc/fxP.z) * prox * lightP.z;
    float sunVis = step(3000.0, depthAt(clamp(sunUV.xy, 0.0, 1.0))) * step(0.0,sunUV.x)*step(sunUV.x,1.0)*step(0.0,sunUV.y)*step(sunUV.y,1.0);
    vec2 axis = vec2(0.5) - sunUV.xy;
    for (int i = 1; i <= 4; i++) {
      vec2 g = sunUV.xy + axis * (float(i)*0.48);
      float rad = 0.025 + 0.02*float(i);
      float ring = smoothstep(rad, rad*0.7, length((uv-g)*asp));
      col += sunColor * vec3(1.0 - 0.15*float(i), 0.7, 0.4 + 0.15*float(i)) * ring * 0.016 * sunVis * lightP.z;
    }
  }
  col += vec3(0.18,0.2,0.3) * lightP.w * (sky ? 0.3 : 1.0) * (0.3 + col);
  gl_FragColor = vec4(finite(col), 1.0);
}
`;

export interface PostState {
  sunDir: Vector3;
  sunColor: Color3;
  fogColor: Color3;
  fogDensity: number;
  weatherFog: number;
  sunScatter: number;
  wetness: number;
  rain: number;
  time: number;
  cover: number;
  contact: number;
  cloudShadow: number;
  godStrength: number;
  flash: number;
  speed: number;
  exposure: number;
}

export class PostFX {
  private composite: PostProcess | null = null;
  private gi: PostProcess | null = null;
  pipeline: DefaultRenderingPipeline | null = null;
  private depth: DepthRenderer;
  private prevVP = new Matrix();
  private curVP = new Matrix();
  private ao = 12;
  private ssr = 32;
  private god = 40;
  private mb = 1;
  state!: PostState;

  constructor(private scene: Scene, private camera: Camera, private noise: RawTexture) {
    Effect.ShadersStore.ntCompositeFragmentShader = FS;
    Effect.ShadersStore.ntGiFragmentShader = GI_FS;
    this.depth = scene.enableDepthRenderer(camera, false, true, Texture.NEAREST_SAMPLINGMODE, true);
    this.depth.getDepthMap().activeCamera = camera;
  }

  apply(s: Settings) {
    this.gi?.dispose(this.camera);
    this.gi = null;
    this.composite?.dispose(this.camera);
    this.pipeline?.dispose();
    this.composite = null;
    this.ao = [0, 10, 16, 24][s.ao];
    this.ssr = [0, 20, 32, 52][s.reflections];
    this.god = [0, 20, 36, 56][s.volumetrics];
    this.mb = s.motionBlur ? 0.55 : 0;
    const engine = this.scene.getEngine();
    const samples = s.aa >= 3 ? 8 : s.aa >= 2 ? 4 : 1;
    if (this.ao) {
      // its input is the full resolution scene; it renders into the composite's half size input
      const gi = new PostProcess("gi", "ntGi", {
        uniforms: ["camWorld", "tanHalf", "texel", "samples"],
        samplers: ["depthSampler"],
        size: 1,
        camera: this.camera,
        samplingMode: Texture.BILINEAR_SAMPLINGMODE,
        engine,
        textureType: Constants.TEXTURETYPE_HALF_FLOAT,
      });
      gi.samples = samples;
      gi.onApply = (e) => {
        const cam = this.camera;
        const th = Math.tan(cam.fov / 2);
        e.setTexture("depthSampler", this.depth.getDepthMap());
        e.setMatrix("camWorld", cam.getWorldMatrix());
        e.setVector2("tanHalf", new Vector2(th * engine.getAspectRatio(cam), th));
        e.setVector2("texel", new Vector2(1 / engine.getRenderWidth(), 1 / engine.getRenderHeight()));
        e.setFloat("samples", this.ao);
      };
      this.gi = gi;
    }
    const pp = new PostProcess("composite", "ntComposite", {
      uniforms: ["camWorld", "viewMat", "prevVP", "tanHalf", "texel", "camPos", "sunDir", "sunColor", "fogColor", "sunUV", "fogP", "fxP", "wx", "lightP"],
      samplers: ["depthSampler", "noiseTex", "sceneSampler"],
      size: this.gi ? 0.5 : 1,
      defines: this.gi ? "#define SSGI" : undefined,
      camera: this.camera,
      samplingMode: Texture.BILINEAR_SAMPLINGMODE,
      engine,
      textureType: Constants.TEXTURETYPE_HALF_FLOAT,
    });
    pp.samples = this.gi ? 1 : samples;
    pp.onApply = (e) => {
      const cam = this.camera;
      const st = this.state;
      if (!st) return;
      const view = cam.getViewMatrix();
      const proj = cam.getProjectionMatrix();
      view.multiplyToRef(proj, this.curVP);
      const th = Math.tan(cam.fov / 2);
      const asp = engine.getAspectRatio(cam);
      e.setTexture("depthSampler", this.depth.getDepthMap());
      e.setTexture("noiseTex", this.noise);
      if (this.gi) e.setTextureFromPostProcess("sceneSampler", this.gi);
      e.setMatrix("camWorld", cam.getWorldMatrix());
      e.setMatrix("viewMat", view);
      e.setMatrix("prevVP", this.prevVP);
      e.setVector2("tanHalf", new Vector2(th * asp, th));
      e.setVector2("texel", new Vector2(1 / engine.getRenderWidth(), 1 / engine.getRenderHeight()));
      e.setVector3("camPos", cam.globalPosition);
      e.setVector3("sunDir", st.sunDir);
      e.setColor3("sunColor", st.sunColor);
      e.setColor3("fogColor", st.fogColor);
      const far = cam.globalPosition.add(st.sunDir.scale(1000));
      const sv = Vector3.TransformCoordinates(far, view);
      e.setVector3("sunUV", new Vector3((sv.x / (sv.z * th * asp)) * 0.5 + 0.5, (sv.y / (sv.z * th)) * 0.5 + 0.5, sv.z > 0 ? 1 : 0));
      e.setVector4("fogP", new Vector4(st.fogDensity, 0.028, st.weatherFog, st.sunScatter));
      e.setVector4("fxP", new Vector4(this.ao, this.ssr, this.god, this.mb * Math.min(1, 0.35 + st.speed / 30)));
      e.setVector4("wx", new Vector4(st.wetness, st.rain, st.time, st.cover));
      e.setVector4("lightP", new Vector4(s.ao >= 2 ? st.contact : 0, s.shadows ? st.cloudShadow : 0, st.godStrength, st.flash));
    };
    pp.onAfterRender = () => this.prevVP.copyFrom(this.curVP);
    this.composite = pp;

    const p = new DefaultRenderingPipeline("fx", true, this.scene, [this.camera]);
    p.samples = 1;
    p.fxaaEnabled = s.aa >= 1;
    p.bloomEnabled = s.bloom;
    p.bloomThreshold = 0.95;
    p.bloomWeight = 0.26;
    p.bloomKernel = s.aa >= 2 ? 80 : 48;
    p.bloomScale = 0.5;
    p.imageProcessingEnabled = true;
    const ip = p.imageProcessing;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    ip.contrast = 1.14;
    ip.exposure = 1;
    const curves = new ColorCurves();
    curves.globalSaturation = 12;
    curves.shadowsHue = 215;
    curves.shadowsDensity = 14;
    curves.highlightsHue = 35;
    curves.highlightsDensity = 12;
    ip.colorCurves = curves;
    ip.colorCurvesEnabled = s.postfx;
    ip.vignetteEnabled = s.postfx;
    ip.vignetteWeight = 1.7;
    ip.vignetteStretch = 0.4;
    p.chromaticAberrationEnabled = s.postfx;
    if (s.postfx) {
      p.chromaticAberration.aberrationAmount = 0.6;
      p.chromaticAberration.radialIntensity = 1.2;
    }
    p.grainEnabled = s.postfx;
    if (s.postfx) {
      p.grain.intensity = 2;
      p.grain.animated = true;
    }
    p.sharpenEnabled = s.postfx;
    if (s.postfx) p.sharpen.edgeAmount = 0.24 + (1 - s.renderScale) * 0.4;
    p.depthOfFieldEnabled = s.dof;
    if (s.dof) {
      p.depthOfFieldBlurLevel = DepthOfFieldEffectBlurLevel.Low;
      p.depthOfField.focalLength = 60;
      p.depthOfField.fStop = 2.8;
      p.depthOfField.focusDistance = 8000;
    }
    this.pipeline = p;
  }

  update(state: PostState) {
    this.state = state;
    // the depth target does not follow render-scale or window changes by itself
    const engine = this.scene.getEngine();
    const map = this.depth.getDepthMap();
    const w = engine.getRenderWidth(), h = engine.getRenderHeight();
    const size = map.getSize();
    if (size.width !== w || size.height !== h) map.resize({ width: w, height: h });
    if (this.pipeline) this.pipeline.imageProcessing.exposure = state.exposure;
  }
}
