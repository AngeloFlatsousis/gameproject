/** Engine bootstrap, simulation loop and gameplay orchestration. Independent of React. */
import {
  AbstractMesh, CascadedShadowGenerator, Color3, Color4, DirectionalLight, Engine, FreeCamera, HemisphericLight, Matrix, Mesh,
  MeshBuilder, PBRMaterial, PointLight, Quaternion, ReflectionProbe, Scene, SceneInstrumentation, SpotLight, Vector3, WebGPUEngine, type AbstractEngine,
} from "@babylonjs/core";
import { Input } from "./input";
import { asset, missingAssets } from "./assets";
import { hud, Screen } from "./store";
import { loadSettings, PRESETS, Preset, saveSettings, Settings } from "./settings";
import { env, Materials } from "./render/materials";
import { glazing } from "./render/interior";
import { Atmosphere, Sky, WeatherParams } from "./render/sky";
import { PostFX } from "./render/postfx";
import { Particles } from "./render/particles";
import { World } from "./world/world";
import { BOUNDS, districtAt, groundHeight, PLACES } from "./world/layout";
import { Avatar } from "./actors/avatar";
import { PeopleLibrary } from "./actors/people";
import { Scenery } from "./world/scenery";
import { Birds } from "./world/wildlife";
import { Landmarks } from "./world/landmarks";
import { ContactShadows } from "./render/contact";
import { Pedestrians } from "./actors/peds";
import { FleetRenderer, PAINTS } from "./vehicles/models";
import { Car, Traffic } from "./vehicles/traffic";
import { Impact, Vehicle } from "./vehicles/physics";
import { GameAudio } from "./systems/audio";
import { PhysicsProps } from "./systems/havok";
import { MissionIO, Missions, RACE_START } from "./systems/mission";
import { buildBaseMap, MAP, route, toMap } from "./systems/map";
import { angleDiff, clamp, damp, lerp, smooth } from "./util";

export const WEATHERS: { name: string; p: WeatherParams }[] = [
  { name: "Clear", p: { cover: 0.18, rain: 0, fog: 0, storm: 0, wind: 0.25 } },
  { name: "Partly Cloudy", p: { cover: 0.46, rain: 0, fog: 0, storm: 0, wind: 0.4 } },
  { name: "Overcast", p: { cover: 0.82, rain: 0, fog: 0.0008, storm: 0.1, wind: 0.5 } },
  { name: "Light Rain", p: { cover: 0.85, rain: 0.3, fog: 0.0016, storm: 0.2, wind: 0.5 } },
  { name: "Heavy Rain", p: { cover: 0.94, rain: 0.78, fog: 0.0035, storm: 0.45, wind: 0.8 } },
  { name: "Thunderstorm", p: { cover: 1, rain: 1, fog: 0.0045, storm: 1, wind: 1.1 } },
  { name: "Fog", p: { cover: 0.55, rain: 0, fog: 0.014, storm: 0, wind: 0.12 } },
];

const SAVE = "neontide.save.v1";
const SURFACES = [
  "asphalt_02", "concrete_pavement", "concrete_wall_008", "pavement_03", "leafy_grass", "aerial_beach_01", "painted_plaster_wall",
  "red_brick_03", "wood_planks_grey", "roof_09", "corrugated_iron", "gravel_concrete_03", "palm_tree_bark", "bark_brown_02",
];

export class Game {
  settings: Settings = loadSettings();
  private canvas!: HTMLCanvasElement;
  private engine!: AbstractEngine;
  private scene!: Scene;
  private camera!: FreeCamera;
  private backend = "WebGL2";
  private input!: Input;
  private mats!: Materials;
  private atm = new Atmosphere();
  private sky!: Sky;
  private post!: PostFX;
  private fx!: Particles;
  private world!: World;
  private avatar!: Avatar;
  private people!: PeopleLibrary;
  private scenery = new Scenery();
  private landmarks!: Landmarks;
  private contact!: ContactShadows;
  private birds!: Birds;
  private peds!: Pedestrians;
  private fleet!: FleetRenderer;
  private traffic!: Traffic;
  private props: PhysicsProps | null = null;
  audio = new GameAudio();
  private missions = new Missions();
  private sun!: DirectionalLight;
  private hemi!: HemisphericLight;
  private head!: SpotLight;
  private lampLights: PointLight[] = [];
  private shadows: CascadedShadowGenerator | null = null;
  private shadowDirty = 0;
  private casters = new Set<AbstractMesh>();
  private carProbe: ReflectionProbe | null = null;
  private carProbePos = new Vector3(1e9, 0, 0);
  private carProbeKey = "";
  private instr!: SceneInstrumentation;
  private pools!: Mesh;
  private carPools!: Mesh;
  private carPoolBuf = new Float32Array(32 * 16);
  private beacon!: Mesh;

  screen: Screen = "loading";
  private time = 0;
  hours = 17.6;
  private weatherIndex = 1;
  private weather: WeatherParams = { ...WEATHERS[1].p };
  private weatherTimer = 200;
  private flash = 0;
  private flashTimer = 8;

  private p = { x: PLACES.spawn.x, y: 0, z: PLACES.spawn.z, yaw: Math.PI / 2, vx: 0, vz: 0, vy: 0, speed: 0, grounded: true, fall: 0 };
  private car: Car | null = null;
  private health = 100;
  private cash = 250;
  private wanted = 0;
  private hiddenTime = 0;
  private bustTime = 0;
  private hurtCooldown = 0;
  private deadTimer = 0;
  private cam = { yaw: Math.PI / 2 + 0.15, pitch: 0.16, mode: 0, idle: 9, shake: 0, fov: 1, pos: new Vector3(), target: new Vector3(), dist: 5 };
  private entering: { car: Car; t: number } | null = null;
  private missionCar: Car | null = null;
  waypoint: { x: number; z: number } | null = null;
  private toastTimer = 0;
  private bannerTimer = 0;
  private hudTimer = 0;
  private autosave = 30;
  private pausedAt = 0;
  private stepPhase = 0;
  private lastFrame = 0;
  private frameMs = 16.6;
  private dyn = 1;
  private dynTimer = 0;
  private baseMap!: HTMLCanvasElement;
  minimap: HTMLCanvasElement | null = null;
  private disposed = false;
  private resizeHandler = () => this.resize();

  constructor(private host: HTMLElement) {}

  // ---------------------------------------------------------------- boot
  private async createEngine() {
    const make = () => {
      const c = document.createElement("canvas");
      c.style.cssText = "width:100%;height:100%;display:block;outline:none;touch-action:none";
      c.tabIndex = 0;
      this.host.replaceChildren(c);
      return c;
    };
    this.canvas = make();
    let webgpu = this.settings.renderer === "auto" && (await WebGPUEngine.IsSupportedAsync.catch(() => false));
    if (webgpu) {
      // without its shader compilers WebGPU still starts, but every GLSL shader fails and the screen stays dark
      const gone = await missingAssets(["vendor/glslang.js", "vendor/glslang.wasm", "vendor/twgsl.js", "vendor/twgsl.wasm"]);
      if (gone.length) console.warn(`WebGPU disabled, missing: ${gone.join(", ")}`);
      webgpu = !gone.length;
    }
    if (webgpu) {
      try {
        const e = new WebGPUEngine(this.canvas, { antialias: true, stencil: true, powerPreference: "high-performance", setMaximumLimits: true });
        await Promise.race([
          // shader compilers ship with the game so WebGPU needs no CDN
          e.initAsync(
            { jsPath: asset("vendor/glslang.js"), wasmPath: asset("vendor/glslang.wasm") },
            { jsPath: asset("vendor/twgsl.js"), wasmPath: asset("vendor/twgsl.wasm") },
          ), new Promise((_, rej) => setTimeout(() => rej(new Error("WebGPU init timeout")), 12000))]);
        this.engine = e;
        this.backend = "WebGPU";
        // a lost device (driver reset, out of memory) would leave a black screen: restart on WebGL2 instead.
        // "Renderer: Auto" in Settings switches back.
        e.onContextLostObservable.addOnce(() => {
          if (this.disposed) return;
          this.save(true);
          saveSettings({ ...this.settings, renderer: "webgl2" });
          location.reload();
        });
        return;
      } catch (err) {
        console.warn("WebGPU unavailable, falling back to WebGL2", err);
        this.canvas = make();
      }
    }
    this.engine = new Engine(this.canvas, true, { stencil: true, powerPreference: "high-performance" }, false);
    if ((this.engine as Engine).webGLVersion < 2) throw new Error("WebGL 2 is required.");
  }

  private async progress(f: number, text: string) {
    hud.set({ progress: f, loadingText: text });
    await new Promise((r) => setTimeout(r, 16));
  }

  async init() {
    hud.set({ screen: "loading", error: "" });
    await this.progress(0.03, "Initialising renderer");
    const gone = await missingAssets(SURFACES.map((s) => `assets/textures/${s}/diff.jpg`));
    if (gone.length) throw new Error(`${gone.length} texture sets are missing from public/assets/textures (first: ${gone[0]}). Restore them with scripts/fetch-assets.mjs.`);
    await this.createEngine();
    if (this.disposed) return;
    const scene = (this.scene = new Scene(this.engine));
    scene.clearColor = new Color4(0.02, 0.02, 0.04, 1);
    scene.skipPointerMovePicking = true;
    scene.constantlyUpdateMeshUnderPointer = false;
    const camera = (this.camera = new FreeCamera("cam", new Vector3(320, 20, -60), scene));
    camera.minZ = 0.25;
    camera.maxZ = 3200;
    camera.fov = 1;
    camera.rotationQuaternion = null;
    camera.inputs.clear();
    this.instr = new SceneInstrumentation(scene);

    this.sun = new DirectionalLight("sun", new Vector3(-0.4, -0.7, 0.3), scene);
    this.sun.position = new Vector3(100, 200, -80);
    this.hemi = new HemisphericLight("hemi", new Vector3(0.1, 1, 0.15), scene);
    this.head = new SpotLight("headlight", new Vector3(0, -50, 0), new Vector3(0, -0.1, 1), 1.25, 8, scene);
    this.head.diffuse = new Color3(1, 0.93, 0.8);
    this.head.range = 48;
    this.head.intensity = 0;
    for (let i = 0; i < 3; i++) {
      const l = new PointLight(`lampLight${i}`, new Vector3(0, -50, 0), scene);
      l.diffuse = new Color3(1, 0.72, 0.42);
      l.range = 24;
      l.intensity = 0;
      this.lampLights.push(l);
    }

    await this.progress(0.1, "Forging materials");
    this.mats = new Materials(scene);
    this.sky = new Sky(scene, this.atm);
    scene.environmentTexture = this.sky.probe.cubeTexture;

    await this.progress(0.16, "Laying out Port Solano");
    this.world = new World(scene, this.mats, this.scenery, (meshes, add) => meshes.forEach((m) => this.setCaster(m, add)));
    this.world.generate();
    await this.progress(0.3, "Raising the skyline");
    this.world.realise();
    this.sky.buildWater();
    this.landmarks = new Landmarks(scene, this.mats, this.world.colliders);

    await this.progress(0.33, "Planting and dressing the streets");
    await this.scenery.load(scene, this.mats, (f) => hud.set({ progress: 0.33 + f * 0.1 }));
    await this.progress(0.43, "Casting the city");
    this.people = new PeopleLibrary(scene);
    try {
      await this.people.load((f) => hud.set({ progress: 0.43 + f * 0.05 }));
    } catch (e) {
      console.warn("Character assets unavailable", e);
    }

    await this.progress(0.38, "Tuning engines");
    this.fleet = new FleetRenderer(scene);
    try {
      await this.fleet.loadHero();
    } catch (e) {
      console.warn("Hero car unavailable", e);
    }
    this.traffic = new Traffic(scene, this.mats, this.world.colliders);
    this.traffic.spawnParked(this.p.x, this.p.z);
    this.people.onCreate = (meshes) => meshes.forEach((m) => this.setCaster(m as Mesh, true));
    this.peds = new Pedestrians(scene, this.people);
    this.peds.addStatic(PLACES.club.x, PLACES.club.z, -Math.PI / 2, "#7b4ea3");
    this.buildDecals();
    this.birds = new Birds(scene);
    this.contact = new ContactShadows(scene);
    this.fx = new Particles(scene);

    await this.progress(0.5, "Loading photo scanned surfaces");
    await this.mats.loadFacades(this.settings.textures >= 2 ? "2k" : "1k");
    if (this.settings.textures > 0)
      await this.mats.upgradeTextures(this.settings.textures >= 2 ? "2k" : "1k", (f) => hud.set({ progress: 0.5 + f * 0.22 }));

    await this.progress(0.72, "Dressing the cast");
    this.avatar = new Avatar(this.people);
    this.avatar.load();

    await this.progress(0.82, "Starting physics");
    try {
      this.props = await PhysicsProps.create(scene, this.mats);
    } catch (e) {
      console.warn("Havok unavailable", e);
    }
    if (this.disposed) return;

    await this.progress(0.86, "Compiling shaders");
    this.post = new PostFX(scene, camera, this.sky.noise);
    this.baseMap = buildBaseMap();
    this.input = new Input(this.canvas, () => this.pause(), (code) => this.onKey(code));
    window.addEventListener("resize", this.resizeHandler);
    for (const m of this.world.chunks.values()) m.shell.forEach((s) => this.setCaster(s, true));
    this.fleet.meshes.forEach((m) => this.setCaster(m, true));
    this.landmarks.meshes.forEach((m) => this.setCaster(m, true));
    this.scenery.casters.forEach((m) => this.setCaster(m, true));
    this.peds.crowd.all.forEach((m) => this.setCaster(m, true));
    this.avatar.meshes.forEach((m) => this.setCaster(m as Mesh, true));
    this.props?.meshes.forEach((m) => this.setCaster(m, true));
    // temporal stability at 4K: widen specular lobes where normals vary inside a pixel
    const stable = (m: unknown) => {
      if (m instanceof PBRMaterial) m.enableSpecularAntiAliasing = true;
    };
    scene.materials.forEach(stable);
    scene.onNewMaterialAddedObservable.add(stable);
    this.applySettings(this.settings, true);
    this.world.stream(this.p.x, this.p.z, this.settings.viewDistance, this.settings.lodDistance, 100);

    this.engine.runRenderLoop(() => this.frame());
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      hud.set({ progress: 0.9 + i * 0.025 });
    }
    this.setScreen("menu");
    hud.set({ progress: 1, hasSave: !!this.readSave() });
  }

  private buildDecals() {
    const scene = this.scene;
    const glow = this.mats.glowTexture();
    const mk = (name: string) => {
      const m = MeshBuilder.CreateGround(name, { width: 1, height: 1 }, scene);
      const mat = this.mats.additive(name, glow);
      mat.zOffset = -4;
      m.material = mat;
      m.alwaysSelectAsActiveMesh = true;
      m.isPickable = false;
      return m;
    };
    this.pools = mk("lampPools");
    const buf = new Float32Array(this.world.lamps.length * 16);
    this.world.lamps.forEach((l, i) => Matrix.Compose(new Vector3(13, 1, 13), Quaternion.Identity(), new Vector3(l.x, 0.1, l.z)).copyToArray(buf, i * 16));
    this.pools.thinInstanceSetBuffer("matrix", buf, 16, true);
    this.carPools = mk("carPools");
    this.carPools.thinInstanceSetBuffer("matrix", this.carPoolBuf, 16, false);

    const bm = this.mats.additive("beacon", glow);
    bm.opacityTexture = null;
    bm.alpha = 0.35;
    this.beacon = MeshBuilder.CreateCylinder("beacon", { height: 40, diameterTop: 0.4, diameterBottom: 2.6, tessellation: 20, cap: Mesh.NO_CAP }, scene);
    this.beacon.material = bm;
    this.beacon.isPickable = false;
  }

  private setCaster(m: AbstractMesh, add: boolean) {
    // flat ground, decals and tiny emissive parts never cast a visible shadow
    if (add && /_(asphalt|roadpatch|sidewalk|paving|grass|sand|gravel|paint_white|paint_yellow|pool|signs|neon_\w+|lampglow|glass|winroom|railglass|darktrim)$/.test(m.name)) return;
    if (/^grass_/.test(m.name)) return;
    if (add) this.casters.add(m);
    else this.casters.delete(m);
    this.shadowDirty = 0;
  }

  /** Only objects within the shadow distance are submitted to the cascades. */
  private cullShadows(dt: number) {
    this.shadowDirty -= dt;
    const map = this.shadows?.getShadowMap();
    if (!map || this.shadowDirty > 0) return;
    this.shadowDirty = 0.4;
    const cam = this.camera.position;
    const max = this.shadows!.shadowMaxZ * 0.85;
    const list: AbstractMesh[] = [];
    for (const m of this.casters) {
      if (m.isDisposed() || !m.isEnabled()) continue;
      if (!m.alwaysSelectAsActiveMesh) {
        const box = m.getBoundingInfo().boundingBox;
        const dx = Math.max(0, Math.abs(cam.x - box.centerWorld.x) - box.extendSizeWorld.x);
        const dz = Math.max(0, Math.abs(cam.z - box.centerWorld.z) - box.extendSizeWorld.z);
        if (dx * dx + dz * dz > max * max) continue;
      }
      list.push(m);
    }
    map.renderList = list;
  }

  // ---------------------------------------------------------------- settings
  applyPreset(p: Preset) {
    if (p === "custom") return this.applySettings({ ...this.settings, preset: p });
    this.applySettings({ ...this.settings, ...PRESETS[p], preset: p });
  }

  applySettings(s: Settings, force = false) {
    const prev = this.settings;
    this.settings = { ...s };
    saveSettings(this.settings);
    hud.set({});
    if (!this.post) return;
    const changed = (...k: (keyof Settings)[]) => force || k.some((x) => prev[x] !== s[x]);
    this.audio.volumes(s);
    if (changed("shadows")) {
      this.shadows?.dispose();
      this.shadows = null;
      if (s.shadows > 0) {
        const g = new CascadedShadowGenerator([0, 1024, 2048, 4096][s.shadows], this.sun);
        // three cascades at most: each one costs two of WebGPU's 16 inter-stage variables
        g.numCascades = s.shadows >= 2 ? 3 : 2;
        g.shadowMaxZ = [0, 100, 170, 260][s.shadows];
        g.lambda = 0.82;
        g.stabilizeCascades = true;
        g.usePercentageCloserFiltering = true;
        g.filteringQuality = s.shadows >= 3 ? 0 : 1;
        g.bias = 0.009;
        g.normalBias = 0.05;
        g.cascadeBlendPercentage = 0.06;
        g.transparencyShadow = false;
        g.getShadowMap()!.renderList = [...this.casters];
        this.shadows = g;
        this.shadowDirty = 0;
      }
    }
    if (changed("reflections")) {
      this.carProbe?.dispose();
      this.carProbe = null;
      for (const m of this.fleet.paintMats) m.reflectionTexture = null;
      if (s.reflections >= 2) {
        this.carProbe = new ReflectionProbe("carProbe", s.reflections >= 3 ? 256 : 128, this.scene, true, true, true);
        this.carProbe.refreshRate = 0;
        this.carProbe.cubeTexture.gammaSpace = false;
        this.carProbePos.set(1e9, 0, 0);
      }
    }
    if (changed("ao", "reflections", "volumetrics", "aa", "bloom", "postfx", "motionBlur", "dof", "shadows", "renderScale")) this.post.apply(s);
    this.fx.setQuality(s.particles);
    this.sky.cloudSteps = [8, 16, 26, 40][s.clouds];
    this.traffic.density = [8, 14, 20, 28][s.particles > s.shadows ? s.particles : s.shadows];
    this.peds.density = [14, 24, 36, 48][s.shadows];
    this.scene.textures.forEach((t) => (t.anisotropicFilteringLevel = [2, 4, 12, 16][s.textures]));
    if (changed("resolution", "renderScale", "dynamicRes")) {
      this.dyn = 1;
      this.resize();
    }
  }

  private resize() {
    if (!this.engine) return;
    const s = this.settings;
    const cssH = this.host.clientHeight || window.innerHeight;
    const nativeH = cssH * (window.devicePixelRatio || 1);
    const outH = s.resolution === "native" ? nativeH : Number(s.resolution);
    const renderH = Math.max(240, outH * s.renderScale * this.dyn);
    this.engine.setHardwareScalingLevel(cssH / renderH);
    this.engine.resize();
  }

  // ---------------------------------------------------------------- flow
  private setScreen(s: Screen) {
    this.screen = s;
    if (this.input) this.input.enabled = s === "playing";
    if (this.scene) this.scene.physicsEnabled = s === "playing" || s === "dead";
    hud.set({ screen: s });
  }
  play() {
    this.audio.start(this.settings);
    this.setScreen("playing");
    this.canvas.focus();
    this.input.lock();
  }
  newGame() {
    localStorage.removeItem(SAVE);
    if (this.car) this.leaveCar(true);
    this.missions = new Missions();
    if (this.missionCar) this.traffic.remove(this.missionCar);
    this.missionCar = null;
    this.clearPolice();
    this.cash = 250;
    this.health = 100;
    this.hours = 17.6;
    this.setWeather(1, true);
    this.teleport(PLACES.spawn.x, PLACES.spawn.z, Math.PI / 2);
    this.play();
    this.banner("PORT SOLANO — Find Nico outside Club Ultraviolet");
  }
  continueGame() {
    this.load();
    this.play();
  }
  pause() {
    if (this.screen !== "playing") return;
    this.pausedAt = performance.now();
    this.input.unlock();
    this.setScreen("paused");
  }
  resume() {
    this.play();
  }
  openMap() {
    this.input.unlock();
    this.setScreen("map");
  }
  toMenu() {
    this.save(true);
    this.setScreen("menu");
    hud.set({ hasSave: true });
  }

  private onKey(code: string) {
    if (code === "F3" || code === "KeyP") {
      this.applySettings({ ...this.settings, showPerf: !this.settings.showPerf });
      return;
    }
    if (code === "Escape") {
      if (this.screen === "playing") this.pause();
      // the same Esc press that released the pointer must not immediately resume
      else if (this.screen === "map" || (this.screen === "paused" && performance.now() - this.pausedAt > 350)) this.resume();
      return;
    }
    if (code === "KeyM" || code === "Tab") {
      if (this.screen === "playing") this.openMap();
      else if (this.screen === "map") this.resume();
      return;
    }
    if (this.screen !== "playing") return;
    const v = this.car?.v;
    if (code === "KeyC") this.cam.mode = (this.cam.mode + 1) % 3;
    if (code === "KeyT") {
      this.hours = (this.hours + 1.5) % 24;
      this.toast(`Time ${this.clock()}`);
    }
    if (code === "KeyY") {
      this.setWeather((this.weatherIndex + 1) % WEATHERS.length, false);
      this.toast(`Weather: ${WEATHERS[this.weatherIndex].name}`);
    }
    if (v) {
      if (code === "KeyH") v.lights = !v.lights;
      if (code === "KeyZ") v.indicator = v.indicator === -1 ? 0 : -1;
      if (code === "KeyX") v.indicator = v.indicator === 1 ? 0 : 1;
      if (code === "KeyB") v.indicator = v.indicator === 2 ? 0 : 2;
      if (code === "KeyR") {
        v.engineOn = !v.engineOn;
        this.toast(v.engineOn ? "Engine started" : "Engine off");
      }
      if (code === "KeyQ") {
        this.audio.radio = !this.audio.radio;
        this.toast(this.audio.radio ? "Radio: Tide FM" : "Radio off");
      }
    }
  }

  private toast(t: string) {
    hud.set({ toast: t });
    this.toastTimer = 2.5;
  }
  private banner(t: string) {
    hud.set({ banner: t });
    this.bannerTimer = 5;
  }

  setWeather(i: number, instant: boolean) {
    this.weatherIndex = i;
    this.weatherTimer = 220;
    if (instant) {
      Object.assign(this.weather, WEATHERS[i].p);
      env.wetness = this.weather.rain > 0 ? 1 : 0;
    }
  }

  private clock() {
    const h = Math.floor(this.hours), m = Math.floor((this.hours - h) * 60);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }

  // ---------------------------------------------------------------- save / load
  private readSave(): any {
    try {
      return JSON.parse(localStorage.getItem(SAVE) || "null");
    } catch {
      return null;
    }
  }
  save(silent = false) {
    try {
      const pos = this.car ? this.car.v : this.p;
      localStorage.setItem(SAVE, JSON.stringify({
        x: pos.x, z: pos.z, yaw: pos.yaw, hours: this.hours, weather: this.weatherIndex, cash: this.cash, health: this.health,
        stage: this.missions.stage, done: this.missions.done, best: this.missions.bestTime,
      }));
      hud.set({ hasSave: true });
      if (!silent) this.toast("Game saved");
    } catch {
      this.toast("Saving is blocked in this browser");
    }
  }
  load() {
    const s = this.readSave();
    if (!s) return this.toast("No saved game");
    if (this.car) this.leaveCar(true);
    this.clearPolice();
    this.teleport(s.x, s.z, s.yaw);
    this.hours = s.hours;
    this.setWeather(s.weather, true);
    this.cash = s.cash;
    this.health = Math.max(20, s.health);
    this.missions = new Missions();
    this.missions.done = s.done;
    // stages that depend on having the car restart from collecting it
    this.missions.stage = s.stage === 0 ? 0 : 1;
    this.missions.bestTime = s.best || 0;
    if (this.missionCar) this.traffic.remove(this.missionCar);
    this.missionCar = null;
    this.toast("Game loaded");
  }

  private teleport(x: number, z: number, yaw: number) {
    Object.assign(this.p, { x, z, yaw, y: groundHeight(x, z), vx: 0, vz: 0, vy: 0, fall: 0 });
    this.cam.yaw = yaw;
    this.world.stream(x, z, this.settings.viewDistance, this.settings.lodDistance, 8);
  }

  // ---------------------------------------------------------------- wanted / damage
  private setWanted(n: number) {
    const next = clamp(n, 0, 5);
    if (next > this.wanted) this.hiddenTime = 0;
    this.wanted = next;
    if (!next) this.clearPolice();
  }
  private clearPolice() {
    this.wanted = 0;
    this.bustTime = 0;
    for (const c of this.traffic.cars)
      if (c.mode === "police") {
        c.mode = "loose";
        c.v.siren = false;
        c.idle = 8;
      }
  }
  private hurt(n: number) {
    if (n <= 0 || this.screen !== "playing") return;
    this.health -= n;
    this.hurtCooldown = 8;
    this.cam.shake = Math.min(1, this.cam.shake + n * 0.03);
    if (this.health <= 0) this.die("KNOCKED OUT");
  }
  private die(text: string) {
    this.health = 0;
    this.deadTimer = 4.5;
    this.banner(text);
    this.setScreen("dead");
  }
  private respawn() {
    const busted = hud.get().banner === "BUSTED";
    if (this.car) this.leaveCar(true);
    this.clearPolice();
    const at = busted ? PLACES.police : PLACES.clinic;
    this.teleport(at.x, at.z + 12, 0);
    this.cash = Math.max(0, this.cash - (busted ? 500 : 250));
    this.health = 100;
    this.p.fall = 0;
    this.setScreen("playing");
    hud.set({ banner: "" });
  }

  private onImpact(other: Car | null, hit: Impact) {
    const car = this.car;
    if (!car) return;
    if (hit.speed < 2) return;
    this.audio.crash(hit.speed);
    this.fx.emitSparks(hit.x, hit.y, hit.z, Math.min(40, hit.speed * 2.5));
    this.cam.shake = Math.min(1, this.cam.shake + hit.speed * 0.03);
    if (hit.speed > 6) {
      car.v.health = Math.max(0, car.v.health - (hit.speed - 6) * 1.8);
      this.hurt(Math.max(0, hit.speed - (car.v.type === "moto" ? 7 : 16)) * (car.v.type === "moto" ? 2.4 : 1.2));
      this.peds.scare(hit.x, hit.z, 16);
      if (other?.mode === "police" && this.wanted < 3) this.setWanted(this.wanted + 1);
      else if (other && this.wanted === 0 && hit.speed > 11) this.setWanted(1);
    }
  }

  // ---------------------------------------------------------------- player
  private nearestCar(max = 1.7): Car | null {
    let best: Car | null = null, bd = max;
    for (const c of this.traffic.cars) {
      const v = c.v;
      const dx = this.p.x - v.x, dz = this.p.z - v.z;
      if (dx * dx + dz * dz > 25) continue;
      const lf = clamp(dx * Math.sin(v.yaw) + dz * Math.cos(v.yaw), -v.spec.length / 2 + 0.8, v.spec.length / 2 - 0.8);
      const d = Math.hypot(dx - Math.sin(v.yaw) * lf, dz - Math.cos(v.yaw) * lf) - v.radius;
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  private enterCar(c: Car) {
    const stolenPolice = c.v.type === "police";
    if (c.mode === "traffic") this.peds.scare(c.v.x, c.v.z, 12);
    c.mode = "player";
    c.v.engineOn = true;
    c.v.siren = false;
    c.v.indicator = 0;
    c.v.lights = this.atm.night > 0.35;
    this.car = c;
    this.avatar.setVisible(false);
    this.audio.door();
    this.toast(c.v.spec.name);
    if (stolenPolice) this.setWanted(Math.max(2, this.wanted));
  }

  private leaveCar(force = false) {
    const c = this.car;
    if (!c) return;
    const v = c.v;
    if (!force && Math.abs(v.speed) > 7) return this.toast("Slow down to get out");
    let placed = false;
    for (const side of [-1, 1, 0]) {
      const off = side === 0 ? 0 : v.width_();
      const x = side === 0 ? v.x - Math.sin(v.yaw) * (v.spec.length / 2 + 1) : v.x + Math.cos(v.yaw) * off * side;
      const z = side === 0 ? v.z - Math.cos(v.yaw) * (v.spec.length / 2 + 1) : v.z - Math.sin(v.yaw) * off * side;
      const q = { x, z };
      if (this.world.colliders.resolve(q, 0.35, 0.5) && side !== 0) continue;
      this.p.x = q.x;
      this.p.z = q.z;
      placed = true;
      break;
    }
    if (!placed) [this.p.x, this.p.z] = [v.x, v.z];
    this.p.y = groundHeight(this.p.x, this.p.z);
    this.p.yaw = v.yaw;
    this.p.vx = this.p.vz = this.p.vy = 0;
    c.mode = c === this.missionCar ? "mission" : "parked";
    v.vx = v.vz = v.speed = v.yawRate = 0;
    v.braking = false;
    v.indicator = 0;
    this.car = null;
    this.head.intensity = 0;
    this.avatar.setVisible(true);
    this.audio.door();
  }

  private updateFoot(dt: number) {
    const i = this.input, p = this.p;
    let mx = 0, mz = 0;
    const f = (i.down("KeyW", "ArrowUp") ? 1 : 0) - (i.down("KeyS", "ArrowDown") ? 1 : 0);
    const s = (i.down("KeyD", "ArrowRight") ? 1 : 0) - (i.down("KeyA", "ArrowLeft") ? 1 : 0);
    if (f || s) {
      const l = Math.hypot(f, s);
      mx = (Math.sin(this.cam.yaw) * f + Math.cos(this.cam.yaw) * s) / l;
      mz = (Math.cos(this.cam.yaw) * f - Math.sin(this.cam.yaw) * s) / l;
    }
    const max = i.down("ShiftLeft", "ShiftRight") ? 7.2 : i.down("AltLeft", "ControlLeft", "CapsLock") ? 1.7 : 4.2;
    const rate = p.grounded ? (mx || mz ? 8 : 11) : 1.5;
    p.vx = damp(p.vx, mx * max, rate, dt);
    p.vz = damp(p.vz, mz * max, rate, dt);
    if (mx || mz) p.yaw += angleDiff(p.yaw, Math.atan2(mx, mz)) * Math.min(1, dt * 11);
    if (i.hit("Space") && p.grounded) {
      p.vy = 4.9;
      p.grounded = false;
    }
    p.vy -= 13.5 * dt;
    const pos = { x: p.x + p.vx * dt, z: p.z + p.vz * dt };
    this.world.colliders.resolve(pos, 0.34, p.y + 0.4);
    // cars are solid to the player
    for (const c of this.traffic.cars) {
      const v = c.v;
      const dx = pos.x - v.x, dz = pos.z - v.z;
      if (dx * dx + dz * dz > 16 || p.y > 1.2) continue;
      const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
      let lf = dx * fx + dz * fz, lr = dx * fz - dz * fx;
      const hl = v.spec.length / 2 + 0.3, hw = v.spec.width / 2 + 0.3;
      if (Math.abs(lf) < hl && Math.abs(lr) < hw) {
        const spd = Math.hypot(v.vx, v.vz);
        if (spd > 4 && p.fall === 0) {
          this.hurt(spd * 3);
          p.vy = 3;
          p.fall = 1;
          this.audio.crash(spd);
        }
        if (hl - Math.abs(lf) < hw - Math.abs(lr)) lf = Math.sign(lf) * hl;
        else lr = Math.sign(lr || 1) * hw;
        pos.x = v.x + fx * lf + fz * lr;
        pos.z = v.z + fz * lf - fx * lr;
      }
    }
    p.speed = Math.min(Math.hypot(pos.x - p.x, pos.z - p.z) / Math.max(dt, 1e-4), max);
    p.x = clamp(pos.x, BOUNDS.x0, BOUNDS.x1);
    p.z = clamp(pos.z, BOUNDS.z0, BOUNDS.z1);
    const g = groundHeight(p.x, p.z);
    p.y += p.vy * dt;
    if (p.y <= g) {
      if (p.vy < -9) this.hurt((-p.vy - 9) * 8);
      p.y = g;
      p.vy = 0;
      p.grounded = true;
    } else p.grounded = p.y < g + 0.05;
    p.fall = Math.max(0, p.fall - dt * 0.8);
    this.avatar.update(dt, p.x, p.y, p.z, p.yaw, p.speed, !p.grounded, p.fall > 0.4 ? (p.fall - 0.4) / 0.6 : 0);
    if (p.grounded && p.speed > 0.8) {
      this.stepPhase += dt * (1.2 + p.speed * 0.36);
      if (this.stepPhase > 1) {
        this.stepPhase -= 1;
        this.audio.footstep(env.wetness, p.speed > 5);
      }
    }
  }

  private updateDriving(dt: number) {
    const c = this.car!, i = this.input, v = c.v;
    const controls = {
      throttle: i.down("KeyW", "ArrowUp") ? 1 : 0,
      brake: i.down("KeyS", "ArrowDown") ? 1 : 0,
      steer: (i.down("KeyD", "ArrowRight") ? 1 : 0) - (i.down("KeyA", "ArrowLeft") ? 1 : 0),
      handbrake: i.down("Space"),
    };
    if (i.down("KeyG")) {
      this.audio.horn();
      this.peds.scare(v.x + Math.sin(v.yaw) * 6, v.z + Math.cos(v.yaw) * 6, 6);
    }
    const sub = Math.max(1, Math.ceil(dt / 0.008));
    for (let k = 0; k < sub; k++) {
      v.step(dt / sub, controls, env.wetness);
      const hit = v.collideWorld(this.world.colliders);
      if (hit) this.onImpact(null, hit);
    }
    v.x = clamp(v.x, BOUNDS.x0, BOUNDS.x1);
    v.z = clamp(v.z, BOUNDS.z0, BOUNDS.z1);
    // tyre smoke, road spray and dust
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    const rx = v.x - fx * v.spec.b, rz = v.z - fz * v.spec.b;
    if (v.slip > 0.18 && env.wetness < 0.4)
      for (const s of [-1, 1]) this.fx.emitSmoke(rx + fz * v.spec.track * s, 0.15, rz - fx * v.spec.track * s, 1);
    if (env.wetness > 0.4 && Math.abs(v.speed) > 9) this.fx.emitSmoke(rx - fx * 0.6, 0.2, rz - fz * 0.6, 1);
    if (v.x > 372 && Math.abs(v.speed) > 3) this.fx.emitDust(rx, v.y + 0.2, rz, 4);
    if (v.engineOn && Math.abs(v.speed) < 8 && controls.throttle && Math.random() < 0.4) this.fx.emitSmoke(rx - fx * 1.2, 0.35, rz - fz * 1.2, 1);
    if (v.health < 35) this.fx.emitSmoke(v.x + fx * 1.6, 1, v.z + fz * 1.6, 2);
    if (v.health <= 0) {
      this.fx.emitFire(v.x + fx * 1.5, 0.9, v.z + fz * 1.5, 4);
      this.hurt(dt * 6);
    }
    this.p.x = v.x;
    this.p.z = v.z;
    this.p.y = v.y;
  }

  private updateCamera(dt: number) {
    const i = this.input, c = this.cam, cam = this.camera;
    const sens = 0.0024 * this.settings.sensitivity;
    if (i.mouseDX || i.mouseDY) c.idle = 0;
    else c.idle += dt;
    c.yaw += i.mouseDX * sens;
    c.pitch = clamp(c.pitch + i.mouseDY * sens, -0.55, 1.15);
    c.dist = clamp(c.dist + i.wheel * 0.6, 2.5, 12);
    c.shake = Math.max(0, c.shake - dt * 1.8);
    const v = this.car?.v;
    let target: Vector3, dist: number, fov = 1;
    let firstPerson = false;
    if (v) {
      const spd = Math.abs(v.speed);
      if (c.idle > 1.3 && spd > 2) {
        c.yaw += angleDiff(c.yaw, v.yaw) * Math.min(1, dt * 2.6);
        c.pitch = damp(c.pitch, 0.13, 1.5, dt);
      }
      fov = 1.0 + Math.min(0.22, spd / 260);
      if (c.mode === 2) {
        firstPerson = true;
        const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
        target = new Vector3(v.x + fx * 0.35, v.y + v.spec.height + 0.18, v.z + fz * 0.35);
        dist = 0;
        if (c.idle > 1) c.yaw = v.yaw + angleDiff(v.yaw, c.yaw) * Math.exp(-dt * 4);
      } else {
        target = new Vector3(v.x, v.y + v.spec.height * 0.5 + 0.75, v.z);
        dist = (c.mode === 1 ? 10 : 6.3) + (c.dist - 5) * 0.5 + spd * 0.012;
      }
    } else {
      const rx = Math.cos(c.yaw), rz = -Math.sin(c.yaw);
      const shoulder = c.mode === 2 ? 0.55 : 0.35;
      target = new Vector3(this.p.x + rx * shoulder, this.p.y + 1.55, this.p.z + rz * shoulder);
      dist = c.mode === 1 ? c.dist * 1.7 : c.mode === 2 ? 2.2 : c.dist * 0.78;
      fov = this.p.speed > 5.5 ? 1.08 : 0.98;
    }
    const dir = new Vector3(Math.sin(c.yaw) * Math.cos(c.pitch), -Math.sin(c.pitch), Math.cos(c.yaw) * Math.cos(c.pitch));
    if (dist > 0) dist = Math.max(0.6, this.world.colliders.raycast(target.x, target.y, target.z, -dir.x, -dir.y, -dir.z, dist) - 0.35);
    const pos = target.subtract(dir.scale(dist));
    pos.y = Math.max(pos.y, groundHeight(pos.x, pos.z) + 0.35);
    // smooth follow; also produces the glide when entering and leaving vehicles
    if (Vector3.Distance(c.target, target) > 25 || firstPerson) c.target.copyFrom(target);
    else Vector3.LerpToRef(c.target, target, 1 - Math.exp(-dt * (v ? 22 : 16)), c.target);
    cam.position.copyFrom(c.target).subtractInPlace(dir.scale(dist));
    cam.position.y = Math.max(cam.position.y, pos.y - 0.1);
    const sh = c.shake * c.shake * 0.25;
    cam.position.x += (Math.random() - 0.5) * sh;
    cam.position.y += (Math.random() - 0.5) * sh;
    c.fov = damp(c.fov, fov, 5, dt);
    cam.fov = c.fov;
    cam.rotation.set(c.pitch, c.yaw, 0);
  }

  private menuCamera() {
    const t = this.time * 0.04;
    const cam = this.camera;
    cam.position.set(264 + Math.sin(t) * 4, 6 + Math.sin(t * 0.7) * 1.5, -62 + Math.sin(t * 0.5) * 24);
    const look = new Vector3(292, 8, 30);
    const d = look.subtract(cam.position);
    cam.rotation.set(-Math.atan2(d.y, Math.hypot(d.x, d.z)), Math.atan2(d.x, d.z), 0);
    cam.fov = 0.95;
  }

  // ---------------------------------------------------------------- simulation
  private missionIO(interact: boolean): MissionIO {
    const mc = this.missionCar;
    return {
      playerX: this.p.x, playerZ: this.p.z,
      inMissionCar: !!this.car && this.car === mc, inAnyCar: !!this.car,
      speed: this.car ? Math.abs(this.car.v.speed) : 0,
      wanted: this.wanted, carHealth: mc?.v.health ?? 0, interact,
      toast: (t) => this.toast(t),
      banner: (t) => this.banner(t),
      reward: (n) => {
        this.cash += n;
        this.audio.jingle();
      },
      setWanted: (n) => this.setWanted(n),
      ensureMissionCar: () => {
        if (this.missionCar && this.traffic.cars.includes(this.missionCar)) return;
        this.missionCar = this.traffic.create("sports", PAINTS[0], PLACES.marinaCar.x, PLACES.marinaCar.z, 0, "mission");
      },
      missionCarPos: () => (this.missionCar ? { x: this.missionCar.v.x, z: this.missionCar.v.z, health: this.missionCar.v.health } : null),
    };
  }

  private updateWanted(dt: number) {
    if (!this.wanted) return;
    const police = this.traffic.cars.filter((c) => c.mode === "police");
    if (police.length < Math.min(4, this.wanted)) {
      for (let k = 0; k < 8; k++) {
        const c = this.traffic.spawnTraffic(this.p.x, this.p.z, 80);
        if (!c) continue;
        const { x, z, yaw } = c.v;
        this.traffic.remove(c);
        this.traffic.create("police", PAINTS[1], x, z, yaw, "police");
        break;
      }
    }
    let seen = false, close = false;
    for (const c of police) {
      const dx = this.p.x - c.v.x, dz = this.p.z - c.v.z, d = Math.hypot(dx, dz);
      if (d > 300) {
        this.traffic.remove(c);
        continue;
      }
      if (d < 75 && this.world.colliders.raycast(c.v.x, 1.5, c.v.z, dx / d, 0, dz / d, d) >= d - 0.6) seen = true;
      if (d < (this.car ? 6 : 5)) close = true;
    }
    this.hiddenTime = seen ? 0 : this.hiddenTime + dt;
    if (this.hiddenTime > 8 + this.wanted * 3) {
      this.setWanted(0);
      this.toast("You lost the police");
    }
    const slow = this.car ? Math.abs(this.car.v.speed) < 1.5 : this.p.speed < 2.5;
    this.bustTime = close && slow ? this.bustTime + dt : Math.max(0, this.bustTime - dt);
    if (this.bustTime > 3) {
      this.die("BUSTED");
      this.bustTime = 0;
    }
  }

  private updateWeather(dt: number) {
    this.weatherTimer -= dt;
    if (this.weatherTimer <= 0 && this.screen === "playing") {
      const next = [[1], [0, 2], [1, 3], [2, 4], [3, 5], [4, 3], [0, 1]][this.weatherIndex];
      this.setWeather(Math.random() < 0.06 ? 6 : next[Math.floor(Math.random() * next.length)], false);
      this.toast(`Weather: ${WEATHERS[this.weatherIndex].name}`);
    }
    const target = WEATHERS[this.weatherIndex].p, w = this.weather;
    for (const k of Object.keys(target) as (keyof WeatherParams)[]) w[k] = damp(w[k], target[k], 0.25, dt);
    if (w.rain > 0.08) env.wetness = Math.min(1, env.wetness + dt * w.rain * 0.07);
    else env.wetness = Math.max(0, env.wetness - dt * 0.008);
    env.rain = w.rain;
    env.wind = w.wind;
    env.time = this.time % 600;
    this.flash = Math.max(0, this.flash - dt * 4);
    if (w.storm > 0.55) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.flashTimer = 4 + Math.random() * 11;
        this.flash = 0.7 + Math.random() * 0.6;
        this.audio.thunder(0.3 + Math.random() * 2);
      }
    }
  }

  private updateLighting(paused: boolean) {
    const a = this.atm, w = this.weather;
    a.update(this.hours, w);
    const night = a.night;
    this.sun.direction.copyFrom(a.lightDir).scaleInPlace(-1);
    this.sun.diffuse.copyFrom(a.sunColor);
    this.sun.specular.copyFrom(a.sunColor);
    this.sun.intensity = a.lightIntensity + this.flash * 2.5;
    this.hemi.intensity = lerp(1.0, 0.85, night) * (1 + w.cover * 0.35) + this.flash * 1.5;
    this.hemi.diffuse.set(lerp(0.65, 0.3, night), lerp(0.75, 0.38, night), lerp(1, 0.75, night));
    this.hemi.groundColor.set(lerp(0.45, 0.16, night), lerp(0.36, 0.11, night), lerp(0.28, 0.14, night));
    this.scene.environmentIntensity = 1.1 + night * 0.15;
    const dark = Math.max(night, smooth(0.7, 1, w.cover) * 0.4);
    this.mats.setNight(dark);
    glazing.night = dark;
    const poolMat = this.mats.unlit.lampPools, carMat = this.mats.unlit.carPools;
    const k = dark * (0.2 + env.wetness * 0.06);
    poolMat.emissiveColor.set(k * 1.0, k * 0.66, k * 0.34);
    carMat.emissiveColor.set(dark * 0.3, dark * 0.27, dark * 0.2);
    this.pools.setEnabled(dark > 0.05);
    // lamp lights follow the nearest posts
    const fx = Math.sin(this.cam.yaw), fz = Math.cos(this.cam.yaw);
    const cx = this.camera.position.x + fx * 14, cz = this.camera.position.z + fz * 14;
    const near: [number, Vector3][] = [];
    for (const l of this.world.lamps) {
      const d = (l.x - cx) ** 2 + (l.z - cz) ** 2;
      if (near.length < 3 || d < near[2][0]) {
        near.push([d, l]);
        near.sort((p, q) => p[0] - q[0]);
        if (near.length > 3) near.pop();
      }
    }
    this.lampLights.forEach((l, i) => {
      l.position.copyFrom(near[i][1]);
      l.position.y -= 0.3;
      l.intensity = dark > 0.1 ? dark * 90 : 0;
    });
    const v = this.car?.v;
    if (v && v.lights) {
      const hx = Math.sin(v.yaw), hz = Math.cos(v.yaw);
      this.head.position.set(v.x + hx * (v.spec.length / 2 + 0.1), v.y + 0.75, v.z + hz * (v.spec.length / 2 + 0.1));
      this.head.direction.set(hx, -0.09, hz);
      this.head.intensity = 500 * Math.max(0.15, dark);
    } else this.head.intensity = 0;

    this.sky.update(this.time, w.cover, w.storm, this.flash, this.camera.position);
    this.birds.update(this.time, night < 0.45 && w.rain < 0.2);
    this.landmarks.update(this.time, night);
    const golden = (1 - smooth(0.08, 0.5, a.elevation)) * smooth(-0.05, 0.08, a.elevation);
    const fog = a.horizon.scale(0.92);
    this.post.update({
      sunDir: a.night > 0.9 ? a.lightDir : a.sunDir,
      sunColor: a.sunColor.scale(1 - night * 0.9),
      fogColor: fog,
      fogDensity: 0.00085 + golden * 0.0006,
      weatherFog: w.fog,
      sunScatter: (0.35 + golden * 0.5) * (1 - w.cover * 0.7) * (1 - night),
      wetness: env.wetness,
      rain: w.rain,
      time: env.time,
      cover: w.cover,
      contact: a.lightIntensity > 1 ? 0.35 : 0,
      cloudShadow: w.cover > 0.2 && w.cover < 0.85 ? 0.26 * (1 - night) : 0,
      godStrength: this.settings.volumetrics ? (0.3 + golden * 1.1) * (1 - smooth(0.6, 0.95, w.cover)) * (1 - night) : 0,
      flash: this.flash,
      speed: paused ? 0 : this.car ? Math.abs(this.car.v.speed) : 0,
      exposure: 1.3 + night * 0.48,
    });
  }

  private updateCarProbe() {
    const probe = this.carProbe;
    if (!probe) return;
    const c = this.car?.v ?? this.p;
    const key = `${Math.round(this.atm.sunDir.y * 20)}|${Math.round(this.weather.cover * 8)}|${this.atm.night > 0.5}`;
    if (Math.hypot(c.x - this.carProbePos.x, c.z - this.carProbePos.z) < 28 && key === this.carProbeKey) return;
    this.carProbeKey = key;
    this.carProbePos.set(c.x, 2, c.z);
    probe.position.copyFrom(this.carProbePos);
    const list: AbstractMesh[] = [this.sky.dome];
    for (const ch of this.world.chunks.values()) if (Math.hypot(ch.cx - c.x, ch.cz - c.z) < 200) list.push(...ch.shell);
    probe.cubeTexture.renderList = list;
    probe.cubeTexture.sphericalPolynomial = this.sky.probe.cubeTexture.sphericalPolynomial;
    probe.cubeTexture.resetRefreshCounter();
    for (const m of this.fleet.paintMats) m.reflectionTexture = probe.cubeTexture;
  }

  private updateVehicleVisuals() {
    this.fleet.begin();
    const cx = this.camera.position.x, cz = this.camera.position.z;
    const view2 = Math.min(360, this.settings.viewDistance) ** 2;
    let pools = 0;
    const night = this.atm.night > 0.4;
    for (const c of this.traffic.cars) {
      const v = c.v;
      if ((v.x - cx) ** 2 + (v.z - cz) ** 2 > view2) continue;
      if (c.mode === "police") v.lights = true;
      this.fleet.add(v, this.time);
      if (night && v.lights && pools < 32) {
        const d = v.spec.length / 2 + 5;
        Matrix.Compose(new Vector3(6, 1, 11), Quaternion.RotationYawPitchRoll(v.yaw, 0, 0), new Vector3(v.x + Math.sin(v.yaw) * d, 0.12, v.z + Math.cos(v.yaw) * d))
          .copyToArray(this.carPoolBuf, pools++ * 16);
      }
    }
    this.fleet.commit();
    this.carPools.setEnabled(pools > 0);
    this.carPools.thinInstanceCount = pools;
    if (pools) this.carPools.thinInstanceBufferUpdated("matrix");
  }

  private simulate(dt: number) {
    const i = this.input;
    const playing = this.screen === "playing";
    this.hours = (this.hours + (dt * this.settings.daySpeed) / 60) % 24;
    if (playing) {
      const interact = i.hit("KeyE") || i.hit("KeyF");
      const consumed = interact && this.missions.update(0, this.missionIO(true));
      if (interact && !consumed) {
        if (this.car) this.leaveCar();
        else if (!this.entering) {
          const c = this.nearestCar();
          if (c) {
            this.entering = { car: c, t: 0 };
            if (c.mode === "traffic") c.mode = "parked";
          }
        }
      }
      if (this.entering) {
        const { car } = this.entering;
        this.entering.t += dt;
        const side = car.v.width_();
        const tx = car.v.x - Math.cos(car.v.yaw) * side, tz = car.v.z + Math.sin(car.v.yaw) * side;
        this.p.x = damp(this.p.x, tx, 10, dt);
        this.p.z = damp(this.p.z, tz, 10, dt);
        this.p.yaw += angleDiff(this.p.yaw, Math.atan2(car.v.x - this.p.x, car.v.z - this.p.z)) * Math.min(1, dt * 12);
        this.avatar.update(dt, this.p.x, this.p.y, this.p.z, this.p.yaw, 1.4, false, 0);
        if (this.entering.t > 0.45) {
          this.entering = null;
          this.enterCar(car);
        }
      } else if (this.car) this.updateDriving(dt);
      else this.updateFoot(dt);
      this.missions.update(dt, this.missionIO(false));
      this.updateWanted(dt);
      this.hurtCooldown -= dt;
      if (this.hurtCooldown <= 0 && this.health < 60) this.health = Math.min(60, this.health + dt * 2);
      this.autosave -= dt;
      if (this.autosave <= 0) {
        this.autosave = 30;
        this.save(true);
      }
    } else if (!this.car) {
      this.avatar.update(dt, this.p.x, this.p.y, this.p.z, this.p.yaw, 0, false, this.screen === "dead" ? 1 : 0);
    }

    const focus = this.screen === "menu" ? this.camera.position : this.p;
    const others = this.car ? [] : [{ x: this.p.x, z: this.p.z, r: 0.4 }];
    this.traffic.update(dt, this.time, focus.x, focus.z, this.atm.night, env.wetness, others, (c, hit) => {
      if (this.car && c === this.car) this.onImpact(null, hit);
      else if (this.car && Math.hypot(hit.x - this.car.v.x, hit.z - this.car.v.z) < 3.5) this.onImpact(c, hit);
    });
    const moving = this.traffic.cars.filter((c) => Math.abs(c.v.speed) > 0.5 || c.mode === "player").map((c) => c.v);
    this.peds.update(dt, this.time, focus.x, focus.z, moving, (x, z, speed, v: Vehicle) => {
      this.fx.emitDust(x, 0.6, z, 8);
      this.peds.scare(x, z, 18);
      if (this.car && v === this.car.v) {
        this.audio.crash(speed * 0.6);
        this.setWanted(this.wanted + 1);
        this.toast("Pedestrian struck — police alerted");
      }
    });
    this.props?.update(this.car ? null : this.p, this.car?.v ?? null);
  }

  private updateBeacon() {
    const m = this.screen === "menu" ? null : (this.waypoint ?? this.missions.marker(this.missionIO(false)));
    this.beacon.setEnabled(!!m);
    if (!m) return;
    this.beacon.position.set(m.x, 20, m.z);
    const mat = this.mats.unlit.beacon;
    if (this.waypoint) mat.emissiveColor.set(0.4, 1.4, 2);
    else mat.emissiveColor.set(2.2, 0.5, 1.4);
    mat.alpha = 0.16 + Math.sin(this.time * 3) * 0.04;
    if (this.waypoint && Math.hypot(this.p.x - m.x, this.p.z - m.z) < 9) {
      this.waypoint = null;
      this.toast("Waypoint reached");
    }
  }

  private frame() {
    const now = performance.now();
    const cap = this.settings.frameCap;
    if (cap && now - this.lastFrame < 1000 / cap - 2) return;
    const raw = this.lastFrame ? now - this.lastFrame : 16.6;
    this.lastFrame = now;
    this.frameMs = lerp(this.frameMs, Math.min(raw, 100), 0.05);
    const real = Math.min(raw / 1000, 0.05);
    const paused = this.screen === "paused" || this.screen === "map";
    const dt = paused ? 0 : real;
    this.time += dt;

    if (dt > 0) {
      this.updateWeather(dt);
      this.simulate(dt);
    }
    if (this.screen === "menu") this.menuCamera();
    else if (this.screen === "playing" || this.screen === "dead") this.updateCamera(real);
    if (this.screen === "dead") {
      this.deadTimer -= real;
      if (this.deadTimer <= 0) this.respawn();
    }
    this.camera.computeWorldMatrix();

    this.world.stream(this.camera.position.x, this.camera.position.z, this.settings.viewDistance, this.settings.lodDistance, 1);
    this.scenery.update(this.camera.position, this.camera.rotation.y, this.settings.lodDistance / 280);
    this.updateLighting(paused);
    this.updateVehicleVisuals();
    this.contact.update(this.camera.position, this.traffic.cars, this.peds.list, this.screen === "menu" || this.car ? null : this.p);
    this.cullShadows(real);
    this.updateCarProbe();
    this.updateBeacon();
    const fwd = new Vector3(Math.sin(this.cam.yaw), 0, Math.cos(this.cam.yaw));
    this.fx.update(this.camera.position, fwd, this.weather.rain, this.weather.wind, this.atm.night);
    this.updateAudio(paused);
    this.scene.render();
    this.updateHud(real);
    this.drawMinimap();
    this.input.endFrame();
    this.adaptResolution(real);
  }

  private adaptResolution(dt: number) {
    if (!this.settings.dynamicRes || (this.settings.frameCap && this.settings.frameCap < 60) || this.screen !== "playing") return;
    this.dynTimer += dt;
    const slow = this.frameMs > 19.5, fast = this.frameMs < 17.3;
    if (slow && this.dynTimer > 1.2 && this.dyn > 0.6) {
      this.dyn = Math.max(0.6, this.dyn - 0.08);
      this.dynTimer = 0;
      this.resize();
    } else if (fast && this.dynTimer > 5 && this.dyn < 1) {
      this.dyn = Math.min(1, this.dyn + 0.05);
      this.dynTimer = 0;
      this.resize();
    }
  }

  private updateAudio(paused: boolean) {
    const cam = this.camera.position;
    const v = this.car?.v;
    const nearby = this.traffic.cars
      .filter((c) => c.mode === "traffic" && Math.hypot(c.v.x - cam.x, c.v.z - cam.z) < 60)
      .sort((a, b) => Math.hypot(a.v.x - cam.x, a.v.z - cam.z) - Math.hypot(b.v.x - cam.x, b.v.z - cam.z))
      .slice(0, 4)
      .map((c) => ({ x: c.v.x, z: c.v.z, speed: Math.abs(c.v.speed) }));
    const cop = this.traffic.cars.find((c) => c.mode === "police");
    this.audio.update({
      time: this.time, rain: this.weather.rain, wind: this.weather.wind, night: this.atm.night,
      camX: cam.x, camY: cam.y, camZ: cam.z, fx: Math.sin(this.cam.yaw), fz: Math.cos(this.cam.yaw),
      inCar: !!v && v.engineOn && v.health > 0, rpm: v?.rpm ?? 0, speed: v?.speed ?? 0, skid: v?.slip ?? 0,
      throttle: v && this.input.down("KeyW", "ArrowUp") ? 1 : 0, electric: v?.type === "sports",
      nearby, siren: cop ? { x: cop.v.x, z: cop.v.z } : null, paused,
      clubX: PLACES.club.x + 8, clubZ: PLACES.club.z,
    });
  }

  private updateHud(dt: number) {
    if (this.toastTimer > 0 && (this.toastTimer -= dt) <= 0) hud.set({ toast: "" });
    if (this.bannerTimer > 0 && this.screen === "playing" && (this.bannerTimer -= dt) <= 0) hud.set({ banner: "" });
    this.hudTimer -= dt;
    if (this.hudTimer > 0) return;
    this.hudTimer = 0.1;
    const v = this.car?.v;
    const io = this.missionIO(false);
    const marker = this.waypoint ?? this.missions.marker(io);
    let prompt = this.missions.prompt(io);
    if (!prompt && !v) {
      const c = this.nearestCar();
      if (c) prompt = `Press E to ${c.mode === "traffic" ? "commandeer" : "enter"} ${c.v.spec.name}`;
    }
    let perf = null;
    if (this.settings.showPerf) {
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      let particles = 0;
      for (const s of this.scene.particleSystems) particles += (s as unknown as { getActiveCount?: () => number }).getActiveCount?.() ?? 0;
      perf = {
        fps: Math.round(1000 / this.frameMs), ms: Math.round(this.frameMs * 10) / 10,
        draws: this.instr.drawCallsCounter.current, meshes: this.scene.getActiveMeshes().length, particles,
        backend: this.backend, mem: mem ? `${Math.round(mem.usedJSHeapSize / 1048576)} MB JS heap` : "not exposed",
        res: `${this.engine.getRenderWidth()}×${this.engine.getRenderHeight()}`,
        output: `${Math.round(this.host.clientWidth * devicePixelRatio)}×${Math.round(this.host.clientHeight * devicePixelRatio)}`,
      };
    }
    hud.set({
      health: Math.round(this.health), cash: this.cash, wanted: this.wanted,
      speed: v ? Math.round(Math.abs(v.speed) * 2.237) : 0,
      gear: v ? (v.gear < 0 ? "R" : v.gear === 0 ? "N" : String(v.gear)) : "",
      rpm: v ? Math.round(v.rpm * 40) / 40 : 0, inVehicle: !!v, vehicleName: v?.spec.name ?? "",
      vehicleHealth: v ? Math.round(v.health) : 100, indicator: v?.indicator ?? 0, headlights: !!v?.lights,
      objective: this.missions.objective(io), missionName: this.missions.name,
      distance: marker ? Math.round(Math.hypot(marker.x - this.p.x, marker.z - this.p.z)) : 0,
      prompt: this.screen === "playing" ? prompt : "", clock: this.clock(), weather: WEATHERS[this.weatherIndex].name,
      district: districtAt(this.p.x, this.p.z), perf,
      pointerLocked: document.pointerLockElement === this.canvas,
    });
  }

  // ---------------------------------------------------------------- maps
  private markers() {
    const io = this.missionIO(false);
    const list: { x: number; z: number; color: string; r: number }[] = [];
    const m = this.missions.marker(io);
    if (m) list.push({ x: m.x, z: m.z, color: "#ff3d9a", r: 7 });
    if (this.missions.race < 0) list.push({ ...RACE_START, color: "#ffd23f", r: 4 });
    if (this.waypoint) list.push({ ...this.waypoint, color: "#3ff0ff", r: 7 });
    for (const c of this.traffic.cars) if (c.mode === "police") list.push({ x: c.v.x, z: c.v.z, color: Math.floor(this.time * 4) % 2 ? "#ff2a2a" : "#2a6bff", r: 5 });
    return list;
  }

  private drawMinimap() {
    const c = this.minimap;
    if (!c || this.screen !== "playing") return;
    const g = c.getContext("2d")!;
    const size = c.width;
    const zoom = (size / 220) * (this.car ? 1.05 - Math.min(0.35, Math.abs(this.car.v.speed) / 120) : 1.3);
    const [u, v] = toMap(this.p.x, this.p.z);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = "#12475e";
    g.fillRect(0, 0, size, size);
    g.translate(size / 2, size / 2);
    g.rotate(-this.cam.yaw);
    g.scale(zoom, zoom);
    g.translate(-u, -v);
    g.drawImage(this.baseMap, 0, 0);
    const target = this.waypoint ?? this.missions.marker(this.missionIO(false));
    if (target) {
      g.strokeStyle = this.waypoint ? "#3ff0ff" : "#ff3d9a";
      g.lineWidth = 4;
      g.lineJoin = "round";
      g.beginPath();
      route(this.p.x, this.p.z, target.x, target.z).forEach(([x, z], i) => g[i ? "lineTo" : "moveTo"](...toMap(x, z)));
      g.stroke();
    }
    const reach = (size / 2 - 10) / zoom;
    for (const m of this.markers()) {
      let [mu, mv] = toMap(m.x, m.z);
      const d = Math.hypot(mu - u, mv - v);
      if (d > reach) {
        mu = u + ((mu - u) / d) * reach;
        mv = v + ((mv - v) / d) * reach;
      }
      g.fillStyle = m.color;
      g.beginPath();
      g.arc(mu, mv, m.r / zoom + 1, 0, 7);
      g.fill();
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.translate(size / 2, size / 2);
    g.rotate((this.car ? this.car.v.yaw : this.p.yaw) - this.cam.yaw);
    g.fillStyle = "#fff";
    g.strokeStyle = "#111";
    g.lineWidth = 2;
    const k = size / 220;
    g.beginPath();
    g.moveTo(0, -9 * k);
    g.lineTo(6.5 * k, 7 * k);
    g.lineTo(0, 3.5 * k);
    g.lineTo(-6.5 * k, 7 * k);
    g.closePath();
    g.stroke();
    g.fill();
  }

  drawFullMap(c: HTMLCanvasElement) {
    c.width = this.baseMap.width;
    c.height = this.baseMap.height;
    const g = c.getContext("2d")!;
    g.drawImage(this.baseMap, 0, 0);
    if (this.waypoint) {
      g.strokeStyle = "#3ff0ff";
      g.lineWidth = 6;
      g.beginPath();
      route(this.p.x, this.p.z, this.waypoint.x, this.waypoint.z).forEach(([x, z], i) => g[i ? "lineTo" : "moveTo"](...toMap(x, z)));
      g.stroke();
    }
    for (const m of [...this.markers(), { x: this.p.x, z: this.p.z, color: "#ffffff", r: 9 }]) {
      g.fillStyle = m.color;
      g.strokeStyle = "#000";
      g.lineWidth = 3;
      g.beginPath();
      g.arc(...toMap(m.x, m.z), m.r * MAP.scale, 0, 7);
      g.stroke();
      g.fill();
    }
  }

  setWaypoint(x: number, z: number) {
    this.waypoint = this.waypoint && Math.hypot(this.waypoint.x - x, this.waypoint.z - z) < 20 ? null : { x, z };
    this.audio.ui(true);
  }

  dispose() {
    this.disposed = true;
    window.removeEventListener("resize", this.resizeHandler);
    this.input?.dispose();
    this.audio.dispose();
    this.engine?.stopRenderLoop();
    this.scene?.dispose();
    this.engine?.dispose();
  }
}
