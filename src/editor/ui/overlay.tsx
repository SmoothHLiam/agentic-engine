import { render, type ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './icons.tsx';

// ---------------------------------------------------------------- menus

export interface MenuItem {
  label?: string;
  run?: () => void;
  key?: string;
  checked?: boolean;
  disabled?: boolean;
  sub?: MenuItem[] | (() => MenuItem[]);
  sep?: boolean;
  head?: string;
  icon?: string;
}
export const SEP: MenuItem = { sep: true };
export const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
/** "Ctrl+Shift+N" as this computer writes it. */
export const keyText = (k: string) => (isMac ? k.replace(/Ctrl/g, '⌘').replace(/Shift/g, '⇧').replace(/Alt/g, '⌥').replace(/\+/g, '') : k);

let layer: HTMLElement | null = null;
const host = () => { if (!layer) { layer = document.createElement('div'); document.body.append(layer); } return layer; };
let menuState: { items: MenuItem[]; x: number; y: number; w: number; onClose?: () => void; key: number } | null = null;
let menuKey = 0;
const menuRoot = () => { let m = host().querySelector<HTMLElement>('.menus'); if (!m) { m = document.createElement('div'); m.className = 'menus'; host().append(m); } return m; };
const paintMenu = () => render(menuState ? <MenuLayer key={menuState.key} {...menuState} /> : null, menuRoot());

export function openMenu(items: MenuItem[], at: { x: number; y: number; w?: number } | Element, onClose?: () => void): void {
  closeMenu();
  const p = at instanceof Element ? (() => { const r = at.getBoundingClientRect(); return { x: r.left, y: r.bottom + 1, w: r.width }; })() : at;
  menuState = { items, x: p.x, y: p.y, w: p.w ?? 0, onClose, key: ++menuKey };
  paintMenu();
}
export function closeMenu(): void { const s = menuState; menuState = null; if (s) { paintMenu(); s.onClose?.(); } }
export const menuOpen = () => !!menuState;

function MenuLayer({ items, x, y, w }: { items: MenuItem[]; x: number; y: number; w: number }) {
  useEffect(() => {
    const down = (e: Event) => { if (!(e.target as Element).closest?.('.menu, .menubar')) closeMenu(); };
    addEventListener('pointerdown', down, true); addEventListener('blur', closeMenu); addEventListener('resize', closeMenu);
    return () => { removeEventListener('pointerdown', down, true); removeEventListener('blur', closeMenu); removeEventListener('resize', closeMenu); };
  }, []);
  return <Menu items={items} x={x} y={y} w={w} root />;
}

function Menu({ items, x, y, w = 0, flip, root, back }: { items: MenuItem[]; x: number; y: number; w?: number; flip?: number; root?: boolean; back?: () => void }) {
  const ref = useRef<HTMLDivElement>(null), [pos, setPos] = useState({ x, y }), [hot, setHot] = useState(-1), [sub, setSub] = useState<{ i: number; x: number; y: number; flip: number; keys: boolean } | null>(null), timer = useRef(0);
  const real = items.filter((m, i) => !m.sep || (i > 0 && i < items.length - 1 && !items[i - 1].sep));
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.max(4, x + r.width > innerWidth - 4 ? (flip !== undefined ? flip - r.width : innerWidth - r.width - 4) : x), y: Math.max(4, Math.min(y, innerHeight - r.height - 6)) });
  }, []);
  const open = (i: number, keys = false) => {
    const el = ref.current!.children[i] as HTMLElement, r = el.getBoundingClientRect(), m = ref.current!.getBoundingClientRect();
    setSub({ i, x: m.right - 2, y: r.top - 5, flip: m.left + 2, keys });
  };
  const pick = (m: MenuItem, i: number) => { if (m.disabled) return; if (m.sub) { open(i); return; } closeMenu(); m.run?.(); };
  // In step with what is on screen, so that keys pressed quickly act on the item that is lit.
  useLayoutEffect(() => {
    if (sub) return;
    const key = (e: KeyboardEvent) => {
      const usable = real.map((m, i) => (m.sep || m.head || m.disabled ? -1 : i)).filter((i) => i >= 0), k = usable.indexOf(hot);
      if (e.key === 'ArrowDown') setHot(usable[(k + 1) % usable.length]);
      else if (e.key === 'ArrowUp') setHot(usable[(k - 1 + usable.length) % usable.length] ?? usable[usable.length - 1]);
      else if (e.key === 'Enter' && hot >= 0) { if (real[hot].sub) open(hot, true); else pick(real[hot], hot); } else if (e.key === 'ArrowRight' && hot >= 0 && real[hot].sub) open(hot, true);
      else if (e.key === 'ArrowLeft' && !root) back?.();
      else if (e.key === 'Escape') { if (root) closeMenu(); else back?.(); } else if (e.key.length === 1 && /\S/.test(e.key)) { const n = real.findIndex((m, i) => i > hot && !m.disabled && m.label?.toLowerCase().startsWith(e.key.toLowerCase())); if (n >= 0) setHot(n); } else if (e.key !== 'Tab') return;
      e.preventDefault(); e.stopPropagation();
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  });
  const subItems = sub && real[sub.i]?.sub, list = typeof subItems === 'function' ? subItems() : subItems;
  return <>
    <div ref={ref} class="menu" role="menu" style={{ left: pos.x, top: pos.y, minWidth: Math.max(w, 0) || undefined }} onContextMenu={(e) => e.preventDefault()}>
      {real.map((m, i) => m.sep ? <div class="msep" key={i} /> : m.head ? <div class="mhead" key={i}>{m.head}</div>
        : <button key={i} role="menuitem" class={`mi ${m.disabled ? 'off' : ''} ${(hot === i || sub?.i === i) && !m.disabled ? 'hot' : ''}`} aria-disabled={m.disabled}
          onPointerEnter={() => { setHot(i); clearTimeout(timer.current); timer.current = window.setTimeout(() => { if (m.sub && !m.disabled) open(i); else setSub(null); }, 110); }} onPointerLeave={() => { if (!sub) setHot(-1); }}
          onClick={() => pick(m, i)}>
          <span class="mk">{m.checked ? <Icon name="check" /> : m.icon ? <Icon name={m.icon} /> : null}</span>{m.label}
          {m.key && <span class="sc">{keyText(m.key)}</span>}{m.sub && <span class="ar"><Icon name="right" /></span>}
        </button>)}
      {!real.length && <div class="mhead">Nothing here</div>}
    </div>
    {sub && list && <Menu key={sub.i} items={list} x={sub.x} y={sub.y} flip={sub.flip} back={() => setSub(null)} />}
  </>;
}

// ---------------------------------------------------------------- popups and dialogs

interface Layer { id: number; el: HTMLElement; close(): void }
const layers: Layer[] = [];
let layerId = 0;

/** A floating panel next to something. Closes when you click elsewhere. */
export function openPopup(content: (close: () => void) => ComponentChildren, at: Element | { x: number; y: number }, o: { w: number; h?: number; title?: string; modalless?: boolean; onClose?: () => void }): () => void {
  const el = document.createElement('div');
  host().append(el);
  const close = () => { const i = layers.findIndex((l) => l.el === el); if (i < 0) return; layers.splice(i, 1); removeEventListener('pointerdown', down, true); render(null, el); el.remove(); o.onClose?.(); };
  const down = (e: Event) => { const t = e.target as Element; if (!el.contains(t) && !t.closest?.('.menu') && !layers.some((l) => layers.indexOf(l) > layers.findIndex((x) => x.el === el) && l.el.contains(t))) close(); };
  layers.push({ id: ++layerId, el, close });
  const r = at instanceof Element ? at.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y, width: 0 };
  const Pop = () => {
    const ref = useRef<HTMLDivElement>(null), [p, setP] = useState({ x: r.left, y: r.bottom + 2 });
    useLayoutEffect(() => { const b = ref.current!.getBoundingClientRect(); setP({ x: Math.max(4, Math.min(at instanceof Element && at.closest('.insp') ? r.left - 0 : r.left, innerWidth - b.width - 6)), y: r.bottom + b.height + 6 > innerHeight ? Math.max(4, r.top - b.height - 2 < 4 ? innerHeight - b.height - 6 : r.top - b.height - 2) : r.bottom + 2 }); }, []);
    return <div ref={ref} class="pop" role="dialog" aria-label={o.title} style={{ left: p.x, top: p.y, width: Math.min(o.w, innerWidth - 12), height: o.h && Math.min(o.h, innerHeight - 12) }}>
      {o.title && <div class="ptitle"><span class="grow">{o.title}</span><button class="ib" onClick={close} aria-label="Close"><Icon name="close" size={12} /></button></div>}
      {content(close)}
    </div>;
  };
  render(<Pop />, el);
  setTimeout(() => addEventListener('pointerdown', down, true));
  return close;
}

export function openDialog(o: { title: string; wide?: boolean; body: (close: () => void) => ComponentChildren; footer?: (close: () => void) => ComponentChildren; onClose?: () => void }): () => void {
  const el = document.createElement('div');
  host().append(el);
  const before = document.activeElement as HTMLElement | null;
  const close = () => { const i = layers.findIndex((l) => l.el === el); if (i < 0) return; layers.splice(i, 1); render(null, el); el.remove(); before?.focus?.(); o.onClose?.(); };
  layers.push({ id: ++layerId, el, close });
  const Dlg = () => {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => { (ref.current!.querySelector<HTMLElement>('[data-focus], input, .btn.pri') ?? ref.current!).focus(); }, []);
    return <div class="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={ref} class={`dlg ${o.wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={o.title} tabIndex={-1}>
        <header><b class="grow">{o.title}</b><button class="ib" onClick={close} aria-label="Close"><Icon name="close" size={12} /></button></header>
        <div class="bd">{o.body(close)}</div>{o.footer && <footer>{o.footer(close)}</footer>}
      </div>
    </div>;
  };
  render(<Dlg />, el);
  return close;
}
/** Closes the top popup or dialog. Returns false when there is none. */
export function closeTop(): boolean { const l = layers[layers.length - 1]; l?.close(); return !!l; }
export const dialogOpen = () => layers.length > 0;

/** Asks for one line of text. */
export function ask(title: string, value: string, label = 'Name', ok = 'OK'): Promise<string | null> {
  return new Promise((done) => {
    let v = value, sent = false;
    const send = (x: string | null, close: () => void) => { if (sent) return; sent = true; done(x); close(); };
    openDialog({ title, onClose: () => { if (!sent) { sent = true; done(null); } },
      body: (close) => <form onSubmit={(e) => { e.preventDefault(); send(v.trim(), close); }}><label class="f"><span class="lb">{label}</span><span class="ct"><input class="in" data-focus defaultValue={value} onInput={(e) => { v = e.currentTarget.value; }} onFocus={(e) => e.currentTarget.select()} /></span></label></form>,
      footer: (close) => <><button class="btn" onClick={() => send(null, close)}>Cancel</button><button class="btn pri" onClick={() => send(v.trim(), close)}>{ok}</button></> });
  });
}
export function confirm(title: string, text: string, ok: string, other?: string): Promise<'ok' | 'other' | null> {
  return new Promise((done) => {
    let sent = false;
    const send = (x: 'ok' | 'other' | null, close: () => void) => { if (sent) return; sent = true; done(x); close(); };
    openDialog({ title, onClose: () => { if (!sent) { sent = true; done(null); } }, body: () => <p>{text}</p>,
      footer: (close) => <><button class="btn" onClick={() => send(null, close)}>Cancel</button>{other && <button class="btn" onClick={() => send('other', close)}>{other}</button>}<button class="btn pri" onClick={() => send('ok', close)}>{ok}</button></> });
  });
}

let toastTimer = 0;
export function toast(text: string, level: 'info' | 'warn' | 'error' = 'info'): void {
  let el = host().querySelector<HTMLElement>('.toasts');
  if (!el) { el = document.createElement('div'); el.className = 'toasts'; el.setAttribute('role', 'status'); host().append(el); }
  render(<div class="toast"><Icon name={level === 'info' ? 'info' : level} /><span>{text}</span></div>, el);
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => render(null, el!), Math.max(2400, text.length * 55));
}
