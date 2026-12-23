import { Emitter } from './events.ts';
import { ed, store } from './editor.ts';
import type { GComp, GNode, PropTarget } from './backend.ts';
import { buildPage } from './page.ts';
import { componentDef } from '../../shared/schema.ts';
import { nicify, parseValue, type PropDef } from '../../shared/values.ts';
import { encodeAttr, lineOffset } from '../../shared/markup.ts';
import { walkNodes } from '../../shared/resolve.ts';

export interface Stats { fps: number; ms: number; calls: number; tris: number; geometries: number; textures: number; programs: number; w: number; h: number; objects?: number }

interface Sent { id: string; i: number; p: string | null; n: string; a: boolean; tag: string; layer: string; pf: string | null; c: [string, boolean][] }

/**
 * The page running in the Game view. While it plays, this holds the live copy of the scene that the
 * Hierarchy and Inspector show, and passes their changes to the running page.
 */
class Session extends Emitter<{ stats: void; frame: void; ready: void; reload: void }> {
  /** Playing, and the running scene has reported itself. */
  active = false;
  roots: GNode[] = [];
  readonly byId = new Map<string, GNode>();
  frame: HTMLIFrameElement | null = null;
  stats: Stats | null = null;
  mode: 'play' | 'preview' = 'preview';
  private toPage = new Map<string, string>();
  private toEditor = new Map<string, string>();
  private values = new Map<string, any>();
  private keep: { roots: GNode[]; byId: Map<string, GNode> } | null = null;
  private order: string[] = [];
  private spawned = new Set<string>();
  onMessage: ((m: any) => void) | null = null;

  constructor() {
    super();
    addEventListener('message', (e) => { if (this.frame && e.source === this.frame.contentWindow && e.data?.__ae === 1) this.receive(e.data); });
    ed.on('selection', () => this.watch());
  }

  send(m: any): void { this.frame?.contentWindow?.postMessage({ __ae: 2, ...m }, '*'); }

  // ---------------------------------------------------------------- transport

  async html(mode: 'play' | 'preview'): Promise<string> { return buildPage(ed.project, { mode, kind: ed.native ? 'native' : ed.backend ? 'live' : 'other', muted: ed.prefs.muted, scene: ed.native?.sceneName, storage: store.get('saves:' + ed.project.name, {}), live: ed.backend }); }

  play(): void {
    if (!ed.project.files.size) return;
    if (ed.scriptErrors) { ed.notify('Fix the script errors first. They are listed in the Console.', 'error'); return; }
    if (ed.backend?.blocked) { ed.notify('Fix the scene markup first. The error is listed in the Console.', 'error'); return; }
    if (ed.prefs.clearOnPlay) ed.logs = ed.logs.filter((l) => l.source === 'check');
    ed.play = 'playing'; this.mode = 'play'; this.stats = null;
    const n = ed.native;
    this.order = [];
    if (n) walkNodes(n.resolved, (r) => this.order.push(r.id));
    ed.emit('play'); ed.emit('console'); this.emit('reload');
  }
  stop(): void {
    if (ed.play === 'stopped') return;
    ed.play = 'stopped'; this.mode = 'preview'; this.stats = null;
    const was = this.active;
    this.active = false; this.values.clear(); this.toPage.clear(); this.toEditor.clear();
    const n = ed.native;
    if (n && was) {
      if (this.keep) { n.roots = this.keep.roots; n.byId.clear(); for (const [k, v] of this.keep.byId) n.byId.set(k, v); }
      this.keep = null; this.spawned.clear();
      n.resetWorld();
    }
    (ed.backend as any)?.afterPlay?.();
    if (ed.selection?.kind === 'nodes') { const ids = ed.ids.filter((id) => ed.backend?.byId.has(id)); if (ids.length !== ed.ids.length) ed.select(ids); }
    ed.emit('play'); ed.emit('scene'); ed.emit('selection'); this.emit('reload');
  }
  toggle(): void { if (ed.play === 'stopped') this.play(); else this.stop(); }
  pause(): void { if (ed.play === 'stopped') { this.play(); ed.play = 'paused'; ed.emit('play'); this.wantPause = true; return; } const p = ed.play === 'playing'; ed.play = p ? 'paused' : 'playing'; this.send({ c: p ? 'pause' : 'resume' }); ed.emit('play'); }
  private wantPause = false;
  step(): void { if (ed.play === 'stopped') return; if (ed.play === 'playing') this.pause(); this.send({ c: 'step' }); }
  mute(v: boolean): void { ed.pref('muted', v); this.send({ c: 'mute', v }); }

  // ---------------------------------------------------------------- what the page says

  private receive(m: any): void {
    switch (m.t) {
      case 'log': this.log(m); break;
      case 'clear': ed.clearConsole(); break;
      case 'stats': this.stats = m; this.emit('stats'); break;
      case 'store': store.set('saves:' + ed.project.name, m.data); break;
      case 'key': dispatchEvent(new KeyboardEvent('keydown', { code: m.code, key: m.code === 'KeyP' ? 'p' : 's', ctrlKey: true, metaKey: false, shiftKey: m.shift, altKey: m.alt, bubbles: true, cancelable: true })); break;
      case 'focus': dispatchEvent(new CustomEvent('ae-game-focus')); break;
      case 'ready': if (this.wantPause) { this.wantPause = false; this.send({ c: 'pause' }); } if (m.scene && ed.native && this.active && m.scene !== ed.native.sceneName) this.sceneSwitched(m.scene); this.watch(); this.emit('ready'); break;
      case 'tree': this.tree(m.nodes); break;
      case 'values': for (const [id, v] of Object.entries<any>(m.values)) this.values.set(this.toEditor.get(id) ?? id, v); this.apply(); ed.emit('selection'); break;
      case 'xf': this.transforms(m.ids, m.data); break;
      default: this.onMessage?.(m);
    }
  }

  private log(m: { level: 'log' | 'warn' | 'error'; text: string; stack: string }): void {
    // Lines in the running page match lines in the file, because the editor adds everything on one line.
    const lines = m.stack.split('\n').filter(Boolean), at = lines.map((l) => /(?:about:srcdoc|srcdoc):(\d+):(\d+)/.exec(l)).find(Boolean);
    let place = at ? { path: ed.project.main, line: Number(at[1]), col: Number(at[2]) } : null;
    if (place && lineOffset(ed.project.mainText, place.line) >= ed.project.mainText.length) place = null;
    const text = m.text.replace(/^Uncaught /, '');
    ed.log(m.level, text, { source: 'page', stack: lines.map((l) => l.replace(/about:srcdoc/g, ed.project.main)).join('\n'), at: place });
    if (m.level === 'error' && ed.prefs.errorPause && ed.play === 'playing') this.pause();
  }

  /** A script loaded another scene, so the numbering of objects starts over. */
  private sceneSwitched(name: string): void {
    const n = ed.native!, i = n.blocks.findIndex((b) => b.name === name);
    if (i >= 0) { this.keep = null; n.open({ scene: i, stage: null }); this.order = []; walkNodes(n.resolved, (r) => this.order.push(r.id)); this.send({ c: 'xfAll' }); }
  }

  private tree(list: Sent[]): void {
    const n = ed.native;
    if (ed.play === 'stopped' || !n) return;
    if (!this.keep) this.keep = { roots: n.roots, byId: new Map(n.byId) };
    this.byId.clear(); this.toPage.clear(); this.toEditor.clear();
    const idOf = (s: Sent) => (s.i >= 0 ? this.order[s.i] ?? s.id : s.id), roots: GNode[] = [], alive = new Set<string>();
    for (const s of list) { this.toPage.set(idOf(s), s.id); this.toEditor.set(s.id, idOf(s)); }
    for (const s of list) {
      const id = idOf(s), base = this.keep.byId.get(id), parent = s.p ? this.byId.get(this.toEditor.get(s.p)!) ?? null : null;
      alive.add(id);
      const g: GNode = { id, name: s.n, active: s.a, activeInHierarchy: s.a && (!parent || parent.activeInHierarchy), isStatic: base?.isStatic ?? false, tag: s.tag, layer: s.layer, parent, children: [], comps: [], icon: base?.icon ?? (s.pf ? 'prefab' : 'gameobject'), prefab: base?.prefab ?? (s.pf ? { name: s.pf, isRoot: true, root: id } : parent?.prefab ? { ...parent.prefab, isRoot: false } : null), overrides: () => false };
      const seen = new Map<string, number>();
      g.comps = s.c.map(([type, enabled]) => { const nth = seen.get(type) ?? 0; seen.set(type, nth + 1); return this.comp(id, type, nth, enabled, base?.comps.filter((c) => c.type === type)[nth]); });
      (parent ? parent.children : roots).push(g);
      this.byId.set(id, g);
      if (s.i < 0 && s.pf && !this.spawned.has(id)) { this.spawned.add(id); n.world.spawnAs(id, s.pf); }
    }
    this.roots = roots;
    n.roots = roots; n.byId.clear(); for (const [k, v] of this.byId) n.byId.set(k, v);
    // Mirror removals and visibility in the Scene view.
    for (const [id, go] of [...n.world.byId]) if (!alive.has(id) && !go.destroyed) { if (this.spawned.delete(id)) n.world.remove(go); else go.object3D.visible = false; } else { const g = this.byId.get(id); if (g) go.object3D.visible = g.active && !ed.hidden.has(id); }
    const first = !this.active;
    this.active = true;
    if (first) this.watch();
    ed.emit('scene');
  }

  private comp(node: string, type: string, nth: number, enabled: boolean, base?: GComp): GComp {
    const def = componentDef(type) ?? null, live = () => this.values.get(node)?.comps?.filter((c: any) => c.type === type)[nth];
    const fields: PropDef[] = def?.props ?? ed.native?.scripts.get(type)?.fields ?? [];
    const props = () => { const t = live()?.types ?? {}, extra = Object.keys(t).filter((k) => !fields.some((f) => f.name === k)); return def ? fields : [...fields, ...extra.map((k): PropDef => ({ name: k, type: t[k], default: '', section: 'Private', tooltip: 'Not saved: only exists while playing.' }))]; };
    return {
      id: `${node}:${type}:${nth}`, type, label: base?.label ?? (def ? nicify(type) : `${nicify(type)} (Script)`), icon: def?.icon ?? 'script', def, isScript: !def, hasEnabled: def ? def.hasEnabled : true,
      get props() { return props(); }, get enabled() { return live()?.enabled ?? enabled; },
      get: (p) => { const raw = live()?.vals[p], d = props().find((x) => x.name === p); if (raw === undefined || !d) return base ? base.get(p) : d?.default; return parseValue(d, raw).value; },
      isSet: () => false, isOverride: () => false,
    };
  }

  private watch(): void { if (this.active) this.send({ c: 'watch', ids: ed.ids.map((id) => this.toPage.get(id)).filter(Boolean) }); }

  /** Shows live component values (light colours, ranges) in the Scene view too. */
  private apply(): void {
    const n = ed.native;
    if (!n) return;
    for (const id of ed.ids) {
      const go = n.world.byId.get(id), v = this.values.get(id);
      if (!go || !v) continue;
      for (const c of go.components) { const s = v.comps.find((x: any) => x.type === c.typeName); if (s && ['Light', 'Camera', 'TextMesh'].includes(c.typeName)) for (const [k, raw] of Object.entries<string>(s.vals)) { const d = componentDef(c.typeName)!.props.find((p) => p.name === k)!; if (d.type !== 'asset') c._setAttr(k, raw); } }
    }
  }

  private transforms(ids: string[], d: Float32Array): void {
    const n = ed.native;
    if (!n || ed.play === 'stopped') return;
    ids.forEach((pid, i) => { const o = n.world.byId.get(this.toEditor.get(pid) ?? pid)?.object3D; if (!o) return; const k = i * 10; o.position.set(d[k], d[k + 1], d[k + 2]); o.quaternion.set(d[k + 3], d[k + 4], d[k + 5], d[k + 6]); o.scale.set(d[k + 7], d[k + 8], d[k + 9]); });
    this.emit('frame');
    if (ed.ids.some((id) => ids.includes(this.toPage.get(id)!)) && performance.now() - this.lastSel > 90) { this.lastSel = performance.now(); ed.emit('selection'); }
  }
  private lastSel = 0;

  // ---------------------------------------------------------------- changing the running page

  transformOf(id: string): { position: number[]; rotation: number[]; scale: number[] } { const go = ed.native?.world.byId.get(id); const r = (v: number[]) => v.map((x) => Math.round(x * 1000) / 1000); return go ? { position: r(go.transform.position.toArray()), rotation: r(go.transform.rotation.toArray()), scale: r(go.transform.scale.toArray()) } : ed.backend?.kind === 'live' ? ed.backend.transformOf(id) : { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }; }
  setTransform(ids: string[], k: 'position' | 'rotation' | 'scale', v: number[]): void { for (const id of ids) this.send({ c: 'transform', id: this.toPage.get(id), k, v }); }
  setNode(ids: string[], attrs: Record<string, string | null>): void { for (const id of ids) this.send({ c: 'node', id: this.toPage.get(id), attrs }); }
  setProp(list: PropTarget[], prop: string, raw: string): void { for (const t of list) { const [type, nth] = t.comp.split(':').slice(-2); this.send({ c: 'set', id: this.toPage.get(t.node), type, nth: Number(nth), prop, raw }); } setTimeout(() => this.watch(), 30); }
  info(id: string): { speed: number } | null { return this.values.get(id)?.info ?? null; }
  componentMarkup(c: GComp): string { const node = c.id.split(':').slice(0, -2).join(':'), nth = Number(c.id.split(':').pop()), v = this.values.get(node)?.comps.filter((x: any) => x.type === c.type)[nth]?.vals ?? {}; return `<${c.type}${Object.entries<string>(v).filter(([k, s]) => { const d = c.props.find((p) => p.name === k); return d && s !== '' && d.section !== 'Private'; }).map(([k, s]) => ` ${k}="${encodeAttr(s)}"`).join('')}/>`; }
}

export const runtime = new Session();
