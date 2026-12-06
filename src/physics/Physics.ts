import initJolt from 'jolt-physics';
import * as THREE from 'three';

export type JoltModule = Awaited<ReturnType<typeof initJolt>>;

/** Object layers. Static world geometry never moves; everything else is MOVING. */
export const LAYER_NON_MOVING = 0;
export const LAYER_MOVING = 1;
/** Ragdoll debris: collides with the world and cars, not with the player capsule. */
export const LAYER_DEBRIS = 2;
const NUM_OBJECT_LAYERS = 3;

export interface RayHit {
  distance: number;
  point: THREE.Vector3;
  bodyId: number;
}

/**
 * Thin wrapper around Jolt. Owns the physics system, layer filters and a set of
 * scratch Jolt vectors so per-frame code never allocates WASM objects.
 */
export class Physics {
  readonly J: JoltModule;
  readonly jolt: InstanceType<JoltModule['JoltInterface']>;
  readonly system: InstanceType<JoltModule['PhysicsSystem']>;
  readonly bi: InstanceType<JoltModule['BodyInterface']>;
  readonly gravity = new THREE.Vector3(0, -9.81, 0);

  // Scratch objects (reused; never hand these to code that keeps them).
  readonly tmpVec: InstanceType<JoltModule['Vec3']>;
  readonly tmpVec2: InstanceType<JoltModule['Vec3']>;
  readonly tmpRVec: InstanceType<JoltModule['RVec3']>;
  readonly tmpQuat: InstanceType<JoltModule['Quat']>;

  // Filters for queries and characters.
  readonly bpFilterMoving: InstanceType<JoltModule['DefaultBroadPhaseLayerFilter']>;
  readonly objFilterMoving: InstanceType<JoltModule['DefaultObjectLayerFilter']>;
  readonly bpFilterStatic: InstanceType<JoltModule['SpecifiedBroadPhaseLayerFilter']>;
  readonly objFilterStatic: InstanceType<JoltModule['SpecifiedObjectLayerFilter']>;
  readonly bodyFilter: InstanceType<JoltModule['BodyFilter']>;
  readonly shapeFilter: InstanceType<JoltModule['ShapeFilter']>;

  private rayCollector: InstanceType<JoltModule['CastRayClosestHitCollisionCollector']>;
  private raySettings: InstanceType<JoltModule['RayCastSettings']>;

  static async create(): Promise<Physics> {
    const J = await initJolt();
    return new Physics(J);
  }

  private constructor(J: JoltModule) {
    this.J = J;
    const objectFilter = new J.ObjectLayerPairFilterTable(NUM_OBJECT_LAYERS);
    objectFilter.EnableCollision(LAYER_NON_MOVING, LAYER_MOVING);
    objectFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);
    objectFilter.EnableCollision(LAYER_NON_MOVING, LAYER_DEBRIS);
    objectFilter.EnableCollision(LAYER_MOVING, LAYER_DEBRIS);
    objectFilter.EnableCollision(LAYER_DEBRIS, LAYER_DEBRIS);

    const BP_NON_MOVING = new J.BroadPhaseLayer(0);
    const BP_MOVING = new J.BroadPhaseLayer(1);
    const bpInterface = new J.BroadPhaseLayerInterfaceTable(NUM_OBJECT_LAYERS, 2);
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_NON_MOVING, BP_NON_MOVING);
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_MOVING, BP_MOVING);
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_DEBRIS, BP_MOVING);

    const settings = new J.JoltSettings();
    settings.mMaxBodies = 4096;
    settings.mMaxBodyPairs = 8192;
    settings.mMaxContactConstraints = 4096;
    settings.mObjectLayerPairFilter = objectFilter;
    settings.mBroadPhaseLayerInterface = bpInterface;
    settings.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(
      settings.mBroadPhaseLayerInterface, 2, settings.mObjectLayerPairFilter, NUM_OBJECT_LAYERS,
    );
    this.jolt = new J.JoltInterface(settings);
    J.destroy(settings);
    this.system = this.jolt.GetPhysicsSystem();
    this.bi = this.system.GetBodyInterface();
    this.system.SetGravity(new J.Vec3(0, -9.81, 0));

    this.tmpVec = new J.Vec3();
    this.tmpVec2 = new J.Vec3();
    this.tmpRVec = new J.RVec3();
    this.tmpQuat = new J.Quat();

    this.bpFilterMoving = new J.DefaultBroadPhaseLayerFilter(this.jolt.GetObjectVsBroadPhaseLayerFilter(), LAYER_MOVING);
    this.objFilterMoving = new J.DefaultObjectLayerFilter(this.jolt.GetObjectLayerPairFilter(), LAYER_MOVING);
    // Filters that only see static world geometry (camera collision, ground probes).
    this.bpFilterStatic = new J.SpecifiedBroadPhaseLayerFilter(new J.BroadPhaseLayer(0));
    this.objFilterStatic = new J.SpecifiedObjectLayerFilter(LAYER_NON_MOVING);
    this.bodyFilter = new J.BodyFilter();
    this.shapeFilter = new J.ShapeFilter();

    this.rayCollector = new J.CastRayClosestHitCollisionCollector();
    this.raySettings = new J.RayCastSettings();
  }

  vec(x: number, y: number, z: number) {
    this.tmpVec.Set(x, y, z);
    return this.tmpVec;
  }
  rvec(x: number, y: number, z: number) {
    this.tmpRVec.Set(x, y, z);
    return this.tmpRVec;
  }
  quat(q: THREE.Quaternion) {
    this.tmpQuat.Set(q.x, q.y, q.z, q.w);
    return this.tmpQuat;
  }

  /** Adds a static box. `rotY` rotates around the vertical axis. Returns the body id index. */
  addStaticBox(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, rotY = 0, friction = 0.8) {
    const J = this.J;
    const shape = new J.BoxShape(new J.Vec3(hx, hy, hz), Math.min(0.05, hx * 0.5, hy * 0.5, hz * 0.5));
    const q = rotY === 0 ? J.Quat.prototype.sIdentity() : J.Quat.prototype.sRotation(new J.Vec3(0, 1, 0), rotY);
    const settings = new J.BodyCreationSettings(shape, new J.RVec3(cx, cy, cz), q, J.EMotionType_Static, LAYER_NON_MOVING);
    settings.mFriction = friction;
    const body = this.bi.CreateBody(settings);
    this.bi.AddBody(body.GetID(), J.EActivation_DontActivate);
    J.destroy(settings);
    return body;
  }

  /**
   * Heightfield terrain. `heights` is row-major (z rows, x columns) with `count` samples per
   * side, covering `size` metres centred on the origin.
   */
  addHeightField(heights: Float32Array, count: number, size: number) {
    const J = this.J;
    const cell = size / (count - 1);
    const settings = new J.HeightFieldShapeSettings();
    settings.mOffset = new J.Vec3(-size / 2, 0, -size / 2);
    settings.mScale = new J.Vec3(cell, 1, cell);
    settings.mSampleCount = count;
    settings.mBlockSize = 4;
    settings.mBitsPerSample = 8;
    settings.mHeightSamples.resize(count * count);
    const ptr = J.getPointer(settings.mHeightSamples.data());
    const dst = new Float32Array(J.HEAPF32.buffer, ptr, count * count);
    dst.set(heights);
    const result = settings.Create();
    if (result.HasError()) throw new Error('Heightfield failed: ' + result.GetError().c_str());
    const shape = result.Get();
    const body = new J.BodyCreationSettings(shape, new J.RVec3(0, 0, 0), J.Quat.prototype.sIdentity(), J.EMotionType_Static, LAYER_NON_MOVING);
    body.mFriction = 0.9;
    const b = this.bi.CreateBody(body);
    this.bi.AddBody(b.GetID(), J.EActivation_DontActivate);
    J.destroy(body);
    return b;
  }

  /** Ray cast. `staticOnly` restricts hits to world geometry (camera collision, spawning). */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, staticOnly = true): RayHit | null {
    const J = this.J;
    const ray = new J.RRayCast(new J.RVec3(origin.x, origin.y, origin.z), new J.Vec3(dir.x * maxDist, dir.y * maxDist, dir.z * maxDist));
    this.rayCollector.Reset();
    this.system.GetNarrowPhaseQuery().CastRay(
      ray, this.raySettings, this.rayCollector,
      staticOnly ? this.bpFilterStatic : this.bpFilterMoving,
      staticOnly ? this.objFilterStatic : this.objFilterMoving,
      this.bodyFilter, this.shapeFilter,
    );
    let hit: RayHit | null = null;
    if (this.rayCollector.HadHit()) {
      const f = this.rayCollector.mHit.mFraction;
      hit = {
        distance: f * maxDist,
        point: origin.clone().addScaledVector(dir, f * maxDist),
        bodyId: this.rayCollector.mHit.mBodyID.GetIndexAndSequenceNumber(),
      };
    }
    J.destroy(ray);
    return hit;
  }

  step(dt: number) {
    // Jolt wants at least one collision step per 1/60 s for stable vehicles.
    const steps = dt > 1 / 55 ? 2 : 1;
    this.jolt.Step(dt, steps);
  }
}
