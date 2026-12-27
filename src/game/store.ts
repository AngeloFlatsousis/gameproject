/** Tiny external store: the engine writes at ~10Hz, React subscribes. */
export type Screen = "loading" | "menu" | "playing" | "paused" | "map" | "dead";

export interface HudState {
  screen: Screen;
  progress: number;
  loadingText: string;
  health: number;
  cash: number;
  wanted: number;
  speed: number;
  gear: string;
  rpm: number;
  inVehicle: boolean;
  vehicleName: string;
  vehicleHealth: number;
  objective: string;
  missionName: string;
  distance: number;
  prompt: string;
  toast: string;
  banner: string;
  clock: string;
  weather: string;
  district: string;
  indicator: number;
  headlights: boolean;
  perf: { fps: number; ms: number; draws: number; meshes: number; particles: number; backend: string; mem: string; res: string; output: string } | null;
  hasSave: boolean;
  error: string;
  pointerLocked: boolean;
}

let state: HudState = {
  screen: "loading", progress: 0, loadingText: "Starting engine", health: 100, cash: 250, wanted: 0, speed: 0, gear: "N",
  rpm: 0, inVehicle: false, vehicleName: "", vehicleHealth: 100, objective: "", missionName: "", distance: 0, prompt: "",
  toast: "", banner: "", clock: "17:30", weather: "Partly Cloudy", district: "", indicator: 0, headlights: false, perf: null,
  hasSave: false, error: "", pointerLocked: false,
};
const listeners = new Set<() => void>();
export const hud = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  set(patch: Partial<HudState>) {
    let changed = false;
    for (const k in patch) {
      const key = k as keyof HudState;
      if (state[key] !== patch[key]) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  },
};
