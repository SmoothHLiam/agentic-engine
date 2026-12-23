import * as THREE from 'three';
import type * as RAPIER from '@dimforge/rapier3d-compat';
import { Behaviour, Component, GameObject, Transform, builtin } from './gameobject.ts';
import { MeshFilter } from './components/render.ts';
import type { World } from './world.ts';

type R = typeof RAPIER;
type V3 = { x: number; y: number; z: number };

const v3 = (v: any) => new THREE.Vector3(v?.x ?? v?.[0] ?? 0, v?.y ?? v?.[1] ?? 0, v?.z ?? v?.[2] ?? 0);

/** A vector that writes straight through to the physics body, so `velocity.y = 5` works. */
class LiveVector extends THREE.Vector3 {
  _get: (() => V3) | null = null;
  _set: ((v: V3) => void) | null = null;
  override clone(): any { return new THREE.Vector3(this.x, this.y, this.z); }
}
for (const k of ['x', 'y', 'z'] as const) {
  Object.defineProperty(LiveVector.prototype, k, {
    get(this: LiveVector) { return this._get ? this._get()[k] : 0; },
    set(this: LiveVector, n: number) { if (!this._get) return; const c = this._get(); this._set!({ x: c.x, y: c.y, z: c.z, [k]: n }); },
  });
}
const live = (get: () => V3, set: (v: V3) => void) => { const v = new LiveVector(); v._get = get; v._set = set; return v; };

interface Pose { p: THREE.Vector3; q: THREE.Quaternion }
const pose = (): Pose => ({ p: new THREE.Vector3(), q: new THREE.Quaternion() });
const _s = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();

function worldPose(o: THREE.Object3D, out: Pose): Pose { o.updateWorldMatrix(true, false); o.matrixWorld.decompose(out.p, out.q, _s); return out; }
const finite = (v: { x: number; y: number; z: number }) => Number.isFinite(v.x + v.y + v.z);
const samePose = (a: Pose, b: Pose) => a.p.distanceToSquared(b.p) < 1e-10 && Math.abs(a.q.dot(b.q)) > 1 - 1e-10;

export class Rigidbody extends Component {
  declare mass: number; declare drag: number; declare angularDrag: number; declare useGravity: boolean; declare isKinematic: boolean;
  _body: RAPIER.RigidBody | null = null;
  cur = pose(); prev = pose(); written = pose(); target: Pose | null = null;
  lastVel = new THREE.Vector3();
  readonly _vel = live(() => this.body?.linvel() ?? { x: 0, y: 0, z: 0 }, (v) => this.body?.setLinvel(v, true));
  readonly _ang = live(() => this.body?.angvel() ?? { x: 0, y: 0, z: 0 }, (v) => this.body?.setAngvel(v, true));

  /** The Rapier body, for anything not covered here. */
  get body(): RAPIER.RigidBody | null { if (!this._body) this.world.physics?.flush(); return this._body; }

  /** Metres per second. Read it, assign it, or set one axis: `rb.velocity.y = 5`. */
  get velocity(): THREE.Vector3 { return this._vel; }
  set velocity(v: any) { const n = v3(v); this.body?.setLinvel(n, true); }
  /** Radians per second. */
  get angularVelocity(): THREE.Vector3 { return this._ang; }
  set angularVelocity(v: any) { this.body?.setAngvel(v3(v), true); }
  get position(): THREE.Vector3 { return this._body ? v3(this._body.translation()) : this.transform.worldPosition; }
  set position(v: any) { this.transform.worldPosition = v3(v); }
  get isSleeping(): boolean { return this._body?.isSleeping() ?? true; }
  sleep() { this.body?.sleep(); }
  wakeUp() { this.body?.wakeUp(); }

  /** mode: 'force' (default), 'impulse', 'acceleration' or 'velocityChange'. */
  addForce(force: any, mode: string = 'force'): void {
    const b = this.body; if (!b || this._values.isKinematic) return;
    b.applyImpulse(v3(force).multiplyScalar(this.scaleFor(mode)), true);
  }
  addRelativeForce(force: any, mode?: string): void { this.addForce(this.transform.transformDirection(v3(force)), mode); }
  addForceAtPosition(force: any, at: any, mode: string = 'force'): void {
    const b = this.body; if (!b || this._values.isKinematic) return;
    b.applyImpulseAtPoint(v3(force).multiplyScalar(this.scaleFor(mode)), v3(at), true);
  }
  addTorque(torque: any, mode: string = 'force'): void {
    const b = this.body; if (!b || this._values.isKinematic) return;
    if (mode === 'velocityChange') { const w = b.angvel(), t = v3(torque); b.setAngvel({ x: w.x + t.x, y: w.y + t.y, z: w.z + t.z }, true); } else b.applyTorqueImpulse(v3(torque).multiplyScalar(this.scaleFor(mode)), true);
  }
  addExplosionForce(force: number, center: any, radius: number, upwards = 0): void {
    const b = this.body; if (!b) return;
    const c = v3(center), d = v3(b.worldCom()).sub(c), dist = d.length();
    if (dist > radius) return;
    d.y += upwards;
    this.addForceAtPosition(d.normalize().multiplyScalar(force * (1 - dist / radius)), v3(b.worldCom()), 'impulse');
  }
  private scaleFor(mode: string): number {
    const dt = this.world.settings.fixedTimestep;
    return mode === 'impulse' ? 1 : mode === 'velocityChange' ? this._values.mass : mode === 'acceleration' ? this._values.mass * dt : dt;
  }
  /** Moves a kinematic body smoothly, pushing whatever is in the way. */
  movePosition(p: any): void { (this.target ??= { p: this.position.clone(), q: worldPose(this.gameObject.object3D, pose()).q }).p.copy(v3(p)); }
  moveRotation(q: any): void { (this.target ??= { p: this.position.clone(), q: new THREE.Quaternion() }).q.copy(q.isQuaternion ? q : _q.setFromEuler(new THREE.Euler(q.x * Math.PI / 180, q.y * Math.PI / 180, q.z * Math.PI / 180, 'YXZ'))); }

  override _changed(p: string) {
    if (p === 'isKinematic' || p === 'mass') { this.world.physics?.dirtyBody(this); return; }
    if (this._body) this.world.physics?.tune(this);
  }
  override _setLive(v: boolean) { if (v) this.world.physics?.addBody(this); else this.world.physics?.removeBody(this); }
}

export abstract class Collider extends Component {
  declare isTrigger: boolean; declare center: THREE.Vector3;
  _handles: RAPIER.Collider[] = [];
  _rb: Rigidbody | null = null;
  _pose = pose();
  _scale = new THREE.Vector3(1, 1, 1);
  /** The Rigidbody that moves this collider, or null when it is static. */
  get attachedRigidbody(): Rigidbody | null { return this._rb; }
  /** Shape at the given world scale, in the object's own space. */
  abstract _shape(r: R, s: THREE.Vector3): { desc: RAPIER.ColliderDesc; q?: THREE.Quaternion; offset?: THREE.Vector3; volume: number } | null;
  override _changed(_p?: string) { if (this._live) this.world.physics?.dirtyCollider(this); }
  override _setLive(v: boolean) { if (v) this.world.physics?.addCollider(this); else this.world.physics?.removeCollider(this); }
  /** Axis-aligned bounds in world space. */
  get bounds(): THREE.Box3 { return new THREE.Box3().setFromObject(this.gameObject.object3D); }
}

const tiny = (n: number) => Math.max(0.0005, Math.abs(n));

export class BoxCollider extends Collider {
  declare size: THREE.Vector3;
  _shape(r: R, s: THREE.Vector3) {
    const z = this._values.size, hx = tiny(z.x * s.x / 2), hy = tiny(z.y * s.y / 2), hz = tiny(z.z * s.z / 2);
    return { desc: r.ColliderDesc.cuboid(hx, hy, hz), volume: hx * hy * hz * 8 };
  }
}
export class SphereCollider extends Collider {
  declare radius: number;
  _shape(r: R, s: THREE.Vector3) { const q = tiny(this._values.radius * Math.max(Math.abs(s.x), Math.abs(s.y), Math.abs(s.z))); return { desc: r.ColliderDesc.ball(q), volume: 4.19 * q ** 3 }; }
}
export class CapsuleCollider extends Collider {
  declare radius: number; declare height: number; declare direction: string;
  _shape(r: R, s: THREE.Vector3) {
    const d = this._values.direction, a = Math.abs(d === 'x' ? s.x : d === 'z' ? s.z : s.y), b = d === 'x' ? Math.max(Math.abs(s.y), Math.abs(s.z)) : d === 'z' ? Math.max(Math.abs(s.x), Math.abs(s.y)) : Math.max(Math.abs(s.x), Math.abs(s.z));
    const rad = tiny(this._values.radius * b), half = Math.max(0.0001, this._values.height * a / 2 - rad);
    const q = d === 'x' ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2) : d === 'z' ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2) : undefined;
    return { desc: r.ColliderDesc.capsule(half, rad), q, volume: Math.PI * rad * rad * (half * 2 + rad * 4 / 3) };
  }
}
export class MeshCollider extends Collider {
  declare convex: boolean;
  _shape(r: R, s: THREE.Vector3) {
    const f = this.gameObject.getComponent(MeshFilter);
    if (!f || f.isLoading) return null;
    const ax = Math.abs(s.x), ay = Math.abs(s.y), az = Math.abs(s.z), kind = f._values.mesh;
    // Flat floors get some thickness below the surface, so nothing fast can fall through.
    if (kind === 'plane' && !(f as any).custom) return { desc: r.ColliderDesc.cuboid(5 * ax, 0.25, 5 * az), offset: new THREE.Vector3(0, -0.25, 0), volume: 50 * ax * az };
    if (kind === 'cylinder' && Math.abs(ax - az) < 1e-4) return { desc: r.ColliderDesc.cylinder(ay, 0.5 * ax), volume: Math.PI * 0.5 * ax * ax * ay };
    if (kind === 'cone' && Math.abs(ax - az) < 1e-4) return { desc: r.ColliderDesc.cone(0.5 * ay, 0.5 * ax), volume: 0.26 * ax * ax * ay };
    const g = f.geometry, pos = g.getAttribute('position');
    if (!pos) return null;
    const verts = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) { verts[i * 3] = pos.getX(i) * s.x; verts[i * 3 + 1] = pos.getY(i) * s.y; verts[i * 3 + 2] = pos.getZ(i) * s.z; }
    const box = new THREE.Box3().setFromArray(verts), size = box.getSize(new THREE.Vector3()), volume = Math.max(1e-6, size.x * size.y * size.z * 0.6);
    const moving = this._rb && !this._rb._values.isKinematic;
    if (this._values.convex || this._values.isTrigger || moving) {
      if (moving && !this._values.convex) this.world.log('warn', `MeshCollider on ${this.gameObject.path} moves with a Rigidbody, so it is treated as Convex. Turn Convex on to hide this.`);
      const d = r.ColliderDesc.convexHull(verts);
      return d ? { desc: d, volume } : { desc: r.ColliderDesc.cuboid(tiny(size.x / 2), tiny(size.y / 2), tiny(size.z / 2)), volume };
    }
    const index = g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: pos.count }, (_, i) => i);
    return { desc: r.ColliderDesc.trimesh(verts, index, r.TriMeshFlags.FIX_INTERNAL_EDGES), volume };
  }
}

export class CharacterController extends Collider {
  declare slopeLimit: number; declare stepOffset: number; declare radius: number; declare height: number;
  /** Whether the last move() ended on the ground. */
  isGrounded = false;
  velocity = new THREE.Vector3();
  _ctrl: RAPIER.KinematicCharacterController | null = null;
  /** Triggers only notice things that have a body. */
  _own: RAPIER.RigidBody | null = null;
  private fall = 0;
  _shape(r: R, s: THREE.Vector3) {
    const rad = tiny(this._values.radius * Math.max(Math.abs(s.x), Math.abs(s.z))), half = Math.max(0.0001, this._values.height * Math.abs(s.y) / 2 - rad);
    return { desc: r.ColliderDesc.capsule(half, rad), volume: Math.PI * rad * rad * half * 2 };
  }
  /** Moves by a distance, sliding along walls and climbing steps. Multiply speeds by Time.deltaTime. */
  move(motion: any): boolean { return this.world.physics?.moveCharacter(this, v3(motion)) ?? false; }
  /** Moves at a speed in metres per second and applies gravity for you. */
  simpleMove(speed: any): boolean {
    const dt = this.world.physics?.frameDt ?? 0.016, v = v3(speed);
    this.fall = this.isGrounded ? -1 : this.fall + this.world.settings.gravity[1] * dt;
    return this.move({ x: v.x * dt, y: this.fall * dt, z: v.z * dt });
  }
  override _changed(p: string) { super._changed(); if (p) this.world.physics?.tuneCharacter(this); }
}

abstract class Joint extends Component {
  _joint: RAPIER.ImpulseJoint | null = null;
  _anchorBody: RAPIER.RigidBody | null = null;
  declare connectedBody: string;
  abstract _make(r: R, a1: V3, a2: V3, rel: THREE.Quaternion): RAPIER.JointData;
  _after?(): void;
  override _changed() { if (this._live) { this.world.physics?.removeJoint(this); this.world.physics?.addJoint(this); } }
  override _setLive(v: boolean) { if (v) this.world.physics?.addJoint(this); else this.world.physics?.removeJoint(this); }
}
export class HingeJoint extends Joint {
  _make(r: R, a1: V3, a2: V3) { return r.JointData.revolute(a1, a2, v3(this._values.axis).normalize()); }
  _after() {
    const j = this._joint as any, v = this._values;
    if (v.useLimits) j.setLimits(v.minAngle * Math.PI / 180, v.maxAngle * Math.PI / 180);
    if (v.motorForce > 0) j.configureMotorVelocity(v.motorSpeed * Math.PI / 180, v.motorForce);
  }
}
export class FixedJoint extends Joint { _make(r: R, a1: V3, a2: V3, rel: THREE.Quaternion) { return r.JointData.fixed(a1, { x: 0, y: 0, z: 0, w: 1 }, a2, rel); } }
export class SpringJoint extends Joint { _make(r: R, a1: V3, a2: V3) { return r.JointData.spring(this._values.restLength, this._values.spring, this._values.damper, a1, a2); } }

export interface RaycastHit { point: THREE.Vector3; normal: THREE.Vector3; distance: number; collider: Collider; gameObject: GameObject; transform: Transform; rigidbody: Rigidbody | null }
export interface QueryOptions { ignore?: any; layers?: string | string[]; triggers?: boolean }

export class PhysicsWorld {
  readonly w: RAPIER.World;
  private queue: RAPIER.EventQueue;
  private bodies = new Set<Rigidbody>();
  private colliders = new Set<Collider>();
  private byHandle = new Map<number, Collider>();
  private todo = new Set<Component>();
  private joints = new Set<Joint>();
  private pairs = new Map<string, { a: Collider; b: Collider; trigger: boolean }>();
  private layerBits = new Map<string, number>();
  private blocked = new Map<string, Set<string>>();
  frameDt = 0.016;
  steps = 0;

  constructor(private world: World, readonly r: R) {
    const g = world.settings.gravity;
    this.w = new r.World({ x: g[0], y: g[1], z: g[2] });
    this.queue = new r.EventQueue(true);
  }
  setGravity(g: number[] | V3): void { const v = v3(g); this.w.gravity = { x: v.x, y: v.y, z: v.z }; for (const b of this.bodies) b._body?.wakeUp(); }

  // ---------------------------------------------------------------- bookkeeping

  addBody(b: Rigidbody) { this.bodies.add(b); this.todo.add(b); }
  removeBody(b: Rigidbody) {
    this.bodies.delete(b); this.todo.delete(b);
    if (b._body) { for (const c of this.colliders) if (c._rb === b) { this.drop(c); this.todo.add(c); } this.w.removeRigidBody(b._body); b._body = null; }
  }
  dirtyBody(b: Rigidbody) {
    if (!this.bodies.has(b)) return;
    if (b._body) { const v = v3(b._body.linvel()), a = v3(b._body.angvel()); this.removeBody(b); this.addBody(b); this.flush(); (b._body as any)?.setLinvel(v, true); (b._body as any)?.setAngvel(a, true); }
  }
  addCollider(c: Collider) { this.colliders.add(c); this.todo.add(c); }
  dirtyCollider(c: Collider) { if (this.colliders.has(c)) { this.drop(c); this.todo.add(c); } }
  removeCollider(c: Collider) {
    this.drop(c); this.colliders.delete(c); this.todo.delete(c);
    if (c instanceof CharacterController && c._ctrl) { this.w.removeCharacterController(c._ctrl); c._ctrl = null; }
    for (const [k, p] of this.pairs) if (p.a === c || p.b === c) { this.pairs.delete(k); this.notify(p.a === c ? p.b : p.a, c, p.trigger ? 'onTriggerExit' : 'onCollisionExit', p.trigger, false); }
  }
  addJoint(j: Joint) { this.joints.add(j); this.todo.add(j); }
  removeJoint(j: Joint) { this.joints.delete(j); this.todo.delete(j); if (j._joint && this.w.impulseJoints.contains(j._joint.handle)) this.w.removeImpulseJoint(j._joint, true); if (j._anchorBody) this.w.removeRigidBody(j._anchorBody); j._joint = null; j._anchorBody = null; }

  private drop(c: Collider) { for (const h of c._handles) { this.byHandle.delete(h.handle); if (this.w.colliders.contains(h.handle)) this.w.removeCollider(h, true); } c._handles = []; if (c instanceof CharacterController && c._own) { this.w.removeRigidBody(c._own); c._own = null; } }

  /** Creates whatever was added since the last step. */
  flush(): void {
    if (!this.todo.size) return;
    const list = [...this.todo];
    this.todo.clear();
    const reattach = new Set<Collider>();
    for (const c of list) if (c instanceof Rigidbody) { this.makeBody(c); for (const x of this.colliders) if (this.ownerOf(x) === c) reattach.add(x); }
    for (const c of list) if (c instanceof Collider) reattach.add(c);
    const touched = new Set<Rigidbody>();
    for (const c of reattach) { this.drop(c); this.makeCollider(c); if (c._rb) touched.add(c._rb); }
    for (const b of touched) this.setMass(b);
    for (const c of list) if (c instanceof Rigidbody && !touched.has(c)) this.setMass(c);
    for (const c of list) if (c instanceof Joint) this.makeJoint(c);
  }

  private ownerOf(c: Collider): Rigidbody | null {
    for (let g: GameObject | null = c.gameObject; g; g = g.parent) { const r = g.getComponent(Rigidbody); if (r && r._live) return r; }
    return null;
  }

  private makeBody(b: Rigidbody): void {
    if (b._body) return;
    const v = b._values, r = this.r;
    worldPose(b.gameObject.object3D, b.cur);
    b.prev.p.copy(b.cur.p); b.prev.q.copy(b.cur.q); b.written.p.copy(b.cur.p); b.written.q.copy(b.cur.q);
    const d = v.isKinematic ? r.RigidBodyDesc.kinematicPositionBased() : r.RigidBodyDesc.dynamic();
    d.setTranslation(b.cur.p.x, b.cur.p.y, b.cur.p.z).setRotation(b.cur.q);
    b._body = this.w.createRigidBody(d);
    this.tune(b);
  }
  tune(b: Rigidbody): void {
    const v = b._values, o = b._body!;
    o.setLinearDamping(v.drag); o.setAngularDamping(v.angularDrag);
    o.setGravityScale(v.useGravity ? 1 : 0, true);
    o.enableCcd(v.collisionDetection !== 'discrete');
    const off = (s: string, a: string) => !s.includes(a);
    o.setEnabledTranslations(off(v.freezePosition, 'x'), off(v.freezePosition, 'y'), off(v.freezePosition, 'z'), true);
    o.setEnabledRotations(off(v.freezeRotation, 'x'), off(v.freezeRotation, 'y'), off(v.freezeRotation, 'z'), true);
  }
  private setMass(b: Rigidbody): void {
    if (!b._body) return;
    const own = [...this.colliders].filter((c) => c._rb === b && c._handles.length && !c._values.isTrigger) as (Collider & { _vol: number })[];
    const total = own.reduce((s, c) => s + c._vol, 0);
    if (total > 0) { for (const c of own) for (const h of c._handles) h.setMass((b._values.mass * c._vol) / total); b._body.setAdditionalMass(0, false); } else b._body.setAdditionalMassProperties(b._values.mass, { x: 0, y: 0, z: 0 }, { x: b._values.mass * 0.1, y: b._values.mass * 0.1, z: b._values.mass * 0.1 }, { x: 0, y: 0, z: 0, w: 1 }, true);
  }

  private groups(layer: string): number {
    if (!this.layerBits.has(layer)) this.layerBits.set(layer, this.layerBits.size % 16);
    let mask = 0xffff;
    for (const other of this.blocked.get(layer) ?? []) { if (!this.layerBits.has(other)) this.layerBits.set(other, this.layerBits.size % 16); mask &= ~(1 << this.layerBits.get(other)!); }
    return ((1 << this.layerBits.get(layer)!) << 16) | mask;
  }
  ignoreLayerCollision(a: string, b: string, ignore = true): void {
    for (const [x, y] of [[a, b], [b, a]]) { const s = this.blocked.get(x) ?? new Set(); if (ignore) s.add(y); else s.delete(y); this.blocked.set(x, s); }
    for (const c of this.colliders) for (const h of c._handles) h.setCollisionGroups(this.groups(c.gameObject.layer));
  }

  private makeCollider(c: Collider): void {
    const r = this.r, go = c.gameObject;
    if (!this.colliders.has(c)) return;
    const isChar = c instanceof CharacterController;
    const rb = isChar ? null : this.ownerOf(c);
    c._rb = rb;
    go.object3D.updateWorldMatrix(true, false);
    go.object3D.matrixWorld.decompose(c._pose.p, c._pose.q, c._scale);
    const s = c._shape(r, c._scale);
    if (!s) return;
    (c as any)._vol = s.volume;
    const center = (c._values.center ? c._values.center.clone() : new THREE.Vector3()).multiply(c._scale);
    if (s.offset) center.add(s.offset);
    const local = { p: center.applyQuaternion(c._pose.q).add(c._pose.p), q: c._pose.q.clone() };
    if (s.q) local.q.multiply(s.q);
    const own = isChar ? ((c as CharacterController)._own = this.w.createRigidBody(r.RigidBodyDesc.kinematicPositionBased().setTranslation(c._pose.p.x, c._pose.p.y, c._pose.p.z).setRotation(c._pose.q))) : null;
    if (rb || own) {
      const at = rb ? rb.cur : c._pose, inv = at.q.clone().invert();
      local.p.sub(at.p).applyQuaternion(inv);
      local.q.premultiply(inv);
    }
    const d = s.desc, v = c._values, mat = this.world.assets.physicMaterial(v.material ?? '');
    const rule = (n: string) => ({ average: r.CoefficientCombineRule.Average, minimum: r.CoefficientCombineRule.Min, multiply: r.CoefficientCombineRule.Multiply, maximum: r.CoefficientCombineRule.Max } as any)[n] ?? r.CoefficientCombineRule.Average;
    d.setTranslation(local.p.x, local.p.y, local.p.z).setRotation(local.q).setSensor(!!v.isTrigger)
      .setFriction(mat.friction).setRestitution(mat.bounciness).setFrictionCombineRule(rule(mat.frictionCombine)).setRestitutionCombineRule(rule(mat.bounceCombine))
      .setActiveEvents(r.ActiveEvents.COLLISION_EVENTS).setCollisionGroups(this.groups(go.layer));
    if (v.isTrigger || isChar || rb?._values.isKinematic) d.setActiveCollisionTypes(r.ActiveCollisionTypes.ALL);
    const h = this.w.createCollider(d, rb?._body ?? own ?? undefined);
    c._handles = [h];
    this.byHandle.set(h.handle, c);
    if (isChar) this.tuneCharacter(c as CharacterController);
  }

  private makeJoint(j: Joint): void {
    if (!this.joints.has(j)) return;
    const rb = j.getComponent(Rigidbody);
    if (!rb?._body) { this.world.log('warn', `${j.typeName} on ${j.gameObject.path} needs a Rigidbody.`); return; }
    const a1 = j._values.anchor ? j._values.anchor.clone().multiply(j.gameObject.object3D.getWorldScale(_s)) : new THREE.Vector3();
    const at = a1.clone().applyQuaternion(rb.cur.q).add(rb.cur.p);
    const ref = j._values.connectedBody, otherGo = ref instanceof GameObject ? ref : ref ? this.world.find(ref) : null;
    const other = otherGo?.getComponent(Rigidbody);
    if (ref && !other) this.world.log('warn', `${j.typeName} on ${j.gameObject.path}: "${ref}" has no Rigidbody, so the joint is pinned to the world.`);
    let b2 = other?._body ?? null;
    const p2 = pose();
    if (!b2) { p2.p.copy(at); b2 = j._anchorBody = this.w.createRigidBody(this.r.RigidBodyDesc.fixed().setTranslation(at.x, at.y, at.z)); } else { p2.p.copy(other!.cur.p); p2.q.copy(other!.cur.q); }
    const inv = p2.q.clone().invert(), a2 = at.clone().sub(p2.p).applyQuaternion(inv), rel = inv.multiply(rb.cur.q);
    j._joint = this.w.createImpulseJoint(j._make(this.r, a1, a2, rel), rb._body, b2, true);
    j._after?.();
  }

  // ---------------------------------------------------------------- characters

  tuneCharacter(c: CharacterController): void {
    const v = c._values;
    if (!c._ctrl) c._ctrl = this.w.createCharacterController(Math.max(0.001, v.skinWidth));
    const k = c._ctrl;
    k.setOffset(Math.max(0.001, v.skinWidth));
    k.setMaxSlopeClimbAngle((v.slopeLimit * Math.PI) / 180);
    k.setMinSlopeSlideAngle((v.slopeLimit * Math.PI) / 180);
    if (v.stepOffset > 0) k.enableAutostep(v.stepOffset, Math.max(0.05, v.radius * 0.4), false); else k.disableAutostep();
    k.enableSnapToGround(Math.max(0.05, v.stepOffset));
    k.setApplyImpulsesToDynamicBodies(true);
    k.setCharacterMass(60);
  }

  moveCharacter(c: CharacterController, motion: THREE.Vector3): boolean {
    this.flush();
    const col = c._handles[0], k = c._ctrl;
    if (!col || !k || !c._live || !this.sane(c.gameObject, finite(motion), 'movement')) return false;
    this.syncStatic(c);
    if (motion.y > 0) k.disableSnapToGround(); else k.enableSnapToGround(Math.max(0.05, c._values.stepOffset));
    k.computeColliderMovement(col, motion, this.r.QueryFilterFlags.EXCLUDE_SENSORS, this.groups(c.gameObject.layer), (o) => o.handle !== col.handle);
    const m = k.computedMovement(), was = c.isGrounded;
    c.isGrounded = k.computedGrounded();
    const p = c.transform.worldPosition;
    c.transform.worldPosition = p.add(v3(m));
    c.velocity.set(m.x, m.y, m.z).divideScalar(Math.max(1e-4, this.frameDt));
    this.syncStatic(c);
    for (let i = 0; i < k.numComputedCollisions(); i++) {
      const hit = k.computedCollision(i), other = hit?.collider ? this.byHandle.get(hit.collider.handle) : null;
      if (hit && other) this.send(c.gameObject, 'onControllerColliderHit', { gameObject: other.gameObject, transform: other.transform, collider: other, rigidbody: other._rb, point: v3(hit.witness1), normal: v3(hit.normal1), moveDirection: motion.clone().normalize() });
    }
    return c.isGrounded || was;
  }

  /** A position, rotation or speed that isn't a number would bring the whole physics world down. */
  private sane(go: GameObject, ok: boolean, what: string): boolean { if (!ok && !this.told.has(go)) { this.told.add(go); this.world.log('error', `${go.path} has a ${what} that isn't a number (NaN), so physics is ignoring it. A script probably used a value before setting it.`); } return ok; }
  private told = new WeakSet<GameObject>();

  /** Follows an object that has no Rigidbody but was moved by a script or animation. */
  private syncStatic(c: Collider): void {
    if (c._rb || !c._handles.length) return;
    const p = pose(), o = c.gameObject.object3D;
    o.updateWorldMatrix(true, false);
    o.matrixWorld.decompose(p.p, p.q, _s);
    if (!this.sane(c.gameObject, finite(p.p) && finite(p.q) && finite(_s), 'position, rotation or scale')) return;
    if (_s.distanceToSquared(c._scale) > 1e-8) { this.drop(c); this.makeCollider(c); return; }
    if (samePose(p, c._pose)) return;
    if (c instanceof CharacterController && c._own) { c._own.setTranslation(p.p, true); c._own.setRotation(p.q, true); c._pose = p; this.w.propagateModifiedBodyPositionsToColliders(); return; }
    const h = c._handles[0], delta = p.q.clone().multiply(c._pose.q.clone().invert());
    const at = v3(h.translation()).sub(c._pose.p).applyQuaternion(delta).add(p.p), rot = h.rotation();
    h.setTranslation(at);
    h.setRotation(delta.multiply(new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w)));
    c._pose = p;
  }

  // ---------------------------------------------------------------- stepping

  /** Puts bodies back at their exact physics position before scripts' fixedUpdate runs. */
  beginFrame(dt: number): void {
    this.frameDt = dt;
    this.flush();
    for (const b of this.bodies) {
      if (!b._body) continue;
      const now = worldPose(b.gameObject.object3D, pose());
      if (!samePose(now, b.written)) this.teleport(b, now);
      else if (!b._values.isKinematic) this.write(b, b.cur);
    }
  }
  private teleport(b: Rigidbody, to: Pose): void {
    if (!this.sane(b.gameObject, finite(to.p) && finite(to.q), 'position or rotation')) { this.write(b, b.cur); return; }
    b.written.p.copy(to.p); b.written.q.copy(to.q);
    if (b._values.isKinematic) { b.target = { p: to.p.clone(), q: to.q.clone() }; return; }
    for (const x of [b.cur, b.prev]) { x.p.copy(to.p); x.q.copy(to.q); }
    b._body!.setTranslation(to.p, true); b._body!.setRotation(to.q, true);
  }
  private write(b: Rigidbody, to: Pose): void {
    const o = b.gameObject.object3D, par = o.parent!;
    if (par === this.world.scene) { o.position.copy(to.p); o.quaternion.copy(to.q); } else {
      par.updateWorldMatrix(true, false);
      _m.compose(to.p, to.q, _s.set(1, 1, 1)).premultiply(par.matrixWorld.clone().invert());
      const s = new THREE.Vector3();
      _m.decompose(o.position, o.quaternion, s);
    }
    worldPose(o, b.written);
  }

  step(dt: number): void {
    this.flush();
    for (const b of this.bodies) {
      const o = b._body;
      if (!o) continue;
      const now = worldPose(b.gameObject.object3D, pose());
      if (!samePose(now, b.written)) this.teleport(b, now);
      if (b._values.isKinematic) {
        const t = b.target;
        if (t) { o.setNextKinematicTranslation(t.p); o.setNextKinematicRotation(t.q); }
      } else { const l = o.linvel(); b.lastVel.set(l.x, l.y, l.z); }
    }
    // Static things aren't expected to move, so they are only checked now and then.
    const all = this.steps % 20 === 0;
    for (const c of this.colliders) if (all || !c.gameObject.isStatic) this.syncStatic(c);
    this.w.timestep = dt;
    this.w.step(this.queue);
    this.steps++;
    for (const b of this.bodies) {
      const o = b._body;
      if (!o) continue;
      b.prev.p.copy(b.cur.p); b.prev.q.copy(b.cur.q);
      const t = o.translation(), q = o.rotation();
      b.cur.p.set(t.x, t.y, t.z); b.cur.q.set(q.x, q.y, q.z, q.w);
      if (!Number.isFinite(t.x + t.y + t.z)) { this.world.log('error', `Physics blew up on ${b.gameObject.path}; the object was stopped.`); b._body = null; continue; }
      if (b._values.isKinematic) { if (b.target) this.write(b, b.cur); b.target = null; } else if (!samePose(b.prev, b.cur)) this.write(b, b.cur);
    }
    this.events();
  }

  /** Shows moving bodies between two physics steps, so motion is smooth at any frame rate. */
  endFrame(alpha: number): void {
    for (const b of this.bodies) {
      if (!b._body || b._values.isKinematic || b._values.interpolation === 'none' || samePose(b.prev, b.cur)) continue;
      const now = worldPose(b.gameObject.object3D, pose());
      if (!samePose(now, b.written)) continue;
      const k = b._values.interpolation === 'extrapolate' ? 1 + alpha : alpha;
      this.write(b, { p: b.prev.p.clone().lerp(b.cur.p, k), q: b.prev.q.clone().slerp(b.cur.q, k) });
    }
  }

  // ---------------------------------------------------------------- events

  private events(): void {
    const list: [Collider, Collider, boolean][] = [];
    this.queue.drainCollisionEvents((h1, h2, on) => { const a = this.byHandle.get(h1), b = this.byHandle.get(h2); if (a && b) list.push([a, b, on]); });
    const fresh = new Set<string>();
    for (const [a, b, on] of list) {
      const key = a._handles[0]?.handle + ':' + b._handles[0]?.handle, trigger = !!(a._values.isTrigger || b._values.isTrigger);
      if (on) { if (this.pairs.has(key)) continue; this.pairs.set(key, { a, b, trigger }); fresh.add(key); } else if (!this.pairs.delete(key)) continue;
      this.both(a, b, trigger ? (on ? 'onTriggerEnter' : 'onTriggerExit') : on ? 'onCollisionEnter' : 'onCollisionExit', trigger, on);
    }
    for (const [k, p] of this.pairs) if (!fresh.has(k)) this.both(p.a, p.b, p.trigger ? 'onTriggerStay' : 'onCollisionStay', p.trigger, true);
  }
  private both(a: Collider, b: Collider, m: string, trigger: boolean, contacts: boolean): void { this.notify(a, b, m, trigger, contacts); this.notify(b, a, m, trigger, contacts); }

  private notify(self: Collider, other: Collider, method: string, trigger: boolean, contacts: boolean): void {
    const targets = new Set([self.gameObject, self._rb?.gameObject].filter(Boolean) as GameObject[]);
    let arg: any = null;
    for (const go of targets) {
      if (go.destroyed) continue;
      for (const c of [...go.components]) {
        if (!(c instanceof Behaviour) || !c._live || typeof (c as any)[method] !== 'function') continue;
        arg ??= trigger ? other : this.collision(self, other, contacts);
        this.world.call(c, method, arg);
      }
    }
  }
  private send(go: GameObject, method: string, arg: any): void { for (const c of [...go.components]) if (c instanceof Behaviour && c._live && typeof (c as any)[method] === 'function') this.world.call(c, method, arg); }

  private collision(self: Collider, other: Collider, withContacts: boolean): any {
    const contacts: any[] = [];
    if (withContacts && self._handles[0] && other._handles[0]) {
      this.w.contactPair(self._handles[0], other._handles[0], (m, flipped) => {
        const n = v3(m.normal()).multiplyScalar(flipped ? 1 : -1);
        for (let i = 0; i < m.numSolverContacts(); i++) contacts.push({ point: v3(m.solverContactPoint(i)), normal: n.clone() });
      });
    }
    const go = other._rb?.gameObject ?? other.gameObject;
    return { gameObject: go, transform: go.transform, rigidbody: other._rb, collider: other, contacts, relativeVelocity: (other._rb?.lastVel.clone() ?? new THREE.Vector3()).sub(self._rb?.lastVel ?? new THREE.Vector3()) };
  }

  // ---------------------------------------------------------------- queries

  private filter(o: QueryOptions): (c: RAPIER.Collider) => boolean {
    const skip = new Set<GameObject>();
    const add = (x: any) => { const g = x instanceof GameObject ? x : x?.gameObject; if (g) { skip.add(g); for (const c of g.children) add(c); } };
    if (o.ignore) (Array.isArray(o.ignore) ? o.ignore : [o.ignore]).forEach(add);
    const layers = o.layers ? new Set(Array.isArray(o.layers) ? o.layers : [o.layers]) : null;
    return (h) => {
      const c = this.byHandle.get(h.handle);
      if (!c || skip.has(c.gameObject)) return false;
      if (c._values.isTrigger && !o.triggers) return false;
      return layers ? layers.has(c.gameObject.layer) : c.gameObject.layer !== 'Ignore Raycast';
    };
  }
  private prepare(): void { this.flush(); this.w.propagateModifiedBodyPositionsToColliders(); if (!this.steps) { this.w.timestep = 1e-6; this.w.step(); } }
  private hit(c: RAPIER.Collider, point: THREE.Vector3, normal: V3, distance: number): RaycastHit { const x = this.byHandle.get(c.handle)!; return { point, normal: v3(normal), distance, collider: x, gameObject: x.gameObject, transform: x.transform, rigidbody: x._rb }; }

  raycast(origin: any, direction: any, maxDistance = 1000, o: QueryOptions = {}): RaycastHit | null {
    if (origin?.direction) { o = (maxDistance as any) && typeof maxDistance === 'object' ? (maxDistance as any) : o; maxDistance = typeof direction === 'number' ? direction : 1000; direction = origin.direction; origin = origin.origin; }
    this.prepare();
    const a = v3(origin), d = v3(direction).normalize();
    const h = this.w.castRayAndGetNormal(new this.r.Ray(a, d), Math.min(1e6, maxDistance), false, undefined, undefined, undefined, undefined, this.filter(o));
    return h ? this.hit(h.collider, a.addScaledVector(d, h.timeOfImpact), h.normal, h.timeOfImpact) : null;
  }
  raycastAll(origin: any, direction: any, maxDistance = 1000, o: QueryOptions = {}): RaycastHit[] {
    this.prepare();
    const a = v3(origin), d = v3(direction).normalize(), out: RaycastHit[] = [];
    this.w.intersectionsWithRay(new this.r.Ray(a, d), maxDistance, false, (h) => { out.push(this.hit(h.collider, a.clone().addScaledVector(d, h.timeOfImpact), h.normal, h.timeOfImpact)); return true; }, undefined, undefined, undefined, undefined, this.filter(o));
    return out.sort((x, y) => x.distance - y.distance);
  }
  sphereCast(origin: any, radius: number, direction: any, maxDistance = 1000, o: QueryOptions = {}): RaycastHit | null {
    this.prepare();
    const a = v3(origin), d = v3(direction).normalize();
    const h = this.w.castShape(a, { x: 0, y: 0, z: 0, w: 1 }, d, new this.r.Ball(radius), 0, maxDistance, true, undefined, undefined, undefined, undefined, this.filter(o));
    return h ? this.hit(h.collider, v3(h.witness1), h.normal1, h.time_of_impact) : null;
  }
  overlapSphere(center: any, radius: number, o: QueryOptions = {}): Collider[] {
    this.prepare();
    const out: Collider[] = [];
    this.w.intersectionsWithShape(v3(center), { x: 0, y: 0, z: 0, w: 1 }, new this.r.Ball(radius), (h) => { const c = this.byHandle.get(h.handle); if (c) out.push(c); return true; }, undefined, undefined, undefined, undefined, this.filter(o));
    return out;
  }
  overlapBox(center: any, halfExtents: any, o: QueryOptions = {}): Collider[] {
    this.prepare();
    const out: Collider[] = [], h = v3(halfExtents);
    this.w.intersectionsWithShape(v3(center), { x: 0, y: 0, z: 0, w: 1 }, new this.r.Cuboid(h.x, h.y, h.z), (x) => { const c = this.byHandle.get(x.handle); if (c) out.push(c); return true; }, undefined, undefined, undefined, undefined, this.filter(o));
    return out;
  }
  dispose(): void { this.w.free(); this.queue.free(); }
}

builtin('Rigidbody', Rigidbody);
builtin('BoxCollider', BoxCollider);
builtin('SphereCollider', SphereCollider);
builtin('CapsuleCollider', CapsuleCollider);
builtin('MeshCollider', MeshCollider);
builtin('CharacterController', CharacterController);
builtin('HingeJoint', HingeJoint);
builtin('FixedJoint', FixedJoint);
builtin('SpringJoint', SpringJoint);
