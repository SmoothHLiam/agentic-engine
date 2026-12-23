import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ed } from '../../core/editor.ts';
import type { MNode } from '../../../shared/markup.ts';
import { getAttr } from '../../../shared/markup.ts';
import { fmt, formatKeys, nicify, parseKeys, sampleKeys, type Key } from '../../../shared/values.ts';
import { applyCurve, wrapTime } from '../../../runtime/components/animation.ts';
import { componentDef } from '../../../shared/schema.ts';
import { Icon } from '../icons.tsx';
import { openMenu, SEP, type MenuItem } from '../overlay.tsx';
import { useEd } from '../hooks.ts';
import { Num, Select, mergeKey } from '../fields.tsx';
import { createAsset, edit } from '../../core/commands.ts';
import type { GNode } from '../../core/backend.ts';
import type { TransformEdit } from '../../core/backend.ts';

interface Row { el: MNode; path: string; property: string; keys: Key[]; ease: string }
const RH = 20, TOP = 22;
const FPS = 60, snap = (t: number) => Math.max(0, Math.round(t * FPS) / FPS);
const round = (v: number[]) => v.map((n) => Math.round(n * 1000) / 1000);

export function AnimationWindow() {
  useEd('scene', 'selection', 'project', 'play');
  const n = ed.native, [picked, setPicked] = useState(''), [time, setTime] = useState(0), [playing, setPlaying] = useState(false), [rec, setRec] = useState(false), [zoom, setZoom] = useState(160), [scroll, setScroll] = useState(0), [sel, setSel] = useState<{ row: number; key: number } | null>(null), cv = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), [size, setSize] = useState({ w: 400, h: 200 }), previewing = useRef(false), t = useRef(0);
  t.current = time;
  useEffect(() => { const o = new ResizeObserver(() => { const b = box.current; if (b) setSize({ w: b.clientWidth, h: b.clientHeight }); }); if (box.current) o.observe(box.current); return () => o.disconnect(); }, [!!n]);
  const clips = n?.assets().filter((a) => a.kind === 'animation').map((a) => a.name) ?? [], act = ed.active;
  const holder = (g: GNode | null): GNode | null => { for (let x = g; x; x = x.parent) if (x.comps.some((c) => c.type === 'Animation' && c.get('clip'))) return x; return null; };
  const host = holder(act), wanted = ed.selection?.kind === 'asset' && ed.selection.list[0].kind === 'animation' ? ed.selection.list[0].name : host?.comps.find((c) => c.type === 'Animation')!.get('clip'), clip = wanted && clips.includes(wanted) ? wanted : clips.includes(picked) ? picked : clips[0] ?? '';
  useEffect(() => { if (clip && clip !== picked) { setPicked(clip); setSel(null); } }, [clip]);
  const root = host && host.comps.some((c) => c.type === 'Animation' && c.get('clip') === clip) ? host : [...(n?.byId.values() ?? [])].find((g) => g.comps.some((c) => c.type === 'Animation' && c.get('clip') === clip)) ?? null;
  const el = clip && n ? n.assetEl({ kind: 'animation', name: clip }) : null, rows: Row[] = (el?.children ?? []).filter((c) => c.tag === 'curve').map((c) => ({ el: c, path: getAttr(c, 'path') ?? '', property: getAttr(c, 'property') ?? 'position', keys: parseKeys(getAttr(c, 'keys') ?? '0: 0') ?? [], ease: getAttr(c, 'ease') ?? 'smooth' }));
  const length = (el && Number(getAttr(el, 'length'))) || Math.max(0, ...rows.flatMap((r) => r.keys.map((k) => k.t))) || 1, wrap = (el && getAttr(el, 'wrapMode')) ?? 'loop';

  // ---- preview in the Scene view
  const pose = (at: number) => { const go = root && n?.world.byId.get(root.id); if (!go || ed.play !== 'stopped') return; previewing.current = true; for (const r of rows) applyCurve(go, r, at); ed.emit('view'); };
  const rest = () => { if (previewing.current && n && ed.play === 'stopped') { previewing.current = false; n.resetWorld(); ed.emit('view'); } };
  const go = (v: number) => { setTime(v); t.current = v; pose(v); };
  useEffect(() => { if (previewing.current || rec) pose(t.current); }, [ed.project.mainText]);
  useEffect(() => { if (!playing) return; let raf = 0, last = performance.now(), acc = t.current >= length ? 0 : t.current; const f = (now: number) => { acc += (now - last) / 1000; last = now; const w = wrapTime({ name: '', length, wrapMode: wrap, curves: [] }, acc); go(w.t); if (w.done) { setPlaying(false); return; } raf = requestAnimationFrame(f); }; raf = requestAnimationFrame(f); return () => cancelAnimationFrame(raf); }, [playing, clip, length, wrap]);
  useEffect(() => () => rest(), [clip, root?.id]);
  useEffect(() => ed.on('play', () => { setPlaying(false); setRec(false); previewing.current = false; }), []);

  // ---- editing
  const save = (list: { el: MNode; keys: Key[] }[], merge?: string) => { if (n) n.setCurves(list.map((x) => ({ el: x.el, attr: 'keys', value: formatKeys([...x.keys].sort((a, b) => a.t - b.t)) })), 'Edit Keys', merge); };
  const setKey = (r: Row, at: number, v: number[], merge?: string) => { const keys = r.keys.filter((k) => Math.abs(k.t - at) > 0.5 / FPS); keys.push({ t: at, v: round(v) }); save([{ el: r.el, keys }], merge); };
  const live = (path: string, property: string): number[] => { const g = root && n!.world.byId.get(root.id); let o: any = g; for (const p of path.split('/').filter(Boolean)) o = o?.children.find((c: any) => c.name === p); const [a, b] = property.split('.'); if (!o) return [0]; if (['position', 'rotation', 'scale'].includes(a)) { const v = o.transform[a]; return b ? [v[b]] : [v.x, v.y, v.z]; } const x = o.getComponent(a)?.[b]; return typeof x === 'number' ? [x] : typeof x === 'boolean' ? [x ? 1 : 0] : x?.isVector3 ? x.toArray() : x?.isColor ? (() => { const c: any = {}; x.getRGB(c, 'srgb'); return [c.r, c.g, c.b]; })() : [0]; };
  const addCurve = (path: string, property: string, at = 0, v = live(path, property)) => n!.addCurve(clip, `<curve${path ? ` path="${path.replace(/"/g, '&quot;')}"` : ''} property="${property}" keys="${formatKeys([{ t: at, v: round(v) }])}"/>`);
  const addKeyAll = () => edit(() => ed.project.group('Add Keys', () => { for (const r of rows) if (!sel || rows[sel.row] === r) setKey(r, snap(time), sampleKeys(r.keys, time, r.ease)); }));
  // While recording, moving an object writes a key at the playhead instead of changing the object.
  const rowsRef = useRef(rows); rowsRef.current = rows;
  useEffect(() => {
    if (!n) return;
    n.recorder = rec && root ? (list: TransformEdit[], merge?: string) => {
      const inside = list.map((x) => { const parts: string[] = []; let g = n.byId.get(x.id) ?? null; for (; g && g.id !== root.id; g = g.parent) parts.unshift(g.name); return g ? { x, path: parts.join('/') } : null; });
      if (inside.some((i) => !i)) return false;
      ed.project.group('Record', () => { for (const i of inside) for (const k of ['position', 'rotation', 'scale'] as const) { const v = i!.x[k]; if (!v) continue; const row = rowsRef.current.find((r) => r.path === i!.path && r.property === k); if (row) { setKey(row, snap(t.current), v); rowsRef.current = readRows(n.assetEl({ kind: 'animation', name: clip })); } else { const base = n.transformOf(i!.x.id)[k]; addCurve(i!.path, k, 0, t.current > 0.01 ? base : v); rowsRef.current = readRows(n.assetEl({ kind: 'animation', name: clip })); if (t.current > 0.01) { const r = rowsRef.current.find((q) => q.path === i!.path && q.property === k); if (r) setKey(r, snap(t.current), v); } } } }, merge ?? null);
      pose(t.current);
      return true;
    } : null;
    return () => { n.recorder = null; };
  }, [rec, root?.id, clip, n]);
  const addMenu = (): MenuItem[] => { if (!root) return [{ head: 'Add an Animation component that uses this clip first' }]; const each = (g: GNode, path: string): MenuItem => ({ label: g.name, icon: g.icon, sub: () => [...['position', 'rotation', 'scale'].map((p) => ({ label: nicify(p), disabled: rows.some((r) => r.path === path && r.property === p), run: () => edit(() => addCurve(path, p)) })), { label: 'Active', run: () => edit(() => addCurve(path, 'active', 0, [1])) }, SEP, ...g.comps.filter((c) => !c.isScript && componentDef(c.type)!.props.some((p) => ['number', 'color', 'vector3', 'boolean'].includes(p.type))).map((c) => ({ label: nicify(c.type), icon: c.icon, sub: componentDef(c.type)!.props.filter((p) => ['number', 'color', 'vector3', 'boolean'].includes(p.type)).map((p) => ({ label: p.label ?? nicify(p.name), run: () => edit(() => addCurve(path, `${c.type}.${p.name}`)) })) })), SEP, ...g.children.map((c) => each(c, path ? `${path}/${c.name}` : c.name))] }); return [each(root, '')]; };

  // ---- timeline
  const X = (s: number) => 12 + s * zoom - scroll, T = (x: number) => (x - 12 + scroll) / zoom;
  useLayoutEffect(() => {
    const c = cv.current;
    if (!c) return;
    const d = Math.min(2, devicePixelRatio || 1), g = c.getContext('2d')!;
    c.width = size.w * d; c.height = size.h * d; g.scale(d, d);
    g.fillStyle = '#2E2E2E'; g.fillRect(0, 0, size.w, size.h);
    g.fillStyle = '#383838'; g.fillRect(X(0), TOP, length * zoom, size.h);
    rows.forEach((_, i) => { if (i % 2) { g.fillStyle = 'rgba(255,255,255,.022)'; g.fillRect(0, TOP + i * RH, size.w, RH); } });
    const step = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10].find((s) => s * zoom > 52) ?? 20;
    g.fillStyle = '#404040'; g.fillRect(0, 0, size.w, TOP); g.font = '10px Inter'; g.textBaseline = 'middle';
    for (let s = Math.max(0, Math.floor(T(0) / step) * step); X(s) < size.w; s += step) { g.fillStyle = 'rgba(255,255,255,.09)'; g.fillRect(Math.round(X(s)), TOP, 1, size.h); g.fillStyle = '#A8A8A8'; g.fillRect(Math.round(X(s)), 14, 1, 8); g.fillText(fmt(s, 2) + 's', X(s) + 3, 9); }
    rows.forEach((r, i) => { const y = TOP + i * RH + RH / 2; if (r.keys.length > 1) { g.fillStyle = 'rgba(160,160,160,.28)'; g.fillRect(X(r.keys[0].t), y - 1.5, (r.keys[r.keys.length - 1].t - r.keys[0].t) * zoom, 3); } r.keys.forEach((k, j) => { const x = X(k.t), on = sel?.row === i && sel.key === j; g.beginPath(); g.moveTo(x, y - 5.5); g.lineTo(x + 5.5, y); g.lineTo(x, y + 5.5); g.lineTo(x - 5.5, y); g.closePath(); g.fillStyle = on ? '#6FA8E0' : '#C4C4C4'; g.fill(); g.strokeStyle = '#222'; g.lineWidth = 1; g.stroke(); }); });
    const x = Math.round(X(time)); g.fillStyle = rec ? '#FF5A4F' : '#fff'; g.fillRect(x, 0, 1, size.h); g.beginPath(); g.moveTo(x - 5, 0); g.lineTo(x + 6, 0); g.lineTo(x + 0.5, 9); g.fill();
  });
  const hit = (e: { clientX: number; clientY: number }) => { const b = cv.current!.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, row = Math.floor((y - TOP) / RH), r = rows[row]; return { x, y, row, key: y > TOP && r ? r.keys.findIndex((k) => Math.abs(X(k.t) - x) < 7) : -1 }; };
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const h = hit(e), c = cv.current!;
    c.setPointerCapture(e.pointerId); cv.current!.parentElement!.focus();
    if (h.key >= 0) { setSel({ row: h.row, key: h.key }); const m = mergeKey(), r = rows[h.row], from = r.keys[h.key], others = r.keys.filter((k) => k !== from); let last = from.t; const mv = (v: PointerEvent) => { const at = snap(T(v.clientX - c.getBoundingClientRect().left)); if (at === last || others.some((k) => Math.abs(k.t - at) < 0.5 / FPS)) return; last = at; const row = readRows(n!.assetEl({ kind: 'animation', name: clip }))[h.row], keys = [...others, { t: at, v: from.v }].sort((a, b) => a.t - b.t); save([{ el: row.el, keys }], m); setSel({ row: h.row, key: keys.findIndex((k) => k.t === at) }); }; const up = () => { c.removeEventListener('pointermove', mv); c.removeEventListener('pointerup', up); ed.project.seal(); }; if (ed.play === 'stopped' && !ed.backend?.blocked) c.addEventListener('pointermove', mv); c.addEventListener('pointerup', up); go(from.t); return; }
    if (h.y > TOP) setSel(null);
    setPlaying(false);
    const mv = (v: PointerEvent) => go(Math.min(Math.max(length, 60), snap(T(v.clientX - c.getBoundingClientRect().left)))), up = () => { c.removeEventListener('pointermove', mv); c.removeEventListener('pointerup', up); };
    mv(e); c.addEventListener('pointermove', mv); c.addEventListener('pointerup', up);
  };
  const removeKey = () => { if (!sel || !rows[sel.row]) return; const r = rows[sel.row]; edit(() => { if (r.keys.length < 2) n!.removeCurve(r.el); else save([{ el: r.el, keys: r.keys.filter((_, i) => i !== sel.key) }]); }); setSel(null); };
  if (!n) return <div class="empty">{ed.backend ? 'This page animates things in its own code.' : 'No scene open.'}</div>;
  if (!clip) return <div class="note" style={{ position: 'relative', flex: 1 }}><div>No animation clips yet.</div><button class="btn" onClick={() => createAsset('animation', (nm) => { if (act) edit(() => { n.addComponent([act.id], 'Animation', { clip: nm }); ed.select(act.id); }); })}>{act ? `Create a Clip for ${act.name}` : 'Create a Clip'}</button></div>;
  const k = sel && rows[sel.row]?.keys[sel.key];
  return <>
    <div class="tbar"><button class={rec ? 'on' : ''} aria-pressed={rec} disabled={!root || ed.play !== 'stopped'} title={root ? 'Record: move things and a key is written at the playhead' : 'No object uses this clip'} aria-label="Record" onClick={() => { setRec(!rec); if (!rec) pose(time); }} style={rec ? { background: '#8E2F29' } : undefined}><span style={{ width: 9, height: 9, borderRadius: 9, background: rec ? '#fff' : '#E0544A' }} /></button>
      <button aria-label="To start" title="To start" onClick={() => go(0)}><Icon name="step" size={12} class="flip" /></button><button class={playing ? 'on' : ''} aria-label={playing ? 'Stop' : 'Play clip'} disabled={!root} onClick={() => setPlaying(!playing)}><Icon name={playing ? 'pause' : 'play'} size={12} /></button><label class="lbl" style={{ width: 74 }}><Num label="Time" value={time} min={0} onChange={(v) => go(v)} digits={2} /></label>
      <button onClick={(e) => openMenu([...clips.map((c) => ({ label: c, checked: c === clip, run: () => { setPicked(c); ed.setSelection({ kind: 'asset', list: [{ kind: 'animation', name: c }] }); } })), SEP, { label: 'Create New Clip', run: () => createAsset('animation') }], e.currentTarget)} style={{ minWidth: 110 }}><span class="grow" style={{ textAlign: 'left' }}>{clip}</span><Icon name="down" size={10} /></button>
      <button title="Add a key at the playhead" aria-label="Add key" disabled={!rows.length} onClick={addKeyAll}><Icon name="key" size={12} /><Icon name="plus" size={9} /></button><span class="sp" />
      {k && <label class="lbl">{k.v.map((v, i) => <span key={i} style={{ width: 54 }}><Num label={`Value ${i + 1}`} value={v} onChange={(x, m) => { const r = rows[sel!.row]; save([{ el: r.el, keys: r.keys.map((q, j) => (j === sel!.key ? { t: q.t, v: q.v.map((o, a) => (a === i ? x : o)) } : q)) }], m); }} /></span>)}<button class="ib" aria-label="Delete key" onClick={removeKey}><Icon name="close" size={11} /></button></label>}
      <label class="lbl">Length<span style={{ width: 46 }}><Num label="Length" value={length} min={0.05} onChange={(v, m) => edit(() => n.setAsset({ kind: 'animation', name: clip }, 'length', v, { merge: m }))} digits={2} /></span></label></div>
    <div class="anim"><div class="props"><div style={{ height: TOP, borderBottom: '1px solid #2B2B2B', display: 'flex', alignItems: 'center', padding: '0 8px' }} class="clip dim">{root ? root.name : 'Not used by any object'}</div>
      {rows.map((r, i) => <div key={i} class="tr" style={{ position: 'relative', height: RH, paddingLeft: 8, background: sel?.row === i ? 'var(--select-off)' : undefined }}><span class="clip grow" title={`${r.path || root?.name || ''} : ${r.property}`}>{r.path ? r.path.split('/').pop() + ' : ' : ''}{nicify(r.property.replace('.', ' '))}</span><span style={{ width: 74 }}><Select label="Easing" value={r.ease} options={[{ value: 'smooth', label: 'Smooth' }, { value: 'linear', label: 'Linear' }, { value: 'constant', label: 'Step' }]} onChange={(v) => edit(() => n.setCurves([{ el: r.el, attr: 'ease', value: v === 'smooth' ? null : v }], 'Set Easing'))} /></span><button class="ib" aria-label="Remove property" onClick={() => edit(() => n.removeCurve(r.el))}><Icon name="close" size={10} /></button></div>)}
      <button class="btn" style={{ margin: '10px auto', display: 'flex' }} disabled={!root} onClick={(e) => openMenu(addMenu(), e.currentTarget)}>Add Property</button></div>
      <div class="time" ref={box} tabIndex={0} role="group" aria-label="Timeline. Arrow keys move the playhead, Delete removes the selected key." onKeyDown={(e) => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); removeKey(); } else if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); if (root) setPlaying(!playing); } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); go(snap(Math.max(0, time + (e.key === 'ArrowLeft' ? -1 : 1) / (e.shiftKey ? 10 : FPS)))); } }}
        onWheel={(e) => { e.preventDefault(); if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) { const b = box.current!.getBoundingClientRect(), at = T(e.clientX - b.left), z = Math.max(12, Math.min(1600, zoom * Math.exp(-e.deltaY * 0.002))); setZoom(z); setScroll(Math.max(0, 12 + at * z - (e.clientX - b.left))); } else setScroll(Math.max(0, scroll + e.deltaX)); }}>
        <canvas ref={cv} style={{ position: 'absolute', width: size.w, height: size.h, touchAction: 'none' }} onPointerDown={down} onDblClick={(e) => { const h = hit(e), r = rows[h.row]; if (r && h.key < 0 && h.y > TOP) edit(() => setKey(r, snap(T(h.x)), sampleKeys(r.keys, T(h.x), r.ease))); }} /></div></div>
  </>;
}
function readRows(el: MNode | null): Row[] { return (el?.children ?? []).filter((c) => c.tag === 'curve').map((c) => ({ el: c, path: getAttr(c, 'path') ?? '', property: getAttr(c, 'property') ?? 'position', keys: parseKeys(getAttr(c, 'keys') ?? '0: 0') ?? [], ease: getAttr(c, 'ease') ?? 'smooth' })); }
