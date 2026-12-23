// Works out which line of a page's JavaScript creates each object and sets each property. A copy of
// the code with small reporting calls added runs in the paused Game view; the file itself is untouched.
import { parse } from 'acorn';
import { applyEdits, getAttr, isJsScript, isModuleScript, parseHtml, type TextEdit } from '../../shared/markup.ts';

export interface Span { from: number; to: number }
export interface Arg extends Span { /** A plain number, string or boolean, safe to replace. */ literal: boolean; fields?: Record<string, Arg>; empty?: boolean }
export interface Site extends Span {
  id: number;
  kind: 'new' | 'set' | 'call';
  path: string;
  /** Class name for `new`, method name for `call`, property for `set`. */
  name: string;
  args: Arg[];
  /** Just after the opening bracket of the arguments. */
  open: number;
  /** Source text for the thing created or changed: "ground", "this.mesh", "ground.position". */
  target: string;
  /** End of the statement, where a new line can go. */
  end: number;
  indent: string;
  /** Function the code is in, or "" at the top level. */
  fn: string;
  looped: boolean;
}

const SETTERS = new Set(['set', 'setScalar', 'setX', 'setY', 'setZ', 'setHex', 'setRGB', 'setHSL', 'setStyle', 'copy', 'rotateX', 'rotateY', 'rotateZ', 'translateX', 'translateY', 'translateZ', 'lookAt', 'setFromAxisAngle', 'setFromEuler', 'setFromSphericalCoords']);
const PROPS = new Set(['x', 'y', 'z', 'position', 'rotation', 'scale', 'color', 'emissive', 'intensity', 'visible', 'name', 'castShadow', 'receiveShadow', 'roughness', 'metalness', 'opacity', 'emissiveIntensity', 'fov', 'near', 'far', 'distance', 'angle', 'penumbra', 'decay', 'wireframe', 'transparent', 'side', 'flatShading', 'groundColor', 'background', 'fog']);
const PLAIN = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'Date', 'Promise', 'Error', 'TypeError', 'URL', 'RegExp', 'Array', 'Object', 'Image', 'Audio', 'AudioContext', 'Event', 'CustomEvent', 'Worker', 'Blob', 'FileReader', 'AbortController', 'ResizeObserver', 'MutationObserver', 'IntersectionObserver', 'Proxy', 'TextDecoder', 'TextEncoder', 'Float32Array', 'Float64Array', 'Uint8Array', 'Uint8ClampedArray', 'Uint16Array', 'Uint32Array', 'Int8Array', 'Int16Array', 'Int32Array', 'ArrayBuffer', 'DataView', 'Intl', 'Function', 'XMLHttpRequest', 'WebSocket', 'Response', 'Request', 'Headers', 'FormData', 'Path2D']);

const literal = (n: any): boolean => (n.type === 'Literal' && !n.regex) || (n.type === 'UnaryExpression' && n.operator === '-' && n.argument.type === 'Literal') || (n.type === 'TemplateLiteral' && !n.expressions.length);
/** Arithmetic on constants, such as `Math.PI / 2` or `-10 * 0.5`. Replacing it loses nothing. */
const constant = (n: any): boolean => literal(n) || (n.type === 'BinaryExpression' && constant(n.left) && constant(n.right)) || (n.type === 'UnaryExpression' && constant(n.argument)) || (n.type === 'MemberExpression' && n.object.name === 'Math' && ['PI', 'E', 'SQRT2'].includes(n.property.name));

function arg(n: any, off: number): Arg {
  const a: Arg = { from: n.start + off, to: n.end + off, literal: constant(n) };
  if (n.type === 'ObjectExpression') { a.fields = {}; a.empty = !n.properties.length; for (const p of n.properties) if (p.type === 'Property' && !p.computed && !p.shorthand) a.fields[p.key.name ?? p.key.value] = arg(p.value, off); }
  if (n.type === 'NewExpression') a.fields = { ...Object.fromEntries(n.arguments.map((x: any, i: number) => [i, arg(x, off)])) };
  return a;
}

/** Adds reporting calls to one script. `off` is where the script starts in the file. */
export function instrumentCode(src: string, off: number, path: string, module: boolean, sites: Site[]): TextEdit[] {
  let ast: any;
  try { ast = parse(src, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', allowReturnOutsideFunction: true, allowAwaitOutsideFunction: module }); } catch { return []; }
  const edits: TextEdit[] = [], ins = (at: number, s: string) => edits.push({ from: at + off, to: at + off, insert: s });
  const lines = (a: number, b: number) => '\n'.repeat(src.slice(a, b).split('\n').length - 1);
  interface Ctx { fn: string; looped: boolean; stmt: any; target: string }
  const indentAt = (at: number) => /[ \t]*/.exec(src.slice(src.lastIndexOf('\n', at - 1) + 1))![0];
  const make = (kind: Site['kind'], n: any, name: string, args: any[], open: number, target: string, c: Ctx): Site => { const s: Site = { id: sites.length, kind, path, from: n.start + off, to: n.end + off, name, args: args.map((a) => arg(a, off)), open: open + off, target, end: (c.stmt?.end ?? n.end) + off, indent: indentAt(c.stmt?.start ?? n.start), fn: c.fn, looped: c.looped }; sites.push(s); return s; };
  const text = (n: any) => src.slice(n.start, n.end);
  const simple = (n: any): boolean => n.type === 'Identifier' || n.type === 'ThisExpression' || (n.type === 'MemberExpression' && !n.computed && simple(n.object)) || (n.type === 'MemberExpression' && n.computed && n.property.type === 'Literal' && simple(n.object));

  const visit = (n: any, c: Ctx): void => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) visit(x, c); return; }
    if (typeof n.type !== 'string') return;
    if (/Statement$|Declaration$/.test(n.type) && n.type !== 'BlockStatement' && !/^(Function|Class|Export)/.test(n.type)) c = { ...c, stmt: n };
    switch (n.type) {
      case 'FunctionDeclaration': visit(n.params, { ...c, fn: n.id?.name ?? c.fn, looped: true, stmt: null }); visit(n.body, { ...c, fn: n.id?.name ?? c.fn, looped: true, stmt: null }); return;
      case 'FunctionExpression': case 'ArrowFunctionExpression': visit(n.params, c); visit(n.body, { ...c, fn: n.id?.name ?? c.target ?? c.fn, looped: true, stmt: n.body.type === 'BlockStatement' ? null : c.stmt }); return;
      case 'MethodDefinition': visit(n.value, { ...c, target: n.key.name ?? '' }); return;
      case 'ForStatement': case 'ForOfStatement': case 'ForInStatement': case 'WhileStatement': case 'DoWhileStatement': { const l = { ...c, looped: true, stmt: null }; for (const k of ['init', 'test', 'update', 'right', 'body']) visit(n[k], k === 'body' ? l : c); return; }
      case 'VariableDeclarator': visit(n.init, { ...c, target: n.id.type === 'Identifier' ? n.id.name : '' }); return;
      case 'PropertyDefinition': visit(n.value, { ...c, target: n.key.name ? `this.${n.key.name}` : '', stmt: null }); return;
      case 'Property': if (n.computed) visit(n.key, c); visit(n.value, { ...c, target: '' }); return;
      case 'NewExpression': {
        const name = n.callee.type === 'Identifier' ? n.callee.name : n.callee.type === 'MemberExpression' ? n.callee.property.name ?? '' : '';
        if (PLAIN.has(name) || !name) { visit(n.arguments, { ...c, target: '' }); return; }
        const open = src.indexOf('(', n.callee.end), s = make('new', n, name, n.arguments, open >= 0 && open < n.end ? open + 1 : n.end, c.target, c);
        ins(n.start, `__ae.n(${s.id},`); visit(n.arguments, { ...c, target: '' }); ins(n.end, ')');
        return;
      }
      case 'AssignmentExpression': {
        const l = n.left;
        if (l.type === 'MemberExpression' && !l.computed && n.operator === '=' && PROPS.has(l.property.name) && l.object.type !== 'Super') {
          const s = make('set', n, l.property.name, [n.right], n.right.start, simple(l.object) ? text(l.object) : '', c);
          ins(n.start, `__ae.w(${s.id},`); visit(l.object, { ...c, target: '' });
          edits.push({ from: l.object.end + off, to: n.right.start + off, insert: `,${JSON.stringify(l.property.name)},${lines(l.object.end, n.right.start)}` });
          visit(n.right, { ...c, target: '' }); ins(n.end, ')');
          return;
        }
        if (l.type === 'MemberExpression') visit(l.object, { ...c, target: '' });
        visit(n.right, { ...c, target: simple(l) ? text(l) : '' });
        return;
      }
      case 'CallExpression': {
        const f = n.callee;
        if (f.type === 'MemberExpression' && !f.computed && !f.optional && !n.optional && f.object.type !== 'Super') {
          const m = f.property.name, open = src.indexOf('(', f.property.end);
          if (m === 'clone' && !n.arguments.length) { const s = make('new', n, 'clone', [], open + 1, c.target, c); ins(n.start, `__ae.n(${s.id},`); visit(f.object, { ...c, target: '' }); ins(n.end, ')'); return; }
          if (SETTERS.has(m) && !(f.object.type === 'ChainExpression')) {
            const s = make('call', n, m, n.arguments, open + 1, simple(f.object) ? text(f.object) : '', c);
            ins(n.start, `__ae.c(${s.id},`); visit(f.object, { ...c, target: '' });
            edits.push({ from: f.object.end + off, to: open + 1 + off, insert: `,${JSON.stringify(m)},[${lines(f.object.end, open + 1)}` });
            visit(n.arguments, { ...c, target: '' });
            edits.push({ from: n.end - 1 + off, to: n.end + off, insert: '])' });
            return;
          }
        }
        visit(f, { ...c, target: '' }); visit(n.arguments, { ...c, target: '' });
        return;
      }
      case 'ChainExpression': case 'TemplateLiteral': case 'TaggedTemplateExpression': return;
    }
    for (const k in n) if (k !== 'type' && k !== 'start' && k !== 'end') { const v = n[k]; if (v && typeof v === 'object') visit(v, c); }
  };
  visit(ast.body, { fn: '', looped: false, stmt: null, target: '' });
  return edits;
}

/** Instruments every script written in the page. */
export function instrumentPage(text: string, path: string, sites: Site[]): string {
  const edits: TextEdit[] = [];
  for (const s of parseHtml(text).scripts) if (isJsScript(s) && !getAttr(s, 'src') && getAttr(s, 'type') !== 'text/babel' && s.textEnd - s.textStart < 600_000) edits.push(...instrumentCode(text.slice(s.textStart, s.textEnd), s.textStart, path, isModuleScript(s), sites));
  return edits.length ? applyEdits(text, edits) : text;
}

/** Keeps a site's ranges right after the file changes around (or exactly at) them. */
export function shiftSites(sites: Site[], path: string, sorted: TextEdit[]): void {
  const move = (at: number, end: boolean): number => { let d = 0; for (const e of sorted) { if (e.from > at || (e.from === at && (end ? e.to > at || !e.insert : e.to !== at || true) && !(e.to <= at && (e.to < at || !end) && e.from < at))) break; if (e.to > at) return e.from + d + e.insert.length; d += e.insert.length - (e.to - e.from); } return at + d; };
  const span = (s: Span) => { const same = sorted.find((e) => e.from === s.from && e.to === s.to && e.to > e.from); if (same) { let d = 0; for (const e of sorted) { if (e === same) break; d += e.insert.length - (e.to - e.from); } s.from += d; s.to = s.from + same.insert.length; } else { s.from = move(s.from, false); s.to = move(s.to, true); } };
  const each = (a: Arg) => { span(a); for (const f of Object.values(a.fields ?? {})) each(f); };
  for (const s of sites) if (s.path === path) { span(s); s.args.forEach(each); s.open = move(s.open, false); s.end = move(s.end, true); }
}
