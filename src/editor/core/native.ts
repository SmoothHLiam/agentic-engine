import * as THREE from 'three';
import '../../runtime/components/render.ts';
import '../../runtime/components/effects.ts';
import '../../runtime/components/animation.ts';
import '../../runtime/components/orbit.ts';
import '../../runtime/physics.ts';
import '../../runtime/audio.ts';
import { World } from '../../runtime/world.ts';
import type { GameObject } from '../../runtime/gameobject.ts';
import {
  encodeAttr, getAttr, indentUnit, insertChildEdit, mapOffset, nodeText, parseHtml, parseMarkup, reindent, removeNodeEdit, setAttrEdit, sortEdits, walk,
  type Diagnostic, type HtmlDoc, type MNode, type TextEdit,
} from '../../shared/markup.ts';
import { prefabRoot, readScene, resolveObject, walkNodes, type RComp, type RNode, type SceneDoc } from '../../shared/resolve.ts';
import { ASSETS, SETTINGS, assetDef, componentDef, isComponentTag, shapeDef } from '../../shared/schema.ts';
import { fmt, formatValue, parseValue, sameValue, nicify, type AssetKind, type PropDef } from '../../shared/values.ts';
import { Emitter } from './events.ts';
import type { Backend, Caps, GComp, GNode, PropTarget, TransformEdit } from './backend.ts';
import type { Project } from './project.ts';
import { indexScripts, type ScriptError, type ScriptInfo } from '../../shared/scripts.ts';

export interface AssetRef { kind: AssetKind; name: string }
interface Block { name: string; from: number; to: number; roots: MNode[]; doc: SceneDoc; diagnostics: Diagnostic[] }

let nextId = 1;
const newId = () => 'n' + nextId++;
const nums = (v: number[], d = 3) => v.map((n) => fmt(n, d)).join(' ');
const VEC: Record<string, number[]> = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };

/** What belongs to a copy itself and is never applied to its prefab. */
const OWN = ['prefab', 'name', 'id', 'position', 'rotation'];

export class NativeBackend implements Backend {
  readonly kind = 'native' as const;
  readonly caps: Caps = { create: true, components: true, prefabs: true, reparent: true, assets: true, environment: true };
  readonly world = new World({ editor: true });
  readonly events = new Emitter<{ change: void; assets: void; stage: void }>();
  roots: GNode[] = [];
  readonly byId = new Map<string, GNode>();
  sceneName = '';
  blocked: string | null = null;
  blocks: Block[] = [];
  active = 0;
  /** Name of the prefab being edited on its own, or null. */
  stage: string | null = null;
  html: HtmlDoc | null = null;
  resolved: RNode[] = [];
  scripts = new Map<string, ScriptInfo>();
  scriptErrors: ScriptError[] = [];
  private rById = new Map<string, RNode>();
  private ids = new Map<number, string>();
  private idOf = new Map<MNode, string>();
  private adopt: { old: MNode; at: number }[] = [];
  private pending: { ids: Map<number, string>; active: number; stage: string | null } | null = null;
  private off: () => void;

  constructor(readonly project: Project) {
    this.world.assets.resolveUrl = project.resolve;
    this.off = project.on('change', (c) => { if (c.path === project.main) this.refresh(c.edits, c.source); else if (/\.m?js$/.test(c.path)) { this.reindex(); this.rebuildNodes(); this.events.emit('change'); } });
    this.refresh(null, 'load');
  }
  dispose(): void { this.off(); this.world.clear(); this.world.assets.dispose(); this.world.sky.dispose(); }

  get scene(): THREE.Scene { return this.world.scene; }
  private get text(): string { return this.project.mainText; }
  private get block(): Block | undefined { return this.blocks[this.active]; }
  get diagnostics(): Diagnostic[] { return this.blocks.flatMap((b) => b.diagnostics); }

  state() { return { ids: new Map(this.ids), active: this.active, stage: this.stage }; }
  restore(s: any): void { if (s) this.pending = s; }

  // ---------------------------------------------------------------- reading the file

  private reindex(): void { const r = indexScripts(this.project.files.values(), this.project.main); this.scripts = r.scripts; this.scriptErrors = r.errors; }

  private refresh(edits: TextEdit[] | null, source: string): void {
    const text = this.text;
    if (this.pending) { this.ids = new Map(this.pending.ids); this.active = this.pending.active; this.stage = this.pending.stage; this.pending = null; } else if (edits) {
      const sorted = sortEdits(edits), next = new Map<number, string>();
      for (const [o, id] of this.ids) { const n = mapOffset(sorted, o); if (n >= 0) next.set(n, id); }
      this.ids = next;
    }
    this.html = parseHtml(text);
    const blocks: Block[] = this.html.scenes.map((t, i) => {
      const { roots, diagnostics } = parseMarkup(text, t.textStart, t.textEnd), doc = readScene(roots);
      return { name: (doc.scene && getAttr(doc.scene, 'name')) || `Scene ${i + 1}`, from: t.textStart, to: t.textEnd, roots, doc, diagnostics };
    });
    const typed = source === 'code' || source === 'disk';
    const bad = blocks[Math.min(this.active, blocks.length - 1)]?.diagnostics.find((d) => d.severity === 'error');
    if (!blocks.length || (bad && typed)) {
      // Half-typed code. Keep showing the last good scene until it parses again.
      this.blocked = blocks.length ? `The scene markup has an error: ${bad!.message}` : 'This page no longer has a scene. Add a <script type="text/ae-scene"> block.';
      if (this.blocks.length) { this.adopt = []; this.staleDiagnostics = blocks.flatMap((b) => b.diagnostics); this.reindex(); this.events.emit('change'); return; }
    } else this.blocked = null;
    this.staleDiagnostics = null;
    this.blocks = blocks;
    this.active = Math.max(0, Math.min(this.active, blocks.length - 1));

    // Give every element an id that survives edits elsewhere in the file.
    const idOf = new Map<MNode, string>(), ids = new Map<number, string>(), used = new Set<string>();
    const byStart = new Map<number, MNode>();
    for (const b of blocks) for (const r of b.roots) walk(r, (n) => byStart.set(n.start, n));
    const claim = (n: MNode, id: string) => { if (used.has(id) || idOf.has(n)) return; used.add(id); idOf.set(n, id); };
    for (const { old, at } of this.adopt) {
      const now = byStart.get(at);
      const pair = (a: MNode | undefined, b: MNode | undefined) => { if (!a || !b || a.tag !== b.tag) return; const id = this.idOf.get(a); if (id) claim(b, id); a.children.forEach((c, i) => pair(c, b.children[i])); };
      pair(old, now);
    }
    this.adopt = [];
    for (const [start, n] of byStart) { const id = this.ids.get(start); if (id) claim(n, id); }
    for (const [start, n] of byStart) { if (!idOf.has(n)) claim(n, newId()); ids.set(start, idOf.get(n)!); }
    this.idOf = idOf; this.ids = ids;

    this.reindex();
    this.build();
  }
  staleDiagnostics: Diagnostic[] | null = null;

  /** Switches scene or prefab stage and rebuilds. */
  open(o: { scene?: number; stage?: string | null }): void {
    if (o.scene !== undefined && o.scene !== this.active) { this.active = o.scene; this.stage = null; }
    if (o.stage !== undefined) this.stage = o.stage;
    this.build();
    this.events.emit('stage');
  }

  private allAssets(): MNode[] {
    const b = this.block;
    return b ? [...b.doc.assets, ...this.blocks.filter((x) => x !== b).flatMap((x) => x.doc.assets)] : [];
  }
  private prefabs = (name: string): MNode | null => this.assetEl({ kind: 'prefab', name });

  private build(): void {
    const b = this.block;
    if (!b) { this.roots = []; this.byId.clear(); this.world.clear(); this.events.emit('change'); return; }
    this.sceneName = b.name;
    if (this.stage && !this.prefabs(this.stage)) this.stage = null;
    this.world.setSettings(b.doc.settings);
    this.world.setAssets(this.allAssets());
    const objs = this.stage ? [prefabRoot(this.prefabs(this.stage))].filter(Boolean) as MNode[] : b.doc.objects;
    this.resolved = objs.map((o) => resolveObject(o, this.prefabs, (n) => this.idOf.get(n) ?? newId()));
    this.rById.clear();
    walkNodes(this.resolved, (r) => this.rById.set(r.id, r));
    this.world.sync(this.resolved);
    this.rebuildNodes();
    this.events.emit('change');
  }

  /** Puts every object back the way the file says, after a game has moved them around. */
  resetWorld(): void { this.world.clear(); for (const go of [...this.world.byId.values()]) this.world.remove(go); this.world.sync(this.resolved); this.rebuildNodes(); }

  private rebuildNodes(): void {
    this.byId.clear();
    const make = (r: RNode, parent: GNode | null): GNode => {
      const active = (r.attrs.get('active') ?? 'true') !== 'false';
      const inst = r.instance;
      const g: GNode = {
        id: r.id, name: r.attrs.get('name') ?? 'GameObject', active, activeInHierarchy: active && (!parent || parent.activeInHierarchy),
        isStatic: (r.attrs.get('static') ?? 'false') !== 'false', tag: r.attrs.get('tag') ?? 'Untagged', layer: r.attrs.get('layer') ?? 'Default',
        parent, children: [], comps: [], icon: r.missing ? 'prefabMissing' : inst === r ? 'prefab' : 'gameobject',
        prefab: r.missing ? { name: r.prefab!, isRoot: true, root: r.id, missing: true } : inst ? { name: inst.prefab!, isRoot: inst === r, root: inst.id, added: false } : null,
        overrides: (a) => !!r.base && !!r.src?.attrs.some((x) => x.name === a) && !(inst === r && (a === 'name' || a === 'position' || a === 'rotation' || a === 'prefab')),
      };
      g.comps = r.comps.map((c) => this.comp(c));
      g.children = r.children.map((c) => make(c, g));
      this.byId.set(g.id, g);
      return g;
    };
    this.roots = this.resolved.map((r) => make(r, null));
  }

  private comp(c: RComp): GComp {
    const def = componentDef(c.type) ?? null, script = def ? null : this.scripts.get(c.type);
    const props: PropDef[] = def?.props ?? script?.fields ?? [...c.attrs.keys()].filter((k) => k !== 'enabled').map((name) => ({ name, type: 'string' as const, default: '' }));
    const find = (p: string) => props.find((x) => x.name === p);
    return {
      id: c.id, type: c.type, icon: def?.icon ?? 'script', props, def, isScript: !def, missing: !def && !script,
      label: c.type === 'MeshFilter' ? `${meshLabel(c.attrs.get('mesh') ?? 'cube')} (Mesh Filter)` : def ? nicify(c.type) : `${nicify(c.type)} (Script)`,
      hasEnabled: def ? def.hasEnabled : true,
      enabled: c.attrs.get('enabled') !== 'false',
      get: (p) => { const d = find(p), raw = c.attrs.get(p); return raw === undefined ? d?.default : d ? parseValue(d, raw).value : raw; },
      isSet: (p) => c.attrs.has(p),
      isOverride: (p) => !!c.base && !!c.src?.attrs.some((x) => x.name === p),
      error: (p) => { const d = find(p), raw = c.attrs.get(p); return d && raw !== undefined ? parseValue(d, raw).error : undefined; },
    };
  }

  object3D(id: string): THREE.Object3D | null { return this.world.byId.get(id)?.object3D ?? null; }
  gameObject(id: string): GameObject | null { return this.world.byId.get(id) ?? null; }
  nodeOf(o: THREE.Object3D): string | null { for (let x: any = o; x; x = x.parent) if (x.gameObject) return x.gameObject.id; return null; }

  transformOf(id: string) {
    const r = this.rById.get(id), get = (k: string) => { const s = r?.attrs.get(k); return s === undefined ? [...VEC[k]] : (parseValue({ type: 'vector3', default: VEC[k] }, s).value as number[]).slice(); };
    return { position: get('position'), rotation: get('rotation'), scale: get('scale') };
  }

  // ---------------------------------------------------------------- writing to the file

  private apply(edits: (TextEdit | null)[], label = 'Edit', merge: string | null = null): void {
    const real = edits.filter(Boolean) as TextEdit[];
    if (real.length) this.project.edit(this.project.main, real, { label, merge });
  }
  private guard(): boolean { return !this.blocked; }
  private unit(): string { const s = this.block?.doc.scene; return s ? indentUnit(this.text, s) : '  '; }
  private get sceneEl(): MNode | null { return this.block?.doc.scene ?? null; }

  /** The element that holds an object's attributes. For a child of a prefab instance this adds an override element. */
  private el(id: string): MNode | null {
    const r = this.rById.get(id);
    if (!r) return null;
    if (r.src) return r.src;
    const parent = r.parent && this.el(r.parent.id);
    if (!parent) return null;
    const name = r.base ? getAttr(r.base, 'name') ?? '' : r.attrs.get('name') ?? '';
    this.apply([insertChildEdit(this.text, parent, 1e9, `<object name="${encodeAttr(name)}"/>`, this.unit())]);
    return this.rById.get(id)?.src ?? null;
  }

  private compEl(nodeId: string, compId: string): MNode | null {
    const get = () => this.rById.get(nodeId)?.comps.find((c) => c.id === compId);
    const c = get();
    if (!c) return null;
    if (c.src) return c.src;
    const peers = this.rById.get(nodeId)!.comps.filter((x) => x.base && x.type === c.type), nth = peers.indexOf(c);
    for (let i = 0; i <= nth; i++) {
      if (get()?.src) break;
      const host = this.el(nodeId);
      if (!host) return null;
      const have = host.children.filter((x) => x.tag === c.type).length;
      if (have <= i) this.apply([insertChildEdit(this.text, this.el(nodeId)!, this.compIndex(this.el(nodeId)!), `<${c.type}/>`, this.unit())]);
    }
    return get()?.src ?? null;
  }
  /** Components go before child objects. */
  private compIndex(host: MNode): number { const i = host.children.findIndex((c) => c.tag === 'object'); return i < 0 ? 1e9 : i; }

  /** Set by the Animation window while recording. Returns true when it has dealt with the change. */
  recorder: ((list: TransformEdit[], merge?: string) => boolean) | null = null;

  setTransforms(list: TransformEdit[], o: { merge?: string; label?: string } = {}): void {
    if (!this.guard()) return;
    if (this.recorder?.(list, o.merge)) return;
    this.project.group(o.label ?? 'Move', () => {
      for (const t of list) this.el(t.id);
      const edits: (TextEdit | null)[] = [];
      for (const t of list) {
        const el = this.rById.get(t.id)?.src;
        if (!el) continue;
        const now = this.transformOf(t.id);
        for (const k of ['position', 'rotation', 'scale'] as const) {
          const v = t[k];
          if (!v) continue;
          const s = k === 'scale' && Math.abs(v[0] - v[1]) < 1e-6 && Math.abs(v[1] - v[2]) < 1e-6 ? fmt(v[0]) : nums(v, k === 'scale' ? 4 : 3);
          if (!el.attrs.some((a) => a.name === k) && nums(v) === nums(now[k])) continue;
          edits.push(setAttrEdit(this.text, el, k, s));
        }
      }
      this.apply(edits);
    }, o.merge ?? null);
  }

  setNode(ids: string[], attrs: Record<string, string | null>, label = 'Edit Object'): void {
    if (!this.guard()) return;
    this.project.group(label, () => {
      for (const id of ids) {
        // Renaming keeps references by name pointing at the same object.
        if (attrs.name && this.byId.get(id) && this.byId.get(id)!.name !== attrs.name) this.renameRefs(id, attrs.name);
      }
      for (const id of ids) this.el(id);
      const edits: (TextEdit | null)[] = [];
      for (const id of ids) { const el = this.rById.get(id)?.src; if (el) for (const [k, v] of Object.entries(attrs)) edits.push(setAttrEdit(this.text, el, k, v)); }
      this.apply(edits);
    });
  }

  private pathOf(id: string, rename?: { id: string; name: string }): string {
    const parts: string[] = [];
    for (let n = this.byId.get(id) ?? null; n; n = n.parent) parts.unshift(rename?.id === n.id ? rename.name : n.name);
    return parts.join('/');
  }

  private renameRefs(id: string, name: string): void {
    const edits: (TextEdit | null)[] = [];
    const node = this.byId.get(id)!;
    this.eachRef((el, attr, value) => {
      const target = this.findByPath(value);
      if (!target) return;
      let inside = false;
      for (let n: GNode | null = target; n; n = n.parent) if (n === node) inside = true;
      if (!inside) return;
      const parts = value.split('/');
      let n: GNode | null = target;
      for (let i = parts.length - 1; i >= 0 && n; i--, n = n.parent) if (n === node) { parts[i] = name; edits.push(setAttrEdit(this.text, el, attr, parts.join('/'))); break; }
    });
    this.apply(edits);
  }
  /** Calls back for every attribute that refers to an object by name or path. */
  private eachRef(fn: (el: MNode, attr: string, value: string) => void): void {
    for (const r of this.block?.roots ?? []) walk(r, (el) => {
      if (!isComponentTag(el.tag)) return;
      const props = componentDef(el.tag)?.props ?? this.scripts.get(el.tag)?.fields ?? [];
      for (const a of el.attrs) if (a.value && !a.value.startsWith('#') && props.find((p) => p.name === a.name)?.type === 'object') fn(el, a.name, a.value);
    });
  }
  findByPath(ref: string): GNode | null {
    if (ref.startsWith('#')) { for (const r of this.rById.values()) if (r.attrs.get('id') === ref.slice(1)) return this.byId.get(r.id) ?? null; return null; }
    const parts = ref.split('/').filter(Boolean);
    let found: GNode | null = null;
    const visit = (l: GNode[]) => { for (const n of l) { if (found) return; if (n.name === parts[0]) { let c: GNode | undefined = n; for (let i = 1; i < parts.length && c; i++) c = c.children.find((x) => x.name === parts[i]); if (c) { found = c; return; } } visit(n.children); } };
    visit(this.roots);
    return found;
  }
  /** Shortest text that refers to exactly this object. Adds an id when names are ambiguous. */
  refTo(id: string): string {
    const n = this.byId.get(id)!, own = this.rById.get(id)!.attrs.get('id');
    if (own) return '#' + own;
    if (this.findByPath(n.name) === n) return n.name;
    const p = this.pathOf(id);
    if (this.findByPath(p) === n) return p;
    const base = n.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'object';
    let k = base, i = 2;
    while (this.findByPath('#' + k)) k = `${base}-${i++}`;
    this.setNode([id], { id: k }, 'Add Reference');
    return '#' + k;
  }

  setProp(targets: PropTarget[], prop: string, value: any, o: { merge?: string; label?: string } = {}): void {
    if (!this.guard()) return;
    this.project.group(o.label ?? `Set ${nicify(prop)}`, () => {
      for (const t of targets) this.compEl(t.node, t.comp);
      const edits: (TextEdit | null)[] = [];
      for (const t of targets) {
        const c = this.rById.get(t.node)?.comps.find((x) => x.id === t.comp);
        if (!c?.src) continue;
        if (prop === 'enabled') { edits.push(setAttrEdit(this.text, c.src, 'enabled', value ? (c.base && getAttr(c.base, 'enabled') === 'false' ? 'true' : null) : 'false')); continue; }
        const def = componentDef(c.type)?.props.find((p) => p.name === prop) ?? this.scripts.get(c.type)?.fields.find((p) => p.name === prop) ?? ({ type: 'string' } as PropDef);
        const has = c.src.attrs.some((a) => a.name === prop);
        if (value === null) { edits.push(setAttrEdit(this.text, c.src, prop, null)); continue; }
        if (!has && !c.base && sameValue(def, value, def.default)) continue;
        edits.push(setAttrEdit(this.text, c.src, prop, formatValue(def, value)));
      }
      this.apply(edits);
    }, o.merge ?? null);
  }

  /** Replaces whole elements, letting each new element keep the old one's identity. */
  private swap(list: { el: MNode; text: string }[], label?: string): void {
    for (const a of list) {
      let at = a.el.start;
      for (const b of list) if (b.el.start < a.el.start) at += b.text.length - (b.el.end - b.el.start);
      this.adopt.push({ old: a.el, at });
    }
    this.apply(list.map((a) => ({ from: a.el.start, to: a.el.end, insert: a.text })), label);
  }

  // ---------------------------------------------------------------- structure

  /** Inserts markup and returns the id of its first element. */
  private insert(parent: MNode, index: number, markup: string, label = 'Create'): string {
    const e = insertChildEdit(this.text, parent, index, markup, this.unit()), at = e.from + e.insert.indexOf('<');
    this.apply([e], label);
    return this.ids.get(at) ?? '';
  }

  /** Creates an object from markup, under `parent` or at the top of the scene. */
  create(markup: string, parent: string | null = null, label = 'Create Object'): string {
    if (!this.guard()) return '';
    return this.project.group(label, () => {
      const host = parent ? this.el(parent) : this.stage ? this.el(this.roots[0]?.id) : this.sceneEl;
      return host ? this.insert(host, 1e9, markup, label) : '';
    });
  }

  uniqueName(base: string, parent: string | null): string {
    const list = parent ? this.byId.get(parent)?.children ?? [] : this.roots, names = new Set(list.map((n) => n.name));
    if (!names.has(base)) return base;
    const stem = base.replace(/ \(\d+\)$/, '');
    let i = 1;
    while (names.has(`${stem} (${i})`)) i++;
    return `${stem} (${i})`;
  }

  /** Drops ids whose ancestor is also in the list. */
  top(ids: string[]): string[] {
    const s = new Set(ids);
    return ids.filter((id) => { for (let n = this.byId.get(id)?.parent; n; n = n.parent) if (s.has(n.id)) return false; return this.byId.has(id); });
  }
  isPrefabPart(id: string): boolean { const r = this.rById.get(id); return !!r?.instance && r.instance !== r; }

  remove(ids: string[]): void {
    if (!this.guard()) return;
    this.project.group('Delete', () => {
      const parts = this.top(ids), own = parts.filter((id) => !this.isPrefabPart(id));
      if (this.stage && own.includes(this.roots[0]?.id)) return;
      this.apply(own.map((id) => { const el = this.rById.get(id)?.src; return el ? removeNodeEdit(this.text, el) : null; }));
      for (const id of parts) if (!own.includes(id)) { const el = this.el(id); if (el) this.apply([setAttrEdit(this.text, el, 'removed', 'true')]); }
    });
  }

  /** Full markup of an object as it stands, prefab content included. */
  serialize(id: string, o: { name?: string; unpack?: boolean } = {}): string {
    const unit = this.unit(), r = this.rById.get(id)!;
    const attr = (m: Map<string, string>, skip: string[]) => [...m].filter(([k]) => !skip.includes(k)).map(([k, v]) => ` ${k}="${encodeAttr(v)}"`).join('');
    const out = (n: RNode, d: number, root: boolean): string => {
      const pad = unit.repeat(d), attrs = new Map(n.attrs);
      if (root && o.name) attrs.set('name', o.name);
      attrs.delete('id');
      const own = n.src && !n.base && !(root && o.unpack);
      if (own && n.prefab && !n.missing) { const t = reindent(nodeText(this.text, n.src!), pad); return pad + t; }
      const kids = [...n.comps.map((c) => `${pad}${unit}<${c.type}${attr(c.attrs, [])}/>`), ...n.children.map((c) => out(c, d + 1, false))];
      return kids.length ? `${pad}<object${attr(attrs, ['prefab'])}>\n${kids.join('\n')}\n${pad}</object>` : `${pad}<object${attr(attrs, ['prefab'])}/>`;
    };
    return out(r, 0, true);
  }
  /** The object's own markup, ready to paste somewhere else. */
  copyMarkup(id: string): string { const r = this.rById.get(id)!; return r.src && !this.isPrefabPart(id) ? reindent(nodeText(this.text, r.src), '') : this.serialize(id, { unpack: true }); }

  private renamed(markup: string, name: string): string {
    const n = parseMarkup(markup).roots[0];
    let out = markup;
    const idAttr = n.attrs.find((a) => a.name === 'id');
    if (idAttr) { const e = setAttrEdit(out, n, 'id', null)!; out = out.slice(0, e.from) + e.insert + out.slice(e.to); }
    const m = parseMarkup(out).roots[0], e = setAttrEdit(out, m, 'name', name);
    return e ? out.slice(0, e.from) + e.insert + out.slice(e.to) : out;
  }

  duplicate(ids: string[]): string[] {
    if (!this.guard()) return [];
    const made: string[] = [];
    this.project.group('Duplicate', () => {
      for (const id of this.top(ids)) {
        const n = this.byId.get(id)!, name = this.uniqueName(n.name, n.parent?.id ?? null), markup = this.renamed(this.copyMarkup(id), name);
        if (this.stage && !n.parent) continue;
        const host = n.parent ? this.el(n.parent.id) : this.sceneEl;
        if (!host) continue;
        const now = this.rById.get(id)!.src, i = now ? host.children.indexOf(now) : -1;
        made.push(this.insert(host, i >= 0 ? i + 1 : 1e9, markup));
      }
    });
    return made;
  }

  /** Pastes markup copied from here or typed by hand. */
  paste(markup: string, parent: string | null): string[] {
    if (!this.guard()) return [];
    const objs = parseMarkup(markup).roots.filter((r) => r.tag === 'object'), made: string[] = [];
    this.project.group('Paste', () => { for (const o of objs) { const t = reindent(nodeText(markup, o), ''); made.push(this.create(this.renamed(t, this.uniqueName(getAttr(o, 'name') ?? 'GameObject', parent)), parent)); } });
    return made;
  }

  /** Moves objects under a new parent, before the child at `index`, keeping them where they are in the world. */
  reparent(ids: string[], parent: string | null, index = 1e9): string | null {
    if (!this.guard()) return this.blocked;
    const list = this.top(ids);
    if (list.some((id) => this.isPrefabPart(id))) return 'Children of a prefab instance can\'t be moved. Open the prefab, or unpack the instance first.';
    for (let n = parent ? this.byId.get(parent) : null; n; n = n.parent) if (list.includes(n.id)) return 'An object can\'t be moved inside itself.';
    if (this.stage && !parent) return 'A prefab has a single top object.';
    const siblings = parent ? this.byId.get(parent)!.children : this.roots, before = siblings.slice(index).find((s) => !list.includes(s.id)) ?? null;
    this.project.group('Move in Hierarchy', () => {
      const matrices = new Map(list.map((id) => { const o = this.object3D(id)!; o.updateWorldMatrix(true, false); return [id, o.matrixWorld.clone()]; }));
      for (const id of list) {
        const was = this.byId.get(id)!.parent?.id ?? null;
        if (parent) this.el(parent);
        const host = parent ? this.rById.get(parent)!.src! : this.sceneEl!, src = this.rById.get(id)!.src!;
        const anchor = before ? this.rById.get(before.id)?.src ?? null : null;
        let i = anchor ? host.children.indexOf(anchor) : -1;
        if (i < 0) i = 1e9;
        const cut = removeNodeEdit(this.text, src), put = insertChildEdit(this.text, host, i, nodeText(this.text, src), this.unit());
        if (put.from > cut.from && put.from < cut.to) continue;
        const at = put.from + put.insert.indexOf('<') + (cut.from < put.from ? -(cut.to - cut.from) : 0);
        this.adopt.push({ old: src, at });
        this.apply([cut, put]);
        if (was !== parent) {
          const p = parent ? this.object3D(parent) : null;
          p?.updateWorldMatrix(true, false);
          const m = p ? p.matrixWorld.clone().invert().multiply(matrices.get(id)!) : matrices.get(id)!.clone();
          this.setTransforms([{ id, ...decompose(m, this.transformOf(id).rotation) }]);
        }
      }
    });
    return null;
  }

  // ---------------------------------------------------------------- components

  addComponent(ids: string[], type: string, attrs: Record<string, string> = {}): string {
    if (!this.guard()) return '';
    let made = '';
    this.project.group(`Add ${nicify(type)}`, () => {
      for (const id of ids) {
        const n = this.byId.get(id);
        if (!n || (componentDef(type) && !componentDef(type)!.multiple && n.comps.some((c) => c.type === type))) continue;
        for (const need of componentDef(type)?.requires ?? []) if (!n.comps.some((c) => c.type === need)) this.addComponent([id], need);
        const host = this.el(id);
        if (!host) continue;
        const a = { ...this.fit(id, type), ...attrs }, text = `<${type}${Object.entries(a).map(([k, v]) => ` ${k}="${encodeAttr(v)}"`).join('')}/>`;
        made = this.insert(host, this.compIndex(host), text);
      }
    });
    return made;
  }

  /** Sizes a new collider to the object's mesh, as Unity does. */
  private fit(id: string, type: string): Record<string, string> {
    if (!/^(Box|Sphere|Capsule)Collider$/.test(type)) return {};
    const mf: any = this.gameObject(id)?.getComponent('MeshFilter'), g: THREE.BufferGeometry | undefined = mf?.geometry;
    if (!g) return {};
    g.computeBoundingBox();
    const s = g.boundingBox!.getSize(new THREE.Vector3()), c = g.boundingBox!.getCenter(new THREE.Vector3()), out: Record<string, string> = {};
    if (c.length() > 1e-3) out.center = nums(c.toArray());
    if (type === 'BoxCollider' && s.distanceTo(new THREE.Vector3(1, 1, 1)) > 1e-3) out.size = nums(s.toArray());
    if (type === 'SphereCollider' && Math.abs(Math.max(s.x, s.y, s.z) / 2 - 0.5) > 1e-3) out.radius = fmt(Math.max(s.x, s.y, s.z) / 2, 3);
    if (type === 'CapsuleCollider') { const r = Math.max(s.x, s.z) / 2; if (Math.abs(r - 0.5) > 1e-3) out.radius = fmt(r, 3); if (Math.abs(s.y - 2) > 1e-3) out.height = fmt(s.y, 3); }
    return out;
  }

  removeComponent(targets: PropTarget[]): void {
    if (!this.guard()) return;
    this.project.group('Remove Component', () => {
      for (const t of targets) {
        const c = this.rById.get(t.node)?.comps.find((x) => x.id === t.comp);
        if (!c) continue;
        if (c.base) { const el = this.compEl(t.node, t.comp); if (el) this.apply([setAttrEdit(this.text, el, 'removed', 'true')]); } else this.apply([removeNodeEdit(this.text, c.src!)]);
      }
    });
  }
  /** Puts every property back to its default. */
  resetComponent(targets: PropTarget[]): void {
    if (!this.guard()) return;
    this.project.group('Reset', () => {
      for (const t of targets) {
        const names = this.rById.get(t.node)?.comps.find((x) => x.id === t.comp)?.src?.attrs.map((a) => a.name) ?? [];
        for (const k of names) { const el = this.rById.get(t.node)?.comps.find((x) => x.id === t.comp)?.src; if (el) this.apply([setAttrEdit(this.text, el, k, null)]); }
      }
    });
  }
  moveComponent(node: string, comp: string, by: -1 | 1): void {
    const el = this.rById.get(node)?.src, c = this.rById.get(node)?.comps.find((x) => x.id === comp);
    if (!this.guard() || !el || !c?.src || c.base) return;
    const comps = el.children.filter((x) => isComponentTag(x.tag)), other = comps[comps.indexOf(c.src) + by];
    if (!other) return;
    const [a, b] = by < 0 ? [other, c.src] : [c.src, other];
    this.adopt.push({ old: b, at: a.start }, { old: a, at: b.end - (a.end - a.start) });
    this.apply([{ from: a.start, to: a.end, insert: nodeText(this.text, b) }, { from: b.start, to: b.end, insert: nodeText(this.text, a) }], 'Move Component');
  }
  /** Copied component → `<Type a="b"/>`. */
  componentMarkup(node: string, comp: string): string { const c = this.rById.get(node)!.comps.find((x) => x.id === comp)!; return `<${c.type}${[...c.attrs].map(([k, v]) => ` ${k}="${encodeAttr(v)}"`).join('')}/>`; }
  pasteComponent(ids: string[], markup: string): void {
    const m = parseMarkup(markup).roots[0];
    if (m && isComponentTag(m.tag)) this.addComponent(ids, m.tag, Object.fromEntries(m.attrs.map((a) => [a.name, a.value])));
  }
  pasteComponentValues(t: PropTarget, markup: string): void {
    const m = parseMarkup(markup).roots[0], c = this.rById.get(t.node)?.comps.find((x) => x.id === t.comp);
    if (!m || !c || m.tag !== c.type) return;
    this.project.group('Paste Values', () => {
      const names = new Set([...m.attrs.map((a) => a.name), ...(c.src?.attrs.map((a) => a.name) ?? [])]);
      for (const k of names) { const el = this.compEl(t.node, t.comp); if (el) this.apply([setAttrEdit(this.text, el, k, getAttr(m, k) ?? null)]); }
    });
  }

  // ---------------------------------------------------------------- prefabs

  /** Turns an object into a prefab and leaves an instance in its place. */
  makePrefab(id: string): string | null {
    const n = this.byId.get(id);
    if (!this.guard() || !n || this.isPrefabPart(id)) return null;
    let name = n.name.replace(/ \(\d+\)$/, ''), i = 1;
    while (this.prefabs(name)) name = `${n.name} ${i++}`;
    this.project.group('Create Prefab', () => {
      const r = this.rById.get(id)!, t = this.transformOf(id), body = this.copyMarkup(id);
      let m = parseMarkup(body).roots[0], inner = body;
      for (const k of ['position', 'id']) { const e = setAttrEdit(inner, m, k, null); if (e) { inner = inner.slice(0, e.from) + inner.slice(e.to); m = parseMarkup(inner).roots[0]; } }
      const nameEdit = setAttrEdit(inner, m, 'name', name);
      if (nameEdit) inner = inner.slice(0, nameEdit.from) + nameEdit.insert + inner.slice(nameEdit.to);
      const own = r.src!, idAttr = getAttr(own, 'id'), pos = t.position.some((x) => x) ? ` position="${nums(t.position)}"` : '';
      this.swap([{ el: own, text: `<object prefab="${encodeAttr(name)}" name="${encodeAttr(n.name)}"${idAttr ? ` id="${encodeAttr(idAttr)}"` : ''}${pos}/>` }]);
      this.addAsset(`<prefab name="${encodeAttr(name)}">\n${this.unit()}${reindent(inner, this.unit())}\n</prefab>`);
    });
    return name;
  }
  unpack(id: string): void {
    const r = this.rById.get(id);
    if (!this.guard() || !r?.src || r.instance !== r) return;
    const pad = this.text.slice(this.text.lastIndexOf('\n', r.src.start - 1) + 1, r.src.start);
    this.swap([{ el: r.src, text: reindent(this.serialize(id, { unpack: true }), /^\s*$/.test(pad) ? pad : '') }], 'Unpack Prefab');
  }
  hasOverrides(id: string): boolean {
    const r = this.rById.get(id);
    return !!r?.src && (r.src.children.length > 0 || r.src.attrs.some((a) => !['prefab', 'name', 'id', 'position', 'rotation'].includes(a.name)));
  }
  revertAll(id: string): void {
    const r = this.rById.get(id);
    if (!this.guard() || !r?.src) return;
    const keep = r.src.attrs.filter((a) => ['prefab', 'name', 'id', 'position', 'rotation'].includes(a.name)).map((a) => ` ${a.name}="${encodeAttr(a.value)}"`).join('');
    this.swap([{ el: r.src, text: `<object${keep}/>` }], 'Revert Overrides');
  }
  /** Writes the instance's overrides into the prefab, so every instance gets them. */
  applyAll(id: string): void {
    const name = this.rById.get(id)?.prefab, first = name && prefabRoot(this.prefabs(name));
    if (!this.guard() || !this.rById.get(id)?.src || !first || getAttr(first, 'prefab')) return;
    this.project.group('Apply Overrides', () => {
      for (let i = 0; i < 2000; i++) { const e = this.nextOverride(this.rById.get(id)!.src!, prefabRoot(this.prefabs(name))!, true); if (!e) break; this.apply([e]); }
      const src = this.rById.get(id)!.src!, keep = src.attrs.filter((a) => OWN.includes(a.name)).map((a) => ` ${a.name}="${encodeAttr(a.value)}"`).join('');
      this.swap([{ el: src, text: `<object${keep}/>` }]);
    });
  }
  /** The next edit that makes the prefab say what one of its copies says. Null when they agree. */
  private nextOverride(over: MNode, to: MNode, top: boolean): TextEdit | null {
    for (const a of over.attrs) if (!(top ? OWN : ['name', 'id']).includes(a.name) && getAttr(to, a.name) !== a.value) return setAttrEdit(this.text, to, a.name, a.value);
    const key = (n: MNode) => (n.tag === 'object' ? 'object:' + (getAttr(n, 'name') ?? '') : n.tag), counts = new Map<string, number>();
    for (const c of over.children) {
      const k = key(c), nth = counts.get(k) ?? 0, t = to.children.filter((x) => key(x) === k)[nth], gone = getAttr(c, 'removed') === 'true';
      counts.set(k, nth + 1);
      if (!t) { if (gone) continue; return insertChildEdit(this.text, to, to.children.length, this.text.slice(c.start, c.end)); }
      if (gone) return removeNodeEdit(this.text, t);
      const deeper = this.nextOverride(c, t, false);
      if (deeper) return deeper;
    }
    return null;
  }
  revertProp(t: PropTarget, prop: string): void {
    const c = this.rById.get(t.node)?.comps.find((x) => x.id === t.comp);
    if (!this.guard() || !c?.src || !c.base) return;
    this.apply([c.src.attrs.length <= 1 ? removeNodeEdit(this.text, c.src) : setAttrEdit(this.text, c.src, prop, null)], 'Revert');
  }
  /** Copies one overridden value into the prefab itself. */
  applyProp(t: PropTarget, prop: string): void {
    const c = this.rById.get(t.node)?.comps.find((x) => x.id === t.comp);
    if (!this.guard() || !c?.src || !c.base || !this.idOf.has(c.base)) return;
    this.project.group('Apply to Prefab', () => {
      this.apply([setAttrEdit(this.text, c.base!, prop, getAttr(c.src!, prop) ?? null)]);
      this.revertProp(t, prop);
    });
  }
  instancesOf(name: string): string[] { return [...this.rById.values()].filter((r) => r.instance === r && r.prefab === name).map((r) => r.id); }

  // ---------------------------------------------------------------- assets

  assets(): { kind: AssetKind; name: string; el: MNode }[] {
    const seen = new Set<string>(), out: { kind: AssetKind; name: string; el: MNode }[] = [];
    for (const el of this.allAssets()) {
      const d = assetDef(el.tag), name = getAttr(el, 'name');
      if (!d || !name || seen.has(d.kind + name)) continue;
      seen.add(d.kind + name);
      out.push({ kind: d.kind, name, el });
    }
    return out;
  }
  assetEl(a: AssetRef): MNode | null { return this.allAssets().find((n) => assetDef(n.tag)?.kind === a.kind && getAttr(n, 'name') === a.name) ?? null; }
  assetGet(a: AssetRef, prop: string): any {
    const el = this.assetEl(a), def = ASSETS.find((x) => x.kind === a.kind)?.props.find((p) => p.name === prop), raw = el ? getAttr(el, prop) : undefined;
    return raw === undefined ? def?.default : def ? parseValue(def, raw).value : raw;
  }
  setAsset(a: AssetRef, prop: string, value: any, o: { merge?: string } = {}): void {
    const el = this.assetEl(a), def = ASSETS.find((x) => x.kind === a.kind)?.props.find((p) => p.name === prop);
    if (!this.guard() || !el || !def) return;
    if (!el.attrs.some((x) => x.name === prop) && value !== null && sameValue(def, value, def.default)) return;
    this.apply([setAttrEdit(this.text, el, prop, value === null ? null : formatValue(def, value))], `Set ${nicify(prop)}`, o.merge ?? null);
  }
  /** Adds an element to <assets>, creating that section when the scene doesn't have one. */
  addAsset(markup: string, label = 'Create Asset'): void {
    if (!this.guard()) return;
    this.project.group(label, () => {
      const scene = this.sceneEl;
      if (!scene) return;
      const host = scene.children.find((c) => c.tag === 'assets');
      if (host) { this.insert(host, 1e9, markup); return; }
      const i = scene.children.findIndex((c) => c.tag !== 'settings');
      this.insert(scene, i < 0 ? 1e9 : i, `<assets>\n${this.unit()}${reindent(markup, this.unit())}\n</assets>`);
    });
  }
  /** Changes attributes on the <curve> elements of an animation. */
  setCurves(list: { el: MNode; attr: string; value: string | null }[], label: string, merge?: string): void { if (this.guard()) this.apply(list.map((x) => setAttrEdit(this.text, x.el, x.attr, x.value)), label, merge ?? null); }
  addCurve(clip: string, markup: string): void { const el = this.assetEl({ kind: 'animation', name: clip }); if (this.guard() && el) this.insert(el, 1e9, markup, 'Add Property'); }
  removeCurve(el: MNode): void { if (this.guard()) this.apply([removeNodeEdit(this.text, el)], 'Remove Property'); }
  uniqueAssetName(kind: AssetKind, base: string): string { let n = base, i = 1; while (this.assetEl({ kind, name: n })) n = `${base} ${i++}`; return n; }
  removeAssets(list: AssetRef[]): void {
    if (!this.guard()) return;
    this.apply(list.map((a) => { const el = this.assetEl(a); return el ? removeNodeEdit(this.text, el) : null; }), 'Delete Asset');
  }
  duplicateAsset(a: AssetRef): string {
    const el = this.assetEl(a);
    if (!el) return '';
    const name = this.uniqueAssetName(a.kind, a.name.replace(/ \d+$/, '') + ' 1');
    this.addAsset(this.renamed(reindent(nodeText(this.text, el), ''), name), 'Duplicate Asset');
    return name;
  }
  /** Renames an asset and everything that uses it. */
  renameAsset(a: AssetRef, name: string): void {
    const el = this.assetEl(a);
    if (!this.guard() || !el || !name || name === a.name || this.assetEl({ kind: a.kind, name })) return;
    const edits: (TextEdit | null)[] = [setAttrEdit(this.text, el, 'name', name)];
    for (const b of this.blocks) for (const r of b.roots) walk(r, (n) => {
      if (a.kind === 'prefab' && n.tag === 'object' && getAttr(n, 'prefab') === a.name) edits.push(setAttrEdit(this.text, n, 'prefab', name));
      const props = componentDef(n.tag)?.props ?? this.scripts.get(n.tag)?.fields ?? assetDef(n.tag)?.props ?? (n.tag === 'settings' ? SETTINGS : []);
      for (const p of props) if (p.type === 'asset' && p.asset === a.kind && getAttr(n, p.name) === a.name) edits.push(setAttrEdit(this.text, n, p.name, name));
      if (a.kind === 'model' && n.tag === 'MeshFilter') { const m = getAttr(n, 'mesh'); if (m?.startsWith(a.name + '/')) edits.push(setAttrEdit(this.text, n, 'mesh', name + m.slice(a.name.length))); }
    });
    this.project.group('Rename Asset', () => { if (this.stage === a.name && a.kind === 'prefab') this.stage = name; this.apply(edits); });
  }
  /** Objects whose components use an asset. */
  usersOf(a: AssetRef): string[] {
    if (a.kind === 'prefab') return this.instancesOf(a.name);
    return [...this.byId.values()].filter((n) => n.comps.some((c) => c.props.some((p) => p.type === 'asset' && p.asset === a.kind && c.get(p.name) === a.name))).map((n) => n.id);
  }

  // ---------------------------------------------------------------- scene settings

  setting(prop: string): any { return this.world.settings[prop]; }
  settingIsSet(prop: string): boolean { return !!this.block?.doc.settings?.attrs.some((a) => a.name === prop); }
  setSetting(prop: string, value: any, merge?: string): void {
    if (!this.guard() || !this.sceneEl) return;
    const def = SETTINGS.find((p) => p.name === prop)!;
    this.project.group(`Set ${nicify(prop)}`, () => {
      if (!this.block!.doc.settings) { if (value === null || sameValue(def, value, def.default)) return; this.insert(this.sceneEl!, 0, '<settings/>'); }
      const el = this.block!.doc.settings!;
      if (!el.attrs.some((a) => a.name === prop) && value !== null && sameValue(def, value, def.default)) return;
      this.apply([setAttrEdit(this.text, el, prop, value === null ? null : formatValue(def, value))]);
    }, merge ?? null);
  }
  renameScene(i: number, name: string): void { const s = this.blocks[i]?.doc.scene; if (this.guard() && s) this.apply([setAttrEdit(this.text, s, 'name', name)], 'Rename Scene'); }
  /** Adds another scene to the page. */
  addScene(name: string, body: string): void {
    const last = this.html?.scenes[this.html.scenes.length - 1];
    if (!this.guard() || !last) return;
    this.apply([{ from: last.end, to: last.end, insert: `\n\n<script type="text/ae-scene">\n<scene name="${encodeAttr(name)}">\n${body}\n</scene>\n</script>` }], 'Create Scene');
    this.open({ scene: this.blocks.length - 1 });
  }
  removeScene(i: number): void {
    const t = this.html?.scenes[i];
    if (!this.guard() || !t || this.blocks.length < 2) return;
    if (this.active >= i && this.active > 0) this.active--;
    this.apply([removeNodeEdit(this.text, t)], 'Delete Scene');
  }

  // ---------------------------------------------------------------- code ↔ scene

  sourceOf(id: string) {
    const r = this.rById.get(id), el = r ? r.src ?? r.base : [...this.rById.values()].flatMap((x) => x.comps).find((c) => c.id === id);
    const n = r ? (el as MNode) : (el as RComp | undefined)?.src ?? (el as RComp | undefined)?.base;
    return n ? { from: n.start, to: n.end, path: this.project.main } : null;
  }
  nodeAt(path: string, offset: number) {
    if (path !== this.project.main || this.blocked) return null;
    let best: RNode | null = null, comp: string | undefined;
    walkNodes(this.resolved, (r) => { if (r.src && r.src.start <= offset && offset <= r.src.end && (!best || r.src.start >= best.src!.start)) best = r; });
    if (!best) return null;
    for (const c of (best as RNode).comps) if (c.src && c.src.start <= offset && offset <= c.src.end) comp = c.id;
    return { node: (best as RNode).id, comp };
  }
  assetAt(offset: number): AssetRef | null {
    for (const a of this.assets()) if (a.el.start <= offset && offset <= a.el.end) return { kind: a.kind, name: a.name };
    return null;
  }
}

export function meshLabel(m: string): string { return shapeDef(m)?.label ?? m.split('/').pop()!; }

const R2D = 180 / Math.PI;
/** Matrix → what the file stores. Picks the angles closest to `near`, so 270° doesn't turn into -90°. */
export function decompose(m: THREE.Matrix4, near: number[] = [0, 0, 0], order: THREE.EulerOrder = 'YXZ'): { position: number[]; rotation: number[]; scale: number[] } {
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  m.decompose(p, q, s);
  return { position: p.toArray(), rotation: eulerNear(q, near, order), scale: s.toArray() };
}
export function eulerNear(q: THREE.Quaternion, near: number[], order: THREE.EulerOrder = 'YXZ'): number[] {
  const e = new THREE.Euler().setFromQuaternion(q, order), a = [e.x * R2D, e.y * R2D, e.z * R2D];
  // The same rotation has a second set of angles; for YXZ it flips X around 180.
  const mid = order[1].toLowerCase() as 'x' | 'y' | 'z', idx = { x: 0, y: 1, z: 2 }[mid];
  const b = a.map((v, i) => (i === idx ? 180 - v : v + 180));
  const wrap = (v: number, n: number) => v + Math.round((n - v) / 360) * 360;
  const fit = (v: number[]) => v.map((x, i) => wrap(x, near[i])), cost = (v: number[]) => v.reduce((t, x, i) => t + Math.abs(x - near[i]), 0);
  const fa = fit(a), fb = fit(b);
  return (cost(fb) < cost(fa) - 1e-3 ? fb : fa).map((x) => (Math.abs(x) < 1e-7 ? 0 : x));
}
