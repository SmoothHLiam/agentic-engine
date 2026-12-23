// The open scene when the page is an ordinary three.js page. The page runs, paused, in the Game
// view; this holds a copy of its scene, and writes changes back into the page's own code.
import * as THREE from 'three';
import type { Editor } from './editor.ts';
import type { Backend, Caps, GComp, GNode, PropTarget, TransformEdit } from './backend.ts';
import type { Added, EditDoc } from '../../bridge/keys.ts';
import type { Ref } from '../../bridge/record.ts';
import { isAdded } from '../../bridge/keys.ts';
import { applyEdits, getAttr, lineCol, parseHtml, type HtmlTag, type TextEdit } from '../../shared/markup.ts';
import { fmt, nicify, type PropDef, type Rgba } from '../../shared/values.ts';
import { instrumentCode, instrumentPage, Tracks, type Site } from './instrument.ts';
import { Batch, colourText, MAKER, radians, Source, type PropWrite, type Writes } from './patch.ts';
import { Mirror } from './mirror.ts';
import type { Change } from './project.ts';
import { asset } from './page.ts';
import { runtime } from './session.ts';

type Kind = 'position' | 'rotation' | 'scale';
/** An Inspector field, and how the page and its code know the same value. */
interface LProp extends PropDef {
  /** The page's name for it, such as "material.roughness". */
  path: string;
  read(): any;
  /** The Inspector's value as the page wants it. */
  page?(v: any): any;
  /** Where the code may decide it. Asked for each time, because edits move things. */
  code?(): Partial<Omit<PropWrite, 'text'>> | undefined;
  /** The value as code. */
  say?(v: any, old: string): string;
  /** Called when a new line of code took over. */
  remember?(r: Ref): void;
}

const GENERIC = /^(this|m|g|o|b|s|c|t|p|q|a|e|k|n|x|l|d|r|h|w|f|obj|object|mesh|group|grp|root|container|holder|wrapper|result|res|out|ret|clone|copy|item|el|node|instance|inst|model|tmp|temp|part|piece|child|_)\d*$/i;
const ARGS: Record<string, string[]> = {
  AmbientLight: ['color', 'intensity'], DirectionalLight: ['color', 'intensity'], HemisphereLight: ['color', 'groundColor', 'intensity'], PointLight: ['color', 'intensity', 'distance', 'decay'], SpotLight: ['color', 'intensity', 'distance', 'angle', 'penumbra', 'decay'], RectAreaLight: ['color', 'intensity', 'width', 'height'],
  PerspectiveCamera: ['fov', 'aspect', 'near', 'far'], OrthographicCamera: ['left', 'right', 'top', 'bottom', 'near', 'far'],
};
const RAD = Math.PI / 180;
const css = (hex: number) => '#' + hex.toString(16).padStart(6, '0');
const rgba = (hex: number): Rgba => ({ r: (hex >> 16) / 255, g: ((hex >> 8) & 255) / 255, b: (hex & 255) / 255, a: 1 });
const hexRgba = (c: Rgba) => (Math.round(c.r * 255) << 16) | (Math.round(c.g * 255) << 8) | Math.round(c.b * 255);
const round = (n: number, d = 4) => { const k = 10 ** d; return Math.round(n * k) / k || 0; };

class LNode implements GNode {
  parent: LNode | null = null;
  children: LNode[] = [];
  comps: GComp[] = [];
  prefab: GNode['prefab'] = null;
  icon = 'gameobject';
  name = '';
  isStatic = false;
  tag = 'Untagged';
  layer = 'Default';
  /** The call that made this object and everything with it. */
  made = '';
  constructor(readonly id: string, readonly raw: any, private b: LiveBackend) {}
  get active(): boolean { return this.raw.v; }
  get activeInHierarchy(): boolean { return this.raw.v && (!this.parent || this.parent.activeInHierarchy); }
  overrides(attr: string): boolean { const d = this.b.saved(this); return !!d && (attr === 'active' ? 'visible' : attr) in d; }
}

interface Shown { mirror: Mirror; roots: LNode[]; byId: Map<string, LNode>; nodes: any[]; info: any }
interface State { gen: number; vals: Map<string, { v: any; own: boolean }>; doc: EditDoc }

export class LiveBackend implements Backend {
  readonly kind = 'live' as const;
  readonly caps: Caps = { create: true, components: false, prefabs: false, reparent: false, assets: false, environment: false };
  sceneName: string;
  blocked: string | null = null;
  /** Why edits have to wait a moment, or null. */
  busy: string | null = null;
  /** The page has run but hasn't drawn a 3D scene yet. */
  waiting = false;
  ready = false;
  readonly source: Source;
  private edit: Shown = { mirror: new Mirror(), roots: [], byId: new Map(), nodes: [], info: null };
  private playing: Shown | null = null;
  private pending: Tracks | null = null;
  private stale = false;
  private since: any[] = [];
  private inserted = false;
  private gen = 0;
  private vals: State['vals'] = new Map();
  private orig = new Map<string, any>();
  private doc: EditDoc = {};
  private applier = '';
  private index: Map<number, string[]> | null = null;
  private select: { path: string; at: number } | null = null;
  private timer = 0;
  private off: () => void;

  constructor(private ed: Editor) {
    const p = ed.project;
    this.sceneName = /<title[^>]*>([^<]+)</i.exec(p.mainText)?.[1].trim() || p.name;
    this.source = new Source((path) => p.text(path), (name) => { const word = new RegExp(`(?<![\\w$])${name}(?![\\w$])`); return [...p.files.values()].some((f) => !!f.text && word.test(f.text)); });
    this.doc = this.readDoc();
    this.off = p.on('change', (c) => this.changed(c));
    void asset('editor/overrides.js').then((t) => { this.applier = t.trim().replace(/<\/script/gi, '<\\/script'); }, () => {});
  }
  dispose(): void { this.off(); clearTimeout(this.timer); this.edit.mirror.dispose(); this.playing?.mirror.dispose(); }

  private get now(): Shown { return this.playing ?? this.edit; }
  get roots(): GNode[] { return this.now.roots; }
  get byId(): Map<string, GNode> { return this.now.byId; }
  get scene(): THREE.Scene { return this.now.mirror.scene; }
  prepare(r: THREE.WebGLRenderer): void { this.now.mirror.prepare(r); }
  object3D(id: string): THREE.Object3D | null { return this.now.mirror.objects.get(id) ?? null; }
  nodeOf(o: THREE.Object3D): string | null { for (let x: any = o; x; x = x.parent) if (x.__key && this.now.byId.has(x.__key)) return x.__key; return null; }

  // ---------------------------------------------------------------- the running page

  /** The page's HTML with reporting added, for the paused Game view. */
  instrumented(text: string): string { this.pending = new Tracks(); this.stale = false; this.since = []; this.inserted = false; this.waiting = false; clearTimeout(this.timer); this.timer = window.setTimeout(() => this.late(), 9000); return instrumentPage(text, this.ed.project.main, this.pending); }
  /** The same for a script in a file of its own. */
  instrumentedFile(path: string, text: string, module: boolean): string { const e = this.pending ? instrumentCode(text, 0, path, module, this.pending) : []; return e.length ? applyEdits(text, e) : text; }
  needsReload(): boolean { return this.stale; }
  private late(): void { if (!this.pending || this.playing) return; this.busy = null; if (this.ready) this.blocked = 'The page stopped before drawing its scene. The Console says why.'; else this.waiting = true; this.ed.emit('scene'); }

  receive(m: any): void {
    if (m.t === 'waiting') { if (!this.ready || this.pending) { this.waiting = true; this.busy = null; this.ed.emit('scene'); } return; }
    if (m.t === 'livexf') { this.follow(m); return; }
    if (m.t !== 'scene') return;
    if (m.mode === 'play') { this.receivePlay(m); return; }
    if (this.ed.play !== 'stopped') return;
    const first = !this.ready;
    if (m.full) {
      if (this.pending) { this.source.tracks = this.pending; this.pending = null; }
      clearTimeout(this.timer);
      this.waiting = false; this.blocked = null; this.busy = null; this.ready = true;
    }
    this.source.counts = m.counts; this.source.perFrame = new Set(m.perFrame);
    this.edit.mirror.load(m);
    this.edit.nodes = m.nodes; this.edit.info = m;
    this.tree(this.edit);
    if (m.full && this.since.length) { const list = this.since; this.since = []; for (const e of list) { const o = this.edit.mirror.objects.get(e.k), n = this.edit.byId.get(e.k); if (o && n) for (const [p, v] of Object.entries(e.set)) { this.edit.mirror.set(o, p, v, e.own); this.keep(n, p, v); } } runtime.send({ c: 'edit', list }); if (this.inserted) { this.stale = true; this.ed.emit('files'); } }
    const s = this.select;
    if (s && m.full) { this.select = null; const hit = this.nodeAt(s.path, s.at); if (hit) this.ed.select(hit.node); }
    this.ed.applyHidden();
    if (first) this.ed.emit('opened');
    this.ed.emit('scene'); this.ed.emit('assets');
    if (this.ed.selection?.kind === 'nodes') this.ed.emit('selection');
  }

  /** While playing, the Scene view follows the real page, including things it creates as it goes. */
  private receivePlay(m: any): void {
    if (this.ed.play === 'stopped') return;
    const p = (this.playing ??= { mirror: new Mirror(), roots: [], byId: new Map(), nodes: [], info: null });
    p.mirror.load(m); p.nodes = m.nodes; p.info = m;
    this.tree(p);
    this.ed.applyHidden();
  }
  private follow(m: { keys: string[]; data: Float32Array }): void {
    const p = this.playing;
    if (!p) return;
    m.keys.forEach((k, i) => { const o = p.mirror.objects.get(k), n = p.byId.get(k), d = i * 11, a = m.data; if (!o) return; o.position.set(a[d], a[d + 1], a[d + 2]); o.quaternion.set(a[d + 3], a[d + 4], a[d + 5], a[d + 6]); o.scale.set(a[d + 7], a[d + 8], a[d + 9]); if (n && n.raw.v !== !!a[d + 10]) { n.raw.v = !!a[d + 10]; o.visible = n.raw.v && !this.ed.hidden.has(n.id); } });
    runtime.emit('frame');
    if (this.ed.ids.some((id) => m.keys.includes(id)) && performance.now() - this.seen > 90) { this.seen = performance.now(); this.ed.emit('selection'); }
  }
  private seen = 0;
  afterPlay(): void { this.playing?.mirror.dispose(); this.playing = null; this.ed.applyHidden(); }

  // ---------------------------------------------------------------- objects

  /** Builds the Hierarchy from what the page sent, leaving out what has been deleted. */
  private tree(v: Shown): void {
    const byI = new Map<string, LNode>(), src = this.source, edit = v === this.edit;
    v.roots = []; v.byId = new Map(); this.index = null;
    for (const raw of v.nodes) {
      const parent = raw.p ? byI.get(raw.p) : null;
      if ((raw.p && !parent) || this.entry(raw)?.removed) { const o = v.mirror.objects.get(raw.k); if (o) o.visible = false; continue; }
      const n = new LNode(raw.k, raw, this);
      n.parent = parent ?? null;
      byI.set(raw.i, n); v.byId.set(n.id, n);
      (parent ? parent.children : v.roots).push(n);
      const top = raw.site?.[2][raw.site[2].length - 1], made = src.site(raw.site);
      n.made = made && top && src.tracks.sites[top[0]]?.name === made.fn ? `${top[0]}:${top[1]}` : '';
    }
    const visit = (list: LNode[]) => {
      const names = new Map<string, number>();
      for (const n of list) {
        const old = edit ? null : this.edit.byId.get(n.id);
        this.describe(n, v);
        if (old) { n.name = old.name; n.icon = old.icon; n.prefab = old.prefab; } else if (!n.raw.n) { const i = names.get(n.name) ?? 0; names.set(n.name, i + 1); if (i) n.name += ` (${i})`; }
        n.comps = this.parts(n, v);
        visit(n.children);
      }
    };
    visit(v.roots);
  }
  /** After objects have been deleted or brought back. */
  private rebuild(): void { this.tree(this.edit); this.ed.applyHidden(); }

  private describe(n: LNode, v: Shown): void {
    const src = this.source, r = n.raw, s = src.site(r.site), call = src.site(r.site?.[2][r.site[2].length - 1]), root = !!n.made && n.parent?.made !== n.made, last = (t = '') => t.slice(t.lastIndexOf('.') + 1);
    const many = !!s && (src.counts[s.id] ?? 0) > 1, group = root && many && (n.children.some((c) => c.made === n.made) || MAKER.test(s!.fn));
    if (group) n.prefab = { name: s!.fn, isRoot: true, root: n.id }; else if (n.parent?.prefab && n.parent.made === n.made && n.made) n.prefab = { ...n.parent.prefab, isRoot: false };
    const vars = [root ? last(call?.target) : '', last(s?.target)].filter((x) => x && !GENERIC.test(x)), fn = root ? s!.fn : '', from = fn && (MAKER.exec(fn)?.[1] ?? (/^[A-Z]/.test(fn) ? fn : ''));
    const geo = r.g && v.mirror.info.get(r.g)?.type, plain = (t: string) => nicify(t.replace(/(Buffer)?Geometry$/, ''));
    n.name = r.n || (vars[0] ? nicify(vars[0].replace(/^[$_]+/, '')) : from ? nicify(from) : r.cam ? (r.cam.main ? 'Main Camera' : 'Camera') : geo ? (/^(Buffer)?Geometry$/.test(geo) ? nicify(r.t) : plain(geo)) : r.t === 'Object3D' ? 'Object' : nicify(r.t));
    n.icon = r.light ? 'light' : r.cam ? 'camera' : n.prefab?.isRoot ? 'prefab' : r.skin || (!s && n.children.length > 0 && !!n.parent) ? 'model' : r.t === 'Sprite' ? 'sprite' : r.t === 'Points' ? 'particles' : 'gameobject';
  }
  instancesOf(fn: string): string[] { return [...this.now.byId.values()].filter((n) => n.prefab?.isRoot && n.prefab.name === fn).map((n) => n.id); }

  // ---------------------------------------------------------------- what the Inspector shows

  private parts(n: LNode, v: Shown): GComp[] {
    const r = n.raw, out: GComp[] = [], src = this.source, m = v.mirror, o: any = m.objects.get(r.k), site = r.site as Ref | undefined, self = (r.w.self ??= {});
    const add = (type: string, label: string, icon: string, props: LProp[], extra: { note?: string; also?: Record<string, () => any> } = {}) => {
      const of = (p: string) => props.find((x) => x.name === p), saved = (p: string) => { const d = this.saved(n), x = of(p); return !!d && !!x && x.path in d; };
      out.push({ id: `${n.id}|${type}${out.filter((c) => c.type === type).length || ''}`, type, label, icon, props, def: null, enabled: true, hasEnabled: false, isScript: false, get: (p) => (of(p) ? of(p)!.read() : extra.also?.[p]?.()), isSet: () => true, isOverride: saved, note: extra.note } as GComp);
    };
    /** A property of the object itself. */
    const own = (k: string, d: Partial<LProp>, arg?: number, fill?: () => string[], after?: string): LProp => ({ name: k, type: 'number', default: 0, path: k, read: () => o[k], code: () => ({ wrote: self[k], born: site, got: r.got, called: n.name, prop: k, arg: mine ? arg : undefined, fill: fill?.(), after }), remember: (x) => { self[k] = x; }, ...d });
    // Constructor arguments can only be told apart when three.js's own class was called directly.
    const mine = src.site(site)?.name === r.t;

    if (r.light) {
      const l = r.light, list = ARGS[r.t] ?? [], at = (k: string) => { const i = list.indexOf(k); return i < 0 ? undefined : i; }, k = m.view.legacy ? Math.PI : 1;
      const read = (x: string) => round(x === 'intensity' ? o.intensity / k : o[x] ?? 0), fill = () => list.map((x) => (x === 'color' ? colourText(m.hex(o.color.toArray())) : x === 'groundColor' ? colourText(m.hex(o.groundColor.toArray())) : String(read(x))));
      const col = (name: string, label: string, held: 'cw' | 'gw'): LProp => ({ name, label, type: 'color', default: rgba(0xffffff), path: name, read: () => rgba(m.hex(o[name].toArray())), page: (c) => css(hexRgba(c)), code: () => (r.stray?.includes(name) ? undefined : { wrote: l[held]?.['*'] ?? self[name], born: site, arg: mine ? at(name) : undefined, fill: [], prop: `${name}.set()`, colour: true }), remember: (x) => { l[held] = { '*': x }; } });
      const type = { DirectionalLight: 'directional', PointLight: 'point', SpotLight: 'spot', HemisphereLight: 'hemisphere', RectAreaLight: 'area' }[r.t as string] ?? 'ambient';
      const props: LProp[] = [col('color', l.ground ? 'Sky Color' : 'Color', 'cw')];
      if (l.ground) props.push(col('groundColor', 'Ground Color', 'gw'));
      props.push(own('intensity', { min: 0, read: () => read('intensity') }, at('intensity'), fill));
      if (type === 'point' || type === 'spot') {
        props.push(own('distance', { name: 'range', label: 'Range', min: 0, tooltip: '0 means no limit' }, at('distance'), fill));
        if (type === 'spot') props.push(own('angle', { name: 'spotAngle', label: 'Spot Angle', min: 1, max: 179, slider: true, read: () => round((o.angle * 2) / RAD, 2), page: (d) => (d * RAD) / 2, say: (d, old) => radians(d / 2, old) }, at('angle'), fill), own('penumbra', { min: 0, max: 1, slider: true }, at('penumbra'), fill));
        props.push(own('decay', { min: 0 }, at('decay'), fill));
      }
      if (type === 'area') props.push(own('width', { min: 0 }, at('width'), fill), own('height', { min: 0 }, at('height'), fill));
      if (['directional', 'point', 'spot'].includes(type)) props.push(own('castShadow', { type: 'boolean', label: 'Cast Shadows', read: () => r.cs }));
      add('Light', nicify(r.t), 'light', props, { also: { type: () => type } });
    }
    if (r.cam) {
      const list = ARGS[r.t] ?? [], fill = () => list.map((x) => (x === 'aspect' ? 'innerWidth / innerHeight' : String(round(o[x])))), at = (k: string) => (list.indexOf(k) < 0 ? undefined : list.indexOf(k)), after = ' $.updateProjectionMatrix();';
      add('Camera', r.cam.ortho ? 'Orthographic Camera' : 'Camera', 'camera', [...(r.cam.ortho ? [own('zoom', { min: 0.01 }, undefined, undefined, after)] : [own('fov', { name: 'fieldOfView', label: 'Field of View', min: 1, max: 179, slider: true }, at('fov'), fill, after)]), own('near', { name: 'nearClipPlane', label: 'Near', min: 0.0001 }, at('near'), fill, after), own('far', { name: 'farClipPlane', label: 'Far', min: 0.01 }, at('far'), fill, after)], { also: { projection: () => (r.cam.ortho ? 'orthographic' : 'perspective'), orthographicSize: () => o.top / (o.zoom || 1), clearFlags: () => 'skybox', background: () => rgba(0) } });
    }
    const g = r.g && m.info.get(r.g);
    if (g) {
      const keys = Object.keys(g.params ?? {}), whole = (g.whole ??= m.canResize(g)), gs = src.site(g.site), direct = gs?.name.replace('Buffer', '') === g.type.replace('Buffer', ''), tris = Math.round((g.index ? g.index.a.length : (g.attrs.position?.a.length ?? 0) / 3) / 3);
      const props = !whole ? [] : keys.filter((k) => !/^theta|^phi/.test(k) || Math.abs(g.params[k] - turn(k)) > 1e-6).map((k): LProp => ({ name: k, type: typeof g.params[k] === 'boolean' ? 'boolean' : /segments|detail|^p$|^q$/i.test(k) ? 'int' : 'number', default: 0, min: /segments/i.test(k) ? 1 : 0, path: `geometry.${k}`, read: () => o.geometry.parameters[k], code: () => ({ born: g.site, arg: direct ? keys.indexOf(k) : undefined, fill: keys.map((x) => String(round(o.geometry.parameters[x]))), prop: '', via: '' }) }));
      add('MeshFilter', nicify(g.type.replace(/^Buffer/, '').replace(/BufferGeometry$/, 'Geometry')), 'meshfilter', props, { note: whole ? undefined : `${tris.toLocaleString()} triangles` });
    }
    if (g && r.mt) add('MeshRenderer', r.inst ? 'Instanced Mesh' : nicify(r.t.replace(/^(Mesh|SkinnedMesh)$/, 'MeshRenderer')), 'meshrenderer', r.t.endsWith('Mesh') ? [own('castShadow', { type: 'boolean', label: 'Cast Shadows', read: () => r.cs }), own('receiveShadow', { type: 'boolean', label: 'Receive Shadows', read: () => r.rs })] : [], { note: r.inst ? `${r.inst.count.toLocaleString()} copies drawn at once` : undefined });
    for (const id of [...new Set((r.mt ?? []) as string[])]) { const i = m.info.get(id); if (i) add('Material', this.materialName(id, v), 'material', this.materialProps(o, i, r.mt.indexOf(id), v), { note: this.usedBy(id, v, i) }); }
    return out;
  }
  private usedBy(id: string, v: Shown, i: any): string { const n = v.nodes.filter((x) => x.mt?.includes(id)).length; return n > 1 ? `${i.type}, used by ${n} objects` : i.type; }
  material(id: string): THREE.Material | null { return this.now.mirror.materials.get(id) ?? null; }
  materialName(id: string, v: Shown = this.now): string { const i = v.mirror.info.get(id), s = this.source.site(i?.site), t = s?.target.slice(s.target.lastIndexOf('.') + 1) ?? ''; return i?.name || (t && !GENERIC.test(t) && t !== 'material' && t !== 'mat' ? nicify(t) : nicify(i.type.replace(/^Mesh/, ''))); }

  private materialProps(o: any, i: any, slot: number, v: Shown): LProp[] {
    const many = Array.isArray(o.material), mat = () => (many ? o.material[slot] : o.material), m = v.mirror, w = (i.w ??= {}), cw = (i.cw ??= {}), base = many ? `material.${slot}` : 'material';
    const at = (k: string, d: Partial<LProp>): LProp => ({ name: k, type: 'number', default: 0, path: `${base}.${k}`, read: () => mat()[k], code: () => ({ wrote: w[k], born: i.site, option: k, prop: k }), remember: (x) => { w[k] = x; }, ...d });
    const col = (k: string): LProp => ({ name: k, type: 'color', default: rgba(0xffffff), path: `${base}.${k}`, read: () => rgba(m.hex(mat()[k].toArray())), page: (c) => css(hexRgba(c)), code: () => (i.stray?.includes(k) ? undefined : { wrote: cw[k]?.['*'] ?? w[k], born: i.site, option: k, prop: `${k}.set()`, colour: true }), remember: (x) => { cw[k] = { '*': x }; } });
    if (i.uniforms) return Object.entries<any>(i.uniforms).filter(([, u]) => u.v !== null && ['n', 'c', 'v'].includes(u.t)).map(([k, u]): LProp => {
      const x = i.uw?.[k], val = () => mat().uniforms[k].value, code = (colour = false) => () => ({ wrote: x?.value ?? x?.['*'], born: i.site, option: `uniforms.${k}.value`, prop: '', via: '', colour }), all = { name: k, path: `${base}.uniforms.${k}`, default: 0, section: 'Uniforms' };
      return u.t === 'c' ? { ...all, type: 'color', read: () => rgba(m.hex(val().toArray())), page: (c) => css(hexRgba(c)), code: code(true) } : u.t === 'v' ? { ...all, type: u.v.length === 2 ? 'vector2' : 'vector3', read: () => val().toArray().slice(0, 3) } : { ...all, type: typeof u.v === 'boolean' ? 'boolean' : 'number', read: val, code: code() };
    });
    const has = (k: string) => i[k] !== undefined, unit = { min: 0, max: 1, slider: true }, yes = { type: 'boolean' as const }, more = { ...yes, section: 'Advanced Options' }, out: LProp[] = [];
    for (const [k, d] of [['color', null], ['metalness', unit], ['roughness', unit], ['specular', null], ['shininess', { min: 0 }], ['clearcoat', unit], ['clearcoatRoughness', unit], ['transmission', unit], ['thickness', { min: 0 }], ['ior', { min: 1, max: 2.333, slider: true, label: 'Index of Refraction' }], ['emissive', null], ['emissiveIntensity', { min: 0 }], ['size', { min: 0 }], ['sizeAttenuation', { ...yes, label: 'Smaller With Distance' }], ['opacity', unit], ['transparent', yes], ['side', { type: 'enum', section: 'Advanced Options', label: 'Render Face', options: [{ value: '0', label: 'Front' }, { value: '1', label: 'Back' }, { value: '2', label: 'Both' }], read: () => String(mat().side), page: (x: string) => Number(x), say: (x: string, old: string) => `${/^([\w$]+\.)?\w+Side$/.exec(old)?.[1] ?? this.lib?.ns ?? 'THREE.'}${['FrontSide', 'BackSide', 'DoubleSide'][Number(x)]}` }], ['flatShading', more], ['wireframe', more], ['depthWrite', more]] as [string, Partial<LProp> | null][]) if (has(k)) out.push(d ? at(k, d) : col(k));
    return out;
  }

  /** Background, fog and exposure, for the Lighting window. */
  settings(): GComp | null {
    const m = this.now.mirror, i = this.now.info?.scene, view = this.now.info?.view, s: any = m.scene;
    if (!i) return null;
    const props: LProp[] = [], vw = (view.w ??= {});
    if (i.background?.c) props.push({ name: 'background', type: 'color', default: 0, section: 'Environment', path: 'background', read: () => rgba(m.hex(s.background.toArray())), page: (c) => css(hexRgba(c)), code: () => ({ wrote: i.background.w?.['*'], born: i.background.site, arg: 0, prop: '', via: '', colour: true }) });
    else if (!i.background) props.push({ name: 'clearColor', label: 'Background', type: 'color', default: 0, section: 'Environment', path: 'clearColor', read: () => rgba(m.hex(m.view.clear)), page: (c) => css(hexRgba(c)), code: () => ({ wrote: vw.clearColor, prop: 'clearColor', colour: true }) });
    if (i.fog) {
      const f = i.fog, F = (k: string, arg: number): LProp => ({ name: k, label: k === 'density' ? 'Density' : `Fog ${nicify(k)}`, type: 'number', default: 0, min: 0, section: 'Fog', path: `fog.${k}`, read: () => s.fog[k], code: () => ({ wrote: f.w?.[k], born: f.site, arg, prop: k }), remember: (x) => { (f.w ??= {})[k] = x; } });
      props.push({ name: 'fogColor', type: 'color', default: 0, section: 'Fog', path: 'fog.color', read: () => rgba(m.hex(s.fog.color.toArray())), page: (c) => css(hexRgba(c)), code: () => ({ wrote: f.cw?.['*'], born: f.site, arg: 0, prop: 'color.set()', colour: true }), remember: (x) => { f.cw = { '*': x }; } }, ...(f.density !== undefined ? [F('density', 1)] : [F('near', 1), F('far', 2)]));
    }
    if (view.tone) props.push({ name: 'toneMappingExposure', label: 'Exposure', type: 'number', default: 1, min: 0, section: 'Camera', path: 'toneMappingExposure', read: () => m.view.exposure, code: () => ({ wrote: vw.toneMappingExposure, prop: 'toneMappingExposure' }) });
    return { id: 'scene|settings', type: 'Scene', label: 'Environment', icon: 'sun', props, def: null, enabled: true, hasEnabled: false, isScript: false, get: (p) => props.find((x) => x.name === p)?.read(), isSet: () => true, isOverride: (p) => { const x = props.find((q) => q.name === p)!; return x.path in (this.doc.objects?.[this.homeOf(x.path)] ?? {}); } };
  }
  private homeOf(path: string): string { return /^(clearColor|toneMappingExposure)$/.test(path) ? 'renderer' : 'scene'; }

  /** What the code does with this object that the Inspector's fields can't say. */
  notes(id: string): { text: string; at?: { path: string; from: number; to: number } }[] {
    const n = this.now.byId.get(id), out: { text: string; at?: { path: string; from: number; to: number } }[] = [];
    if (!n || this.playing) return out;
    const tell = (label: string, r?: Ref) => { const s = this.source.driven(r); if (s) out.push({ text: `${label} is set by the code every frame.`, at: { path: s.path, from: s.start, to: s.end } }); };
    for (const k of ['position', 'rotation', 'scale'] as Kind[]) { const w: Writes = n.raw.w[k]; if (!w) continue; if (this.source.driven(w['*'])) tell(nicify(k), w['*']); else for (const a of ['x', 'y', 'z']) tell(`${nicify(k)} ${a.toUpperCase()}`, w[a]); }
    for (const [k, r] of Object.entries<Ref>(n.raw.w.self ?? {})) tell(nicify(k), r);
    if (n.raw.controls) out.push({ text: 'The page keeps this camera pointed at one spot (OrbitControls). Rotating it here moves that spot.' });
    return out;
  }
  /** Changes to this object that are kept in the page's saved-edits block. */
  savedList(id: string): string[] { const n = this.edit.byId.get(id), d = n && this.saved(n); return d ? Object.keys(d).filter((k) => k !== 'at').map((k) => nicify(k.replace(/^material\.(uniforms\.)?|^geometry\./, ''))) : []; }

  // ---------------------------------------------------------------- code and scene, side by side

  private pos(s: Site): { from: number; to: number; path: string } { return { from: s.start, to: s.end, path: s.path }; }
  sourceOf(id: string): { from: number; to: number; path: string } | null {
    const [nid, part] = id.split('|'), n = this.now.byId.get(nid), src = this.source;
    if (!n) return null;
    if (part?.startsWith('Material')) { const s = src.site(this.edit.mirror.info.get(n.raw.mt?.[Number(part.slice(8)) || 0])?.site); if (s) return this.pos(s); }
    if (part === 'MeshFilter') { const s = src.site(this.edit.mirror.info.get(n.raw.g)?.site); if (s) return this.pos(s); }
    const r: Ref | undefined = (this.edit.byId.get(nid) ?? n).raw.site, s = src.site(r);
    if (!s) { const up = n.parent; return up ? this.sourceOf(up.id) : null; }
    // Objects from a helper: the call that made this one says more than the line inside the helper.
    if (!src.once(s) && (!n.parent || (n as LNode).made !== n.parent.made)) for (const [k] of [...r![2]].reverse()) { const c = src.tracks.sites[k]; if (c && src.once(c)) return this.pos(c); }
    return this.pos(s);
  }
  nodeAt(path: string, offset: number): { node: string; comp?: string } | null {
    if (!this.index) {
      this.index = new Map();
      const put = (r: Ref | undefined, id: string) => { if (!r) return; for (const k of [r[0], ...r[2].map((x) => x[0])]) { const l = this.index!.get(k); if (!l) this.index!.set(k, [id]); else if (!l.includes(id)) l.push(id); } };
      for (const n of this.edit.byId.values()) { put(n.raw.site, n.id); for (const k of ['position', 'rotation', 'scale', 'self']) for (const r of Object.values<Ref>(n.raw.w[k] ?? {})) put(r, n.id); for (const m of n.raw.mt ?? []) put(this.edit.mirror.info.get(m)?.site, n.id); if (n.raw.g) put(this.edit.mirror.info.get(n.raw.g)?.site, n.id); }
    }
    let best: Site | null = null;
    for (const s of this.source.tracks.sites) if (s.path === path && s.start <= offset && s.end >= offset && this.index.has(s.id) && (!best || s.end - s.start < best.end - best.start || (s.end - s.start === best.end - best.start && s.to - s.from < best.to - best.from))) best = s;
    const ids = best && this.index.get(best.id);
    return ids?.length ? { node: ids[0] } : null;
  }

  // ---------------------------------------------------------------- saved edits, for what the code can't hold

  private entry(raw: any): Record<string, any> | undefined { return this.doc.objects?.[raw.dk ?? raw.k]; }
  saved(n: { raw: any }): Record<string, any> | undefined { return this.entry(n.raw); }
  private block(): { json: HtmlTag; from: number; to: number } | null {
    const t = this.ed.project.mainText;
    if (!t.includes('ae-edits')) return null;
    const html = parseHtml(t), json = html.scripts.find((s) => getAttr(s, 'id') === 'ae-edits');
    if (!json) return null;
    const run = html.scripts.find((s) => getAttr(s, 'id') === 'ae-apply'), note = /<!--[^>]*Agentic Engine[^>]*-->\s*$/.exec(t.slice(0, json.start)), to = Math.max(json.end, run?.end ?? 0);
    return { json, from: note ? note.index : json.start, to: t[to] === '\n' ? to + 1 : to };
  }
  private readDoc(): EditDoc { const b = this.block(); if (!b) return {}; try { return JSON.parse(this.ed.project.mainText.slice(b.json.textStart, b.json.textEnd)); } catch { return {}; } }
  private docEdit(): TextEdit[] {
    const t = this.ed.project.mainText, b = this.block(), objects = Object.entries(this.doc.objects ?? {}).filter(([, v]) => Object.keys(v).some((k) => k !== 'at')), added = this.doc.added ?? [];
    if (!objects.length && !added.length) return b ? [{ from: b.from, to: b.to, insert: '' }] : [];
    const parts = [objects.length ? `  "objects": {\n${objects.map(([k, v]) => `    ${JSON.stringify(k)}: ${line(v)}`).join(',\n')}\n  }` : '', added.length ? `  "added": [\n${added.map((a) => `    ${line(a)}`).join(',\n')}\n  ]` : ''].filter(Boolean), json = `\n{\n${parts.join(',\n')}\n}\n`;
    if (b) return [{ from: b.json.textStart, to: b.json.textEnd, insert: json.replace(/</g, '\\u003c') }];
    const html = parseHtml(t), at = html.head ? html.head.openEnd : html.html ? html.html.openEnd : /^\s*<!doctype[^>]*>/i.exec(t)?.[0].length ?? 0;
    return [{ from: at, to: at, insert: `\n<!-- Edits made in Agentic Engine that no single line of this page's code decides. Keys are places in the scene. -->\n<script type="application/json" id="ae-edits">${json.replace(/</g, '\\u003c')}</script>\n<script id="ae-apply">${this.applier}</script>\n` }];
  }
  /** Keys follow their objects when the code has gained or lost objects since the edit was saved. */
  private heal(): void { const move = this.edit.nodes.filter((n) => n.dk && n.dk !== n.k); if (!move.length || !this.doc.objects) return; const old = this.doc.objects, next: Record<string, any> = {}, gone = new Set(move.map((n) => n.dk)); for (const k in old) if (!gone.has(k)) next[k] = old[k]; for (const n of move) { if (old[n.dk]) next[n.k] = old[n.dk]; delete n.dk; } this.doc.objects = next; }
  private save(n: { raw: any }, path: string, v: any): void {
    this.heal();
    const a = this.doc.added?.find((x) => x.id === n.raw.k);
    if (a && (path === 'position' || path === 'rotation' || path === 'scale' || path === 'name')) { (a as any)[path] = v; return; }
    const o = ((this.doc.objects ??= {})[n.raw.k] ??= n.raw.at ? { at: n.raw.at.map((x: number) => round(x, 3)) } : {});
    o[path] = v;
  }

  // ---------------------------------------------------------------- history

  state(): State { return { gen: this.gen, vals: new Map(this.vals), doc: structuredClone(this.doc) }; }
  /** Undo and redo show at once; the page is then read again in the background, to be sure. */
  restore(s: State | undefined): void {
    if (!s) return;
    if (s.gen !== this.gen) this.busy = 'The page is reloading. Try again in a moment.';
    else {
      const list: any[] = [];
      for (const k of new Set([...this.vals.keys(), ...s.vals.keys()])) {
        const cur = this.vals.get(k), next = s.vals.get(k) ?? { v: this.orig.get(k), own: cur!.own };
        if (cur && JSON.stringify(cur.v) === JSON.stringify(next.v)) continue;
        const [key, path] = k.split('\n'), n = this.edit.byId.get(key) ?? this.edit.nodes.filter((x) => x.k === key).map((raw) => ({ raw }) as LNode)[0];
        const set = this.whole(n, path, next.v);
        list.push({ k: key, set, own: next.own });
        for (const q in set) this.show(key, q, set[q], next.own);
        if (n) this.keep(n, path, next.v);
      }
      if (list.length) runtime.send({ c: 'edit', list });
      const now = new Set((this.doc.added ?? []).map((a) => a.id)), then = new Set((s.doc.added ?? []).map((a) => a.id));
      for (const id of now) if (!then.has(id)) runtime.send({ c: 'unclone', id });
      for (const a of s.doc.added ?? []) if (!now.has(a.id)) runtime.send({ c: 'clone', a, edits: this.editsFor(a.id, s.doc) });
    }
    this.gen = s.gen; this.vals = new Map(s.vals); this.doc = structuredClone(s.doc);
    this.rebuild();
  }
  private editsFor(id: string, d: EditDoc): any[] { return Object.entries(d.objects ?? {}).filter(([k]) => k === id || k.startsWith(id + '.')).map(([k, v]) => ({ k, set: Object.fromEntries(Object.entries(v).filter(([p]) => p !== 'at')) })); }

  private changed(c: Change): void {
    this.source.tracks.shift(c.path, c.edits); this.pending?.shift(c.path, c.edits);
    this.index = null;
    if (c.source === 'live') return;
    this.stale = true;
    if (c.source === 'undo' || c.source === 'redo') return;
    // Typed, or changed on disk: what is on screen may not match the code until the page has run again.
    this.gen++; this.vals.clear(); this.orig.clear(); this.doc = this.readDoc();
    this.busy = 'The page is reloading with your change. Try again in a moment.';
  }

  // ---------------------------------------------------------------- changing things

  private show(key: string, path: string, v: any, own: boolean): void { const m = this.now.mirror, o = key === 'scene' ? m.scene : m.objects.get(key); if (key === 'renderer') { if (path === 'clearColor') m.view.clear = [...m.raw(parseInt(v.slice(1), 16)), m.view.clear[3]]; else m.view.exposure = v; if (path === 'clearColor' && !this.now.info.scene.background) m.scene.background = new THREE.Color().fromArray(m.view.clear); } else if (o) m.set(o, path, v, own); }
  /** Keeps what is known about an object in step with an edit. */
  private keep(n: { raw: any; name?: string }, path: string, v: any): void { const r = n.raw; if (path === 'visible') r.v = v; else if (path === 'castShadow') r.cs = v; else if (path === 'receiveShadow') r.rs = v; else if (path === 'name') { r.n = v; if (n.name !== undefined) n.name = v; } else if (path === 'target' && r.light) r.light.target = v; else if (path === 'look') r.look = v; }
  /** A camera that the code points at something keeps pointing at it as it moves. */
  private whole(n: { raw: any } | undefined, path: string, v: any): Record<string, any> { return path === 'position' && n?.raw.look && !this.playing ? { position: v, look: n.raw.look } : { [path]: v }; }
  /** Shows a value in the Scene view and in the running page. */
  private apply(n: { raw: any; name?: string }, path: string, v: any, before: any, own = false): void {
    const key = n.raw.k, k = `${key}\n${path}`, set = this.whole(n, path, v);
    for (const q in set) this.show(key, q, set[q], own);
    this.keep(n, path, v);
    const e = { k: key, set, own };
    runtime.send({ c: 'edit', list: [e] });
    if (this.playing) return;
    if (!this.orig.has(k)) this.orig.set(k, before);
    this.vals.set(k, { v, own });
    if (this.pending) this.since.push(e);
  }

  /** Runs one change: edits the code where it can, the saved-edits block where it can't. */
  private change(label: string, merge: string | undefined, fn: (b: Batch) => void): void {
    if (this.playing) { fn(new Batch()); this.ed.emit('selection'); this.ed.emit('view'); return; }
    const p = this.ed.project, before = JSON.stringify(this.doc);
    p.group(label, () => {
      const b = new Batch();
      fn(b);
      if (!b.empty && this.pending) this.inserted = true;
      b.commit((path, edits) => p.edit(path, edits, { label, source: 'live' }));
      if (JSON.stringify(this.doc) !== before) { const e = this.docEdit(); if (e.length) p.edit(p.main, e, { label, source: 'live' }); }
    }, merge ?? null);
    this.ed.emit('scene');
  }
  private told = new Set<string>();
  /** Says, once, why a change didn't take. */
  private tell(what: string, s: Site): void { const k = what + s.id, line = lineCol(this.ed.project.text(s.path), s.from).line; if (this.told.has(k)) return; this.told.add(k); setTimeout(() => this.told.delete(k), 4000); this.ed.notify(`${what} is set by the code every frame, at line ${line}. Change it there.`, 'warn'); }

  private vecOf(o: THREE.Object3D, k: Kind): number[] { const v: any = o[k]; return k === 'rotation' ? [v.x / RAD, v.y / RAD, v.z / RAD] : [v.x, v.y, v.z]; }
  transformOf(id: string): { position: number[]; rotation: number[]; scale: number[] } { const o = this.object3D(id); return o ? { position: this.vecOf(o, 'position').map((x) => round(x, 5)), rotation: this.vecOf(o, 'rotation').map((x) => round(x, 4)), scale: this.vecOf(o, 'scale').map((x) => round(x, 5)) } : { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }; }

  setTransforms(list: TransformEdit[], o: { merge?: string; label?: string } = {}): void {
    this.change(o.label ?? 'Move', o.merge, (b) => { for (const t of list) { const n = this.now.byId.get(t.id); if (n) for (const k of ['position', 'rotation', 'scale'] as Kind[]) if (t[k]) this.place(b, n, k, t[k]!); } });
  }
  private place(b: Batch, n: LNode, k: Kind, to: number[]): void {
    const o: any = this.object3D(n.id), r = n.raw, now = this.vecOf(o, k), src = this.source;
    if (k === 'rotation' && (r.light?.target || r.controls)) { this.aimAt(b, n, o, to); return; }
    const w: Writes = r.w[k], held = (['x', 'y', 'z'] as const).map((a) => src.driven(w?.[a] ?? w?.['*'])), next = to.map((v, i) => (held[i] && !this.playing ? now[i] : round(v, 4)));
    held.forEach((s, i) => { if (s && !this.playing && Math.abs(to[i] - now[i]) > 1e-4) this.tell(`${nicify(k)} ${'XYZ'[i]}`, s); });
    if (next.every((v, i) => Math.abs(v - now[i]) < 1e-7)) return;
    const page = k === 'rotation' ? next.map((v) => v * RAD) : next, old = k === 'rotation' ? now.map((v) => v * RAD) : now;
    if (!this.playing) {
      // Code we don't follow changed it after the lines we know of, so only the saved edits come late enough.
      const kept = this.saved(n)?.[k] !== undefined || isAdded(r.k) || !r.auto || r.stray?.includes(k);
      const out = kept ? null : src.vec(b, { w, born: r.site, got: r.got, called: n.name, member: '.' + k, now, next, scale: k === 'scale', value: (v) => (k === 'rotation' ? v * RAD : v), text: (v, x) => (k === 'rotation' ? radians(v, x) : fmt(v, 3)) });
      if (out && 'ok' in out) { if (out.writes) { r.w[k] = out.writes; if (k === 'rotation') delete r.look; } } else this.save(n, k, page.map((v) => round(v)));
    }
    this.apply(n, k, page, old);
  }
  /** Lights and orbiting cameras are turned by moving what they point at. */
  private aimAt(b: Batch, n: LNode, o: any, deg: number[]): void {
    const r = n.raw, from: number[] = r.controls ? r.look : r.light.target, turned = o.clone(false) as THREE.Object3D, at = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld), far = Math.max(1, at.distanceTo(new THREE.Vector3().fromArray(from)));
    turned.rotation.set(deg[0] * RAD, deg[1] * RAD, deg[2] * RAD, o.rotation.order);
    const to = at.addScaledVector(new THREE.Vector3(0, 0, -1).applyQuaternion(o.parent ? o.parent.getWorldQuaternion(new THREE.Quaternion()).multiply(turned.quaternion) : turned.quaternion), far).toArray().map((v) => round(v, 3));
    if (to.every((v, i) => Math.abs(v - from[i]) < 1e-4)) return;
    if (this.playing) { this.apply(n, r.controls ? 'look' : 'target', to, from); return; }
    const w: Writes = r.controls ? r.controls.w : r.light.tw, born: Ref | undefined = r.controls ? r.controls.site : r.site;
    const out = this.saved(n)?.target !== undefined || isAdded(r.k) ? null : this.source.vec(b, { w, born, got: r.controls ? undefined : r.got, called: n.name, member: r.controls ? '.target' : '.target.position', now: from, next: to, value: (v) => v, text: (v) => fmt(v, 3), after: r.controls ? undefined : ' $.target.updateMatrixWorld();' });
    if (out && 'ok' in out) { if (out.writes) { if (r.controls) r.controls.w = out.writes; else r.light.tw = out.writes; } } else if (r.controls) { this.ed.notify("The page's camera controls decide where this camera looks.", 'warn'); return; } else this.save(n, 'target', to);
    this.apply(n, r.controls ? 'look' : 'target', to, from);
  }

  /** Writes one field. */
  private put(b: Batch, n: { raw: any; name?: string }, p: LProp, value: any, all: LNode[] = []): void {
    const page = p.page ?? ((v: any) => v), v = page(value), now = page(p.read());
    if (JSON.stringify(v) === JSON.stringify(now)) return;
    let own = false;
    if (!this.playing) {
      const c = p.code?.(), kept = p.path in (this.entry(n.raw) ?? {}) || (isAdded(String(n.raw.k).split('.')[0]) && !p.path.startsWith('material'));
      const text = (old: string) => (p.say ? p.say(value, old) : c?.colour ? colourText(parseInt(v.slice(1), 16), old) : typeof v === 'number' ? fmt(v, 3) : JSON.stringify(v));
      const out = kept || !c ? null : this.source.prop(b, { prop: p.name, ...c, now: c.colour ? parseInt(now.slice(1), 16) : now, value: c.colour ? parseInt(v.slice(1), 16) : v, text } as PropWrite);
      if (out && 'driven' in out) { this.tell(p.label ?? nicify(p.name), out.driven); return; }
      if (out && 'ok' in out) { if (out.ref) p.remember?.(out.ref); for (const x of all) if (x !== n) this.apply(x, p.path, v, now); } else { own = p.path.startsWith('material'); this.save(n, p.path, Array.isArray(v) ? v.map((x) => round(x)) : typeof v === 'number' ? round(v) : v); }
    }
    this.apply(n, p.path, v, now, own);
  }
  setProp(targets: PropTarget[], prop: string, value: any, o: { merge?: string; label?: string } = {}): void {
    this.change(o.label ?? 'Set ' + nicify(prop), o.merge, (b) => {
      for (const t of targets) {
        if (t.node === 'scene') { const p = this.settings()?.props.find((x) => x.name === prop) as LProp | undefined; if (p) this.put(b, { raw: { k: this.homeOf(p.path) } }, p, value); continue; }
        const n = this.now.byId.get(t.node), c = n?.comps.find((x) => x.id === t.comp), p = c?.props.find((x) => x.name === prop) as LProp | undefined;
        if (!n || !p) continue;
        this.put(b, n, p, value, p.path.startsWith('geometry') ? [...this.now.byId.values()].filter((x) => x.raw.g === n.raw.g) : []);
        // See-through needs both.
        if (prop === 'opacity' && value < 1) { const q = c!.props.find((x) => x.name === 'transparent') as LProp; if (q && !q.read()) this.put(b, n, q, true); }
      }
    });
  }
  setNode(ids: string[], attrs: Record<string, string | null>, label = 'Change'): void {
    this.change(label, undefined, (b) => {
      for (const id of ids) {
        const n = this.now.byId.get(id);
        if (!n) continue;
        const self = (n.raw.w.self ??= {}), field = (k: string, read: () => any): LProp => ({ name: k, type: 'string', default: '', path: k, read, code: () => ({ wrote: self[k], born: n.raw.site, got: n.raw.got, called: n.name, prop: k }), remember: (r) => { self[k] = r; } });
        if (attrs.name) this.put(b, n, field('name', () => n.raw.n), attrs.name);
        if ('active' in attrs) this.put(b, n, { ...field('visible', () => n.raw.v), type: 'boolean' }, attrs.active !== 'false');
      }
    });
    this.ed.applyHidden();
  }

  private top(ids: string[]): LNode[] { const set = new Set(ids); return ids.map((id) => this.edit.byId.get(id)).filter((n): n is LNode => { for (let p = n?.parent; p; p = p.parent) if (set.has(p.id)) return false; return !!n; }); }
  /** The object stays in the page, out of sight, because its code may still talk to it. */
  remove(ids: string[]): void {
    const list = this.top(ids).filter((n) => { if (n.raw.cam?.main) { this.ed.notify('The page draws through this camera, so it has to stay.', 'warn'); return false; } return true; });
    if (!list.length) return;
    this.change('Delete', undefined, () => { for (const n of list) if (isAdded(n.id)) { this.doc.added = this.doc.added!.filter((a) => a.id !== n.id); for (const k of Object.keys(this.doc.objects ?? {})) if (k === n.id || k.startsWith(n.id + '.')) delete this.doc.objects![k]; runtime.send({ c: 'unclone', id: n.id }); this.edit.nodes = this.edit.nodes.filter((r) => !under(r.k, n.id)); } else { this.save(n, 'removed', true); this.apply(n, 'removed', true, false); } });
    this.rebuild();
    this.ed.emit('scene');
  }
  duplicate(ids: string[]): string[] {
    const made: string[] = [];
    this.change('Duplicate', undefined, () => {
      this.heal();
      for (const n of this.top(ids)) {
        if (n.raw.cam || n.raw.light?.target) { this.ed.notify('Lights and cameras in this page have to be copied in its code.', 'warn'); continue; }
        const used = new Set([...(this.doc.added ?? []).map((a) => a.id), ...Object.keys(this.doc.objects ?? {}).map((k) => k.split('.')[0])]);
        let i = 1; while (used.has('a' + i)) i++;
        const base = n.name.replace(/ \(\d+\)$/, ''), names = new Set((n.parent ? n.parent.children : this.edit.roots).map((x) => x.name)); let c = 1; while (names.has(`${base} (${c})`)) c++;
        const t = this.object3D(n.id)!, a: Added = { id: 'a' + i, of: n.id, name: `${base} (${c})`, position: t.position.toArray().map((x) => round(x)) };
        (this.doc.added ??= []).push(a);
        runtime.send({ c: 'clone', a });
        made.push(a.id);
      }
    });
    return made;
  }

  // ---------------------------------------------------------------- new objects

  /** What the page calls three.js, or null when new code can't be written for it. */
  private get lib(): { ns: string; scene: Site } | null { const s = this.source.site(this.edit.info?.scene.site); const m = s && /^new\s+((?:[\w$]+\.)*)Scene\b/.exec(this.ed.project.text(s.path).slice(s.from, s.to)); return s && m && m[1] && s.target && s.canInsert && this.source.once(s) ? { ns: m[1], scene: s } : null; }
  /** Adds a shape or light by writing the code for it into the page. */
  create(what: string, at: number[]): void {
    const l = this.lib;
    if (!l) { this.ed.notify("The editor can't tell where this page builds its scene, so new objects have to be added in its code.", 'warn'); return; }
    const T = l.ns, S = CREATE[what], p = this.ed.project, text = p.text(l.scene.path), base = S.name.charAt(0).toLowerCase() + S.name.slice(1).replace(/ (\w)/g, (_, c) => c.toUpperCase());
    let name = base; for (let i = 2; new RegExp(`\\b${name}\\b`).test(text); i++) name = base + i;
    // After the last thing the code adds to the scene, so everything already there keeps its place.
    const adds = this.source.tracks.sites.filter((s) => s.kind === 'add' && s.path === l.scene.path && s.fn === l.scene.fn && s.target === l.scene.target && s.canInsert), after = adds.reduce((a, s) => (s.end > a.end ? s : a), l.scene);
    const shadow = this.edit.mirror.view.shadows, y = at[1] + (S.lift ?? 0), nl = `\n${after.indent}`, pos = [at[0], y, at[2]].map((v) => fmt(v, 2)).join(', ');
    const code = [`const ${name} = ${S.code(T)};`, `${name}.position.set(${pos});`, S.turn ? `${name}.rotation.x = -Math.PI / 2;` : '', shadow && S.solid ? `${name}.castShadow = ${name}.receiveShadow = true;` : '', shadow && S.sun ? `${name}.castShadow = true;` : '', `${l.scene.target}.add(${name});`].filter(Boolean).join(nl);
    const rest = /^[^\n]*/.exec(text.slice(after.end))![0], end = after.end + (/^\s*\/\//.test(rest) ? rest.trimEnd().length : 0);
    p.edit(l.scene.path, [{ from: end, to: end, insert: `\n${nl}${code}` }], { label: `Create ${S.name}`, source: 'live' });
    this.select = { path: l.scene.path, at: end + 2 + nl.length + 6 };
    this.stale = true; this.busy = 'The page is reloading with the new object. Try again in a moment.';
    this.ed.emit('files');
  }

  // ---------------------------------------------------------------- the Project window

  /** Materials, pictures and object-making functions found in the page. */
  projectItems(): any[] {
    const v = this.edit, out: any[] = [], users = (f: (r: any) => boolean) => () => this.ed.select([...v.byId.values()].filter((n) => f(n.raw)).map((n) => n.id)), go = (s: Site | null) => () => { if (s) this.ed.emit('reveal', { path: s.path, from: s.start, to: s.end, focus: true }); }, seen = new Set<string>();
    const once = (n: string) => { let x = n, i = 1; while (seen.has(x)) x = `${n} ${++i}`; seen.add(x); return x; };
    for (const id of v.mirror.materials.keys()) if (v.nodes.some((n) => n.mt?.includes(id))) { const i = v.mirror.info.get(id); out.push({ key: 'm:' + id, name: once(this.materialName(id, v)), kind: 'asset', icon: 'material', dir: 'Materials', thumb: 'liveMaterial', of: id, pick: users((r) => r.mt?.includes(id)), open: go(this.source.site(i.site)) }); }
    const fns = new Set([...v.byId.values()].filter((n) => n.prefab?.isRoot).map((n) => n.prefab!.name));
    for (const f of fns) { const n = v.byId.get(this.instancesOf(f)[0])!; out.push({ key: 'p:' + f, name: f, kind: 'asset', icon: 'prefab', dir: 'Prefabs', thumb: 'liveObject', of: n.id, pick: () => this.ed.select(this.instancesOf(f)), open: go(this.source.site(n.raw.site)) }); }
    return out;
  }
}

const under = (k: string, root: string) => k === root || k.startsWith(root + '.');
/** Full circles are the default, and not worth a row in the Inspector. */
const turn = (k: string) => (k === 'thetaLength' || k === 'phiLength' ? Math.PI * 2 : 0);
/** JSON on one line, with room to read it. */
const line = (v: any): string => (Array.isArray(v) ? `[${v.map(line).join(', ')}]` : v && typeof v === 'object' ? `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${line(x)}`).join(', ')} }` : typeof v === 'number' ? String(round(v)) : JSON.stringify(v));

interface New { name: string; code(T: string): string; lift?: number; solid?: boolean; sun?: boolean; /** Lies flat. */ turn?: boolean }
const shape = (name: string, g: string, lift = 0.5): New => ({ name, lift, solid: true, code: (T) => `new ${T}Mesh(new ${T}${g}, new ${T}MeshStandardMaterial({ color: 0xcccccc }))` });
/** What the GameObject menu can add to a three.js page. */
export const CREATE: Record<string, New> = {
  cube: shape('Cube', 'BoxGeometry(1, 1, 1)'), sphere: shape('Sphere', 'SphereGeometry(0.5, 32, 16)'), capsule: shape('Capsule', 'CapsuleGeometry(0.5, 1, 8, 24)', 1), cylinder: shape('Cylinder', 'CylinderGeometry(0.5, 0.5, 2, 32)', 1), cone: shape('Cone', 'ConeGeometry(0.5, 1, 32)'), torus: shape('Torus', 'TorusGeometry(0.4, 0.15, 16, 48)'),
  plane: { name: 'Plane', solid: true, turn: true, code: (T) => `new ${T}Mesh(new ${T}PlaneGeometry(10, 10), new ${T}MeshStandardMaterial({ color: 0xcccccc }))` },
  empty: { name: 'Empty', code: (T) => `new ${T}Group()` },
  directional: { name: 'Directional Light', lift: 4, sun: true, code: (T) => `new ${T}DirectionalLight(0xfff4d6, 2)` }, point: { name: 'Point Light', lift: 2, code: (T) => `new ${T}PointLight(0xffffff, 10, 10)` }, spot: { name: 'Spotlight', lift: 4, sun: true, code: (T) => `new ${T}SpotLight(0xffffff, 40, 12, Math.PI / 6, 0.3)` }, hemisphere: { name: 'Hemisphere Light', lift: 3, code: (T) => `new ${T}HemisphereLight(0xbfd6ff, 0x6b5a45, 1)` },
};
