import { useEffect, useRef, useState } from 'preact/hooks';
import { ed, type Sel } from '../../core/editor.ts';
import type { AssetRef } from '../../core/native.ts';
import { ASSETS } from '../../../shared/schema.ts';
import { baseName } from '../../core/project.ts';
import { Icon } from '../icons.tsx';
import { openMenu, SEP, type MenuItem } from '../overlay.tsx';
import { beginDrag, useDrop, type Payload } from '../dnd.tsx';
import { useEd, hold } from '../hooks.ts';
import { Thumb } from '../fields.tsx';
import { assetMenu, duplicate, edit, remove } from '../../core/commands.ts';
import { dock } from '../dock.tsx';
import { Rename } from './hierarchy.tsx';
import { importFiles, pickImport } from '../../core/io.ts';

interface Item { key: string; name: string; kind: 'folder' | 'scene' | 'asset' | 'script' | 'file' | 'html'; icon: string; dir: string; ref?: AssetRef; path?: string; index?: number; thumb?: string; /** What the thumbnail shows, when that isn't the name. */ of?: string; pick?(): void; open?(): void }

/** Everything in the project as files and folders: real files, and what lives inside the page. */
function items(): Item[] {
  const n = ed.native, out: Item[] = [], p = ed.project, folders = new Set<string>();
  const folder = (d: string) => { const parts = d.split('/'); for (let i = 1; i <= parts.length; i++) { const f = parts.slice(0, i).join('/'); if (f && !folders.has(f)) { folders.add(f); out.push({ key: 'd:' + f, name: parts[i - 1], kind: 'folder', icon: 'folder', dir: parts.slice(0, i - 1).join('/') }); } } };
  if (n) {
    n.blocks.forEach((b, i) => { folder('Scenes'); out.push({ key: 's:' + i, name: b.name, kind: 'scene', icon: 'sceneAsset', dir: 'Scenes', index: i }); });
    for (const a of n.assets()) { const d = ASSETS.find((x) => x.kind === a.kind)!; folder(d.folder); out.push({ key: `a:${a.kind}:${a.name}`, name: a.name, kind: 'asset', icon: d.icon, dir: d.folder, ref: { kind: a.kind, name: a.name }, thumb: a.kind }); }
    for (const s of n.scripts.values()) { folder('Scripts'); out.push({ key: 'j:' + s.name, name: s.name, kind: 'script', icon: 'script', dir: 'Scripts', path: s.path }); }
  }
  for (const a of ((ed.backend as any)?.projectItems?.() ?? []) as Item[]) { folder(a.dir); out.push(a); }
  for (const f of p.files.values()) { const d = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''; if (d) folder(d); const h = /\.html?$/i.test(f.path); out.push({ key: 'f:' + f.path, name: baseName(f.path), kind: h ? 'html' : 'file', icon: h ? 'html' : /\.css$/i.test(f.path) ? 'css' : /\.m?js$/i.test(f.path) ? 'script' : f.mime.startsWith('image/') ? 'texture' : f.mime.startsWith('audio/') ? 'audioclip' : f.mime.startsWith('model/') ? 'model' : 'file', dir: d, path: f.path, thumb: f.mime.startsWith('image/') ? 'image' : undefined }); }
  const rank: Record<string, number> = { folder: 0, html: 1, scene: 2, asset: 3, script: 3, file: 4 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || a.name.localeCompare(b.name, undefined, { numeric: true }));
}
const selected = (i: Item): boolean => { const s = ed.selection; return !!s && ((s.kind === 'asset' && !!i.ref && s.list.some((a) => a.kind === i.ref!.kind && a.name === i.ref!.name)) || (s.kind === 'script' && i.kind === 'script' && s.name === i.name) || (s.kind === 'file' && s.path === i.path && i.kind !== 'script')); };

let naming: string | null = null;

export function ProjectWindow() {
  useEd('scene', 'files', 'selection', 'project', 'prefs', 'assets');
  const [dir, setDir] = useState(''), [q, setQ] = useState(''), [open, setOpen] = useState(new Set([''])), [side, setSide] = useState(170), [, bump] = useState(0), cells = useRef<HTMLDivElement>(null), all = items(), folders = all.filter((i) => i.kind === 'folder'), full = (i: Item) => (i.dir ? i.dir + '/' : '') + i.name;
  useEffect(() => { if (dir && !folders.some((f) => full(f) === dir)) setDir(''); });
  // Shows the folder of an asset that was selected somewhere else.
  const seen = useRef('');
  useEffect(() => { const s = ed.selection, k = JSON.stringify(s); if (k === seen.current) return; seen.current = k; if (s?.kind === 'asset' || s?.kind === 'script') { const i = all.find(selected); if (i && i.dir !== dir && !q) { setDir(i.dir); setOpen((o) => new Set([...o, ''])); } } });
  const list = q ? all.filter((i) => i.kind !== 'folder' && (/^t:/.test(q) ? (i.ref?.kind ?? i.kind).toLowerCase().includes(q.slice(2).toLowerCase()) : i.name.toLowerCase().includes(q.toLowerCase()))) : all.filter((i) => i.dir === dir), size = ed.prefs.thumb, small = size < 34, box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(800), narrow = innerWidth < 760 || width < 400;
  // With little room the folder tree steps aside, as in Unity's one-column layout.
  useEffect(() => { const o = new ResizeObserver(() => setWidth(box.current!.clientWidth)); o.observe(box.current!); return () => o.disconnect(); }, []);

  const select = (i: Item, add: boolean) => {
    if (i.kind === 'folder') return;
    if (i.pick) { i.pick(); return; }
    let s: Sel = null;
    if (i.ref) { const cur = ed.selection?.kind === 'asset' ? ed.selection.list : [], has = cur.some((a) => a.kind === i.ref!.kind && a.name === i.ref!.name); s = { kind: 'asset', list: add ? (has ? cur.filter((a) => !(a.kind === i.ref!.kind && a.name === i.ref!.name)) : [...cur, i.ref]) : [i.ref] }; if (!s.list.length) s = null; } else if (i.kind === 'script') s = { kind: 'script', name: i.name }; else if (i.kind === 'scene') s = i.index === ed.native?.active ? { kind: 'scene' } : null; else if (i.path) s = { kind: 'file', path: i.path };
    ed.setSelection(s);
  };
  const activate = (i: Item) => {
    const n = ed.native;
    if (i.open) { dock.show('code'); i.open(); return; }
    if (i.kind === 'folder') { setDir(full(i)); setOpen((o) => new Set([...o, i.dir])); setQ(''); } else if (i.kind === 'scene') { n!.open({ scene: i.index, stage: null }); ed.emit('project'); } else if (i.ref?.kind === 'prefab') n!.open({ stage: i.name });
    else if (i.ref?.kind === 'animation') { ed.setSelection({ kind: 'asset', list: [i.ref] }); dock.show('animation'); } else if (i.kind === 'script' && n?.scripts.get(i.name)) { const s = n.scripts.get(i.name)!; dock.show('code'); ed.emit('reveal', { path: s.path, from: s.from, to: s.to, focus: true }); } else if (i.kind === 'html' && i.path !== ed.project.main) { ed.project.main = i.path!; ed.open(ed.project); } else if (i.path && ed.project.files.get(i.path)?.text !== null) { dock.show('code'); ed.emit('reveal', { path: i.path, from: 0, focus: true }); }  };
  const menuFor = (i: Item | null): MenuItem[] => [
    { label: 'Create', sub: assetMenu((nm) => { naming = nm; }), disabled: !ed.native }, { label: 'Import New Asset...', disabled: !ed.native, run: () => void pickImport() }, SEP,
    ...(i ? [{ label: 'Open', run: () => activate(i) }, { label: 'Rename', key: 'F2', disabled: !(i.ref && ed.native) && i.kind !== 'scene', run: () => { naming = i.key; bump((x) => x + 1); } }, { label: 'Duplicate', key: 'Ctrl+D', disabled: !i.ref || !ed.native, run: duplicate }, { label: 'Delete', key: 'Delete', disabled: !(i.ref && ed.native) && !(i.kind === 'scene' && ed.native!.blocks.length > 1), run: () => { if (i.kind === 'scene') edit(() => ed.native!.removeScene(i.index!)); else remove(); } }, SEP,
      { label: 'Find in Scene', disabled: !i.pick && (!i.ref || !ed.native || !ed.native.usersOf(i.ref).length), run: () => (i.pick ? i.pick() : ed.select(ed.native!.usersOf(i.ref!))) }, { label: 'Show in HTML', disabled: !i.ref && !i.open && i.kind !== 'script', run: () => { const el = i.ref && ed.native?.assetEl(i.ref); if (el) { dock.show('code'); ed.emit('reveal', { path: ed.project.main, from: el.start, to: el.end, focus: true }); } else activate(i); } }] as MenuItem[] : []),
  ];
  const payload = (i: Item): (() => Payload | null) => () => { if (i.ref) { const s = ed.selection; return { type: 'asset', list: s?.kind === 'asset' && s.list.some((a) => a.name === i.ref!.name && a.kind === i.ref!.kind) ? s.list : [i.ref] }; } if (i.kind === 'script') return { type: 'script', name: i.name }; if (i.kind === 'file') return { type: 'file', path: i.path! }; return null; };
  const rename = (i: Item, v: string | null) => { naming = null; bump((x) => x + 1); if (!v || v === i.name || !ed.native) return; edit(() => { if (i.kind === 'scene') ed.native!.renameScene(i.index!, v); else if (i.ref) { if (ed.native!.assetEl({ kind: i.ref.kind, name: v })) { ed.notify(`"${v}" is already taken.`, 'warn'); return; } ed.native!.renameAsset(i.ref, v); ed.setSelection({ kind: 'asset', list: [{ kind: i.ref.kind, name: v }] }); } }); };
  const key = (e: KeyboardEvent) => { if ((e.target as Element).tagName === 'INPUT') return; const i = list.findIndex(selected), cols = small ? 1 : Math.max(1, Math.floor((cells.current!.clientWidth - 24) / (size + 34))), d = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols } as any)[e.key]; if (d) { const t = list[Math.max(0, Math.min(list.length - 1, i < 0 ? 0 : i + d))]; if (t) select(t, false); } else if (e.key === 'Enter' && list[i]) activate(list[i]); else if (e.key === 'F2' && list[i]) { naming = list[i].key; bump((x) => x + 1); } else if (e.key === 'Backspace' && dir) setDir(dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : ''); else return; e.preventDefault(); e.stopPropagation(); };
  const branch = (d: string, depth: number): any => folders.filter((f) => f.dir === d).map((f) => { const p = full(f), kids = folders.some((x) => x.dir === p), o = open.has(p); return <><div key={p} class={`tr ${dir === p && !q ? 'sel' : ''}`} style={{ position: 'relative', height: narrow ? 24 : 16, paddingLeft: 4 + depth * 14 }} onPointerDown={(e) => { if (e.button === 0) { setDir(p); setQ(''); } }} onDblClick={() => setOpen((s) => { const x = new Set(s); if (o) x.delete(p); else x.add(p); return x; })}><span class="fold" onPointerDown={(e) => { if (!kids) return; e.stopPropagation(); setOpen((s) => { const x = new Set(s); if (o) x.delete(p); else x.add(p); return x; }); }}>{kids && <Icon name={o ? 'down' : 'right'} />}</span><Icon name={dir === p ? 'folderOpen' : 'folder'} size={14} /><span class="clip">{f.name}</span></div>{kids && o && branch(p, depth + 1)}</>; });
  // Dragging an object in from the Hierarchy makes a prefab of it, as in Unity.
  const [taking, setTaking] = useState(false);
  useDrop(cells, {
    over: (p) => { const y = p.type === 'nodes' && !!ed.native && ed.play === 'stopped'; setTaking(y); return y; },
    leave: () => setTaking(false),
    drop: (p) => { setTaking(false); if (p.type !== 'nodes') return; edit(() => { const made = ed.native!.top(p.ids).map((id) => (ed.native!.byId.get(id)?.prefab ? null : ed.native!.makePrefab(id))).filter(Boolean) as string[]; if (!made.length) { ed.notify('That is already part of a prefab.', 'warn'); return; } setQ(''); setDir(ASSETS.find((a) => a.kind === 'prefab')!.folder); ed.setSelection({ kind: 'asset', list: made.map((name) => ({ kind: 'prefab', name })) }); }); },
  });
  const nameKey = (i: Item) => naming === i.key || (naming !== null && i.ref && naming === i.name);
  const mouse = (i: Item) => ({ onPointerDown: (e: PointerEvent) => { if ((e.target as Element).closest('input')) return; if (e.button === 2) { if (!selected(i)) select(i, false); return; } if (e.button === 0) { if (!selected(i) || e.ctrlKey || e.metaKey || e.shiftKey) select(i, e.ctrlKey || e.metaKey || e.shiftKey); beginDrag(e, payload(i), i.name, i.icon); } }, onDblClick: () => activate(i), onContextMenu: (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); openMenu(menuFor(i), { x: e.clientX, y: e.clientY }); } });
  const crumbs = dir ? dir.split('/') : [], selItem = all.find(selected);
  return <>
    <div class="tbar"><button aria-label="Create asset" title="Create" disabled={!ed.native} onClick={(e) => openMenu(assetMenu((nm) => { naming = nm; }), e.currentTarget)}><Icon name="plus" size={14} /><Icon name="down" size={9} /></button><span class="sp" /><label class="search" style={{ maxWidth: 380 }}><Icon name="search" size={12} /><input aria-label="Search assets" value={q} onInput={(e) => setQ(e.currentTarget.value)} onKeyDown={(e) => { hold(e); if (e.key === 'Escape') setQ(''); }} />{q && <button aria-label="Clear" onClick={() => setQ('')}><Icon name="close" size={10} /></button>}</label><button class="l" title="Import a picture, sound or model" onClick={() => void pickImport()} disabled={!ed.native}>Import</button></div>
    <div class="proj" ref={box}>
      {!narrow && <><div class="side tree" style={{ width: side, display: 'block' }} role="tree" aria-label="Folders"><div class={`tr ${!dir && !q ? 'sel' : ''}`} style={{ position: 'relative', height: 16, paddingLeft: 0 }} onPointerDown={() => { setDir(''); setQ(''); }}><span class="fold"><Icon name="down" /></span><Icon name="folderOpen" size={14} /><b>Assets</b></div>{branch('', 1)}</div>
        <div class="split h" style={{ position: 'relative', width: 4, marginLeft: -4 }} onPointerDown={(e) => { const x = e.clientX, w = side, el = e.currentTarget, mv = (v: PointerEvent) => setSide(Math.max(80, Math.min(420, w + v.clientX - x))), up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); }; el.setPointerCapture(e.pointerId); el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); }} /></>}
      <div class="main"><div class="crumb">{q ? <span>Results for "{q}"</span> : <><button onClick={() => setDir('')}>{crumbs.length ? 'Assets' : <b>Assets</b>}</button>{crumbs.map((c, i) => <><Icon name="chevron" size={9} /><button onClick={() => setDir(crumbs.slice(0, i + 1).join('/'))}>{i === crumbs.length - 1 ? <b>{c}</b> : c}</button></>)}</>}</div>
        <div ref={cells} class={`cells ${small ? 'list' : ''} ${taking ? 'drop-in' : ''}`} tabIndex={0} style={small ? undefined : { gridTemplateColumns: `repeat(auto-fill, ${size + 24}px)` }} onKeyDown={key} onPointerDown={(e) => { if (e.target === e.currentTarget && ed.selection?.kind !== 'nodes') ed.setSelection(null); cells.current!.focus({ preventScroll: true }); }} onContextMenu={(e) => { e.preventDefault(); openMenu(menuFor(null), { x: e.clientX, y: e.clientY }); }}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { if (ed.native && e.dataTransfer?.files.length && ![...e.dataTransfer.files].some((f) => /\.(html?|zip)$/i.test(f.name))) { e.preventDefault(); e.stopPropagation(); dispatchEvent(new CustomEvent('ae-drop-done')); void importFiles([...e.dataTransfer.files]); } }}>
          {list.map((i) => small ? <div key={i.key} class={`tr ${selected(i) ? 'sel' : ''}`} style={{ paddingLeft: 8 }} {...mouse(i)}><Icon name={i.icon} size={14} />{nameKey(i) ? <Rename value={i.name} done={(v) => rename(i, v)} /> : <span class="clip">{i.name}</span>}</div>
            : <div key={i.key} class={`cell ${selected(i) ? 'sel' : ''}`} title={i.name} {...mouse(i)}><div class="th" style={{ width: size, height: size }}>{i.thumb === 'image' ? <img src={ed.project.resolve(i.path!)} alt="" draggable={false} /> : i.thumb && ['material', 'texture', 'prefab', 'liveMaterial', 'liveObject'].includes(i.thumb) ? <Thumb kind={i.thumb} name={i.of ?? i.name} size={size} icon={i.icon} /> : <Icon name={i.icon} size={Math.round(size * 0.78)} />}</div>{nameKey(i) ? <Rename value={i.name} done={(v) => rename(i, v)} /> : <span class="nm">{i.name}</span>}</div>)}
          {!list.length && <div class="empty" style={{ gridColumn: '1 / -1' }}>{q ? 'Nothing matches.' : ed.project.files.size ? 'This folder is empty.' : 'No project open.'}</div>}</div></div></div>
    <div class="foot"><span class="grow clip">{selItem ? `Assets/${selItem.dir ? selItem.dir + '/' : ''}${selItem.name}` : ''}</span><input type="range" class="mini" aria-label="Icon size" min={16} max={128} value={size} onInput={(e) => ed.pref('thumb', Number(e.currentTarget.value))} /></div>
  </>;
}
