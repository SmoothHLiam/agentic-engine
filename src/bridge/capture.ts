// Reads the live scene of an ordinary three.js page so the editor can show it, and applies edits to
// it. Works with any three.js since r110 or so, bundled or not, because it only uses the objects
// the page itself creates.
import { applyValue, assignKeys, cloneFor, colourClass, docKeyOf, keyOf, onThree, ownsMaterial, startOf } from './keys.ts';
import { createRecorder } from './record.ts';

export interface Capture { renderer: any; command(m: any): void }
/** Control over the page's sense of time, provided by the bridge. */
export interface Clock {
  /** Stops frames and clocks. */
  hold(): void;
  /** Stops timers as well. */
  holdTimers(): void;
  /** Runs one frame of a stopped page, `ms` later than the last. */
  tick(ms: number): void;
  paused(): boolean;
  raf(f: FrameRequestCallback): number;
  later(f: () => void, ms: number): void;
}
type Post = (m: any, t?: Transferable[]) => void;

export function installCapture(mode: 'play' | 'preview', post: Post, clock: Clock): Capture {
  let revision = 0, main: any = null, cam: any = null, renderer: any = null, frames = 0, frozen = false, started = false, depth = 0;
  const ids = new WeakMap<object, string>(), sent = new Map<string, string>();
  let nextId = 1;
  const idOf = (o: any): string => { let i = ids.get(o); if (!i) { i = 'x' + nextId++; ids.set(o, i); } return i; };

  const { api, born, got, counts, perFrame, looks, controls, state, w, strays } = createRecorder();
  if (mode === 'preview') (window as any).__ae = api;

  // ---- finding the scene and the camera
  const weigh = (s: any) => { let n = 0; s.traverse?.(() => n++); return n; };
  onThree({
    register: (r) => { revision = parseInt(r) || revision; },
    renderer: (r) => {
      renderer ??= r;
      const f = r.render;
      r.render = function (s: any, c: any) {
        if (depth === 0 && s?.isScene && c?.isCamera && s.children.length && c.parent?.type !== 'CubeCamera') {
          if (!main || (s !== main && weigh(s) > weigh(main) * 1.5)) { if (main) cam = null; main = s; renderer = r; }
          if (s === main) { cam ??= c; if (!started) { started = true; if (mode === 'preview') first(); } }
        }
        depth++;
        try { return f.apply(this, arguments); } finally { depth--; }
      };
    },
  });

  // ---- holding the page on its first moments while it is being edited
  const euler = (o: any) => [...o.position.toArray(), o.rotation.x, o.rotation.y, o.rotation.z, ...o.scale.toArray()] as number[];
  const base = new Map<any, number[]>();
  const settle = () => { for (const [o, p] of base) { o.position.fromArray(p); o.rotation.set(p[3], p[4], p[5]); o.scale.fromArray(p, 6); } };
  if (mode === 'preview') {
    const next = window.requestAnimationFrame;
    window.requestAnimationFrame = (f) => next((t) => { state.inFrame = true; try { f(t); } finally { state.inFrame = false; } });
    clock.later(() => { if (!started) post({ t: 'waiting' }); }, 5000);
  }
  /** Parts that code we don't follow had changed by the first frame. */
  const strayed = new Map<any, string[]>();
  const remember = () => { const check = (o: any) => { if (!strayed.has(o)) strayed.set(o, strays(o)); }, add = (o: any) => { if (base.has(o)) return; base.set(o, euler(o)); check(o); for (const m of [].concat(o.material ?? [])) check(m); }; if (cam) add(cam); main.traverse(add); };

  /** The first frame is about to be drawn: this is the scene as the code set it up. */
  function first(): void {
    assignKeys(main, cam);
    remember();
    // Let a few frames run, to learn which lines of code animate things, then hold still. Timers
    // keep going a little longer, because some pages build their scene in steps.
    const wait = () => {
      if (++frames < 4) { clock.raf(wait); return; }
      frozen = true; clock.hold(); assignKeys(main, cam); remember(); settle(); send(true); poll();
    };
    clock.raf(wait);
  }
  /** Draws again, letting the page's own frame code run so its effects show, then puts things back. */
  function redraw(): void {
    if (!renderer || !main) return;
    if (mode === 'play') { if (clock.paused()) renderer.render(main, cam); return; }
    let drew = false;
    const f = renderer.render;
    renderer.render = function () { drew = true; return f.apply(this, arguments); };
    clock.tick(0.05);
    renderer.render = f;
    settle();
    if (!drew) { renderer.setRenderTarget?.(null); renderer.render(main, cam); }
  }
  let signature = '', quiet = 0, still = false;
  /** Models and textures arrive later. When the scene grows, tell the editor. */
  function poll(): void {
    clock.later(poll, 400);
    if (!main) return;
    let n = 0, t = 0;
    main.traverse((o: any) => { n++; const m = o.material; for (const x of Array.isArray(m) ? m : m ? [m] : []) for (const k of MAPS) if (x[k]?.image) t += x[k].version ?? 1; });
    const s = n + ':' + t;
    if (s !== signature) { if (signature) { assignKeys(main, cam); if (frozen) remember(); send(false); if (frozen) redraw(); } signature = s; quiet = 0; }
    if (frozen && !still && ++quiet > 4) { still = true; clock.holdTimers(); }
  }

  // ---- reading objects
  const num = (o: any, keys: string[]) => { const r: any = {}; for (const k of keys) if (o[k] !== undefined && o[k] !== null && typeof o[k] !== 'object' && typeof o[k] !== 'function') r[k] = o[k]; return r; };
  const colour = (c: any) => (c ? [c.r, c.g, c.b] : undefined);

  function send(full: boolean): void {
    if (full) sent.clear();
    const geos: any = {}, mats: any = {}, texs: any = {}, pics: any = {}, nodes: any[] = [], jobs: Promise<void>[] = [], transfer: Transferable[] = [];
    const once = (o: any, v: any) => { const i = idOf(o), s = String(v); if (sent.get(i) === s) return false; sent.set(i, s); return true; };
    const attr = (a: any) => { if (!a) return undefined; const src = a.isInterleavedBufferAttribute ? null : a.array; let arr: any; if (src) arr = src.slice(0); else { arr = new Float32Array(a.count * a.itemSize); for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) arr[i * a.itemSize + j] = a.data.array[i * a.data.stride + a.offset + j]; } if (Array.isArray(arr)) arr = new Float32Array(arr); transfer.push(arr.buffer); return { a: arr, s: a.itemSize, n: !!a.normalized }; };
    const geometry = (g: any): string => {
      const i = idOf(g);
      if (!once(g, `${g.attributes?.position?.version}:${g.index?.version}`)) return i;
      const attrs: any = {}, at = g.attributes ?? {};
      for (const k of ['position', 'normal', 'uv', 'uv2', 'color', 'skinIndex', 'skinWeight']) if (at[k]) attrs[k] = attr(at[k]);
      const p: any = {};
      for (const [k, v] of Object.entries(g.parameters ?? {})) if (typeof v === 'number' || typeof v === 'boolean') p[k] = v; else p[k] = null;
      geos[i] = { type: g.type, name: g.name, params: p, attrs, index: g.index ? attr(g.index) : null, groups: (g.groups ?? []).map((x: any) => ({ ...x })), range: { start: g.drawRange?.start ?? 0, count: Number.isFinite(g.drawRange?.count) ? g.drawRange.count : -1 }, site: born.get(g) };
      return i;
    };
    const picture = (img: any): string | null => {
      if (!img) return null;
      const i = idOf(img);
      if (sent.has('p' + i)) return i;
      if (Array.isArray(img) || (!img.data && !(img.width || img.videoWidth))) return null;
      sent.set('p' + i, '1');
      if (img.data) { if (!img.width) return null; pics[i] = { data: img.data.slice(0), w: img.width, h: img.height }; return i; }
      jobs.push(createImageBitmap(img).then((b) => { pics[i] = b; transfer.push(b); }, () => { sent.delete('p' + i); }));
      return i;
    };
    const texture = (t: any): string => {
      const i = idOf(t), ready = !!(t.image?.width || t.image?.videoWidth || t.image?.data);
      if (!once(t, `${t.version}:${ready}`)) return i;
      texs[i] = { name: t.name, pic: t.isCubeTexture || t.isRenderTargetTexture ? null : picture(t.image), wrapS: t.wrapS, wrapT: t.wrapT, repeat: t.repeat.toArray(), offset: t.offset.toArray(), rotation: t.rotation, center: t.center.toArray(), flipY: t.flipY, mag: t.magFilter, min: t.minFilter, srgb: t.colorSpace === 'srgb' || t.encoding === 3001, format: t.format, type: t.type, src: String(t.image?.currentSrc || t.image?.src || '').slice(0, 300), mapping: t.mapping };
      return i;
    };
    const uniform = (x: any): any => (x?.isTexture ? { t: 'tex', v: texture(x) } : x?.isColor ? { t: 'c', v: colour(x) } : x?.isVector2 || x?.isVector3 || x?.isVector4 ? { t: 'v', v: x.toArray() } : x?.isMatrix4 ? { t: 'm4', v: x.toArray() } : x?.isMatrix3 ? { t: 'm3', v: x.toArray() } : typeof x === 'number' || typeof x === 'boolean' ? { t: 'n', v: x } : Array.isArray(x) && x.every((q) => typeof q === 'number') ? { t: 'a', v: [...x] } : { t: 'n', v: null });
    const material = (m: any): string => {
      const i = idOf(m), v: any = { type: m.type, name: m.name, ...num(m, PROPS) };
      for (const k of COLS) if (m[k]?.isColor) v[k] = colour(m[k]);
      for (const k of MAPS) if (m[k]?.isTexture) v[k] = texture(m[k]);
      if (m.normalScale) v.normalScale = m.normalScale.toArray();
      if (m.isShaderMaterial) { v.vertexShader = m.vertexShader; v.fragmentShader = m.fragmentShader; v.raw = !!m.isRawShaderMaterial; v.defines = { ...m.defines }; v.glsl = m.glslVersion; v.uniforms = {}; v.uw = {}; for (const [k, u] of Object.entries<any>(m.uniforms ?? {})) { v.uniforms[k] = uniform(u?.value); const x = w(u), y = w(u?.value); if (x || y) v.uw[k] = { ...x, ...y }; } }
      v.site = born.get(m); v.stray = strayed.get(m); v.w = w(m); v.cw = {};
      for (const k of COLS) if (m[k]?.isColor) { const x = w(m[k]), b = born.get(m[k]); if (x || b) v.cw[k] = { ...x, born: b }; }
      if (once(m, JSON.stringify(v))) mats[i] = v;
      return i;
    };
    const visit = (o: any, p: string | null): void => {
      const i = idOf(o), rw = w(o.rotation) ?? w(o.quaternion);
      const n: any = { i, p, k: keyOf(o), dk: docKeyOf(o), at: startOf(o), t: o.type, n: o.name, v: o.visible, pose: base.get(o) ?? euler(o), order: o.rotation.order, auto: o.matrixAutoUpdate, m: o.matrixAutoUpdate ? undefined : o.matrix.toArray(), site: born.get(o), got: got.get(o), stray: strayed.get(o), w: { position: w(o.position), rotation: rw, scale: w(o.scale), self: w(o) }, cs: !!o.castShadow, rs: !!o.receiveShadow, ro: o.renderOrder, fc: o.frustumCulled };
      if (looks.has(o) && rw?.['*'] && !rw.x && !rw.y && !rw.z) n.look = looks.get(o);
      const ctl = o === cam || o.isCamera ? controls.find((c) => c.object === o) : null;
      if (ctl) { n.look = ctl.target.toArray(); n.controls = { site: born.get(ctl), w: w(ctl.target) }; }
      if (o.geometry?.attributes) n.g = geometry(o.geometry);
      if (o.material) { n.mt = Array.isArray(o.material) ? o.material.map(material) : [material(o.material)]; n.multi = Array.isArray(o.material); n.own = ownsMaterial(o); }
      if (o.isInstancedMesh) { const a = o.instanceMatrix.array.slice(0), c = o.instanceColor?.array.slice(0); transfer.push(a.buffer); if (c) transfer.push(c.buffer); n.inst = { count: o.count, a, c }; }
      if (o.isSkinnedMesh && o.skeleton) n.skin = { bones: o.skeleton.bones.map(idOf), inv: o.skeleton.boneInverses.map((x: any) => x.toArray()), bind: o.bindMatrix.toArray(), mode: o.bindMode };
      if (o.isLight) {
        n.light = { ...num(o, ['intensity', 'distance', 'decay', 'angle', 'penumbra', 'width', 'height']), color: colour(o.color), ground: colour(o.groundColor), cw: { ...w(o.color), born: born.get(o.color) }, gw: { ...w(o.groundColor), born: o.groundColor && born.get(o.groundColor) } };
        if (o.target) { o.target.updateMatrixWorld?.(); const e = o.target.matrixWorld.elements; n.light.target = [e[12], e[13], e[14]]; n.light.tw = w(o.target.position); }
        if (o.shadow?.camera) { const s = o.shadow; n.light.shadow = { w: s.mapSize.x, h: s.mapSize.y, bias: s.bias, normalBias: s.normalBias, radius: s.radius, cam: num(s.camera, ['near', 'far', 'left', 'right', 'top', 'bottom', 'fov']) }; }
      }
      if (o.isCamera) n.cam = { ortho: !!o.isOrthographicCamera, main: o === cam, ...num(o, ['fov', 'near', 'far', 'aspect', 'left', 'right', 'top', 'bottom', 'zoom']) };
      nodes.push(n);
      for (const c of o.children) visit(c, i);
    };
    if (cam && !within(cam, main)) visit(cam, null);
    for (const c of main.children) visit(c, null);
    const C = colourClass(main), bg = main.background, f = main.fog, legacy = revision >= 155 ? renderer._useLegacyLights === true : revision >= 150 ? renderer.useLegacyLights !== false : !renderer.physicallyCorrectLights;
    const scene = { name: main.name, site: born.get(main), background: bg?.isColor ? { c: colour(bg), site: born.get(bg), w: w(bg) } : bg?.isTexture && !bg.isCubeTexture ? { t: texture(bg) } : bg ? { other: true } : null, fog: f ? { c: colour(f.color), near: f.near, far: f.far, density: f.density, site: born.get(f), w: w(f), cw: { ...w(f.color), born: born.get(f.color) } } : null, env: !!main.environment, envI: main.environmentIntensity ?? 1, w: w(main) };
    let clear = [0, 0, 0, 1];
    try { if (C) { const c = new C(); renderer.getClearColor(c); clear = [c.r, c.g, c.b, renderer.getClearAlpha()]; } } catch { /* very old versions return the colour instead */ }
    const view = { tone: renderer.toneMapping ?? 0, exposure: renderer.toneMappingExposure ?? 1, srgb: renderer.outputColorSpace ? renderer.outputColorSpace === 'srgb' : renderer.outputEncoding === 3001, managed: C ? new C(0x808080).r < 0.3 : true, shadows: !!renderer.shadowMap?.enabled, legacy, clear, w: w(renderer) };
    const out = { t: 'scene', full, mode, nodes, geos, mats, texs, pics, scene, counts, perFrame: [...perFrame], revision, view };
    Promise.all(jobs).then(() => post(out, transfer.filter((x, k) => transfer.indexOf(x) === k)));
  }
  const within = (o: any, top: any) => { for (let p = o; p; p = p.parent) if (p === top) return true; return false; };

  // ---- live transforms while playing
  if (mode === 'play') {
    let k = 0, going = false;
    const last = new Map<string, string>();
    const loop = () => {
      clock.raf(loop);
      if (!main || k++ % 3) return;
      assignKeys(main, cam);
      if (!going) { going = true; send(true); poll(); }
      const keys: string[] = [], data: number[] = [];
      const add = (o: any) => { const key = keyOf(o); if (!key) return; const p = [...o.position.toArray(), o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w, ...o.scale.toArray()], s = p.map((n: number) => n.toFixed(3)).join() + o.visible; if (last.get(key) === s) return; last.set(key, s); keys.push(key); data.push(...p, o.visible ? 1 : 0); };
      if (cam) add(cam);
      main.traverse(add);
      if (keys.length) { const f = new Float32Array(data); post({ t: 'livexf', keys, data: f }, [f.buffer]); }
    };
    clock.raf(loop);
  }

  // ---- edits from the editor
  const find = (key: string) => { if (key === 'renderer') return renderer; if (cam && keyOf(cam) === key) return cam; if (main && keyOf(main) === key) return main; let r: any = null; main?.traverse((o: any) => { if (keyOf(o) === key) r = o; }); return r; };
  let pending = 0;
  const soon = () => { if (!pending) pending = clock.raf(() => { pending = 0; redraw(); }); };
  return {
    get renderer() { return renderer; },
    command(m) {
      if (m.c === 'edit') {
        for (const e of m.list) {
          const o = find(e.k);
          if (!o) continue;
          for (const [p, v] of Object.entries<any>(e.set)) { if (p === 'name') o.name = v; else if (p === 'look') { const c = controls.find((x) => x.object === o); if (c) c.target.fromArray(v); o.lookAt(v[0], v[1], v[2]); } else applyValue(o, p, v, e.own, main); }
          if (base.has(o)) base.set(o, euler(o));
        }
        soon();
      } else if (m.c === 'clone') { const o = find(m.a.of); if (o && !find(m.a.id)) { cloneFor(m.a, o); assignKeys(main, cam); remember(); for (const e of m.edits ?? []) { const x = find(e.k); if (x) for (const [p, v] of Object.entries<any>(e.set)) applyValue(x, p, v, true, main); } send(false); signature = ''; soon(); } } else if (m.c === 'unclone') { const o = find(m.id); if (o) { o.parent?.remove(o); base.delete(o); send(false); signature = ''; soon(); } } else if (m.c === 'resend') { if (main && frozen) send(true); }
    },
  };
}

const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'displacementMap', 'gradientMap', 'specularMap', 'lightMap', 'matcap'];
const COLS = ['color', 'emissive', 'specular', 'sheenColor', 'attenuationColor'];
const PROPS = ['roughness', 'metalness', 'emissiveIntensity', 'opacity', 'transparent', 'side', 'flatShading', 'wireframe', 'vertexColors', 'alphaTest', 'depthWrite', 'depthTest', 'blending', 'fog', 'toneMapped', 'size', 'sizeAttenuation', 'linewidth', 'shininess', 'clearcoat', 'clearcoatRoughness', 'transmission', 'thickness', 'ior', 'sheen', 'iridescence', 'reflectivity', 'bumpScale', 'displacementScale', 'aoMapIntensity', 'envMapIntensity', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits', 'visible', 'dashSize', 'gapSize', 'rotation'];
