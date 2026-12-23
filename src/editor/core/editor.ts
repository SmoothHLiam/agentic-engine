import { Emitter } from './events.ts';
import { Project } from './project.ts';
import type { Backend, GNode } from './backend.ts';
import { NativeBackend, type AssetRef } from './native.ts';
import { lineCol, parseHtml } from '../../shared/markup.ts';
import { usesThree, validatePage } from '../../shared/validate.ts';

export type Tool = 'hand' | 'move' | 'rotate' | 'scale' | 'rect' | 'transform';
export type Sel =
  | { kind: 'nodes'; ids: string[] }
  | { kind: 'asset'; list: AssetRef[] }
  | { kind: 'file'; path: string }
  | { kind: 'script'; name: string }
  | { kind: 'scene' }
  | null;

export interface LogEntry {
  id: number;
  level: 'log' | 'warn' | 'error';
  text: string;
  stack: string;
  at: { path: string; line: number; col: number } | null;
  time: number;
  /** 'check' entries come from reading the file and are replaced when it changes. */
  source: 'page' | 'editor' | 'check';
  fix?: { label: string; run(): void };
}

export interface Prefs {
  codeSize: number; wrap: boolean; follow: boolean; moveSnap: number; rotateSnap: number; scaleSnap: number; gridSize: number; iconSize: number; flySpeed: number;
  clearOnPlay: boolean; errorPause: boolean; collapse: boolean; showLog: boolean; showWarn: boolean; showError: boolean; thumb: number; aspect: string; autosave: boolean; statsOn: boolean; muted: boolean; maximizeOnPlay: boolean;
}
const DEFAULTS: Prefs = {
  codeSize: 12, wrap: false, follow: true, moveSnap: 0.25, rotateSnap: 15, scaleSnap: 0.1, gridSize: 1, iconSize: 1, flySpeed: 1,
  clearOnPlay: true, errorPause: false, collapse: false, showLog: true, showWarn: true, showError: true, thumb: 64, aspect: 'Free Aspect', autosave: true, statsOn: false, muted: false, maximizeOnPlay: false,
};

export const store = {
  get<T>(k: string, d: T): T { try { const s = localStorage.getItem('agentic-engine:' + k); return s ? (JSON.parse(s) as T) : d; } catch { return d; } },
  set(k: string, v: unknown): void { try { localStorage.setItem('agentic-engine:' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

interface Events {
  project: void; scene: void; selection: void; play: void; console: void; tool: void; prefs: void; files: void; history: void; layout: void; assets: void; status: void; view: void;
  /** A three.js page has shown its scene for the first time. */
  opened: void;
  /** Ask the code window to show a place in a file. */
  reveal: { path: string; from: number; to?: number; focus?: boolean };
  /** Ask the Scene view to frame these objects. */
  frame: string[];
}

let logId = 0;

/** Everything the windows share: the open project, the selection, tools, play state and the console. */
export class Editor extends Emitter<Events> {
  project = new Project();
  backend: Backend | null = null;
  selection: Sel = null;
  tool: Tool = 'move';
  pivot: 'center' | 'pivot' = 'pivot';
  space: 'global' | 'local' = 'local';
  snap = false;
  play: 'stopped' | 'playing' | 'paused' = 'stopped';
  logs: LogEntry[] = [];
  prefs: Prefs = { ...DEFAULTS, ...store.get<Partial<Prefs>>('prefs', {}) };
  clipboard: { kind: 'nodes' | 'component'; markup: string; cut?: boolean } | null = null;
  hidden = new Set<string>();
  hiddenLayers = new Set<string>();
  locked = false;
  private offs: (() => void)[] = [];
  /** Creates the backend for plain three.js pages. Set by live.ts so this file doesn't depend on it. */
  makeLive: ((e: Editor) => Backend) | null = null;
  message = '';

  get native(): NativeBackend | null { return this.backend instanceof NativeBackend ? this.backend : null; }
  get ids(): string[] { return this.selection?.kind === 'nodes' ? this.selection.ids : []; }
  get nodes(): GNode[] { return this.ids.map((id) => this.backend?.byId.get(id)).filter(Boolean) as GNode[]; }
  /** The most recently selected object. */
  get active(): GNode | null { const n = this.nodes; return n[n.length - 1] ?? null; }

  // ---------------------------------------------------------------- opening

  open(p: Project): void {
    this.close();
    this.project = p;
    const html = parseHtml(p.mainText);
    this.logs = this.logs.filter((l) => l.source === 'editor');
    p.capture = () => ({ sel: this.selection && structuredClone(this.selection), back: (this.backend as any)?.state?.() });
    p.restore = (s) => { (this.backend as any)?.restore?.(s?.back); this.restoreSel = s ? s.sel : null; this.restoring = true; };
    this.backend = html.scenes.length ? new NativeBackend(p) : usesThree(html, p.mainText, [...p.files.values()]) && this.makeLive ? this.makeLive(this) : null;
    this.wire();
    this.selection = null;
    this.hidden.clear();
    this.emit('project'); this.emit('scene'); this.emit('selection'); this.emit('files'); this.emit('history');
    this.check();
  }
  private restoreSel: Sel = null;
  private restoring = false;

  private wire(): void {
    const n = this.native;
    this.offs.push(
      this.project.on('change', () => {
        if (this.restoring) { this.restoring = false; this.selection = this.restoreSel; this.prune(); this.emit('selection'); }
        this.emit('files'); this.scheduleCheck();
      }),
      this.project.on('files', () => this.emit('files')), this.project.on('history', () => this.emit('history')), this.project.on('saved', () => this.emit('files')),
    );
    if (n) {
      this.offs.push(n.events.on('change', () => { this.prune(); this.emit('scene'); }), n.events.on('stage', () => { this.select(null); this.emit('view'); }));
      n.world.onLog = (level, text) => this.log(level, text, { source: 'editor' });
      n.world.onAsset = () => this.emit('assets');
      n.world.hidden = this.hidden;
    }
  }
  close(): void { for (const f of this.offs.splice(0)) f(); (this.backend as any)?.dispose?.(); this.backend = null; this.project.dispose(); }

  /** Forgets selected objects that no longer exist. */
  private prune(): void {
    if (this.selection?.kind !== 'nodes' || !this.backend) return;
    const ids = this.selection.ids.filter((id) => this.backend!.byId.has(id));
    if (ids.length !== this.selection.ids.length) { this.selection = ids.length ? { kind: 'nodes', ids } : null; this.emit('selection'); }
  }

  // ---------------------------------------------------------------- selection

  select(ids: string[] | string | null, o: { add?: boolean; toggle?: boolean } = {}): void {
    const list = ids === null ? [] : Array.isArray(ids) ? ids : [ids];
    let next = list;
    if (o.toggle) { const cur = new Set(this.ids); for (const id of list) if (cur.has(id)) cur.delete(id); else cur.add(id); next = [...cur]; } else if (o.add) next = [...new Set([...this.ids.filter((x) => !list.includes(x)), ...list])];
    this.setSelection(next.length ? { kind: 'nodes', ids: next } : null);
  }
  setSelection(s: Sel): void {
    if (JSON.stringify(s) === JSON.stringify(this.selection)) return;
    this.selection = s;
    this.project.seal();
    this.emit('selection');
  }

  // ---------------------------------------------------------------- tools and preferences

  setTool(t: Tool): void { this.tool = t; this.emit('tool'); }
  set(k: 'pivot' | 'space' | 'snap', v: any): void { (this as any)[k] = v; this.emit('tool'); }
  pref<K extends keyof Prefs>(k: K, v: Prefs[K]): void { this.prefs[k] = v; store.set('prefs', this.prefs); this.emit('prefs'); }

  setHidden(ids: string[], hide: boolean): void {
    const each = (n: GNode | undefined) => { if (!n) return; if (hide) this.hidden.add(n.id); else this.hidden.delete(n.id); n.children.forEach(each); };
    ids.forEach((id) => each(this.backend?.byId.get(id)));
    this.applyHidden();
  }
  applyHidden(): void {
    const b = this.backend;
    if (!b) return;
    for (const n of b.byId.values()) { const o = b.object3D(n.id); if (o) o.visible = n.active && !this.hidden.has(n.id) && !this.hiddenLayers.has(n.layer); }
    this.emit('view'); this.emit('scene');
  }

  // ---------------------------------------------------------------- console

  log(level: LogEntry['level'], text: string, o: Partial<LogEntry> = {}): void {
    this.logs.push({ id: ++logId, level, text, stack: '', at: null, time: Date.now(), source: 'editor', ...o });
    if (this.logs.length > 3000) this.logs.splice(0, 500);
    this.emit('console');
  }
  clearConsole(): void { this.logs = this.logs.filter((l) => l.source === 'check'); this.emit('console'); }
  /** A short message that fades by itself. */
  notify: (text: string, level?: 'info' | 'warn' | 'error') => void = () => {};

  private timer = 0;
  private scheduleCheck(): void { clearTimeout(this.timer); this.timer = window.setTimeout(() => this.check(), 350); }
  /** Reads the page for mistakes and lists them in the console. */
  check(): void {
    const p = this.project, r = validatePage(p.mainText, [...p.files.values()].map((f) => ({ path: f.path, text: f.text })), p.main);
    const keep = this.logs.filter((l) => l.source !== 'check');
    const list = r.diagnostics.filter((d) => d.severity !== 'info' && !(r.kind === 'other')).slice(0, 200).map((d): LogEntry => {
      const path = d.path ?? p.main, lc = lineCol(p.text(path), d.from);
      return { id: ++logId, level: d.severity === 'error' ? 'error' : 'warn', text: d.message, stack: '', at: { path, line: lc.line, col: lc.col }, time: 0, source: 'check', fix: d.fix && { label: d.fix.label, run: () => p.edit(path, d.fix!.edits, { label: d.fix!.label }) } };
    });
    const same = JSON.stringify(list.map((l) => [l.text, l.at])) === JSON.stringify(this.logs.filter((l) => l.source === 'check').map((l) => [l.text, l.at]));
    this.diagnostics = r.diagnostics;
    if (!same) { this.logs = [...list, ...keep]; this.emit('console'); }
    this.emit('status');
  }
  diagnostics: ReturnType<typeof validatePage>['diagnostics'] = [];
  get scriptErrors(): number { return this.native?.scriptErrors.length ?? 0; }

  undo(): void { const l = this.project.undo(); if (l === null) this.notify('Nothing to undo'); }
  redo(): void { const l = this.project.redo(); if (l === null) this.notify('Nothing to redo'); }

  /** Shows where an object or component is written. */
  showSource(id: string, focus = false): void { const s = this.backend?.sourceOf(id); if (s) this.emit('reveal', { path: s.path, from: s.from, to: s.to, focus }); }
}

export const ed = new Editor();
if (typeof window !== 'undefined') (window as any).ed = ed;
