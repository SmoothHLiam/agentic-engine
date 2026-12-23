import type { ComponentType } from 'preact';
import { useLayoutEffect, useReducer, useRef, useState } from 'preact/hooks';
import { ed, store } from '../core/editor.ts';
import { Icon } from './icons.tsx';
import { beginDrag, useDrop, type Payload } from './dnd.tsx';
import { ask, openMenu, SEP, type MenuItem } from './overlay.tsx';
import { useEd } from './hooks.ts';

type Split = { k: 's'; dir: 'row' | 'col'; a: Node[]; z: number[] };
type Tabs = { k: 't'; tabs: string[]; on: string };
export type Node = Split | Tabs;
const T = (...tabs: string[]): Tabs => ({ k: 't', tabs, on: tabs[0] });
const S = (dir: 'row' | 'col', z: number[], ...a: Node[]): Split => ({ k: 's', dir, a, z });

export const LAYOUTS: Record<string, () => Node> = {
  Default: () => S('row', [0.77, 0.23], S('col', [0.66, 0.34], S('row', [0.21, 0.79], T('hierarchy'), T('scene', 'game')), T('project', 'console', 'animation')), T('inspector', 'lighting')),
  'Scene and HTML': () => S('row', [0.78, 0.22], S('col', [0.7, 0.3], S('row', [0.17, 0.45, 0.38], T('hierarchy'), T('scene', 'game'), T('code')), T('project', 'console', 'animation')), T('inspector', 'lighting')),
  '2 by 3': () => S('row', [0.44, 0.17, 0.17, 0.22], S('col', [0.5, 0.5], T('scene'), T('game')), T('hierarchy'), T('project', 'console', 'animation'), T('inspector', 'lighting')),
  Tall: () => S('row', [0.54, 0.22, 0.24], T('scene', 'game', 'code'), S('col', [0.5, 0.5], T('hierarchy'), T('project', 'console', 'animation')), T('inspector', 'lighting')),
  Wide: () => S('col', [0.62, 0.38], T('scene', 'game', 'code'), S('row', [0.25, 0.45, 0.3], T('hierarchy'), T('project', 'console', 'animation'), T('inspector', 'lighting'))),
  Compact: () => S('col', [0.52, 0.48], T('scene', 'game', 'code'), T('hierarchy', 'inspector', 'project', 'console', 'lighting', 'animation')),
};

export interface WinDef { title: string; icon: string; comp: ComponentType; menu?: () => MenuItem[] }
export const WINDOWS: Record<string, WinDef> = {};

class DockModel {
  root: Node = LAYOUTS.Default();
  name = 'Default';
  focus = 'scene';
  max: string | null = null;
  /** A tab is being dragged, so the drop zones are listening. */
  dragging = false;
  bump: () => void = () => {};

  load(): void {
    const s = store.get<{ root: Node; name: string } | null>('layout', null);
    if (innerWidth < 760) { this.root = LAYOUTS.Compact(); this.name = 'Compact'; } else if (s && valid(s.root)) { this.root = s.root; this.name = s.name; }
  }
  save(): void { if (innerWidth >= 760) store.set('layout', { root: this.root, name: this.name }); }
  changed(): void { this.save(); this.bump(); ed.emit('layout'); }
  use(name: string): void {
    const custom = store.get<Record<string, Node>>('layouts', {});
    this.root = custom[name] ? structuredClone(custom[name]) : LAYOUTS[name]?.() ?? LAYOUTS.Default();
    this.name = name; this.max = null;
    this.changed();
  }
  groups(n: Node = this.root): Tabs[] { return n.k === 't' ? [n] : n.a.flatMap((c) => this.groups(c)); }
  groupOf(id: string): Tabs | undefined { return this.groups().find((g) => g.tabs.includes(id)); }
  isOpen(id: string): boolean { return !!this.groupOf(id); }
  isVisible(id: string): boolean { return this.max ? this.max === id : this.groupOf(id)?.on === id; }

  /** Brings a window to the front, opening it if needed. */
  show(id: string, focus = true): void {
    let g = this.groupOf(id);
    if (!g) {
      if (id === 'code') { this.beside('scene', 'code'); g = this.groupOf(id); } else {
        const near: Record<string, string> = { game: 'scene', scene: 'game', lighting: 'inspector', console: 'project', animation: 'project', project: 'console', hierarchy: 'project', inspector: 'hierarchy' };
        g = this.groupOf(near[id] ?? 'scene') ?? this.groups()[0];
        g.tabs.push(id);
      }
    }
    g!.on = id;
    if (this.max && this.max !== id) this.max = null;
    if (focus) this.focus = id;
    this.changed();
  }
  /** Opens a window to the right of another. */
  private beside(of: string, id: string): void {
    const g = this.groupOf(of) ?? this.groupOf('game');
    if (!g || innerWidth < 760) { (g ?? this.groups()[0]).tabs.push(id); return; }
    this.split(g, 'right', id, 0.45);
  }
  close(id: string): void {
    const g = this.groupOf(id);
    if (!g || this.groups().reduce((n, x) => n + x.tabs.length, 0) < 2) return;
    const i = g.tabs.indexOf(id);
    g.tabs.splice(i, 1);
    if (g.on === id) g.on = g.tabs[Math.max(0, i - 1)] ?? '';
    if (this.max === id) this.max = null;
    this.root = prune(this.root)!;
    this.changed();
  }
  move(id: string, to: Tabs, where: 'center' | 'left' | 'right' | 'top' | 'bottom', index = 1e9): void {
    const from = this.groupOf(id);
    if (!from || (from === to && from.tabs.length === 1)) return;
    if (from === to && where === 'center') { const i = from.tabs.indexOf(id); from.tabs.splice(i, 1); to.tabs.splice(index > i ? index - 1 : index, 0, id); to.on = id; this.changed(); return; }
    from.tabs.splice(from.tabs.indexOf(id), 1);
    if (from.on === id) from.on = from.tabs[0] ?? '';
    if (where === 'center') { to.tabs.splice(index, 0, id); to.on = id; } else this.split(to, where, id, 0.4);
    this.root = prune(this.root)!;
    this.focus = id;
    this.changed();
  }
  private split(g: Tabs, where: 'left' | 'right' | 'top' | 'bottom', id: string, size: number): void {
    const dir = where === 'left' || where === 'right' ? 'row' : 'col', first = where === 'left' || where === 'top', fresh = T(id);
    const visit = (n: Node): Node => {
      if (n === g) return S(dir, first ? [size, 1 - size] : [1 - size, size], ...(first ? [fresh, g] : [g, fresh]));
      if (n.k === 't') return n;
      const i = n.a.indexOf(g);
      if (i >= 0 && n.dir === dir) { const z = n.z[i]; n.a.splice(first ? i : i + 1, 0, fresh); n.z.splice(i, 1, ...(first ? [z * size, z * (1 - size)] : [z * (1 - size), z * size])); return n; }
      n.a = n.a.map(visit);
      return n;
    };
    this.root = visit(this.root);
  }
  toggleMax(id: string): void { this.max = this.max ? null : id; this.changed(); }
}
function prune(n: Node): Node | null {
  if (n.k === 't') return n.tabs.length ? n : null;
  const keep = n.a.map((c, i) => ({ c: prune(c), z: n.z[i] })).filter((x) => x.c) as { c: Node; z: number }[];
  if (!keep.length) return null;
  if (keep.length === 1) return keep[0].c;
  const t = keep.reduce((s, x) => s + x.z, 0);
  n.a = keep.map((x) => x.c); n.z = keep.map((x) => x.z / t);
  return n;
}
function valid(n: any): boolean { return !!n && (n.k === 't' ? Array.isArray(n.tabs) && n.tabs.length > 0 && n.tabs.every((t: string) => WINDOWS[t]) : n.k === 's' && n.a?.length === n.z?.length && n.a.every(valid)); }

export const dock = new DockModel();

interface Rect { x: number; y: number; w: number; h: number }
const GAP = 3;

export function Dock() {
  const [, bump] = useReducer((n: number) => n + 1, 0), ref = useRef<HTMLDivElement>(null), [size, setSize] = useState({ w: 0, h: 0 });
  useEd('play', 'project');
  dock.bump = () => bump(0);
  useLayoutEffect(() => { const o = new ResizeObserver(() => { const r = ref.current!; setSize({ w: r.clientWidth, h: r.clientHeight }); }); o.observe(ref.current!); setSize({ w: ref.current!.clientWidth, h: ref.current!.clientHeight }); return () => o.disconnect(); }, []);

  const groups: { g: Tabs; r: Rect }[] = [], splits: { n: Split; i: number; r: Rect; span: number }[] = [];
  const place = (n: Node, r: Rect) => {
    if (n.k === 't') { groups.push({ g: n, r }); return; }
    const row = n.dir === 'row', total = (row ? r.w : r.h) - GAP * (n.a.length - 1);
    let p = row ? r.x : r.y;
    n.a.forEach((c, i) => {
      const len = i === n.a.length - 1 ? (row ? r.x + r.w : r.y + r.h) - p : Math.round(total * n.z[i]);
      place(c, row ? { x: p, y: r.y, w: len, h: r.h } : { x: r.x, y: p, w: r.w, h: len });
      p += len;
      if (i < n.a.length - 1) { splits.push({ n, i, span: total, r: row ? { x: p - 2, y: r.y, w: GAP + 4, h: r.h } : { x: r.x, y: p - 2, w: r.w, h: GAP + 4 } }); p += GAP; }
    });
  };
  const maxGroup = dock.max ? dock.groupOf(dock.max) : null;
  if (size.w) { if (maxGroup) groups.push({ g: maxGroup, r: { x: 0, y: 0, w: size.w, h: size.h } }); else place(dock.root, { x: 0, y: 0, w: size.w, h: size.h }); }
  const strip = innerWidth <= 760 ? 28 : 20;

  // Every open window stays mounted in one flat list. Moving a window never re-parents it,
  // because re-parenting an iframe or a canvas would reset it.
  const open = dock.groups().flatMap((g) => g.tabs);
  // A three.js page runs in the Game window even while that window is out of sight.
  if (ed.backend?.kind === 'live' && !open.includes('game')) open.push('game');
  open.sort();
  const rects = new Map<string, Rect>(), behind = groups.find(({ g }) => g.tabs.includes('game'))?.r ?? { x: 0, y: 0, w: 960, h: 560 };
  for (const { g, r } of groups) rects.set(g.on, { x: r.x, y: r.y + strip, w: r.w, h: r.h - strip });
  // Hidden, but laid out, so the page in it still has a size.
  const aside = (id: string) => (id === 'game' ? { left: behind.x, top: behind.y + strip, width: behind.w, height: Math.max(0, behind.h - strip), visibility: 'hidden', zIndex: -1 } : { display: 'none' });
  return <div ref={ref} class={`dock ${ed.play !== 'stopped' ? 'playing' : ''}`}>
    {open.map((id) => { const r = rects.get(id), W = WINDOWS[id].comp; return <div key={id} data-win={id} class={`win win-${id} ${dock.focus === id ? 'focuswin' : ''}`} style={r ? { left: r.x, top: r.y, width: r.w, height: Math.max(0, r.h) } : aside(id)} onPointerDownCapture={() => { if (dock.focus !== id) { dock.focus = id; bump(0); } }}><W /></div>; })}
    {groups.map(({ g, r }) => <Strip key={'s' + g.tabs.join()} g={g} r={r} h={strip} />)}
    {groups.map(({ g, r }) => <Zone key={'z' + g.tabs.join()} g={g} r={r} h={strip} />)}
    {splits.map(({ n, i, r, span }, k) => <div key={'d' + k} class={`split ${n.dir === 'row' ? 'h' : 'v'}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h }} onPointerDown={(e) => dragSplit(e, n, i, span)} />)}
  </div>;
}

function dragSplit(e: PointerEvent, n: Split, i: number, span: number): void {
  if (e.button !== 0) return;
  e.preventDefault();
  const row = n.dir === 'row', from = row ? e.clientX : e.clientY, a = n.z[i], b = n.z[i + 1], min = Math.min(0.45 * (a + b), 90 / span);
  const shield = document.createElement('div');
  shield.style.cssText = `position:fixed;inset:0;z-index:300;cursor:${row ? 'ew' : 'ns'}-resize`;
  document.body.append(shield);
  const mv = (ev: PointerEvent) => { const d = ((row ? ev.clientX : ev.clientY) - from) / span, x = Math.min(a + b - min, Math.max(min, a + d)); n.z[i] = x; n.z[i + 1] = a + b - x; dock.bump(); };
  const up = () => { shield.remove(); removeEventListener('pointermove', mv); removeEventListener('pointerup', up); dock.changed(); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}

function tabMenu(id: string): MenuItem[] {
  return [
    ...(WINDOWS[id].menu?.() ?? []), SEP,
    { label: dock.max === id ? 'Restore' : 'Maximize', key: 'Shift+Space', run: () => dock.toggleMax(id) },
    { label: 'Close Tab', disabled: dock.groups().flatMap((g) => g.tabs).length < 2, run: () => dock.close(id) },
    { label: 'Add Tab', sub: Object.entries(WINDOWS).map(([k, w]) => ({ label: w.title, icon: w.icon, checked: dock.isOpen(k), run: () => { if (dock.isOpen(k)) dock.show(k); else { dock.groupOf(id)!.tabs.push(k); dock.show(k); } } })) },
  ];
}

function Strip({ g, r, h }: { g: Tabs; r: Rect; h: number }) {
  const e = useEd('tool');
  return <div class={`strip ${g.tabs.includes(dock.focus) ? 'focus' : ''}`} role="tablist" style={{ left: r.x, top: r.y, width: r.w, height: h }} onContextMenu={(ev) => { ev.preventDefault(); openMenu(tabMenu(g.on), { x: ev.clientX, y: ev.clientY }); }}>
    {g.tabs.map((id) => <button key={id} role="tab" aria-selected={g.on === id} class={`tab ${g.on === id ? 'on' : ''}`} data-tab={id}
      onPointerDown={(ev) => { if (ev.button === 1) { ev.preventDefault(); dock.close(id); return; } if (ev.button === 0) { g.on = id; dock.focus = id; dock.changed(); beginDrag(ev, { type: 'tab', id }, WINDOWS[id].title, WINDOWS[id].icon, { onStart: () => { dock.dragging = true; dock.bump(); }, onEnd: () => { dock.dragging = false; dock.bump(); } }); } }}
      onDblClick={() => dock.toggleMax(id)} onContextMenu={(ev) => { ev.preventDefault(); ev.stopPropagation(); openMenu(tabMenu(id), { x: ev.clientX, y: ev.clientY }); }}>
      <Icon name={WINDOWS[id].icon} size={14} /><span class="clip">{WINDOWS[id].title}</span></button>)}
    <div class="icons">
      {g.on === 'inspector' && <button class={`ib ${e.locked ? 'on' : ''}`} title="Lock: keep showing this selection" onClick={() => { e.locked = !e.locked; e.emit('tool'); e.emit('selection'); }}><Icon name={e.locked ? 'lock' : 'unlock'} size={13} /></button>}
      <button class="ib" title="Window menu" aria-label={`${WINDOWS[g.on]?.title} menu`} onClick={(ev) => openMenu(tabMenu(g.on), ev.currentTarget)}><Icon name="kebab" size={13} /></button>
    </div>
  </div>;
}

/** Shows where a dragged tab will land. */
function Zone({ g, r, h }: { g: Tabs; r: Rect; h: number }) {
  const ref = useRef<HTMLDivElement>(null), [hint, setHint] = useState<Rect | null>(null), at = useRef<{ w: any; i: number }>({ w: 'center', i: 1e9 });
  useDrop(ref, {
    over(p: Payload, e) {
      if (p.type !== 'tab') return false;
      const b = ref.current!.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
      if (y < h) { const tabs = [...document.querySelectorAll<HTMLElement>('.strip .tab')].filter((t) => g.tabs.includes(t.dataset.tab!)); let i = tabs.findIndex((t) => { const q = t.getBoundingClientRect(); return e.clientX < q.left + q.width / 2; }); if (i < 0) i = tabs.length; at.current = { w: 'center', i }; const q = tabs[i]?.getBoundingClientRect() ?? null, last = tabs[tabs.length - 1]?.getBoundingClientRect(); setHint({ x: (q ? q.left : (last?.right ?? b.left)) - b.left - 1, y: 0, w: 3, h }); return true; }
      const fx = x / b.width, fy = (y - h) / (b.height - h), d = [['left', fx], ['right', 1 - fx], ['top', fy], ['bottom', 1 - fy]] as [string, number][], best = d.reduce((m, v) => (v[1] < m[1] ? v : m));
      const w = best[1] < 0.26 ? best[0] : 'center', H = b.height - h;
      at.current = { w, i: 1e9 };
      setHint(w === 'center' ? { x: 0, y: h, w: b.width, h: H } : w === 'left' ? { x: 0, y: h, w: b.width * 0.4, h: H } : w === 'right' ? { x: b.width * 0.6, y: h, w: b.width * 0.4, h: H } : w === 'top' ? { x: 0, y: h, w: b.width, h: H * 0.4 } : { x: 0, y: h + H * 0.6, w: b.width, h: H * 0.4 });
      return true;
    },
    leave: () => setHint(null),
    drop(p) { if (p.type === 'tab') dock.move(p.id, g, at.current.w, at.current.i); },
  });
  return <div ref={ref} class="over tabzone" style={{ left: r.x, top: r.y, width: r.w, height: r.h, zIndex: 30, pointerEvents: dock.dragging ? 'auto' : 'none' }}>{hint && <div class="drop-hint" style={{ left: hint.x, top: hint.y, width: hint.w, height: hint.h }} />}</div>;
}

export function layoutMenu(): MenuItem[] {
  const custom = store.get<Record<string, Node>>('layouts', {});
  return [
    ...Object.keys(LAYOUTS).map((n) => ({ label: n, checked: dock.name === n, run: () => dock.use(n) })), SEP,
    ...Object.keys(custom).map((n) => ({ label: n, checked: dock.name === n, run: () => dock.use(n) })), SEP,
    { label: 'Save Layout...', run: async () => { const n = await ask('Save Layout', 'My Layout', 'Name', 'Save'); if (n) { store.set('layouts', { ...custom, [n]: dock.root }); dock.name = n; dock.changed(); } } },
    { label: 'Delete Layout', disabled: !Object.keys(custom).length, sub: Object.keys(custom).map((n) => ({ label: n, run: () => { const c = { ...custom }; delete c[n]; store.set('layouts', c); if (dock.name === n) dock.use('Default'); } })) },
    { label: 'Reset Layout', run: () => dock.use(LAYOUTS[dock.name] ? dock.name : 'Default') },
  ];
}
