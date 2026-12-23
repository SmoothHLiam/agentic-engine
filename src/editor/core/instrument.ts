// Works out which line of a page's JavaScript creates each object and sets each property. A copy of
// the code with small reporting calls added runs in the paused Game view; the file itself is untouched.
import { parse } from 'acorn';
import { applyEdits, getAttr, isJsScript, isModuleScript, parseHtml, type TextEdit } from '../../shared/markup.ts';

export interface Span { from: number; to: number }

/** A plain name used as a value, followed back to where the value was written. */
export type Bind =
  /** Argument number `param` of the function `fn`, and the path inside it. */
  | { param: number; fn: string; key: (string | number)[]; root: { dirty: boolean } }
  /** An item of a list that is written out in the code; which one depends on how many times the line has run. */
  | { items: Arg[]; key: (string | number)[]; root: { dirty: boolean } };

export interface Arg extends Span {
  /** Plain numbers, strings and arithmetic on them: replacing it loses nothing. */
  constant: boolean;
  value?: number | string | boolean;
  /** Parts of an object or array literal, or the arguments of a nested `new`. */
  fields?: Record<string, Arg>;
  shape?: 'object' | 'array' | 'new';
  /** Written as `{ color }`, so a new value needs the name in front. */
  short?: string;
  bind?: Bind;
}

export interface Site extends Span {
  id: number;
  /** An object made, a property set, a setter called, a function of the page's own called, or something added to a parent. */
  kind: 'new' | 'set' | 'call' | 'use' | 'add';
  path: string;
  /** Class, property, method or function name. */
  name: string;
  args: Arg[];
  /** Just after the opening bracket of the arguments. */
  open: number;
  /** What the code calls the thing made or changed: "ground", "this.mesh". Empty when it has no simple name. */
  target: string;
  /** Start and end of the whole statement. */
  start: number;
  end: number;
  /** A line of its own can go after `end`. */
  canInsert: boolean;
  indent: string;
  /** Function the code is in, or "" at the top level. */
  fn: string;
  /** What this makes has no name: it is a whole statement, or all that an `add()` statement adds. */
  unnamed?: 'statement' | 'added';
  /** `a.x = b.x = 1`: changing one value would change both. */
  chained?: boolean;
}

/** What was learned about a page's code. */
export class Tracks {
  sites: Site[] = [];
  lists: { path: string; args: Arg[] }[] = [];

  /** Keeps every position right after the file changes. */
  shift(path: string, sorted: TextEdit[]): void {
    const move = (at: number, end: boolean): number => {
      let d = 0;
      for (const e of sorted) {
        if (e.from > at) break;
        const grow = e.insert.length - (e.to - e.from);
        if (e.to < at || (e.to === at && (end || e.from < e.to))) { d += grow; continue; }
        if (e.from < at) return end ? e.from + d + e.insert.length : e.from + d;
        break;
      }
      return at + d;
    };
    const span = (s: Span) => { s.from = move(s.from, false); s.to = move(s.to, true); };
    const each = (a: Arg) => { span(a); if (a.fields) for (const k in a.fields) each(a.fields[k]); };
    for (const s of this.sites) if (s.path === path) { span(s); s.open = move(s.open, false); s.start = move(s.start, false); s.end = move(s.end, false); s.args.forEach(each); }
    for (const l of this.lists) if (l.path === path) l.args.forEach(each);
  }
}

const SETTERS = new Set(['set', 'setScalar', 'setX', 'setY', 'setZ', 'setHex', 'setRGB', 'setHSL', 'setStyle', 'copy', 'rotateX', 'rotateY', 'rotateZ', 'translateX', 'translateY', 'translateZ', 'lookAt', 'setFromAxisAngle', 'setFromEuler', 'setFromSphericalCoords', 'setFromSpherical', 'setFromMatrixPosition', 'setFromUnitVectors', 'setFromRotationMatrix', 'setFromQuaternion', 'setFromVector3', 'setColorName', 'fromArray', 'setClearColor']);
const PROPS = new Set(['x', 'y', 'z', 'position', 'rotation', 'scale', 'color', 'emissive', 'specular', 'intensity', 'visible', 'name', 'castShadow', 'receiveShadow', 'renderOrder', 'frustumCulled', 'roughness', 'metalness', 'opacity', 'emissiveIntensity', 'shininess', 'clearcoat', 'clearcoatRoughness', 'transmission', 'thickness', 'ior', 'size', 'fov', 'near', 'far', 'distance', 'angle', 'penumbra', 'decay', 'density', 'wireframe', 'transparent', 'side', 'flatShading', 'depthWrite', 'fog', 'groundColor', 'background', 'toneMappingExposure', 'value']);
const PLAIN = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'Date', 'Promise', 'Error', 'TypeError', 'URL', 'URLSearchParams', 'RegExp', 'Array', 'Object', 'Image', 'Audio', 'AudioContext', 'Event', 'CustomEvent', 'KeyboardEvent', 'Worker', 'Blob', 'File', 'FileReader', 'AbortController', 'ResizeObserver', 'MutationObserver', 'IntersectionObserver', 'Proxy', 'TextDecoder', 'TextEncoder', 'Float32Array', 'Float64Array', 'Uint8Array', 'Uint8ClampedArray', 'Uint16Array', 'Uint32Array', 'Int8Array', 'Int16Array', 'Int32Array', 'ArrayBuffer', 'DataView', 'Intl', 'Function', 'XMLHttpRequest', 'WebSocket', 'Response', 'Request', 'Headers', 'FormData', 'Path2D', 'OffscreenCanvas', 'ImageData', 'DOMMatrix', 'Notification']);

/** The value of a constant expression, such as `Math.PI / 2`, or undefined. */
export function constant(n: any): number | string | boolean | undefined {
  switch (n?.type) {
    case 'Literal': return n.regex || n.bigint || n.value === null ? undefined : n.value;
    case 'TemplateLiteral': return n.expressions.length ? undefined : n.quasis[0].value.cooked;
    case 'UnaryExpression': { const v = constant(n.argument); return v === undefined ? undefined : n.operator === '-' ? -(v as number) : n.operator === '+' ? +(v as number) : n.operator === '!' ? !v : undefined; }
    case 'BinaryExpression': { const a = constant(n.left) as number, b = constant(n.right) as number; if (typeof a !== 'number' || typeof b !== 'number') return undefined; return n.operator === '+' ? a + b : n.operator === '-' ? a - b : n.operator === '*' ? a * b : n.operator === '/' ? a / b : n.operator === '%' ? a % b : n.operator === '**' ? a ** b : undefined; }
    case 'MemberExpression': return n.object.name === 'Math' && !n.computed && typeof (Math as any)[n.property.name] === 'number' ? (Math as any)[n.property.name] : undefined;
    case 'CallExpression': return n.arguments.length === 1 && n.callee.property?.name === 'degToRad' && typeof constant(n.arguments[0]) === 'number' ? ((constant(n.arguments[0]) as number) * Math.PI) / 180 : undefined;
  }
  return undefined;
}

type Name = Bind | { list: Arg[] } | null;
interface Scope { vars: Map<string, Name>; up: Scope | null }
interface Ctx { fn: string; cls: string; stmt: any; target: string; scope: Scope }

const isFn = (n: any) => n?.type === 'FunctionExpression' || n?.type === 'ArrowFunctionExpression';
/** Every node of the tree, parents first. */
function walk(n: any, f: (n: any) => void): void { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) walk(x, f); return; } if (typeof n.type !== 'string') return; f(n); for (const k in n) if (k !== 'type' && typeof n[k] === 'object') walk(n[k], f); }

/** Adds reporting calls to one script. `off` is where the script starts in the file. */
export function instrumentCode(src: string, off: number, path: string, module: boolean, t: Tracks): TextEdit[] {
  let ast: any;
  try { ast = parse(src, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', allowReturnOutsideFunction: true, allowAwaitOutsideFunction: module, allowHashBang: true }); } catch { return []; }
  const edits: TextEdit[] = [], ins = (at: number, s: string) => edits.push({ from: at + off, to: at + off, insert: s });
  const swap = (from: number, to: number, s: string) => edits.push({ from: from + off, to: to + off, insert: s + '\n'.repeat(src.slice(from, to).split('\n').length - 1) });
  const text = (n: any) => src.slice(n.start, n.end), indentAt = (at: number) => /^[ \t]*/.exec(src.slice(src.lastIndexOf('\n', at - 1) + 1))![0];
  const simple = (n: any): boolean => n.type === 'Identifier' || n.type === 'ThisExpression' || (n.type === 'MemberExpression' && !n.optional && (n.computed ? n.property.type === 'Literal' : n.property.type === 'Identifier') && simple(n.object));

  // Functions, classes and methods written in the page, whose calls are worth following.
  const local = new Set<string>();
  walk(ast.body, (n) => {
    if (n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') { if (n.id) local.add(n.id.name); } else if (n.type === 'VariableDeclarator' && (isFn(n.init) || n.init?.type === 'ClassExpression') && n.id.name) local.add(n.id.name);
    else if ((n.type === 'MethodDefinition' || (n.type === 'Property' && isFn(n.value)) || (n.type === 'PropertyDefinition' && isFn(n.value))) && !n.computed && n.kind !== 'constructor') local.add(n.key.name);
    else if (n.type === 'ImportDeclaration' && /^\./.test(n.source.value)) for (const s of n.specifiers) local.add(s.local.name);
  });

  // ---- names
  const look = (s: Scope | null, name: string): Name => { for (let x = s; x; x = x.up) if (x.vars.has(name)) return x.vars.get(name)!; return null; };
  const bindOf = (n: any, s: Scope): Bind | null => {
    if (n.type === 'Identifier') { const b = look(s, n.name); return b && 'root' in b ? b : null; }
    if (n.type === 'MemberExpression' && !n.optional && (!n.computed || n.property.type === 'Literal')) { const b = bindOf(n.object, s); return b && { ...b, key: [...b.key, n.computed ? n.property.value : n.property.name] }; }
    return null;
  };
  const listOf = (n: any, s: Scope): Arg[] | null => { if (n.type === 'ArrayExpression') return keep(n, s); if (n.type === 'Identifier') { const b = look(s, n.name); return b && 'list' in b ? b.list : null; } return null; };
  const known = new Map<any, Arg[]>();
  const keep = (n: any, s: Scope): Arg[] | null => { if (known.has(n)) return known.get(n)!; if (!n.elements.length || n.elements.length > 3000 || n.elements.some((e: any) => !e || e.type === 'SpreadElement')) return null; const l = n.elements.map((e: any) => arg(e, s)); known.set(n, l); t.lists.push({ path, args: l }); return l; };
  /** Declares the names in a parameter or variable pattern, each knowing its place inside `b`. */
  const declare = (p: any, s: Scope, b: Name): void => {
    if (!p) return;
    const at = (k: string | number): Name => (b && 'root' in b ? { ...b, key: [...b.key, k] } : null);
    switch (p.type) {
      case 'Identifier': s.vars.set(p.name, b); break;
      case 'AssignmentPattern': declare(p.left, s, b); break;
      case 'ArrayPattern': p.elements.forEach((e: any, i: number) => declare(e?.type === 'RestElement' ? e.argument : e, s, e?.type === 'RestElement' ? null : at(i))); break;
      case 'ObjectPattern': for (const q of p.properties) if (q.type === 'RestElement') declare(q.argument, s, null); else declare(q.value, s, q.computed ? null : at(q.key.name ?? q.key.value)); break;
      case 'RestElement': declare(p.argument, s, null); break;
    }
  };

  function arg(n: any, s: Scope): Arg {
    const v = constant(n), a: Arg = { from: n.start + off, to: n.end + off, constant: v !== undefined };
    if (v !== undefined) { a.value = v; return a; }
    if (n.type === 'ObjectExpression') { a.shape = 'object'; a.fields = {}; for (const p of n.properties) if (p.type === 'Property' && !p.computed && !p.method && p.kind === 'init') { const k = String(p.key.name ?? p.key.value), f = arg(p.value, s); if (p.shorthand) f.short = k; a.fields[k] = f; } } else if (n.type === 'ArrayExpression' && n.elements.length <= 64) { a.shape = 'array'; a.fields = {}; n.elements.forEach((e: any, i: number) => { if (e && e.type !== 'SpreadElement') a.fields![i] = arg(e, s); }); } else if (n.type === 'NewExpression') { a.shape = 'new'; a.fields = {}; n.arguments.forEach((e: any, i: number) => { if (e.type !== 'SpreadElement') a.fields![i] = arg(e, s); }); } else { const b = bindOf(n, s); if (b) a.bind = b; }
    return a;
  }

  // ---- places
  const make = (kind: Site['kind'], n: any, name: string, args: any[], open: number, target: string, c: Ctx): Site => {
    const st = c.stmt, spread = args.findIndex((a) => a.type === 'SpreadElement');
    // `set(...at)`: each number is an item of `at`.
    const all = kind === 'call' && spread === 0 && args.length === 1 ? bindOf(args[0].argument, c.scope) : null, parts = all && [0, 1, 2].map((i): Arg => ({ from: args[0].start + off, to: args[0].start + off, constant: false, bind: { ...all, key: [...all.key, i] } }));
    const s: Site = { id: t.sites.length, kind, path, from: n.start + off, to: n.end + off, name, args: parts ?? (spread < 0 ? args : args.slice(0, spread)).map((a) => arg(a, c.scope)), open: open + off, target, start: (st?.start ?? n.start) + off, end: (st?.end ?? n.end) + off, canInsert: !!st, indent: indentAt(st?.start ?? n.start), fn: c.fn };
    if (!target && (kind === 'new' || kind === 'use') && st?.type === 'ExpressionStatement') {
      const e = st.expression;
      if (e === n) s.unnamed = 'statement';
      else if (e.type === 'CallExpression' && !e.optional && e.arguments.length === 1 && e.arguments[0] === n && e.callee.type === 'MemberExpression' && !e.callee.computed && e.callee.property.name === 'add' && simple(e.callee.object)) s.unnamed = 'added';
    }
    t.sites.push(s);
    return s;
  };
  const last = (s: string) => s.slice(s.lastIndexOf('.') + 1);

  const body = (list: any[], c: Ctx): void => {
    for (const s of list) { const d = s.type === 'ExportNamedDeclaration' ? s.declaration : s; if (d?.type === 'VariableDeclaration' && d.kind === 'const') for (const v of d.declarations) if (v.id.type === 'Identifier' && v.init?.type === 'ArrayExpression') { const l = keep(v.init, c.scope); if (l) c.scope.vars.set(v.id.name, { list: l }); } }
    for (const s of list) visit(s, { ...c, stmt: s.type === 'VariableDeclaration' || s.type === 'ExpressionStatement' || (s.type === 'ExportNamedDeclaration' && s.declaration?.type === 'VariableDeclaration') ? s : null });
  };
  const fnBody = (f: any, name: string, c: Ctx, params: (i: number) => Name): void => {
    const scope: Scope = { vars: new Map(), up: c.scope }, n: Ctx = { ...c, fn: name || c.fn, stmt: null, target: '', scope };
    f.params.forEach((p: any, i: number) => { declare(p, scope, params(i)); if (p.type === 'AssignmentPattern') visit(p.right, n); });
    if (f.body.type === 'BlockStatement') body(f.body.body, n); else visit(f.body, n);
  };
  const named = (name: string) => (i: number): Name => (name ? { param: i, fn: name, key: [], root: { dirty: false } } : null);
  const follow = (n: any, name: string, open: number, c: Ctx, inner: () => void): void => { const k = make('use', n, name, n.arguments, open, c.target, c); ins(n.start, `__ae.q(__ae.p(${k.id}),`); inner(); ins(n.end, ')'); };

  function visit(n: any, c: Ctx): void {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) visit(x, c); return; }
    if (typeof n.type !== 'string') return;
    const plain: Ctx = c.target ? { ...c, target: '' } : c;
    switch (n.type) {
      case 'BlockStatement': case 'StaticBlock': body(n.body, { ...plain, scope: { vars: new Map(), up: c.scope } }); return;
      case 'SwitchCase': visit(n.test, plain); body(n.consequent, plain); return;
      case 'ExportNamedDeclaration': case 'ExportDefaultDeclaration': visit(n.declaration, c); return;
      case 'FunctionDeclaration': c.scope.vars.set(n.id?.name ?? '', null); fnBody(n, n.id?.name ?? '', c, named(n.id?.name ?? '')); return;
      case 'FunctionExpression': case 'ArrowFunctionExpression': { const name = n.id?.name ?? last(c.target); fnBody(n, name, c, named(name)); return; }
      case 'ClassDeclaration': case 'ClassExpression': { visit(n.superClass, plain); const cls = n.id?.name ?? last(c.target); for (const m of n.body.body) if (m.type === 'MethodDefinition') { const nm = m.kind === 'constructor' ? cls : m.key.name ?? ''; fnBody(m.value, nm, { ...c, cls }, named(nm)); } else if (m.type === 'PropertyDefinition') visit(m.value, { ...c, cls, fn: cls, stmt: null, target: m.key.name ? `this.${m.key.name}` : '' }); else visit(m, { ...plain, cls }); return; }
      case 'Property': if (n.computed) visit(n.key, plain); if (isFn(n.value) && n.key.name) fnBody(n.value, n.key.name, c, named(n.key.name)); else visit(n.value, plain); return;
      case 'VariableDeclaration': visit(n.declarations, c); return;
      case 'VariableDeclarator': {
        const b = n.init && bindOf(n.init, c.scope);
        visit(n.init, { ...c, target: n.id.type === 'Identifier' ? n.id.name : '' });
        if (!(n.id.type === 'Identifier' && c.scope.vars.has(n.id.name) && 'list' in (c.scope.vars.get(n.id.name) ?? {}))) declare(n.id, c.scope, b ?? null);
        return;
      }
      case 'ForOfStatement': { visit(n.right, { ...plain, stmt: null }); const scope: Scope = { vars: new Map(), up: c.scope }, l = listOf(n.right, c.scope), d = n.left.type === 'VariableDeclaration' ? n.left.declarations[0].id : null; if (d) declare(d, scope, l ? { items: l, key: [], root: { dirty: false } } : null); visit(n.body, { ...plain, stmt: null, scope }); return; }
      case 'ForStatement': case 'ForInStatement': { const x: Ctx = { ...plain, stmt: null, scope: { vars: new Map(), up: c.scope } }; if (n.left?.type === 'VariableDeclaration') declare(n.left.declarations[0].id, x.scope, null); for (const k of ['init', 'right', 'test', 'update', 'body']) visit(n[k], x); return; }
      case 'IfStatement': case 'WhileStatement': case 'DoWhileStatement': case 'LabeledStatement': case 'TryStatement': case 'ReturnStatement': case 'SwitchStatement': case 'ThrowStatement': { const x = { ...plain, stmt: null }; for (const k in n) if (k !== 'type' && typeof n[k] === 'object') visit(n[k], x); return; }
      case 'UpdateExpression': { const b = n.argument.type === 'Identifier' && look(c.scope, n.argument.name); if (b && 'root' in b) b.root.dirty = true; return; }
      case 'NewExpression': {
        const name = n.callee.type === 'Identifier' ? n.callee.name : n.callee.type === 'MemberExpression' ? n.callee.property.name ?? '' : '';
        if (PLAIN.has(name) || !name) { visit(n.arguments, plain); return; }
        const br = src.indexOf('(', n.callee.end), open = br >= 0 && br < n.end ? br + 1 : n.end;
        const inner = () => { const s = make('new', n, name, n.arguments, open, c.target, c); ins(n.start, `__ae.n(${s.id},`); visit(n.arguments, plain); ins(n.end, ')'); };
        if (local.has(name)) follow(n, name, open, c, inner); else inner();
        return;
      }
      case 'AssignmentExpression': {
        const l = n.left, chain = n.right.type === 'AssignmentExpression';
        if (l.type === 'Identifier') { const b = look(c.scope, l.name); if (b && 'root' in b) b.root.dirty = true; }
        if (l.type === 'MemberExpression' && !l.computed && !l.optional && n.operator === '=' && PROPS.has(l.property.name) && l.object.type !== 'Super') {
          const s = make('set', n, l.property.name, [n.right], n.right.start, simple(l.object) ? text(l.object) : '', c);
          if (chain || c.target === '=') s.chained = true;
          ins(n.start, `__ae.w(${s.id},`); visit(l.object, plain);
          swap(l.object.end, n.right.start, `,${JSON.stringify(l.property.name)},`);
          visit(n.right, chain ? { ...c, target: '=' } : plain); ins(n.end, ')');
          return;
        }
        if (l.type === 'MemberExpression' && !l.computed && !l.optional && /^[-+*/]=$/.test(n.operator) && PROPS.has(l.property.name) && simple(l.object)) {
          const s = make('set', n, l.property.name, [], n.right.start, text(l.object), c);
          ins(n.start, `__ae.a(${s.id},`);
          swap(l.object.end, n.right.start, `,${JSON.stringify(l.property.name)},${text(l)} ${n.operator[0]} (`);
          visit(n.right, plain); ins(n.end, '))');
          return;
        }
        if (l.type === 'MemberExpression') { visit(l.object, plain); if (l.computed) visit(l.property, plain); }
        visit(n.right, { ...c, target: n.operator === '=' && simple(l) ? text(l) : '' });
        return;
      }
      case 'CallExpression': {
        const f = n.callee;
        if (f.type === 'MemberExpression' && !f.computed && !f.optional && !n.optional && f.object.type !== 'Super') {
          const m = f.property.name, open = src.indexOf('(', f.property.end) + 1;
          if (m === 'clone' && !n.arguments.length) { const s = make('new', n, 'clone', [], open, c.target, c); ins(n.start, `__ae.n(${s.id},`); visit(f.object, plain); ins(n.end, ')'); return; }
          if (SETTERS.has(m)) {
            const s = make('call', n, m, n.arguments, open, simple(f.object) ? text(f.object) : '', c);
            ins(n.start, `__ae.c(${s.id},`); visit(f.object, plain);
            swap(f.object.end, open, `,${JSON.stringify(m)},[`);
            visit(n.arguments, plain);
            edits.push({ from: n.end - 1 + off, to: n.end + off, insert: '])' });
            return;
          }
          if (m === 'add' && c.stmt?.type === 'ExpressionStatement' && c.stmt.expression === n && simple(f.object)) make('add', n, 'add', n.arguments, open, text(f.object), c);
          if ((m === 'forEach' || m === 'map') && isFn(n.arguments[0])) {
            const l = listOf(f.object, c.scope);
            visit(f.object, plain);
            fnBody(n.arguments[0], '', c, (i) => (i === 0 && l ? { items: l, key: [], root: { dirty: false } } : null));
            visit(n.arguments.slice(1), plain);
            return;
          }
          if (local.has(m) && m !== 'constructor') { follow(n, m, open, c, () => { visit(f.object, plain); visit(n.arguments, plain); }); return; }
        } else if (f.type === 'Identifier' && !n.optional && local.has(f.name)) { follow(n, f.name, src.indexOf('(', f.end) + 1, c, () => visit(n.arguments, plain)); return; }
        visit(f, plain); visit(n.arguments, plain);
        return;
      }
      case 'ChainExpression': case 'TaggedTemplateExpression': case 'ImportDeclaration': return;
    }
    for (const k in n) if (k !== 'type') { const v = n[k]; if (v && typeof v === 'object') visit(v, k === 'expression' || k === 'argument' ? c : plain); }
  }
  body(ast.body, { fn: '', cls: '', stmt: null, target: '', scope: { vars: new Map(), up: null } });
  return edits;
}

/** Instruments every script written in the page. */
export function instrumentPage(text: string, path: string, t: Tracks): string {
  const edits: TextEdit[] = [];
  for (const s of parseHtml(text).scripts) if (isJsScript(s) && !getAttr(s, 'src') && getAttr(s, 'type') !== 'text/babel' && s.textEnd - s.textStart < 900_000) edits.push(...instrumentCode(text.slice(s.textStart, s.textEnd), s.textStart, path, isModuleScript(s), t));
  return edits.length ? applyEdits(text, edits) : text;
}
