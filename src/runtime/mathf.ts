import * as THREE from 'three';

const D = Math.PI / 180;

/** The parts of Unity's Mathf that JavaScript's Math doesn't have. Angles are in degrees. */
export const Mathf = {
  PI: Math.PI, Deg2Rad: D, Rad2Deg: 1 / D, Infinity: Infinity, Epsilon: 1e-6,
  clamp: (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)),
  clamp01: (v: number) => Math.min(1, Math.max(0, v)),
  lerp: (a: number, b: number, t: number) => a + (b - a) * Math.min(1, Math.max(0, t)),
  lerpUnclamped: (a: number, b: number, t: number) => a + (b - a) * t,
  inverseLerp: (a: number, b: number, v: number) => (a === b ? 0 : Math.min(1, Math.max(0, (v - a) / (b - a)))),
  remap: (v: number, a: number, b: number, c: number, d: number) => c + ((v - a) / (b - a)) * (d - c),
  moveTowards: (a: number, b: number, step: number) => (Math.abs(b - a) <= step ? b : a + Math.sign(b - a) * step),
  smoothStep: (a: number, b: number, t: number) => { t = Math.min(1, Math.max(0, t)); return a + (b - a) * t * t * (3 - 2 * t); },
  repeat: (t: number, len: number) => t - Math.floor(t / len) * len,
  pingPong: (t: number, len: number) => { const k = t - Math.floor(t / (len * 2)) * len * 2; return len - Math.abs(k - len); },
  deltaAngle: (a: number, b: number) => { let d = (b - a) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return d; },
  lerpAngle: (a: number, b: number, t: number) => a + Mathf.deltaAngle(a, b) * Math.min(1, Math.max(0, t)),
  moveTowardsAngle: (a: number, b: number, step: number) => { const d = Mathf.deltaAngle(a, b); return Math.abs(d) <= step ? b : a + Math.sign(d) * step; },
  /** Frame-rate independent smoothing: `x = Mathf.damp(x, goal, 8, Time.deltaTime)`. */
  damp: (a: number, b: number, speed: number, dt: number) => b + (a - b) * Math.exp(-speed * dt),
  approximately: (a: number, b: number) => Math.abs(a - b) < 1e-5,
  sign: (v: number) => (v < 0 ? -1 : 1),
};

/** Random numbers. `Random.seed = 42` makes a run repeatable. */
class RandomSource {
  private s = (Math.random() * 4294967296) >>> 0;
  set seed(n: number) { this.s = (n * 2654435761) >>> 0; }
  /** 0 up to 1. */
  get value(): number { this.s = (this.s + 0x6d2b79f5) >>> 0; let t = this.s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  range(a: number, b: number): number { return a + (b - a) * this.value; }
  /** Whole number from a up to and including b. */
  int(a: number, b: number): number { return a + Math.floor(this.value * (b - a + 1)); }
  pick<T>(list: T[]): T { return list[Math.floor(this.value * list.length)]; }
  chance(p: number): boolean { return this.value < p; }
  get onUnitSphere(): THREE.Vector3 { const u = this.value * 2 - 1, a = this.value * Math.PI * 2, s = Math.sqrt(1 - u * u); return new THREE.Vector3(Math.cos(a) * s, u, Math.sin(a) * s); }
  get insideUnitSphere(): THREE.Vector3 { return this.onUnitSphere.multiplyScalar(Math.cbrt(this.value)); }
  /** Point in a flat circle on the ground (x, z). */
  get insideUnitCircle(): THREE.Vector3 { const a = this.value * Math.PI * 2, r = Math.sqrt(this.value); return new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r); }
  color(): THREE.Color { return new THREE.Color().setHSL(this.value, 0.65, 0.55); }
}
export const Random = new RandomSource();
