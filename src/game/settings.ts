export type Level = 0 | 1 | 2 | 3;
export type Preset = "low" | "medium" | "high" | "ultra" | "custom";

export interface Settings {
  preset: Preset;
  renderer: "auto" | "webgl2";
  resolution: "native" | "2160" | "1440" | "1080" | "720";
  renderScale: number;
  dynamicRes: boolean;
  frameCap: 0 | 60 | 30;
  shadows: Level;
  textures: Level;
  reflections: Level;
  ao: Level;
  volumetrics: Level;
  particles: Level;
  aa: Level;
  clouds: Level;
  postfx: boolean;
  bloom: boolean;
  motionBlur: boolean;
  dof: boolean;
  viewDistance: number;
  lodDistance: number;
  master: number;
  sfx: number;
  ambient: number;
  music: number;
  sensitivity: number;
  showPerf: boolean;
  daySpeed: number;
}

type Gfx = Pick<
  Settings,
  | "renderScale" | "shadows" | "textures" | "reflections" | "ao" | "volumetrics" | "particles"
  | "aa" | "clouds" | "postfx" | "bloom" | "motionBlur" | "dof" | "viewDistance" | "lodDistance" | "dynamicRes"
>;

export const PRESETS: Record<Exclude<Preset, "custom">, Gfx> = {
  low: { renderScale: 0.6, shadows: 0, textures: 0, reflections: 0, ao: 0, volumetrics: 0, particles: 0, aa: 1, clouds: 0, postfx: false, bloom: true, motionBlur: false, dof: false, viewDistance: 450, lodDistance: 150, dynamicRes: true },
  medium: { renderScale: 0.8, shadows: 1, textures: 1, reflections: 1, ao: 1, volumetrics: 1, particles: 1, aa: 1, clouds: 1, postfx: true, bloom: true, motionBlur: false, dof: false, viewDistance: 650, lodDistance: 210, dynamicRes: true },
  high: { renderScale: 0.9, shadows: 2, textures: 2, reflections: 2, ao: 2, volumetrics: 2, particles: 2, aa: 2, clouds: 2, postfx: true, bloom: true, motionBlur: true, dof: false, viewDistance: 900, lodDistance: 280, dynamicRes: true },
  ultra: { renderScale: 1, shadows: 3, textures: 3, reflections: 3, ao: 3, volumetrics: 3, particles: 3, aa: 2, clouds: 3, postfx: true, bloom: true, motionBlur: true, dof: false, viewDistance: 1400, lodDistance: 360, dynamicRes: true },
};

export const DEFAULTS: Settings = {
  preset: "ultra",
  renderer: "auto",
  resolution: "native",
  frameCap: 0,
  ...PRESETS.ultra,
  master: 0.7,
  sfx: 0.8,
  ambient: 0.7,
  music: 0.5,
  sensitivity: 1,
  showPerf: false,
  daySpeed: 1,
};

const KEY = "neontide.settings.v2";
export function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}
export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}
