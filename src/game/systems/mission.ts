/** Story job "Low Tide" plus a repeatable time-trial along the coast. */
import { PLACES } from "../world/layout";

export interface MissionIO {
  playerX: number;
  playerZ: number;
  inMissionCar: boolean;
  inAnyCar: boolean;
  speed: number;
  wanted: number;
  carHealth: number;
  interact: boolean;
  toast(t: string): void;
  banner(t: string): void;
  reward(n: number): void;
  setWanted(n: number): void;
  ensureMissionCar(): void;
  missionCarPos(): { x: number; z: number; health: number } | null;
}

export interface Marker {
  x: number;
  z: number;
}

const STEPS = [
  "Meet Nico outside Club Ultraviolet",
  "Collect the red Stiletto GT at Halcyon Marina",
  "Drive to the warehouse in Ironside Yards",
  "Hold still while the crew loads the cargo",
  "Lose the police",
  "Deliver the Stiletto to the safehouse on Ocean Mile",
];

export const RACE: Marker[] = [
  { x: 270, z: 0 }, { x: 270, z: 180 }, { x: 360, z: 270 }, { x: 360, z: -90 }, { x: 180, z: -180 }, { x: 90, z: -90 }, { x: 180, z: 0 }, { x: 270, z: 0 },
];
export const RACE_START = { x: 270, z: -54 };

export class Missions {
  stage = 0;
  done = false;
  private timer = 0;
  race = -1;
  raceTime = 0;
  bestTime = 0;

  get name() {
    if (this.race >= 0) return "Coastline Sprint";
    return this.done ? "Free Roam" : "Low Tide";
  }

  objective(io: MissionIO) {
    if (this.race >= 0) return `Checkpoint ${this.race + 1}/${RACE.length} · ${this.raceTime.toFixed(1)}s`;
    if (this.done) return `Explore Port Solano. Sprint start on Ocean Drive${this.bestTime ? ` · best ${this.bestTime.toFixed(1)}s` : ""}`;
    if (this.stage === 3) return `${STEPS[3]} · ${Math.max(0, 6 - this.timer).toFixed(0)}s`;
    if ((this.stage === 2 || this.stage === 5) && !io.inMissionCar) return "Get back in the red Stiletto";
    return STEPS[this.stage];
  }

  marker(io: MissionIO): Marker | null {
    if (this.race >= 0) return RACE[this.race];
    if (this.done) return RACE_START;
    const car = io.missionCarPos();
    switch (this.stage) {
      case 0:
        return PLACES.club;
      case 1:
        return car ?? PLACES.marinaCar;
      case 2:
        return io.inMissionCar ? PLACES.warehouse : (car ?? PLACES.marinaCar);
      case 3:
        return PLACES.warehouse;
      case 4:
        return null;
      default:
        return io.inMissionCar ? PLACES.safehouse : (car ?? PLACES.safehouse);
    }
  }

  prompt(io: MissionIO) {
    const near = (p: Marker, r: number) => Math.hypot(io.playerX - p.x, io.playerZ - p.z) < r;
    if (!this.done && this.stage === 0 && !io.inAnyCar && near(PLACES.club, 3.2)) return "Press E to talk to Nico";
    if (this.race < 0 && io.inAnyCar && near(RACE_START, 6)) return "Press E to start the Coastline Sprint";
    return "";
  }

  update(dt: number, io: MissionIO): boolean {
    const near = (p: Marker, r: number) => Math.hypot(io.playerX - p.x, io.playerZ - p.z) < r;
    if (this.race >= 0) {
      this.raceTime += dt;
      if (!io.inAnyCar) {
        this.race = -1;
        io.toast("Sprint abandoned");
      } else if (near(RACE[this.race], 11)) {
        this.race++;
        io.toast("Checkpoint");
        if (this.race >= RACE.length) {
          const prize = this.raceTime < 75 ? 2000 : 800;
          if (!this.bestTime || this.raceTime < this.bestTime) this.bestTime = this.raceTime;
          io.banner(`SPRINT COMPLETE  ${this.raceTime.toFixed(1)}s  +$${prize}`);
          io.reward(prize);
          this.race = -1;
        }
      }
      return false;
    }
    if (io.interact && io.inAnyCar && near(RACE_START, 6)) {
      this.race = 0;
      this.raceTime = 0;
      io.banner("COASTLINE SPRINT — GO!");
      return true;
    }
    if (this.done) return false;
    if (this.stage >= 1 && this.stage <= 5) {
      io.ensureMissionCar();
      const car = io.missionCarPos();
      if (car && car.health <= 0) {
        io.banner("JOB FAILED — the car was wrecked");
        this.stage = 0;
        return false;
      }
    }
    switch (this.stage) {
      case 0:
        if (io.interact && !io.inAnyCar && near(PLACES.club, 3.2)) {
          this.stage = 1;
          io.ensureMissionCar();
          io.banner("NICO: “Red Stiletto, south end of the marina. Don't scratch it.”");
          return true;
        }
        break;
      case 1:
        if (io.inMissionCar) {
          this.stage = 2;
          io.banner("NICO: “Good. Now take it to my people in Ironside.”");
        }
        break;
      case 2:
        if (io.inMissionCar && near(PLACES.warehouse, 8) && io.speed < 4) {
          this.stage = 3;
          this.timer = 0;
        }
        break;
      case 3:
        if (io.inMissionCar && near(PLACES.warehouse, 12) && io.speed < 3) this.timer += dt;
        else if (!near(PLACES.warehouse, 14)) this.stage = 2;
        if (this.timer > 6) {
          this.stage = 4;
          io.setWanted(2);
          io.banner("NICO: “Somebody talked! Shake those cops!”");
        }
        break;
      case 4:
        if (io.wanted === 0) {
          this.stage = 5;
          io.banner("NICO: “Clean. Bring her home to Ocean Mile.”");
        }
        break;
      case 5:
        if (io.inMissionCar && near(PLACES.safehouse, 8) && io.speed < 3) {
          if (io.wanted > 0) break;
          this.done = true;
          const pay = 5000 + Math.round(io.carHealth * 30);
          io.reward(pay);
          io.banner(`LOW TIDE — COMPLETE  +$${pay}`);
        }
        break;
    }
    return false;
  }
}
