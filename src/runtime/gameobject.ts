import * as THREE from 'three';
import type { World } from './world.ts';
import type { RNode, RComp } from '../shared/resolve.ts';
import { componentDef, type ComponentDef } from '../shared/schema.ts';
import { parseValue, parseColor, fmt, type PropDef } from '../shared/values.ts';

const DEG = 180 / Math.PI;

/** Rotation in degrees, live: `transform.rotation.y += 90 * Time.deltaTime`. Same numbers as the Inspector. */
export class EulerDegrees {
  constructor(private e: THREE.Euler) {}
  get x() { return this.e.x * DEG; }
  get y() { return this.e.y * DEG; }
  get z() { return this.e.z * DEG; }
  set x(v: number) { this.e.x = v / DEG; }
  set y(v: number) { this.e.y = v / DEG; }
  set z(v: number) { this.e.z = v / DEG; }
  set(x: number, y: number, z: number) { this.e.set(x / DEG, y / DEG, z / DEG, this.e.order); return this; }
  copy(v: { x: number; y: number; z: number }) { return this.set(v.x, v.y, v.z); }
  toArray(): [number, number, number] { return [this.x, this.y, this.z]; }
  toString() { return `(${fmt(this.x, 2)}, ${fmt(this.y, 2)}, ${fmt(this.z, 2)})`; }
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

type Vec3Like = { x: number; y: number; z: number };

const asVec = (a: any, b?: number, c?: number): THREE.Vector3 =>
  typeof a === 'number' ? new THREE.Vector3(a, b ?? 0, c ?? 0) : Array.isArray(a) ? new THREE.Vector3(a[0], a[1], a[2]) : new THREE.Vector3(a.x, a.y, a.z);

export class Transform {
  /** Position relative to the parent. The same numbers as in the Inspector. */
  readonly position: THREE.Vector3;
  /** Rotation in degrees relative to the parent. */
  readonly rotation: EulerDegrees;
  readonly scale: THREE.Vector3;
  /** Rotation relative to the parent as a quaternion. */
  readonly quaternion: THREE.Quaternion;

  constructor(readonly gameObject: GameObject, readonly object3D: THREE.Object3D) {
    this.position = object3D.position;
    this.rotation = new EulerDegrees(object3D.rotation);
    this.scale = object3D.scale;
    this.quaternion = object3D.quaternion;
  }

  get localPosition() { return this.position; }
  get eulerAngles() { return this.rotation; }
  get localScale() { return this.scale; }

  /** World position, as a new vector. Assign to move the object in world space. */
  get worldPosition(): THREE.Vector3 { this.object3D.updateWorldMatrix(true, false); return new THREE.Vector3().setFromMatrixPosition(this.object3D.matrixWorld); }
  set worldPosition(v: Vec3Like) {
    _v.set(v.x, v.y, v.z);
    const p = this.object3D.parent;
    if (p) { p.updateWorldMatrix(true, false); p.worldToLocal(_v); }
    this.position.copy(_v);
  }

  get worldQuaternion(): THREE.Quaternion { return this.object3D.getWorldQuaternion(new THREE.Quaternion()); }
  set worldQuaternion(q: THREE.Quaternion) {
    const p = this.object3D.parent;
    if (p) this.quaternion.copy(p.getWorldQuaternion(_q).invert()).multiply(q);
    else this.quaternion.copy(q);
  }

  get lossyScale(): THREE.Vector3 { return this.object3D.getWorldScale(new THREE.Vector3()); }

  /** Where the object is facing in world space (-Z, the way cameras and lights point). */
  get forward(): THREE.Vector3 { return new THREE.Vector3(0, 0, -1).applyQuaternion(this.object3D.getWorldQuaternion(_q)); }
  set forward(v: Vec3Like) { this.lookAt(this.worldPosition.add(_v.set(v.x, v.y, v.z))); }
  get right(): THREE.Vector3 { return new THREE.Vector3(1, 0, 0).applyQuaternion(this.object3D.getWorldQuaternion(_q)); }
  get up(): THREE.Vector3 { return new THREE.Vector3(0, 1, 0).applyQuaternion(this.object3D.getWorldQuaternion(_q)); }

  /** Moves along the object's own axes, or world axes with `space: 'world'`. */
  translate(x: number | Vec3Like, y?: any, z?: number, space: 'self' | 'world' = 'self'): void {
    const v = asVec(x, typeof y === 'number' ? y : 0, z);
    if (typeof x !== 'number' && typeof y === 'string') space = y as any;
    if (space === 'self') this.position.add(v.applyQuaternion(this.quaternion));
    else this.worldPosition = this.worldPosition.add(v);
  }

  /** Turns by degrees around the object's own axes, or world axes with `space: 'world'`. */
  rotate(x: number | Vec3Like, y?: any, z?: number, space: 'self' | 'world' = 'self'): void {
    const v = asVec(x, typeof y === 'number' ? y : 0, z);
    if (typeof x !== 'number' && typeof y === 'string') space = y as any;
    _q2.setFromEuler(new THREE.Euler(v.x / DEG, v.y / DEG, v.z / DEG, 'YXZ'));
    if (space === 'self') this.quaternion.multiply(_q2);
    else this.worldQuaternion = _q2.clone().multiply(this.worldQuaternion);
  }

  rotateAround(point: Vec3Like, axis: Vec3Like, degrees: number): void {
    _q2.setFromAxisAngle(asVec(axis).normalize(), degrees / DEG);
    const q = _q2.clone();
    const p = this.worldPosition.sub(asVec(point)).applyQuaternion(q).add(asVec(point));
    this.worldPosition = p;
    this.worldQuaternion = q.multiply(this.worldQuaternion);
  }

  /** Points the object's forward (-Z) at a position, object or transform. */
  lookAt(target: Vec3Like | GameObject | Transform, up: Vec3Like = UP): void {
    const t = target instanceof GameObject ? target.transform.worldPosition : target instanceof Transform ? target.worldPosition : asVec(target);
    const eye = this.worldPosition;
    if (eye.distanceToSquared(t) < 1e-12) return;
    _m.lookAt(eye, t, asVec(up));
    this.worldQuaternion = new THREE.Quaternion().setFromRotationMatrix(_m);
  }

  transformPoint(v: Vec3Like): THREE.Vector3 { this.object3D.updateWorldMatrix(true, false); return this.object3D.localToWorld(asVec(v)); }
  inverseTransformPoint(v: Vec3Like): THREE.Vector3 { this.object3D.updateWorldMatrix(true, false); return this.object3D.worldToLocal(asVec(v)); }
  transformDirection(v: Vec3Like): THREE.Vector3 { return asVec(v).applyQuaternion(this.object3D.getWorldQuaternion(_q)); }

  get parent(): Transform | null { return this.gameObject.parent?.transform ?? null; }
  set parent(p: Transform | null) { this.setParent(p); }
  setParent(p: Transform | GameObject | null, worldPositionStays = true): void {
    this.gameObject.setParent(p instanceof Transform ? p.gameObject : p, worldPositionStays);
  }
  get root(): Transform { let g = this.gameObject; while (g.parent) g = g.parent; return g.transform; }
  get childCount(): number { return this.gameObject.children.length; }
  getChild(i: number): Transform { return this.gameObject.children[i]?.transform; }
  get children(): Transform[] { return this.gameObject.children.map((c) => c.transform); }
  /** Finds a child by name or path, like "Arm/Hand". */
  find(path: string): Transform | null {
    let cur: GameObject | undefined = this.gameObject;
    for (const part of path.split('/').filter(Boolean)) cur = cur?.children.find((c) => c.name === part);
    return cur?.transform ?? null;
  }
  [Symbol.iterator]() { return this.children[Symbol.iterator](); }

  // In Unity a Transform is a component too, so these work from either.
  get name(): string { return this.gameObject.name; }
  get tag(): string { return this.gameObject.tag; }
  getComponent<T extends Component>(t: ComponentClass<T> | string) { return this.gameObject.getComponent<T>(t); }
  getComponents<T extends Component>(t: ComponentClass<T> | string) { return this.gameObject.getComponents<T>(t); }
  getComponentInChildren<T extends Component>(t: ComponentClass<T> | string) { return this.gameObject.getComponentInChildren<T>(t); }
  getComponentsInChildren<T extends Component>(t: ComponentClass<T> | string) { return this.gameObject.getComponentsInChildren<T>(t); }
  getComponentInParent<T extends Component>(t: ComponentClass<T> | string) { return this.gameObject.getComponentInParent<T>(t); }
}

export type ComponentClass<T extends Component = Component> = (abstract new (...a: any[]) => T) & { typeName?: string };

let runtimeIds = 0;

export class GameObject {
  id: string;
  tag = 'Untagged';
  layer = 'Default';
  isStatic = false;
  destroyed = false;
  parent: GameObject | null = null;
  children: GameObject[] = [];
  components: Component[] = [];
  readonly object3D: THREE.Object3D;
  readonly transform: Transform;
  /** The markup this was built from. */
  node: RNode | null = null;
  world: World;
  private _active = true;

  constructor(name = 'GameObject', world?: World, id?: string) {
    this.world = world ?? GameObject.defaultWorld!;
    this.id = id ?? 'rt:' + ++runtimeIds;
    this.object3D = new THREE.Object3D();
    this.object3D.rotation.order = 'YXZ';
    this.object3D.name = name;
    (this.object3D as any).gameObject = this;
    this.transform = new Transform(this, this.object3D);
    this.world._add(this);
  }

  /** The world new GameObject() adds to. Set by the running engine. */
  static defaultWorld: World | null = null;

  get name(): string { return this.object3D.name; }
  set name(v: string) { this.object3D.name = v; }

  get activeSelf(): boolean { return this._active; }
  get activeInHierarchy(): boolean { return this._active && (!this.parent || this.parent.activeInHierarchy) && !this.destroyed; }
  setActive(v: boolean): void {
    if (v === this._active) return;
    const was = this.activeInHierarchy;
    this._active = v;
    this.object3D.visible = v && !this.world.isHidden(this);
    if (was !== this.activeInHierarchy) this.world._activeChanged(this);
  }

  compareTag(t: string): boolean { return this.tag === t; }

  setParent(p: GameObject | null, worldPositionStays = true): void {
    if (p === this.parent) return;
    for (let x = p; x; x = x.parent) if (x === this) throw new Error(`Can't put "${this.name}" inside its own child.`);
    const target = p ? p.object3D : this.world.scene;
    const was = this.activeInHierarchy;
    const list = this.parent ? this.parent.children : this.world.rootObjects;
    const i = list.indexOf(this);
    if (i >= 0) list.splice(i, 1);
    if (worldPositionStays) target.attach(this.object3D); else target.add(this.object3D);
    this.parent = p;
    (p ? p.children : this.world.rootObjects).push(this);
    if (was !== this.activeInHierarchy) this.world._activeChanged(this);
  }

  addComponent<T extends Component>(type: ComponentClass<T> | string, props?: Record<string, any>): T {
    const c = this.world._createComponent(this, type, props) as T;
    return c;
  }

  getComponent<T extends Component>(type: ComponentClass<T> | string): T | null {
    for (const c of this.components) if (matches(c, type)) return c as T;
    return null;
  }
  getComponents<T extends Component>(type: ComponentClass<T> | string): T[] { return this.components.filter((c) => matches(c, type)) as T[]; }
  getComponentInChildren<T extends Component>(type: ComponentClass<T> | string): T | null {
    const own = this.getComponent(type);
    if (own) return own;
    for (const c of this.children) { const r = c.getComponentInChildren(type); if (r) return r; }
    return null;
  }
  getComponentsInChildren<T extends Component>(type: ComponentClass<T> | string): T[] {
    const out = this.getComponents(type);
    for (const c of this.children) out.push(...c.getComponentsInChildren(type));
    return out;
  }
  getComponentInParent<T extends Component>(type: ComponentClass<T> | string): T | null {
    for (let g: GameObject | null = this; g; g = g.parent) { const r = g.getComponent(type); if (r) return r; }
    return null;
  }

  /** Calls a method by name on every script on this object. */
  sendMessage(method: string, ...args: any[]): void {
    for (const c of [...this.components]) if (typeof (c as any)[method] === 'function') (c as any)[method](...args);
  }

  get path(): string { return (this.parent ? this.parent.path + '/' : '') + this.name; }
  toString() { return `${this.name} (GameObject)`; }
}

function matches(c: Component, type: ComponentClass | string): boolean {
  if (typeof type === 'string') return c.typeName === type || (type === 'Collider' && c.typeName.endsWith('Collider'));
  return c instanceof type;
}

/** Base of everything attached to a GameObject. */
export abstract class Component {
  gameObject: GameObject;
  /** The markup this was built from. */
  source: RComp | null = null;
  _enabled = true;
  _live = false;
  destroyed = false;

  get typeName(): string { return (this.constructor as any).typeName ?? this.constructor.name; }
  get transform(): Transform { return this.gameObject.transform; }
  get world(): World { return this.gameObject.world; }
  get name(): string { return this.gameObject.name; }
  get tag(): string { return this.gameObject.tag; }
  compareTag(t: string) { return this.gameObject.tag === t; }

  get enabled(): boolean { return this._enabled; }
  set enabled(v: boolean) {
    if (v === this._enabled) return;
    this._enabled = v;
    this.world._refresh(this);
  }
  get isActiveAndEnabled(): boolean { return this._enabled && this.gameObject.activeInHierarchy; }

  getComponent<T extends Component>(t: ComponentClass<T> | string) { return this.gameObject.getComponent<T>(t); }
  getComponents<T extends Component>(t: ComponentClass<T> | string) { return this.gameObject.getComponents<T>(t); }
  getComponentInChildren<T extends Component>(t: ComponentClass<T> | string) { return this.gameObject.getComponentInChildren<T>(t); }
  getComponentsInChildren<T extends Component>(t: ComponentClass<T> | string) { return this.gameObject.getComponentsInChildren<T>(t); }
  getComponentInParent<T extends Component>(t: ComponentClass<T> | string) { return this.gameObject.getComponentInParent<T>(t); }
  addComponent<T extends Component>(t: ComponentClass<T> | string, props?: Record<string, any>) { return this.gameObject.addComponent<T>(t, props); }

  // --- hooks for built-in components ---
  /** Called once, after properties are set. */
  _init(): void {}
  /** A property changed after _init. */
  _changed(_prop: string): void {}
  /** Became active and enabled, or stopped being. */
  _setLive(_live: boolean): void {}
  /** Every frame in play mode, after scripts. */
  _tick?(dt: number): void;
  _dispose(): void {}

  /** Applies one attribute from the markup. `null` puts the default back. */
  _setAttr(name: string, raw: string | null): void {
    if (name === 'enabled') { this.enabled = raw === null || raw !== 'false'; return; }
    const def = builtinProp(this.typeName, name);
    if (!def) return;
    this._values[name] = raw === null ? cloneValue(def.default) : toRuntime(def, parseValue(def, raw).value);
    if (this._ready) this._changed(name);
  }
  _values: Record<string, any> = {};
  _ready = false;
}

function builtinProp(type: string, name: string): PropDef | undefined {
  return componentDef(type)?.props.find((p) => p.name === name);
}

export function cloneValue(v: any): any {
  if (Array.isArray(v)) return v.length === 3 && v.every((n) => typeof n === 'number') ? new THREE.Vector3(...(v as [number, number, number])) : v.length === 2 && v.every((n) => typeof n === 'number') ? new THREE.Vector2(...(v as [number, number])) : v;
  if (v && typeof v === 'object' && 'r' in v) return Object.assign(new THREE.Color().setRGB(v.r, v.g, v.b, THREE.SRGBColorSpace), { a: v.a });
  return v;
}

/** Schema value → what scripts see: three.js vectors and colours. */
export function toRuntime(def: PropDef, v: any): any {
  if (def.type === 'vector3' || def.type === 'vector2' || def.type === 'color') return cloneValue(v);
  return v;
}

/** What scripts assign → schema value. Accepts strings, arrays, vectors and plain values. */
export function coerce(def: PropDef, v: any): any {
  if (typeof v === 'string' && def.type !== 'string' && def.type !== 'text' && def.type !== 'asset' && def.type !== 'object' && def.type !== 'mesh') return toRuntime(def, parseValue(def, v).value);
  if (def.type === 'vector3' && v && typeof v === 'object') return Array.isArray(v) ? new THREE.Vector3(v[0], v[1], v[2]) : new THREE.Vector3(v.x, v.y, v.z);
  if (def.type === 'vector3' && typeof v === 'number') return new THREE.Vector3(v, v, v);
  if (def.type === 'color' && !(v instanceof THREE.Color)) return Object.assign(new THREE.Color(v), { a: v?.a ?? 1 });
  if (def.type === 'range' && typeof v === 'number') return { min: v, max: v };
  return v;
}

export const builtinClasses = new Map<string, ComponentClass<any>>();

/** Registers a built-in component and gives it a property for everything in its schema. */
export function builtin(type: string, cls: ComponentClass<any>): void {
  const def: ComponentDef = componentDef(type)!;
  (cls as any).typeName = type;
  for (const p of def.props) {
    if (Object.getOwnPropertyDescriptor(cls.prototype, p.name)) continue;
    Object.defineProperty(cls.prototype, p.name, {
      configurable: true,
      get(this: Component) { return this._values[p.name]; },
      set(this: Component, v: any) { this._values[p.name] = coerce(p, v); if (this._ready) this._changed(p.name); },
    });
  }
  builtinClasses.set(type, cls);
}

/** Fills in schema defaults. */
export function applyDefaults(c: Component): void {
  for (const p of componentDef(c.typeName)?.props ?? []) if (!(p.name in c._values)) c._values[p.name] = cloneValue(p.default);
}

// ---------------------------------------------------------------- scripts

export interface Collision {
  gameObject: GameObject;
  transform: Transform;
  /** The other object's Rigidbody, or null. */
  rigidbody: any;
  collider: any;
  /** World-space contact points, with the surface normal pointing at this object. */
  contacts: { point: THREE.Vector3; normal: THREE.Vector3 }[];
  relativeVelocity: THREE.Vector3;
}

/** Base class for your own scripts. Fields with a default value show up in the Inspector. */
export abstract class Behaviour extends Component {
  awake?(): void;
  onEnable?(): void;
  start?(): void;
  update?(dt: number): void;
  fixedUpdate?(dt: number): void;
  lateUpdate?(dt: number): void;
  onDisable?(): void;
  onDestroy?(): void;
  onCollisionEnter?(c: Collision): void;
  onCollisionStay?(c: Collision): void;
  onCollisionExit?(c: Collision): void;
  onTriggerEnter?(other: any): void;
  onTriggerStay?(other: any): void;
  onTriggerExit?(other: any): void;
  onControllerColliderHit?(hit: any): void;
  onMouseDown?(): void;
  onMouseUp?(): void;
  onMouseEnter?(): void;
  onMouseExit?(): void;
  onMouseOver?(): void;
  onMouseDrag?(): void;

  _started = false;
  _routines: any[] = [];

  /** Runs a generator over several frames. `yield 0.5` waits half a second, `yield` waits a frame. */
  startCoroutine(gen: Generator | (() => Generator)): Routine {
    const r = new Routine(typeof gen === 'function' ? gen.call(this) : gen);
    this._routines.push(r);
    r.step(0);
    return r;
  }
  stopCoroutine(r: Routine): void { r.done = true; }
  stopAllCoroutines(): void { for (const r of this._routines) r.done = true; this._routines.length = 0; }

  /** Calls a method (or its name) after a delay in seconds. */
  invoke(fn: string | (() => void), delay: number): Routine { return this.invokeRepeating(fn, delay, -1); }
  invokeRepeating(fn: string | (() => void), delay: number, every: number): Routine {
    const call = () => (typeof fn === 'function' ? fn.call(this) : (this as any)[fn]?.());
    return this.startCoroutine((function* () { yield delay; call(); while (every >= 0) { yield every || null; call(); } })());
  }

  /** Creates a copy of a prefab (by name) or of an object. */
  instantiate(what: any, position?: any, rotation?: any, parent?: GameObject | Transform | null): GameObject { return this.world.instantiate(what, position, rotation, parent); }
  /** Removes an object or component, now or after a delay in seconds. */
  destroy(what: any = this.gameObject, delay = 0): void { this.world.destroy(what, delay); }
  find(ref: string): GameObject | null { return this.world.find(ref); }
  findWithTag(tag: string): GameObject | null { return this.world.findWithTag(tag); }
  findObjectsWithTag(tag: string): GameObject[] { return this.world.findObjectsWithTag(tag); }
  findObjectOfType<T extends Component>(t: ComponentClass<T> | string): T | null { return this.world.findObjectOfType(t); }
  findObjectsOfType<T extends Component>(t: ComponentClass<T> | string): T[] { return this.world.findObjectsOfType(t); }

  override _setAttr(name: string, raw: string | null): void {
    if (name === 'enabled') { this.enabled = raw === null || raw !== 'false'; return; }
    if (raw === null) { if (name in this._defaults) (this as any)[name] = this._defaults[name]; return; }
    if (!(name in this)) { this.world.log('warn', `${this.typeName} has no field called "${name}" (on ${this.gameObject.path}).`); }
    if (!(name in this._defaults)) this._defaults[name] = snapshot((this as any)[name]);
    (this as any)[name] = coerceField(this._defaults[name], raw, this.world, name);
  }
  _defaults: Record<string, any> = {};
}

function snapshot(v: any): any { return v && typeof v.clone === 'function' ? v.clone() : v; }

/** Turns attribute text into the same kind of value as the field's default. */
export function coerceField(def: any, raw: string, world: World, field = ''): any {
  switch (typeof def) {
    case 'number': { const n = Number(raw); return Number.isNaN(n) ? def : n; }
    case 'boolean': return raw !== 'false' && raw !== '0' && raw !== 'no';
    case 'string': return raw;
  }
  if (def instanceof THREE.Vector3 || def instanceof THREE.Vector2) {
    const n = parseValue({ type: def instanceof THREE.Vector3 ? 'vector3' : 'vector2', default: null } as any, raw).value;
    return n ? def.clone().fromArray(n) : def.clone();
  }
  if (def instanceof THREE.Color) { const c = parseColor(raw); return c ? new THREE.Color().setRGB(c.r, c.g, c.b, THREE.SRGBColorSpace) : def.clone(); }
  if (Array.isArray(def)) {
    const t = raw.trim();
    if (t.startsWith('[')) { try { return JSON.parse(t); } catch { return def; } }
    const parts = t.split(/\s*,\s*/).filter(Boolean);
    return def.length && typeof def[0] === 'number' ? parts.join(' ').split(/\s+/).map(Number) : def.length && typeof def[0] === 'string' ? parts : parts.map((x) => world.resolveRef(x, field));
  }
  if (def === null || def === undefined) return world.resolveRef(raw, field);
  try { return JSON.parse(raw); } catch { return raw; }
}

export class Routine {
  done = false;
  private wait = 0;
  private until: (() => boolean) | null = null;
  private child: Routine | null = null;
  private busy = false;
  constructor(private gen: Iterator<any>) {}
  step(dt: number): void {
    if (this.done || this.busy) return;
    if (this.child) { this.child.step(dt); if (!this.child.done) return; this.child = null; }
    if (this.wait > 0) { this.wait -= dt; if (this.wait > 1e-6) return; }
    if (this.until) { if (!this.until()) return; this.until = null; }
    const r = this.gen.next();
    if (r.done) { this.done = true; return; }
    const v = r.value;
    if (typeof v === 'number') this.wait = v;
    else if (typeof v === 'function') this.until = v;
    else if (v instanceof Routine) this.child = v;
    else if (v && typeof v.next === 'function') { this.child = new Routine(v); this.child.step(0); }
    else if (v && typeof v.then === 'function') { this.busy = true; v.then(() => { this.busy = false; }, () => { this.busy = false; }); }
  }
}

export const waitForSeconds = (s: number) => s;
export const waitUntil = (fn: () => boolean) => fn;

const scripts = new Map<string, ComponentClass<Behaviour>>();
let onRegister: ((name: string) => void) | null = null;

/** Makes script classes available to the scene by name: `register(class Spinner extends Behaviour { ... })`. */
export function register(...classes: ComponentClass<any>[]): ComponentClass<any> {
  for (const c of classes) {
    const name = (c as any).typeName ?? c.name;
    if (!name) throw new Error('register() needs a class with a name, like register(class Spinner extends Behaviour { ... }).');
    if (builtinClasses.has(name)) throw new Error(`"${name}" is a built-in component. Give your script another name.`);
    (c as any).typeName = name;
    scripts.set(name, c);
    onRegister?.(name);
  }
  return classes[0];
}
export const scriptClass = (name: string) => scripts.get(name);
export const setRegisterHook = (fn: typeof onRegister) => { onRegister = fn; };
