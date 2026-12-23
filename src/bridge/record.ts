// What instrumented code reports while it runs: where each object was made, which line set each
// value, and how often each line ran.

/** A line that ran, for the how-manieth time, and the calls it ran inside. */
export type Ref = [site: number, nth: number, via: [number, number][]];
/** The calls that handed an object to the code outside them, and where it was in what they returned: "" or ".mesh". */
export type Got = [Ref, string][];

export function createRecorder() {
  const born = new WeakMap<object, Ref>(), got = new WeakMap<object, Got>(), counts: Record<number, number> = {}, perFrame = new Set<number>(), writes = new WeakMap<object, Record<string, Ref>>(), looks = new WeakMap<object, number[]>();
  const stack: [number, number][] = [], controls: any[] = [], state = { inFrame: false }, when = new WeakMap<Ref, number>(), nudges = new WeakMap<object, Record<string, Ref>>(), left = new WeakMap<object, number[]>();
  let order = 0;
  const hit = (id: number): Ref => { counts[id] = (counts[id] ?? 0) + 1; if (state.inFrame) perFrame.add(id); const r: Ref = [id, counts[id] - 1, stack.slice(-6)]; when.set(r, ++order); return r; };
  const note = (o: any, k: string, r: Ref) => { if (!o || typeof o !== 'object') return; let w = writes.get(o); if (!w) writes.set(o, (w = {})); if (k === '*') for (const x of ['x', 'y', 'z']) delete w[x]; w[k] = r; };
  const known = (o: any) => o.isObject3D || o.isMaterial || o.isBufferGeometry || o.isGeometry || o.isColor || o.isTexture || o.isVector3 || o.isFog || o.isFogExp2;
  // What the lines we follow left each position, turn, size and colour at. If it is something else later, other code had a say too.
  const AXIS: Record<string, number> = { x: 0, y: 1, z: 2 }, numbers = (v: any): number[] => (v.isColor ? [v.r, v.g, v.b] : v.isQuaternion ? [v.x, v.y, v.z, v.w] : [v.x, v.y, v.z]);
  const mark = (v: any, k = ''): void => {
    if (!v) return;
    if (v.isVector3 || v.isEuler || v.isColor || v.isQuaternion) { const l = left.get(v); if (l && k in AXIS) l[AXIS[k]] = v[k]; else left.set(v, numbers(v)); } else if (v.isObject3D) for (const x of ['position', 'rotation', 'quaternion', 'scale', 'color', 'groundColor']) mark(v[x]); else if (v.isMaterial) for (const x of ['color', 'emissive', 'specular']) mark(v[x]);
  };
  const off = (v: any): boolean => { const l = v && left.get(v); return !!l && numbers(v).some((x, i) => Math.abs(x - l[i]) > 1e-4 * Math.max(1, Math.abs(x))); };
  /** The parts of an object or material that code we don't follow has changed. */
  const strays = (o: any): string[] => { const both = born.has(o) && !o.isCamera; return both ? ['position', 'scale', 'color', 'groundColor', 'emissive', 'specular'].filter((k) => off(o[k])).concat(o.isObject3D && off(o.rotation) && off(o.quaternion) ? ['rotation'] : []) : []; };
  /** A function of the page's own returned. If it made the object it returns, a new line about that object can go after the call. */
  const returned = (v: any, r: Ref) => {
    const give = (o: any, path: string) => { if (!born.get(o)?.[2].some(([s, n]) => s === r[0] && n === r[1])) return; const l = got.get(o) ?? []; if (l.length < 4) l.push([r, path]); got.set(o, l); };
    if (v.isObject3D) give(v, '');
    else if (!known(v) && !Array.isArray(v)) for (const k of Object.keys(v).slice(0, 40)) { const x = Object.getOwnPropertyDescriptor(v, k)?.value; if (x?.isObject3D && /^[A-Za-z_$][\w$]*$/.test(k)) give(x, '.' + k); }
  };
  const api = {
    /** A call is about to start, and has ended. */
    p: (id: number) => { const r = hit(id); stack.push([id, r[1]]); return stack.length - 1; },
    q: (d: number, v: any) => { const c = stack[d]; stack.length = d; if (c && v && typeof v === 'object' && !state.inFrame) returned(v, [c[0], c[1], stack.slice(-6)]); return v; },
    /** Something was made. */
    n: (id: number, o: any) => { if (o && typeof o === 'object') { const r = hit(id); if (known(o)) { born.set(o, r); mark(o); } else if (o.object?.isCamera && o.target?.isVector3) { born.set(o, r); controls.push(o); } } return o; },
    /** A property is set. */
    w: (id: number, o: any, k: string, v: any) => { note(o, k, hit(id)); o[k] = v; mark(o?.isObject3D || o?.isMaterial ? (v?.isColor ? v : null) : o, k); return v; },
    /** The same for `+=` and its like: a say in the value, unless it turns out to run on every frame. */
    a: (id: number, o: any, k: string, v: any) => { const r = hit(id); if (o && typeof o === 'object') { let n = nudges.get(o); if (!n) nudges.set(o, (n = {})); n[k] = r; } o[k] = v; if (!o?.isObject3D && !o?.isMaterial) mark(o, k); return v; },
    /** A method that sets something is called. */
    c: (id: number, o: any, m: string, a: any[]) => {
      if (o?.isVector3 || o?.isEuler || o?.isColor || o?.isQuaternion) note(o, m === 'setX' ? 'x' : m === 'setY' ? 'y' : m === 'setZ' ? 'z' : '*', hit(id));
      else if (o?.isObject3D) { const r = hit(id); note(m.startsWith('translate') ? o.position : o.rotation, '*', r); if (m === 'lookAt') looks.set(o, a[0]?.isVector3 ? a[0].toArray() : a.slice(0, 3)); } else if (m === 'setClearColor') note(o, 'clearColor', hit(id));
      const out = o[m](...a);
      if (o?.isObject3D) { if (m.startsWith('translate')) mark(o.position); else { mark(o.rotation); mark(o.quaternion); } } else if (o && typeof o === 'object' && !o.isMaterial) mark(o, m.startsWith('set') && m.length === 4 ? m[3].toLowerCase() : '');
      return out;
    },
  };
  /** The lines that set each part of a value. */
  const w = (o: any): Record<string, Ref> | undefined => {
    const x = o && writes.get(o), n = o && nudges.get(o), out: Record<string, Ref> = { ...x };
    for (const k in n) if (!perFrame.has(n[k][0]) && !(when.get(out[k] ?? out['*'])! > when.get(n[k])!)) out[k] = n[k];
    return Object.keys(out).length ? out : undefined;
  };
  return { api, born, got, counts, perFrame, looks, controls, state, w, strays };
}
