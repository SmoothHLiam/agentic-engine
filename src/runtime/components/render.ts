import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { Component, builtin, type GameObject } from '../gameobject.ts';
import { getGeometry, type MeshParams } from '../geometry.ts';
import { shapeDef } from '../../shared/schema.ts';
import type { AssetKind } from '../../shared/values.ts';

const own = (o: THREE.Object3D, go: GameObject) => { (o as any).gameObject = go; return o; };

/** Turns an object toward the camera just before it is drawn, whichever camera that is. */
function faceCamera(o: THREE.Object3D): void {
  const q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
  o.onBeforeRender = (_r, _s, cam) => {
    o.parent!.matrixWorld.decompose(p, q, s);
    cam.getWorldQuaternion(q);
    o.matrixWorld.compose(p, q, s).multiply(o.matrix);
  };
}

export class MeshFilter extends Component {
  declare mesh: string;
  private custom: THREE.BufferGeometry | null = null;
  private loaded: THREE.BufferGeometry | null = null;

  /** The three.js geometry. Assign your own to draw a custom shape. */
  get geometry(): THREE.BufferGeometry {
    if (this.custom) return this.custom;
    if (shapeDef(this._values.mesh)) return getGeometry(this._values as MeshParams);
    return this.loaded ?? getGeometry({ ...(this._values as MeshParams), mesh: 'cube' });
  }
  set geometry(g: THREE.BufferGeometry) { this.custom = g; this.notify(); }
  get isLoading() { return !this.custom && !shapeDef(this._values.mesh) && !this.loaded; }

  override _init() { this.load(); }
  override _changed(prop: string) { if (prop === 'mesh') { this.custom = null; this.load(); } this.notify(); }

  private load(): void {
    this.loaded = null;
    const ref = this._values.mesh as string;
    if (!ref || shapeDef(ref)) return;
    const [model, ...rest] = ref.split('/'), name = rest.join('/');
    const world = this.world;
    if (!world.assets.def('model', model)) { world.log('warn', `MeshFilter on ${this.gameObject.path}: there is no shape or <model> called "${model}".`); return; }
    world.assets.model(model).then((m) => {
      if (!m || this.destroyed) return;
      let found: THREE.BufferGeometry | null = null;
      m.scene.traverse((o: any) => { if (!found && o.isMesh && (!name || o.name === name)) found = o.geometry; });
      if (found) { this.loaded = found; this.notify(); } else world.log('warn', `"${model}" has no mesh called "${name}".`);
    });
  }
  private notify(): void {
    this.gameObject.getComponent(MeshRenderer)?._meshChanged();
    (this.gameObject.getComponent('MeshCollider') as any)?._changed?.('mesh');
  }
  _copyTo(o: MeshFilter) { o.custom = this.custom; }
}

export class MeshRenderer extends Component {
  /** The three.js mesh this draws. */
  mesh: THREE.Mesh | null = null;
  private instance: THREE.Material | null = null;
  private override: THREE.Material | null = null;
  declare castShadows: boolean;
  declare receiveShadows: boolean;

  /** This object's own copy of the material. Changing it affects only this object. */
  get material(): any {
    if (this.override) return this.override;
    if (!this.instance) { this.instance = this.sharedMaterial.clone(); (this.instance as any).name += ' (Instance)'; if (this.mesh) this.mesh.material = this.instance; }
    return this.instance;
  }
  set material(v: any) {
    this.instance = null; this.override = null;
    if (v && v.isMaterial) this.override = v; else this._values.material = v ?? '';
    this.apply();
  }
  /** The material asset, shared by every object that uses it. */
  get sharedMaterial(): any { return this.override ?? this.world.assets.material(this._values.material); }
  set sharedMaterial(v: any) { this.material = v; }

  override _init(): void {
    const f = this.gameObject.getComponent(MeshFilter);
    this.mesh = own(new THREE.Mesh(f?.geometry ?? new THREE.BufferGeometry(), this.sharedMaterial), this.gameObject) as THREE.Mesh;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.name = this.gameObject.name;
    this.mesh.visible = false;
    this.gameObject.object3D.add(this.mesh);
    this.apply();
  }
  private apply(): void {
    if (!this.mesh) return;
    this.mesh.material = this.instance ?? this.sharedMaterial;
    this.mesh.castShadow = this._values.castShadows;
    this.mesh.receiveShadow = this._values.receiveShadows;
    this.mesh.renderOrder = this._values.renderOrder;
  }
  override _changed(p: string) { if (p === 'material') { this.instance = null; this.override = null; } this.apply(); }
  _meshChanged(): void { if (this.mesh) this.mesh.geometry = this.gameObject.getComponent(MeshFilter)?.geometry ?? new THREE.BufferGeometry(); }
  _assetChanged(kind: AssetKind, name: string): void { if (kind === 'material' && name === this._values.material && !this.instance) this.apply(); }
  override _setLive(v: boolean) { if (this.mesh) this.mesh.visible = v; }
  override _dispose() { this.mesh?.removeFromParent(); this.instance?.dispose(); }
  _copyTo(o: MeshRenderer) { o.override = this.override; if (this.instance) o.instance = this.instance.clone(); }
}

export class TextMesh extends Component {
  declare text: string; declare fontSize: number; declare color: THREE.Color;
  private mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null = null;
  private canvas: HTMLCanvasElement | null = null;

  override _init(): void {
    this.canvas = document.createElement('canvas');
    const map = new THREE.CanvasTexture(this.canvas);
    map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    this.mesh = own(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map, transparent: true, side: THREE.DoubleSide, depthWrite: false })), this.gameObject) as any;
    this.mesh!.visible = false;
    this.gameObject.object3D.add(this.mesh!);
    this.draw();
    // Draw again once web fonts have arrived.
    (document as any).fonts?.ready?.then(() => { if (!this.destroyed) this.draw(); });
  }
  override _changed() { this.draw(); }
  private draw(): void {
    if (!this.mesh || !this.canvas) return;
    const v = this._values, px = 96, pad = 12;
    const g = this.canvas.getContext('2d')!;
    const lines = String(v.text).replace(/\\n/g, '\n').split('\n');
    const font = `${v.fontWeight} ${px}px ${v.font}`;
    g.font = font;
    const w = Math.max(1, ...lines.map((l) => g.measureText(l).width));
    const lh = px * 1.2, cw = Math.min(4096, Math.ceil(w + pad * 2)), ch = Math.min(4096, Math.ceil(lh * lines.length + pad * 2));
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; this.mesh.material.map!.dispose(); } else g.clearRect(0, 0, cw, ch);
    g.font = font; g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = v.alignment;
    const x = v.alignment === 'left' ? pad : v.alignment === 'right' ? cw - pad : cw / 2;
    lines.forEach((l, i) => g.fillText(l, x, pad + lh * (i + 0.5)));
    this.mesh.material.map!.needsUpdate = true;
    this.mesh.material.color.copy(v.color).multiplyScalar(v.emission);
    this.mesh.material.opacity = v.color.a ?? 1;
    const k = v.fontSize / lh, W = cw * k, H = ch * k;
    this.mesh.scale.set(W, H, 1);
    const a = String(v.anchor);
    this.mesh.position.set(a.endsWith('Left') ? W / 2 : a.endsWith('Right') ? -W / 2 : 0, a.startsWith('upper') ? -H / 2 : a.startsWith('lower') ? H / 2 : 0, 0);
    this.mesh.updateMatrix();
    if (v.billboard) faceCamera(this.mesh); else this.mesh.onBeforeRender = () => {};
  }
  override _setLive(v: boolean) { if (this.mesh) this.mesh.visible = v; }
  override _dispose() { this.mesh?.removeFromParent(); this.mesh?.material.map?.dispose(); this.mesh?.material.dispose(); }
}

export class SpriteRenderer extends Component {
  private mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null = null;
  override _init(): void {
    this.mesh = own(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false })), this.gameObject) as any;
    this.mesh!.visible = false;
    this.gameObject.object3D.add(this.mesh!);
    this.apply();
  }
  private apply(): void {
    if (!this.mesh) return;
    const v = this._values, m = this.mesh.material;
    m.map = v.sprite ? this.world.assets.texture(v.sprite, { srgb: true }) : null;
    m.color.copy(v.color); m.opacity = v.color.a ?? 1; m.needsUpdate = true;
    const img: any = m.map?.image;
    this.mesh.scale.set((img?.width && img?.height ? img.width / img.height : 1) * (v.flipX ? -1 : 1), v.flipY ? -1 : 1, 1);
    this.mesh.updateMatrix();
    if (v.billboard) faceCamera(this.mesh); else this.mesh.onBeforeRender = () => {};
  }
  override _changed() { this.apply(); }
  _assetChanged(kind: AssetKind) { if (kind === 'texture') this.apply(); }
  override _setLive(v: boolean) { if (this.mesh) this.mesh.visible = v; }
  override _dispose() { this.mesh?.removeFromParent(); this.mesh?.material.dispose(); }
}

export class Model extends Component {
  /** The loaded three.js scene, once it has arrived. */
  root: THREE.Object3D | null = null;
  clips: THREE.AnimationClip[] = [];
  mixer: THREE.AnimationMixer | null = null;
  declare src: string; declare animation: string; declare speed: number;
  private token = 0;

  override _init() { this.load(); }
  override _changed(p: string) {
    if (p === 'src') this.load();
    else if (p === 'animation') this.play(this._values.animation);
    else if (p !== 'speed') this.shadows();
  }
  _assetChanged(kind: AssetKind, name: string) { if (kind === 'model' && name === this._values.src && !this.root) this.load(); }
  private load(): void {
    const t = ++this.token;
    this.root?.removeFromParent(); this.root = null; this.mixer = null;
    if (!this._values.src) return;
    this.world.assets.model(this._values.src).then((m) => {
      if (!m || t !== this.token || this.destroyed) return;
      this.root = cloneSkinned(m.scene);
      this.root.scale.multiplyScalar(m.scale);
      this.root.traverse((o) => own(o, this.gameObject));
      this.root.visible = this._live;
      this.clips = m.animations;
      this.gameObject.object3D.add(this.root);
      this.shadows();
      if (this._values.animation) this.play(this._values.animation);
      this.world.onHierarchyChanged?.();
    });
  }
  private shadows(): void { this.root?.traverse((o: any) => { if (o.isMesh) { o.castShadow = this._values.castShadows; o.receiveShadow = this._values.receiveShadows; } }); }
  /** Plays a clip by name, fading from the current one. */
  play(name: string, fade = 0.2): void {
    if (!this.root) { this._values.animation = name; return; }
    const clip = name === '*' ? this.clips[0] : this.clips.find((c) => c.name === name);
    if (!clip) { if (name) this.world.log('warn', `"${this._values.src}" has no animation called "${name}". It has: ${this.clips.map((c) => c.name).join(', ') || 'none'}.`); this.mixer?.stopAllAction(); return; }
    this.mixer ??= new THREE.AnimationMixer(this.root);
    const next = this.mixer.clipAction(clip), prev = (this as any)._action as THREE.AnimationAction | undefined;
    if (prev === next) return;
    next.reset().play();
    if (prev) prev.crossFadeTo(next, fade, false);
    (this as any)._action = next;
  }
  override _tick(dt: number) { this.mixer?.update(dt * this._values.speed); }
  override _setLive(v: boolean) { if (this.root) this.root.visible = v; }
  override _dispose() { this.token++; this.root?.removeFromParent(); }
}

const _f = new THREE.Vector3(), _u = new THREE.Vector3(), _r = new THREE.Vector3(), _c = new THREE.Vector3();

export class Light extends Component {
  declare type: string; declare color: THREE.Color; declare intensity: number; declare range: number; declare shadows: string;
  /** The three.js light. */
  light: any = null;
  private kind = '';

  override _init() { this.make(); }
  override _changed() { if (this.kind !== this._values.type) this.make(); else this.apply(); }

  private make(): void {
    const live = this._live;
    this.drop();
    const v = this._values, go = this.gameObject;
    this.kind = v.type;
    if (v.type === 'directional') this.light = new THREE.DirectionalLight();
    else if (v.type === 'spot') { this.light = new THREE.SpotLight(); this.light.target.position.set(0, 0, -1); this.light.position.set(0, 0, 0); this.light.add(this.light.target); } else if (v.type === 'hemisphere') this.light = new THREE.HemisphereLight();
    else this.light = new THREE.PointLight();
    own(this.light, go);
    this.light.name = go.name;
    this.light.visible = live;
    // Directional and hemisphere lights live at the scene root: only their direction matters.
    if (v.type === 'directional') this.world.scene.add(this.light, this.light.target);
    else if (v.type === 'hemisphere') { this.light.position.set(0, 1, 0); this.world.scene.add(this.light); } else go.object3D.add(this.light);
    this.apply();
  }

  private apply(): void {
    const v = this._values, l = this.light;
    if (!l) return;
    l.color.copy(v.color);
    if (v.type === 'directional') l.intensity = v.intensity * Math.PI;
    else if (v.type === 'hemisphere') { l.intensity = v.intensity * Math.PI; l.groundColor.copy(v.groundColor); } else {
      // Unity-like falloff: half brightness a fifth of the way out, none at the edge of the range.
      l.intensity = v.intensity * 0.02 * Math.PI * v.range * v.range;
      l.distance = v.range; l.decay = 2;
      if (v.type === 'spot') { l.angle = (v.spotAngle * Math.PI) / 360; l.penumbra = v.spotSoftness; }
    }
    if (v.type === 'hemisphere') return;
    const cast = v.shadows !== 'none';
    l.castShadow = cast;
    if (!cast) return;
    const auto = v.type === 'directional' ? 2048 : v.type === 'spot' ? 1024 : 512;
    const size = v.shadowResolution === 'auto' ? auto : Number(v.shadowResolution);
    if (l.shadow.mapSize.x !== size) { l.shadow.mapSize.set(size, size); l.shadow.map?.dispose(); l.shadow.map = null; }
    l.shadow.radius = v.shadows === 'soft' ? 2.6 : 0.4;
    l.shadow.intensity = v.shadowStrength;
    if (v.type !== 'directional') {
      l.shadow.camera.near = Math.max(0.02, v.range * 0.005);
      l.shadow.camera.far = Math.max(0.1, v.range);
      l.shadow.bias = -v.shadowBias * 0.03;
      l.shadow.normalBias = v.shadowNormalBias * 0.05;
      l.shadow.camera.updateProjectionMatrix();
    }
  }

  /** Directional only: points the light along the object's forward and frames the shadow area. */
  fitShadow(center: THREE.Vector3, radius: number): void {
    if (this._values.type !== 'directional' || !this.light) return;
    const l = this.light as THREE.DirectionalLight, v = this._values;
    _f.set(0, 0, -1).applyQuaternion(this.gameObject.object3D.getWorldQuaternion(new THREE.Quaternion()));
    _c.copy(center);
    if (v.shadows !== 'none') {
      // Round the centre to whole shadow pixels so edges don't crawl when the camera moves.
      const step = (radius * 2) / l.shadow.mapSize.x;
      _u.set(0, 1, 0);
      if (Math.abs(_f.y) > 0.99) _u.set(1, 0, 0);
      _r.crossVectors(_f, _u).normalize();
      _u.crossVectors(_r, _f).normalize();
      const a = _c.dot(_r), b = _c.dot(_u);
      _c.addScaledVector(_r, Math.round(a / step) * step - a).addScaledVector(_u, Math.round(b / step) * step - b);
      const cam = l.shadow.camera, depth = radius * 4;
      if (cam.right !== radius || cam.far !== depth) { cam.left = cam.bottom = -radius; cam.right = cam.top = radius; cam.near = 0; cam.far = depth; cam.updateProjectionMatrix(); }
      l.shadow.bias = -v.shadowBias / depth;
      l.shadow.normalBias = v.shadowNormalBias * step * 1.6;
    }
    l.position.copy(_c).addScaledVector(_f, -radius * 2);
    l.target.position.copy(_c);
    l.updateMatrixWorld(); l.target.updateMatrixWorld();
  }

  override _setLive(v: boolean) {
    if (v) this.world.lights.add(this); else this.world.lights.delete(this);
    if (this.light) this.light.visible = v;
    if (v) this.fitShadow(_c.set(0, 0, 0), 10);
    this.world.touchEnvironment();
  }
  private drop(): void { if (!this.light) return; this.light.target?.removeFromParent(); this.light.removeFromParent(); this.light.dispose?.(); this.light = null; }
  override _dispose() { this.world.lights.delete(this); this.drop(); this.world.touchEnvironment(); }
}

export class Camera extends Component {
  declare clearFlags: string; declare background: any; declare fieldOfView: number; declare orthographicSize: number; declare projection: string; declare depth: number;
  /** The three.js camera. */
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  aspect = 16 / 9;
  static main: Camera | null = null;

  override _init() { this.make(); }
  override _changed() { this.make(); }
  private make(): void {
    const v = this._values, ortho = v.projection === 'orthographic';
    if (!this.camera || ortho !== !!(this.camera as any).isOrthographicCamera) {
      this.camera?.removeFromParent();
      this.camera = ortho ? new THREE.OrthographicCamera() : new THREE.PerspectiveCamera();
      own(this.camera, this.gameObject);
      this.camera.name = this.gameObject.name;
      this.gameObject.object3D.add(this.camera);
    }
    this.setAspect(this.aspect);
  }
  setAspect(a: number): void {
    this.aspect = a;
    const v = this._values, c = this.camera as any;
    c.near = v.nearClipPlane; c.far = Math.max(v.nearClipPlane + 0.01, v.farClipPlane);
    if (c.isOrthographicCamera) { const h = v.orthographicSize; c.top = h; c.bottom = -h; c.right = h * a; c.left = -h * a; } else { c.fov = v.fieldOfView; c.aspect = a; }
    c.updateProjectionMatrix();
  }
  /** Screen position in pixels (origin bottom left) → ray into the scene. */
  screenPointToRay(p: { x: number; y: number }): THREE.Ray {
    const { width, height } = this.world.scene.userData.view ?? { width: innerWidth, height: innerHeight };
    const rc = new THREE.Raycaster();
    this.camera.updateMatrixWorld();
    rc.setFromCamera(new THREE.Vector2((p.x / width) * 2 - 1, (p.y / height) * 2 - 1), this.camera);
    return rc.ray.clone();
  }
  /** World position → pixels (origin bottom left). z is the distance in front of the camera. */
  worldToScreenPoint(p: THREE.Vector3): THREE.Vector3 {
    const { width, height } = this.world.scene.userData.view ?? { width: innerWidth, height: innerHeight };
    this.camera.updateMatrixWorld();
    const view = p.clone().applyMatrix4(this.camera.matrixWorldInverse), n = p.clone().project(this.camera);
    return new THREE.Vector3((n.x * 0.5 + 0.5) * width, (n.y * 0.5 + 0.5) * height, -view.z);
  }
  override _setLive(v: boolean) { if (v) this.world.cameras.add(this); else this.world.cameras.delete(this); }
  override _dispose() { this.world.cameras.delete(this); this.camera?.removeFromParent(); }
}

export class PostProcessing extends Component {}

builtin('MeshFilter', MeshFilter);
builtin('MeshRenderer', MeshRenderer);
builtin('TextMesh', TextMesh);
builtin('SpriteRenderer', SpriteRenderer);
builtin('Model', Model);
builtin('Light', Light);
builtin('Camera', Camera);
builtin('PostProcessing', PostProcessing);
