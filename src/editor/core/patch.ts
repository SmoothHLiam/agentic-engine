// Turns a change made in the Scene view or Inspector into an edit of a three.js page's own code.
// It finds the number, colour or option that decides a value, and rewrites just that.
import { sortEdits, type TextEdit } from '../../shared/markup.ts';
import { fmt, parseColor } from '../../shared/values.ts';
import { Tracks, type Arg, type Site } from './instrument.ts';
import type { Ref } from '../../bridge/record.ts';

export type { Ref } from '../../bridge/record.ts';
/** The last lines that set each part of a value. "*" set all of it. */
export type Writes = Record<string, Ref> | undefined;
export interface Place { path: string; arg: Arg }

/** Edits collected for one change, applied together. */
export class Batch {
  private paths = new Map<string, { edit: TextEdit; done?: (at: number) => void }[]>();
  private of(path: string) { let l = this.paths.get(path); if (!l) this.paths.set(path, (l = [])); return l; }
  get empty(): boolean { return !this.paths.size; }
  replace(p: Place, text: string, value: Arg['value']): void {
    const l = this.of(p.path), a = p.arg, insert = a.short ? `${a.short}: ${text}` : text, same = l.find((x) => x.edit.from === a.from && x.edit.to === a.to);
    if (same) same.edit.insert = insert; else l.push({ edit: { from: a.from, to: a.to, insert } });
    a.value = value; a.constant = true; a.bind = undefined; a.fields = undefined; a.shape = undefined;
    // `{ color }` becomes `{ color: 0xff0000 }`; only the second half is the value.
    if (a.short) { delete a.short; l.push({ edit: { from: a.to, to: a.to, insert: '' }, done: (at) => { a.from = at - text.length; a.to = at; } }); }
  }
  insert(path: string, at: number, text: string, done?: (at: number) => void): void { this.of(path).push({ edit: { from: at, to: at, insert: text }, done }); }
  /** `apply` changes the file; afterwards each inserted piece learns where it ended up. */
  commit(apply: (path: string, edits: TextEdit[]) => void): void {
    for (const [path, l] of this.paths) {
      const real = l.map((x) => x.edit), order = sortEdits(real), at = new Map<TextEdit, number>();
      let d = 0;
      for (const e of order) { at.set(e, e.from + d); d += e.insert.length - (e.to - e.from); }
      apply(path, real);
      for (const x of l) x.done?.(at.get(x.edit)!);
    }
    this.paths.clear();
  }
}

// ---------------------------------------------------------------- how values are written

export const hexOf = (v: unknown): number | null => { if (typeof v === 'number') return v; if (typeof v !== 'string') return null; const m = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(v.trim()); if (m) return (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3]); const c = parseColor(v); return c ? (Math.round(c.r * 255) << 16) | (Math.round(c.g * 255) << 8) | Math.round(c.b * 255) : null; };
const hex6 = (n: number) => n.toString(16).padStart(6, '0');
/** A colour in the style the code already uses: 0xff8800 or '#ff8800'. */
export function colourText(hex: number, old = ''): string {
  const q = /^['"`]/.exec(old)?.[0], up = /[A-F]/.test(old.replace(/^0x/, '')) && !/[a-f]/.test(old.replace(/^0x/, '')), h = up ? hex6(hex).toUpperCase() : hex6(hex);
  return q ? `${q}#${h}${q}` : `0x${h}`;
}
/** An angle in radians, as a fraction of pi when it is a neat one. */
export function radians(deg: number, old = ''): string {
  const d = /^(.*\bdegToRad\()[^()]*(\))$/.exec(old);
  if (d) return d[1] + fmt(deg, 2) + d[2];
  if (Math.abs(deg) < 1e-6) return '0';
  for (const q of [1, 2, 3, 4, 6, 8, 12]) { const n = (deg / 180) * q, r = Math.round(n), a = Math.abs(r); if (a && Math.abs(n - r) < 1e-5 && a <= 24) return `${r < 0 ? '-' : ''}Math.PI${a === 1 ? '' : ` * ${a}`}${q === 1 ? '' : ` / ${q}`}`; }
  return fmt((deg * Math.PI) / 180, 4);
}
const same = (a: unknown, b: unknown): boolean => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(b)) : a === b);

export interface PropWrite {
  /** The line that last set it, if one did. */
  wrote?: Ref;
  born?: Ref;
  /** Position in the constructor's arguments, or name in its options object. */
  arg?: number;
  option?: string;
  /** What the constructor's earlier arguments are now, to fill in ones the code left out. */
  fill?: string[];
  /** "castShadow", or "color.set()" for things set by calling a method. */
  prop: string;
  colour?: boolean;
  now: any;
  value: any;
  text(old: string): string;
  /** The name of the new line's object, when that isn't the thing that was made. Empty: no line can say it. */
  via?: string;
  /** More code for a new line, with $ for the object. */
  after?: string;
}
export interface VecWrite { w: Writes; born?: Ref; /** ".position" */ member: string; now: number[]; next: number[]; text(v: number, old: string): string; value(v: number): number; scale?: boolean; /** Extra code for a new line, such as updating a light's target. */ after?: string }
export type Outcome = { ok: true; ref?: Ref; writes?: Writes } | { driven: Site } | null;

const AXES = ['x', 'y', 'z'] as const;

/** A page's code and what running it showed. */
export class Source {
  tracks = new Tracks();
  counts: Record<number, number> = {};
  perFrame = new Set<number>();
  constructor(private text: (path: string) => string) {}

  site(r?: Ref | null): Site | null { return (r && this.tracks.sites[r[0]]) || null; }
  once(s: Site): boolean { return this.counts[s.id] === 1; }
  driven(r?: Ref): Site | null { return r && this.perFrame.has(r[0]) ? this.site(r) : null; }
  read(path: string, a: Arg): string { return this.text(path).slice(a.from, a.to); }

  /** The range still holds one whole value, after everything the file has been through. */
  private sound(path: string, a: Arg): boolean {
    if (a.to <= a.from) return false;
    const t = this.text(path), before = /(\S)\s*$/.exec(t.slice(Math.max(0, a.from - 200), a.from))?.[1] ?? '', rest = t.slice(a.to, a.to + 200), after = /^\s*(\S)/.exec(rest)?.[1] ?? '';
    return /[(,=:[{]/.test(before) && (after === '' || /[),;\]}]/.test(after) || /^[ \t]*\r?\n/.test(rest) || rest.startsWith('<'));
  }

  /** Follows a value to the literal that decides it, through parameters and lists of data. */
  find(a: Arg | undefined, r: Ref, now: any, colour = false): Place | null {
    const first = this.site(r);
    if (!a || !first) return null;
    const eq = (v: any) => (colour ? hexOf(v) === hexOf(now) : same(v, now)), inner = (x: Arg): Arg => (colour && x.shape === 'new' && x.fields?.[0] && !x.fields[1] ? x.fields[0] : x);
    const levels: { s: Site; a: Arg }[] = [{ s: first, a: inner(a) }], via = [...r[2]];
    let nth = r[1];
    for (let i = 0; i < 8; i++) {
      const { s, a: cur } = levels[levels.length - 1], b = cur.bind;
      if (!b || b.root.dirty) break;
      if ('items' in b) {
        const x = b.items[nth] && b.key.reduce<Arg | undefined>((y, k) => y?.fields?.[k], b.items[nth]), y = x && inner(x);
        if (y && this.counts[s.id] <= b.items.length && y.constant && eq(y.value) && this.sound(s.path, y)) return { path: s.path, arg: y };
        break;
      }
      let k: [number, number] | undefined;
      do k = via.pop(); while (k && this.tracks.sites[k[0]].name !== b.fn);
      const up = k && this.tracks.sites[k[0]], x = up && b.key.reduce<Arg | undefined>((y, key) => y?.fields?.[key], up.args[b.param]);
      if (!k || !up || !x) break;
      nth = k[1];
      levels.push({ s: up, a: inner(x) });
    }
    for (const { s, a: x } of levels.reverse()) if (this.once(s) && !s.chained && (!x.constant || s === first || eq(x.value)) && this.sound(s.path, x)) return { path: s.path, arg: x };
    return null;
  }

  /** A line can be added after this one, naming the object it is about. */
  private canFollow(s: Site | null, target: string): s is Site { return !!s && this.once(s) && s.canInsert && !!target && !this.perFrame.has(s.id); }

  /** Adds `object.member = value` or `object.method(args)` as a line of its own, and remembers it. */
  line(b: Batch, after: Site, object: string, member: string, args: string[], values: any[], extra = ''): Ref {
    // Below the statement and its comment, or beside it when the line holds more code.
    const rest = /^[^\n]*/.exec(this.text(after.path).slice(after.end))![0], note = /^\s*(\/\/.*|<\/script.*)?$/.test(rest), at0 = after.end + (/^\s*\/\//.test(rest) ? rest.trimEnd().length : 0);
    const call = !member.endsWith('='), name = member.replace(/\s*=$/, ''), lead = note ? `\n${after.indent}` : ' ', head = `${object}.${name}${call ? '(' : ' = '}`, body = args.join(', '), text = `${lead}${head}${body}${call ? ')' : ''};${extra}`;
    const s: Site = { id: this.tracks.sites.length, kind: call ? 'call' : 'set', path: after.path, from: after.end, to: after.end, name, args: values.map((value) => ({ from: after.end, to: after.end, constant: true, value })), open: after.end, target: object, start: after.end, end: after.end, canInsert: true, indent: after.indent, fn: after.fn };
    this.tracks.sites.push(s);
    this.counts[s.id] = 1;
    b.insert(after.path, at0, text, (at) => {
      s.start = s.from = at + lead.length; s.open = s.from + head.length;
      let p = s.open;
      s.args.forEach((a, i) => { a.from = p; a.to = p + args[i].length; p = a.to + 2; });
      s.to = s.open + body.length + (call ? 1 : 0); s.end = at + text.length;
    });
    return [s.id, 0, []];
  }

  /** Writes one property. Null means the code has no single place for it. */
  prop(b: Batch, o: PropWrite): Outcome {
    const w = this.site(o.wrote), d = this.driven(o.wrote);
    if (d) return { driven: d };
    const put = (p: Place | null): Outcome => { if (!p) return null; b.replace(p, o.text(this.read(p.path, p.arg)), o.value); return { ok: true }; };
    if (w) {
      const direct = w.kind === 'set' || (o.colour && ['set', 'setHex', 'setStyle'].includes(w.name) && w.args.length === 1) || w.name === 'setClearColor';
      const done = direct ? put(this.find(w.args[0], o.wrote!, o.now, o.colour)) : null;
      if (done) return done;
      // Set by something that can't be rewritten: say the new value on the next line.
      if (o.via === '') return null;
      const object = o.colour && w.kind === 'call' && w.name !== 'setClearColor' ? w.target.replace(/\.\w+$/, '') : w.target;
      return this.canFollow(w, object) ? { ok: true, ref: this.assign(b, w, object, o) } : null;
    }
    const s = this.site(o.born);
    if (!s) return null;
    if (s.name === 'clone') { /* the constructor's arguments belong to the original */ } else if (o.option !== undefined) {
      const at = Math.max(0, s.args.findIndex((a) => a.shape === 'object')), box = s.args[at], f = o.option.split('.').reduce<Arg | undefined>((a, k) => a?.fields?.[k], box);
      const done = f ? put(this.find(f, o.born!, o.now, o.colour)) : this.once(s) && !o.option.includes('.') ? this.addOption(b, s, at, o) : null;
      if (done) return done;
    } else if (o.arg !== undefined) {
      const done = s.args[o.arg] ? put(this.find(s.args[o.arg], o.born!, o.now, o.colour)) : this.once(s) && s.args.length + (o.fill?.length ?? 0) > o.arg ? this.addArgs(b, s, o) : null;
      if (done) return done;
    }
    const target = o.via ?? s.target;
    return this.canFollow(s, target) ? { ok: true, ref: this.assign(b, s, target, o) } : null;
  }
  private assign(b: Batch, after: Site, object: string, o: PropWrite): Ref { const m = /^(.*)\.(\w+)\(\)$/.exec(o.prop), extra = o.after?.replace('$', object); return m ? this.line(b, after, `${object}.${m[1]}`, m[2], [o.text('')], [o.value], extra) : this.line(b, after, object, `${o.prop} =`, [o.text('')], [o.value], extra); }

  /** Adds `roughness: 0.3` to the options a material was made with. */
  private addOption(b: Batch, s: Site, at: number, o: PropWrite): Outcome {
    const box = s.args[at], text = o.text(''), t = this.text(s.path), key = `${o.option}: `;
    const field = (from: number): Arg => ({ from, to: from + text.length, constant: true, value: o.value });
    if (box && box.shape !== 'object') return null;
    if (!box) {
      if (t[s.open - 1] !== '(' || s.args.length > at) return null;
      const lead = '{ ', whole = `${lead}${key}${text} }`;
      b.insert(s.path, s.open, whole, (p) => { s.args[at] = { from: p, to: p + whole.length, constant: false, shape: 'object', fields: { [o.option!]: field(p + lead.length + key.length) } }; });
      return { ok: true };
    }
    const fields = Object.values(box.fields!), last = fields.sort((x, y) => x.to - y.to).pop();
    if (!last) { if (!/^\{\s*\}$/.test(t.slice(box.from, box.to))) return null; b.insert(s.path, box.from + 1, ` ${key}${text} `, (p) => { box.fields![o.option!] = field(p + 1 + key.length); }); return { ok: true }; }
    const nl = /\n([ \t]*)[^\n]*$/.exec(t.slice(box.from, last.from)), lead = nl ? `,\n${nl[1]}` : ', ';
    b.insert(s.path, last.to, `${lead}${key}${text}`, (p) => { box.fields![o.option!] = field(p + lead.length + key.length); });
    return { ok: true };
  }
  /** Fills in constructor arguments the code left out, up to the one that changed. */
  private addArgs(b: Batch, s: Site, o: PropWrite): Outcome {
    const have = s.args.length, t = this.text(s.path), list = [...o.fill!.slice(have, o.arg), o.text('')];
    if (!have && t[s.open - 1] !== '(') return null;
    const lead = have ? ', ' : '';
    b.insert(s.path, have ? s.args[have - 1].to : s.open, lead + list.join(', '), (p) => { let q = p + lead.length; list.forEach((x, i) => { s.args[have + i] = { from: q, to: q + x.length, constant: true, value: i === list.length - 1 ? o.value : undefined }; q += x.length + 2; }); });
    return { ok: true };
  }

  /** Writes a position, rotation or scale, touching only the numbers that changed. */
  vec(b: Batch, o: VecWrite): Outcome {
    const refs = AXES.map((a) => o.w?.[a] ?? o.w?.['*']), changed = [0, 1, 2].filter((i) => Math.abs(o.next[i] - o.now[i]) > 1e-6), drivers = changed.map((i) => this.driven(refs[i])), free = changed.filter((_, k) => !drivers[k]);
    if (!changed.length) return { ok: true };
    if (!free.length) return { driven: drivers[0]! };
    const val = (i: number) => o.value(o.next[i]);
    const place = (i: number): Place | null => { const r = refs[i], s = this.site(r); if (!r || !s) return null; const a = s.kind === 'set' || s.name === `set${'XYZ'[i]}` ? s.args[0] : s.name === 'set' && s.args.length >= 3 ? s.args[i] : undefined; return this.find(a, r, o.value(o.now[i])); };
    // One number for all three sides.
    const all = this.site(o.w?.['*']);
    if (o.scale && all?.name === 'setScalar' && !refs.some((r) => r !== o.w!['*']) && Math.abs(o.next[0] - o.next[1]) < 1e-6 && Math.abs(o.next[1] - o.next[2]) < 1e-6) { const p = this.find(all.args[0], o.w!['*'], o.value(o.now[0])); if (p) { b.replace(p, o.text(o.next[0], this.read(p.path, p.arg)), val(0)); return { ok: true }; } }
    const places = free.map(place), lost = free.filter((_, k) => !places[k]);
    const fill = () => free.forEach((i, k) => { const p = places[k]; if (p) b.replace(p, o.text(o.next[i], this.read(p.path, p.arg)), val(i)); });
    if (!lost.length) { fill(); return { ok: true }; }
    // No number to change: add a line after the last one that had a say.
    const used = [...new Set(refs.filter(Boolean).map((r) => this.site(r)!))], born = this.site(o.born);
    if (used.length) {
      const last = used.reduce((x, y) => (y.end > x.end ? y : x)), object = last.target;
      if (used.some((s) => s.fn !== last.fn || s.path !== last.path) || !this.canFollow(last, object)) return null;
      const writes: Writes = { ...o.w }, expr = last.name === 'lookAt' || /^(rotate|translate)/.test(last.name) ? object + o.member : object;
      if (o.w!['*'] || lost.length > 1) { const r = this.line(b, last, expr, 'set', [0, 1, 2].map((i) => o.text(o.next[i], '')), [0, 1, 2].map(val), o.after?.replace('$', object.replace(o.member, ''))); return { ok: true, writes: { '*': r } }; }
      fill();
      for (const i of lost) writes[AXES[i]] = this.line(b, last, expr, `${AXES[i]} =`, [o.text(o.next[i], '')], [val(i)]);
      return { ok: true, writes };
    }
    if (!this.canFollow(born, born?.target ?? '')) return null;
    const r = this.line(b, born, born.target + o.member, 'set', [0, 1, 2].map((i) => o.text(o.next[i], '')), [0, 1, 2].map(val), o.after?.replace('$', born.target));
    return { ok: true, writes: { '*': r } };
  }
}
