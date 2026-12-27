/** Havok rigid bodies for knockable street clutter near the action. */
import {
  Color3, HavokPlugin, Mesh, PBRMaterial, PhysicsAggregate, PhysicsMotionType, PhysicsShapeType, Quaternion, Scene, Vector3, MeshBuilder,
} from "@babylonjs/core";
import HavokPhysics from "@babylonjs/havok";
import wasmUrl from "@babylonjs/havok/lib/esm/HavokPhysics.wasm?url";
import { Builder } from "../world/builder";
import type { Materials } from "../render/materials";

interface Prop {
  mesh: Mesh;
  agg: PhysicsAggregate;
  home: Vector3;
}

export class PhysicsProps {
  props: Prop[] = [];
  private pushers: { mesh: Mesh; agg: PhysicsAggregate }[] = [];
  meshes: Mesh[] = [];

  static async create(scene: Scene, mats: Materials) {
    const havok = await HavokPhysics({ locateFile: () => wasmUrl });
    scene.enablePhysics(new Vector3(0, -9.81, 0), new HavokPlugin(true, havok));
    return new PhysicsProps(scene, mats);
  }

  private constructor(private scene: Scene, mats: Materials) {
    const ground = MeshBuilder.CreateBox("physGround", { width: 1000, height: 2, depth: 1000 }, scene);
    ground.position.y = -1;
    ground.isVisible = false;
    new PhysicsAggregate(ground, PhysicsShapeType.BOX, { mass: 0, friction: 0.8 }, scene);
    const orange = new PBRMaterial("coneOrange", scene);
    orange.albedoColor = new Color3(0.9, 0.16, 0.01);
    orange.roughness = 0.5;
    orange.metallic = 0;
    orange.maxSimultaneousLights = 6;

    const make = (kind: "cone" | "bin" | "crate" | "barrel", x: number, z: number, y = 0) => {
      const b = new Builder();
      let h = 0.8, mass = 3, mat: PBRMaterial = orange;
      if (kind === "cone") {
        b.cyl("a", 0, -0.4, 0, 0.19, 0.04, 0.78, 14);
        b.box("a", 0, -0.4, 0, 0.46, 0.05, 0.46);
        b.cyl("b", 0, -0.08, 0, 0.125, 0.095, 0.16, 14, undefined, false);
      } else if (kind === "bin") {
        h = 1;
        mass = 12;
        mat = mats.m.darkmetal;
        b.cyl("a", 0, -0.5, 0, 0.3, 0.35, 0.92, 14);
        b.cyl("a", 0, 0.42, 0, 0.37, 0.3, 0.08, 14);
      } else if (kind === "crate") {
        h = 0.9;
        mass = 18;
        mat = mats.m.wood;
        b.box("a", 0, -0.45, 0, 0.9, 0.9, 0.9, undefined, 0, undefined, false);
      } else {
        h = 1;
        mass = 24;
        mat = mats.m.metalwall;
        b.cyl("a", 0, -0.5, 0, 0.34, 0.34, 1, 16);
        for (const oy of [-0.2, 0.2]) b.cyl("a", 0, oy, 0, 0.36, 0.36, 0.05, 16, undefined, false);
      }
      const mesh = Builder.mesh(scene, kind, b.geos.get("a")!, mat);
      if (b.geos.get("b")) {
        const band = Builder.mesh(scene, "band", b.geos.get("b")!, mats.m.paint_white);
        band.parent = mesh;
        this.meshes.push(band);
      }
      mesh.position.set(x, y + h / 2 + 0.01, z);
      mesh.rotationQuaternion = Quaternion.Identity();
      mesh.receiveShadows = true;
      const agg = new PhysicsAggregate(mesh, kind === "crate" || kind === "cone" ? PhysicsShapeType.BOX : PhysicsShapeType.CYLINDER, { mass, friction: 0.7, restitution: 0.25 }, scene);
      agg.body.disablePreStep = true;
      this.props.push({ mesh, agg, home: mesh.position.clone() });
      this.meshes.push(mesh);
    };

    // roadworks, kerbside bins and freight around the map
    for (let i = 0; i < 9; i++) make("cone", 265.2 + (i % 2) * 0.4, 58 + i * 2.2);
    for (let i = 0; i < 6; i++) make("cone", 176 + i * 1.8, 5.8);
    for (let i = 0; i < 5; i++) make("bin", 280.3, -12 + i * 0.95);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3 - i; j++) make("crate", -318 + j * 0.95 + i * 0.47, -352, i * 0.91);
    for (let i = 0; i < 8; i++) make("barrel", -300 + (i % 4) * 0.8, -357 + Math.floor(i / 4) * 0.8);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3 - i; j++) make("crate", 284 + j * 0.95 + i * 0.47, -392, i * 0.91);

    for (const [name, size] of [["pushPlayer", new Vector3(0.6, 1.7, 0.6)], ["pushCar", new Vector3(2, 1.1, 4.6)]] as const) {
      const m = MeshBuilder.CreateBox(name, { width: size.x, height: size.y, depth: size.z }, scene);
      m.isVisible = false;
      m.position.set(0, -50, 0);
      m.rotationQuaternion = Quaternion.Identity();
      const agg = new PhysicsAggregate(m, PhysicsShapeType.BOX, { mass: 0 }, scene);
      agg.body.setMotionType(PhysicsMotionType.ANIMATED);
      agg.body.disablePreStep = true;
      this.pushers.push({ mesh: m, agg });
    }
  }

  update(player: { x: number; y: number; z: number } | null, car: { x: number; y: number; z: number; yaw: number } | null) {
    const q = Quaternion.Identity();
    const move = (i: number, x: number, y: number, z: number, yaw: number) => {
      Quaternion.RotationYawPitchRollToRef(yaw, 0, 0, q);
      this.pushers[i].agg.body.setTargetTransform(new Vector3(x, y, z), q);
    };
    if (player) move(0, player.x, player.y + 0.85, player.z, 0);
    else move(0, 0, -50, 0, 0);
    if (car) move(1, car.x, car.y + 0.75, car.z, car.yaw);
    else move(1, 0, -60, 0, 0);
    void this.scene;
  }
}
