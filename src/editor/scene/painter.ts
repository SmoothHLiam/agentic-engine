import * as THREE from 'three';
import { iconSvg } from '../ui/icons.tsx';

const _a = new THREE.Vector3(), _b = new THREE.Vector3();
export type V = THREE.Vector3;

/** Draws 3D things as crisp 2D shapes on a canvas over the scene. */
export class Painter {
  g: CanvasRenderingContext2D;
  w = 1; h = 1;
  view = new THREE.Matrix4();
  proj = new THREE.Matrix4();
  cam: THREE.Camera;
  camPos = new THREE.Vector3();
  camDir = new THREE.Vector3();
  ortho = false;
  private near = 0.01;
  constructor(readonly canvas: HTMLCanvasElement) { this.g = canvas.getContext('2d')!; }

  begin(cam: THREE.Camera, w: number, h: number, dpr: number): void {
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.w = w; this.h = h; this.cam = cam;
    this.view.copy(cam.matrixWorldInverse); this.proj.copy(cam.projectionMatrix);
    this.camPos.setFromMatrixPosition(cam.matrixWorld);
    this.camDir.set(0, 0, -1).transformDirection(cam.matrixWorld);
    this.ortho = !!(cam as any).isOrthographicCamera;
    this.near = (cam as any).near ?? 0.01;
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.g.clearRect(0, 0, w, h);
    this.g.lineJoin = 'round'; this.g.lineCap = 'round';
  }

  /** World → pixels, or null when it is behind the camera. */
  px(v: V): { x: number; y: number; z: number } | null {
    _a.copy(v).applyMatrix4(this.view);
    const z = -_a.z;
    if (!this.ortho && z < this.near) return null;
    _a.applyMatrix4(this.proj);
    return { x: (_a.x * 0.5 + 0.5) * this.w, y: (0.5 - _a.y * 0.5) * this.h, z };
  }
  /** World size of one pixel at a point. */
  unit(v: V): number {
    if (this.ortho) return ((this.cam as any).top - (this.cam as any).bottom) / (this.cam as any).zoom / this.h;
    const z = Math.max(this.near, -_a.copy(v).applyMatrix4(this.view).z);
    return (2 * z * Math.tan(((this.cam as any).fov * Math.PI) / 360)) / this.h;
  }
  /** Direction from a point to the eye. */
  toEye(v: V, out = new THREE.Vector3()): V { return this.ortho ? out.copy(this.camDir).negate() : out.copy(this.camPos).sub(v).normalize(); }

  line(a: V, b: V, colour: string, width = 1.5, dash?: number[]): void {
    let p = _a.copy(a).applyMatrix4(this.view).clone(), q = _b.copy(b).applyMatrix4(this.view).clone();
    if (!this.ortho) {
      const n = -this.near;
      if (p.z > n && q.z > n) return;
      if (p.z > n) p = p.lerp(q, (p.z - n) / (p.z - q.z)); else if (q.z > n) q = q.lerp(p, (q.z - n) / (q.z - p.z));
    }
    p.applyMatrix4(this.proj); q.applyMatrix4(this.proj);
    const g = this.g;
    g.beginPath();
    g.moveTo((p.x * 0.5 + 0.5) * this.w, (0.5 - p.y * 0.5) * this.h);
    g.lineTo((q.x * 0.5 + 0.5) * this.w, (0.5 - q.y * 0.5) * this.h);
    g.strokeStyle = colour; g.lineWidth = width;
    if (dash) { g.setLineDash(dash); g.stroke(); g.setLineDash([]); } else g.stroke();
  }
  path(pts: V[], colour: string, width = 1.5, closed = false): void { for (let i = 1; i < pts.length; i++) this.line(pts[i - 1], pts[i], colour, width); if (closed && pts.length > 2) this.line(pts[pts.length - 1], pts[0], colour, width); }

  fill(pts: V[], colour: string, stroke?: string, width = 1): void {
    const p = pts.map((v) => this.px(v));
    if (p.some((x) => !x)) return;
    const g = this.g;
    g.beginPath();
    p.forEach((q, i) => (i ? g.lineTo(q!.x, q!.y) : g.moveTo(q!.x, q!.y)));
    g.closePath();
    g.fillStyle = colour; g.fill();
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = width; g.stroke(); }
  }
  /** Fills the outline of a cloud of points: solid shapes such as cones and cubes. */
  hull(pts: V[], colour: string): void {
    const p = pts.map((v) => this.px(v)).filter(Boolean) as { x: number; y: number }[];
    if (p.length < 3) return;
    p.sort((a, b) => a.x - b.x || a.y - b.y);
    const cross = (o: any, a: any, b: any) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x), lo: typeof p = [], up: typeof p = [];
    for (const q of p) { while (lo.length > 1 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (const q of p.reverse()) { while (up.length > 1 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    const all = [...lo.slice(0, -1), ...up.slice(0, -1)], g = this.g;
    g.beginPath();
    all.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
    g.closePath(); g.fillStyle = colour; g.fill();
  }

  circle(c: V, normal: V, r: number, n = 48): V[] {
    const [u, w] = basis(normal);
    return Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return new THREE.Vector3().copy(c).addScaledVector(u, Math.cos(a) * r).addScaledVector(w, Math.sin(a) * r); });
  }
  ring(c: V, normal: V, r: number, colour: string, width = 1.2, n = 48): void { this.path(this.circle(c, normal, r, n), colour, width, true); }
  /** The edge of a sphere as seen from here, plus three great circles. */
  sphere(c: V, r: number, colour: string, axes?: V[]): void {
    for (const a of axes ?? [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]) this.ring(c, a, r, colour);
    const d = this.camPos.distanceTo(c);
    if (this.ortho) this.ring(c, this.camDir, r, colour);
    else if (d > r * 1.001) { const k = (r * r) / d; this.ring(new THREE.Vector3().copy(c).addScaledVector(this.toEye(c), k), this.toEye(c), Math.sqrt(r * r - k * k), colour); }
  }
  box(m: THREE.Matrix4, half: V, center: V, colour: string, width = 1.2): void {
    const p = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? half.x : -half.x, i & 2 ? half.y : -half.y, i & 4 ? half.z : -half.z).add(center).applyMatrix4(m));
    for (const [a, b] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]) this.line(p[a], p[b], colour, width);
  }
  dot(v: V, r: number, colour: string, stroke = 'rgba(0,0,0,.6)'): void { const p = this.px(v); if (!p) return; const g = this.g; g.fillStyle = colour; g.strokeStyle = stroke; g.lineWidth = 1; g.beginPath(); g.rect(p.x - r, p.y - r, r * 2, r * 2); g.fill(); g.stroke(); }

  text(s: string, x: number, y: number, colour = '#fff', align: CanvasTextAlign = 'center', font = '11px Inter'): void { const g = this.g; g.font = font; g.textAlign = align; g.textBaseline = 'middle'; g.fillStyle = colour; g.fillText(s, x, y); }

  private icons = new Map<string, HTMLImageElement>();
  onIcon: () => void = () => {};
  icon(name: string, x: number, y: number, size: number, alpha = 1): void {
    let i = this.icons.get(name);
    if (!i) { i = new Image(); i.onload = () => this.onIcon(); i.src = 'data:image/svg+xml,' + encodeURIComponent(iconSvg(name, 64, '#E8E8E8')); this.icons.set(name, i); }
    if (!i.complete || !i.naturalWidth) return;
    const g = this.g;
    g.globalAlpha = alpha; g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 4;
    g.drawImage(i, x - size / 2, y - size / 2, size, size);
    g.globalAlpha = 1; g.shadowBlur = 0;
  }
}

export function basis(n: V): [V, V] {
  const a = n.clone().normalize(), u = new THREE.Vector3().crossVectors(Math.abs(a.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0), a).normalize();
  return [u, new THREE.Vector3().crossVectors(a, u)];
}
/** Pixels from a point to a segment. */
export function segDist(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}
export function inPoly(p: { x: number; y: number }, q: { x: number; y: number }[]): boolean {
  let c = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) if (q[i].y > p.y !== q[j].y > p.y && p.x < ((q[j].x - q[i].x) * (p.y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) c = !c;
  return c;
}
