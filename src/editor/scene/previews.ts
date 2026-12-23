import * as THREE from 'three';
import { ed } from '../core/editor.ts';
import type { NativeBackend } from '../core/native.ts';
import type { LiveBackend } from '../core/live.ts';
import { getGeometry } from '../../runtime/geometry.ts';
import { World } from '../../runtime/world.ts';
import { resolveObject, prefabRoot } from '../../shared/resolve.ts';
import { componentDef, shapeDef } from '../../shared/schema.ts';
import { drawPattern } from '../../runtime/textures.ts';
import { assetDef } from '../../shared/schema.ts';
import { readProps } from '../../runtime/assets.ts';
import { boundsOf } from './gizmos.ts';
import { iconSvg } from '../ui/icons.tsx';

let r: THREE.WebGLRenderer | null = null, scene: THREE.Scene, cam: THREE.PerspectiveCamera, holder: THREE.Group;

function setup(): boolean {
  if (r) return true;
  try { r = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { return false; }
  scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(28, 1, 0.01, 500); holder = new THREE.Group();
  const env = new THREE.Scene(), dome = new THREE.Mesh(new THREE.SphereGeometry(20, 24, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying vec3 d; void main(){ vec3 n = normalize(d); float s = smoothstep(.72, .8, dot(n, normalize(vec3(-.5, .75, .6)))); gl_FragColor = vec4(mix(vec3(.13, .125, .12), vec3(.5, .55, .62), smoothstep(-.35, .7, n.y)) + s * 5., 1.); }' }));
  env.add(dome);
  const pm = new THREE.PMREMGenerator(r);
  scene.environment = pm.fromScene(env, 0.02).texture;
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(-2, 3, 3);
  scene.add(holder, key, new THREE.AmbientLight(0xffffff, 0.5));
  return true;
}

/** Draws one object, centred, into a 2D canvas. */
export function renderObject(o: THREE.Object3D, to: HTMLCanvasElement, yaw = -0.6, pitch = 0.4, radius?: number): void {
  if (!setup() || !to.width || !to.height) return;
  holder.clear(); holder.add(o); o.updateMatrixWorld(true);
  const b = boundsOf(o), s = b.isEmpty() ? new THREE.Sphere(new THREE.Vector3(), 1) : b.getBoundingSphere(new THREE.Sphere()), R = radius ?? Math.max(0.001, s.radius), d = (R / Math.sin((cam.fov * Math.PI) / 360)) * 1.03;
  cam.aspect = to.width / to.height;
  const k = cam.aspect < 1 ? 1 / cam.aspect : 1;
  cam.near = d * 0.02; cam.far = d * 8 * k; cam.updateProjectionMatrix();
  cam.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(d * k).add(s.center);
  cam.lookAt(s.center);
  r!.setPixelRatio(1); r!.setSize(to.width, to.height, false); r!.setClearColor(0, 0);
  r!.render(scene, cam);
  const g = to.getContext('2d')!;
  g.clearRect(0, 0, to.width, to.height); g.drawImage(r!.domElement, 0, 0);
  holder.clear();
}

export const PREVIEW_SHAPES = ['sphere', 'cube', 'cylinder', 'torus', 'plane'];
export function renderMaterial(m: THREE.Material, to: HTMLCanvasElement, yaw = -0.5, pitch = 0.3, shape = 'sphere'): void {
  const g = getGeometry({ mesh: shape, segments: shape === 'sphere' ? 48 : 0, radius: 0.1, thickness: 0.35, path: '', depth: 0, bevel: 0, profile: '', points: '', closed: false, smooth: true }), mesh = new THREE.Mesh(g, m);
  if (shape === 'plane') mesh.scale.setScalar(0.1);
  renderObject(mesh, to, yaw, shape === 'plane' ? 0.9 : pitch, shape === 'sphere' ? 0.5 : undefined);
}

let stage: World | null = null;
/** Builds a prefab on its own, away from the scene. */
export function prefabObject(n: NativeBackend, name: string): THREE.Object3D | null {
  stage ??= new World({ editor: true });
  stage.onLog = () => {};
  stage.assets.resolveUrl = ed.project.resolve;
  const root = prefabRoot(n.world.assets.prefab(name));
  if (!root) return null;
  let i = 0;
  stage.clear(); stage.setAssets(n.assets().map((a) => a.el)); stage.sync([resolveObject(root, stage.assets.prefab, () => 'p' + i++)]);
  const o = stage.rootObjects[0]?.object3D;
  if (o) { o.position.set(0, 0, 0); o.traverse((x: any) => { if (x.isMesh) x.frustumCulled = false; }); }
  return o ?? null;
}

const cache = new Map<string, string>(), queue: { key: string; run: (c: HTMLCanvasElement) => boolean; done: Set<() => void> }[] = [];
let busy = false;

function work(): void {
  const q = queue.shift();
  if (!q) { busy = false; return; }
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  let ok = false;
  try { ok = q.run(c); } catch { ok = false; }
  cache.set(q.key, ok ? c.toDataURL() : '');
  if (cache.size > 600) cache.delete(cache.keys().next().value!);
  q.done.forEach((f) => f());
  setTimeout(work, 0);
}
function request(key: string, run: (c: HTMLCanvasElement) => boolean, done: () => void): string | null {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const same = queue.find((q) => q.key === key);
  if (same) { same.done.add(done); return null; }
  queue.push({ key, run, done: new Set([done]) });
  if (!busy) { busy = true; setTimeout(work, 0); }
  return null;
}

const sig = (n: NativeBackend, kind: any, name: string): string => { const el = n.assetEl({ kind, name }); return el ? ed.project.mainText.slice(el.start, el.end) : ''; };
let texVersion = 0;
ed.on('assets', () => { texVersion++; });

/**
 * A picture of an asset as a data URL. Returns null while it is being drawn and calls `done` when
 * it is ready, or '' when there is nothing to show but an icon.
 */
export function thumbnail(kind: string, name: string, done: () => void): string | null {
  const n = ed.native, live = ed.backend?.kind === 'live' ? (ed.backend as LiveBackend) : null;
  if (kind === 'liveMaterial') { const m: any = live?.material(name); return m ? request(`lm:${name}:${[m.uuid, m.color?.getHex(), m.roughness, m.metalness, m.emissive?.getHex(), m.opacity, m.map?.uuid]}`, (c) => { renderMaterial(m, c); return true; }, done) : ''; }
  if (kind === 'liveObject') { const o = live?.object3D(name); return o ? request(`lo:${name}:${o.uuid}`, (c) => { const x = o.clone(); x.position.set(0, 0, 0); x.traverse((y: any) => { if (y.isLight) y.visible = false; y.frustumCulled = false; }); renderObject(x, c); return true; }, done) : ''; }
  if (kind === 'shape') return request('shape:' + name, (c) => { const p: any = {}; for (const d of componentDef('MeshFilter')!.props) p[d.name] = d.default; renderObject(new THREE.Mesh(getGeometry({ ...p, mesh: name }), new THREE.MeshStandardMaterial({ color: 0xb9c0c6, roughness: 0.6, side: THREE.DoubleSide })), c); return true; }, done);
  if (!n) return '';
  if (kind === 'material') {
    const s = sig(n, kind, name), p = n.world.assets.materialProps(name), dep = [p.map, p.normalMap, p.emissionMap].filter(Boolean).map((t) => sig(n, 'texture', t)).join();
    return request(`m:${s}|${dep}|${p.map ? texVersion : 0}`, (c) => { renderMaterial(n.world.assets.material(name), c); return true; }, done);
  }
  if (kind === 'texture') {
    const el = n.assetEl({ kind: 'texture', name }), p = readProps(assetDef('texture')!.props, el);
    if (el && !p.src) return request('t:' + sig(n, kind, name), (c) => { c.getContext('2d')!.drawImage(drawPattern(p as any, 256), 0, 0, 128, 128); return true; }, done);
    return ed.project.resolve(el ? p.src : name);
  }
  if (kind === 'prefab') return request('p:' + sig(n, kind, name) + n.assets().length, (c) => { const o = prefabObject(n, name); if (!o || boundsOf(o).isEmpty()) return false; const par = o.parent; renderObject(o, c); par?.add(o); return true; }, done);
  return '';
}

export const iconUrl = (name: string) => 'data:image/svg+xml,' + encodeURIComponent(iconSvg(name, 64));
export const isShapeName = (n: string) => !!shapeDef(n);
