import { useEffect, useLayoutEffect, useReducer, useRef } from 'preact/hooks';
import { ed } from '../core/editor.ts';

/** Re-renders the component when any of these editor events happen. */
export function useEd(...events: Parameters<typeof ed.on>[0][]): typeof ed {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  // Listens as soon as it is on screen. A moment later, Safari may already have opened the first page.
  useLayoutEffect(() => { const off = events.map((e) => ed.on(e, () => bump(0))); return () => off.forEach((f) => f()); }, []);
  return ed;
}

/** Drags a number: calls back with the distance moved and how fast to go (Shift fast, Alt slow). */
export function startScrub(e: PointerEvent, move: (px: number, rate: number) => void, end?: () => void): void {
  if (e.button !== 0) return;
  e.preventDefault();
  const el = e.currentTarget as HTMLElement;
  try { el.setPointerCapture(e.pointerId); } catch { /* already released */ }
  let last = e.clientX, moved = false;
  const mv = (ev: PointerEvent) => { const d = ev.clientX - last; last = ev.clientX; if (d) moved = true; if (d) move(d, ev.shiftKey ? 4 : ev.altKey ? 0.25 : 1); };
  const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); if (moved) { /* a drag on a label isn't a click into its box */ const stop = (c: Event) => { c.preventDefault(); c.stopPropagation(); }; addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => removeEventListener('click', stop, true), 0); } end?.(); };
  el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
}

export function useSize(fn: (w: number, h: number) => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const o = new ResizeObserver(() => { const r = ref.current; if (r) fn(r.clientWidth, r.clientHeight); }); o.observe(ref.current!); return () => o.disconnect(); }, []);
  return ref;
}

/** For text boxes: keeps typed keys from doing anything else, but lets shortcuts such as Ctrl+S through. */
export const hold = (e: KeyboardEvent): void => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); };
