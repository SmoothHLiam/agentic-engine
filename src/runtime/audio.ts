import * as THREE from 'three';
import { Component, builtin } from './gameobject.ts';
import type { AudioDef } from './assets.ts';
import type { World } from './world.ts';
import { rng } from './textures.ts';

/** The partials of a struck bell: pitch, loudness, how fast it fades. */
const BELL = [[1, 0.9, 0.7], [2, 0.6, 1.1], [2.4, 0.5, 1.4], [3, 0.35, 1.9], [4.5, 0.25, 2.8], [5.33, 0.2, 3.6], [6.1, 0.14, 5]];

/** Builds a sound from a recipe, so a project can have audio without any files. */
export function synthesize(d: AudioDef, rate = 44100): Float32Array {
  const r = rng(d.seed), vary = (n: number, k = 0.12) => n * (1 + (r() * 2 - 1) * k * (d.seed === 1 ? 0 : 1));
  const T: Record<string, { len: number; f: (t: number, u: number) => number }> = {
    blip: { len: 0.09, f: (t, u) => sq(t * vary0.blip) * (1 - u) * 0.35 },
    coin: { len: 0.38, f: (t, u) => sq(t * (t < 0.07 ? vary0.coin : vary0.coin * 1.335)) * (1 - u) ** 1.6 * 0.3 },
    jump: { len: 0.28, f: (t, u) => sq(ph(t, vary0.jump, 1.9)) * (1 - u) * 0.3 },
    hit: { len: 0.16, f: (t, u) => (noise() * 0.6 + sq(ph(t, vary0.hit, -2.6)) * 0.5) * (1 - u) ** 2 * 0.6 },
    explosion: { len: 0.9, f: (t, u) => { low += (noise() - low) * (0.35 * (1 - u) + 0.02); return (low * 2.2 + Math.sin(ph(t, 70, -0.7) * 6.283) * 0.5) * (1 - u) ** 2; } },
    laser: { len: 0.24, f: (t, u) => saw(ph(t, vary0.laser, -3.1)) * (1 - u) * 0.3 },
    powerup: { len: 0.55, f: (t, u) => sq(t * vary0.power * [1, 1.26, 1.5, 2][Math.min(3, Math.floor(u * 4))]) * (1 - u * 0.7) * Math.min(1, (1 - u) * 6) * 0.28 },
    click: { len: 0.03, f: (t, u) => (Math.sin(t * 6.283 * vary0.click) + noise() * 0.3) * (1 - u) ** 3 * 0.5 },
    thud: { len: 0.26, f: (t, u) => { low += (noise() - low) * 0.12; return (Math.sin(ph(t, vary0.thud, -1.6) * 6.283) + low * 0.8) * (1 - u) ** 2.4 * 0.8; } },
    whoosh: { len: 0.5, f: (_t, u) => { const k = Math.sin(u * Math.PI); low += (noise() - low) * (0.03 + 0.3 * k); return low * k * k * 0.9; } },
    pluck: { len: 1.1, f: (t, u) => { const f = vary0.pluck; let v = 0; for (let k = 1; k <= 6; k++) v += Math.sin(t * 6.283 * f * k * (1 + k * k * 0.0004)) * Math.exp(-t * (2.2 + k * 2.4)) / k; return (v * 0.5 + noise() * Math.exp(-t * 260) * 0.25) * Math.min(1, (1 - u) * 8); } },
    bell: { len: 4.5, f: (t, u) => { let v = 0; for (const [r2, a, d2] of BELL) v += Math.sin(t * 6.283 * vary0.bell * r2) * a * Math.exp(-t * d2); return (v * 0.34 + noise() * Math.exp(-t * 90) * 0.12) * Math.min(1, (1 - u) * 5); } },
    step: { len: 0.09, f: (_t, u) => { low += (noise() - low) * 0.3; return low * (1 - u) ** 3 * 0.9; } },
    pop: { len: 0.1, f: (t, u) => Math.sin(ph(t, vary0.pop, 9) * 6.283) * (1 - u) ** 1.5 * 0.55 },
    hum: { len: 2, f: (t) => (Math.sin(t * 6.283 * 60) * 0.5 + Math.sin(t * 6.283 * 120) * 0.35 + Math.sin(t * 6.283 * 180) * 0.12) * 0.35 },
    wind: { len: 4, f: (t) => { low += (noise() - low) * (0.02 + 0.012 * Math.sin(t * Math.PI / 2)); return low * 1.6; } },
    rain: { len: 3, f: () => { low += (noise() - low) * 0.5; return (noise() - low) * (r() > 0.985 ? 0.7 : 0.14); } },
  };
  const vary0 = { blip: vary(880), coin: vary(988), jump: vary(260), hit: vary(220), laser: vary(1400), power: vary(523), click: vary(1800), thud: vary(110), pluck: vary(294), bell: vary(147), pop: vary(300) };
  let low = 0;
  const noise = () => r() * 2 - 1, sq = (x: number) => (x % 1 < 0.5 ? 1 : -1), saw = (x: number) => 2 * (x % 1) - 1;
  // Phase of a tone gliding by `oct` octaves per second.
  const ph = (t: number, f: number, oct: number) => (f * (Math.pow(2, oct * t) - 1)) / (oct * Math.LN2);
  const s = T[d.synth] ?? T.blip, looped = d.synth === 'hum' || d.synth === 'wind' || d.synth === 'rain';
  const len = s.len * d.length, n = Math.max(64, Math.floor(len * rate)), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = s.f((i / rate) * d.frequency, i / n);
  const fade = Math.min(looped ? rate * 0.25 : 90, n >> 2);
  if (looped && d.synth !== 'hum') { for (let i = 0; i < fade; i++) { const k = i / fade; out[i] = out[i] * k + out[n - fade + i] * (1 - k); } return out.slice(0, n - fade); }
  if (!looped) for (let i = 0; i < fade; i++) { out[i] *= i / fade; out[n - 1 - i] *= i / fade; }
  return out;
}

/** One audio output for the page. Starts on the first click or key, as browsers require. */
export class AudioSystem {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private _volume = 1;
  private _muted = false;
  listener: Component | null = null;

  constructor(private world: World) {
    const Ctx = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx() as AudioContext;
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    const wake = () => { if (this.ctx?.state === 'suspended') this.ctx.resume(); };
    for (const e of ['pointerdown', 'keydown', 'touchend']) addEventListener(e, wake, { capture: true, passive: true });
  }
  get volume() { return this._volume; }
  set volume(v: number) { this._volume = v; this.apply(); }
  get muted() { return this._muted; }
  set muted(v: boolean) { this._muted = v; this.apply(); }
  private apply() { if (this.master) this.master.gain.value = this._muted ? 0 : this._volume; }

  buffer(ref: string): Promise<AudioBuffer | null> {
    const d = this.world.assets.audio(ref);
    if (!d || !this.ctx) return Promise.resolve(null);
    const key = JSON.stringify(d);
    let b = this.buffers.get(key);
    if (!b) {
      if (d.src) {
        b = fetch(this.world.assets.resolveUrl(d.src)).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); }).then((a) => this.ctx!.decodeAudioData(a)).catch((e) => { this.world.log('error', `Couldn't load the sound "${d.name.slice(0, 60)}": ${e.message}`); return null; });
      } else { const data = synthesize(d, this.ctx.sampleRate), buf = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate); buf.copyToChannel(data as any, 0); b = Promise.resolve(buf); }
      this.buffers.set(key, b);
    }
    return b;
  }

  update(camera: THREE.Camera | null): void {
    const l = this.ctx?.listener as any;
    if (!l) return;
    const o = this.listener?.gameObject.object3D ?? camera;
    if (!o) return;
    const m = o.matrixWorld.elements;
    if (l.positionX) {
      const t = this.ctx!.currentTime + 0.03, set = (p: AudioParam, v: number) => p.linearRampToValueAtTime(v, t);
      set(l.positionX, m[12]); set(l.positionY, m[13]); set(l.positionZ, m[14]);
      set(l.forwardX, -m[8]); set(l.forwardY, -m[9]); set(l.forwardZ, -m[10]); set(l.upX, m[4]); set(l.upY, m[5]); set(l.upZ, m[6]);
    } else { l.setPosition(m[12], m[13], m[14]); l.setOrientation(-m[8], -m[9], -m[10], m[4], m[5], m[6]); }
  }
  pause(p: boolean): void { if (p) this.ctx?.suspend(); else this.ctx?.resume(); }
  dispose(): void { this.ctx?.close(); }
}

export class AudioSource extends Component {
  declare clip: string; declare volume: number; declare pitch: number; declare loop: boolean;
  isPlaying = false;
  private node: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  private pan: PannerNode | null = null;
  private dry: GainNode | null = null;
  private wet: GainNode | null = null;
  private token = 0;
  private get sys(): AudioSystem | null { return this.world.audio; }

  private graph(): GainNode | null {
    const s = this.sys;
    if (!s?.ctx || !s.master) return null;
    if (!this.gain) {
      this.gain = s.ctx.createGain(); this.dry = s.ctx.createGain(); this.wet = s.ctx.createGain(); this.pan = s.ctx.createPanner();
      this.pan.panningModel = 'HRTF'; this.pan.distanceModel = 'inverse';
      this.gain.connect(this.dry).connect(s.master);
      this.gain.connect(this.wet).connect(this.pan).connect(s.master);
    }
    this.tune();
    return this.gain;
  }
  private tune(): void {
    const v = this._values;
    if (!this.gain) return;
    this.gain.gain.value = v.mute ? 0 : v.volume;
    this.dry!.gain.value = 1 - v.spatialBlend; this.wet!.gain.value = v.spatialBlend;
    this.pan!.refDistance = Math.max(0.01, v.minDistance); this.pan!.maxDistance = v.maxDistance;
    if (this.node) { this.node.playbackRate.value = v.pitch; this.node.loop = v.loop; }
  }
  /** Plays the clip, starting over if it is already playing. */
  play(clip?: string): void {
    if (this.world.isEditor) return;
    if (clip) this._values.clip = clip;
    const g = this.graph(), t = ++this.token;
    this.halt();
    if (!g || !this._values.clip) return;
    this.isPlaying = true;
    this.sys!.buffer(this._values.clip).then((b) => {
      if (!b || t !== this.token || this.destroyed) return;
      const n = (this.node = this.sys!.ctx!.createBufferSource());
      n.buffer = b; n.loop = this._values.loop; n.playbackRate.value = this._values.pitch;
      n.connect(g); n.start();
      n.onended = () => { if (this.node === n) { this.isPlaying = false; this.node = null; } };
    });
  }
  /** Plays a clip on top of whatever is already playing. */
  playOneShot(clip: string = this._values.clip, volume = 1): void {
    const g = this.graph();
    if (!g || !clip) return;
    this.sys!.buffer(clip).then((b) => {
      if (!b || this.destroyed) return;
      const c = this.sys!.ctx!, n = c.createBufferSource(), k = c.createGain();
      n.buffer = b; n.playbackRate.value = this._values.pitch; k.gain.value = volume;
      n.connect(k).connect(g); n.start();
    });
  }
  private halt(): void { const n = this.node; this.node = null; this.isPlaying = false; try { n?.stop(); } catch { /* already stopped */ } }
  stop(): void { this.token++; this.halt(); }
  override _tick() {
    if (!this.pan || !this._values.spatialBlend) return;
    const p = this.transform.worldPosition;
    if (this.pan.positionX) { this.pan.positionX.value = p.x; this.pan.positionY.value = p.y; this.pan.positionZ.value = p.z; } else (this.pan as any).setPosition(p.x, p.y, p.z);
  }
  override _changed(p: string) { this.tune(); if (p === 'clip' && this.isPlaying) this.play(); }
  override _setLive(v: boolean) { if (this.world.isEditor) return; if (v) { if (this._values.playOnAwake && this._values.clip) this.play(); } else this.stop(); }
  override _dispose() { this.stop(); this.gain?.disconnect(); this.dry?.disconnect(); this.wet?.disconnect(); this.pan?.disconnect(); }
}

export class AudioListener extends Component {
  override _setLive(v: boolean) { const s = this.world.audio; if (!s) return; if (v) s.listener = this; else if (s.listener === this) s.listener = null; }
}

builtin('AudioSource', AudioSource);
builtin('AudioListener', AudioListener);
