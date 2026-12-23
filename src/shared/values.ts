// Parsing and formatting of attribute values. Shared by the runtime, the editor and the
// validator, so all three agree on what a value means.

export type PropType =
  | 'number' | 'int' | 'boolean' | 'string' | 'text'
  | 'vector2' | 'vector3' | 'color' | 'enum' | 'axes'
  | 'range' | 'colorRange' | 'gradient' | 'curve' | 'vectorCurve' | 'bursts'
  | 'object' | 'asset' | 'mesh';

export type AssetKind =
  | 'material' | 'texture' | 'physicMaterial' | 'audio' | 'animation' | 'prefab' | 'model' | 'script' | 'scene' | 'file' | 'folder' | 'html';

export interface PropDef {
  name: string;
  type: PropType;
  default: any;
  label?: string;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  slider?: boolean;
  tooltip?: string;
  /** Inspector foldout this property sits under. */
  section?: string;
  /** Only shown (and only meaningful) when another property has one of these values. */
  showIf?: { prop: string; in: any[] };
  asset?: AssetKind;
  /** Extra short text for the docs. */
  note?: string;
}

export interface Rgba { r: number; g: number; b: number; a: number }
export interface Range { min: number; max: number }
export interface Key { t: number; v: number[] }
export interface GradientKey { t: number; c: Rgba }
export interface Burst { t: number; count: Range }

export interface ParseResult<T = any> { value: T; error?: string }

// ---------------------------------------------------------------- numbers

/** Short, stable text for a number: at most `digits` decimals, no trailing zeros, no "-0". */
export function fmt(n: number, digits = 4): string {
  if (!Number.isFinite(n)) return '0';
  const abs = Math.abs(n);
  if (abs !== 0 && abs < 10 ** -digits) digits = Math.min(10, Math.ceil(-Math.log10(abs)) + 2);
  const s = n.toFixed(digits);
  const t = s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
  return t === '-0' ? '0' : t;
}

const NUM = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

function toNumber(s: string): number {
  return NUM.test(s) ? Number(s) : NaN;
}

function splitNumbers(s: string): number[] {
  const parts = s.trim().split(/[\s,]+/).filter(Boolean);
  return parts.map(toNumber);
}

// ---------------------------------------------------------------- colours

// CSS colour names, packed as name:hex to keep the bundle small.
const CSS = 'aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,black:000000,blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,darkblue:00008b,darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0,forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:778899,lightslategrey:778899,lightsteelblue:b0c4de,lightyellow:ffffe0,lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000,mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,mediumvioletred:c71585,midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080,oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee,palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6,purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5,yellow:ffff00,yellowgreen:9acd32';
let cssNames: Map<string, string> | null = null;

export function parseColor(input: string): Rgba | null {
  let s = input.trim().toLowerCase();
  if (!s.startsWith('#')) {
    if (s === 'transparent' || s === 'clear') return { r: 0, g: 0, b: 0, a: 0 };
    cssNames ??= new Map(CSS.split(',').map((e) => e.split(':') as [string, string]));
    const hex = cssNames.get(s);
    if (!hex) return null;
    s = '#' + hex;
  }
  const h = s.slice(1);
  if (!/^[0-9a-f]+$/.test(h)) return null;
  let full: string;
  if (h.length === 3 || h.length === 4) full = [...h].map((c) => c + c).join('');
  else if (h.length === 6 || h.length === 8) full = h;
  else return null;
  const n = (i: number) => parseInt(full.slice(i, i + 2), 16) / 255;
  return { r: n(0), g: n(2), b: n(4), a: full.length === 8 ? n(6) : 1 };
}

export function formatColor(c: Rgba): string {
  const h = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0').toUpperCase();
  return '#' + h(c.r) + h(c.g) + h(c.b) + (c.a < 0.998 ? h(c.a) : '');
}

// ---------------------------------------------------------------- composite values

export function parseRange(s: string): Range | null {
  const m = s.split('..');
  if (m.length === 1) {
    const n = toNumber(s.trim());
    return Number.isNaN(n) ? null : { min: n, max: n };
  }
  if (m.length !== 2) return null;
  const a = toNumber(m[0].trim()), b = toNumber(m[1].trim());
  return Number.isNaN(a) || Number.isNaN(b) ? null : { min: a, max: b };
}

export function formatRange(r: Range): string {
  return r.min === r.max ? fmt(r.min) : `${fmt(r.min)}..${fmt(r.max)}`;
}

/** `"0: 1 2 3; 0.5: 4 5 6"` */
export function parseKeys(s: string): Key[] | null {
  const out: Key[] = [];
  for (const part of s.split(';')) {
    if (!part.trim()) continue;
    const i = part.indexOf(':');
    if (i < 0) return null;
    const t = toNumber(part.slice(0, i).trim());
    const v = splitNumbers(part.slice(i + 1));
    if (Number.isNaN(t) || !v.length || v.some(Number.isNaN)) return null;
    out.push({ t, v });
  }
  if (!out.length) return null;
  return out.sort((a, b) => a.t - b.t);
}

export function formatKeys(keys: Key[]): string {
  return keys.map((k) => `${fmt(k.t, 3)}: ${k.v.map((n) => fmt(n)).join(' ')}`).join('; ');
}

export function parseGradient(s: string): GradientKey[] | null {
  if (!s.includes(':')) {
    const c = parseColor(s);
    return c ? [{ t: 0, c }] : null;
  }
  const out: GradientKey[] = [];
  for (const part of s.split(';')) {
    if (!part.trim()) continue;
    const i = part.indexOf(':');
    const t = toNumber(part.slice(0, i).trim());
    const c = i < 0 ? null : parseColor(part.slice(i + 1));
    if (Number.isNaN(t) || !c) return null;
    out.push({ t, c });
  }
  return out.length ? out.sort((a, b) => a.t - b.t) : null;
}

export function formatGradient(g: GradientKey[]): string {
  return g.map((k) => `${fmt(k.t, 3)}: ${formatColor(k.c)}`).join('; ');
}

export function sampleGradient(g: GradientKey[], t: number): Rgba {
  if (!g.length) return { r: 1, g: 1, b: 1, a: 1 };
  if (t <= g[0].t) return g[0].c;
  for (let i = 1; i < g.length; i++) {
    if (t <= g[i].t) {
      const a = g[i - 1], b = g[i], k = (t - a.t) / (b.t - a.t || 1);
      const mix = (x: number, y: number) => x + (y - x) * k;
      return { r: mix(a.c.r, b.c.r), g: mix(a.c.g, b.c.g), b: mix(a.c.b, b.c.b), a: mix(a.c.a, b.c.a) };
    }
  }
  return g[g.length - 1].c;
}

/** Evaluate a keyframe track. `ease` is per track, as in the markup. */
export function sampleKeys(keys: Key[], t: number, ease: string, out: number[] = []): number[] {
  const n = keys.length;
  if (!n) return out;
  const first = keys[0], last = keys[n - 1];
  out.length = first.v.length;
  if (t <= first.t || n === 1) { for (let c = 0; c < first.v.length; c++) out[c] = first.v[c]; return out; }
  if (t >= last.t) { for (let c = 0; c < first.v.length; c++) out[c] = last.v[c] ?? 0; return out; }
  let i = 1;
  while (keys[i].t < t) i++;
  const a = keys[i - 1], b = keys[i];
  const span = b.t - a.t || 1e-6;
  const u = (t - a.t) / span;
  for (let c = 0; c < a.v.length; c++) {
    const p1 = a.v[c], p2 = b.v[c] ?? p1;
    if (ease === 'constant') out[c] = u >= 1 ? p2 : p1;
    else if (ease === 'linear') out[c] = p1 + (p2 - p1) * u;
    else {
      // Clamped-auto tangents: smooth through middle keys, flat at peaks and at the ends.
      const m1 = tangent(keys, i - 1, c) * span, m2 = tangent(keys, i, c) * span;
      const u2 = u * u, u3 = u2 * u;
      out[c] = (2 * u3 - 3 * u2 + 1) * p1 + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2 + (u3 - u2) * m2;
    }
  }
  return out;
}

function tangent(keys: Key[], i: number, c: number): number {
  const p = keys[i - 1], k = keys[i], n = keys[i + 1];
  if (!p || !n) return 0;
  const d1 = (k.v[c] - p.v[c]) / (k.t - p.t || 1e-6);
  const d2 = (n.v[c] - k.v[c]) / (n.t - k.t || 1e-6);
  if (d1 * d2 <= 0) return 0;
  const m = (n.v[c] - p.v[c]) / (n.t - p.t || 1e-6);
  const lim = 3 * Math.min(Math.abs(d1), Math.abs(d2));
  return Math.sign(m) * Math.min(Math.abs(m), lim);
}

/** `"0: 30; 1.5: 10..20"` */
export function parseBursts(s: string): Burst[] | null {
  const out: Burst[] = [];
  for (const part of s.split(';')) {
    if (!part.trim()) continue;
    const i = part.indexOf(':');
    const t = i < 0 ? 0 : toNumber(part.slice(0, i).trim());
    const count = parseRange(part.slice(i + 1).trim());
    if (Number.isNaN(t) || !count) return null;
    out.push({ t, count });
  }
  return out;
}

// ---------------------------------------------------------------- by property type

export const AXES = ['x', 'y', 'z'];

export function parseValue(def: Pick<PropDef, 'type' | 'options' | 'default' | 'min' | 'max'>, raw: string): ParseResult {
  const s = raw.trim();
  switch (def.type) {
    case 'number': {
      const n = toNumber(s);
      return Number.isNaN(n) ? { value: def.default, error: `expected a number, got "${raw}"` } : { value: n };
    }
    case 'int': {
      const n = toNumber(s);
      if (Number.isNaN(n)) return { value: def.default, error: `expected a whole number, got "${raw}"` };
      return { value: Math.round(n) };
    }
    case 'boolean': {
      const l = s.toLowerCase();
      if (l === '' || l === 'true' || l === '1' || l === 'yes' || l === 'on') return { value: true };
      if (l === 'false' || l === '0' || l === 'no' || l === 'off') return { value: false };
      return { value: def.default, error: `expected true or false, got "${raw}"` };
    }
    case 'vector2': case 'vector3': {
      const want = def.type === 'vector2' ? 2 : 3;
      const n = splitNumbers(s);
      if (n.some(Number.isNaN) || (n.length !== want && n.length !== 1)) {
        return { value: def.default, error: `expected ${want} numbers like "${want === 2 ? '1 1' : '0 1 0'}", got "${raw}"` };
      }
      return { value: n.length === 1 ? Array(want).fill(n[0]) : n };
    }
    case 'color': {
      const c = parseColor(s);
      return c ? { value: c } : { value: def.default, error: `expected a colour like #FF8800, got "${raw}"` };
    }
    case 'colorRange': {
      const m = s.split('..');
      const a = parseColor(m[0]), b = m.length > 1 ? parseColor(m[1]) : a;
      return a && b ? { value: { a, b } } : { value: def.default, error: `expected a colour or "#colour..#colour", got "${raw}"` };
    }
    case 'enum': {
      const o = def.options!.find((x) => x.value.toLowerCase() === s.toLowerCase());
      return o ? { value: o.value } : { value: def.default, error: `expected one of ${def.options!.map((x) => x.value).join(', ')}, got "${raw}"` };
    }
    case 'axes': {
      const l = s.toLowerCase();
      if (l === 'false' || l === 'none') return { value: '' };
      if (l === 'true' || l === 'all') return { value: 'x y z' };
      const parts = l.split(/[\s,]+/).filter(Boolean);
      const bad = parts.find((p) => !AXES.includes(p));
      const set = AXES.filter((a) => parts.includes(a)).join(' ');
      return bad ? { value: set, error: `expected axes like "x z", got "${raw}"` } : { value: set };
    }
    case 'range': {
      const r = parseRange(s);
      return r ? { value: r } : { value: def.default, error: `expected a number or a range like "1..3", got "${raw}"` };
    }
    case 'gradient': {
      const g = parseGradient(s);
      return g ? { value: g } : { value: def.default, error: `expected a gradient like "0: #FFFFFF; 1: #FFFFFF00", got "${raw}"` };
    }
    case 'curve': {
      if (!s.includes(':')) {
        const n = toNumber(s);
        if (!Number.isNaN(n)) return { value: [{ t: 0, v: [n] }] };
      }
      const k = parseKeys(s);
      return k && k.every((x) => x.v.length === 1) ? { value: k } : { value: def.default, error: `expected a curve like "0: 0; 0.5: 1; 1: 0", got "${raw}"` };
    }
    case 'vectorCurve': {
      const k = parseKeys(s);
      return k ? { value: k } : { value: def.default, error: `expected keyframes like "0: 0 0 0; 1: 0 2 0", got "${raw}"` };
    }
    case 'bursts': {
      const b = parseBursts(s);
      return b ? { value: b } : { value: def.default, error: `expected bursts like "0: 30", got "${raw}"` };
    }
    default:
      return { value: raw };
  }
}

export function formatValue(def: Pick<PropDef, 'type'>, v: any): string {
  switch (def.type) {
    case 'number': return fmt(v);
    case 'int': return String(Math.round(v));
    case 'boolean': return v ? 'true' : 'false';
    case 'vector2': case 'vector3': return (Array.isArray(v) ? v : [v.x, v.y, v.z].slice(0, def.type === 'vector2' ? 2 : 3)).map((n: number) => fmt(n)).join(' ');
    case 'color': return formatColor(v);
    case 'colorRange': { const a = formatColor(v.a), b = formatColor(v.b); return a === b ? a : `${a}..${b}`; }
    case 'range': return formatRange(v);
    case 'gradient': return formatGradient(v);
    case 'curve': return v.length === 1 ? fmt(v[0].v[0]) : formatKeys(v);
    case 'vectorCurve': return formatKeys(v);
    case 'bursts': return v.map((b: Burst) => `${fmt(b.t)}: ${formatRange(b.count)}`).join('; ');
    default: return v == null ? '' : String(v);
  }
}

export function sameValue(def: Pick<PropDef, 'type'>, a: any, b: any): boolean {
  return a === b || formatValue(def, a) === formatValue(def, b);
}

/** "angularDrag" → "Angular Drag", the way Unity turns a field name into a label. */
export function nicify(name: string): string {
  const s = name.replace(/^(m_|_)/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/([a-zA-Z])(\d)/g, '$1 $2').replace(/[_-]+/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
