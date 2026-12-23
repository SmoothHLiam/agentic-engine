import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { getAttr, type MNode } from '../shared/markup.ts';
import { ASSETS, CURVE_PROPS, assetDef } from '../shared/schema.ts';
import { parseValue, type AssetKind, type Key, type PropDef, type Rgba } from '../shared/values.ts';
import { drawPattern, patternKey, toonRamp } from './textures.ts';

export interface AudioDef { name: string; src: string; synth: string; frequency: number; length: number; seed: number }
export interface PhysicDef { friction: number; bounciness: number; frictionCombine: string; bounceCombine: string }
export interface Curve { path: string; property: string; keys: Key[]; ease: string }
export interface Clip { name: string; length: number; wrapMode: string; curves: Curve[] }
export interface ModelAsset { scene: THREE.Group; animations: THREE.AnimationClip[]; scale: number }

export interface Host {
  log(level: 'log' | 'warn' | 'error', message: string): void;
  /** A material object was replaced (its shader type changed), or a texture arrived. */
  onAssetChanged?(kind: AssetKind, name: string): void;
}

/** Reads every property in `defs` from an element, falling back to the schema's defaults. */
export function readProps(defs: PropDef[], n: MNode | null): Record<string, any> {
  const out: Record<string, any> = {};
  for (const p of defs) {
    const a = n?.attrs.find((x) => x.name === p.name);
    out[p.name] = a ? parseValue(p, a.hasValue ? a.value : 'true').value : p.default;
  }
  return out;
}

const signature = (n: MNode): string => n.tag + '|' + n.attrs.map((a) => `${a.name}=${a.value}`).join('|') + '|' + n.children.map(signature).join(',');

const col = (c: Rgba, target = new THREE.Color()) => target.setRGB(c.r, c.g, c.b, THREE.SRGBColorSpace);

const looksLikeUrl = (s: string) => /^(data:|blob:|https?:|\/)|[/.]/.test(s);

export class Assets {
  private byKind = new Map<string, Map<string, MNode>>();
  private sigs = new Map<string, string>();
  private materials = new Map<string, THREE.Material>();
  private images = new Map<string, THREE.Texture>();
  private patterns = new Map<string, THREE.Texture>();
  private clips = new Map<string, Clip>();
  private models = new Map<string, Promise<ModelAsset | null>>();
  private pending = new Set<Promise<any>>();
  private warned = new Set<string>();
  private _default: THREE.Material | null = null;
  private _missing: THREE.Material | null = null;
  /** Approximate sky brightness, so Toon materials get some fill light. */
  toonAmbient = new THREE.Color(0.35, 0.37, 0.4);
  resolveUrl: (path: string) => string = (p) => p;

  constructor(private host: Host) {
    for (const a of ASSETS) this.byKind.set(a.kind, new Map());
  }

  /** Replaces the set of declared assets. Only what changed is rebuilt. */
  setDefs(list: MNode[]): void {
    const next = new Map<string, Map<string, MNode>>(ASSETS.map((a) => [a.kind, new Map()]));
    const sigs = new Map<string, string>();
    for (const n of list) {
      const def = assetDef(n.tag), name = getAttr(n, 'name');
      if (!def || !name) continue;
      const m = next.get(def.kind)!;
      if (!m.has(name)) { m.set(name, n); sigs.set(def.kind + ':' + name, signature(n)); }
    }
    const changed: [AssetKind, string][] = [];
    for (const [k, s] of sigs) if (this.sigs.get(k) !== s) changed.push(k.split(/:(.*)/s).slice(0, 2) as [AssetKind, string]);
    for (const k of this.sigs.keys()) if (!sigs.has(k)) changed.push(k.split(/:(.*)/s).slice(0, 2) as [AssetKind, string]);
    this.byKind = next;
    this.sigs = sigs;
    const texturesChanged = changed.some(([k]) => k === 'texture');
    for (const [kind, name] of changed) {
      if (kind === 'animation') this.clips.delete(name);
      if (kind === 'model') this.models.delete(name);
      if (kind === 'material') this.refreshMaterial(name);
    }
    if (texturesChanged) for (const name of this.materials.keys()) this.refreshMaterial(name);
    for (const [kind, name] of changed) this.host.onAssetChanged?.(kind, name);
  }

  def(kind: AssetKind, name: string): MNode | null { return this.byKind.get(kind)?.get(name) ?? null; }
  names(kind: AssetKind): string[] { return [...(this.byKind.get(kind)?.keys() ?? [])]; }
  prefab = (name: string): MNode | null => this.def('prefab', name);

  private warnOnce(key: string, msg: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.host.log('warn', msg);
  }

  private track<T>(p: Promise<T>): Promise<T> {
    this.pending.add(p);
    p.finally(() => this.pending.delete(p)).catch(() => {});
    return p;
  }
  /** Resolves once everything requested so far has loaded or failed. */
  async settled(timeout = 8000): Promise<void> {
    const end = performance.now() + timeout;
    while (this.pending.size && performance.now() < end) {
      await Promise.race([Promise.allSettled([...this.pending]), new Promise((r) => setTimeout(r, end - performance.now()))]);
    }
  }

  // ---------------------------------------------------------------- materials

  get defaultMaterial(): THREE.Material {
    if (!this._default) { this._default = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0, name: 'Default-Material' }); }
    return this._default;
  }
  get missingMaterial(): THREE.Material {
    if (!this._missing) this._missing = new THREE.MeshBasicMaterial({ color: 0xff00ff, name: 'Missing Material' });
    return this._missing;
  }

  material(name: string): THREE.Material {
    if (!name) return this.defaultMaterial;
    const m = this.materials.get(name);
    if (m) return m;
    if (!this.def('material', name)) {
      this.warnOnce('m:' + name, `There is no <material name="${name}">. Objects using it are shown in magenta.`);
      return this.missingMaterial;
    }
    const made = this.buildMaterial(name);
    this.materials.set(name, made);
    return made;
  }

  private refreshMaterial(name: string): void {
    const old = this.materials.get(name);
    this.warned.delete('m:' + name);
    if (!old) return;
    if (!this.def('material', name)) { this.materials.delete(name); return; }
    const p = this.materialProps(name);
    if (old.constructor === materialClass(p)) this.applyMaterial(old, p, name);
    else { this.materials.set(name, this.buildMaterial(name)); old.dispose(); }
  }

  materialProps(name: string): Record<string, any> {
    const n = this.def('material', name);
    const p = readProps(assetDef('material')!.props, n);
    if (p.emissionMap && n && getAttr(n, 'emission') === undefined) p.emission = { r: 1, g: 1, b: 1, a: 1 };
    return p;
  }

  private buildMaterial(name: string): THREE.Material {
    const p = this.materialProps(name);
    const m = new (materialClass(p))();
    this.applyMaterial(m, p, name);
    return m;
  }

  applyMaterial(m: any, p: Record<string, any>, name: string): void {
    m.name = name;
    const tex = (ref: string, srgb: boolean) => (ref ? this.texture(ref, { srgb, tiling: p.tiling, offset: p.offset }) : null);
    const before = [m.map, m.normalMap, m.emissiveMap, m.aoMap, m.alphaTest > 0, m.flatShading, m.transparent].map(Boolean).join();
    col(p.color, m.color);
    m.map = tex(p.map, true);
    m.opacity = p.renderingMode === 'opaque' || p.renderingMode === 'cutout' ? 1 : p.color.a;
    m.transparent = p.renderingMode === 'fade' || p.renderingMode === 'transparent';
    m.depthWrite = !m.transparent;
    m.alphaTest = p.renderingMode === 'cutout' ? Math.max(0.001, p.alphaCutoff) : 0;
    m.side = p.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
    m.fog = p.fog;
    const emission = col(p.emission).multiplyScalar(p.emissionIntensity);
    if (p.shader === 'unlit') m.color.add(emission);
    else {
      m.normalMap = tex(p.normalMap, false);
      m.normalScale.set(p.normalScale, p.normalScale);
      m.flatShading = p.flatShading;
      m.emissive.copy(col(p.emission));
      m.emissiveIntensity = p.emissionIntensity;
      m.emissiveMap = tex(p.emissionMap, true);
      if (p.shader === 'toon') {
        m.gradientMap = toonRamp();
        // Toon shading ignores the environment map, so mix a little sky light into the emission.
        if (!m.emissiveMap) { m.emissive.copy(m.color).multiply(this.toonAmbient).add(emission); m.emissiveIntensity = 1; m.emissiveMap = m.map; }
      } else {
        m.metalness = p.metallic;
        m.roughness = 1 - p.smoothness;
        m.aoMap = tex(p.occlusionMap, false);
        if ('clearcoat' in m) {
          m.clearcoat = p.clearCoat; m.clearcoatRoughness = 0.08;
          m.transmission = p.transmission; m.thickness = p.transmission ? 0.4 : 0; m.ior = 1.45;
        }
      }
    }
    if (before !== [m.map, m.normalMap, m.emissiveMap, m.aoMap, m.alphaTest > 0, m.flatShading, m.transparent].map(Boolean).join()) m.needsUpdate = true;
  }

  // ---------------------------------------------------------------- textures

  /** A texture asset name, file path, URL or data URI → texture. */
  texture(ref: string, o: { srgb?: boolean; tiling?: number[]; offset?: number[] } = {}): THREE.Texture | null {
    if (!ref) return null;
    const n = this.def('texture', ref);
    const p = readProps(assetDef('texture')!.props, n);
    let base: THREE.Texture;
    if (n && !p.src) {
      const key = patternKey(p as any);
      base = this.patterns.get(key)!;
      if (!base) { base = new THREE.CanvasTexture(drawPattern(p as any)); this.patterns.set(key, base); }
    } else {
      const src = n ? p.src : ref;
      if (!n && !looksLikeUrl(ref)) { this.warnOnce('t:' + ref, `There is no <texture name="${ref}">.`); return null; }
      base = this.image(src);
    }
    // Same picture, separate settings: three.js keeps tiling and filtering on the texture.
    const t = base.clone();
    const wrap = p.wrapMode === 'clamp' ? THREE.ClampToEdgeWrapping : p.wrapMode === 'mirror' ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
    t.wrapS = t.wrapT = wrap;
    t.magFilter = p.filterMode === 'point' ? THREE.NearestFilter : THREE.LinearFilter;
    t.minFilter = p.filterMode === 'point' ? THREE.NearestMipmapLinearFilter : THREE.LinearMipmapLinearFilter;
    t.anisotropy = 8;
    t.colorSpace = o.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    if (o.tiling) t.repeat.set(o.tiling[0], o.tiling[1]);
    if (o.offset) t.offset.set(o.offset[0], o.offset[1]);
    t.name = ref.startsWith('data:') ? 'data' : ref;
    if (base.image) t.needsUpdate = true;
    else (base as any).waiting.push(t);
    return t;
  }

  private image(src: string): THREE.Texture {
    const url = this.resolveUrl(src);
    let t = this.images.get(url);
    if (t) return t;
    t = new THREE.Texture();
    (t as any).waiting = [];
    this.images.set(url, t);
    const base = t;
    this.track(new Promise<void>((done) => {
      new THREE.ImageLoader().load(url, (img) => {
        base.image = img;
        base.needsUpdate = true;
        for (const w of (base as any).waiting) { w.image = img; w.needsUpdate = true; }
        (base as any).waiting.length = 0;
        this.host.onAssetChanged?.('texture', src);
        done();
      }, undefined, () => {
        this.host.log('error', `Couldn't load the picture "${short(src)}".`);
        done();
      });
    }));
    return t;
  }

  // ---------------------------------------------------------------- other kinds

  audio(ref: string): AudioDef | null {
    if (!ref) return null;
    const n = this.def('audio', ref);
    if (n) return { name: ref, ...readProps(assetDef('audio')!.props, n) } as AudioDef;
    if (looksLikeUrl(ref)) return { name: ref, src: ref, synth: '', frequency: 1, length: 1, seed: 1 };
    this.warnOnce('a:' + ref, `There is no <audio name="${ref}">.`);
    return null;
  }

  physicMaterial(name: string): PhysicDef {
    const n = name ? this.def('physicMaterial', name) : null;
    if (name && !n) this.warnOnce('p:' + name, `There is no <physicMaterial name="${name}">.`);
    return readProps(assetDef('physicMaterial')!.props, n) as PhysicDef;
  }

  clip(name: string): Clip | null {
    if (!name) return null;
    let c = this.clips.get(name);
    if (c) return c;
    const n = this.def('animation', name);
    if (!n) { this.warnOnce('c:' + name, `There is no <animation name="${name}">.`); return null; }
    const p = readProps(assetDef('animation')!.props, n);
    const curves = n.children.filter((x) => x.tag === 'curve').map((x) => readProps(CURVE_PROPS, x) as unknown as Curve);
    const last = Math.max(0, ...curves.map((x) => x.keys[x.keys.length - 1]?.t ?? 0));
    c = { name, length: p.length || last || 1, wrapMode: p.wrapMode, curves };
    this.clips.set(name, c);
    return c;
  }

  model(ref: string): Promise<ModelAsset | null> {
    let m = this.models.get(ref);
    if (m) return m;
    const n = this.def('model', ref);
    const p = readProps(assetDef('model')!.props, n);
    const src = n ? p.src : ref;
    const url = this.resolveUrl(src);
    m = this.track(new Promise<ModelAsset | null>((done) => {
      if (!src) { done(null); return; }
      const manager = new THREE.LoadingManager();
      const dir = src.startsWith('data:') || src.startsWith('blob:') ? '' : src.slice(0, src.lastIndexOf('/') + 1);
      manager.setURLModifier((u) => (/^(data:|blob:|https?:)/.test(u) ? u : this.resolveUrl(u.startsWith(dir) ? u : dir + u)));
      new GLTFLoader(manager).load(url, (g: GLTF) => done({ scene: g.scene as THREE.Group, animations: g.animations, scale: n ? p.scaleFactor : 1 }), undefined, (e: any) => {
        this.host.log('error', `Couldn't load the model "${short(src)}": ${e?.message ?? e}`);
        done(null);
      });
    }));
    this.models.set(ref, m);
    m.then(() => this.host.onAssetChanged?.('model', ref));
    return m;
  }

  dispose(): void {
    for (const m of this.materials.values()) m.dispose();
    for (const t of [...this.images.values(), ...this.patterns.values()]) t.dispose();
    this.materials.clear(); this.images.clear(); this.patterns.clear(); this.models.clear(); this.clips.clear();
  }
}

export const short = (s: string) => (s.length > 60 ? s.slice(0, 57) + '...' : s);

function materialClass(p: Record<string, any>): any {
  if (p.shader === 'unlit') return THREE.MeshBasicMaterial;
  if (p.shader === 'toon') return THREE.MeshToonMaterial;
  return p.clearCoat > 0 || p.transmission > 0 ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
}
