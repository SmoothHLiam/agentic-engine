import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { fmt, formatColor, formatValue, nicify, parseColor, parseValue, sampleGradient, sampleKeys, type AssetKind, type GradientKey, type Key, type PropDef, type Rgba } from '../../shared/values.ts';
import { evalMath } from '../../shared/math.ts';
import { SHAPES, assetDef, ASSETS } from '../../shared/schema.ts';
import { ed } from '../core/editor.ts';
import { Icon } from './icons.tsx';
import { openMenu, openPopup, type MenuItem } from './overlay.tsx';
import { startScrub, hold } from './hooks.ts';
import { useDrop, type Payload } from './dnd.tsx';
import { thumbnail } from '../scene/previews.ts';
import { dock } from './dock.tsx';

let keys = 0;
/** A new undo group: one drag, or one visit to a text field. */
export const mergeKey = () => 'f' + ++keys;

export interface RowProps { label?: string; tip?: string; ov?: boolean; bad?: string; indent?: boolean; top?: boolean; onLabelDown?: (e: PointerEvent) => void; menu?: () => MenuItem[]; children: ComponentChildren }
export function Row({ label, tip, ov, bad, indent, top, onLabelDown, menu, children }: RowProps) {
  return <div class={`f ${ov ? 'ov' : ''} ${bad ? 'bad' : ''} ${indent ? 'ind' : ''} ${top ? 'top' : ''}`} title={bad} onContextMenu={menu && ((e) => { e.preventDefault(); e.stopPropagation(); openMenu(menu(), { x: e.clientX, y: e.clientY }); })}>
    {label !== undefined && <span class={`lb ${onLabelDown ? 'drag' : ''}`} title={tip} onPointerDown={onLabelDown}>{label}</span>}<div class="ct">{children}</div></div>;
}

const step = (v: number) => Math.max(1, Math.sqrt(Math.abs(v))) * 0.03;

export interface NumProps { value: number; onChange(v: number, merge?: string): void; min?: number; max?: number; int?: boolean; mixed?: boolean; label?: string; class?: string; digits?: number }
/** The first click selects everything, ready to be typed over. Later clicks place the caret. */
const takeAll = (e: MouseEvent) => { const t = e.currentTarget as HTMLInputElement; if (e.button || document.activeElement === t) return; e.preventDefault(); t.focus(); t.select(); };
/** Undo in a field undoes the last change to the scene, not the last letter. */
const undoKey = (e: KeyboardEvent): boolean => { const k = e.key.toLowerCase(); if (!(e.ctrlKey || e.metaKey) || (k !== 'z' && k !== 'y')) return false; e.preventDefault(); if (k === 'y' || e.shiftKey) ed.redo(); else ed.undo(); return true; };

/** A number box. Accepts arithmetic, and arrow keys nudge it. */
export function Num({ value, onChange, min = -Infinity, max = Infinity, int, mixed, label, digits = 5 }: NumProps) {
  const [text, setText] = useState<string | null>(null), merge = useRef(''), start = useRef(value), clamp = (n: number) => { const c = Math.min(max, Math.max(min, n)); return int ? Math.round(c) : c; };
  const commit = (s: string) => { const n = evalMath(s, start.current); if (n !== null && clamp(n) !== value) onChange(clamp(n), merge.current); };
  return <input class="in" inputMode="decimal" aria-label={label} value={text ?? (mixed ? '—' : fmt(value, digits))} onFocus={(e) => { merge.current = mergeKey(); start.current = value; setText(mixed ? '' : fmt(value, digits)); e.currentTarget.select(); }} onMouseDown={takeAll}
    onInput={(e) => { setText(e.currentTarget.value); if (/^-?\d*\.?\d+$/.test(e.currentTarget.value.trim())) commit(e.currentTarget.value); }} onBlur={(e) => { commit(e.currentTarget.value); setText(null); ed.project.seal(); }}
    onKeyDown={(e) => { hold(e); if (undoKey(e)) { setText(null); merge.current = mergeKey(); } else if (e.key === 'Enter') { commit(e.currentTarget.value); e.currentTarget.select(); setText(null); requestAnimationFrame(() => setText(null)); } else if (e.key === 'Escape') { onChange(start.current, merge.current); setText(null); e.currentTarget.blur(); } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const d = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1) * (int ? 1 : Math.abs(value) < 2 && max <= 1 ? 0.05 : 1), n = clamp(Math.round((value + d) * 1e5) / 1e5); setText(fmt(n, digits)); onChange(n, merge.current); } }} />;
}

export function scrub(e: PointerEvent, value: number, onChange: (v: number, merge: string) => void, o: { min?: number; max?: number; int?: boolean } = {}): void {
  const m = mergeKey(), s = o.int ? 0.06 : step(value) * (o.max !== undefined && o.min !== undefined ? Math.min(1, (o.max - o.min) / 8) : 1), dig = Math.max(0, Math.ceil(-Math.log10(s)));
  let v = value;
  startScrub(e, (px, rate) => { v += px * s * rate; const c = Math.min(o.max ?? Infinity, Math.max(o.min ?? -Infinity, v)); onChange(o.int ? Math.round(c) : Number(c.toFixed(dig)), m); }, () => ed.project.seal());
}

export function NumberField({ label, value, onChange, min, max, slider, int, mixed, tip, ov, bad, menu, indent }: NumProps & { slider?: boolean; tip?: string; ov?: boolean; bad?: string; menu?: () => MenuItem[]; indent?: boolean }) {
  const m = useRef('');
  return <Row label={label} tip={tip} ov={ov} bad={bad} menu={menu} indent={indent} onLabelDown={(e) => scrub(e, value, onChange, { min, max, int })}>
    {slider && min !== undefined && max !== undefined
      ? <div class="sl"><input type="range" aria-label={label} min={min} max={max} step={int ? 1 : (max - min) / 200} value={value} onPointerDown={() => { m.current = mergeKey(); }} onInput={(e) => onChange(Number(Number(e.currentTarget.value).toFixed(3)), m.current || (m.current = mergeKey()))} onChange={() => { ed.project.seal(); }} onKeyDown={hold} /><Num value={value} onChange={onChange} min={min} max={max} int={int} mixed={mixed} label={label} digits={3} /></div>
      : <Num value={value} onChange={onChange} min={min} max={max} int={int} mixed={mixed} label={label} />}
  </Row>;
}

export function Check({ value, onChange, mixed, label, disabled }: { value: boolean; onChange(v: boolean): void; mixed?: boolean; label?: string; disabled?: boolean }) {
  return <button class={`ck ${mixed ? 'mix' : ''}`} role="checkbox" aria-checked={mixed ? 'mixed' : value} aria-label={label} disabled={disabled} onClick={(e) => { e.stopPropagation(); onChange(mixed ? true : !value); }}>{value && !mixed && <Icon name="check" />}</button>;
}

export function Text({ value, onChange, multi, mixed, label, placeholder }: { value: string; onChange(v: string, merge?: string): void; multi?: boolean; mixed?: boolean; label?: string; placeholder?: string }) {
  const [t, setT] = useState<string | null>(null), m = useRef(''), was = useRef(value);
  const props = { class: 'in', 'aria-label': label, placeholder, value: t ?? (mixed ? '—' : value), onFocus: () => { m.current = mergeKey(); was.current = value; setT(mixed ? '' : value); }, onInput: (e: any) => { setT(e.currentTarget.value); onChange(e.currentTarget.value, m.current); }, onBlur: () => { setT(null); ed.project.seal(); }, onKeyDown: (e: any) => { hold(e); if (!multi && undoKey(e)) { setT(null); m.current = mergeKey(); return; } if (e.key === 'Enter' && !multi) e.currentTarget.blur(); if (e.key === 'Escape') { onChange(was.current, m.current); e.currentTarget.blur(); } } };
  return multi ? <textarea {...props} spellcheck={false} rows={3} /> : <input {...props} spellcheck={false} />;
}

export function Select({ value, options, onChange, mixed, label, disabled }: { value: string; options: { value: string; label: string }[]; onChange(v: string): void; mixed?: boolean; label?: string; disabled?: boolean }) {
  return <button class="dd" aria-haspopup="menu" aria-label={label} disabled={disabled} onClick={(e) => openMenu(options.map((o) => ({ label: o.label, checked: !mixed && o.value === value, run: () => onChange(o.value) })), e.currentTarget)}
    onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); const i = options.findIndex((o) => o.value === value) + (e.key === 'ArrowDown' ? 1 : -1); if (options[i]) onChange(options[i].value); } }}><span class="clip">{mixed ? '—' : options.find((o) => o.value === value)?.label ?? value}</span><Icon name="down" /></button>;
}

export function Vec({ value, onChange, mixed, two, scaleLink }: { value: number[]; onChange(v: number[], merge?: string): void; mixed?: boolean[]; two?: boolean; scaleLink?: boolean }) {
  const set = (i: number, n: number, m?: string) => onChange(value.map((x, k) => (k === i ? n : scaleLink && value[i] ? (x * n) / value[i] : x)), m);
  return <div class={`v3 ${two ? 'two' : ''}`}>{(two ? ['X', 'Y'] : ['X', 'Y', 'Z']).map((a, i) => <label key={a}><i onPointerDown={(e) => { const base = value; scrub(e, base[i], (n, m) => onChange(base.map((x, k) => (k === i ? n : scaleLink && base[i] ? (x * n) / base[i] : x)), m)); }}>{a}</i><Num value={value[i]} mixed={mixed?.[i]} onChange={(n, m) => set(i, n, m)} label={a} /></label>)}</div>;
}

// ---------------------------------------------------------------- colour

const css = (c: Rgba, a = 1) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a})`;
const toHsv = ({ r, g, b }: Rgba) => { const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b); let h = 0; if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return { h: h / 6, s: mx ? d / mx : 0, v: mx }; };
const fromHsv = (h: number, s: number, v: number, a: number): Rgba => { const f = (n: number) => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return { r: f(5), g: f(3), b: f(1), a }; };

export function ColorField({ value, onChange, mixed, alpha = true, label = 'Color' }: { value: Rgba; onChange(v: Rgba, merge?: string): void; mixed?: boolean; alpha?: boolean; label?: string }) {
  const cur = useRef(onChange); cur.current = onChange;
  return <button class="col" aria-label={`${label} ${formatColor(value)}`} onClick={(e) => openPopup(() => <Picker value={value} alpha={alpha} onChange={(v, m) => cur.current(v, m)} />, e.currentTarget, { w: 236, title: label, onClose: () => ed.project.seal() })}><span class="sw" style={{ background: mixed ? 'repeating-linear-gradient(45deg,#555 0 4px,#444 4px 8px)' : css(value) }} />{alpha && <span class="al"><i style={{ width: value.a * 100 + '%' }} /></span>}</button>;
}

/** Opens the colour picker next to anything, such as a swatch in the code. */
export function openColor(at: Element, value: Rgba, onChange: (v: Rgba, m: string) => void, onClose?: () => void): void { openPopup(() => <Picker value={value} alpha onChange={onChange} />, at, { w: 236, title: 'Color', onClose: () => { ed.project.seal(); onClose?.(); } }); }

const recent: string[] = [];
function Picker({ value, onChange, alpha }: { value: Rgba; onChange(v: Rgba, m: string): void; alpha: boolean }) {
  const [c, setC] = useState(value), [hue, setHue] = useState(toHsv(value).h), m = useRef(mergeKey()), hsv = toHsv(c), h = hsv.s > 0.001 && hsv.v > 0.001 ? hsv.h : hue, first = useRef(formatColor(value));
  const set = (v: Rgba, k?: number) => { setC(v); if (k !== undefined) setHue(k); onChange(v, m.current); };
  useEffect(() => () => { const x = formatColor(cRef.current); if (x !== first.current && !recent.includes(x)) { recent.unshift(x); recent.length = Math.min(recent.length, 12); } }, []);
  const cRef = useRef(c); cRef.current = c;
  const track = (e: PointerEvent, f: (x: number, y: number) => void) => { const el = e.currentTarget as HTMLElement, r = el.getBoundingClientRect(), go = (v: PointerEvent) => f(Math.max(0, Math.min(1, (v.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (v.clientY - r.top) / r.height))); e.preventDefault(); el.setPointerCapture(e.pointerId); go(e); const up = () => { el.removeEventListener('pointermove', go); el.removeEventListener('pointerup', up); }; el.addEventListener('pointermove', go); el.addEventListener('pointerup', up); };
  const [hex, setHex] = useState<string | null>(null);
  return <div style={{ padding: 10, display: 'grid', gap: 8 }}>
    <div class="row" style={{ gap: 6 }}><div class="grow" style={{ height: 22, borderRadius: 3, overflow: 'hidden', display: 'flex', border: '1px solid #222' }}><span class="grow" style={{ background: first.current }} title="Before" /><span class="grow" style={{ background: css(c) }} title="Now" /></div>
      {'EyeDropper' in window && <button class="ib" title="Pick a colour from the screen" aria-label="Pick from screen" onClick={async () => { try { const r = await new (window as any).EyeDropper().open(), p = parseColor(r.sRGBHex); if (p) set({ ...p, a: c.a }, toHsv(p).h); } catch { /* cancelled */ } }}><Icon name="dropper" /></button>}</div>
    <div style={{ height: 150, borderRadius: 3, position: 'relative', touchAction: 'none', cursor: 'crosshair', background: `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,${css(fromHsv(h, 1, 1, 1))})` }} onPointerDown={(e) => track(e, (x, y) => set(fromHsv(h, x, 1 - y, c.a), h))}><span style={{ position: 'absolute', left: hsv.s * 100 + '%', top: (1 - hsv.v) * 100 + '%', width: 10, height: 10, margin: -5, border: '1.5px solid #fff', borderRadius: '50%', boxShadow: '0 0 0 1px #000', pointerEvents: 'none' }} /></div>
    <div style={{ height: 14, borderRadius: 3, position: 'relative', touchAction: 'none', background: 'linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)' }} onPointerDown={(e) => track(e, (x) => set(fromHsv(Math.min(x, 0.9999), Math.max(hsv.s, 0.0011), Math.max(hsv.v, 0.0011), c.a), Math.min(x, 0.9999)))}><span style={{ position: 'absolute', left: h * 100 + '%', top: -2, bottom: -2, width: 4, marginLeft: -2, background: '#fff', boxShadow: '0 0 0 1px #000', pointerEvents: 'none' }} /></div>
    <div>{(['r', 'g', 'b'] as const).map((k) => <NumberField key={k} label={k.toUpperCase()} value={Math.round(c[k] * 255)} min={0} max={255} int slider onChange={(n) => { const v = { ...c, [k]: n / 255 }; set(v, toHsv(v).h); }} />)}{alpha && <NumberField label="A" value={Math.round(c.a * 255)} min={0} max={255} int slider onChange={(n) => set({ ...c, a: n / 255 })} />}</div>
    <Row label="Hexadecimal"><input class="in" aria-label="Hexadecimal" value={hex ?? formatColor(c).slice(1)} onFocus={(e) => { setHex(formatColor(c).slice(1)); e.currentTarget.select(); }} onInput={(e) => { setHex(e.currentTarget.value); const p = parseColor('#' + e.currentTarget.value.replace('#', '')); if (p) set(p, toHsv(p).h); }} onBlur={() => setHex(null)} onKeyDown={(e) => { hold(e); if (e.key === 'Enter') e.currentTarget.blur(); }} /></Row>
    {recent.length > 0 && <div class="row" style={{ gap: 4, flexWrap: 'wrap' }}>{recent.map((x) => <button key={x} title={x} aria-label={x} style={{ width: 16, height: 16, background: x, border: '1px solid #222', borderRadius: 2 }} onClick={() => { const p = parseColor(x)!; set(p, toHsv(p).h); }} />)}</div>}
  </div>;
}

// ---------------------------------------------------------------- gradients and curves

const gradCss = (g: GradientKey[]) => (g.length < 2 ? css(g[0]?.c ?? { r: 1, g: 1, b: 1, a: 1 }, g[0]?.c.a ?? 1) : `linear-gradient(to right,${g.map((k) => `${css(k.c, k.c.a)} ${k.t * 100}%`).join(',')})`);
const CHECK = 'repeating-conic-gradient(#666 0 25%,#444 0 50%) 0 0/8px 8px';

export function GradientField({ value, onChange, label = 'Gradient' }: { value: GradientKey[]; onChange(v: GradientKey[], m?: string): void; label?: string }) {
  const cur = useRef(onChange); cur.current = onChange;
  return <button class="gr" aria-label={label} style={{ background: `${gradCss(value).startsWith('linear') ? gradCss(value) : `linear-gradient(${gradCss(value)},${gradCss(value)})`},${CHECK}` }} onClick={(e) => openPopup(() => <GradientEditor value={value} onChange={(v, m) => cur.current(v, m)} />, e.currentTarget, { w: 280, title: label, onClose: () => ed.project.seal() })} />;
}
function GradientEditor({ value, onChange }: { value: GradientKey[]; onChange(v: GradientKey[], m: string): void }) {
  const [g, setG] = useState(value.length > 1 ? value : [{ t: 0, c: value[0].c }, { t: 1, c: value[0].c }]), [i, setI] = useState(0), m = useRef(mergeKey()), bar = useRef<HTMLDivElement>(null);
  const set = (v: GradientKey[], sel?: GradientKey) => { const s = [...v].sort((a, b) => a.t - b.t); setG(s); if (sel) setI(s.indexOf(sel)); onChange(s, m.current); };
  const at = (e: PointerEvent) => { const r = bar.current!.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); }, k = g[i] ?? g[0];
  return <div style={{ padding: 10, display: 'grid', gap: 8 }}>
    <div ref={bar} style={{ height: 26, borderRadius: 3, cursor: 'copy', background: `${gradCss(g)},${CHECK}` }} title="Click to add a colour" onPointerDown={(e) => { const t = at(e), n = { t: Math.round(t * 100) / 100, c: { ...sampleGradient(g, t) } }; set([...g, n], n); }} />
    <div style={{ height: 14, position: 'relative', marginTop: -6 }}>{g.map((q, n) => <button key={n} aria-label={`Colour at ${q.t}`} style={{ position: 'absolute', left: `calc(${q.t * 100}% - 6px)`, width: 12, height: 14, background: css(q.c), border: `1.5px solid ${n === i ? '#fff' : '#999'}`, borderRadius: 2, touchAction: 'none' }}
      onPointerDown={(e) => { e.preventDefault(); setI(n); let me = q; const el = e.currentTarget, mv = (v: PointerEvent) => { const next = { ...me, t: Math.round(at(v) * 100) / 100 }; setG((old) => { const s = old.map((x) => (x === me ? next : x)).sort((a, b) => a.t - b.t); me = next; setI(s.indexOf(next)); onChange(s, m.current); return s; }); }, up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); }; el.setPointerCapture(e.pointerId); el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); }} />)}</div>
    <Row label="Color"><ColorField value={k.c} onChange={(c) => { const n = { ...k, c }; set(g.map((x) => (x === k ? n : x)), n); }} /></Row>
    <NumberField label="Location" value={k.t} min={0} max={1} slider onChange={(t) => { const n = { ...k, t }; set(g.map((x) => (x === k ? n : x)), n); }} />
    <button class="btn" disabled={g.length < 3} onClick={() => { set(g.filter((x) => x !== k)); setI(0); }}>Remove Color</button>
  </div>;
}

function drawCurve(cv: HTMLCanvasElement, keys: Key[], sel = -1, pad = 0): { lo: number; hi: number } {
  const g = cv.getContext('2d')!, w = cv.width, h = cv.height, v = keys.map((k) => k.v[0]), lo = Math.min(0, ...v), hi = Math.max(1, ...v), X = (t: number) => pad + t * (w - pad * 2), Y = (y: number) => h - pad - ((y - lo) / (hi - lo)) * (h - pad * 2);
  g.clearRect(0, 0, w, h);
  if (pad) { g.strokeStyle = '#3E3E3E'; g.lineWidth = 1; for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(X(i / 4), pad); g.lineTo(X(i / 4), h - pad); g.moveTo(pad, Y(lo + ((hi - lo) * i) / 4)); g.lineTo(w - pad, Y(lo + ((hi - lo) * i) / 4)); g.stroke(); } }
  g.strokeStyle = '#6DE06D'; g.lineWidth = pad ? 2.5 : 1.5; g.beginPath();
  for (let i = 0; i <= 80; i++) { const y = Y(sampleKeys(keys, i / 80, 'smooth')[0]); if (i) g.lineTo(X(i / 80), y); else g.moveTo(X(0), y); }
  g.stroke();
  if (pad) keys.forEach((k, i) => { g.fillStyle = i === sel ? '#fff' : '#6DE06D'; g.beginPath(); g.arc(X(k.t), Y(k.v[0]), 5.5, 0, 7); g.fill(); });
  return { lo, hi };
}
export function CurveField({ value, onChange, label = 'Curve' }: { value: Key[]; onChange(v: Key[], m?: string): void; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null), cur = useRef(onChange); cur.current = onChange;
  useLayoutEffect(() => { drawCurve(ref.current!, value); });
  return <button class="gr" style={{ background: '#2A2A2A', padding: 0 }} aria-label={label} onClick={(e) => openPopup(() => <CurveEditor value={value} onChange={(v, m) => cur.current(v, m)} />, e.currentTarget, { w: 300, title: label, onClose: () => ed.project.seal() })}><canvas ref={ref} width={200} height={16} style={{ width: '100%', height: 16, display: 'block' }} /></button>;
}
const CURVES: [string, Key[]][] = [['Flat', [{ t: 0, v: [1] }, { t: 1, v: [1] }]], ['Shrink', [{ t: 0, v: [1] }, { t: 1, v: [0] }]], ['Grow', [{ t: 0, v: [0] }, { t: 1, v: [1] }]], ['Pop', [{ t: 0, v: [0] }, { t: 0.2, v: [1] }, { t: 1, v: [0] }]]];
function CurveEditor({ value, onChange }: { value: Key[]; onChange(v: Key[], m: string): void }) {
  const [k, setK] = useState(value.length > 1 ? value : [{ t: 0, v: [...value[0].v] }, { t: 1, v: [...value[0].v] }]), [i, setI] = useState(-1), ref = useRef<HTMLCanvasElement>(null), m = useRef(mergeKey()), scale = useRef({ lo: 0, hi: 1 }), P = 14;
  useLayoutEffect(() => { scale.current = drawCurve(ref.current!, k, i, P * 2); });
  const set = (v: Key[], sel?: Key) => { const s = [...v].sort((a, b) => a.t - b.t); setK(s); if (sel) setI(s.indexOf(sel)); onChange(s, m.current); };
  const at = (e: { clientX: number; clientY: number }) => { const r = ref.current!.getBoundingClientRect(), { lo, hi } = scale.current; return { t: Math.max(0, Math.min(1, (e.clientX - r.left - P) / (r.width - P * 2))), y: lo + (1 - (e.clientY - r.top - P) / (r.height - P * 2)) * (hi - lo) }; };
  const hit = (e: PointerEvent | MouseEvent) => { const a = at(e), { lo, hi } = scale.current; return k.findIndex((q) => Math.hypot((q.t - a.t) * 270, ((q.v[0] - a.y) / (hi - lo)) * 120) < 10); };
  return <div style={{ padding: 10, display: 'grid', gap: 8 }}>
    <canvas ref={ref} width={560} height={300} style={{ width: 280, height: 150, background: '#262626', borderRadius: 3, touchAction: 'none' }} title="Double-click to add a key. Drag to move it." onDblClick={(e) => { if (hit(e) >= 0) return; const a = at(e), n = { t: Math.round(a.t * 100) / 100, v: [Math.round(a.y * 100) / 100] }; set([...k, n], n); }}
      onPointerDown={(e) => { const n = hit(e); setI(n); if (n < 0) return; let me = k[n], list = k; const el = e.currentTarget, mv = (v: PointerEvent) => { const a = at(v), next = { t: Math.round(a.t * 100) / 100, v: [Math.round(a.y * 100) / 100] }; list = list.map((x) => (x === me ? next : x)).sort((p, q) => p.t - q.t); me = next; setK(list); setI(list.indexOf(next)); onChange(list, m.current); }, up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); }; el.setPointerCapture(e.pointerId); el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); }} />
    {k[i] && <Row label="Time / Value"><Num value={k[i].t} min={0} max={1} onChange={(t) => { const n = { ...k[i], t }; set(k.map((x, q) => (q === i ? n : x)), n); }} /><Num value={k[i].v[0]} onChange={(y) => { const n = { ...k[i], v: [y] }; set(k.map((x, q) => (q === i ? n : x)), n); }} /><button class="ib" aria-label="Remove key" disabled={k.length < 3} onClick={() => { set(k.filter((_, q) => q !== i)); setI(-1); }}><Icon name="close" size={12} /></button></Row>}
    <div class="row" style={{ gap: 5 }}>{CURVES.map(([n, v]) => <button key={n} class="btn grow" style={{ padding: 0 }} onClick={() => { set(v.map((x) => ({ t: x.t, v: [...x.v] }))); setI(-1); }}>{n}</button>)}</div>
  </div>;
}

// ---------------------------------------------------------------- references

export function Thumb({ kind, name, size = 14, icon }: { kind: string; name: string; size?: number; icon: string }) {
  const [, bump] = useState(0), url = name ? thumbnail(kind, name, () => bump((n) => n + 1)) : '';
  return url ? <img src={url} width={size} height={size} alt="" draggable={false} style={{ objectFit: 'contain' }} /> : <Icon name={icon} size={Math.min(size, 64)} />;
}

const KIND_LABEL: Record<string, string> = { material: 'Material', texture: 'Texture', physicMaterial: 'Physic Material', audio: 'Audio Clip', animation: 'Animation Clip', prefab: 'Prefab', model: 'Model' };
const kindIcon = (k: string) => ASSETS.find((a) => a.kind === k)?.icon ?? 'file';
const FILES: Record<string, RegExp> = { texture: /\.(png|jpe?g|webp|gif|avif|svg)$/i, audio: /\.(mp3|wav|ogg|m4a)$/i, model: /\.(glb|gltf)$/i };

export function AssetField({ kind, value, onChange, mixed, none, label }: { kind: AssetKind; value: string; onChange(v: string): void; mixed?: boolean; none?: string; label?: string }) {
  const ref = useRef<HTMLDivElement>(null), [over, setOver] = useState(false), n = ed.native, file = value && ed.project.find(value), ok = !value || !!n?.assetEl({ kind, name: value }) || !!file || /^(data:|https?:|blob:)/.test(value);
  const fits = (p: Payload) => (p.type === 'asset' && p.list[0].kind === kind) || (p.type === 'file' && !!FILES[kind]?.test(p.path));
  useDrop(ref, { over: (p) => { const y = fits(p); setOver(y); return y; }, leave: () => setOver(false), drop: (p) => onChange(p.type === 'asset' ? p.list[0].name : (p as any).path) });
  const go = () => { if (!value || !n) return; if (n.assetEl({ kind, name: value })) ed.setSelection({ kind: 'asset', list: [{ kind, name: value }] }); };
  return <div ref={ref} class={`obj ${value ? '' : 'none'} ${ok ? '' : 'bad'} ${over ? 'drop-ok' : ''}`} tabIndex={0} role="button" aria-label={`${label ?? KIND_LABEL[kind]}: ${value || 'None'}`} title={value ? 'Double-click to open. Delete clears it.' : undefined} onDblClick={go} onKeyDown={(e) => { if (e.key === 'Delete' || e.key === 'Backspace') { e.stopPropagation(); onChange(''); } else if (e.key === 'Enter') { e.stopPropagation(); pick(); } }}>
    <Thumb kind={kind} name={ok ? value : ''} icon={kindIcon(kind)} /><span class="nm clip">{mixed ? '—' : value ? `${value.startsWith('data:') ? 'Embedded file' : value}${ok ? '' : ' (Missing)'}` : none ?? `None (${KIND_LABEL[kind]})`}</span>
    <button class="pk" aria-label={`Choose ${KIND_LABEL[kind]}`} onClick={(e) => { e.stopPropagation(); pick(); }}><Icon name="picker" /></button></div>;
  function pick() {
    const list = [{ value: '', label: 'None', icon: kindIcon(kind), kind: '' }, ...(n?.assets().filter((a) => a.kind === kind).map((a) => ({ value: a.name, label: a.name, icon: kindIcon(kind), kind: kind as string })) ?? []), ...[...ed.project.files.keys()].filter((p) => FILES[kind]?.test(p)).map((p) => ({ value: p, label: p, icon: kindIcon(kind), kind: kind as string }))];
    openPopup((close) => <PickList title={KIND_LABEL[kind]} items={list} value={value} onPick={onChange} close={close} />, ref.current!, { w: 270, h: 340, title: `Select ${KIND_LABEL[kind]}` });
  }
}

export function ObjectField({ value, onChange, mixed }: { value: string; onChange(v: string): void; mixed?: boolean }) {
  const ref = useRef<HTMLDivElement>(null), [over, setOver] = useState(false), n = ed.native, t = value && n ? n.findByPath(value) : null;
  useDrop(ref, { over: (p) => { const y = p.type === 'nodes' && !!n; setOver(y); return y; }, leave: () => setOver(false), drop: (p) => { if (p.type === 'nodes') onChange(n!.refTo(p.ids[0])); } });
  const pick = () => { const list: PickItem[] = [{ value: '', label: 'None', icon: 'gameobject', kind: '' }]; if (n) for (const g of n.byId.values()) list.push({ value: g.id, label: g.name, icon: g.icon, kind: '' }); openPopup((close) => <PickList title="Game Object" items={list} value={t?.id ?? ''} onPick={(id) => onChange(id ? n!.refTo(id) : '')} close={close} />, ref.current!, { w: 270, h: 340, title: 'Select Game Object' }); };
  return <div ref={ref} class={`obj ${value ? '' : 'none'} ${value && !t ? 'bad' : ''} ${over ? 'drop-ok' : ''}`} tabIndex={0} role="button" aria-label={`Object: ${t?.name ?? 'None'}`} title={t ? 'Double-click to select. Delete clears it.' : undefined} onDblClick={() => t && ed.select(t.id)} onKeyDown={(e) => { if (e.key === 'Delete' || e.key === 'Backspace') { e.stopPropagation(); onChange(''); } else if (e.key === 'Enter') { e.stopPropagation(); pick(); } }}>
    <Icon name={t?.icon ?? 'gameobject'} size={14} /><span class="nm clip">{mixed ? '—' : t ? t.name : value ? `${value} (Missing)` : 'None (Game Object)'}</span><button class="pk" aria-label="Choose an object" onClick={(e) => { e.stopPropagation(); pick(); }}><Icon name="picker" /></button></div>;
}

export interface PickItem { value: string; label: string; icon: string; kind: string }
export function PickList({ items, value, onPick, close, title }: { title: string; items: PickItem[]; value: string; onPick(v: string): void; close(): void }) {
  const [q, setQ] = useState(''), list = items.filter((i) => i.label.toLowerCase().includes(q.toLowerCase())), [hot, setHot] = useState(Math.max(0, items.findIndex((i) => i.value === value))), ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector('.hot')?.scrollIntoView({ block: 'nearest' }); }, [hot]);
  return <><div class="tbar"><label class="search"><Icon name="search" size={12} /><input autofocus aria-label={`Search ${title}`} ref={(e) => { if (e && !q) requestAnimationFrame(() => e.focus()); }} value={q} onInput={(e) => { setQ(e.currentTarget.value); setHot(0); }} onKeyDown={(e) => { hold(e); if (e.key === 'ArrowDown') { e.preventDefault(); setHot((h) => Math.min(list.length - 1, h + 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setHot((h) => Math.max(0, h - 1)); } else if (e.key === 'Enter' && list[hot]) { onPick(list[hot].value); close(); } else if (e.key === 'Escape') close(); }} /></label></div>
    <div class="plist" ref={ref} role="listbox">{list.slice(0, 400).map((i, k) => <button key={i.value} role="option" aria-selected={i.value === value} class={`pi ${k === hot ? 'hot' : ''}`} style={{ height: i.kind ? 26 : 20 }} onPointerEnter={() => setHot(k)} onClick={() => { onPick(i.value); close(); }}>{i.kind ? <Thumb kind={i.kind} name={i.value} size={22} icon={i.icon} /> : <Icon name={i.icon} size={14} />}<span class="clip">{i.label}</span>{i.value === value && <span class="ar"><Icon name="check" size={11} /></span>}</button>)}{!list.length && <div class="empty">Nothing matches.</div>}</div></>;
}

function MeshField({ value, onChange }: { value: string; onChange(v: string): void }) {
  const ref = useRef<HTMLDivElement>(null), n = ed.native, label = SHAPES.find((s) => s.value === value)?.label ?? value;
  const models = n?.assets().filter((a) => a.kind === 'model').map((a) => ({ value: a.name, label: a.name, icon: 'model', kind: '' })) ?? [];
  const pick = () => openPopup((close) => <PickList title="Mesh" items={[...SHAPES.map((s) => ({ value: s.value, label: s.label, icon: 'meshfilter', kind: 'shape' })), ...models]} value={value} onPick={onChange} close={close} />, ref.current!, { w: 270, h: 380, title: 'Select Mesh' });
  return <div ref={ref} class="obj" tabIndex={0} role="button" aria-label={`Mesh: ${label}`} onDblClick={pick} onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); pick(); } }}><Icon name="meshfilter" size={14} /><span class="nm clip">{label}</span><button class="pk" aria-label="Choose a mesh" onClick={(e) => { e.stopPropagation(); pick(); }}><Icon name="picker" /></button></div>;
}

// ---------------------------------------------------------------- by property definition

export interface PropFieldProps { def: PropDef; value: any; set(v: any, merge?: string): void; mixed?: boolean; ov?: boolean; bad?: string; menu?: () => MenuItem[]; indent?: boolean }

export function PropField({ def, value, set, mixed, ov, bad, menu, indent }: PropFieldProps) {
  const label = def.label ?? nicify(def.name), base = { label, tip: def.tooltip, ov, bad, menu, indent };
  switch (def.type) {
    case 'number': case 'int': return <NumberField {...base} value={value ?? 0} min={def.min} max={def.max} slider={def.slider} int={def.type === 'int'} mixed={mixed} onChange={set} />;
    case 'boolean': return <Row {...base}><Check value={!!value} mixed={mixed} label={label} onChange={set} /></Row>;
    case 'vector3': return <Row {...base}><Vec value={arr(value, 3)} onChange={set} /></Row>;
    case 'vector2': return <Row {...base}><Vec value={arr(value, 2)} two onChange={set} /></Row>;
    case 'color': return <Row {...base}><ColorField label={label} value={value} mixed={mixed} onChange={set} /></Row>;
    case 'colorRange': return <Row {...base}><ColorField label={label} value={value.a} onChange={(c, m) => set({ a: c, b: same(value) ? c : value.b }, m)} />{!same(value) && <ColorField label={`${label}, second`} value={value.b} onChange={(c, m) => set({ a: value.a, b: c }, m)} />}<button class="ib" title="One colour, or a random pick between two" aria-label="Colour mode" onClick={(e) => openMenu([{ label: 'Color', checked: same(value), run: () => set({ a: value.a, b: value.a }) }, { label: 'Random Between Two Colors', checked: !same(value), run: () => set({ a: value.a, b: { ...value.a, r: 1 - value.a.r * 0.5, g: value.a.g * 0.5 } }) }], e.currentTarget)}><Icon name="down" size={10} /></button></Row>;
    case 'range': { const two = value.min !== value.max; return <Row {...base} onLabelDown={(e) => scrub(e, value.min, (n, m) => set({ min: n, max: two ? Math.max(n, value.max + n - value.min) : n }, m), { min: def.min })}><Num value={value.min} label={label} onChange={(n, m) => set({ min: n, max: two ? value.max : n }, m)} />{two && <Num value={value.max} label={`${label}, up to`} onChange={(n, m) => set({ min: value.min, max: n }, m)} />}<button class="ib" title="One value, or random between two" aria-label="Value mode" onClick={(e) => openMenu([{ label: 'Constant', checked: !two, run: () => set({ min: value.min, max: value.min }) }, { label: 'Random Between Two Constants', checked: two, run: () => set({ min: value.min, max: value.min ? value.min * 1.5 : 1 }) }], e.currentTarget)}><Icon name="down" size={10} /></button></Row>; }
    case 'enum': return <Row {...base}><Select label={label} value={value} options={def.options!} mixed={mixed} onChange={set} /></Row>;
    case 'axes': return <Row {...base}><div class="axes">{['x', 'y', 'z'].map((a) => <label key={a}><Check value={String(value).includes(a)} label={`${label} ${a.toUpperCase()}`} onChange={(v) => set(['x', 'y', 'z'].filter((k) => (k === a ? v : String(value).includes(k))).join(' '))} />{a.toUpperCase()}</label>)}</div></Row>;
    case 'gradient': return <Row {...base}><GradientField label={label} value={value} onChange={set} /></Row>;
    case 'curve': return <Row {...base}><CurveField label={label} value={value} onChange={set} /></Row>;
    case 'asset': return <Row {...base}><AssetField label={label} kind={def.asset!} value={value ?? ''} mixed={mixed} onChange={(v) => set(v || null)} /></Row>;
    case 'object': return <Row {...base}><ObjectField value={value ?? ''} mixed={mixed} onChange={(v) => set(v || null)} /></Row>;
    case 'mesh': return <Row {...base}><MeshField value={value} onChange={set} /></Row>;
    case 'text': return <Row {...base} top><Text multi label={label} value={value ?? ''} mixed={mixed} onChange={set} /></Row>;
    case 'bursts': return <Row {...base}><Text label={label} placeholder="0: 30" value={formatValue(def, value)} onChange={(s, m) => { const r = parseValue(def, s); if (!r.error) set(r.value, m); }} /></Row>;
    default: return <Row {...base}><Text label={label} value={value ?? ''} mixed={mixed} onChange={set} /></Row>;
  }
}
const arr = (v: any, n: number): number[] => (Array.isArray(v) ? v : n === 3 ? [v?.x ?? 0, v?.y ?? 0, v?.z ?? 0] : [v?.x ?? 0, v?.y ?? 0]);
const same = (v: any) => formatColor(v.a) === formatColor(v.b);

export function Fold({ id, title, children, extra }: { id: string; title: string; children: ComponentChildren; extra?: ComponentChildren }) {
  const [open, setOpen] = useState(!closed.has(id));
  return <><button class="sect" aria-expanded={open} onClick={() => { if (open) closed.add(id); else closed.delete(id); setOpen(!open); }}><span class="fold"><Icon name={open ? 'down' : 'right'} /></span>{title}{extra}</button>{open && children}</>;
}
export const closed = new Set<string>(['MeshRenderer/Additional Settings', 'AudioSource/3D Sound Settings', 'material/Advanced Options', 'Rigidbody/Info']);
export const kindLabel = (k: string) => KIND_LABEL[k] ?? k;
export { dock, assetDef };
