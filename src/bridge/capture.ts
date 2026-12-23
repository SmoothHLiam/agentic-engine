// Reads the live scene of an ordinary three.js page so the editor can show it, and applies edits to
// it. Works with any three.js since r110 or so, bundled or not, because it only uses the objects
// the page itself creates.
import { applyValue, assignKeys, cloneFor, keyOf, onThree, ownsMaterial } from './keys.ts';

export interface Capture { renderer: any; command(m: any): void }
type Post = (m: any, t?: Transferable[]) => void;

export function installCapture(mode: 'play' | 'preview', post: Post): Capture {
  let revision = 0, main: any = null, cam: any = null, renderer: any = null, frames = 0, frozen = false, inFrame = false, started = false;
  const ids = new WeakMap<object, string>(), byId = new Map<string, any>(), sent = new Map<string, string>();
  let nextId = 1;
  const idOf = (o: any): string => { let i = ids.get(o); if (!i) { i = 'x' + nextId++; ids.set(o, i); } return i; };

  // ---- what the instrumented code reports: where each object was made and each property was set
  const born = new WeakMap<object, [number, number]>(), counts: Record<number, number> = {}, perFrame = new Set<number>(), writes = new WeakMap<object, Record<string, number>>();
  const hit = (id: number) => { counts[id] = (counts[id] ?? 0) + 1; if (inFrame) perFrame.add(id); return counts[id] - 1; };
  const note = (o: any, k: string, id: number) => { if (!o || typeof o !== 'object') return; let w = writes.get(o); if (!w) writes.set(o, (w = {})); if (k === '*') for (const x of ['x', 'y', 'z']) delete w[x]; w[k] = id; };
  (window as any).__ae = {
    n: (id: number, o: any) => { if (o && typeof o === 'object' && (o.isObject3D || o.isMaterial || o.isBufferGeometry || o.isColor || o.isTexture || o.isVector3 || o.isFog || o.isFogExp2)) born.set(o, [id, hit(id)]); return o; },
    w: (id: number, o: any, k: string, v: any) => { hit(id); note(o, k, id); return (o[k] = v); },
    c: (id: number, o: any, m: string, a: any[]) => {
      if (o && (o.isVector3 || o.isEuler || o.isColor || o.isQuaternion)) { hit(id); note(o, m === 'setX' ? 'x' : m === 'setY' ? 'y' : m === 'setZ' ? 'z' : '*', id); } else if (o?.isObject3D && /^(rotate|translate|lookAt|setRotation)/.test(m)) { hit(id); note(m === 'lookAt' || m.startsWith('rotate') || m.startsWith('setRot') ? o.rotation : o.position, '*', id); }
      return o[m](...a);
    },
  };

  // ---- finding the scene and the camera
  const weigh = (s: any) => { let n = 0; s.traverse?.(() => n++); return n; };
  onThree({
    register: (r) => { revision = parseInt(r) || revision; },
    renderer: (r) => {
      renderer ??= r;
      const f = r.render;
      r.render = function (s: any, c: any) {
        if (s?.isScene && c?.isCamera && s.children.length && !(c.isOrthographicCamera && s.children.length < 2 && main)) {
          if (!main || (s !== main && weigh(s) > weigh(main) * 1.5)) { main = s; renderer = r; }
          if (s === main && (!cam || !r.getRenderTarget?.())) cam = c;
          if (s === main && !started) { started = true; if (mode === 'preview') first(); }
        }
        return f.apply(this, arguments);
      };
    },
  });

  // ---- holding the page on its first moments while it is being edited
  const raf = window.requestAnimationFrame;
  let held = new Map<number, FrameRequestCallback>(), hid = 1;
  const base = new Map<any, number[]>(), pose = (o: any) => [...o.position.toArray(), o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w, ...o.scale.toArray()];
  const unpose = (o: any, p: number[]) => { o.position.fromArray(p); o.quaternion.set(p[3], p[4], p[5], p[6]); o.scale.fromArray(p, 7); };
  if (mode === 'preview') {
    window.requestAnimationFrame = (f) => { if (frozen) { held.set(hid, f); return 1e9 + hid++; } return raf((t) => { inFrame = true; try { f(t); } finally { inFrame = false; } }); };
    const caf = window.cancelAnimationFrame;
    window.cancelAnimationFrame = (i) => { if (i >= 1e9) held.delete(i - 1e9); else caf(i); };
  }
  const freeze = () => { frozen = true; for (const [o, p] of base) unpose(o, p); };

  /** The first frame is about to be drawn: this is the scene as the code set it up. */
  function first(): void {
    assignKeys(main, cam);
    remember();
    // Let a few frames run, to learn which lines of code animate things, then hold still.
    const wait = () => { if (++frames < 4) { raf(wait); return; } freeze(); send(true); poll(); };
    raf(wait);
  }
  const remember = () => { const add = (o: any) => { if (!base.has(o)) base.set(o, pose(o)); }; add(cam); main.traverse(add); };
  /** Draws again, letting the page's own frame code run so its effects show, then puts things back. */
  function redraw(): void {
    if (!renderer || !main) return;
    const w = held; held = new Map();
    let drew = false;
    const f = renderer.render; renderer.render = function () { drew = true; return f.apply(this, arguments); };
    for (const x of w.values()) try { x(performance.now()); } catch (e) { console.error(e); }
    renderer.render = f;
    for (const [o, p] of base) unpose(o, p);
    if (!drew) { renderer.setRenderTarget?.(null); renderer.render(main, cam); }
  }
  let signature = '';
  /** Models and textures arrive later. When the scene grows, tell the editor. */
  function poll(): void {
    setTimeout(poll, 500);
    if (!main || !frozen) return;
    let n = 0, t = 0;
    main.traverse((o: any) => { n++; const m = o.material; for (const x of Array.isArray(m) ? m : m ? [m] : []) for (const k of MAPS) if (x[k]?.image) t += x[k].version ?? 1; });
    const s = n + ':' + t;
    if (s === signature) return;
    if (signature) { assignKeys(main, cam); remember(); send(false); redraw(); }
    signature = s;
  }

  // ---- reading objects
  const num = (o: any, keys: string[]) => { const r: any = {}; for (const k of keys) if (o[k] !== undefined && o[k] !== null && typeof o[k] !== 'object' && typeof o[k] !== 'function') r[k] = o[k]; return r; };
  const w = (o: any) => { const x = o && writes.get(o); return x ? { ...x } : undefined; };
  const colour = (c: any) => (c ? [c.r, c.g, c.b] : undefined);

  function send(full: boolean): void {
    const geos: any = {}, mats: any = {}, texs: any = {}, pics: any = {}, nodes: any[] = [], jobs: Promise<void>[] = [], transfer: Transferable[] = [];
    const once = (o: any, v: any) => { const i = idOf(o), s = String(v); if (!full && sent.get(i) === s) return false; sent.set(i, s); return true; };
    const attr = (a: any) => { if (!a) return undefined; const src = a.isInterleavedBufferAttribute ? null : a.array; let arr: any; if (src) arr = src.slice(0); else { arr = new Float32Array(a.count * a.itemSize); for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) arr[i * a.itemSize + j] = a.data.array[i * a.data.stride + a.offset + j]; } if (arr.buffer instanceof ArrayBuffer) transfer.push(arr.buffer); return { a: arr, s: a.itemSize, n: !!a.normalized }; };
    const geometry = (g: any): string => {
      const i = idOf(g);
      if (!once(g, `${g.attributes?.position?.version}:${g.index?.version}`)) return i;
      const attrs: any = {}, at = g.attributes ?? {};
      for (const k of ['position', 'normal', 'uv', 'uv2', 'color', 'skinIndex', 'skinWeight']) if (at[k]) attrs[k] = attr(at[k]);
      const p = g.parameters ? JSON.parse(JSON.stringify(g.parameters, (_k, v) => (typeof v === 'number' || typeof v === 'boolean' || v === null || (typeof v === 'object' && !v?.isVector2 && !Array.isArray(v) && v === g.parameters) ? v : undefined))) : null;
      geos[i] = { type: g.type, name: g.name, params: p, attrs, index: g.index ? attr(g.index) : null, groups: (g.groups ?? []).map((x: any) => ({ ...x })), range: { start: g.drawRange?.start ?? 0, count: Number.isFinite(g.drawRange?.count) ? g.drawRange.count : -1 }, site: born.get(g) };
      return i;
    };
    const picture = (img: any): string | null => {
      if (!img) return null;
      const i = idOf(img);
      if (sent.has('p' + i)) return i;
      sent.set('p' + i, '1');
      if (img.data && img.width) { const d = img.data.slice(0); pics[i] = { data: d, w: img.width, h: img.height }; return i; }
      if (Array.isArray(img)) return null;
      jobs.push(createImageBitmap(img).then((b) => { pics[i] = b; transfer.push(b); }, () => { sent.delete('p' + i); }));
      return i;
    };
    const texture = (t: any): string => {
      const i = idOf(t);
      if (!once(t, `${t.version}:${!!t.image}`)) return i;
      texs[i] = { name: t.name, pic: t.isCubeTexture || t.isRenderTargetTexture ? null : picture(t.image), wrapS: t.wrapS, wrapT: t.wrapT, repeat: t.repeat.toArray(), offset: t.offset.toArray(), rotation: t.rotation, center: t.center.toArray(), flipY: t.flipY, mag: t.magFilter, min: t.minFilter, srgb: t.colorSpace === 'srgb' || t.encoding === 3001, format: t.format, type: t.type, src: (t.image?.currentSrc || t.image?.src || '').slice(0, 300), mapping: t.mapping };
      return i;
    };
    const material = (m: any): string => {
      const i = idOf(m), v: any = { type: m.type, name: m.name, ...num(m, PROPS) };
      for (const k of COLS) if (m[k]?.isColor) v[k] = colour(m[k]);
      for (const k of MAPS) if (m[k]?.isTexture) v[k] = texture(m[k]);
      if (m.normalScale) v.normalScale = m.normalScale.toArray();
      if (m.isShaderMaterial) { v.vertexShader = m.vertexShader; v.fragmentShader = m.fragmentShader; v.raw = !!m.isRawShaderMaterial; v.defines = { ...m.defines }; v.glsl = m.glslVersion; v.uniforms = {}; for (const [k, u] of Object.entries<any>(m.uniforms ?? {})) { const x = u?.value; v.uniforms[k] = x?.isTexture ? { t: 'tex', v: texture(x) } : x?.isColor ? { t: 'c', v: colour(x) } : x?.isVector2 || x?.isVector3 || x?.isVector4 ? { t: 'v', v: x.toArray() } : x?.isMatrix4 ? { t: 'm4', v: x.toArray() } : x?.isMatrix3 ? { t: 'm3', v: x.toArray() } : typeof x === 'number' || typeof x === 'boolean' ? { t: 'n', v: x } : Array.isArray(x) && x.every((q) => typeof q === 'number') ? { t: 'a', v: [...x] } : { t: 'n', v: null }; } }
      v.site = born.get(m); v.w = w(m); v.cw = w(m.color); v.ew = w(m.emissive);
      if (once(m, JSON.stringify(v))) mats[i] = v;
      return i;
    };
    const visit = (o: any, p: string | null): void => {
      const i = idOf(o); byId.set(i, o);
      const b = base.get(o), n: any = { i, p, k: keyOf(o), t: o.type, n: o.name, v: o.visible, pose: b ?? pose(o), order: o.rotation.order, auto: o.matrixAutoUpdate, m: o.matrixAutoUpdate ? undefined : o.matrix.toArray(), site: born.get(o), w: { position: w(o.position), rotation: w(o.rotation) ?? w(o.quaternion), scale: w(o.scale), self: w(o) }, cs: !!o.castShadow, rs: !!o.receiveShadow, ro: o.renderOrder, fc: o.frustumCulled };
      if (o.geometry) n.g = geometry(o.geometry);
      if (o.material) { n.mt = Array.isArray(o.material) ? o.material.map(material) : [material(o.material)]; n.multi = Array.isArray(o.material); n.own = ownsMaterial(o); }
      if (o.isInstancedMesh) { const a = o.instanceMatrix.array.slice(0), c = o.instanceColor?.array.slice(0); transfer.push(a.buffer); if (c) transfer.push(c.buffer); n.inst = { count: o.count, a, c }; }
      if (o.isSkinnedMesh && o.skeleton) n.skin = { bones: o.skeleton.bones.map(idOf), inv: o.skeleton.boneInverses.map((x: any) => x.toArray()), bind: o.bindMatrix.toArray(), mode: o.bindMode };
      if (o.isLight) { n.light = { ...num(o, ['intensity', 'distance', 'decay', 'angle', 'penumbra', 'width', 'height']), color: colour(o.color), ground: colour(o.groundColor), cw: w(o.color), gw: w(o.groundColor) }; if (o.target) { o.target.updateMatrixWorld?.(); n.light.target = [o.target.matrixWorld.elements[12], o.target.matrixWorld.elements[13], o.target.matrixWorld.elements[14]]; } if (o.shadow?.camera) { const s = o.shadow; n.light.shadow = { w: s.mapSize.x, h: s.mapSize.y, bias: s.bias, normalBias: s.normalBias, radius: s.radius, cam: num(s.camera, ['near', 'far', 'left', 'right', 'top', 'bottom', 'fov']) }; } }
      if (o.isCamera) n.cam = { ortho: !!o.isOrthographicCamera, main: o === cam, ...num(o, ['fov', 'near', 'far', 'aspect', 'left', 'right', 'top', 'bottom', 'zoom']) };
      nodes.push(n);
      for (const c of o.children) visit(c, i);
    };
    if (cam && !within(cam, main)) visit(cam, null);
    for (const c of main.children) visit(c, null);
    const bg = main.background, f = main.fog;
    const scene = { name: main.name, background: bg?.isColor ? { c: colour(bg), w: w(bg) } : bg?.isTexture && !bg.isCubeTexture ? { t: texture(bg) } : bg ? { other: true } : null, fog: f ? { c: colour(f.color), near: f.near, far: f.far, density: f.density } : null, env: !!main.environment, envI: main.environmentIntensity ?? 1, w: w(main) };
    const out = { t: 'scene', full, nodes, geos, mats, texs, pics, scene, counts, perFrame: [...perFrame], revision, view: { tone: renderer.toneMapping ?? 0, exposure: renderer.toneMappingExposure ?? 1, srgb: renderer.outputColorSpace ? renderer.outputColorSpace === 'srgb' : renderer.outputEncoding === 3001, shadows: !!renderer.shadowMap?.enabled, legacy: revision < 155 ? !(renderer.physicallyCorrectLights || renderer.useLegacyLights === false) : renderer.useLegacyLights === true, clear: [0, 0, 0, 1] as number[] } };
    const bgColor: any = firstColour(main) ?? class { r = 0; g = 0; b = 0; isColor = true; copy(c: any) { this.r = c.r; this.g = c.g; this.b = c.b; return this; } };
    out.view.clear = (() => { try { const c = new bgColor(); renderer.getClearColor(c); return [c.r, c.g, c.b, renderer.getClearAlpha()]; } catch { return [0, 0, 0, 1]; } })();
    Promise.all(jobs).then(() => post(out, transfer.filter((x, k) => transfer.indexOf(x) === k)));
  }
  const within = (o: any, top: any) => { for (let p = o; p; p = p.parent) if (p === top) return true; return false; };
  /** The page's own Color class, needed to ask an old renderer for its clear colour. */
  function firstColour(s: any): any { let c: any = null; s.traverse((o: any) => { c ??= (o.material?.color ?? o.color)?.constructor ?? null; }); return c; }

  // ---- live transforms while playing
  if (mode === 'play') {
    let k = 0;
    const last = new Map<string, string>();
    const loop = () => { raf(loop); if (!main || k++ % 3) return; assignKeys(main, cam); const keys: string[] = [], data: number[] = []; const add = (o: any) => { const key = keyOf(o); if (!key) return; const p = pose(o), s = p.map((n) => n.toFixed(3)).join() + o.visible; if (last.get(key) === s) return; last.set(key, s); keys.push(key); data.push(...p, o.visible ? 1 : 0); }; if (cam) add(cam); main.traverse(add); if (keys.length) { const f = new Float32Array(data); post({ t: 'livexf', keys, data: f }, [f.buffer]); } };
    raf(loop);
  }

  // ---- edits from the editor
  const find = (key: string) => { if (keyOf(cam) === key) return cam; let r: any = null; main?.traverse((o: any) => { if (keyOf(o) === key) r = o; }); return r; };
  let pending = 0;
  return {
    get renderer() { return renderer; },
    command(m) {
      if (m.c === 'edit') {
        for (const e of m.list) { const o = find(e.k); if (!o) continue; for (const [p, v] of Object.entries<any>(e.set)) { if (p === 'name') o.name = v; else applyValue(o, p, v, e.own); } if (base.has(o)) base.set(o, pose(o)); }
        if (!pending) pending = raf(() => { pending = 0; redraw(); });
      } else if (m.c === 'clone') { const o = find(m.a.of); if (o) { cloneFor(m.a, o); remember(); send(false); redraw(); } } else if (m.c === 'resend') { if (main && frozen) send(true); }
    },
  };
}

const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'displacementMap', 'gradientMap', 'specularMap', 'lightMap', 'matcap'];
const COLS = ['color', 'emissive', 'specular', 'sheenColor', 'attenuationColor'];
const PROPS = ['roughness', 'metalness', 'emissiveIntensity', 'opacity', 'transparent', 'side', 'flatShading', 'wireframe', 'vertexColors', 'alphaTest', 'depthWrite', 'depthTest', 'blending', 'fog', 'toneMapped', 'size', 'sizeAttenuation', 'linewidth', 'shininess', 'clearcoat', 'clearcoatRoughness', 'transmission', 'thickness', 'ior', 'sheen', 'iridescence', 'reflectivity', 'bumpScale', 'displacementScale', 'aoMapIntensity', 'envMapIntensity', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits', 'visible', 'dashSize', 'gapSize', 'rotation'];
