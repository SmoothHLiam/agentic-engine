import { parse } from 'acorn';
import { applyEdits, type TextEdit } from '../../shared/markup.ts';

export interface ImportRef { spec: string; /** Range of the quoted text. */ from: number; to: number; dynamic: boolean }

const OPTS = { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: true } as const;
const parseModule = (code: string): any => parse(code, OPTS);

function walkAst(n: any, fn: (n: any) => void): void { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) walkAst(x, fn); return; } if (typeof n.type === 'string') fn(n); for (const k in n) if (k !== 'type' && k !== 'start' && k !== 'end') { const v = n[k]; if (v && typeof v === 'object') walkAst(v, fn); } }

/** Every import in a module. Falls back to a pattern when the code doesn't parse. */
export function analyzeImports(code: string): ImportRef[] {
  const out: ImportRef[] = [];
  try {
    const ast = parseModule(code);
    for (const n of ast.body) if (n.source) out.push({ spec: n.source.value, from: n.source.start, to: n.source.end, dynamic: false });
    if (/\bimport\s*\(/.test(code)) walkAst(ast, (n) => { if (n.type === 'ImportExpression' && n.source.type === 'Literal') out.push({ spec: n.source.value, from: n.source.start, to: n.source.end, dynamic: true }); });
  } catch {
    const re = /(?:from|import)\s*(['"])([^'"]+)\1/g;
    for (let m = re.exec(code); m; m = re.exec(code)) out.push({ spec: m[2], from: m.index + m[0].length - m[2].length - 2, to: m.index + m[0].length, dynamic: false });
  }
  return out;
}

/** Rewrites one ES module as a function body that reads imports with R(url) and adds exports to E. */
function toFunction(code: string, resolve: (spec: string) => string, url: string): string {
  const ast = parseModule(code), edits: TextEdit[] = [], getters: string[] = [], head: string[] = [];
  let n = 0;
  const exp = (name: string, value: string) => getters.push(`${JSON.stringify(name)}:()=>${value}`), key = (x: any) => (x.type === 'Literal' ? x.value : x.name), prop = (o: string, k: string) => `${o}[${JSON.stringify(k)}]`;
  for (const s of ast.body) {
    const blank = (from = s.start, to = s.end, insert = '') => edits.push({ from, to, insert });
    if (s.type === 'ImportDeclaration') {
      const v = `$i${n++}`;
      head.push(`const ${v}=R(${resolve(s.source.value)});`);
      for (const x of s.specifiers) {
        const from = x.type === 'ImportNamespaceSpecifier' ? v : x.type === 'ImportDefaultSpecifier' ? prop(v, 'default') : prop(v, key(x.imported));
        head.push(`const ${x.local.name}=${from};`);
      }
      blank();
    } else if (s.type === 'ExportNamedDeclaration') {
      if (s.source) { const v = `$i${n++}`; head.push(`const ${v}=R(${resolve(s.source.value)});`); for (const x of s.specifiers) exp(key(x.exported), prop(v, key(x.local))); blank(); } else if (s.declaration) {
        blank(s.start, s.declaration.start);
        const names = (p: any): string[] => (!p ? [] : p.type === 'Identifier' ? [p.name] : p.type === 'ObjectPattern' ? p.properties.flatMap((q: any) => names(q.value ?? q.argument)) : p.type === 'ArrayPattern' ? p.elements.flatMap(names) : p.type === 'AssignmentPattern' ? names(p.left) : p.type === 'RestElement' ? names(p.argument) : []);
        for (const name of s.declaration.id ? [s.declaration.id.name] : s.declaration.declarations.flatMap((d: any) => names(d.id))) exp(name, name);
      } else { for (const x of s.specifiers) exp(key(x.exported), key(x.local)); blank(); }
    } else if (s.type === 'ExportDefaultDeclaration') {
      const d = s.declaration;
      if ((d.type === 'ClassDeclaration' || d.type === 'FunctionDeclaration') && d.id) { blank(s.start, d.start); exp('default', d.id.name); } else { blank(s.start, d.start, 'const $default='); if (/Declaration$/.test(d.type)) blank(d.end, d.end, ';'); exp('default', '$default'); }
    } else if (s.type === 'ExportAllDeclaration') { const v = `$i${n++}`; head.push(`const ${v}=R(${resolve(s.source.value)});`); if (s.exported) exp(key(s.exported), v); else head.push(`X(E,${v});`); blank(); }
  }
  if (/\bimport\b\s*(\.|\()/.test(code)) walkAst(ast, (x) => {
    if (x.type === 'MetaProperty' && x.meta?.name === 'import') edits.push({ from: x.start, to: x.end, insert: `({url:${JSON.stringify(url)}})` });
    if (x.type === 'ImportExpression' && x.source.type === 'Literal') edits.push({ from: x.start, to: x.end, insert: `Promise.resolve().then(()=>R(${resolve(x.source.value)}))` });
  });
  return `${head.join('')}G(E,{${getters.join(',')}});\n${applyEdits(code, edits)}`;
}

export interface BundleInput { code: string; url: string }
export interface BundleOptions {
  /** Specifier and importing module → absolute URL. Return null for names in `globals`. */
  resolve(spec: string, from: string): string | null;
  load(url: string): Promise<string>;
  /** Modules that already exist as a global, such as `three` in a standalone page. */
  globals?: Record<string, string>;
}

/**
 * Packs module scripts and everything they import into one script with no imports left, so a page
 * works from a double-click, offline, and inside strict sandboxes. Each entry keeps its order.
 */
export async function bundleModules(entries: BundleInput[], o: BundleOptions): Promise<string> {
  const ids = new Map<string, number>(), code = new Map<string, string>(), deps = new Map<string, string[]>(), order: string[] = [];
  const idOf = (u: string) => { let i = ids.get(u); if (i === undefined) ids.set(u, (i = ids.size)); return i; };
  const refer = (from: string) => (spec: string) => { if (o.globals?.[spec]) return JSON.stringify('g:' + spec); const u = o.resolve(spec, from); if (!u) throw new Error(`Couldn't find "${spec}"`); return String(idOf(u)); };
  const visit = async (url: string, src: string): Promise<void> => {
    code.set(url, src);
    const list = analyzeImports(src).filter((i) => !o.globals?.[i.spec]).map((i) => { const u = o.resolve(i.spec, url); if (!u) throw new Error(`Couldn't find "${i.spec}"`); return u; });
    deps.set(url, list);
    await Promise.all(list.map(async (u) => { if (code.has(u)) return; code.set(u, ''); await visit(u, await o.load(u)); }));
  };
  for (const e of entries) { idOf(e.url); await visit(e.url, e.code); }
  const seen = new Set<string>(), put = (u: string) => { if (seen.has(u)) return; seen.add(u); for (const d of deps.get(u) ?? []) put(d); order.push(u); };
  for (const e of entries) put(e.url);
  const globals = Object.entries(o.globals ?? {}).map(([k, v]) => `${JSON.stringify('g:' + k)}:${v}`).join(',');
  const parts = order.map((u) => `await (async(E)=>{${toFunction(code.get(u)!, refer(u), u)}\n})(M[${idOf(u)}]={});`);
  return `const M={${globals}},R=(k)=>M[k],G=(E,g)=>{for(const k in g)Object.defineProperty(E,k,{get:g[k],enumerable:true,configurable:true})},X=(E,s)=>{for(const k in s)if(k!=='default'&&!(k in E))Object.defineProperty(E,k,{get:()=>s[k],enumerable:true,configurable:true})};\n${parts.join('\n')}`;
}
