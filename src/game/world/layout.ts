/** Port Solano: road grid, districts, key locations, ground height and collision. */
export const BLOCK = 90;
export const ROAD_HALF = 8;
export const SIDEWALK = 4;
export const IMIN = -5, IMAX = 4, JMIN = -5, JMAX = 5; // road line indices
export const CANAL_X = -135, CANAL_HALF = 16;
export const WATER_Y = -1.35;
export const BOUNDS = { x0: -462, x1: 432, z0: -462, z1: 462 };

export type District =
  | "downtown" | "commercial" | "residential" | "industrial" | "beach" | "marina" | "canal" | "park" | "gas" | "parking" | "club" | "clinic" | "police";

export function districtOf(i: number, j: number): District {
  const k = `${i},${j}`;
  if (i === -2) return "canal";
  if (i === 3) return j <= -4 ? "marina" : j === 0 ? "club" : "beach";
  if (k === "0,-2" || k === "-4,1" || k === "-3,3" || k === "1,1") return "park";
  if (k === "1,-2" || k === "-3,0" || k === "1,3") return "gas";
  if (k === "2,-2" || k === "-1,0") return "parking";
  if (k === "-1,-1") return "clinic";
  if (k === "-1,2") return "police";
  if (i <= -3 && j <= -4) return "industrial";
  if (i <= -3) return "residential";
  if (i >= 0 && j >= -1 && j <= 2) return "downtown";
  return "commercial";
}

export const DISTRICT_NAMES: Record<District, string> = {
  downtown: "Downtown Solano", commercial: "Little Marisol", residential: "Westwood Keys", industrial: "Ironside Yards",
  beach: "Ocean Mile", marina: "Halcyon Marina", canal: "Azul Canal", park: "Flamingo Gardens", gas: "Midtown", parking: "Arts Quarter",
  club: "Ocean Mile · Nightlife", clinic: "Coral Heights", police: "Civic Center",
};

export function districtAt(x: number, z: number) {
  if (x > 362) return "Solano Beach";
  const i = Math.floor(x / BLOCK), j = Math.floor(z / BLOCK);
  if (i < IMIN || i >= IMAX || j < JMIN || j >= JMAX) return "Outskirts";
  return DISTRICT_NAMES[districtOf(i, j)];
}

export const PLACES = {
  spawn: { x: 281, z: 26 },
  club: { x: 284, z: 45 },
  marinaCar: { x: 283, z: -405 },
  warehouse: { x: -315, z: -368 },
  safehouse: { x: 300, z: -315 },
  clinic: { x: -45, z: -10 },
  police: { x: -45, z: 190 },
};

export function groundHeight(x: number, _z: number) {
  return x > 369 ? Math.max(-3, -(x - 369) * 0.028) : 0;
}

export interface Box {
  x0: number; z0: number; x1: number; z1: number; h: number;
}
export interface Hit {
  x: number; z: number; nx: number; nz: number; depth: number;
}

const CELL = 24;
export class Colliders {
  private grid = new Map<number, Box[]>();
  private key(i: number, j: number) {
    return (i + 500) * 1000 + j + 500;
  }
  add(x0: number, z0: number, x1: number, z1: number, h = 100) {
    const b = { x0, z0, x1, z1, h };
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const k = this.key(i, j);
        let l = this.grid.get(k);
        if (!l) this.grid.set(k, (l = []));
        l.push(b);
      }
  }
  post(x: number, z: number, r: number) {
    this.add(x - r, z - r, x + r, z + r, 6);
  }
  /** Push a circle out of all boxes; returns the deepest contact or null. Mutates p. */
  resolve(p: { x: number; z: number }, r: number, y = 0): Hit | null {
    let best: Hit | null = null;
    const i = Math.floor(p.x / CELL), j = Math.floor(p.z / CELL);
    for (let a = i - 1; a <= i + 1; a++)
      for (let b = j - 1; b <= j + 1; b++) {
        const l = this.grid.get(this.key(a, b));
        if (!l) continue;
        for (const c of l) {
          if (y > c.h) continue;
          const cx = Math.max(c.x0, Math.min(p.x, c.x1)), cz = Math.max(c.z0, Math.min(p.z, c.z1));
          let dx = p.x - cx, dz = p.z - cz;
          const d2 = dx * dx + dz * dz;
          if (d2 >= r * r) continue;
          let depth: number;
          if (d2 > 1e-8) {
            const d = Math.sqrt(d2);
            dx /= d;
            dz /= d;
            depth = r - d;
          } else {
            const e = [p.x - c.x0, c.x1 - p.x, p.z - c.z0, c.z1 - p.z];
            const m = Math.min(...e);
            const k = e.indexOf(m);
            dx = k === 0 ? -1 : k === 1 ? 1 : 0;
            dz = k === 2 ? -1 : k === 3 ? 1 : 0;
            depth = m + r;
          }
          p.x += dx * depth;
          p.z += dz * depth;
          if (!best || depth > best.depth) best = { x: cx, z: cz, nx: dx, nz: dz, depth };
        }
      }
    return best;
  }
  /** Distance along a segment to the first box taller than the ray (for the camera and line of sight). */
  raycast(x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number) {
    for (let t = 0.3; t < max; t += 0.3) {
      const px = x + dx * t, py = y + dy * t, pz = z + dz * t;
      const l = this.grid.get(this.key(Math.floor(px / CELL), Math.floor(pz / CELL)));
      if (!l) continue;
      for (const c of l) if (py < c.h && px > c.x0 && px < c.x1 && pz > c.z0 && pz < c.z1) return t;
    }
    return max;
  }
}
