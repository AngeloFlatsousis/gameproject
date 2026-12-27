import { useEffect, useRef } from "react";
import type { Game } from "../game/Game";
import type { HudState } from "../game/store";

export default function Hud({ game, s }: { game: Game; s: HudState }) {
  const map = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = map.current;
    if (!c) return;
    const size = Math.round(220 * Math.min(2, window.devicePixelRatio || 1));
    c.width = c.height = size;
    game.minimap = c;
    return () => {
      game.minimap = null;
    };
  }, [game]);
  const rpmArc = 2 * Math.PI * 58 * 0.75;

  return (
    <div className="pointer-events-none absolute inset-0 select-none text-white">
      {/* objective */}
      <div className="absolute left-6 top-5 max-w-[min(30rem,60vw)] hud-shadow">
        <div className="text-[11px] font-bold uppercase tracking-[0.35em] text-pink-400">{s.missionName}</div>
        <div className="mt-1 text-lg font-medium leading-snug">{s.objective}</div>
        {s.distance > 0 && <div className="text-sm text-cyan-200">{s.distance} m</div>}
      </div>

      {/* status */}
      <div className="absolute right-6 top-5 text-right hud-shadow">
        <div className="font-display text-4xl tabular-nums leading-none">{s.clock}</div>
        <div className="mt-1 text-xs uppercase tracking-[0.25em] text-white/80">
          {s.weather} · {s.district}
        </div>
        <div className="mt-2 font-display text-3xl tabular-nums text-emerald-300">${s.cash.toLocaleString()}</div>
        <div className="mt-1 flex justify-end gap-1 text-2xl">
          {[1, 2, 3, 4, 5].map((n) => (
            <span key={n} className={n <= s.wanted ? "animate-pulse text-amber-300" : "text-white/20"}>
              ★
            </span>
          ))}
        </div>
      </div>

      {/* minimap + health */}
      <div className="absolute bottom-5 left-6">
        <div className="relative h-[180px] w-[180px] overflow-hidden rounded-full border-2 border-white/70 shadow-[0_8px_30px_rgba(0,0,0,0.55)] md:h-[220px] md:w-[220px]">
          <canvas ref={map} className="h-full w-full" />
          <div className="absolute inset-0 rounded-full shadow-[inset_0_0_30px_rgba(0,0,0,0.6)]" />
        </div>
        <div className="mt-2 h-2 w-[180px] overflow-hidden rounded-full bg-black/50 md:w-[220px]">
          <div className={`h-full transition-all ${s.health > 30 ? "bg-emerald-400" : "bg-red-500"}`} style={{ width: `${Math.max(0, s.health)}%` }} />
        </div>
        {s.inVehicle && (
          <div className="mt-1 h-1.5 w-[180px] overflow-hidden rounded-full bg-black/50 md:w-[220px]">
            <div className="h-full bg-sky-400" style={{ width: `${s.vehicleHealth}%` }} />
          </div>
        )}
      </div>

      {/* speedometer */}
      {s.inVehicle && (
        <div className="absolute bottom-5 right-6 flex flex-col items-center hud-shadow">
          <div className="relative h-36 w-36">
            <svg viewBox="0 0 140 140" className="h-full w-full rotate-[135deg]">
              <circle cx="70" cy="70" r="58" fill="rgba(5,8,20,0.45)" stroke="rgba(255,255,255,0.18)" strokeWidth="6" strokeDasharray={`${rpmArc} 999`} />
              <circle cx="70" cy="70" r="58" fill="none" stroke={s.rpm > 0.85 ? "#ff4d6d" : "#3ff0ff"} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${rpmArc * s.rpm} 999`} />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <div className="font-display text-5xl tabular-nums leading-none">{s.speed}</div>
              <div className="text-[10px] tracking-[0.3em] text-white/70">MPH</div>
              <div className="mt-1 text-sm font-bold text-pink-300">{s.gear}</div>
            </div>
          </div>
          <div className="mt-1 flex items-center gap-3 text-xs uppercase tracking-widest">
            <span className={s.indicator === -1 || s.indicator === 2 ? "animate-pulse text-amber-300" : "text-white/25"}>◀</span>
            <span>{s.vehicleName}</span>
            <span className={s.indicator === 1 || s.indicator === 2 ? "animate-pulse text-amber-300" : "text-white/25"}>▶</span>
          </div>
          <div className={`text-[10px] tracking-widest ${s.headlights ? "text-cyan-300" : "text-white/40"}`}>HEADLIGHTS [H]</div>
        </div>
      )}

      {s.prompt && (
        <div className="absolute bottom-[18%] left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/20 bg-black/55 px-5 py-2 text-sm backdrop-blur">{s.prompt}</div>
      )}
      {s.toast && <div className="absolute left-1/2 top-24 -translate-x-1/2 rounded bg-black/45 px-4 py-1.5 text-sm uppercase tracking-widest">{s.toast}</div>}
      {s.banner && s.screen !== "dead" && (
        <div className="absolute left-1/2 top-[30%] w-[min(52rem,90vw)] -translate-x-1/2 text-center font-display text-3xl tracking-wide hud-shadow">{s.banner}</div>
      )}
      {!s.pointerLocked && s.screen === "playing" && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[11px] text-white/60 hud-shadow">Click to capture the mouse, or drag to look · Esc pause · M map</div>
      )}
      {s.screen === "dead" && (
        <div className="absolute inset-0 flex items-center justify-center bg-red-950/40 backdrop-grayscale">
          <div className="font-display text-7xl tracking-[0.15em] text-white hud-shadow">{s.banner}</div>
        </div>
      )}
    </div>
  );
}

export function Perf({ s }: { s: HudState }) {
  const p = s.perf;
  if (!p) return null;
  const rows = [
    ["FPS", p.fps], ["Frame", `${p.ms} ms`], ["Draw calls", p.draws], ["Active meshes", p.meshes], ["Particles", p.particles],
    ["Backend", p.backend], ["Internal", p.res], ["Display", p.output], ["Memory", p.mem],
  ];
  return (
    <div className="pointer-events-none absolute left-6 top-28 z-10 rounded-lg border border-white/10 bg-black/70 px-3 py-2 font-mono text-[11px] text-lime-300">
      {rows.map(([k, v]) => (
        <div key={k as string} className="flex justify-between gap-6">
          <span className="text-white/60">{k}</span>
          <span>{v}</span>
        </div>
      ))}
    </div>
  );
}
