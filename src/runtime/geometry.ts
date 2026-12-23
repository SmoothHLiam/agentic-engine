import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export interface MeshParams {
  mesh: string; segments: number; radius: number; thickness: number;
  path: string; depth: number; bevel: number; profile: string; points: string; closed: boolean; smooth: boolean;
}

/** "x y z, x y z" → vectors. Extra or missing numbers are ignored rather than fatal. */
export function parsePoints(s: string): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (const part of s.split(/[,;\n]+/)) {
    const n = part.trim().split(/\s+/).map(Number);
    if (n.length >= 2 && n.every(Number.isFinite)) out.push(new THREE.Vector3(n[0], n[1], n[2] ?? 0));
  }
  return out;
}

const flat = (g: THREE.BufferGeometry) => { const n = g.index ? g.toNonIndexed() : g; n.computeVertexNormals(); return n; };
const faceUp = (g: THREE.BufferGeometry) => g.rotateX(-Math.PI / 2);

function wedge(): THREE.BufferGeometry {
  // A ramp: full height at -Z, nothing at +Z.
  const a = [-0.5, -0.5, 0.5], b = [0.5, -0.5, 0.5], c = [0.5, -0.5, -0.5], d = [-0.5, -0.5, -0.5], e = [0.5, 0.5, -0.5], f = [-0.5, 0.5, -0.5];
  const quad = (p: number[], q: number[], r: number[], s: number[]) => [...p, ...q, ...r, ...p, ...r, ...s];
  const pos = [...quad(a, b, e, f), ...quad(d, c, b, a), ...quad(c, d, f, e), ...b, ...c, ...e, ...d, ...a, ...f];
  const q = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([...q, ...q, ...q, 0, 0, 1, 0, 1, 1, 0, 0, 1, 0, 0, 1], 2));
  g.computeVertexNormals();
  return g;
}

function lathe(p: MeshParams): THREE.BufferGeometry {
  let pts = parsePoints(p.profile).map((v) => new THREE.Vector2(Math.max(0, v.x), v.y));
  if (pts.length < 2) pts = [new THREE.Vector2(0.5, 0), new THREE.Vector2(0.5, 1)];
  const seg = p.segments || 48;
  if (p.smooth && pts.length > 2) return new THREE.LatheGeometry(new THREE.SplineCurve(pts).getPoints(Math.min(200, pts.length * 8)), seg);
  // Straight profile: build each band on its own so edges stay sharp but the round part is smooth.
  const bands = [];
  for (let i = 1; i < pts.length; i++) if (!pts[i].equals(pts[i - 1])) bands.push(new THREE.LatheGeometry([pts[i - 1], pts[i]], seg));
  return bands.length === 1 ? bands[0] : mergeGeometries(bands);
}

function tube(p: MeshParams): THREE.BufferGeometry {
  let pts = parsePoints(p.points);
  if (pts.length < 2) pts = [new THREE.Vector3(), new THREE.Vector3(0, 1, 0)];
  const r = Math.max(0.0005, p.radius), radial = Math.max(3, p.segments || 12);
  const parts: THREE.BufferGeometry[] = [];
  const ball = (v: THREE.Vector3) => parts.push(new THREE.SphereGeometry(r, radial, Math.max(4, radial >> 1)).translate(v.x, v.y, v.z));
  if (p.smooth && pts.length > 2) {
    const curve = new THREE.CatmullRomCurve3(pts, p.closed, 'centripetal');
    parts.push(new THREE.TubeGeometry(curve, Math.min(600, pts.length * 12), r, radial, p.closed));
    if (!p.closed) { ball(pts[0]); ball(pts[pts.length - 1]); }
  } else {
    const list = p.closed ? [...pts, pts[0]] : pts;
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i], len = a.distanceTo(b);
      if (len < 1e-6) continue;
      const g = new THREE.CylinderGeometry(r, r, len, radial, 1, true);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).divideScalar(len)));
      parts.push(g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2));
    }
    for (const v of pts) ball(v);
  }
  return parts.length === 1 ? parts[0] : mergeGeometries(parts);
}

/** SVG path data → shapes. Supports every path command. */
export function parsePath(d: string): THREE.Shape[] {
  const path = new THREE.ShapePath();
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, px = 0, py = 0, prev = '';
  let open = false;
  const num = () => { const v = Number(tokens[i++]); return Number.isFinite(v) ? v : 0; };
  // Arc flags may be written without separators: "0 01" means 0, 0, 1.
  const flag = () => { const t = tokens[i] ?? '0'; if (t.length > 1 && /^[01]/.test(t)) { tokens[i] = t.slice(1); return Number(t[0]); } i++; return Number(t); };
  const begin = () => { if (!open) { path.moveTo(x, y); open = true; } };
  while (i < tokens.length) {
    if (/[a-z]/i.test(tokens[i])) cmd = tokens[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase(), ox = rel ? x : 0, oy = rel ? y : 0, C = cmd.toUpperCase();
    if (C === 'Z') {
      path.currentPath?.closePath?.();
      x = sx; y = sy; open = false; prev = C; cmd = '';
      continue;
    }
    if (i >= tokens.length) break;
    switch (C) {
      case 'M': x = ox + num(); y = oy + num(); sx = x; sy = y; path.moveTo(x, y); open = true; cmd = rel ? 'l' : 'L'; break;
      case 'L': begin(); x = ox + num(); y = oy + num(); path.lineTo(x, y); break;
      case 'H': begin(); x = ox + num(); path.lineTo(x, y); break;
      case 'V': begin(); y = oy + num(); path.lineTo(x, y); break;
      case 'C': case 'S': {
        begin();
        const c1x = C === 'C' ? ox + num() : prev === 'C' || prev === 'S' ? 2 * x - px : x, c1y = C === 'C' ? oy + num() : prev === 'C' || prev === 'S' ? 2 * y - py : y;
        px = ox + num(); py = oy + num();
        const nx = ox + num(), ny = oy + num();
        path.bezierCurveTo(c1x, c1y, px, py, nx, ny); x = nx; y = ny; break;
      }
      case 'Q': case 'T': {
        begin();
        const refl = prev === 'Q' || prev === 'T';
        const cx = C === 'Q' ? ox + num() : refl ? 2 * x - px : x, cy = C === 'Q' ? oy + num() : refl ? 2 * y - py : y;
        px = cx; py = cy;
        const nx = ox + num(), ny = oy + num();
        path.quadraticCurveTo(cx, cy, nx, ny); x = nx; y = ny; break;
      }
      case 'A': {
        begin();
        const rx = num(), ry = num(), rot = num(), large = flag(), sweep = flag(), nx = ox + num(), ny = oy + num();
        arc(path, x, y, Math.abs(rx), Math.abs(ry), rot, large, sweep, nx, ny); x = nx; y = ny; break;
      }
      default: i++;
    }
    prev = C;
  }
  return path.toShapes();
}

function arc(path: THREE.ShapePath, x1: number, y1: number, rx: number, ry: number, rot: number, large: number, sweep: number, x2: number, y2: number) {
  if (!rx || !ry || (x1 === x2 && y1 === y2)) { path.lineTo(x2, y2); return; }
  const phi = (rot * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy, yp = -sin * dx + cos * dy;
  const l = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (l > 1) { rx *= Math.sqrt(l); ry *= Math.sqrt(l); }
  const n = Math.max(0, rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp);
  const k = (large === sweep ? -1 : 1) * Math.sqrt(n / (rx * rx * yp * yp + ry * ry * xp * xp || 1));
  const cxp = (k * rx * yp) / ry, cyp = (-k * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const a1 = Math.atan2((yp - cyp) / ry, (xp - cxp) / rx);
  let da = Math.atan2((-yp - cyp) / ry, (-xp - cxp) / rx) - a1;
  if (sweep && da < 0) da += Math.PI * 2;
  if (!sweep && da > 0) da -= Math.PI * 2;
  const steps = Math.max(2, Math.ceil(Math.abs(da) / (Math.PI / 16)));
  for (let s = 1; s <= steps; s++) {
    const a = a1 + (da * s) / steps, ex = rx * Math.cos(a), ey = ry * Math.sin(a);
    path.lineTo(s === steps ? x2 : cx + cos * ex - sin * ey, s === steps ? y2 : cy + sin * ex + cos * ey);
  }
}

function extrude(p: MeshParams): THREE.BufferGeometry {
  const shapes = parsePath(p.path);
  if (!shapes.length) return new THREE.BoxGeometry(1, 1, Math.max(0.001, p.depth));
  const b = Math.min(p.bevel, p.depth / 2);
  const g = new THREE.ExtrudeGeometry(shapes, {
    depth: Math.max(0.0001, p.depth - b * 2), curveSegments: p.segments || 12,
    bevelEnabled: b > 0, bevelSize: b, bevelThickness: b, bevelOffset: -b, bevelSegments: 3,
  });
  g.translate(0, 0, -(Math.max(0.0001, p.depth - b * 2)) / 2);
  return toCreasedNormals(g, 0.6);
}

export function buildGeometry(p: MeshParams): THREE.BufferGeometry {
  const s = Math.max(0, Math.round(p.segments || 0));
  switch (p.mesh) {
    case 'cube': return new THREE.BoxGeometry(1, 1, 1);
    case 'sphere': return new THREE.SphereGeometry(0.5, s || 32, Math.max(2, (s || 32) >> 1) + (s ? 0 : 0));
    case 'capsule': return new THREE.CapsuleGeometry(0.5, 1, s ? Math.max(2, s >> 2) : 8, s || 24);
    case 'cylinder': return new THREE.CylinderGeometry(0.5, 0.5, 2, s || 32);
    case 'plane': return faceUp(new THREE.PlaneGeometry(10, 10, 10, 10));
    case 'quad': return new THREE.PlaneGeometry(1, 1);
    case 'cone': return new THREE.ConeGeometry(0.5, 1, s || 32);
    case 'pyramid': return flat(new THREE.ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4));
    case 'wedge': return wedge();
    case 'roundedCube': return new RoundedBoxGeometry(1, 1, 1, s || 4, Math.min(0.5, Math.max(0.001, p.radius)));
    case 'prism': return flat(new THREE.CylinderGeometry(0.5, 0.5, 1, Math.max(3, s || 6)));
    case 'hemisphere': {
      const n = s || 32;
      return mergeGeometries([new THREE.SphereGeometry(0.5, n, Math.max(2, n >> 2), 0, Math.PI * 2, 0, Math.PI / 2), new THREE.CircleGeometry(0.5, n).rotateX(Math.PI / 2)]);
    }
    case 'icosphere': return flat(new THREE.IcosahedronGeometry(0.5, s ? Math.min(6, s) : 1));
    case 'torus': { const R = 0.5 / (1 + p.thickness); return new THREE.TorusGeometry(R, R * p.thickness, Math.max(6, (s || 48) >> 2), s || 48).rotateX(Math.PI / 2); }
    case 'disc': return faceUp(new THREE.CircleGeometry(0.5, s || 48));
    case 'ring': return faceUp(new THREE.RingGeometry(0.5 * (1 - Math.min(0.99, p.thickness)), 0.5, s || 48));
    case 'lathe': return lathe(p);
    case 'extrude': return extrude(p);
    case 'tube': return tube(p);
    default: return new THREE.BoxGeometry(1, 1, 1);
  }
}

const cache = new Map<string, THREE.BufferGeometry>();

/** Built-in shapes are shared between every object that uses the same settings. */
export function getGeometry(p: MeshParams): THREE.BufferGeometry {
  const key = JSON.stringify([p.mesh, p.segments, p.radius, p.thickness, p.path, p.depth, p.bevel, p.profile, p.points, p.closed, p.smooth]);
  let g = cache.get(key);
  if (!g) {
    g = buildGeometry(p);
    g.name = p.mesh;
    (g as any).shared = true;
    if (cache.size > 400) { const k = cache.keys().next().value!; cache.delete(k); }
    cache.set(key, g);
  }
  return g;
}
