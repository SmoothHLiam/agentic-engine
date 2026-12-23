import * as THREE from 'three';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ed } from '../../core/editor.ts';
import type { LiveBackend } from '../../core/live.ts';
import { SceneView, setView, view, type Shading } from '../../scene/sceneview.ts';
import { Icon } from '../icons.tsx';
import { openMenu, openPopup, SEP } from '../overlay.tsx';
import { useDrop, type Payload } from '../dnd.tsx';
import { useEd } from '../hooks.ts';
import { assignMaterial, objectMenu, placeAsset } from './hierarchy.tsx';
import { edit } from '../../core/commands.ts';
import { dock } from '../dock.tsx';
import { NumberField } from '../fields.tsx';

const SHADE: [Shading, string][] = [['shaded', 'Shaded'], ['wireframe', 'Wireframe'], ['shadedWireframe', 'Shaded Wireframe']];

export function SceneWindow() {
  useEd('project', 'tool', 'play', 'selection', 'scene');
  const box = useRef<HTMLDivElement>(null), gl = useRef<HTMLCanvasElement>(null), ov = useRef<HTMLCanvasElement>(null), [, bump] = useState(0), [fail, setFail] = useState('');
  useEffect(() => {
    let v: SceneView, raf = 0;
    try { v = new SceneView(gl.current!, ov.current!); } catch { setFail('The Scene view needs WebGL 2, which this browser or device has turned off.'); return; }
    setView(v);
    v.onOverlay = () => bump((n) => n + 1);
    const size = () => { const r = box.current!; if (r.clientWidth) { v.resize(r.clientWidth, r.clientHeight); v.tick(performance.now()); } }, o = new ResizeObserver(size);
    o.observe(box.current!); size();
    const loop = (t: number) => { raf = requestAnimationFrame(loop); if (box.current?.clientWidth) v.tick(t); };
    raf = requestAnimationFrame(loop);
    if (ed.backend) ed.emit('project');
    return () => { cancelAnimationFrame(raf); o.disconnect(); };
  }, []);
  useDrop(box, {
    over(p: Payload, e) {
      if (!ed.native || ed.play !== 'stopped') return false;
      const r = box.current!.getBoundingClientRect(), on = (p.type === 'asset' && p.list[0].kind === 'material') || p.type === 'script';
      if (on) return !!view?.pick(e.clientX - r.left, e.clientY - r.top);
      return p.type === 'asset' && ['prefab', 'model', 'audio', 'texture'].includes(p.list[0].kind);
    },
    drop(p, e) {
      const r = box.current!.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, hit = view!.pick(x, y);
      edit(() => {
        if (p.type === 'script' && hit) { ed.native!.addComponent([hit.id], p.name); ed.select(hit.id); }
        if (p.type !== 'asset') return;
        if (p.list[0].kind === 'material') { if (hit) assignMaterial(hit.id, p.list[0].name); return; }
        for (const a of p.list) placeAsset(a.kind, a.name, null, view!.dropPoint(x, y).toArray());
      });
    },
  });
  const v = view, flip = (k: 'is2D' | 'lighting' | 'fx' | 'grid' | 'gizmos') => { if (!v) return; if (k === 'is2D') v.set2D(!v.is2D); else { (v as any)[k] = !(v as any)[k]; v.saveOptions(); } bump((n) => n + 1); };
  const stage = ed.native?.stage, pv = v?.preview, live = ed.backend?.kind === 'live' ? (ed.backend as LiveBackend) : null;
  return <>
    <div class="tbar">
      <button title="Draw mode" onClick={(e) => openMenu([{ head: 'Shading Mode' }, ...SHADE.map(([k, l]) => ({ label: l, checked: v?.shading === k, run: () => { v!.shading = k; v!.dirty = true; bump((n) => n + 1); } }))], e.currentTarget)} style={{ minWidth: 104 }}><span class="grow" style={{ textAlign: 'left' }}>{SHADE.find((s) => s[0] === (v?.shading ?? 'shaded'))![1]}</span><Icon name="down" size={10} /></button>
      <button class={v?.is2D ? 'on' : ''} aria-pressed={!!v?.is2D} title="2D view" onClick={() => flip('is2D')}>2D</button>
      <button class={v?.lighting ?? true ? 'on' : ''} aria-pressed={v?.lighting} title="Scene lighting" aria-label="Scene lighting" onClick={() => flip('lighting')}><Icon name="sun" size={14} /></button>
      <button class={v?.fx ?? true ? 'on' : ''} aria-pressed={v?.fx} title="Sky, fog and post effects" aria-label="Effects" onClick={() => flip('fx')}><Icon name="fx" size={14} /></button>
      {ed.hidden.size > 0 && <button title="Show everything that is hidden" onClick={() => { ed.hidden.clear(); ed.applyHidden(); }}><Icon name="eyeOff" size={13} />{ed.hidden.size}</button>}
      <button class={v?.grid ?? true ? 'on' : ''} aria-pressed={v?.grid} title="Grid" aria-label="Grid" onClick={() => flip('grid')}><Icon name="grid" size={14} /></button>
      <span class="sp" />
      <button class="l" title="Camera settings" aria-label="Camera settings" onClick={(e) => openPopup(() => <CameraSettings />, e.currentTarget, { w: 270, title: 'Scene Camera' })}><Icon name="camera" size={14} /><Icon name="down" size={9} /></button>
      <button class={v?.gizmos ?? true ? 'on' : ''} aria-pressed={v?.gizmos} onClick={() => flip('gizmos')}>Gizmos</button>
    </div>
    {stage && <div class="stagebar"><button onClick={() => ed.native!.open({ stage: null })}><Icon name="sceneAsset" size={13} />{ed.native!.sceneName}</button><Icon name="chevron" size={10} /><b class="row" style={{ gap: 3 }}><Icon name="prefab" size={13} />{stage}</b><span class="grow" /><button onClick={() => ed.native!.open({ stage: null })}>Back to scene</button></div>}
    {ed.backend?.blocked && ed.play === 'stopped' && <div class="banner"><Icon name="error" size={14} /><span class="grow">{ed.backend.blocked} Showing the last version that worked.</span><button class="btn" onClick={() => dock.show('code')}>Open HTML</button></div>}
    <div class="view" ref={box} onContextMenu={(e) => e.preventDefault()}>
      <canvas ref={gl} aria-label="Scene view" /><canvas ref={ov} style={{ pointerEvents: 'none' }} />
      {v && <button class="persp" title="Switch between perspective and isometric" onClick={() => { v.setOrtho(!v.ortho); }}>{v.ortho ? 'Iso' : 'Persp'}</button>}
      {pv && <div class="campv" style={{ left: pv.x - 1, top: pv.y - 1, width: pv.w + 2, height: pv.h + 2 }}><div class="clip">{pv.node.name}</div></div>}
      {v?.readout && <div class="readout" style={{ left: v.readout.x + 16, top: v.readout.y + 16 }}>{v.readout.text}</div>}
      {!ed.backend && !fail && <div class="note">{ed.project.files.size ? <><div>There's no 3D scene in <b>{ed.project.main}</b>.</div><div class="dim" style={{ maxWidth: 380 }}>The editor opens pages made with three.js, and pages with engine scene markup. This one still opens in the Game and HTML windows.</div></> : 'Open a project to start.'}</div>}
      {live && !live.ready && !fail && <div class="note">{live.waiting ? <><div>This page hasn't drawn a 3D scene yet.</div><div class="dim" style={{ maxWidth: 380 }}>If it has a start button, click it in the Game window. If something went wrong, the Console says what.</div></> : <div class="dim">Reading the page...</div>}</div>}
      {fail && <div class="note">{fail}</div>}
      <SceneMenu />
    </div>
  </>;
}

/** Right-click without moving opens the object menu, as in newer Unity versions. */
function SceneMenu() {
  useEffect(() => {
    let d: { x: number; y: number } | null = null;
    const c = view?.canvas;
    if (!c) return;
    const down = (e: PointerEvent) => { d = e.button === 2 && !e.altKey ? { x: e.clientX, y: e.clientY } : null; };
    const up = (e: PointerEvent) => { if (e.button !== 2 || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3) return; const r = c.getBoundingClientRect(), h = view!.pick(e.clientX - r.left, e.clientY - r.top); if (h && !ed.ids.includes(h.id)) ed.select(h.id); if (h) openMenu([{ label: 'Frame Selected', key: 'F', run: () => view!.frame() }, { label: 'Move To View', key: 'Ctrl+Alt+F', run: () => edit(() => view!.moveToView()) }, { label: 'Align With View', key: 'Ctrl+Shift+F', run: () => edit(() => view!.alignWithView()) }, SEP, ...objectMenu()], { x: e.clientX, y: e.clientY }); };
    c.addEventListener('pointerdown', down); c.addEventListener('pointerup', up);
    return () => { c.removeEventListener('pointerdown', down); c.removeEventListener('pointerup', up); };
  }, [!!view]);
  return null;
}

function CameraSettings() {
  const [, bump] = useState(0), v = view!, cam = v.cam as THREE.PerspectiveCamera, set = (fn: () => void) => { fn(); v.dirty = true; bump((n) => n + 1); };
  return <div style={{ padding: '6px 10px 10px' }}>
    <NumberField label="Field of View" value={(v as any).persp.fov} min={10} max={120} slider onChange={(n) => set(() => { (v as any).persp.fov = n; })} />
    <NumberField label="Fly Speed" value={ed.prefs.flySpeed} min={0.1} max={10} onChange={(n) => set(() => ed.pref('flySpeed', n))} />
    <NumberField label="Icon Size" value={ed.prefs.iconSize} min={0.2} max={3} slider onChange={(n) => set(() => ed.pref('iconSize', n))} />
    <NumberField label="Grid Size" value={ed.prefs.gridSize} min={0.01} onChange={(n) => set(() => ed.pref('gridSize', n))} />
    <div class="f"><span class="lb">Position</span><span class="ct dim">{cam.position.toArray().map((n) => n.toFixed(1)).join('  ')}</span></div>
  </div>;
}
