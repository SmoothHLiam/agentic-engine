import * as THREE from 'three';
import { formatColor, type Rgba } from '../shared/values.ts';

export function rng(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const css = (c: Rgba) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${c.a})`;
const mix = (a: Rgba, b: Rgba, t: number): Rgba => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t, a: a.a + (b.a - a.a) * t });
const shade = (c: Rgba, k: number): Rgba => ({ r: Math.min(1, c.r * k), g: Math.min(1, c.g * k), b: Math.min(1, c.b * k), a: c.a });

export interface PatternOpts { pattern: string; colorA: Rgba; colorB: Rgba; count: number; seed: number }

/** Draws one of the built-in patterns. Every pattern tiles seamlessly. */
export function drawPattern(o: PatternOpts, size = 512): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const { colorA: A, colorB: B } = o, n = Math.max(1, o.count), cell = size / n, rand = rng(o.seed);
  g.fillStyle = css(A);
  g.fillRect(0, 0, size, size);
  g.fillStyle = css(B);
  switch (o.pattern) {
    case 'checker': for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if ((x + y) % 2) g.fillRect(x * cell, y * cell, cell, cell); break;
    case 'grid': { const w = Math.max(1, cell * 0.04); for (let i = 0; i <= n; i++) { g.fillRect(i * cell - w / 2, 0, w, size); g.fillRect(0, i * cell - w / 2, size, w); } break; }
    case 'stripes': for (let i = 0; i < n; i++) g.fillRect(0, i * cell, size, cell / 2); break;
    case 'dots': for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { g.beginPath(); g.arc((x + 0.5) * cell, (y + 0.5) * cell, cell * 0.3, 0, 7); g.fill(); } break;
    case 'bricks': {
      const h = cell / 2, m = Math.max(1, cell * 0.04), rows = n * 2;
      g.fillStyle = css(B); g.fillRect(0, 0, size, size);
      for (let y = 0; y < rows; y++) for (let x = 0; x < n; x++) {
        g.fillStyle = css(shade(A, 0.82 + rand() * 0.3));
        const ox = x * cell + (y % 2 ? cell / 2 : 0);
        for (const wrap of [0, -size]) g.fillRect(ox + m / 2 + wrap, y * h + m / 2, cell - m, h - m);
      }
      break;
    }
    case 'planks': {
      for (let x = 0; x < n; x++) {
        const base = mix(A, B, rand());
        g.fillStyle = css(base); g.fillRect(x * cell, 0, cell, size);
        for (let i = 0; i < 26; i++) {
          g.fillStyle = css({ ...shade(base, rand() < 0.5 ? 0.8 : 1.15), a: 0.12 + rand() * 0.2 });
          g.fillRect(x * cell + rand() * cell, 0, Math.max(0.6, rand() * cell * 0.05), size);
        }
        g.fillStyle = css({ ...shade(B, 0.35), a: 0.85 });
        g.fillRect(x * cell, 0, Math.max(1, cell * 0.03), size);
        g.fillRect(x * cell, rand() * size, cell, Math.max(1, cell * 0.03));
      }
      break;
    }
    case 'noise': {
      const img = g.createImageData(size, size), oct = 5;
      const grids = Array.from({ length: oct }, (_, i) => { const f = n * 2 ** i; return { f, v: Float32Array.from({ length: Math.min(f, 256) ** 2 }, rand), w: Math.min(f, 256) }; });
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        let v = 0, amp = 0.5, tot = 0;
        for (const { f, v: t, w } of grids) {
          const fx = (x / size) * f, fy = (y / size) * f, x0 = Math.floor(fx), y0 = Math.floor(fy);
          const sx = fx - x0, sy = fy - y0, ux = sx * sx * (3 - 2 * sx), uy = sy * sy * (3 - 2 * sy);
          const at = (a: number, b: number) => t[((b % f) % w) * w + ((a % f) % w)];
          v += amp * ((at(x0, y0) * (1 - ux) + at(x0 + 1, y0) * ux) * (1 - uy) + (at(x0, y0 + 1) * (1 - ux) + at(x0 + 1, y0 + 1) * ux) * uy);
          tot += amp; amp *= 0.5;
        }
        const c = mix(A, B, Math.min(1, Math.max(0, (v / tot - 0.25) * 2))), i = (y * size + x) * 4;
        img.data[i] = c.r * 255; img.data[i + 1] = c.g * 255; img.data[i + 2] = c.b * 255; img.data[i + 3] = c.a * 255;
      }
      g.putImageData(img, 0, 0);
      break;
    }
    case 'gradient': { const gr = g.createLinearGradient(0, 0, 0, size); gr.addColorStop(0, css(B)); gr.addColorStop(1, css(A)); g.clearRect(0, 0, size, size); g.fillStyle = gr; g.fillRect(0, 0, size, size); break; }
    case 'radial': { const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2); gr.addColorStop(0, css(A)); gr.addColorStop(1, css(B)); g.clearRect(0, 0, size, size); g.fillStyle = gr; g.fillRect(0, 0, size, size); break; }
    case 'windows': {
      g.fillStyle = css(B); g.fillRect(0, 0, size, size);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const lit = rand();
        g.fillStyle = lit < 0.42 ? css(shade(A, 0.55 + rand() * 0.45)) : css(mix(B, A, 0.05));
        g.fillRect((x + 0.2) * cell, (y + 0.18) * cell, cell * 0.6, cell * 0.64);
      }
      break;
    }
  }
  return canvas;
}

let softDot: THREE.CanvasTexture | null = null;
/** Round, soft-edged dot used by particles without a texture. */
export function dotTexture(): THREE.CanvasTexture {
  if (softDot) return softDot;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!, gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.75)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  softDot = new THREE.CanvasTexture(c);
  softDot.colorSpace = THREE.SRGBColorSpace;
  return softDot;
}

let toon: THREE.DataTexture | null = null;
export function toonRamp(): THREE.DataTexture {
  if (!toon) {
    toon = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 170, 170, 170, 255, 255, 255, 255, 255]), 3, 1);
    toon.minFilter = toon.magFilter = THREE.NearestFilter;
    toon.needsUpdate = true;
  }
  return toon;
}

export const patternKey = (o: PatternOpts) => [o.pattern, formatColor(o.colorA), formatColor(o.colorB), o.count, o.seed].join('|');
