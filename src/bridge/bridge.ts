// Runs first inside the Game view's sandboxed frame. It reports to the editor and takes orders from it.
import { installFiles, type VFile } from './vfs.ts';
import { componentDef } from '../shared/schema.ts';
import { formatValue } from '../shared/values.ts';
import { installCapture, type Capture } from './capture.ts';

export interface BridgeConfig {
  mode: 'play' | 'preview';
  kind: 'native' | 'live' | 'other';
  files: Record<string, VFile>;
  base: string;
  storage: Record<string, string>;
  muted: boolean;
  scene?: string;
  /** Line of the page the bridge was inserted on, so it can be left out of stack traces. */
  line: number;
}

const cfg: BridgeConfig = (window as any).__AE_CFG;
let engine: any = null;
let capture: Capture | null = null;
const post = (m: any, transfer: Transferable[] = []) => { try { parent.postMessage({ __ae: 1, ...m }, '*', transfer); } catch (e) { parent.postMessage({ __ae: 1, t: 'log', level: 'warn', text: 'The editor could not read part of this page: ' + e, stack: '' }, '*'); } };

// ---------------------------------------------------------------- timers

const later = window.setTimeout.bind(window), every = window.setInterval.bind(window), forget = window.clearTimeout.bind(window);
/** While timers are stopped, what they would have run waits here. */
const due = new Map<number, () => void>();
let timersHeld = false;
window.setTimeout = ((f: any, ms?: number, ...a: any[]) => { if (typeof f !== 'function') return later(f, ms); f = guard(f); const id: number = later(() => { if (timersHeld) due.set(id, () => f(...a)); else f(...a); }, ms); return id; }) as any;
window.setInterval = ((f: any, ms?: number, ...a: any[]) => (typeof f === 'function' ? every(guard(() => { if (!timersHeld) f(...a); }), ms) : every(f, ms))) as any;
window.clearTimeout = ((id: number) => { due.delete(id); forget(id); }) as any;
function holdTimers(v: boolean): void { timersHeld = v; if (!v) { const list = [...due.values()]; due.clear(); for (const f of list) later(f, 0); } }

// ---------------------------------------------------------------- storage

/** Sandboxed frames have no localStorage, and many games crash without one. */
(function storage() {
  const make = (init: Record<string, string>, save: boolean) => {
    const m = new Map(Object.entries(init));
    let timer = 0;
    const changed = () => { if (!save) return; forget(timer); timer = later(() => post({ t: 'store', data: Object.fromEntries(m) }), 100); };
    const api = { getItem: (k: any) => m.get(String(k)) ?? null, setItem: (k: any, v: any) => { m.set(String(k), String(v)); changed(); }, removeItem: (k: any) => { m.delete(String(k)); changed(); }, clear: () => { m.clear(); changed(); }, key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } };
    return new Proxy(api as any, { get: (t, k) => (k in t ? t[k] : m.get(String(k))), set: (t, k, v) => { t.setItem(k, v); return true; }, deleteProperty: (t, k) => { t.removeItem(k); return true; } });
  };
  for (const [k, d, s] of [['localStorage', cfg.storage, true], ['sessionStorage', {}, false]] as const) { try { void (window as any)[k].length; } catch { try { Object.defineProperty(window, k, { value: make(d as any, s), configurable: true }); } catch { /* leave it */ } } }
  try { void document.cookie; } catch { try { Object.defineProperty(document, 'cookie', { get: () => '', set: () => {}, configurable: true }); } catch { /* leave it */ } }
})();

const lookup = installFiles(cfg.files, cfg.base);

// ---------------------------------------------------------------- console and errors

const real = { ...console };

function show(v: any, depth = 0): string {
  if (typeof v === 'string') return depth ? JSON.stringify(v) : v;
  if (v === null || v === undefined || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (typeof v === 'function') return `function ${v.name || '(anonymous)'}`;
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  try {
    if (v.isVector2 || v.isVector3 || v.isVector4 || v.isEuler || v.isQuaternion) return `(${v.toArray().filter((n: any) => typeof n === 'number').map((n: number) => +n.toFixed(3)).join(', ')})`;
    if (v.isColor) return '#' + v.getHexString();
    if (v.gameObject && v.typeName) return `${v.gameObject.name} (${v.typeName})`;
    if (v.object3D && v.name !== undefined) return `${v.name} (GameObject)`;
    if (v.isObject3D) return `${v.type}${v.name ? ` "${v.name}"` : ''}`;
    if (v.isMaterial || v.isBufferGeometry || v.isTexture) return `${v.type || 'Texture'}${v.name ? ` "${v.name}"` : ''}`;
    if (v instanceof Element) return `<${v.tagName.toLowerCase()}${v.id ? ` id="${v.id}"` : ''}>`;
    if (depth > 2) return Array.isArray(v) ? '[...]' : '{...}';
    if (Array.isArray(v)) return `[${v.slice(0, 40).map((x) => show(x, depth + 1)).join(', ')}${v.length > 40 ? `, ... ${v.length} items` : ''}]`;
    if (v instanceof Map) return `Map(${v.size}) {${[...v].slice(0, 20).map(([k, x]) => `${show(k, 1)} => ${show(x, depth + 1)}`).join(', ')}}`;
    if (v instanceof Set) return `Set(${v.size}) {${[...v].slice(0, 20).map((x) => show(x, depth + 1)).join(', ')}}`;
    const k = Object.keys(v), n = v.constructor?.name;
    return `${n && n !== 'Object' ? n + ' ' : ''}{${k.slice(0, 20).map((x) => `${x}: ${show(v[x], depth + 1)}`).join(', ')}${k.length > 20 ? ', ...' : ''}}`;
  } catch { return Object.prototype.toString.call(v); }
}
function format(args: any[]): string {
  if (typeof args[0] === 'string' && /%[sdifoOc]/.test(args[0])) { let i = 1; const s = args[0].replace(/%([sdifoOc%])/g, (m, c) => (c === '%' ? '%' : i >= args.length ? m : c === 'c' ? (i++, '') : c === 'd' || c === 'i' ? String(parseInt(args[i++])) : c === 'f' ? String(parseFloat(args[i++])) : show(args[i++]))); return [s, ...args.slice(i).map((a) => show(a))].join(' '); }
  return args.map((a) => show(a)).join(' ');
}
/** Drops the bridge's own frames. What is left points at the page's code. */
const trace = (s = '') => s.split('\n').filter((l) => /:\d+:\d+/.test(l) && !new RegExp(`(srcdoc|blob:[^)]*):${cfg.line}:`).test(l)).slice(0, 12).map((l) => l.trim().replace(/data:text\/javascript[^:)]*/g, 'module')).join('\n');

// Safari throws here, on every frame of a game that looks for controllers, instead of saying there are none.
const pads = navigator.getGamepads?.bind(navigator);
if (pads) navigator.getGamepads = () => { try { return pads(); } catch { return []; } };

let budget = 400;
every(() => { if (budget <= 0) post({ t: 'log', level: 'warn', text: 'The page is logging too fast. Some messages were left out.', stack: '' }); budget = 400; }, 1000);
for (const [k, level] of [['log', 'log'], ['info', 'log'], ['debug', 'log'], ['warn', 'warn'], ['error', 'error'], ['trace', 'log'], ['table', 'log'], ['dir', 'log']] as const) {
  (console as any)[k] = (...a: any[]) => {
    (real as any)[k].apply(console, a);
    if (budget-- <= 0) return;
    const err = a.find((x) => x instanceof Error);
    const text = format(err && typeof a[0] === 'string' && a[0].includes(err.message) ? a.filter((x) => x !== err) : a);
    post({ t: 'log', level, text, stack: trace(err ? err.stack : new Error().stack) });
  };
}
console.assert = (ok: any, ...a: any[]) => { if (!ok) console.error('Assertion failed:', ...a); };
console.clear = () => { real.clear(); post({ t: 'clear' }); };

/**
 * Safari hides what went wrong in a script of a sandboxed page: listeners only hear "Script error.".
 * So code called from here is watched directly, and its error reported before Safari gets to see it.
 */
let told: unknown = null;
const fail = (e: any): void => { told = e; post({ t: 'log', level: 'error', text: e instanceof Error ? `${e.name}: ${e.message}` : show(e), stack: trace(e?.stack) }); };
function guard<A extends any[]>(f: (...a: A) => any): (...a: A) => any { return function (this: any, ...a: A) { try { return f.apply(this, a); } catch (e) { fail(e); throw e; } }; }

addEventListener('error', (e: any) => {
  // Already reported, in full.
  if (told && (e.error === told || /^Script error/.test(e.message ?? ''))) { told = null; return; }
  // Browsers report this when a page resizes something while handling a resize. Nothing is wrong.
  if (/^ResizeObserver loop/.test(e.message ?? '')) { e.stopImmediatePropagation(); return; }
  const el = e.target as any;
  if (el && el !== window && (el.src || el.href)) { const u = el.src || el.href; post({ t: 'log', level: 'error', text: `Couldn't load ${el.tagName.toLowerCase()} ${u.startsWith('data:') ? '(embedded)' : u}`, stack: '' }); return; }
  post({ t: 'log', level: 'error', text: /^Script error/.test(e.message || 'Script error') ? 'A script failed, but this browser hides why. Chrome shows the full message.' : e.message, stack: trace(e.error?.stack) || (e.lineno ? `at about:srcdoc:${e.lineno}:${e.colno}` : '') });
}, true);
addEventListener('unhandledrejection', (e) => { const r: any = e.reason; post({ t: 'log', level: 'error', text: `Unhandled promise rejection: ${r instanceof Error ? `${r.name}: ${r.message}` : show(r)}`, stack: trace(r?.stack) }); });

// ---------------------------------------------------------------- sound

const gains = new Set<GainNode>();
let muted = cfg.muted || cfg.mode === 'preview';
const route = AudioNode.prototype.connect;
AudioNode.prototype.connect = function (this: AudioNode, to: any, ...r: any[]) {
  if (to instanceof AudioDestinationNode && !(to instanceof (window as any).OfflineAudioContext)) {
    const c = to.context as any;
    if (c.constructor.name !== 'OfflineAudioContext') { if (!c.__ae) { c.__ae = c.createGain(); c.__ae.gain.value = muted ? 0 : 1; gains.add(c.__ae); (route as any).call(c.__ae, to); } return (this === c.__ae ? to : (route as any).call(this, c.__ae, ...r)) as any; }
  }
  return (route as any).call(this, to, ...r);
} as any;
const mute = (v: boolean) => { muted = v; for (const g of gains) g.gain.value = v ? 0 : 1; document.querySelectorAll('audio,video').forEach((m: any) => { m.muted = v; }); };

// ---------------------------------------------------------------- frames: pausing, stepping, counting

const raf0 = window.requestAnimationFrame.bind(window), caf0 = window.cancelAnimationFrame.bind(window), now0 = performance.now.bind(performance);
/** Browsers give no frames to a page that sits behind another tab of the editor. A timer steps in. */
const spare = new Map<number, number>();
const caf = (id: number): void => { forget(spare.get(id)!); spare.delete(id); caf0(id); };
const raf = (g: FrameRequestCallback): number => { const f = guard(g); const id: number = raf0((t) => { caf(id); f(t); }), wait = () => { if (document.hidden && cfg.mode === 'play') { spare.set(id, later(wait, 500)); return; } caf(id); f(now0()); }; spare.set(id, later(wait, cfg.mode === 'play' ? 45 : 90)); return id; };
let paused = false, offset = 0, pausedAt = 0, waiting = new Map<number, FrameRequestCallback>(), ids = 1, frames = 0, spent = 0, lastStat = now0();
performance.now = () => (paused ? pausedAt : now0()) - offset;
if (cfg.mode === 'preview') { const date0 = Date.now, t0 = date0() - now0(); Date.now = () => (paused ? Math.round(t0 + pausedAt) : date0()); for (const k of ['alert', 'print'] as const) (window as any)[k] = () => {}; }
const live = new Map<number, number>();
window.requestAnimationFrame = (f) => {
  const id = ids++;
  if (paused) { waiting.set(id, f); return id; }
  live.set(id, raf((t) => { live.delete(id); if (paused) { waiting.set(id, f); return; } const a = now0(); f(t - offset); spent += now0() - a; }));
  return id;
};
window.cancelAnimationFrame = (id) => { waiting.delete(id); const r = live.get(id); if (r !== undefined) { caf(r); live.delete(id); } };
function setPaused(p: boolean): void {
  if (p === paused) return;
  if (p) { pausedAt = now0(); paused = true; } else { offset += now0() - pausedAt; paused = false; const w = waiting; waiting = new Map(); for (const f of w.values()) window.requestAnimationFrame(f); }
  if (cfg.mode === 'play') holdTimers(p);
  engine?.pause(p);
}
function step(ms = 1000 / 60): void { if (engine) { tellAll = true; engine.step(); tellAll = false; return; } const w = waiting; waiting = new Map(); pausedAt += ms; for (const f of w.values()) { try { f(pausedAt - offset); } catch (e) { console.error(e); } } }

function count(): void { raf(count); if (!paused) frames++; const n = now0(); if (n - lastStat < 400) return; const r = engine?.renderer ?? capture?.renderer, i = r?.info; post({ t: 'stats', fps: paused ? 0 : (frames * 1000) / (n - lastStat), ms: frames ? spent / frames : 0, calls: i?.render.calls ?? 0, tris: i?.render.triangles ?? 0, geometries: i?.memory.geometries ?? 0, textures: i?.memory.textures ?? 0, programs: i?.programs?.length ?? 0, w: r?.domElement.width ?? innerWidth, h: r?.domElement.height ?? innerHeight, objects: engine ? engine.world.byId.size : undefined }); frames = 0; spent = 0; lastStat = n; }
raf(() => count());

// ---------------------------------------------------------------- the engine, when the page uses it

let watched: string[] = [];
const index = new Map<any, number>(), lastXf = new Map<any, string>();

const comps = (go: any) => go.components.map((c: any) => [c.typeName, c._enabled]);
function sendTree(): void {
  const out: any[] = [], visit = (go: any, p: string | null) => { out.push({ id: go.id, i: index.get(go) ?? -1, p, n: go.name, a: go.activeSelf, tag: go.tag, layer: go.layer, pf: go.node?.prefab && go.node.instance === go.node ? go.node.prefab : null, c: comps(go) }); go.children.forEach((c: any) => visit(c, go.id)); };
  engine.world.rootObjects.forEach((g: any) => visit(g, null));
  post({ t: 'tree', nodes: out });
}
const srgb = (c: any) => { const o = { r: 0, g: 0, b: 0 }; c.getRGB(o, 'srgb'); return { ...o, a: c.a ?? 1 }; };
/** A component's value as attribute text. */
function text(def: any, v: any): string { try { return formatValue(def, v?.isColor ? srgb(v) : v?.isVector3 ? [v.x, v.y, v.z] : v?.isVector2 ? [v.x, v.y] : v?.object3D ? v.name : v); } catch { return ''; } }
function guess(v: any): string | null { return typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : typeof v === 'string' ? 'string' : v?.isVector3 ? 'vector3' : v?.isVector2 ? 'vector2' : v?.isColor ? 'color' : v?.object3D ? 'object' : null; }
function sendValues(): void {
  const out: Record<string, any> = {};
  for (const id of watched) {
    const go = engine.world.byId.get(id);
    if (!go) continue;
    const rb = go.components.find((c: any) => c.typeName === 'Rigidbody');
    out[id] = { info: { speed: rb?._body ? rb.velocity.length() : 0 }, comps: go.components.map((c: any) => { const d = componentDef(c.typeName), vals: Record<string, string> = {}, types: Record<string, string> = {}; if (d) for (const p of d.props) vals[p.name] = text(p, c._values[p.name]); else for (const k of Object.keys(c)) { if (k.startsWith('_') || k === 'destroyed' || k === 'gameObject' || k === 'source') continue; const t = guess(c[k]); if (t) { vals[k] = text({ type: t }, c[k]); types[k] = t; } } return { type: c.typeName, enabled: c._enabled, vals, types }; }) };
  }
  post({ t: 'values', values: out });
}
let tick = 0, treeDirty = false, sendAll = true;
/** After a single step the editor hears about everything at once, not a few frames later. */
let tellAll = false;
function onFrame(): void {
  tick++;
  if (treeDirty && (tellAll || tick % 6 === 0)) { treeDirty = false; sendTree(); }
  if (tellAll || tick % 2 === 0) {
    const ids: string[] = [], data: number[] = [];
    for (const go of engine.world.byId.values()) {
      const o = go.object3D, a = [o.position.x, o.position.y, o.position.z, o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w, o.scale.x, o.scale.y, o.scale.z], k = a.map((n: number) => n.toFixed(3)).join();
      if (!sendAll && lastXf.get(go) === k) continue;
      lastXf.set(go, k); ids.push(go.id); data.push(...a);
    }
    sendAll = false;
    if (ids.length) { const f = new Float32Array(data); post({ t: 'xf', ids, data: f }, [f.buffer]); }
  }
  if (watched.length && (tellAll || tick % 6 === 0)) sendValues();
}
if (cfg.kind === 'native') (window as any).__AE_EDITOR__ = {
  mode: cfg.mode, scene: cfg.scene,
  onEngine(e: any) {
    engine = e;
    if (cfg.muted && e.audio) e.audio.muted = false;
    e.world.assets.resolveUrl = (p: string) => lookup(p) ?? p;
    e.onSceneLoaded = () => {
      index.clear(); lastXf.clear(); sendAll = true;
      if (cfg.mode !== 'play') { post({ t: 'ready' }); return; }
      [...e.world.byId.values()].forEach((g: any, i: number) => index.set(g, i));
      sendTree(); post({ t: 'ready', scene: e.sceneName });
      e.world.onHierarchyChanged = () => { treeDirty = true; };
      if (paused) e.pause(true);
    };
    if (cfg.mode === 'play') e.onFrame = onFrame;
  },
};
const compAt = (id: string, type: string, nth: number) => engine?.world.byId.get(id)?.components.filter((c: any) => c.typeName === type)[nth];

// ---------------------------------------------------------------- plain three.js pages

if (cfg.kind === 'live') capture = installCapture(cfg.mode, post, { hold: () => setPaused(true), holdTimers: () => holdTimers(true), tick: step, paused: () => paused, raf, later });

// ---------------------------------------------------------------- orders from the editor

addEventListener('message', (e) => {
  const m = e.data;
  if (e.source !== parent || !m || m.__ae !== 2) return;
  e.stopImmediatePropagation();
  switch (m.c) {
    case 'pause': setPaused(true); break;
    case 'resume': setPaused(false); break;
    case 'step': step(); break;
    case 'mute': mute(m.v); break;
    case 'watch': watched = m.ids; if (engine && watched.length) sendValues(); break;
    case 'xfAll': sendAll = true; break;
    case 'set': { const c = compAt(m.id, m.type, m.nth); if (!c) break; if (componentDef(m.type) || m.prop === 'enabled') c._setAttr(m.prop, m.raw); else c._setAttr(m.prop, m.raw); if (paused) engine.render(); break; }
    case 'transform': { const go = engine?.world.byId.get(m.id); if (go) { go.transform[m.k].set(m.v[0], m.v[1], m.v[2]); if (paused) engine.render(); sendAll = true; } break; }
    case 'node': { const go = engine?.world.byId.get(m.id); if (!go) break; if ('active' in m.attrs) go.setActive(m.attrs.active !== 'false'); if (m.attrs.name) go.name = m.attrs.name; if ('tag' in m.attrs) go.tag = m.attrs.tag ?? 'Untagged'; if ('layer' in m.attrs) go.layer = m.attrs.layer ?? 'Default'; treeDirty = true; if (paused) { sendTree(); engine.render(); } break; }
    case 'markup': if (engine) { engine.setSources(m.scenes); engine.load(m.scene).then(() => engine.render()); } break;
    default: capture?.command(m);
  }
}, true);

addEventListener('keydown', (e) => {
  const k = e.ctrlKey || e.metaKey;
  if ((k && e.code === 'KeyP') || (k && e.code === 'KeyS') || (e.shiftKey && e.code === 'Space' && k)) { e.preventDefault(); e.stopImmediatePropagation(); post({ t: 'key', code: e.code, shift: e.shiftKey, alt: e.altKey }); }
}, true);
addEventListener('pointerdown', () => post({ t: 'focus' }), true);
addEventListener('contextmenu', (e) => { if (cfg.mode === 'preview') e.preventDefault(); });
