import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { Icon } from './icons.tsx';
import type { AssetRef } from '../core/native.ts';

export type Payload =
  | { type: 'nodes'; ids: string[] }
  | { type: 'asset'; list: AssetRef[] }
  | { type: 'file'; path: string }
  | { type: 'script'; name: string }
  | { type: 'component'; node: string; comp: string }
  | { type: 'tab'; id: string };

export interface DropTarget {
  /** Return true if this can be dropped here. Called on every move. */
  over(p: Payload, e: PointerEvent): boolean;
  leave?(): void;
  drop(p: Payload, e: PointerEvent): void;
}

const targets = new WeakMap<Element, DropTarget>();
export let dragging: Payload | null = null;

export function useDrop(ref: { current: HTMLElement | null }, t: DropTarget): void {
  useEffect(() => { const el = ref.current; if (el) targets.set(el, t); return () => { if (el && targets.get(el) === t) targets.delete(el); }; });
}

/** Begins a drag after the pointer has moved a little, so clicks still work. */
export function beginDrag(e: PointerEvent, payload: Payload | (() => Payload | null), label: string, icon: string, o: { onStart?(): void; onEnd?(done: boolean): void } = {}): void {
  if (e.button !== 0 || (e.target as Element).closest('input')) return;
  const sx = e.clientX, sy = e.clientY;
  let on = false, cur: DropTarget | null = null, ok = false, ghost: HTMLElement | null = null, shield: HTMLElement | null = null;
  const start = () => {
    const p = typeof payload === 'function' ? payload() : payload;
    if (!p) { stop(); return false; }
    dragging = p; on = true;
    // Covers iframes, which would otherwise swallow the pointer.
    shield = document.createElement('div'); shield.style.cssText = 'position:fixed;inset:0;z-index:190;cursor:grabbing'; document.body.append(shield);
    ghost = document.createElement('div'); document.body.append(ghost);
    o.onStart?.();
    return true;
  };
  const move = (ev: PointerEvent) => {
    if (!on) { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < (ev.pointerType === 'touch' ? 10 : 5)) return; if (!start()) return; }
    ev.preventDefault();
    shield!.style.display = 'none';
    let t: DropTarget | null = null;
    for (let el = document.elementFromPoint(ev.clientX, ev.clientY); el && !t; el = el.parentElement) { const c = targets.get(el); if (c && c.over(dragging!, ev)) t = c; }
    shield!.style.display = '';
    if (cur && cur !== t) cur.leave?.();
    cur = t; ok = !!t;
    shield!.style.cursor = ok ? 'copy' : 'no-drop';
    render(<div class="ghost" style={{ left: ev.clientX + 12, top: ev.clientY + 8, opacity: ok ? 0.95 : 0.6 }}><Icon name={icon} />{label}</div>, ghost!);
  };
  const stop = () => { removeEventListener('pointermove', move, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', cancel, true); removeEventListener('keydown', key, true); if (ghost) { render(null, ghost); ghost.remove(); } shield?.remove(); };
  const finish = (ev: PointerEvent | null) => { stop(); if (!on) return; const p = dragging!, t = cur; dragging = null; t?.leave?.(); if (ev && t && ok) t.drop(p, ev); o.onEnd?.(!!(ev && t && ok)); };
  const up = (ev: PointerEvent) => finish(ev), cancel = () => finish(null), key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.stopPropagation(); finish(null); } };
  addEventListener('pointermove', move, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', cancel, true); addEventListener('keydown', key, true);
}
