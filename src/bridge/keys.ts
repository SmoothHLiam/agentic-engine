// How an edit remembers which object it belongs to, in pages that never name their objects.
// The key is where the object sits in the scene when the page draws its first frame: the 3rd child's
// 1st child is "2.0:Mesh". The editor and the exported page work it out the same way.

interface Shared { keys: WeakMap<object, string>; start: WeakMap<object, number[]>; doc: WeakMap<object, string>; own: WeakSet<object>; taken: Set<string>; scenes: any[] }
/** One copy per page, so the editor and the page's own saved-edits script agree. */
const S: Shared = ((globalThis as any).__aeShared ??= { keys: new WeakMap(), start: new WeakMap(), doc: new WeakMap(), own: new WeakSet(), taken: new Set(), scenes: [] });

export const noteScene = (s: any): void => { if (!S.scenes.includes(s)) S.scenes.push(s); };
export const keyOf = (o: any): string | undefined => S.keys.get(o);
/** Where the code put an object, before any saved edit moved it. */
export const startOf = (o: any): number[] | undefined => S.start.get(o);
/** The key a saved edit used for this object, when that isn't its key any more. */
export const docKeyOf = (o: any): string | undefined => S.doc.get(o);
export const setDocKey = (o: any, k: string): void => { S.doc.set(o, k); };
export const setKey = (o: any, k: string): void => { S.keys.set(o, k); S.taken.add(k); };
export const isAdded = (k: string): boolean => /^a\d+$/.test(k);

/** Gives a key to every object under `scene` that doesn't have one yet. Returns the new ones. */
export function assignKeys(scene: any, camera: any): any[] {
  const fresh: any[] = [], n = Math.max(0, S.scenes.indexOf(scene)), prefix = n ? n + '/' : '';
  const give = (o: any, path: string, type: string) => { let k = prefix + path + type; for (let i = 2; S.taken.has(k); i++) k = `${prefix}${path}~${i}${type}`; setKey(o, k); S.start.set(o, o.position?.toArray() ?? [0, 0, 0]); fresh.push(o); };
  if (camera && !S.keys.has(camera) && !camera.parent) give(camera, 'camera', '');
  if (!S.keys.has(scene)) give(scene, 'scene', '');
  const visit = (o: any, path: string) => {
    let i = 0;
    for (const c of o.children) {
      const had = S.keys.get(c);
      if (had && isAdded(had)) { visit(c, had); continue; }
      const p = path ? `${path}.${i}` : String(i);
      i++;
      if (!had) give(c, p, ':' + c.type);
      visit(c, S.keys.get(c)!.slice(prefix.length).split(':')[0]);
    }
  };
  visit(scene, '');
  return fresh;
}

/** Watches three.js for new scenes and renderers, through the hook it provides for developer tools. */
export function onThree(fn: { scene?(s: any): void; renderer?(r: any): void; register?(revision: string): void }): void {
  const w = window as any, t: EventTarget = (w.__THREE_DEVTOOLS__ ??= new EventTarget());
  t.addEventListener('register', (e: any) => fn.register?.(String(e.detail?.revision ?? '')));
  t.addEventListener('observe', (e: any) => { const d = e.detail; if (d?.isScene) { noteScene(d); fn.scene?.(d); } else if (d && typeof d.render === 'function' && d.domElement) fn.renderer?.(d); });
}

/** The page's own Color class. */
export function colourClass(scene: any): any { let c: any = null; scene?.traverse((o: any) => { c ??= (o.material?.color ?? o.color)?.constructor ?? null; }); return c; }

/** Writes one edited value onto a three.js object. Paths look like "position" or "material.color". */
export function applyValue(o: any, path: string, v: any, ownMaterial = true, scene?: any): void {
  if (path === 'position' || path === 'scale' || path === 'rotation') { o[path].set(v[0], v[1], v[2]); if (!o.matrixAutoUpdate) o.updateMatrix(); return; }
  if (path === 'removed') { hide(o, !!v); return; }
  if (path === 'target') { o.target.position.set(v[0], v[1], v[2]); o.target.updateMatrixWorld(); return; }
  if (path === 'clearColor') { o.setClearColor(v, o.getClearAlpha()); return; }
  const [head, ...rest] = path.split('.');
  let t = o, k = head;
  if (head === 'material') {
    // Edits belong to this object. When others share its material, it gets a copy of its own first.
    if (ownMaterial && !S.own.has(o)) { S.own.add(o); o.material = Array.isArray(o.material) ? o.material.map(copyMaterial) : copyMaterial(o.material); }
    const list = !Array.isArray(o.material) ? [o.material] : /^\d+$/.test(rest[0]) ? [o.material[Number(rest.shift())]] : o.material;
    for (const m of list) if (rest[0] === 'uniforms') { if (m.uniforms?.[rest[1]]) put(m.uniforms[rest[1]], 'value', v); } else put(m, rest[0], v);
    return;
  }
  if (head === 'geometry') { const g = o.geometry, p = { ...g.parameters, [rest[0]]: v }; o.geometry = new g.constructor(...Object.values(p)); o.geometry.name = g.name; return; }
  if (path === 'background' && !o.background?.isColor) { const C = colourClass(scene ?? o); if (C) o.background = new C(v); return; }
  if (rest.length) { t = o[head]; k = rest[0]; }
  if (t) put(t, k, v);
  if (/^(fov|near|far|left|right|top|bottom|zoom)$/.test(path)) o.updateProjectionMatrix?.();
}
export const ownsMaterial = (o: any): boolean => S.own.has(o);
function copyMaterial(m: any): any { const c = m.clone(); if (m.onBeforeCompile) c.onBeforeCompile = m.onBeforeCompile; if (m.uniforms) for (const k in m.uniforms) if (typeof m.uniforms[k].value === 'number') c.uniforms[k] = m.uniforms[k]; return c; }
function put(t: any, k: string, v: any): void {
  const cur = t[k];
  if (cur && cur.isColor) { cur.set(v); return; }
  if (cur && cur.set && Array.isArray(v)) { cur.set(...v); return; }
  t[k] = v;
  if (t.isMaterial && /^(transparent|side|flatShading|vertexColors|alphaTest|wireframe|map)$/.test(k)) t.needsUpdate = true;
}
const shown = new WeakMap<object, boolean>();
/** Keeps an object out of sight whatever the page's code does with it. */
function hide(o: any, v: boolean): void {
  if (v === shown.has(o)) return;
  if (v) { shown.set(o, o.visible); Object.defineProperty(o, 'visible', { get: () => false, set: (x) => { shown.set(o, x); }, configurable: true, enumerable: true }); } else { Object.defineProperty(o, 'visible', { value: shown.get(o), writable: true, configurable: true, enumerable: true }); shown.delete(o); }
}

export interface Added { id: string; of: string; name?: string; position?: number[]; rotation?: number[]; scale?: number[] }
/** `at` is where the code had put the object, to recognise it again after the code has changed. */
export interface EditDoc { objects?: Record<string, Record<string, any>>; added?: Added[] }

/** Copies an object for a duplicate made in the editor. */
export function cloneFor(a: Added, src: any): any {
  const c = src.clone();
  if (a.name) c.name = a.name;
  for (const k of ['position', 'rotation', 'scale'] as const) if (a[k]) applyValue(c, k, a[k]);
  setKey(c, a.id);
  S.start.set(c, c.position.toArray());
  (src.parent ?? src).add?.(c);
  return c;
}
