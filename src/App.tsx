import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Game } from "./game/Game";
import { asset, missingAssets } from "./game/assets";
import { hud } from "./game/store";
import Hud, { Perf } from "./ui/Hud";
import { Button, Controls, MapScreen, SettingsPanel } from "./ui/Menus";

type Panel = "none" | "settings" | "controls";

/** Only present on the hosted preview; local copies don't contain it, so the link stays hidden there. */
const ZIP = "NeonTide-PortSolano.zip";

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [panel, setPanel] = useState<Panel>("none");
  const s = useSyncExternalStore(hud.subscribe, hud.get);
  const [hasZip, setHasZip] = useState(false);

  useEffect(() => {
    missingAssets([ZIP]).then((gone) => setHasZip(!gone.length));
  }, []);

  useEffect(() => {
    const el = document.createElement("div");
    el.style.cssText = "position:absolute;inset:0";
    host.current!.appendChild(el);
    const g = new Game(el);
    setGame(g);
    (window as unknown as { __game: Game }).__game = g;
    g.init().catch((e) => {
      console.error(e);
      hud.set({ error: e instanceof Error ? e.message : String(e) });
    });
    return () => {
      g.dispose();
      el.remove();
    };
  }, []);

  useEffect(() => {
    if (s.screen === "playing") setPanel("none");
  }, [s.screen]);

  const panelBox = panel !== "none" && game && (
    <div className="max-h-[86vh] w-[min(56rem,92vw)] overflow-y-auto rounded-xl border border-white/10 bg-slate-950/85 p-6 shadow-2xl backdrop-blur-md">
      {panel === "settings" ? <SettingsPanel game={game} /> : <Controls />}
      <button className="mt-4 rounded bg-white/15 px-5 py-1.5 text-sm hover:bg-white/25" onClick={() => setPanel("none")}>
        ← Back
      </button>
    </div>
  );

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-black font-sans text-white">
      <div ref={host} className="absolute inset-0" />

      {game && (s.screen === "playing" || s.screen === "dead") && <Hud game={game} s={s} />}
      <Perf s={s} />

      {hasZip && s.screen !== "playing" && (
        <a href={asset(ZIP)} download={ZIP} className="absolute bottom-4 right-4 z-50 rounded-lg bg-cyan-400 px-5 py-3 text-sm font-bold text-slate-950 shadow-lg hover:bg-cyan-300">
          ⬇ Download PC version (.zip)
        </a>
      )}

      {s.screen === "loading" && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-end bg-[radial-gradient(ellipse_at_50%_35%,#3b1152_0%,#0b0820_55%,#000_100%)] pb-[12vh]">
          <div className="mb-auto mt-[22vh] text-center">
            <div className="title-gradient font-display text-7xl tracking-[0.12em] md:text-9xl">NEON TIDE</div>
            <div className="mt-2 text-xs uppercase tracking-[0.6em] text-cyan-200/80">Port Solano</div>
          </div>
          {s.error ? (
            <div className="max-w-lg px-6 text-center text-red-300">
              The game could not start: {s.error}
              <br />
              <button className="mt-3 rounded bg-white/15 px-4 py-2" onClick={() => location.reload()}>
                Retry
              </button>
            </div>
          ) : (
            <div className="w-[min(30rem,80vw)]">
              <div className="h-1 overflow-hidden rounded bg-white/15">
                <div className="h-full bg-gradient-to-r from-pink-500 to-cyan-300 transition-all duration-300" style={{ width: `${s.progress * 100}%` }} />
              </div>
              <div className="mt-2 text-center text-xs uppercase tracking-[0.3em] text-white/60">{s.loadingText}</div>
            </div>
          )}
        </div>
      )}

      {s.screen === "menu" && game && (
        <div className="absolute inset-0 z-20 flex items-center bg-gradient-to-r from-black/80 via-black/30 to-transparent px-[6vw]">
          {panel === "none" ? (
            <div>
              <div className="title-gradient font-display text-6xl leading-none tracking-wider md:text-8xl">NEON TIDE</div>
              <div className="mb-8 mt-1 text-xs uppercase tracking-[0.55em] text-cyan-200">An open-world story in Port Solano</div>
              <div className="space-y-2">
                <Button primary onClick={() => game.newGame()}>
                  PLAY
                </Button>
                <Button disabled={!s.hasSave} onClick={() => game.continueGame()}>
                  CONTINUE
                </Button>
                <Button onClick={() => setPanel("settings")}>SETTINGS</Button>
                <Button onClick={() => setPanel("controls")}>CONTROLS</Button>
              </div>
              <div className="mt-8 max-w-sm text-xs leading-relaxed text-white/55">
                WASD to move · E to take any car · M for the map. Assets: Poly Haven &amp; ambientCG (CC0), Microsoft Rocketbox (MIT), Khronos Car Concept (CC-BY 4.0). Full list in CREDITS.md.
              </div>
            </div>
          ) : (
            panelBox
          )}
        </div>
      )}

      {s.screen === "paused" && game && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm">
          {panel === "none" ? (
            <div className="space-y-2">
              <div className="mb-4 font-display text-6xl tracking-[0.2em]">PAUSED</div>
              <Button primary onClick={() => game.resume()}>
                RESUME
              </Button>
              <Button onClick={() => game.openMap()}>MAP</Button>
              <Button onClick={() => setPanel("settings")}>SETTINGS</Button>
              <Button onClick={() => setPanel("controls")}>CONTROLS</Button>
              <Button onClick={() => game.save()}>SAVE GAME</Button>
              <Button disabled={!s.hasSave} onClick={() => (game.load(), game.resume())}>
                LOAD GAME
              </Button>
              <Button onClick={() => game.toMenu()}>MAIN MENU</Button>
              {s.toast && <div className="pt-2 text-sm text-emerald-300">{s.toast}</div>}
            </div>
          ) : (
            panelBox
          )}
        </div>
      )}

      {s.screen === "map" && game && <MapScreen game={game} onClose={() => game.resume()} />}
    </div>
  );
}
