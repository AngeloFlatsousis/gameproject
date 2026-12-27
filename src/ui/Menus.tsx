import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Game } from "../game/Game";
import type { Preset, Settings } from "../game/settings";
import { fromMap } from "../game/systems/map";

export function Button({ children, onClick, primary, disabled }: { children: ReactNode; onClick: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className={`group block w-64 border-l-4 px-5 py-2.5 text-left font-display text-2xl tracking-wider transition-all disabled:opacity-30 ${
        primary ? "border-pink-500 bg-gradient-to-r from-pink-600/80 to-transparent hover:from-pink-500" : "border-white/30 bg-black/35 hover:border-cyan-300 hover:bg-black/60 hover:pl-7"
      }`}
    >
      {children}
    </button>
  );
}

const CONTROLS: [string, string][] = [
  ["W A S D", "Move / drive"], ["Mouse", "Camera"], ["Wheel", "Camera distance"], ["Shift", "Sprint"], ["Alt / Caps", "Walk"],
  ["Space", "Jump / handbrake"], ["E or F", "Interact, enter and exit vehicles"], ["C", "Camera mode"], ["H", "Headlights"], ["Z / X / B", "Indicators / hazards"],
  ["G", "Horn"], ["R", "Engine on/off"], ["Q", "Car radio"], ["M", "Map and waypoint"], ["T", "Advance time"], ["Y", "Change weather"], ["F3 or P", "Performance overlay"], ["Esc", "Pause"],
];

export function Controls() {
  return (
    <div className="grid grid-cols-1 gap-x-8 gap-y-1.5 text-sm sm:grid-cols-2">
      {CONTROLS.map(([k, v]) => (
        <div key={k} className="flex items-center justify-between gap-4 border-b border-white/10 pb-1">
          <span className="rounded bg-white/15 px-2 py-0.5 font-mono text-xs">{k}</span>
          <span className="text-white/75">{v}</span>
        </div>
      ))}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-4 border-b border-white/10 py-1.5 text-sm">
      <span className="text-white/75">{label}</span>
      {children}
    </label>
  );
}

export function SettingsPanel({ game }: { game: Game }) {
  const [s, setS] = useState<Settings>(game.settings);
  const [tab, setTab] = useState<"graphics" | "audio" | "game">("graphics");
  const [reload, setReload] = useState(false);
  const set = <K extends keyof Settings>(k: K, v: Settings[K], custom = true) => {
    if (k === "textures" || k === "renderer") setReload(true);
    game.applySettings({ ...game.settings, [k]: v, ...(custom ? { preset: "custom" as Preset } : {}) });
    setS(game.settings);
  };
  const select = <K extends keyof Settings>(label: string, k: K, options: [Settings[K], string][], custom = true) => (
    <Row label={label}>
      <select
        className="w-36 rounded bg-zinc-900 px-2 py-1 text-sm ring-1 ring-white/20"
        value={String(s[k])}
        onChange={(e) => set(k, options.find((o) => String(o[0]) === e.target.value)![0], custom)}
      >
        {options.map(([v, n]) => (
          <option key={String(v)} value={String(v)}>
            {n}
          </option>
        ))}
      </select>
    </Row>
  );
  const levels = (names: string[]) => names.map((n, i) => [i as 0 | 1 | 2 | 3, n] as [0 | 1 | 2 | 3, string]);
  const std = levels(["Off", "Medium", "High", "Ultra"]);
  const q = levels(["Low", "Medium", "High", "Ultra"]);
  const toggle = (label: string, k: "bloom" | "motionBlur" | "postfx" | "dof" | "dynamicRes" | "showPerf", custom = true) => (
    <Row label={label}>
      <input type="checkbox" className="h-4 w-4 accent-pink-500" checked={s[k]} onChange={(e) => set(k, e.target.checked, custom)} />
    </Row>
  );
  const slider = (label: string, k: "renderScale" | "viewDistance" | "lodDistance" | "master" | "sfx" | "ambient" | "music" | "sensitivity" | "daySpeed", min: number, max: number, step: number, custom = false) => (
    <Row label={label}>
      <span className="flex items-center gap-2">
        <input type="range" className="w-32 accent-pink-500" min={min} max={max} step={step} value={s[k]} onChange={(e) => set(k, Number(e.target.value), custom)} />
        <span className="w-10 text-right font-mono text-xs">{s[k]}</span>
      </span>
    </Row>
  );

  return (
    <div>
      <div className="mb-3 flex gap-2">
        {(["graphics", "audio", "game"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`px-4 py-1 font-display text-xl uppercase tracking-wider ${tab === t ? "border-b-2 border-pink-500" : "text-white/50"}`}>
            {t}
          </button>
        ))}
      </div>
      {tab === "graphics" && (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            {(["low", "medium", "high", "ultra", "custom"] as Preset[]).map((p) => (
              <button
                key={p}
                onClick={() => {
                  game.applyPreset(p);
                  setS(game.settings);
                  setReload(true);
                }}
                className={`rounded px-3 py-1 text-sm uppercase tracking-wider ${s.preset === p ? "bg-pink-600" : "bg-white/10 hover:bg-white/20"}`}
              >
                {p}
              </button>
            ))}
          </div>
          <div className="grid gap-x-10 md:grid-cols-2">
            <div>
              {select("Display resolution", "resolution", [["native", "Native"], ["2160", "4K (2160p)"], ["1440", "1440p"], ["1080", "1080p"], ["720", "720p"]])}
              {slider("Render scale", "renderScale", 0.5, 1, 0.05, true)}
              {toggle("Dynamic resolution (60 FPS)", "dynamicRes")}
              {select("Frame pacing", "frameCap", [[0, "VSync (browser)"], [60, "Cap 60"], [30, "Cap 30"]], false)}
              {select("Renderer *", "renderer", [["auto", "WebGPU (auto)"], ["webgl2", "WebGL 2"]], false)}
              {select("Shadows", "shadows", std)}
              {select("Texture quality *", "textures", levels(["Procedural", "1K", "1K + 16×AF", "2K"]))}
              {select("Reflections", "reflections", std)}
              {select("Ambient occlusion", "ao", std)}
            </div>
            <div>
              {select("Volumetric light", "volumetrics", std)}
              {select("Clouds", "clouds", q)}
              {select("Particles", "particles", q)}
              {select("Anti-aliasing", "aa", levels(["Off", "FXAA", "FXAA + MSAA 4×", "FXAA + MSAA 8×"]))}
              {toggle("Post-processing (grade, grain, lens)", "postfx")}
              {toggle("Bloom", "bloom")}
              {toggle("Motion blur", "motionBlur")}
              {toggle("Depth of field", "dof")}
              {slider("View distance", "viewDistance", 300, 1600, 50, true)}
              {slider("Detail (LOD) distance", "lodDistance", 120, 450, 10, true)}
            </div>
          </div>
          {reload && (
            <div className="mt-3 flex items-center gap-3 text-xs text-amber-200">
              * Texture and renderer changes apply after a reload.
              <button className="rounded bg-amber-500/30 px-3 py-1" onClick={() => location.reload()}>
                Reload now
              </button>
            </div>
          )}
        </>
      )}
      {tab === "audio" && (
        <div className="max-w-md">
          {slider("Master", "master", 0, 1, 0.05)}
          {slider("Effects and vehicles", "sfx", 0, 1, 0.05)}
          {slider("Ambience and weather", "ambient", 0, 1, 0.05)}
          {slider("Music", "music", 0, 1, 0.05)}
        </div>
      )}
      {tab === "game" && (
        <div className="max-w-md">
          {slider("Mouse sensitivity", "sensitivity", 0.2, 3, 0.1)}
          {slider("Day speed", "daySpeed", 0, 10, 0.5)}
          {toggle("Performance overlay", "showPerf", false)}
        </div>
      )}
    </div>
  );
}

export function MapScreen({ game, onClose }: { game: Game; onClose: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) game.drawFullMap(ref.current);
  }, [game]);
  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-slate-950/80 p-4 backdrop-blur">
      <div className="font-display text-3xl tracking-[0.3em]">PORT SOLANO</div>
      <canvas
        ref={ref}
        className="max-h-[75vh] max-w-full cursor-crosshair rounded-lg border border-white/20 shadow-2xl"
        onClick={(e) => {
          const c = ref.current!;
          const r = c.getBoundingClientRect();
          const [x, z] = fromMap(((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height);
          game.setWaypoint(x, z);
          game.drawFullMap(c);
        }}
      />
      <div className="flex flex-wrap items-center justify-center gap-5 text-xs text-white/75">
        <span>
          <b className="text-pink-400">●</b> Objective
        </span>
        <span>
          <b className="text-amber-300">●</b> Coastline Sprint
        </span>
        <span>
          <b className="text-cyan-300">●</b> Waypoint (click to set or clear)
        </span>
        <span>
          <b>●</b> You
        </span>
        <button className="rounded bg-white/15 px-4 py-1.5 hover:bg-white/25" onClick={onClose}>
          Close (M)
        </button>
      </div>
    </div>
  );
}
