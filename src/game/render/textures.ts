/** Procedural canvas textures (always available) + bundled Poly Haven / ambientCG CC0 PBR sets. */
import { DynamicTexture, Scene, Texture } from "@babylonjs/core";
import { rng } from "../util";
import { asset } from "../assets";

export function canvasTex(scene: Scene, name: string, w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, alpha = false) {
  const t = new DynamicTexture(name, { width: w, height: h }, scene, true);
  const c = t.getContext() as unknown as CanvasRenderingContext2D;
  draw(c);
  t.update(true);
  t.hasAlpha = alpha;
  // DynamicTexture clamps by default; surfaces need to tile
  t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
  t.anisotropicFilteringLevel = 8;
  return t;
}

export function noiseFill(c: CanvasRenderingContext2D, w: number, h: number, base: [number, number, number], vary: number, seed: number, cells = 0) {
  const r = rng(seed);
  const img = c.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const n = (r() - 0.5) * vary;
    img.data[i * 4] = base[0] + n;
    img.data[i * 4 + 1] = base[1] + n;
    img.data[i * 4 + 2] = base[2] + n;
    img.data[i * 4 + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  for (let i = 0; i < cells; i++) {
    const v = r() > 0.5 ? 255 : 0;
    c.fillStyle = `rgba(${v},${v},${v},${0.02 + r() * 0.04})`;
    c.beginPath();
    c.arc(r() * w, r() * h, 3 + r() * r() * w * 0.12, 0, Math.PI * 2);
    c.fill();
  }
}

/** Tangent-space normal map from a grayscale height canvas. */
export function normalFromHeight(scene: Scene, src: HTMLCanvasElement | OffscreenCanvas, strength: number) {
  const w = src.width, h = src.height;
  const d = (src.getContext("2d") as CanvasRenderingContext2D).getImageData(0, 0, w, h).data;
  return canvasTex(scene, "nrm", w, h, (c) => {
    const out = c.createImageData(w, h);
    const at = (x: number, y: number) => d[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
        const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
        const l = Math.hypot(dx, dy, 1);
        const i = (y * w + x) * 4;
        out.data[i] = (dx / l) * 127 + 128;
        out.data[i + 1] = (dy / l) * 127 + 128;
        out.data[i + 2] = (1 / l) * 127 + 128;
        out.data[i + 3] = 255;
      }
    c.putImageData(out, 0, 0);
  });
}

export interface PbrSet {
  albedo: Texture;
  normal: Texture;
  arm: Texture;
}

export function loadTex(scene: Scene, path: string): Promise<Texture | null> {
  return new Promise((resolve) => {
    const t: Texture = new Texture(asset(path), scene, false, true, Texture.TRILINEAR_SAMPLINGMODE, () => {
      t.anisotropicFilteringLevel = 16;
      resolve(t);
    }, () => {
      console.warn("texture missing", path);
      t.dispose();
      resolve(null);
    });
  });
}

/** Poly Haven CC0 surface set bundled in public/assets/textures. */
export async function loadPolyHaven(scene: Scene, slug: string, res: "1k" | "2k"): Promise<PbrSet | null> {
  const s = res === "1k" ? "_1k" : "";
  const [albedo, normal, arm] = await Promise.all(["diff", "nor", "arm"].map((n) => loadTex(scene, `assets/textures/${slug}/${n}${s}.jpg`)));
  if (!albedo || !normal || !arm) return null;
  return { albedo, normal, arm };
}
