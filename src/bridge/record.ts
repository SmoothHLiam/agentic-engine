// What instrumented code reports while it runs: where each object was made, which line set each
// value, and how often each line ran.

/** A line that ran, for the how-manieth time, and the calls it ran inside. */
export type Ref = [site: number, nth: number, via: [number, number][]];

export function createRecorder() {
  const born = new WeakMap<object, Ref>(), counts: Record<number, number> = {}, perFrame = new Set<number>(), writes = new WeakMap<object, Record<string, Ref>>(), looks = new WeakMap<object, number[]>();
  const stack: [number, number][] = [], controls: any[] = [], state = { inFrame: false };
  const hit = (id: number): Ref => { counts[id] = (counts[id] ?? 0) + 1; if (state.inFrame) perFrame.add(id); return [id, counts[id] - 1, stack.slice(-6)]; };
  const note = (o: any, k: string, r: Ref) => { if (!o || typeof o !== 'object') return; let w = writes.get(o); if (!w) writes.set(o, (w = {})); if (k === '*') for (const x of ['x', 'y', 'z']) delete w[x]; w[k] = r; };
  const known = (o: any) => o.isObject3D || o.isMaterial || o.isBufferGeometry || o.isGeometry || o.isColor || o.isTexture || o.isVector3 || o.isFog || o.isFogExp2;
  const api = {
    /** A call is about to start, and has ended. */
    p: (id: number) => { const r = hit(id); stack.push([id, r[1]]); return stack.length - 1; },
    q: (d: number, v: any) => { stack.length = d; return v; },
    /** Something was made. */
    n: (id: number, o: any) => { if (o && typeof o === 'object') { const r = hit(id); if (known(o)) born.set(o, r); else if (o.object?.isCamera && o.target?.isVector3) { born.set(o, r); controls.push(o); } } return o; },
    /** A property is set. */
    w: (id: number, o: any, k: string, v: any) => { note(o, k, hit(id)); return (o[k] = v); },
    /** A method that sets something is called. */
    c: (id: number, o: any, m: string, a: any[]) => {
      if (o?.isVector3 || o?.isEuler || o?.isColor || o?.isQuaternion) note(o, m === 'setX' ? 'x' : m === 'setY' ? 'y' : m === 'setZ' ? 'z' : '*', hit(id));
      else if (o?.isObject3D) { const r = hit(id); note(m.startsWith('translate') ? o.position : o.rotation, '*', r); if (m === 'lookAt') looks.set(o, a[0]?.isVector3 ? a[0].toArray() : a.slice(0, 3)); } else if (m === 'setClearColor') note(o, 'clearColor', hit(id));
      return o[m](...a);
    },
  };
  /** The lines that set each part of a value. */
  const w = (o: any): Record<string, Ref> | undefined => { const x = o && writes.get(o); return x ? { ...x } : undefined; };
  return { api, born, counts, perFrame, looks, controls, state, w };
}
