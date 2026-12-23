import * as THREE from 'three';
import { Component, builtin, type GameObject } from '../gameobject.ts';
import { sampleKeys, type AssetKind } from '../../shared/values.ts';
import type { Clip, Curve } from '../assets.ts';

const AX = ['x', 'y', 'z'] as const;

/** Writes one animated value onto an object. Also used by the editor to preview a clip. */
export function applyCurve(root: GameObject, c: Curve, t: number, out: number[] = []): void {
  let go: GameObject | undefined = root;
  if (c.path) for (const part of c.path.split('/')) go = go?.children.find((x) => x.name === part);
  if (!go) return;
  const v = sampleKeys(c.keys, t, c.ease, out);
  const [prop, sub] = c.property.split('.');
  if (prop === 'position' || prop === 'rotation' || prop === 'scale') {
    const target: any = go.transform[prop], i = AX.indexOf(sub as any);
    if (i >= 0) target[AX[i]] = v[0];
    else if (v.length >= 3) target.set(v[0], v[1], v[2]);
    else target.set(v[0], v[0], v[0]);
    return;
  }
  if (prop === 'active') { go.setActive(v[0] >= 0.5); return; }
  const comp: any = go.getComponent(prop);
  if (!comp || !sub) return;
  const cur = comp[sub];
  if (typeof cur === 'number') comp[sub] = v[0];
  else if (typeof cur === 'boolean') comp[sub] = v[0] >= 0.5;
  else if (cur?.isColor && v.length >= 3) comp[sub] = Object.assign(new THREE.Color().setRGB(v[0], v[1], v[2], THREE.SRGBColorSpace), { a: v[3] ?? 1 });
  else if (cur?.isVector3 && v.length >= 3) comp[sub] = new THREE.Vector3(v[0], v[1], v[2]);
}

/** Time inside the clip for a play position. */
export function wrapTime(clip: Clip, t: number): { t: number; done: boolean } {
  if (clip.wrapMode === 'once') return { t: Math.min(t, clip.length), done: t >= clip.length };
  if (clip.wrapMode === 'pingPong') { const k = t % (clip.length * 2); return { t: k > clip.length ? clip.length * 2 - k : k, done: false }; }
  return { t: t % clip.length, done: false };
}

export class Animation extends Component {
  isPlaying = false;
  time = 0;
  declare clip: string; declare speed: number;
  private buf: number[] = [];
  /** Plays a clip by name, or the assigned one. */
  play(clip?: string): void { if (clip) this._values.clip = clip; this.time = 0; this.isPlaying = true; this.sample(0); }
  stop(): void { this.isPlaying = false; }
  /** Poses the object as it is `t` seconds into the clip. */
  sample(t: number): void { const c = this.world.assets.clip(this._values.clip); if (c) for (const x of c.curves) applyCurve(this.gameObject, x, t, this.buf); }
  override _tick(dt: number): void {
    if (!this.isPlaying || this.world.isEditor) return;
    const c = this.world.assets.clip(this._values.clip);
    if (!c) return;
    this.time += dt * this._values.speed;
    const w = wrapTime(c, Math.max(0, this.time));
    this.sample(w.t);
    if (w.done) this.isPlaying = false;
  }
  _assetChanged(_k: AssetKind) {}
  override _setLive(v: boolean) { if (v && this._values.playAutomatically && this._values.clip) { this.time = 0; this.isPlaying = true; } }
}

builtin('Animation', Animation);
