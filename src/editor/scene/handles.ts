import * as THREE from 'three';
import { basis, inPoly, segDist, type Painter, type V } from './painter.ts';
import type { Tool } from '../core/editor.ts';

// Unity's handle colours.
const COL = { x: '#DB3E1D', y: '#9AF348', z: '#3A7AF8', sel: '#F6F232', hot: '#C9C890', mid: '#CCCCCC' };
const AX = ['x', 'y', 'z'] as const;
type Axis = (typeof AX)[number];
const vec = (a: Axis) => new THREE.Vector3(a === 'x' ? 1 : 0, a === 'y' ? 1 : 0, a === 'z' ? 1 : 0);
const alpha = (hex: string, a: number) => hex + Math.round(a * 255).toString(16).padStart(2, '0');

/** Which part is under the mouse: `m:x` move along X, `p:y` move on the plane facing Y, `r:z`, `s:x`, `s:all`, `c:0..8` rect handles. */
export type Part = string;

export interface Frame { origin: V; quat: THREE.Quaternion; /** Local bounds of the active object, for the Rect tool. */ rect?: { matrix: THREE.Matrix4; box: THREE.Box3 } | null }

/** What a drag has done so far, in world space. */
export interface Delta {
  move?: V;
  rotate?: THREE.Quaternion;
  scale?: V;
  /** Rect tool: scale about this world point instead of the pivot. */
  about?: V;
  text: string;
}

export interface Snaps { on: boolean; move: number; rotate: number; scale: number; absolute: boolean }

const SIZE = 84;

export class Handles {
  hot: Part | null = null;
  private drag: { part: Part; f: Frame; px: { x: number; y: number }; hit: V; size: number; angle: number; last: number; from: V; dirs: V[] } | null = null;
  get dragging(): boolean { return !!this.drag; }
  get part(): Part | null { return this.drag?.part ?? null; }

  private axes(f: Frame): V[] { return AX.map((a) => vec(a).applyQuaternion(f.quat)); }

  /** Plane handles sit on the side facing the camera. */
  private planeSign(p: Painter, f: Frame, ax: V[]): number[] { const e = p.toEye(f.origin); return ax.map((a) => (a.dot(e) >= 0 ? 1 : -1)); }

  private rectPlane(p: Painter, f: Frame): { pts: V[]; u: number; v: number; n: number } | null {
    if (!f.rect || f.rect.box.isEmpty()) return null;
    const { matrix, box } = f.rect, e = p.toEye(f.origin), dirs = [0, 1, 2].map((i) => new THREE.Vector3().setFromMatrixColumn(matrix, i).normalize());
    const size = box.getSize(new THREE.Vector3());
    let n = 0, best = -1;
    for (let i = 0; i < 3; i++) { const k = Math.abs(dirs[i].dot(e)) * (size.getComponent(i) < 1e-5 ? 4 : 1); if (k > best) { best = k; n = i; } }
    const u = (n + 1) % 3, v = (n + 2) % 3, c = box.getCenter(new THREE.Vector3()), at = (a: number, b: number) => { const q = c.clone(); q.setComponent(u, a ? (a > 0 ? box.max : box.min).getComponent(u) : c.getComponent(u)); q.setComponent(v, b ? (b > 0 ? box.max : box.min).getComponent(v) : c.getComponent(v)); return q.applyMatrix4(matrix); };
    return { pts: [at(-1, -1), at(0, -1), at(1, -1), at(1, 0), at(1, 1), at(0, 1), at(-1, 1), at(-1, 0), at(0, 0)], u, v, n };
  }

  draw(p: Painter, f: Frame, tool: Tool): void {
    if (tool === 'hand') return;
    const o = f.origin, s = p.unit(o) * SIZE, ax = this.axes(f), eye = p.toEye(o), act = this.drag?.part ?? null;
    if (!p.px(o)) return;
    const tint = (id: Part, c: string) => (act === id ? COL.sel : !act && this.hot === id ? COL.hot : act ? alpha(c, 0.35) : c);
    const at = (d: V, k: number) => o.clone().addScaledVector(d, k * s);
    const order = [0, 1, 2].sort((a, b) => ax[a].dot(eye) - ax[b].dot(eye));

    if (tool === 'rect') {
      const r = this.rectPlane(p, f);
      if (!r) { tool = 'move'; } else {
        p.path([r.pts[0], r.pts[2], r.pts[4], r.pts[6]], 'rgba(255,255,255,.75)', 1.2, true);
        r.pts.slice(0, 8).forEach((q, i) => { const c = p.px(q); if (!c) return; const g = p.g; g.beginPath(); g.arc(c.x, c.y, i % 2 ? 3.4 : 4.6, 0, 7); g.fillStyle = act === 'c:' + i || (!act && this.hot === 'c:' + i) ? COL.sel : COL.z; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.2; g.stroke(); });
        const c = p.px(r.pts[8]); if (c) { p.g.beginPath(); p.g.arc(c.x, c.y, 5, 0, 7); p.g.strokeStyle = act === 'c:8' || this.hot === 'c:8' ? COL.sel : COL.z; p.g.lineWidth = 2; p.g.stroke(); }
        return;
      }
    }

    if (tool === 'rotate' || tool === 'transform') {
      const R = tool === 'transform' ? 0.62 : 0.95;
      const c = p.px(o)!, g = p.g;
      g.beginPath(); g.arc(c.x, c.y, SIZE * R, 0, 7); g.fillStyle = this.hot === 'r:free' && !act ? 'rgba(255,255,255,.10)' : 'rgba(255,255,255,.035)'; g.fill();
      if (this.drag?.part.startsWith('r:') && this.drag.part !== 'r:free') this.pie(p, R);
      for (const i of order) {
        const id = 'r:' + AX[i], col = tint(id, COL[AX[i]]), pts = p.circle(o, ax[i], s * R, 72);
        for (let k = 0; k < pts.length; k++) { const a = pts[k], b = pts[(k + 1) % pts.length], front = a.clone().sub(o).dot(eye) > -s * 0.02; if (front) p.line(a, b, col, act === id || this.hot === id ? 2.6 : 2); else if (act === id) p.line(a, b, alpha(COL.sel, 0.3), 1.4); }
      }
      p.ring(o, eye, s * R * 1.12, tint('r:view', COL.mid), 1.6, 64);
    }

    if (tool === 'move' || tool === 'transform' || tool === 'scale') {
      const scale = tool === 'scale', len = tool === 'transform' ? 1.12 : 1, from = tool === 'transform' ? 0.62 : 0;
      if (!scale) {
        const sg = this.planeSign(p, f, ax), k = tool === 'transform' ? 0.2 : 0.27;
        for (const i of order) {
          const u = (i + 1) % 3, v = (i + 2) % 3, id = 'p:' + AX[i];
          if (Math.abs(ax[i].dot(eye)) < 0.12) continue;
          const c = tint(id, COL[AX[i]]);
          p.fill([o, at(ax[u], sg[u] * k), at(ax[u], sg[u] * k).addScaledVector(ax[v], sg[v] * k * s), at(ax[v], sg[v] * k)], alpha(c.slice(0, 7), act === id || this.hot === id ? 0.55 : 0.28), alpha(c.slice(0, 7), 0.8), 1);
        }
      }
      for (const i of order) {
        const id = (scale ? 's:' : 'm:') + AX[i], c = tint(id, COL[AX[i]]), facing = Math.abs(ax[i].dot(eye));
        if (facing > 0.985 && act !== id) continue;
        const grow = scale && this.drag && (act === id || act === 's:all') ? this.drag.last : 1;
        p.line(at(ax[i], from), at(ax[i], 0.84 * len * grow), c, act === id || this.hot === id ? 2.8 : 2.1);
        if (scale) this.cube(p, at(ax[i], 0.9 * grow), s * 0.052, f.quat, c); else this.cone(p, at(ax[i], 0.8 * len), at(ax[i], len), s * 0.058, c);
      }
      if (scale) this.cube(p, o, s * 0.062, f.quat, tint('s:all', COL.mid));
      else if (tool === 'move') { const c = p.px(o)!, hot = act === 'p:view' || (!act && this.hot === 'p:view'); p.g.strokeStyle = hot ? COL.sel : alpha(COL.mid, act ? 0.3 : 0.9); p.g.lineWidth = 1.2; p.g.strokeRect(c.x - 5, c.y - 5, 10, 10); } else this.cube(p, o, s * 0.055, f.quat, tint('s:all', COL.mid));
    }
  }

  private pie(p: Painter, R: number): void {
    const d = this.drag!, s = p.unit(d.f.origin) * SIZE * R, n = Math.max(2, Math.min(96, Math.ceil(Math.abs(d.last) / 0.07))), axis = d.dirs[0], pts = [d.f.origin.clone()];
    const total = Math.max(-Math.PI * 2, Math.min(Math.PI * 2, d.last));
    for (let i = 0; i <= n; i++) pts.push(d.f.origin.clone().addScaledVector(d.from.clone().applyAxisAngle(axis, (total * i) / n), s));
    p.fill(pts, 'rgba(246,242,50,.2)');
    p.line(d.f.origin, pts[1], 'rgba(246,242,50,.8)', 1); p.line(d.f.origin, pts[pts.length - 1], 'rgba(246,242,50,.8)', 1);
  }
  private cone(p: Painter, a: V, b: V, r: number, c: string): void {
    const n = b.clone().sub(a), base = p.circle(a, n, r, 14);
    p.hull([...base, b], c);
    if (n.normalize().dot(p.toEye(a)) < 0) p.fill(base, 'rgba(0,0,0,.22)');
  }
  private cube(p: Painter, c: V, h: number, q: THREE.Quaternion, col: string): void {
    const k = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? h : -h, i & 2 ? h : -h, i & 4 ? h : -h).applyQuaternion(q).add(c));
    p.hull(k, col);
    const eye = p.toEye(c), faces: [number[], V][] = [[[1, 3, 7, 5], new THREE.Vector3(1, 0, 0)], [[0, 4, 6, 2], new THREE.Vector3(-1, 0, 0)], [[4, 5, 7, 6], new THREE.Vector3(0, 0, 1)], [[0, 2, 3, 1], new THREE.Vector3(0, 0, -1)]];
    for (const [ix, n] of faces) if (n.applyQuaternion(q).dot(eye) > 0.05) p.fill(ix.map((i) => k[i]), 'rgba(0,0,0,.16)');
  }

  // ---------------------------------------------------------------- picking

  pick(p: Painter, f: Frame, tool: Tool, m: { x: number; y: number }): Part | null {
    if (tool === 'hand') return null;
    const o = f.origin, s = p.unit(o) * SIZE, ax = this.axes(f), eye = p.toEye(o), c = p.px(o);
    if (!c) return null;
    const at = (d: V, k: number) => p.px(o.clone().addScaledVector(d, k * s));
    if (tool === 'rect') {
      const r = this.rectPlane(p, f);
      if (r) {
        const q = r.pts.map((x) => p.px(x));
        for (const i of [0, 2, 4, 6, 1, 3, 5, 7]) if (q[i] && Math.hypot(q[i]!.x - m.x, q[i]!.y - m.y) < 9) return 'c:' + i;
        const poly = [q[0], q[2], q[4], q[6]];
        for (let i = 0; i < 4; i++) if (poly[i] && poly[(i + 1) % 4] && segDist(m, poly[i]!, poly[(i + 1) % 4]!) < 6) return 'c:' + (i * 2 + 1);
        return poly.every(Boolean) && inPoly(m, poly as any) ? 'c:8' : null;
      }
      tool = 'move';
    }
    let best: Part | null = null, d = 9;
    const near = (id: Part, a: any, b: any, k = 1) => { if (!a || !b) return; const x = segDist(m, a, b) * k; if (x < d) { d = x; best = id; } };
    if (tool === 'move' || tool === 'transform' || tool === 'scale') {
      const scale = tool === 'scale', len = tool === 'transform' ? 1.12 : 1, from = tool === 'transform' ? 0.62 : 0.1;
      if ((scale || tool === 'transform') && Math.hypot(c.x - m.x, c.y - m.y) < 9) return 's:all';
      if (tool === 'move' && Math.abs(c.x - m.x) < 6.5 && Math.abs(c.y - m.y) < 6.5) return 'p:view';
      ax.forEach((a, i) => { if (Math.abs(a.dot(eye)) < 0.985) near((scale ? 's:' : 'm:') + AX[i], at(a, from), at(a, len)); });
      if (best) return best;
      if (!scale) {
        const sg = this.planeSign(p, f, ax), k = tool === 'transform' ? 0.2 : 0.27;
        for (let i = 0; i < 3; i++) {
          const u = (i + 1) % 3, v = (i + 2) % 3;
          if (Math.abs(ax[i].dot(eye)) < 0.12) continue;
          const q = [c, at(ax[u], sg[u] * k), p.px(o.clone().addScaledVector(ax[u], sg[u] * k * s).addScaledVector(ax[v], sg[v] * k * s)), at(ax[v], sg[v] * k)];
          if (q.every(Boolean) && inPoly(m, q as any)) return 'p:' + AX[i];
        }
      }
    }
    if (tool === 'rotate' || tool === 'transform') {
      const R = tool === 'transform' ? 0.62 : 0.95;
      for (let i = 0; i < 3; i++) { const pts = p.circle(o, ax[i], s * R, 48); for (let k = 0; k < 48; k++) if (pts[k].clone().sub(o).dot(eye) > -s * 0.02) near('r:' + AX[i], p.px(pts[k]), p.px(pts[(k + 1) % 48])); }
      const r = Math.hypot(c.x - m.x, c.y - m.y);
      if (Math.abs(r - SIZE * R * 1.12) < Math.min(d, 7)) return 'r:view';
      if (!best && r < SIZE * R) return tool === 'rotate' ? 'r:free' : null;
    }
    return best;
  }

  // ---------------------------------------------------------------- dragging

  private onPlane(ray: THREE.Ray, o: V, n: V): V | null { return ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, o), new THREE.Vector3()); }

  begin(p: Painter, f: Frame, part: Part, m: { x: number; y: number }, ray: THREE.Ray): void {
    const o = f.origin, ax = this.axes(f), [kind, id] = part.split(':'), size = p.unit(o) * SIZE, i = AX.indexOf(id as Axis), eye = p.toEye(o);
    let dirs: V[] = [], hit: V | null = null, angle = 0, from = new THREE.Vector3(1, 0, 0);
    if (kind === 'm' || (kind === 's' && i >= 0)) { const a = ax[i], n = new THREE.Vector3().crossVectors(a, new THREE.Vector3().crossVectors(eye, a)).normalize(); dirs = [a, n]; hit = this.onPlane(ray, o, n); } else if (kind === 'p') { const n = id === 'view' ? eye.clone() : ax[i]; dirs = [n]; hit = this.onPlane(ray, o, n); } else if (kind === 'c') { const r = this.rectPlane(p, f)!, M = f.rect!.matrix; dirs = [r.u, r.v, r.n].map((k) => new THREE.Vector3().setFromMatrixColumn(M, k)); const n = new THREE.Vector3().crossVectors(dirs[0], dirs[1]).normalize(); hit = this.onPlane(ray, r.pts[8], n); from = new THREE.Vector3(r.u, r.v, r.n); } else if (kind === 'r' && id !== 'free') {
      const n = id === 'view' ? eye.clone() : ax[i].clone();
      dirs = [n];
      hit = this.onPlane(ray, o, n);
      from = (hit ? hit.clone().sub(o) : basis(n)[0]).normalize();
      // Seen edge-on, follow the mouse along the ring instead of intersecting its plane.
      if (Math.abs(n.dot(eye)) < 0.25) { let b = 1e9, pt = from; for (const q of p.circle(o, n, size * 0.95, 72)) { if (q.clone().sub(o).dot(eye) < 0) continue; const s = p.px(q); const k = s ? Math.hypot(s.x - m.x, s.y - m.y) : 1e9; if (k < b) { b = k; pt = q.clone().sub(o).normalize(); } } from = pt; const t = new THREE.Vector3().crossVectors(n, pt), a0 = p.px(o.clone().addScaledVector(pt, size * 0.95))!, a1 = p.px(o.clone().addScaledVector(pt, size * 0.95).addScaledVector(t, size * 0.2)); if (a0 && a1) { const l = Math.hypot(a1.x - a0.x, a1.y - a0.y) || 1; dirs.push(new THREE.Vector3((a1.x - a0.x) / l, (a1.y - a0.y) / l, 0)); } }
    }
    this.drag = { part, f: { origin: o.clone(), quat: f.quat.clone(), rect: f.rect ? { matrix: f.rect.matrix.clone(), box: f.rect.box.clone() } : null }, px: { ...m }, hit: hit ?? o.clone(), size, angle, last: kind === 's' ? 1 : 0, from, dirs };
  }

  update(p: Painter, m: { x: number; y: number }, ray: THREE.Ray, snap: Snaps, keepRatio = false): Delta | null {
    const d = this.drag;
    if (!d) return null;
    const [kind, id] = d.part.split(':'), o = d.f.origin, q = (v: number, s: number) => (snap.on && s > 0 ? Math.round(v / s) * s : v);
    const n2 = (v: number) => String(Math.round(v * 100) / 100);
    if (kind === 'm') {
      const h = this.onPlane(ray, o, d.dirs[1]);
      if (!h) return null;
      let t = h.sub(d.hit).dot(d.dirs[0]);
      if (snap.on) { const i = AX.indexOf(id as Axis); if (snap.absolute && Math.abs(d.dirs[0].getComponent(i)) > 0.9999) { const w = o.getComponent(i); t = (q(w + t, snap.move) - w) * Math.sign(d.dirs[0].getComponent(i)); } else t = q(t, snap.move); }
      return { move: d.dirs[0].clone().multiplyScalar(t), text: `${id.toUpperCase()}  ${n2(t)}` };
    }
    if (kind === 'p') {
      const h = this.onPlane(ray, o, d.dirs[0]);
      if (!h) return null;
      const v = h.sub(d.hit);
      if (snap.on) { const ax = this.axes(d.f); const out = new THREE.Vector3(); ax.forEach((a, i) => { let t = v.dot(a); if (id !== 'view' && AX[i] === id) t = 0; else t = snap.absolute && Math.abs(a.getComponent(i)) > 0.9999 ? q(o.getComponent(i) + t, snap.move) - o.getComponent(i) : q(t, snap.move); out.addScaledVector(a, t); }); v.copy(out); }
      return { move: v, text: `${n2(v.x)}, ${n2(v.y)}, ${n2(v.z)}` };
    }
    if (kind === 'r') {
      if (id === 'free') {
        const dx = (m.x - d.px.x) / 90, dy = (m.y - d.px.y) / 90, r = new THREE.Vector3(1, 0, 0).transformDirection(p.cam.matrixWorld), u = new THREE.Vector3(0, 1, 0).transformDirection(p.cam.matrixWorld);
        return { rotate: new THREE.Quaternion().setFromAxisAngle(u, dx).multiply(new THREE.Quaternion().setFromAxisAngle(r, dy)), text: '' };
      }
      const n = d.dirs[0];
      let a: number;
      if (d.dirs[1]) a = ((m.x - d.px.x) * d.dirs[1].x + (m.y - d.px.y) * d.dirs[1].y) / (SIZE * 0.95);
      else {
        const h = this.onPlane(ray, o, n);
        if (!h) return null;
        const v = h.sub(o).normalize(), raw = Math.atan2(n.dot(new THREE.Vector3().crossVectors(d.from, v)), d.from.dot(v));
        // Keep counting past half a turn.
        d.angle += Math.atan2(Math.sin(raw - d.angle), Math.cos(raw - d.angle));
        a = d.angle;
      }
      a = (q((a * 180) / Math.PI, snap.rotate) * Math.PI) / 180;
      d.last = a;
      return { rotate: new THREE.Quaternion().setFromAxisAngle(n, a), text: `${n2((a * 180) / Math.PI)}°` };
    }
    if (kind === 's') {
      let k: number;
      if (id === 'all') k = 1 + (m.x - d.px.x - (m.y - d.px.y)) / 110;
      else { const h = this.onPlane(ray, o, d.dirs[1]); if (!h) return null; const a = d.hit.clone().sub(o).dot(d.dirs[0]) || d.size; k = h.sub(o).dot(d.dirs[0]) / a; }
      if (snap.on) k = 1 + q(k - 1, snap.scale);
      if (Math.abs(k) < 0.001) k = 0.001;
      d.last = k;
      return { scale: id === 'all' ? new THREE.Vector3(k, k, k) : new THREE.Vector3(id === 'x' ? k : 1, id === 'y' ? k : 1, id === 'z' ? k : 1), text: `x ${n2(k)}` };
    }
    // Rect tool
    const i = Number(id), [u, v] = [d.from.x, d.from.y], nrm = new THREE.Vector3().crossVectors(d.dirs[0], d.dirs[1]).normalize(), h = this.onPlane(ray, d.hit, nrm);
    if (!h || !d.f.rect) return null;
    if (i === 8) { const t = h.sub(d.hit); if (snap.on) t.set(q(t.x, snap.move), q(t.y, snap.move), q(t.z, snap.move)); return { move: t, text: `${n2(t.x)}, ${n2(t.y)}, ${n2(t.z)}` }; }
    const side = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]][i], box = d.f.rect.box, size = box.getSize(new THREE.Vector3()), scale = new THREE.Vector3(1, 1, 1), anchor = box.getCenter(new THREE.Vector3());
    const move = h.sub(d.hit);
    [[u, side[0], d.dirs[0]], [v, side[1], d.dirs[1]]].forEach(([ix, sd, dir]: any) => {
      if (!sd) return;
      const len = size.getComponent(ix) || 1e-6;
      let k = 1 + (move.dot(dir) / dir.lengthSq()) * sd / len;
      if (snap.on) { const world = len * dir.length(); k = q(world * k, snap.move) / world; }
      scale.setComponent(ix, Math.abs(k) < 0.001 ? 0.001 : k);
      anchor.setComponent(ix, (sd > 0 ? box.min : box.max).getComponent(ix));
    });
    if (keepRatio && side[0] && side[1]) { const k = Math.max(scale.getComponent(u), scale.getComponent(v)); scale.setComponent(u, k); scale.setComponent(v, k); }
    return { scale, about: anchor.applyMatrix4(d.f.rect.matrix), text: `${n2(size.getComponent(u) * d.dirs[0].length() * scale.getComponent(u))} x ${n2(size.getComponent(v) * d.dirs[1].length() * scale.getComponent(v))}` };
  }
  end(): void { this.drag = null; }
}
