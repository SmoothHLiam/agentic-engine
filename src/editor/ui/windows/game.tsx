import { useEffect, useRef, useState } from 'preact/hooks';
import { ed } from '../../core/editor.ts';
import { runtime } from '../../core/session.ts';
import { Icon } from '../icons.tsx';
import { ask, openMenu, SEP } from '../overlay.tsx';
import { useEd } from '../hooks.ts';
import { dock } from '../dock.tsx';
import { view } from '../../scene/sceneview.ts';
import { startScrub } from '../hooks.ts';

const ASPECTS: [string, number, number][] = [['Free Aspect', 0, 0], ['16:9', 16, 9], ['16:10', 16, 10], ['21:9', 21, 9], ['4:3', 4, 3], ['1:1', 1, 1], ['Full HD (1920x1080)', 1920, 1080], ['Laptop (1366x768)', 1366, 768], ['Tablet (1024x768)', 1024, 768], ['Phone (390x844)', 390, 844], ['Phone Landscape (844x390)', 844, 390]];

export function GameWindow() {
  useEd('play', 'project', 'prefs', 'layout');
  const box = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null), [size, setSize] = useState({ w: 0, h: 0 }), [zoom, setZoom] = useState(1), [pan, setPan] = useState({ x: 0, y: 0 }), [src, setSrc] = useState<{ html: string; key: number } | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const shown = dock.isVisible('game'), live = ed.backend?.kind === 'live', token = useRef(0), stale = useRef(true);

  const load = async () => {
    const t = ++token.current;
    stale.current = false; setErr('');
    if (!ed.project.files.size) { setSrc(null); return; }
    setBusy(true);
    try { const html = await runtime.html(ed.play === 'stopped' ? 'preview' : 'play'); if (t === token.current) setSrc({ html, key: t }); } catch (e) { if (t === token.current) { setErr(`The page couldn't be prepared: ${(e as Error).message}`); setBusy(false); } }
  };
  useEffect(() => {
    let timer = 0;
    // While editing, the preview follows the file. A running game is left alone until you stop it.
    const soon = (ms: number) => { clearTimeout(timer); timer = window.setTimeout(() => { if (ed.play !== 'stopped') return; stale.current = true; if (dock.isVisible('game') || ed.backend?.kind === 'live') void load(); }, ms); };
    const offs = [ed.on('project', () => { setPan({ x: 0, y: 0 }); stale.current = true; soon(0); }), ed.on('files', () => { if (ed.backend?.kind === 'live' ? (ed.backend as any).needsReload?.() : true) soon(500); }), ed.on('play', () => { if (ed.play === 'stopped') stale.current = true; }), runtime.on('reload', () => void load()), runtime.on('ready', () => { setBusy(false); if (ed.play !== 'stopped') frame.current?.focus(); }), ed.on('layout', () => { if (dock.isVisible('game') && stale.current && ed.play === 'stopped') void load(); })];
    if (ed.project.files.size) soon(0);
    return () => { offs.forEach((f) => f()); clearTimeout(timer); };
  }, []);
  useEffect(() => { const o = new ResizeObserver(() => { const r = box.current!; setSize({ w: r.clientWidth, h: r.clientHeight }); }); o.observe(box.current!); return () => o.disconnect(); }, []);
  useEffect(() => { runtime.frame = frame.current; }, [src?.key]);

  const custom = /^(\d+)x(\d+)$/.exec(ed.prefs.aspect), [, aw, ah] = custom ? ['', Number(custom[1]), Number(custom[2])] : ASPECTS.find((a) => a[0] === ed.prefs.aspect) ?? ASPECTS[0];
  const fixed = aw > 60, ratio = aw ? aw / ah : 0, W = Math.max(1, size.w), H = Math.max(1, size.h);
  const fitW = ratio ? Math.min(W, H * ratio) : W, fitH = ratio ? fitW / ratio : H, pageW = fixed ? aw : fitW, pageH = fixed ? ah : fitH, scale = (fitW / pageW) * zoom, vw = pageW * scale, vh = pageH * scale;
  useEffect(() => { if (view) { view.gameAspect = pageW / pageH; view.dirty = true; } }, [pageW, pageH]);
  const px = Math.max(-Math.max(0, vw - W) / 2, Math.min(Math.max(0, vw - W) / 2, pan.x)), py = Math.max(-Math.max(0, vh - H) / 2, Math.min(Math.max(0, vh - H) / 2, pan.y));
  return <>
    <div class="tbar">
      <button style={{ minWidth: 118 }} aria-haspopup="menu" title="Shape of the game screen" onClick={(e) => openMenu([...ASPECTS.map(([l]) => ({ label: l, checked: ed.prefs.aspect === l, run: () => ed.pref('aspect', l) })), SEP, { label: 'Custom Size...', checked: !!custom, run: async () => { const s = await ask('Custom Size', custom ? ed.prefs.aspect : '1280x720', 'Width x Height'); const m = s && /^(\d{2,5})\s*[x×*, ]\s*(\d{2,5})$/i.exec(s); if (m) ed.pref('aspect', `${m[1]}x${m[2]}`); else if (s) ed.notify('Write a size like 1280x720.', 'warn'); } }], e.currentTarget)}><span class="grow" style={{ textAlign: 'left' }}>{ed.prefs.aspect}</span><Icon name="down" size={10} /></button>
      <label class="lbl"><span onPointerDown={(e) => startScrub(e, (d) => setZoom((z) => Math.max(1, Math.min(5, z + d * 0.02))))}>Scale</span><input type="range" class="mini" aria-label="Scale" min={1} max={5} step={0.05} value={zoom} style={{ width: 70 }} onInput={(e) => setZoom(Number(e.currentTarget.value))} />{(scale / 1).toFixed(2).replace(/0$/, '')}x</label>
      <span class="sp" />
      <button class={`l ${ed.prefs.maximizeOnPlay ? 'on' : ''}`} aria-pressed={ed.prefs.maximizeOnPlay} onClick={() => ed.pref('maximizeOnPlay', !ed.prefs.maximizeOnPlay)}>Maximize On Play</button>
      <button class={ed.prefs.muted ? 'on' : ''} aria-pressed={ed.prefs.muted} onClick={() => runtime.mute(!ed.prefs.muted)}>Mute Audio</button>
      <button class={ed.prefs.statsOn ? 'on' : ''} aria-pressed={ed.prefs.statsOn} onClick={() => ed.pref('statsOn', !ed.prefs.statsOn)}>Stats</button>
      <button title="Reload the page" aria-label="Reload" disabled={!ed.project.files.size} onClick={() => void load()}><Icon name="refresh" size={13} /></button>
    </div>
    <div class="view" ref={box} style={{ background: '#282828' }} onPointerDown={(e) => { if (zoom > 1 && e.target === e.currentTarget) { const s = { x: e.clientX - px, y: e.clientY - py }, el = e.currentTarget, mv = (v: PointerEvent) => setPan({ x: v.clientX - s.x, y: v.clientY - s.y }), up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); }; el.setPointerCapture(e.pointerId); el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); } }}>
      {src && <div class="gwrap" style={{ left: (W - vw) / 2 + px, top: (H - vh) / 2 + py, width: vw, height: vh }}>
        <iframe key={src.key} ref={frame} title="Game" srcdoc={src.html} sandbox="allow-scripts allow-pointer-lock allow-modals allow-popups allow-forms" allow="autoplay; fullscreen; gamepad; accelerometer; gyroscope" style={{ width: pageW, height: pageH, transform: `scale(${scale})` }} onLoad={() => { runtime.frame = frame.current; setTimeout(() => setBusy(false), ed.native ? 3000 : 400); if (ed.play !== 'stopped') frame.current?.focus(); }} /></div>}
      {zoom > 1 && ed.play === 'stopped' && <div style={{ position: 'absolute', inset: 0, cursor: 'grab', touchAction: 'none' }} onPointerDown={(e) => { const s = { x: e.clientX - px, y: e.clientY - py }, el = e.currentTarget, mv = (v: PointerEvent) => setPan({ x: v.clientX - s.x, y: v.clientY - s.y }), up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); }; el.setPointerCapture(e.pointerId); el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); }} />}
      {ed.prefs.statsOn && src && <Stats />}
      {busy && shown && !src && <div class="note dim">Loading...</div>}
      {err && <div class="note"><Icon name="error" size={28} /><div>{err}</div><button class="btn" onClick={() => void load()}>Try Again</button></div>}
      {!src && !busy && !err && <div class="note dim">{ed.project.files.size ? '' : 'Open a project to see it here.'}</div>}
      {ed.native && src && ed.play === 'stopped' && !hasCamera() && <div class="note" style={{ pointerEvents: 'none' }}>No cameras rendering</div>}
    </div>
    {live && ed.play === 'stopped' && <div class="foot dim" style={{ height: 20 }}>Paused on its first frame while you edit. Press Play to run it.</div>}
  </>;
}
const hasCamera = () => [...(ed.backend?.byId.values() ?? [])].some((n) => n.activeInHierarchy && n.comps.some((c) => c.type === 'Camera' && c.enabled));

function Stats() {
  const [, bump] = useState(0);
  useEffect(() => runtime.on('stats', () => bump((n) => n + 1)), []);
  const s = runtime.stats, k = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n));
  if (!s) return null;
  return <div class="stats"><b>Statistics</b><h4>Graphics</h4><div><span>{ed.play === 'playing' ? `${s.fps.toFixed(1)} FPS` : 'Not running'}</span><span>{s.ms.toFixed(1)} ms script + render</span></div><div><span>Draw calls</span><span>{k(s.calls)}</span></div><div><span>Triangles</span><span>{k(s.tris)}</span></div><div><span>Shaders</span><span>{s.programs}</span></div><div><span>Geometries / Textures</span><span>{s.geometries} / {s.textures}</span></div><div><span>Screen</span><span>{s.w} x {s.h}</span></div>{s.objects !== undefined && <div><span>Objects</span><span>{s.objects}</span></div>}</div>;
}
