import { parse, type Options } from 'acorn';
import { parseHtml, isJsScript, isModuleScript, getAttr } from './markup.ts';
import { evalMath } from './math.ts';
import { parseColor, nicify, type AssetKind, type PropDef } from './values.ts';

export interface ScriptField extends PropDef { header?: string; space?: boolean; from: number; to: number }
export interface ScriptInfo {
  name: string;
  path: string;
  /** Range of the class in the file. */
  from: number;
  to: number;
  /** Range of the <script> body, or the whole file. */
  bodyFrom: number;
  bodyTo: number;
  fields: ScriptField[];
  methods: { name: string; from: number; to: number }[];
  registered: boolean;
  summary: string;
}
export interface ScriptError { path: string; at: number; message: string }

const OPTS: Options = { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true };

const TYPE_TO_ASSET: Record<string, AssetKind> = { prefab: 'prefab', audioclip: 'audio', audio: 'audio', material: 'material', texture: 'texture', sprite: 'texture', animationclip: 'animation', model: 'model' };

const cache = new Map<string, { scripts: Omit<ScriptInfo, 'path' | 'bodyFrom' | 'bodyTo'>[]; error: { at: number; message: string } | null }>();

/** Reads the classes in a script and the fields that belong in the Inspector. Never runs the code. */
export function analyzeSource(src: string): { scripts: Omit<ScriptInfo, 'path' | 'bodyFrom' | 'bodyTo'>[]; error: { at: number; message: string } | null } {
  const hit = cache.get(src);
  if (hit) return hit;
  const comments: { type: string; value: string; start: number; end: number }[] = [];
  let out: ReturnType<typeof analyzeSource>;
  try {
    const ast: any = parse(src, { ...OPTS, onComment: comments as any });
    const classes: any[] = [], registered = new Set<string>();
    const visit = (n: any, parentCall: any) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { for (const x of n) visit(x, parentCall); return; }
      if (n.type === 'ClassDeclaration' || n.type === 'ClassExpression') { if (n.id && n.superClass) { classes.push(n); if (parentCall) registered.add(n.id.name); } return; }
      if (n.type === 'CallExpression' && calleeName(n.callee) === 'register') { for (const a of n.arguments) { if (a.type === 'Identifier') registered.add(a.name); visit(a, n); } return; }
      for (const k in n) if (k !== 'type' && k !== 'start' && k !== 'end') { const v = n[k]; if (v && typeof v === 'object') visit(v, null); }
    };
    visit(ast.body, null);
    const bases = new Map(classes.map((c) => [c.id.name, calleeName(c.superClass)]));
    const isBehaviour = (name: string, depth = 0): boolean => { const b = bases.get(name); return !!b && depth < 10 && (/^(Behaviou?r|MonoBehaviou?r)$/.test(b) || isBehaviour(b, depth + 1)); };
    const scripts = classes.filter((c) => isBehaviour(c.id.name)).map((c) => {
      const own = fieldsOf(c, src, comments), base = classes.find((x) => x.id.name === bases.get(c.id.name));
      const fields = base ? [...fieldsOf(base, src, comments).filter((f) => !own.some((o) => o.name === f.name)), ...own] : own;
      const methods = c.body.body.filter((m: any) => m.type === 'MethodDefinition' && m.key.type === 'Identifier').map((m: any) => ({ name: m.key.name, from: m.key.start, to: m.key.end }));
      return { name: c.id.name, from: c.start, to: c.end, fields, methods, registered: registered.has(c.id.name), summary: docBefore(c.start, src, comments) };
    });
    out = { scripts, error: null };
  } catch (e: any) { out = { scripts: [], error: { at: e.pos ?? 0, message: String(e.message).replace(/\s*\(\d+:\d+\)$/, '') } }; }
  if (cache.size > 300) cache.clear();
  cache.set(src, out);
  return out;
}

const calleeName = (n: any): string => (n?.type === 'Identifier' ? n.name : n?.type === 'MemberExpression' ? n.property?.name ?? '' : '');

function docBefore(at: number, src: string, comments: { value: string; start: number; end: number; type: string }[]): string {
  const c = comments.filter((x) => x.end <= at && x.type === 'Block' && x.value.startsWith('*') && /^[\s\w(.]*$/.test(src.slice(x.end, at))).pop();
  return c ? c.value.replace(/^\*+/, '').replace(/\n\s*\*/g, ' ').trim() : '';
}

function fieldsOf(cls: any, src: string, comments: { value: string; start: number; end: number }[]): ScriptField[] {
  const out: ScriptField[] = [];
  let prevEnd = cls.body.start;
  for (const m of cls.body.body) {
    const from = prevEnd;
    prevEnd = m.end;
    if (m.type !== 'PropertyDefinition' || m.static || m.computed || m.key.type !== 'Identifier' || m.key.name.startsWith('_')) continue;
    const name = m.key.name;
    // Attributes in Unity's syntax, in comments above the field or at the end of its line.
    const lineEnd = src.indexOf('\n', m.end) < 0 ? src.length : src.indexOf('\n', m.end);
    const notes = comments.filter((c) => (c.start >= from && c.end <= m.start && !(from !== cls.body.start && !src.slice(from, c.start).includes('\n'))) || (c.start >= m.end && c.end <= lineEnd));
    const text = notes.map((c) => c.value.replace(/^\*/, '')).join('\n');
    const attr = (re: RegExp) => re.exec(text);
    if (attr(/\[\s*HideInInspector\s*\]/i)) continue;
    const type = attr(/@type\s*\{\s*\??([\w.]+)/)?.[1] ?? attr(/\[\s*Type\(\s*["']?(\w+)/i)?.[1] ?? '';
    const p = typeOf(name, m.value, src, type);
    if (!p) continue;
    const f: ScriptField = { ...p, name, from: m.start, to: m.end };
    const range = attr(/\[\s*Range\(\s*([-\d.]+)f?\s*,\s*([-\d.]+)f?\s*\)/i) ?? attr(/@range\s+([-\d.]+)\s+([-\d.]+)/);
    if (range) { f.min = Number(range[1]); f.max = Number(range[2]); f.slider = true; }
    const min = attr(/\[\s*Min\(\s*([-\d.]+)/i);
    if (min) f.min = Number(min[1]);
    /** The text in `[Tooltip("…")]`, which may hold the other kinds of quote. */
    const said = (name: string) => attr(new RegExp(`\\[\\s*${name}\\(\\s*(["'\`])((?:\\\\.|(?!\\1)[^\\n])*)`, 'i'))?.[2].replace(/\\(.)/g, '$1');
    f.tooltip = said('Tooltip') ?? text.replace(/\[[^\]]*\]/g, '').replace(/@type\s*\{[^}]*\}/g, '').replace(/^\s*\*+/gm, '').trim().split('\n')[0]?.trim() ?? '';
    const header = said('Header');
    if (header) f.header = header;
    if (attr(/\[\s*Space\b/i)) f.space = true;
    if (attr(/\[\s*(Multiline|TextArea)/i)) f.type = 'text';
    const en = attr(/@enum\s+(.+)/) ?? attr(/\[\s*Enum\(([^)]*)\)/i);
    if (en) { f.type = 'enum'; f.options = en[1].split(/[\s,|]+/).map((s) => s.replace(/["'`]/g, '')).filter(Boolean).map((v) => ({ value: v, label: nicify(v) })); }
    out.push(f);
  }
  return out;
}

function typeOf(name: string, v: any, src: string, hint: string): Pick<PropDef, 'type' | 'default' | 'asset'> | null {
  const h = hint.toLowerCase();
  if (TYPE_TO_ASSET[h]) return { type: 'asset', asset: TYPE_TO_ASSET[h], default: '' };
  if (!v || (v.type === 'Literal' && v.value === null) || (v.type === 'Identifier' && v.name === 'undefined')) {
    if (h === 'number') return { type: 'number', default: 0 };
    if (h === 'string') return { type: 'string', default: '' };
    if (h === 'boolean') return { type: 'boolean', default: false };
    if (!v && !h) return null;
    const guess = /prefab/i.test(name) ? 'prefab' : /clip|sound|sfx|audio/i.test(name) ? 'audio' : /material/i.test(name) ? 'material' : /texture|sprite/i.test(name) ? 'texture' : null;
    return guess && !h ? { type: 'asset', asset: guess, default: '' } : { type: 'object', default: '' };
  }
  if (v.type === 'Literal') {
    if (typeof v.value === 'number') return { type: 'number', default: v.value };
    if (typeof v.value === 'boolean') return { type: 'boolean', default: v.value };
    if (typeof v.value === 'string') { const c = v.value.startsWith('#') && parseColor(v.value); return c ? { type: 'color', default: c } : { type: 'string', default: v.value }; }
    return null;
  }
  const num = (n: any): number => (n?.type === 'Literal' && typeof n.value === 'number' ? n.value : n?.type === 'UnaryExpression' && n.operator === '-' && n.argument.type === 'Literal' ? -n.argument.value : NaN);
  if (v.type === 'UnaryExpression' && !Number.isNaN(num(v))) return { type: 'number', default: num(v) };
  if (v.type === 'BinaryExpression') { const s = src.slice(v.start, v.end); const n = evalMath(s); return n === null ? null : { type: 'number', default: n }; }
  if (v.type === 'NewExpression') {
    const c = calleeName(v.callee), a = v.arguments;
    if (c === 'Vector3') { const n = [0, 1, 2].map((i) => (a[i] ? num(a[i]) : 0)); return n.some(Number.isNaN) ? null : { type: 'vector3', default: n }; }
    if (c === 'Vector2') { const n = [0, 1].map((i) => (a[i] ? num(a[i]) : 0)); return n.some(Number.isNaN) ? null : { type: 'vector2', default: n }; }
    if (c === 'Color') {
      if (!a.length) return { type: 'color', default: { r: 1, g: 1, b: 1, a: 1 } };
      if (a[0].type === 'Literal') { const col = typeof a[0].value === 'number' ? parseColor('#' + a[0].value.toString(16).padStart(6, '0')) : parseColor(String(a[0].value)); return col && { type: 'color', default: col }; }
    }
    return null;
  }
  if (v.type === 'ArrayExpression') {
    if (v.elements.every((e: any) => e?.type === 'Literal' || !Number.isNaN(num(e)))) return { type: 'string', default: v.elements.map((e: any) => (e.type === 'Literal' ? e.value : num(e))).join(', ') };
    return null;
  }
  return null;
}

/** Every Behaviour class in the page and in the project's .js files. */
export function indexScripts(files: Iterable<{ path: string; text: string | null }>, main: string): { scripts: Map<string, ScriptInfo>; errors: ScriptError[] } {
  const scripts = new Map<string, ScriptInfo>(), errors: ScriptError[] = [];
  const add = (path: string, src: string, off: number) => {
    const r = analyzeSource(src);
    if (r.error) errors.push({ path, at: off + r.error.at, message: r.error.message });
    for (const s of r.scripts) if (!scripts.has(s.name)) scripts.set(s.name, { ...s, path, from: s.from + off, to: s.to + off, bodyFrom: off, bodyTo: off + src.length, fields: s.fields.map((f) => ({ ...f, from: f.from + off, to: f.to + off })), methods: s.methods.map((m) => ({ ...m, from: m.from + off, to: m.to + off })) });
  };
  for (const f of files) {
    if (f.text === null) continue;
    if (f.path === main) for (const s of parseHtml(f.text).scripts) { if (isJsScript(s) && !getAttr(s, 'src') && (isModuleScript(s) || s.textEnd - s.textStart < 400_000)) { if (isModuleScript(s) || /\bBehaviou?r\b/.test(f.text.slice(s.textStart, s.textEnd))) add(f.path, f.text.slice(s.textStart, s.textEnd), s.textStart); } }
    else if (/\.m?js$/.test(f.path) && f.text.length < 400_000 && /\bBehaviou?r\b/.test(f.text)) add(f.path, f.text, 0);
  }
  return { scripts, errors };
}
