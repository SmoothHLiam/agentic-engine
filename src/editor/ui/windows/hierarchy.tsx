import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ed } from '../../core/editor.ts';
import type { GNode } from '../../core/backend.ts';
import { Icon } from '../icons.tsx';
import { openMenu, SEP, type MenuItem } from '../overlay.tsx';
import { beginDrag, useDrop, type Payload } from '../dnd.tsx';
import { useEd } from '../hooks.ts';
import { copy, copyForClaude, createMenu, duplicate, edit, groupSelection, paste, remove } from '../../core/commands.ts';
import { dock } from '../dock.tsx';

const ROW = () => (innerWidth <= 760 ? 24 : 16);
const expanded = new Set<string>();
let renaming: string | null = null;
let rerender = () => {};
/** Starts renaming the selected object in place. */
export function beginRename(): void { const n = ed.active; if (n) { renaming = n.id; dock.show('hierarchy', false); rerender(); } }

interface Row { n: GNode; depth: number; open: boolean; kids: boolean }

export function objectMenu(): MenuItem[] {
  const n = ed.active, native = ed.native, b = ed.backend, inst = n?.prefab && n.prefab.isRoot && !n.prefab.missing && native ? n : null;
  return [
    { label: 'Cut', key: 'Ctrl+X', disabled: !n || !native, run: () => copy(true) }, { label: 'Copy', key: 'Ctrl+C', disabled: !n || !native, run: () => copy() }, { label: 'Paste', key: 'Ctrl+V', disabled: ed.clipboard?.kind !== 'nodes', run: () => paste() }, { label: 'Paste As Child', disabled: ed.clipboard?.kind !== 'nodes' || !n, run: () => paste(n!.id) }, SEP,
    { label: 'Rename', key: 'F2', disabled: !n, run: beginRename }, { label: 'Duplicate', key: 'Ctrl+D', disabled: !n, run: duplicate }, { label: 'Delete', key: 'Delete', disabled: !n, run: remove }, SEP,
    { label: 'Select Children', disabled: !n?.children.length, run: () => { const ids: string[] = []; const v = (x: GNode) => { ids.push(x.id); x.children.forEach(v); }; ed.nodes.forEach(v); ed.select(ids); } },
    { label: 'Create Empty Parent', disabled: !n || !native, run: groupSelection }, SEP,
    ...(inst ? [{ label: 'Prefab', sub: [
      { label: 'Open Prefab', run: () => native!.open({ stage: inst.prefab!.name }) }, { label: 'Select Asset', run: () => { ed.setSelection({ kind: 'asset', list: [{ kind: 'prefab', name: inst.prefab!.name }] }); dock.show('project'); } }, { label: 'Select All Instances', run: () => ed.select(native!.instancesOf(inst.prefab!.name)) }, SEP,
      { label: 'Apply All Overrides', disabled: !native!.hasOverrides(inst.id), run: () => edit(() => native!.applyAll(inst.id)) }, { label: 'Revert All Overrides', disabled: !native!.hasOverrides(inst.id), run: () => edit(() => native!.revertAll(inst.id)) }, SEP, { label: 'Unpack', run: () => edit(() => native!.unpack(inst.id)) }] } as MenuItem] : []),
    ...(b?.kind === 'live' && n?.prefab ? [{ label: `Select All Made by ${n.prefab.name}`, run: () => ed.select((b as any).instancesOf(n.prefab!.name)) }] : []),
    { label: 'Create Prefab', disabled: !n || !native || !!n.prefab, run: () => edit(() => { const name = native!.makePrefab(n!.id); if (name) ed.notify(`Created the prefab "${name}"`); }) }, SEP,
    { label: 'Show in HTML', disabled: !n, run: () => { dock.show('code'); ed.showSource(n!.id, true); } }, { label: 'Copy for Claude Code', disabled: !n, run: copyForClaude }, SEP,
    ...createMenu(n?.id ?? null),
  ];
}

export function Hierarchy() {
  useEd('scene', 'selection', 'project', 'play');
  const [q, setQ] = useState(''), [, bump] = useState(0), box = useRef<HTMLDivElement>(null), [scroll, setScroll] = useState({ y: 0, h: 400 });
  rerender = () => bump((n) => n + 1);
  const b = ed.backend, h = ROW(), rows = useMemo(() => {
    const out: Row[] = [], s = q.trim().toLowerCase();
    const visit = (n: GNode, d: number) => {
      if (s) { const t = /^t:(.*)/.exec(s); if (t ? n.comps.some((c) => c.type.toLowerCase().includes(t[1])) : n.name.toLowerCase().includes(s)) out.push({ n, depth: 0, open: false, kids: false }); n.children.forEach((c) => visit(c, 0)); return; }
      const open = expanded.has(n.id);
      out.push({ n, depth: d, open, kids: n.children.length > 0 });
      if (open) n.children.forEach((c) => visit(c, d + 1));
    };
    b?.roots.forEach((r) => visit(r, 0));
    return out;
  }, [b?.roots, q, ed.play, expanded.size, renaming, scroll.y < -1]);

  // Opens the parents of whatever was just selected, and scrolls to it.
  const lastSel = useRef('');
  useEffect(() => {
    const a = ed.active, key = ed.ids.join();
    if (!a || key === lastSel.current) { lastSel.current = key; return; }
    lastSel.current = key;
    let grew = false;
    for (let p = a.parent; p; p = p.parent) if (!expanded.has(p.id)) { expanded.add(p.id); grew = true; }
    if (grew) bump((n) => n + 1);
    requestAnimationFrame(() => { const el = box.current, i = rowsRef.current.findIndex((r) => r.n.id === a.id); if (!el || i < 0) return; const y = (i + 1) * h; if (y < el.scrollTop + h) el.scrollTop = y - h * 2; else if (y + h > el.scrollTop + el.clientHeight) el.scrollTop = y - el.clientHeight + h * 2; });
  });
  const rowsRef = useRef(rows); rowsRef.current = rows;
  useEffect(() => { const el = box.current!, o = new ResizeObserver(() => setScroll({ y: el.scrollTop, h: el.clientHeight })); o.observe(el); return () => o.disconnect(); }, []);

  // Dropping between rows reorders; dropping on a row makes a child.
  const [drop, setDrop] = useState<{ i: number; where: 'in' | 'before' | 'after' } | null>(null);
  const locate = (e: PointerEvent) => { const r = box.current!.getBoundingClientRect(), y = e.clientY - r.top + box.current!.scrollTop - h, i = Math.floor(y / h), f = y / h - i; return i >= rows.length || y < 0 ? { i: y < 0 ? 0 : rows.length - 1, where: (y < 0 ? 'before' : 'after') as any, end: y >= 0 } : { i, where: (f < 0.25 ? 'before' : f > 0.75 && !(rows[i].open && rows[i].kids) ? 'after' : 'in') as any, end: false }; };
  useDrop(box, {
    over(p: Payload, e) { if (!ed.native || ed.play !== 'stopped' || q || !(p.type === 'nodes' || (p.type === 'asset' && ['prefab', 'model', 'material'].includes(p.list[0].kind)) || p.type === 'script')) return false; const l = locate(e); if (p.type === 'script' || (p.type === 'asset' && p.list[0].kind === 'material')) { if (l.end || !rows[l.i]) return false; l.where = 'in'; } setDrop(rows.length ? l : null); return true; },
    leave: () => setDrop(null),
    drop(p, e) {
      const n = ed.native!, l = locate(e), t = rows[l.i]?.n;
      setDrop(null);
      if (p.type === 'script') { edit(() => n.addComponent([t.id], p.name)); return; }
      if (p.type === 'asset' && p.list[0].kind === 'material') { edit(() => assignMaterial(t.id, p.list[0].name)); return; }
      const parent = l.end || !t ? null : l.where === 'in' ? t.id : t.parent?.id ?? null, sib = parent ? n.byId.get(parent)!.children : n.roots, index = l.where === 'in' || l.end || !t ? 1e9 : sib.indexOf(t) + (l.where === 'after' ? 1 : 0);
      if (p.type === 'nodes') edit(() => { const why = n.reparent(p.ids, parent, index); if (why) ed.notify(why, 'warn'); else if (parent) { expanded.add(parent); } });
      else if (p.type === 'asset') edit(() => { for (const a of p.list) placeAsset(a.kind, a.name, parent, null); });
    },
  });

  const click = (e: PointerEvent, r: Row) => {
    if (e.button === 2) { if (!ed.ids.includes(r.n.id)) ed.select(r.n.id); return; }
    if (e.shiftKey && ed.active) { const a = rows.findIndex((x) => x.n.id === ed.active!.id), z = rows.indexOf(r); if (a >= 0) { const s = rows.slice(Math.min(a, z), Math.max(a, z) + 1).map((x) => x.n.id); ed.select([...s.filter((x) => x !== ed.active!.id), ed.active!.id]); return; } }
    if (e.ctrlKey || e.metaKey) { ed.select(r.n.id, { toggle: true }); return; }
    const was = ed.ids.includes(r.n.id);
    if (!was) ed.select(r.n.id);
    beginDrag(e, () => ({ type: 'nodes', ids: ed.ids }), ed.ids.length > 1 ? `${ed.ids.length} objects` : r.n.name, r.n.icon);
    if (was && ed.ids.length > 1) addEventListener('pointerup', (u) => { if (Math.hypot(u.clientX - e.clientX, u.clientY - e.clientY) < 4) ed.select(r.n.id); }, { once: true });
  };
  const toggle = (e: MouseEvent, r: Row) => { e.stopPropagation(); const all = e.altKey, set = (n: GNode, v: boolean) => { if (v) expanded.add(n.id); else expanded.delete(n.id); if (all) n.children.forEach((c) => set(c, v)); }; set(r.n, !r.open); bump((n) => n + 1); };
  const key = (e: KeyboardEvent) => {
    if ((e.target as Element).tagName === 'INPUT') return;
    const i = rows.findIndex((r) => r.n.id === ed.active?.id), go = (k: number) => { const r = rows[Math.max(0, Math.min(rows.length - 1, k))]; if (r) ed.select(r.n.id, e.shiftKey ? { add: true } : {}); };
    if (e.key === 'ArrowDown') go(i + 1); else if (e.key === 'ArrowUp') go(i < 0 ? 0 : i - 1); else if (e.key === 'ArrowRight' && rows[i]) { if (rows[i].kids && !rows[i].open) { expanded.add(rows[i].n.id); bump((n) => n + 1); } else if (rows[i].kids) go(i + 1); } else if (e.key === 'ArrowLeft' && rows[i]) { if (rows[i].open) { expanded.delete(rows[i].n.id); bump((n) => n + 1); } else if (rows[i].n.parent) ed.select(rows[i].n.parent!.id); } else if (e.key === 'Home') go(0); else if (e.key === 'End') go(rows.length - 1); else return;
    e.preventDefault(); e.stopPropagation();
  };
  const first = Math.max(0, Math.floor(scroll.y / h) - 4), shown = rows.slice(first, first + Math.ceil(scroll.h / h) + 9), sceneSel = ed.selection?.kind === 'scene';
  const scenes = ed.native?.blocks ?? [], title = ed.native?.stage ?? b?.sceneName ?? '';
  return <>
    <div class="tbar"><button title="Create" aria-label="Create" onClick={(e) => openMenu(createMenu(ed.play === 'stopped' ? null : null), e.currentTarget)}><Icon name="plus" size={14} /><Icon name="down" size={9} /></button>
      <label class="search"><Icon name="search" size={12} /><input placeholder="All" aria-label="Search the hierarchy" value={q} onInput={(e) => setQ(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setQ(''); e.currentTarget.blur(); } e.stopPropagation(); }} />{q && <button aria-label="Clear" onClick={() => setQ('')}><Icon name="close" size={10} /></button>}</label></div>
    <div class="tree" ref={box} tabIndex={0} role="tree" aria-label="Hierarchy" onKeyDown={key} onScroll={(e) => setScroll({ y: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })}
      onPointerDown={(e) => { if (e.target === e.currentTarget || (e.target as Element).classList.contains('inner')) { if (e.button === 0) ed.select(null); } }}
      onContextMenu={(e) => { e.preventDefault(); const on = (e.target as Element).closest('.tr[data-id]'); if (!on) ed.select(null); openMenu(on ? objectMenu() : [{ label: 'Paste', key: 'Ctrl+V', disabled: ed.clipboard?.kind !== 'nodes', run: () => paste(null) }, SEP, ...createMenu(null)], { x: e.clientX, y: e.clientY }); }}>
      {!b && <div class="empty">No scene open.</div>}
      {b && <div class="inner" style={{ height: (rows.length + 1) * h + 30 }}>
        <div class={`tr scene-row ${sceneSel ? 'sel' : ''}`} style={{ top: 0, height: h }} onPointerDown={(e) => { if (e.button === 0) ed.setSelection({ kind: 'scene' }); }}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); openMenu(sceneMenu(), { x: e.clientX, y: e.clientY }); }}>
          <span class="fold"><Icon name="down" /></span><Icon name={ed.native?.stage ? 'prefab' : 'sceneAsset'} size={14} /><span class="clip">{title}{ed.project.dirty ? '*' : ''}</span>
          {scenes.length > 0 && <button class="more" aria-label="Scene menu" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => openMenu(sceneMenu(), e.currentTarget)}><Icon name="kebab" /></button>}</div>
        {shown.map((r, k) => { const i = first + k, n = r.n, sel = ed.ids.includes(n.id), hid = ed.hidden.has(n.id); return <div key={n.id} data-id={n.id} role="treeitem" aria-selected={sel} aria-level={r.depth + 1}
          class={`tr ${sel ? 'sel hot' : ''} ${n.activeInHierarchy ? '' : 'off'} ${n.prefab && !n.prefab.missing ? 'pf' : ''} ${n.prefab?.missing ? 'missing' : ''} ${drop?.i === i && drop.where === 'in' ? 'drop-in' : ''}`} style={{ top: (i + 1) * h, height: h, paddingLeft: 14 + r.depth * 14 }}
          onPointerDown={(e) => { if ((e.target as Element).closest('button, input, .fold')) return; box.current!.focus({ preventScroll: true }); click(e, r); }} onDblClick={(e) => { if (!(e.target as Element).closest('.fold, button')) ed.emit('frame', [n.id]); }}>
          <button class={`vis ${hid ? '' : 'auto'}`} title={hid ? 'Show in the Scene view' : 'Hide in the Scene view only'} aria-label="Scene visibility" onClick={() => ed.setHidden([n.id], !hid)}><Icon name={hid ? 'eyeOff' : 'eye'} /></button>
          <span class="fold" onPointerDown={(e) => r.kids && toggle(e, r)}>{r.kids && <Icon name={r.open ? 'down' : 'right'} />}</span><Icon name={n.icon} size={14} />
          {renaming === n.id ? <Rename value={n.name} done={(v) => { renaming = null; bump((x) => x + 1); if (v && v !== n.name) edit(() => ed.backend!.setNode([n.id], { name: v }, 'Rename')); }} /> : <span class="clip">{n.name}</span>}
          {n.prefab?.isRoot && !n.prefab.missing && ed.native && ed.play === 'stopped' && <button class="more" title="Open Prefab" aria-label="Open Prefab" onClick={() => ed.native!.open({ stage: n.prefab!.name })}><Icon name="chevron" /></button>}
        </div>; })}
        {drop && drop.where !== 'in' && <div class="insert" style={{ top: (drop.i + (drop.where === 'after' ? 2 : 1)) * h - 1, left: 22 + (rows[drop.i]?.depth ?? 0) * 14, right: 4 }} />}
      </div>}
    </div>
  </>;
}

export function Rename({ value, done }: { value: string; done(v: string | null): void }) {
  const ref = useRef<HTMLInputElement>(null), sent = useRef(false), send = (v: string | null) => { if (!sent.current) { sent.current = true; done(v?.trim() || null); } };
  useEffect(() => { ref.current!.focus(); ref.current!.select(); }, []);
  return <input ref={ref} class="ren" defaultValue={value} aria-label="Name" onPointerDown={(e) => e.stopPropagation()} onBlur={(e) => send(e.currentTarget.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') send(e.currentTarget.value); if (e.key === 'Escape') send(null); }} />;
}

function sceneMenu(): MenuItem[] {
  const n = ed.native;
  if (!n) return [{ label: 'Scene Settings', run: () => ed.setSelection({ kind: 'scene' }) }];
  return [...n.blocks.map((s, i) => ({ label: s.name, checked: i === n.active && !n.stage, run: () => { n.open({ scene: i, stage: null }); ed.emit('project'); } })), SEP, { label: 'Scene Settings', run: () => ed.setSelection({ kind: 'scene' }) }, { label: 'Lighting Settings', run: () => dock.show('lighting') }];
}

export function assignMaterial(id: string, name: string): void { const n = ed.native!, c = n.byId.get(id)?.comps.find((x) => x.type === 'MeshRenderer'); if (c) n.setProp([{ node: id, comp: c.id }], 'material', name, { label: 'Assign Material' }); else ed.notify('That object has no Mesh Renderer to put a material on.', 'warn'); }

/** Puts a project asset into the scene. */
export function placeAsset(kind: string, name: string, parent: string | null, at: number[] | null): void {
  const n = ed.native!, pos = at ? ` position="${at.map((x) => Math.round(x * 100) / 100).join(' ')}"` : '', nm = n.uniqueName(name.split('/').pop()!.replace(/\.\w+$/, ''), parent), q = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  let id = '';
  if (kind === 'prefab') id = n.create(`<object prefab="${q(name)}" name="${q(nm)}"${pos}/>`, parent, 'Place Prefab');
  else if (kind === 'model') id = n.create(`<object name="${q(nm)}"${pos}>\n  <Model src="${q(name)}"/>\n</object>`, parent, 'Place Model');
  else if (kind === 'audio') id = n.create(`<object name="${q(nm)}"${pos}>\n  <AudioSource clip="${q(name)}"/>\n</object>`, parent, 'Place Audio');
  else if (kind === 'texture') id = n.create(`<object name="${q(nm)}"${pos}>\n  <SpriteRenderer sprite="${q(name)}"/>\n</object>`, parent, 'Place Sprite');
  if (id) ed.select(id);
}
