import * as THREE from 'three';
import { Assets, readProps } from './assets.ts';
import { Sky } from './sky.ts';
import { Behaviour, Component, GameObject, Transform, applyDefaults, builtinClasses, coerce, scriptClass, type ComponentClass } from './gameobject.ts';
import { getAttr, type MNode } from '../shared/markup.ts';
import { resolveObject, type RComp, type RNode } from '../shared/resolve.ts';
import { SETTINGS, componentDef } from '../shared/schema.ts';
import { parseValue, type AssetKind } from '../shared/values.ts';

export type Settings = Record<string, any>;

/** Holds the place of a script in the editor, or of one that was never registered. */
export class ScriptStub extends Component {
  scriptName = '';
  missing = false;
  override get typeName() { return this.scriptName; }
  override _setAttr(name: string, raw: string | null): void { if (name === 'enabled') this.enabled = raw !== 'false'; }
}

const syntheticId = { n: 0 };

/** A running or edited scene: objects, assets and environment, without a game loop. */
export class World {
  readonly scene = new THREE.Scene();
  readonly rootObjects: GameObject[] = [];
  readonly byId = new Map<string, GameObject>();
  readonly assets: Assets;
  readonly sky = new Sky();
  settings: Settings = readProps(SETTINGS, null);
  /** True inside the editor's Scene view: scripts, physics and sound stay off. */
  readonly isEditor: boolean;
  physics: any = null;
  audio: any = null;
  /** Components that want a call every frame. */
  readonly ticking = new Set<Component>();
  readonly behaviours = new Set<Behaviour>();
  readonly lights = new Set<any>();
  readonly cameras = new Set<any>();
  hidden = new Set<string>();
  time = 0;
  private startQueue: Behaviour[] = [];
  private destroyQueue: { what: GameObject | Component; at: number }[] = [];
  private building = 0;
  private fresh: Component[] = [];
  private ambient = new THREE.AmbientLight(0xffffff, 0);
  private envDirty = true;
  onLog: (level: 'log' | 'warn' | 'error', message: string, error?: any) => void = (l, m, e) => (e ? console[l](m, e) : console[l](m));
  onHierarchyChanged: (() => void) | null = null;

  constructor(o: { editor?: boolean } = {}) {
    this.isEditor = !!o.editor;
    this.assets = new Assets({
      log: (l, m) => this.log(l, m),
      onAssetChanged: (k, n) => this.assetChanged(k, n),
    });
    this.scene.add(this.sky.mesh, this.ambient);
    // Standalone pages carry their files inside them.
    const inside = (globalThis as any).__AE_LOOKUP__;
    if (inside && !this.isEditor) this.assets.resolveUrl = (p) => inside(p) ?? p;
    this.ambient.name = 'Ambient';
  }

  log(level: 'log' | 'warn' | 'error', message: string, error?: any): void { this.onLog(level, message, error); }
  isHidden(go: GameObject): boolean { return this.hidden.has(go.id); }

  _add(go: GameObject): void {
    this.byId.set(go.id, go);
    this.rootObjects.push(go);
    this.scene.add(go.object3D);
    this.onHierarchyChanged?.();
  }

  // ---------------------------------------------------------------- building from markup

  setAssets(list: MNode[]): void { this.assets.setDefs(list); }

  setSettings(n: MNode | null): void {
    this.settings = readProps(SETTINGS, n);
    this.envDirty = true;
    if (this.physics) this.physics.setGravity(this.settings.gravity);
  }

  /** Makes the live objects match a resolved tree, touching only what differs. */
  sync(roots: RNode[]): void {
    this.building++;
    const seen = new Set<string>();
    const visit = (nodes: RNode[], parent: GameObject | null) => {
      for (const n of nodes) {
        let go = this.byId.get(n.id);
        if (!go) go = this.create(n, parent);
        else {
          if (go.parent !== parent) go.setParent(parent, false);
          this.updateObject(go, n);
        }
        seen.add(n.id);
        visit(n.children, go);
      }
    };
    visit(roots, null);
    for (const [id, go] of [...this.byId]) if (!seen.has(id) && !id.startsWith('rt:') && !go.destroyed) this.remove(go);
    this.finishBuild();
  }

  private create(n: RNode, parent: GameObject | null): GameObject {
    const go = new GameObject(n.attrs.get('name') ?? 'GameObject', this, n.id);
    if (parent) go.setParent(parent, false);
    this.updateObject(go, n);
    return go;
  }

  private updateObject(go: GameObject, n: RNode): void {
    const old = go.node?.attrs;
    go.node = n;
    const changed = (k: string) => !old || old.get(k) !== n.attrs.get(k);
    if (changed('name')) go.name = n.attrs.get('name') ?? 'GameObject';
    if (changed('tag')) go.tag = n.attrs.get('tag') ?? 'Untagged';
    if (changed('layer')) go.layer = n.attrs.get('layer') ?? 'Default';
    if (changed('static')) go.isStatic = (n.attrs.get('static') ?? 'false') !== 'false';
    if (changed('active')) go.setActive((n.attrs.get('active') ?? 'true') !== 'false');
    go.object3D.visible = go.activeSelf && !this.isHidden(go);
    const vec = (k: string, d: number[]) => { const s = n.attrs.get(k); return s === undefined ? d : (parseValue({ type: 'vector3', default: d } as any, s).value as number[]); };
    if (changed('position')) go.transform.position.fromArray(vec('position', [0, 0, 0]));
    if (changed('rotation')) { const r = vec('rotation', [0, 0, 0]); go.transform.rotation.set(r[0], r[1], r[2]); }
    if (changed('scale')) go.transform.scale.fromArray(vec('scale', [1, 1, 1]));

    // Components
    const current = new Map(go.components.filter((c) => c.source).map((c) => [c.source!.id, c]));
    const next: Component[] = [];
    for (const rc of n.comps) {
      const c = current.get(rc.id);
      if (c && c.typeName === rc.type) { this.updateComponent(c, rc); current.delete(rc.id); next.push(c); } else next.push(this.build(go, rc));
    }
    for (const c of current.values()) this.disposeComponent(c);
    const extra = go.components.filter((c) => !c.source && !next.includes(c));
    go.components = [...next, ...extra];
  }

  private updateComponent(c: Component, rc: RComp): void {
    const old = c.source!.attrs;
    c.source = rc;
    for (const [k, v] of rc.attrs) if (old.get(k) !== v) this.setAttr(c, k, v);
    for (const k of old.keys()) if (!rc.attrs.has(k)) this.setAttr(c, k, null);
  }

  private setAttr(c: Component, k: string, v: string | null): void {
    if (k === 'removed') return;
    try { c._setAttr(k, v); } catch (e) { this.log('error', `${c.typeName}.${k}: ${(e as Error).message}`, e); }
  }

  private build(go: GameObject, rc: RComp): Component {
    const c = this.make(rc.type);
    c.gameObject = go;
    c.source = rc;
    applyDefaults(c);
    go.components.push(c);
    this.fresh.push(c);
    return c;
  }

  private make(type: string): Component {
    const cls = builtinClasses.get(type) ?? (this.isEditor ? null : scriptClass(type));
    if (cls) return new (cls as any)();
    const stub = new ScriptStub();
    stub.scriptName = type;
    if (!this.isEditor) { stub.missing = true; this.log('error', `The script "${type}" is used in the scene but was never registered. Add register(class ${type} extends Behaviour { ... }).`); }
    return stub;
  }

  private finishBuild(): void {
    if (--this.building) return;
    const list = this.fresh;
    this.fresh = [];
    // Attributes last, so object references can point anywhere in the scene.
    for (const c of list) if (c.source) for (const [k, v] of c.source.attrs) this.setAttr(c, k, v);
    for (const c of list) if (!(c instanceof Behaviour)) this.init(c);
    for (const c of list) if (c instanceof Behaviour) this.init(c);
    for (const c of list) if (!(c instanceof Behaviour)) this._refresh(c);
    for (const c of list) if (c instanceof Behaviour) this._refresh(c);
    if (list.length) this.onHierarchyChanged?.();
  }

  private init(c: Component): void {
    if (c._ready || c.destroyed) return;
    try { c._init(); } catch (e) { this.log('error', `${c.typeName} on ${c.gameObject.path}: ${(e as Error).message}`, e); }
    c._ready = true;
  }

  _createComponent(go: GameObject, type: ComponentClass | string, props?: Record<string, any>): Component {
    const name = typeof type === 'string' ? type : (type as any).typeName ?? type.name;
    const c = typeof type === 'string' ? this.make(type) : new (type as any)();
    c.gameObject = go;
    applyDefaults(c);
    go.components.push(c);
    for (const need of componentDef(name)?.requires ?? []) if (!go.getComponent(need)) go.addComponent(need);
    if (props) for (const [k, v] of Object.entries(props)) {
      const def = componentDef(name)?.props.find((p) => p.name === k);
      if (def && builtinClasses.has(name)) c._values[k] = coerce(def, v);
      else (c as any)[k] = v;
    }
    if (this.building) this.fresh.push(c);
    else { this.init(c); this._refresh(c); }
    return c;
  }

  // ---------------------------------------------------------------- active state

  _activeChanged(go: GameObject): void {
    for (const c of [...go.components]) this._refresh(c);
    for (const child of [...go.children]) this._activeChanged(child);
  }

  _refresh(c: Component): void {
    if (this.building || !c._ready) return;
    const live = c.isActiveAndEnabled && !c.destroyed;
    if (c instanceof Behaviour) {
      if (this.isEditor) return;
      const b = c as Behaviour & { _awoken?: boolean };
      if (!b._awoken && c.gameObject.activeInHierarchy && !c.destroyed) { b._awoken = true; this.call(b, 'awake'); }
      if (live === c._live) return;
      c._live = live;
      if (live) {
        this.behaviours.add(b);
        this.call(b, 'onEnable');
        if (!b._started) this.startQueue.push(b);
      } else { this.behaviours.delete(b); this.call(b, 'onDisable'); }
      return;
    }
    if (live === c._live) return;
    c._live = live;
    if (c._tick) { if (live) this.ticking.add(c); else this.ticking.delete(c); }
    try { c._setLive(live); } catch (e) { this.log('error', `${c.typeName} on ${c.gameObject.path}: ${(e as Error).message}`, e); }
  }

  /** Calls a script method, keeping one broken script from stopping the others. */
  call(b: any, method: string, ...args: any[]): void {
    const fn = b[method] ?? b[method.charAt(0).toUpperCase() + method.slice(1)];
    if (typeof fn !== 'function') return;
    try { fn.apply(b, args); } catch (e) { this.log('error', `${(e as Error).name ?? 'Error'} in ${b.typeName}.${method} (${b.gameObject?.path}): ${(e as Error).message}`, e); }
  }

  runStarts(): void {
    while (this.startQueue.length) {
      const list = this.startQueue;
      this.startQueue = [];
      for (const b of list) if (!b._started && b._live) { b._started = true; this.call(b, 'start'); }
    }
  }

  // ---------------------------------------------------------------- finding

  find(ref: string): GameObject | null {
    if (!ref) return null;
    const all = [...this.byId.values()].filter((g) => !g.destroyed);
    if (ref.startsWith('#')) return all.find((g) => g.node?.attrs.get('id') === ref.slice(1)) ?? null;
    const parts = ref.split('/').filter(Boolean);
    let inactive: GameObject | null = null;
    for (const g of all) {
      if (g.name !== parts[0]) continue;
      let cur: GameObject | undefined = g;
      for (let i = 1; i < parts.length && cur; i++) cur = cur.children.find((c) => c.name === parts[i]);
      if (cur?.activeInHierarchy) return cur;
      inactive ??= cur ?? null;
    }
    return inactive;
  }
  findWithTag(tag: string): GameObject | null { for (const g of this.byId.values()) if (g.tag === tag && g.activeInHierarchy) return g; return null; }
  findObjectsWithTag(tag: string): GameObject[] { return [...this.byId.values()].filter((g) => g.tag === tag && g.activeInHierarchy); }
  findObjectsOfType<T extends Component>(type: ComponentClass<T> | string): T[] {
    const out: T[] = [];
    for (const g of this.byId.values()) if (g.activeInHierarchy) out.push(...g.getComponents(type));
    return out;
  }
  findObjectOfType<T extends Component>(type: ComponentClass<T> | string): T | null { return this.findObjectsOfType(type)[0] ?? null; }

  /** What a script field with no default gets: the named object, or the asset's name. */
  resolveRef(raw: string, field = ''): any {
    const s = raw.trim();
    if (!s) return null;
    const asset = this.assets.prefab(s) ?? this.assets.def('audio', s) ?? this.assets.def('material', s) ?? this.assets.def('animation', s) ?? this.assets.def('texture', s) ?? this.assets.def('model', s);
    if (asset && /prefab|clip|sound|material|texture/i.test(field)) return s;
    return this.find(s) ?? s;
  }

  // ---------------------------------------------------------------- creating and removing

  instantiate(what: any, position?: any, rotation?: any, parent?: GameObject | Transform | null): GameObject {
    const p = parent instanceof Transform ? parent.gameObject : parent ?? null;
    let go: GameObject;
    this.building++;
    try {
      if (what instanceof Component) what = what.gameObject;
      if (what instanceof GameObject) go = this.clone(what, p);
      else {
        const name = String(what?.name ?? what);
        if (!this.assets.prefab(name)) {
          const found = this.find(name);
          if (!found) throw new Error(`instantiate("${name}"): there is no prefab or object with that name.`);
          go = this.clone(found, p);
        } else {
          const el: MNode = { tag: 'object', attrs: [{ name: 'prefab', value: name } as any, { name: 'name', value: name + '(Clone)' } as any], children: [], parent: null, start: 0, nameEnd: 0, openEnd: 0, closeStart: 0, end: 0, selfClosing: true };
          for (const a of el.attrs) a.hasValue = true;
          const id = 'rt:p' + ++syntheticId.n;
          const r = resolveObject(el, this.assets.prefab, () => id);
          const place = (n: RNode, par: GameObject | null): GameObject => { const g = this.create(n, par); for (const c of n.children) place(c, g); return g; };
          go = place(r, p);
        }
      }
      if (position) {
        const v = position instanceof GameObject ? position.transform.worldPosition : position instanceof Transform ? position.worldPosition : position;
        go.transform.worldPosition = { x: v.x ?? v[0], y: v.y ?? v[1], z: v.z ?? v[2] } as any;
      }
      if (rotation) {
        if (rotation.isQuaternion) go.transform.quaternion.copy(rotation);
        else go.transform.rotation.set(rotation.x ?? rotation[0], rotation.y ?? rotation[1], rotation.z ?? rotation[2]);
      }
    } finally { this.finishBuild(); }
    return go!;
  }

  /** Creates a prefab instance under a given id. The editor uses it to mirror a running page. */
  spawnAs(id: string, prefab: string): GameObject | null {
    if (!this.assets.prefab(prefab)) return null;
    this.building++;
    try {
      const a = (name: string, value: string): any => ({ name, value, hasValue: true });
      const el: MNode = { tag: 'object', attrs: [a('prefab', prefab), a('name', prefab)], children: [], parent: null, start: 0, nameEnd: 0, openEnd: 0, closeStart: 0, end: 0, selfClosing: true };
      const place = (n: RNode, p: GameObject | null): GameObject => { const g = this.create(n, p); for (const c of n.children) place(c, g); return g; };
      return place(resolveObject(el, this.assets.prefab, () => id), null);
    } finally { this.finishBuild(); }
  }

  private clone(src: GameObject, parent: GameObject | null): GameObject {
    const go = new GameObject(src.name.endsWith('(Clone)') ? src.name : src.name + '(Clone)', this);
    if (parent) go.setParent(parent, false);
    const copy = (from: GameObject, to: GameObject) => {
      to.tag = from.tag; to.layer = from.layer; to.isStatic = from.isStatic; to.node = from.node;
      to.transform.position.copy(from.transform.position);
      to.transform.quaternion.copy(from.transform.quaternion);
      to.transform.scale.copy(from.transform.scale);
      if (!from.activeSelf) to.setActive(false);
      for (const c of from.components) {
        const n: any = this.make(c.typeName);
        n.gameObject = to;
        n._enabled = c._enabled;
        applyDefaults(n);
        for (const [k, v] of Object.entries(c._values)) n._values[k] = v && typeof v.clone === 'function' ? v.clone() : v;
        if (c instanceof Behaviour) for (const [k, v] of Object.entries(c)) if (!k.startsWith('_') && k !== 'gameObject' && k !== 'source' && k !== 'destroyed' && typeof v !== 'function') n[k] = v && typeof (v as any).clone === 'function' && !(v as any).isObject3D ? (v as any).clone() : v;
        (c as any)._copyTo?.(n);
        to.components.push(n);
        this.fresh.push(n);
      }
      for (const child of from.children) { const g = new GameObject(child.name, this); g.setParent(to, false); copy(child, g); }
    };
    copy(src, go);
    return go;
  }

  destroy(what: GameObject | Component | Transform, delay = 0): void {
    if (!what) return;
    if (what instanceof Transform) what = what.gameObject;
    this.destroyQueue.push({ what, at: this.time + delay });
  }

  flushDestroyed(): void {
    if (!this.destroyQueue.length) return;
    const due = this.destroyQueue.filter((d) => d.at <= this.time + 1e-9);
    if (!due.length) return;
    this.destroyQueue = this.destroyQueue.filter((d) => d.at > this.time + 1e-9);
    for (const { what } of due) {
      if (what.destroyed) continue;
      if (what instanceof GameObject) this.remove(what);
      else { const g = what.gameObject; this.disposeComponent(what); g.components = g.components.filter((c) => c !== what); }
    }
  }

  private disposeComponent(c: Component): void {
    if (c.destroyed) return;
    c.destroyed = true;
    if (c._live) {
      c._live = false;
      this.ticking.delete(c);
      if (c instanceof Behaviour) { this.behaviours.delete(c); if (!this.isEditor) this.call(c, 'onDisable'); } else c._setLive(false);
    }
    if (c instanceof Behaviour) { for (const r of c._routines) r.done = true; if ((c as any)._awoken) this.call(c, 'onDestroy'); }
    c._dispose();
  }

  remove(go: GameObject): void {
    if (go.destroyed) return;
    for (const c of [...go.children]) this.remove(c);
    for (const c of [...go.components]) this.disposeComponent(c);
    go.destroyed = true;
    const list = go.parent ? go.parent.children : this.rootObjects;
    const i = list.indexOf(go);
    if (i >= 0) list.splice(i, 1);
    go.object3D.removeFromParent();
    this.byId.delete(go.id);
    this.onHierarchyChanged?.();
  }

  clear(): void {
    for (const go of [...this.rootObjects]) this.remove(go);
    this.startQueue.length = 0;
    this.destroyQueue.length = 0;
  }

  // ---------------------------------------------------------------- environment

  private assetChanged(kind: AssetKind, name: string): void {
    if (kind === 'texture' && (name === this.settings.skyTexture || this.settings.skybox === 'texture')) this.envDirty = true;
    for (const go of this.byId.values()) for (const c of go.components) (c as any)._assetChanged?.(kind, name);
    this.onAsset?.(kind, name);
  }
  onAsset: ((kind: AssetKind, name: string) => void) | null = null;

  touchEnvironment(): void { this.envDirty = true; }

  /** The light the sky's sun follows. */
  get sun(): any {
    for (const l of this.lights) if (l.type === 'directional') return l;
    return null;
  }

  private sunKey = '';
  updateEnvironment(renderer: THREE.WebGLRenderer): void {
    const s = this.settings, sun = this.sun;
    let info: { dir: THREE.Vector3; color: THREE.Color } | null = null;
    if (sun) {
      const dir = sun.transform.forward as THREE.Vector3;
      info = { dir, color: new THREE.Color().copy(sun.color).multiplyScalar(Math.min(2, sun.intensity)) };
      const k = `${dir.x.toFixed(3)},${dir.y.toFixed(3)},${dir.z.toFixed(3)},${info.color.getHexString()}`;
      if (k !== this.sunKey) { this.sunKey = k; this.envDirty = true; }
    } else if (this.sunKey) { this.sunKey = ''; this.envDirty = true; }
    if (!this.envDirty) return;
    this.envDirty = false;
    const map = s.skybox === 'texture' && s.skyTexture ? this.assets.texture(s.skyTexture, { srgb: true }) : null;
    this.sky.update(s as any, map, info);
    this.sky.mesh.visible = s.skybox !== 'none';
    const fc = new THREE.Color().setRGB(s.fogColor.r, s.fogColor.g, s.fogColor.b, THREE.SRGBColorSpace);
    this.scene.fog = s.fog === 'linear' ? new THREE.Fog(fc, s.fogStart, s.fogEnd) : s.fog === 'exponential' ? new THREE.FogExp2(fc, s.fogDensity * 0.6) : s.fog === 'exponentialSquared' ? new THREE.FogExp2(fc, s.fogDensity) : null;
    const flat = s.ambientMode === 'color' ? new THREE.Color().setRGB(s.ambientColor.r, s.ambientColor.g, s.ambientColor.b, THREE.SRGBColorSpace) : null;
    if (s.ambientMode === 'none') this.scene.environment = null;
    else this.scene.environment = this.sky.environment(renderer, flat);
    this.scene.environmentIntensity = s.ambientIntensity;
    const avg = flat ?? this.sky.average(new THREE.Color());
    this.assets.toonAmbient.copy(avg).multiplyScalar(s.ambientMode === 'none' ? 0 : 0.6 * s.ambientIntensity);
    renderer.toneMapping = ({ none: THREE.NoToneMapping, aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping, reinhard: THREE.ReinhardToneMapping } as any)[s.toneMapping] ?? THREE.NoToneMapping;
    renderer.toneMappingExposure = s.exposure;
  }

  // ---------------------------------------------------------------- shadows

  private bounds = new THREE.Sphere(new THREE.Vector3(), 1);
  private boundsAge = 1e9;
  /** Bounds of everything that casts a shadow. Recomputed every so often, not every frame. */
  casterBounds(force = false): THREE.Sphere {
    if (!force && this.boundsAge++ < 20) return this.bounds;
    this.boundsAge = 0;
    const box = new THREE.Box3(), b = new THREE.Box3();
    this.scene.traverseVisible((o: any) => {
      if (!o.isMesh || !o.castShadow || !o.geometry) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const gb = o.isInstancedMesh ? (o.computeBoundingBox(), o.boundingBox) : o.geometry.boundingBox;
      if (gb && !gb.isEmpty()) box.union(b.copy(gb).applyMatrix4(o.matrixWorld));
    });
    if (box.isEmpty()) this.bounds.set(new THREE.Vector3(), 1); else box.getBoundingSphere(this.bounds);
    return this.bounds;
  }

  /** Aims sun shadows at whichever is smaller: the whole scene, or what is near the camera. */
  updateShadows(camera: THREE.Camera): void {
    let any = false;
    for (const l of this.lights) if (l.type === 'directional' && l.shadows !== 'none') any = true;
    if (!any) return;
    const d = this.settings.shadowDistance as number;
    const sphere = this.casterBounds();
    const c = new THREE.Vector3(), r = { v: 0 };
    if (sphere.radius <= d * 0.62) { c.copy(sphere.center); r.v = Math.max(0.5, sphere.radius); } else {
      const fwd = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
      c.setFromMatrixPosition(camera.matrixWorld).addScaledVector(fwd, d * 0.5);
      r.v = d * 0.62;
    }
    for (const l of this.lights) l.fitShadow?.(c, r.v);
  }
}

export const attrOf = getAttr;
