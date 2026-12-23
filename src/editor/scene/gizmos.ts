import * as THREE from 'three';
import type { GComp, GNode } from '../core/backend.ts';
import { shapeDef } from '../../shared/schema.ts';
import type { Painter, V } from './painter.ts';

const GREEN = 'rgba(145,244,139,.85)', YELLOW = 'rgba(242,212,120,.9)', WHITE = 'rgba(225,225,225,.8)', BLUE = 'rgba(120,180,250,.8)';
const V3 = THREE.Vector3;
const arr = (v: any): V => (Array.isArray(v) ? new V3(v[0], v[1], v[2]) : new V3(v?.x ?? 0, v?.y ?? 0, v?.z ?? 0));

/** Component types that show an icon in the Scene view even when nothing is selected. */
export const SCENE_ICONS: Record<string, string> = { Light: 'light', Camera: 'camera', AudioSource: 'audiosource', ParticleSystem: 'particles' };

/** Handles for editing a collider: a dot on each face, and how dragging it changes the component. */
export interface Dot { at: V; dir: V; apply(comp: GComp, amount: number, both: boolean): Record<string, any> }

const scaleOf = (o: THREE.Object3D) => new V3().setFromMatrixScale(o.matrixWorld);
const colDir = (o: THREE.Object3D, i: number) => new V3().setFromMatrixColumn(o.matrixWorld, i).normalize();

function capsule(p: Painter, o: THREE.Object3D, center: V, radius: number, height: number, axis: number, colour: string): void {
  const s = scaleOf(o), c = center.clone().applyMatrix4(o.matrixWorld), a = colDir(o, axis), u = colDir(o, (axis + 1) % 3), w = colDir(o, (axis + 2) % 3);
  const perp = [0, 1, 2].filter((i) => i !== axis).map((i) => Math.abs(s.getComponent(i))), r = radius * Math.max(...perp), half = Math.max(0, (height * Math.abs(s.getComponent(axis))) / 2 - r);
  const top = c.clone().addScaledVector(a, half), bot = c.clone().addScaledVector(a, -half);
  p.ring(top, a, r, colour); p.ring(bot, a, r, colour);
  for (const d of [u, w]) for (const k of [1, -1]) p.line(top.clone().addScaledVector(d, r * k), bot.clone().addScaledVector(d, r * k), colour, 1.2);
  for (const d of [u, w]) for (const [m, sgn] of [[top, 1], [bot, -1]] as [V, number][]) p.path(Array.from({ length: 17 }, (_, i) => { const t = (i / 16) * Math.PI; return m.clone().addScaledVector(d, Math.cos(t) * r).addScaledVector(a, Math.sin(t) * r * sgn); }), colour, 1.2);
}

export function drawComponents(p: Painter, n: GNode, o: THREE.Object3D, aspect: number, geometry: THREE.BufferGeometry | null): void {
  o.updateWorldMatrix(true, false);
  const at = new V3().setFromMatrixPosition(o.matrixWorld);
  for (const c of n.comps) {
    if (!c.enabled && c.hasEnabled) continue;
    switch (c.type) {
      case 'BoxCollider': p.box(o.matrixWorld, arr(c.get('size')).multiplyScalar(0.5), arr(c.get('center')), GREEN); break;
      case 'SphereCollider': { const s = scaleOf(o); p.sphere(arr(c.get('center')).applyMatrix4(o.matrixWorld), c.get('radius') * Math.max(Math.abs(s.x), Math.abs(s.y), Math.abs(s.z)), GREEN, [colDir(o, 0), colDir(o, 1), colDir(o, 2)]); break; }
      case 'CapsuleCollider': capsule(p, o, arr(c.get('center')), c.get('radius'), c.get('height'), ['x', 'y', 'z'].indexOf(c.get('direction')), GREEN); break;
      case 'CharacterController': capsule(p, o, arr(c.get('center')), c.get('radius'), c.get('height'), 1, GREEN); break;
      case 'MeshCollider': if (geometry) edges(p, geometry, o.matrixWorld, GREEN); break;
      case 'Light': light(p, c, o, at); break;
      case 'Camera': camera(p, c, o, aspect); break;
      case 'AudioSource': if (c.get('spatialBlend') > 0) { p.sphere(at, c.get('minDistance'), BLUE); p.sphere(at, c.get('maxDistance'), 'rgba(120,180,250,.35)'); } break;
      case 'ParticleSystem': emitter(p, c, o); break;
      case 'HingeJoint': { const a = arr(c.get('anchor')).applyMatrix4(o.matrixWorld), d = arr(c.get('axis')).transformDirection(o.matrixWorld), s = p.unit(a) * 40; p.line(a.clone().addScaledVector(d, -s), a.clone().addScaledVector(d, s), '#F0A05A', 2); p.ring(a, d, s * 0.4, '#F0A05A', 1.4); break; }
    }
  }
}

const edgeCache = new WeakMap<THREE.BufferGeometry, Float32Array>();
function edges(p: Painter, g: THREE.BufferGeometry, m: THREE.Matrix4, colour: string): void {
  let e = edgeCache.get(g);
  if (!e) { const n = g.index ? g.index.count : g.getAttribute('position')?.count ?? 0; e = n > 30000 ? new Float32Array(0) : new THREE.EdgesGeometry(g, 20).getAttribute('position').array as Float32Array; edgeCache.set(g, e); }
  if (e.length > 9000) return;
  const a = new V3(), b = new V3();
  for (let i = 0; i < e.length; i += 6) p.line(a.set(e[i], e[i + 1], e[i + 2]).applyMatrix4(m), b.set(e[i + 3], e[i + 4], e[i + 5]).applyMatrix4(m), colour, 1);
}

function light(p: Painter, c: GComp, o: THREE.Object3D, at: V): void {
  const type = c.get('type'), f = colDir(o, 2).negate();
  if (type === 'directional') {
    const s = p.unit(at) * 26, u = colDir(o, 0), w = colDir(o, 1);
    p.ring(at, f, s, YELLOW, 1.4);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2, q = at.clone().addScaledVector(u, Math.cos(a) * s).addScaledVector(w, Math.sin(a) * s); p.line(q, q.clone().addScaledVector(f, s * 2.6), YELLOW, 1.2); }
  } else if (type === 'point') p.sphere(at, c.get('range'), YELLOW);
  else if (type === 'spot') {
    const r = c.get('range'), k = Math.tan((Math.min(178, c.get('spotAngle')) * Math.PI) / 360), end = at.clone().addScaledVector(f, r), u = colDir(o, 0), w = colDir(o, 1);
    p.ring(end, f, r * k, YELLOW);
    for (const [d, s] of [[u, 1], [u, -1], [w, 1], [w, -1]] as [V, number][]) p.line(at, end.clone().addScaledVector(d, r * k * s), YELLOW, 1.2);
  } else if (type === 'hemisphere') { const s = p.unit(at) * 26; p.ring(at, new V3(0, 1, 0), s, YELLOW, 1.4); p.line(at, at.clone().add(new V3(0, s * 1.6, 0)), YELLOW, 1.4); }
}

function camera(p: Painter, c: GComp, o: THREE.Object3D, aspect: number): void {
  // The camera ignores its object's scale.
  const q = new THREE.Quaternion(), pos = new V3(), s = new V3();
  o.matrixWorld.decompose(pos, q, s);
  const m = new THREE.Matrix4().compose(pos, q, new V3(1, 1, 1)), near = c.get('nearClipPlane'), far = Math.min(c.get('farClipPlane'), 2000), ortho = c.get('projection') === 'orthographic';
  const h = (z: number) => (ortho ? c.get('orthographicSize') : z * Math.tan((c.get('fieldOfView') * Math.PI) / 360)), quad = (z: number) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => new V3(x * h(z) * aspect, y * h(z), -z).applyMatrix4(m));
  const a = quad(near), b = quad(far);
  p.path(a, WHITE, 1.2, true); p.path(b, WHITE, 1.2, true);
  for (let i = 0; i < 4; i++) p.line(a[i], b[i], WHITE, 1.2);
}

function emitter(p: Painter, c: GComp, o: THREE.Object3D): void {
  const s = c.get('shape'), r = c.get('shapeRadius'), M = o.matrixWorld, up = colDir(o, 1), k = scaleOf(o).x, at = new V3().setFromMatrixPosition(M), u = colDir(o, 0), w = colDir(o, 2);
  if (s === 'cone') {
    const len = Math.max(0.6, r) * k, spread = Math.tan((Math.min(89, c.get('angle')) * Math.PI) / 180) * len;
    p.ring(at, up, r * k, BLUE);
    const end = at.clone().addScaledVector(up, len);
    p.ring(end, up, r * k + spread, BLUE);
    for (const [d, g] of [[u, 1], [u, -1], [w, 1], [w, -1]] as [V, number][]) p.line(at.clone().addScaledVector(d, r * k * g), end.clone().addScaledVector(d, (r * k + spread) * g), BLUE, 1.2);
  } else if (s === 'sphere' || s === 'hemisphere') p.sphere(at, r * k, BLUE);
  else if (s === 'circle') p.ring(at, up, r * k, BLUE);
  else if (s === 'box') p.box(M, arr(c.get('boxSize')).multiplyScalar(0.5), new V3(), BLUE);
}

/** Draggable dots for the Edit Collider button and for light ranges. */
export function dotsFor(c: GComp, o: THREE.Object3D): Dot[] {
  const S = scaleOf(o), out: Dot[] = [], center = c.props.some((x) => x.name === 'center') ? arr(c.get('center')) : new V3(), wc = center.clone().applyMatrix4(o.matrixWorld);
  const nice = (v: number) => Math.max(0.001, Math.round(v * 1000) / 1000);
  if (c.type === 'BoxCollider') {
    const size = arr(c.get('size'));
    for (let i = 0; i < 3; i++) for (const s of [1, -1]) {
      const d = colDir(o, i).multiplyScalar(s), k = Math.abs(S.getComponent(i)) || 1;
      out.push({ dir: d, at: wc.clone().addScaledVector(d, (size.getComponent(i) * k) / 2), apply: (cc, amt, both) => { const z = arr(cc.get('size')), q = arr(cc.get('center')), g = Math.max(-z.getComponent(i) + 0.001, (amt / k) * (both ? 2 : 1)); z.setComponent(i, nice(z.getComponent(i) + g)); if (!both) q.setComponent(i, Math.round((q.getComponent(i) + (g / 2) * s) * 1000) / 1000); return both ? { size: z.toArray() } : { size: z.toArray(), center: q.toArray() }; } });
    }
  } else if (c.type === 'SphereCollider') {
    const k = Math.max(Math.abs(S.x), Math.abs(S.y), Math.abs(S.z)) || 1;
    for (let i = 0; i < 3; i++) for (const s of [1, -1]) { const d = colDir(o, i).multiplyScalar(s); out.push({ dir: d, at: wc.clone().addScaledVector(d, c.get('radius') * k), apply: (cc, amt) => ({ radius: nice(cc.get('radius') + amt / k) }) }); }
  } else if (c.type === 'CapsuleCollider' || c.type === 'CharacterController') {
    const ax = c.type === 'CapsuleCollider' ? ['x', 'y', 'z'].indexOf(c.get('direction')) : 1, k = Math.abs(S.getComponent(ax)) || 1, r = Math.max(...[0, 1, 2].filter((i) => i !== ax).map((i) => Math.abs(S.getComponent(i)))) || 1;
    for (const s of [1, -1]) { const d = colDir(o, ax).multiplyScalar(s); out.push({ dir: d, at: wc.clone().addScaledVector(d, (c.get('height') * k) / 2), apply: (cc, amt) => ({ height: nice(cc.get('height') + (amt * 2) / k) }) }); }
    for (const i of [0, 1, 2].filter((x) => x !== ax)) for (const s of [1, -1]) { const d = colDir(o, i).multiplyScalar(s); out.push({ dir: d, at: wc.clone().addScaledVector(d, c.get('radius') * r), apply: (cc, amt) => ({ radius: nice(cc.get('radius') + amt / r) }) }); }
  } else if (c.type === 'Light' && c.get('type') === 'point') {
    for (let i = 0; i < 3; i++) for (const s of [1, -1]) { const d = new V3().setComponent(i, s); out.push({ dir: d, at: wc.clone().addScaledVector(d, c.get('range')), apply: (cc, amt) => ({ range: nice(cc.get('range') + amt) }) }); }
  } else if (c.type === 'Light' && c.get('type') === 'spot') {
    const f = colDir(o, 2).negate(), r = c.get('range'), rad = r * Math.tan((c.get('spotAngle') * Math.PI) / 360), end = wc.clone().addScaledVector(f, r);
    out.push({ dir: f, at: end, apply: (cc, amt) => ({ range: nice(cc.get('range') + amt) }) });
    for (const [i, s] of [[0, 1], [0, -1], [1, 1], [1, -1]]) { const d = colDir(o, i).multiplyScalar(s); out.push({ dir: d, at: end.clone().addScaledVector(d, rad), apply: (cc, amt) => { const R = cc.get('range'), q = R * Math.tan((cc.get('spotAngle') * Math.PI) / 360) + amt; return { spotAngle: Math.max(1, Math.min(179, Math.round((Math.atan(Math.max(0.001, q) / R) * 360) / Math.PI * 10) / 10)) }; } }); }
  }
  return out;
}

/** World-space bounds of an object and everything under it. */
export function boundsOf(o: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3(), b = new THREE.Box3();
  o.updateWorldMatrix(true, true);
  o.traverseVisible((x: any) => {
    if (!x.geometry || x.name === 'Skybox' || x.isTransformHelper) return;
    if (x.isInstancedMesh) { if (!x.boundingBox) x.computeBoundingBox(); b.copy(x.boundingBox); } else { if (!x.geometry.boundingBox) x.geometry.computeBoundingBox(); if (!x.geometry.boundingBox) return; b.copy(x.geometry.boundingBox); }
    if (!b.isEmpty() && Number.isFinite(b.min.x + b.max.x)) box.union(b.applyMatrix4(x.matrixWorld));
  });
  return box;
}
export const isShape = (m: string) => !!shapeDef(m);
