// How an edit remembers which object it belongs to, in pages that never name their objects.
// The key is where the object sits in the scene when the page draws its first frame: the 3rd child's
// 1st child is "2.0:Mesh". The editor and the exported page work it out the same way.

const keys = new WeakMap<object, string>();
const scenes: any[] = [];

export const noteScene = (s: any): void => { if (!scenes.includes(s)) scenes.push(s); };
export const keyOf = (o: any): string | undefined => keys.get(o);

/** Gives a key to every object under `scene` that doesn't have one yet. Returns the new ones. */
export function assignKeys(scene: any, camera: any): any[] {
  const fresh: any[] = [], n = Math.max(0, scenes.indexOf(scene)), prefix = n ? n + '/' : '';
  if (camera && !keys.has(camera) && !camera.parent) { keys.set(camera, prefix + 'camera'); fresh.push(camera); }
  const visit = (o: any, path: string) => { o.children.forEach((c: any, i: number) => { const p = path ? `${path}.${i}` : String(i); if (!keys.has(c)) { keys.set(c, `${prefix}${p}:${c.type}`); fresh.push(c); } const own = keys.get(c)!; visit(c, own.slice(prefix.length).split(':')[0]); }); };
  if (!keys.has(scene)) { keys.set(scene, prefix + 'scene'); fresh.push(scene); }
  visit(scene, '');
  return fresh;
}
export const setKey = (o: any, k: string): void => { keys.set(o, k); };

/** Watches three.js for new scenes and renderers, through the hook it provides for developer tools. */
export function onThree(fn: { scene?(s: any): void; renderer?(r: any): void; register?(revision: string): void }): void {
  const w = window as any, t: EventTarget = (w.__THREE_DEVTOOLS__ ??= new EventTarget());
  t.addEventListener('register', (e: any) => fn.register?.(String(e.detail?.revision ?? '')));
  t.addEventListener('observe', (e: any) => { const d = e.detail; if (d?.isScene) { noteScene(d); fn.scene?.(d); } else if (d && typeof d.render === 'function' && d.domElement) fn.renderer?.(d); });
}

/** Writes one edited value onto a three.js object. Paths look like "position" or "material.color". */
export function applyValue(o: any, path: string, v: any, ownMaterial = true): void {
  if (path === 'position' || path === 'scale') { o[path].set(v[0], v[1], v[2]); if (!o.matrixAutoUpdate) o.updateMatrix(); return; }
  if (path === 'rotation') { o.rotation.set(v[0], v[1], v[2]); if (!o.matrixAutoUpdate) o.updateMatrix(); return; }
  if (path === 'removed') { if (v) lockHidden(o); else delete o.visible; return; }
  const [head, ...rest] = path.split('.');
  let t = o, k = head;
  if (head === 'material') {
    // Edits belong to this object. When others share its material, it gets a copy of its own first.
    if (ownMaterial && !own.has(o)) { own.add(o); o.material = Array.isArray(o.material) ? o.material.map((m: any) => m.clone()) : o.material.clone(); }
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) put(m, rest[0], v);
    return;
  }
  if (rest.length) { t = o[head]; k = rest[0]; }
  if (t) put(t, k, v);
  if (/^(fov|near|far|left|right|top|bottom|zoom|aspect)$/.test(k)) o.updateProjectionMatrix?.();
}
const own = new WeakSet<object>();
export const ownsMaterial = (o: any): boolean => own.has(o);
function put(t: any, k: string, v: any): void {
  const cur = t[k];
  if (cur && cur.isColor) { cur.set(v); return; }
  if (cur && cur.set && Array.isArray(v)) { cur.set(...v); return; }
  t[k] = v;
  if (t.isMaterial && /^(transparent|side|flatShading|vertexColors|alphaTest|wireframe|map)$/.test(k)) t.needsUpdate = true;
}
function lockHidden(o: any): void { try { Object.defineProperty(o, 'visible', { get: () => false, set: () => {}, configurable: true, enumerable: true }); } catch { o.visible = false; } }

export interface Added { id: string; of: string; name?: string; position?: number[]; rotation?: number[]; scale?: number[] }
export interface EditDoc { objects?: Record<string, Record<string, any>>; added?: Added[] }

/** Copies an object for a duplicate made in the editor. */
export function cloneFor(a: Added, src: any): any {
  const c = src.clone();
  if (a.name) c.name = a.name;
  for (const k of ['position', 'rotation', 'scale'] as const) if (a[k]) applyValue(c, k, a[k]);
  setKey(c, a.id);
  (src.parent ?? src).add?.(c);
  return c;
}
