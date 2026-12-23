import * as THREE from 'three';
import { Component, GameObject, builtin } from '../gameobject.ts';

/** Mouse and touch orbiting. Runs in play mode only. */
export class OrbitCamera extends Component {
  private yaw = 0; private pitch = 0; private dist = 5;
  private want = { yaw: 0, pitch: 0, dist: 5 };
  private pan = new THREE.Vector3();
  private off: (() => void)[] = [];
  private pointers = new Map<number, { x: number; y: number; b: number }>();
  private idle = 0;
  private pinch = 0;
  private ready = false;

  private focus(): THREE.Vector3 {
    const r = this._values.target, go = r instanceof GameObject ? r : r ? this.world.find(r) : null;
    const o = this._values.offset as THREE.Vector3;
    return (go ? go.transform.worldPosition : new THREE.Vector3()).add(o).add(this.pan);
  }
  private read(): void {
    const p = this.transform.worldPosition.sub(this.focus()), v = this._values;
    this.want.dist = this.dist = THREE.MathUtils.clamp(v.distance || p.length() || 5, v.minDistance, v.maxDistance);
    this.want.yaw = this.yaw = Math.atan2(p.x, p.z);
    this.want.pitch = this.pitch = Math.asin(THREE.MathUtils.clamp(p.y / (p.length() || 1), -1, 1));
    this.ready = true;
  }
  override _setLive(on: boolean): void {
    for (const f of this.off) f();
    this.off = [];
    const c = (this.world as any).host?.canvas as HTMLCanvasElement | undefined;
    if (!on || this.world.isEditor || !c) return;
    this.ready = false;
    const add = (t: any, e: string, f: any, o?: any) => { t.addEventListener(e, f, o); this.off.push(() => t.removeEventListener(e, f, o)); };
    add(c, 'pointerdown', (e: PointerEvent) => { this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, b: e.button }); this.pinch = 0; });
    add(window, 'pointerup', (e: PointerEvent) => { this.pointers.delete(e.pointerId); this.pinch = 0; });
    add(window, 'pointercancel', (e: PointerEvent) => { this.pointers.delete(e.pointerId); this.pinch = 0; });
    add(window, 'pointermove', (e: PointerEvent) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      this.idle = 0;
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.pinch && this._values.enableZoom) this.zoom(this.pinch / d);
        this.pinch = d;
        if (this._values.enablePan) this.shift(dx / 2, dy / 2, c.clientHeight);
      } else if (p.b === 2 || p.b === 1) { if (this._values.enablePan) this.shift(dx, dy, c.clientHeight); } else {
        const k = Math.PI / Math.max(200, c.clientHeight);
        this.want.yaw -= dx * k * 1.4; this.want.pitch += dy * k * 1.4;
      }
    });
    add(c, 'wheel', (e: WheelEvent) => { if (!this._values.enableZoom) return; e.preventDefault(); this.idle = 0; this.zoom(Math.pow(1.0012, THREE.MathUtils.clamp(e.deltaY, -240, 240))); }, { passive: false });
  }
  private zoom(k: number) { this.want.dist = THREE.MathUtils.clamp(this.want.dist * k, this._values.minDistance, this._values.maxDistance); }
  private shift(dx: number, dy: number, h: number) { const k = (this.dist * 1.1) / Math.max(1, h); this.pan.addScaledVector(this.transform.right, -dx * k).addScaledVector(this.transform.up, dy * k); }
  override _tick(dt: number): void {
    if (this.world.isEditor) return;
    if (!this.ready) this.read();
    const v = this._values, R = Math.PI / 180;
    this.idle += dt;
    if (v.autoRotate && !this.pointers.size && this.idle > 0.8) this.want.yaw += v.autoRotate * R * dt;
    this.want.pitch = THREE.MathUtils.clamp(this.want.pitch, v.minPitch * R, v.maxPitch * R);
    const k = v.damping > 0 ? 1 - Math.exp((-dt * 3) / v.damping) : 1;
    this.yaw += (this.want.yaw - this.yaw) * k; this.pitch += (this.want.pitch - this.pitch) * k; this.dist += (this.want.dist - this.dist) * k;
    const f = this.focus(), c = Math.cos(this.pitch);
    this.transform.worldPosition = f.clone().add(new THREE.Vector3(Math.sin(this.yaw) * c, Math.sin(this.pitch), Math.cos(this.yaw) * c).multiplyScalar(this.dist));
    this.transform.lookAt(f);
  }
  override _dispose() { for (const f of this.off) f(); }
}
builtin('OrbitCamera', OrbitCamera);
