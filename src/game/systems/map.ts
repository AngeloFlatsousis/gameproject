/** Pre-rendered city map shared by the minimap and the full-screen map. */
import { BLOCK, CANAL_HALF, CANAL_X, districtOf, IMAX, IMIN, JMAX, JMIN, PLACES, ROAD_HALF } from "../world/layout";

export const MAP = { x0: -480, x1: 460, z0: -470, z1: 470, scale: 1.2 };
export const toMap = (x: number, z: number): [number, number] => [(x - MAP.x0) * MAP.scale, (MAP.z1 - z) * MAP.scale];
export const fromMap = (u: number, v: number): [number, number] => [u / MAP.scale + MAP.x0, MAP.z1 - v / MAP.scale];

export function buildBaseMap() {
  const c = document.createElement("canvas");
  c.width = (MAP.x1 - MAP.x0) * MAP.scale;
  c.height = (MAP.z1 - MAP.z0) * MAP.scale;
  const g = c.getContext("2d")!;
  const rect = (x0: number, z0: number, x1: number, z1: number, fill: string) => {
    const [u0, v0] = toMap(x0, z1), [u1, v1] = toMap(x1, z0);
    g.fillStyle = fill;
    g.fillRect(u0, v0, u1 - u0, v1 - v0);
  };
  rect(MAP.x0, MAP.z0, MAP.x1, MAP.z1, "#1c2b24");
  rect(368, MAP.z0, 415, MAP.z1, "#8a7a57");
  rect(415, MAP.z0, MAP.x1, MAP.z1, "#12475e");
  rect(CANAL_X - CANAL_HALF, MAP.z0, CANAL_X + CANAL_HALF, MAP.z1, "#155e75");
  const fill: Record<string, string> = {
    downtown: "#4a5168", commercial: "#4c4658", residential: "#33503a", industrial: "#4f4a40", beach: "#6b4762", marina: "#155e75",
    park: "#2f6b42", gas: "#5d5236", parking: "#414750", club: "#7a2f78", clinic: "#2f5b66", police: "#2f3f6b",
  };
  for (let i = IMIN; i < IMAX; i++)
    for (let j = JMIN; j < JMAX; j++) {
      const t = districtOf(i, j);
      if (t === "canal") continue;
      rect(i * BLOCK + ROAD_HALF, j * BLOCK + ROAD_HALF, (i + 1) * BLOCK - ROAD_HALF, (j + 1) * BLOCK - ROAD_HALF, fill[t]);
      if (t === "marina") for (const z of [j * BLOCK + 14, j * BLOCK + 45, j * BLOCK + 76]) rect(i * BLOCK + 8, z - 2, (i + 1) * BLOCK - 8, z + 2, "#9b8464");
    }
  for (let i = IMIN; i <= IMAX; i++) rect(i * BLOCK - ROAD_HALF, JMIN * BLOCK - ROAD_HALF, i * BLOCK + ROAD_HALF, JMAX * BLOCK + ROAD_HALF, "#c9c6d6");
  for (let j = JMIN; j <= JMAX; j++) rect(IMIN * BLOCK - ROAD_HALF, j * BLOCK - ROAD_HALF, IMAX * BLOCK + ROAD_HALF, j * BLOCK + ROAD_HALF, "#c9c6d6");
  g.font = "bold 24px sans-serif";
  g.textAlign = "center";
  const label = (t: string, x: number, z: number) => {
    const [u, v] = toMap(x, z);
    g.fillStyle = "rgba(0,0,0,0.65)";
    g.fillText(t, u + 1, v + 1);
    g.fillStyle = "#fff";
    g.fillText(t, u, v);
  };
  label("DOWNTOWN", 135, 45);
  label("WESTWOOD KEYS", -315, 45);
  label("IRONSIDE YARDS", -315, -405);
  label("OCEAN MILE", 315, 225);
  label("HALCYON MARINA", 315, -370);
  label("AZUL CANAL", -135, -225);
  label("LITTLE MARISOL", 45, -315);
  label("CLINIC", PLACES.clinic.x, -60);
  label("POLICE", PLACES.police.x, 225);
  label("CLUB UV", 315, 45);
  return c;
}

/** Manhattan route along the street grid. */
export function route(ax: number, az: number, bx: number, bz: number): [number, number][] {
  const snap = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v / BLOCK))) * BLOCK;
  const sx = snap(ax, IMIN, IMAX), sz = snap(az, JMIN, JMAX);
  const ex = snap(bx, IMIN, IMAX), ez = snap(bz, JMIN, JMAX);
  return [[ax, az], [sx, sz], [ex, sz], [ex, ez], [bx, bz]];
}
