// Offset-tracking parsers for the page (HTML) and the scene markup inside it, plus the small
// text edits the editor makes. Nothing here touches the DOM: it runs in the browser, in the
// exported page and in the command-line validator.

export interface MAttr {
  name: string;
  value: string;
  /** Range of the whole `name="value"`. */
  start: number;
  end: number;
  /** Range of the value without its quotes. Equal to `end` when there is no value. */
  valueStart: number;
  valueEnd: number;
  hasValue: boolean;
}

export interface MNode {
  tag: string;
  attrs: MAttr[];
  children: MNode[];
  parent: MNode | null;
  /** Offset of `<`. */
  start: number;
  /** Offset after the tag name. */
  nameEnd: number;
  /** Offset after the `>` that ends the opening tag. */
  openEnd: number;
  /** Offset of `</`, or `openEnd` when there is no closing tag. */
  closeStart: number;
  /** Offset after the element. */
  end: number;
  selfClosing: boolean;
}

export interface Diagnostic {
  from: number;
  to: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
  fix?: { label: string; edits: TextEdit[] };
}

export interface TextEdit { from: number; to: number; insert: string }

export const SCENE_TYPE = 'text/ae-scene';

const NAME_START = /[A-Za-z_]/;
const NAME = /[A-Za-z0-9_.:-]/;
const isSpace = (c: string) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';

export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|quot|amp|lt|gt|apos|nbsp);/gi, (m, e: string) => {
    const l = e.toLowerCase();
    if (l[0] === '#') return String.fromCodePoint(l[1] === 'x' ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10));
    return ({ quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: '\u00a0' } as Record<string, string>)[l] ?? m;
  });
}

export function encodeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Reads the attributes that follow a tag name. Returns the offset after `>`. */
function readAttrs(text: string, pos: number, limit: number, attrs: MAttr[], onError?: (from: number, to: number, msg: string) => void): { end: number; selfClosing: boolean; closed: boolean } {
  for (;;) {
    while (pos < limit && isSpace(text[pos])) pos++;
    if (pos >= limit) return { end: limit, selfClosing: false, closed: false };
    const c = text[pos];
    if (c === '>') return { end: pos + 1, selfClosing: false, closed: true };
    if (c === '/' && text[pos + 1] === '>') return { end: pos + 2, selfClosing: true, closed: true };
    if (c === '<') return { end: pos, selfClosing: false, closed: false };
    if (c === '/') { pos++; continue; }
    const start = pos;
    while (pos < limit && !isSpace(text[pos]) && text[pos] !== '=' && text[pos] !== '>' && text[pos] !== '/' && text[pos] !== '<') pos++;
    if (pos === start) { onError?.(pos, pos + 1, `unexpected "${text[pos]}"`); pos++; continue; }
    const name = text.slice(start, pos);
    const afterName = pos;
    let p = pos;
    while (p < limit && isSpace(text[p])) p++;
    if (text[p] !== '=') {
      attrs.push({ name, value: '', start, end: afterName, valueStart: afterName, valueEnd: afterName, hasValue: false });
      continue;
    }
    p++;
    while (p < limit && isSpace(text[p])) p++;
    const q = text[p];
    if (q === '"' || q === "'") {
      const vs = p + 1;
      let ve = text.indexOf(q, vs);
      if (ve < 0 || ve >= limit) {
        onError?.(start, Math.min(limit, vs + 20), `attribute "${name}" has no closing quote`);
        ve = limit;
      }
      attrs.push({ name, value: decodeEntities(text.slice(vs, ve)), start, end: Math.min(ve + 1, limit), valueStart: vs, valueEnd: ve, hasValue: true });
      pos = Math.min(ve + 1, limit);
    } else {
      const vs = p;
      while (p < limit && !isSpace(text[p]) && text[p] !== '>' && !(text[p] === '/' && text[p + 1] === '>')) p++;
      attrs.push({ name, value: decodeEntities(text.slice(vs, p)), start, end: p, valueStart: vs, valueEnd: p, hasValue: true });
      pos = p;
    }
  }
}

// ---------------------------------------------------------------- scene markup

export interface MarkupResult { roots: MNode[]; diagnostics: Diagnostic[] }

/** Parses scene markup in `text[from, to)`. Always returns a tree, even for broken input. */
export function parseMarkup(text: string, from = 0, to = text.length): MarkupResult {
  const roots: MNode[] = [];
  const diagnostics: Diagnostic[] = [];
  const err = (a: number, b: number, message: string, severity: Diagnostic['severity'] = 'error') => diagnostics.push({ from: a, to: Math.max(a + 1, b), severity, message });
  const stack: MNode[] = [];
  let pos = from;

  while (pos < to) {
    const lt = text.indexOf('<', pos);
    const textEnd = lt < 0 || lt >= to ? to : lt;
    const between = text.slice(pos, textEnd);
    if (between.trim()) {
      const lead = between.length - between.trimStart().length;
      err(pos + lead, pos + between.trimEnd().length, `stray text "${between.trim().slice(0, 40)}" (use <!-- --> for comments)`, 'warning');
    }
    if (lt < 0 || lt >= to) break;
    pos = lt;

    if (text.startsWith('<!--', pos)) {
      const e = text.indexOf('-->', pos + 4);
      if (e < 0 || e >= to) { err(pos, pos + 4, 'comment is never closed'); break; }
      pos = e + 3;
      continue;
    }
    if (text[pos + 1] === '!' || text[pos + 1] === '?') {
      const e = text.indexOf('>', pos);
      pos = e < 0 ? to : e + 1;
      continue;
    }

    if (text[pos + 1] === '/') {
      let p = pos + 2;
      while (p < to && NAME.test(text[p])) p++;
      const tag = text.slice(pos + 2, p);
      const gt = text.indexOf('>', p);
      const end = gt < 0 || gt >= to ? to : gt + 1;
      let i = stack.length - 1;
      while (i >= 0 && stack[i].tag !== tag) i--;
      if (i < 0) err(pos, end, `</${tag}> has no matching opening tag`);
      else {
        while (stack.length > i + 1) {
          const open = stack.pop()!;
          open.closeStart = pos; open.end = pos;
          err(open.start, open.nameEnd, `<${open.tag}> is never closed. Write <${open.tag} ... /> or add </${open.tag}>.`);
        }
        const n = stack.pop()!;
        n.closeStart = pos;
        n.end = end;
      }
      pos = end;
      continue;
    }

    if (!NAME_START.test(text[pos + 1] ?? '')) { err(pos, pos + 1, 'unexpected "<"'); pos++; continue; }

    let p = pos + 1;
    while (p < to && NAME.test(text[p])) p++;
    const parent = stack[stack.length - 1] ?? null;
    const node: MNode = { tag: text.slice(pos + 1, p), attrs: [], children: [], parent, start: pos, nameEnd: p, openEnd: p, closeStart: p, end: p, selfClosing: false };
    const r = readAttrs(text, p, to, node.attrs, err);
    if (!r.closed) err(node.start, node.nameEnd, `<${node.tag}> is missing its closing ">"`);
    node.openEnd = r.end;
    node.selfClosing = r.selfClosing;
    node.closeStart = r.end;
    node.end = r.end;
    const seen = new Set<string>();
    for (const a of node.attrs) {
      if (seen.has(a.name)) err(a.start, a.end, `"${a.name}" is set twice on the same <${node.tag}>`);
      seen.add(a.name);
    }
    (parent ? parent.children : roots).push(node);
    if (!r.selfClosing) stack.push(node);
    pos = r.end;
  }

  while (stack.length) {
    const open = stack.pop()!;
    open.closeStart = to;
    open.end = to;
    err(open.start, open.nameEnd, `<${open.tag}> is never closed. Write <${open.tag} ... /> or add </${open.tag}>.`);
  }
  return { roots, diagnostics };
}

export const getAttr = (n: MNode, name: string): string | undefined => {
  for (const a of n.attrs) if (a.name === name) return a.value;
  return undefined;
};

export function walk(n: MNode, fn: (n: MNode) => void): void {
  fn(n);
  for (const c of n.children) walk(c, fn);
}

// ---------------------------------------------------------------- the page

export interface HtmlTag extends MNode {
  /** Raw text content range, for script, style, title and textarea. */
  textStart: number;
  textEnd: number;
}

export interface HtmlDoc {
  tags: HtmlTag[];
  scripts: HtmlTag[];
  scenes: HtmlTag[];
  importMap: HtmlTag | null;
  title: HtmlTag | null;
  head: HtmlTag | null;
  body: HtmlTag | null;
  html: HtmlTag | null;
  bodyClose: number;
  headClose: number;
}

const RAW = new Set(['script', 'style', 'title', 'textarea', 'noscript', 'xmp', 'iframe']);

/** A linear scan of the page's opening tags. It doesn't build a tree; nothing here needs one. */
export function parseHtml(text: string): HtmlDoc {
  const doc: HtmlDoc = { tags: [], scripts: [], scenes: [], importMap: null, title: null, head: null, body: null, html: null, bodyClose: -1, headClose: -1 };
  const n = text.length;
  let pos = 0;
  while (pos < n) {
    const lt = text.indexOf('<', pos);
    if (lt < 0) break;
    pos = lt;
    if (text.startsWith('<!--', pos)) {
      const e = text.indexOf('-->', pos + 4);
      if (e < 0) break;
      pos = e + 3;
      continue;
    }
    if (text[pos + 1] === '/') {
      const gt = text.indexOf('>', pos);
      const name = text.slice(pos + 2, gt < 0 ? n : gt).trim().toLowerCase();
      if (name === 'body') doc.bodyClose = pos;
      if (name === 'head') doc.headClose = pos;
      pos = gt < 0 ? n : gt + 1;
      continue;
    }
    if (!NAME_START.test(text[pos + 1] ?? '')) { pos++; continue; }
    let p = pos + 1;
    while (p < n && NAME.test(text[p])) p++;
    const tag = text.slice(pos + 1, p).toLowerCase();
    const el: HtmlTag = { tag, attrs: [], children: [], parent: null, start: pos, nameEnd: p, openEnd: p, closeStart: p, end: p, selfClosing: false, textStart: p, textEnd: p };
    const r = readAttrs(text, p, n, el.attrs);
    el.openEnd = el.closeStart = el.end = el.textStart = el.textEnd = r.end;
    for (const a of el.attrs) a.name = a.name.toLowerCase();
    pos = r.end;
    if (RAW.has(tag)) {
      const re = new RegExp(`</${tag}(?=[\\s/>])`, 'ig');
      re.lastIndex = pos;
      const m = re.exec(text);
      const close = m ? m.index : n;
      const gt = m ? text.indexOf('>', close) : -1;
      el.textEnd = el.closeStart = close;
      el.end = gt < 0 ? n : gt + 1;
      pos = el.end;
    }
    doc.tags.push(el);
    if (tag === 'script') {
      doc.scripts.push(el);
      const type = (getAttr(el, 'type') ?? '').trim().toLowerCase();
      if (type === SCENE_TYPE) doc.scenes.push(el);
      if (type === 'importmap' && !doc.importMap) doc.importMap = el;
    } else if (tag === 'title') doc.title ??= el;
    else if (tag === 'head') doc.head ??= el;
    else if (tag === 'body') doc.body ??= el;
    else if (tag === 'html') doc.html ??= el;
  }
  return doc;
}

const JS_TYPES = new Set(['', 'module', 'text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript', 'text/babel']);

export const isModuleScript = (s: HtmlTag) => (getAttr(s, 'type') ?? '').trim().toLowerCase() === 'module';
export const isJsScript = (s: HtmlTag) => JS_TYPES.has((getAttr(s, 'type') ?? '').trim().toLowerCase());

// ---------------------------------------------------------------- text edits

export function applyEdits(text: string, edits: TextEdit[]): string {
  if (edits.length === 1) {
    const e = edits[0];
    return text.slice(0, e.from) + e.insert + text.slice(e.to);
  }
  const sorted = sortEdits(edits);
  let out = '', pos = 0;
  for (const e of sorted) {
    out += text.slice(pos, e.from) + e.insert;
    pos = e.to;
  }
  return out + text.slice(pos);
}

/** Ordered by position; edits at the same place keep the order they were given in. */
export function sortEdits(edits: TextEdit[]): TextEdit[] {
  return edits.map((e, i) => ({ e, i })).sort((a, b) => a.e.from - b.e.from || a.e.to - b.e.to || a.i - b.i).map((x) => x.e);
}

/** The edits that undo `edits`, expressed against the edited text. */
export function invertEdits(text: string, edits: TextEdit[]): TextEdit[] {
  let shift = 0;
  return sortEdits(edits).map((e) => {
    const from = e.from + shift;
    shift += e.insert.length - (e.to - e.from);
    return { from, to: from + e.insert.length, insert: text.slice(e.from, e.to) };
  });
}

/**
 * Where an offset ends up after the edits, or -1 if the text around it was deleted.
 * Text inserted exactly at the offset goes before it.
 */
export function mapOffset(sorted: TextEdit[], offset: number): number {
  let shift = 0;
  for (const e of sorted) {
    if (e.from > offset) break;
    if (e.to > offset && !(e.from === offset && e.to === offset)) {
      // The character at `offset` was replaced. If the replacement starts with the same
      // element it is still the same node, which only happens when from === offset.
      return -1;
    }
    shift += e.insert.length - (e.to - e.from);
  }
  return offset + shift;
}

/** The smallest single edit that turns `a` into `b`. */
export function diffText(a: string, b: string): TextEdit[] {
  if (a === b) return [];
  let i = 0;
  const m = Math.min(a.length, b.length);
  while (i < m && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  let j = 0;
  while (j < m - i && a.charCodeAt(a.length - 1 - j) === b.charCodeAt(b.length - 1 - j)) j++;
  return [{ from: i, to: a.length - j, insert: b.slice(i, b.length - j) }];
}

// ---------------------------------------------------------------- edits on nodes

const OBJECT_ORDER = ['name', 'id', 'prefab', 'tag', 'layer', 'active', 'static', 'position', 'rotation', 'scale'];

/** Sets, adds or (with `null`) removes one attribute, leaving the rest of the tag alone. */
export function setAttrEdit(text: string, node: MNode, name: string, value: string | null, order: string[] = OBJECT_ORDER): TextEdit | null {
  const a = node.attrs.find((x) => x.name === name);
  if (value === null) {
    if (!a) return null;
    let from = a.start;
    while (from > node.nameEnd && isSpace(text[from - 1])) from--;
    return { from, to: a.end, insert: '' };
  }
  const enc = encodeAttr(value);
  if (a) {
    if (a.hasValue) {
      const quoted = text[a.valueStart - 1] === '"' || text[a.valueStart - 1] === "'";
      if (!quoted) return { from: a.valueStart, to: a.valueEnd, insert: `"${enc}"` };
      const insert = text[a.valueStart - 1] === "'" ? enc.replace(/'/g, '&#39;') : enc;
      return text.slice(a.valueStart, a.valueEnd) === insert ? null : { from: a.valueStart, to: a.valueEnd, insert };
    }
    return { from: a.end, to: a.end, insert: `="${enc}"` };
  }
  // Keep attributes in a predictable order: after the last one that should come before it.
  let after = node.nameEnd;
  const rank = order.indexOf(name);
  if (rank >= 0) {
    for (const x of node.attrs) {
      const r = order.indexOf(x.name);
      if (r >= 0 && r < rank) after = x.end;
    }
  } else if (node.attrs.length) after = node.attrs[node.attrs.length - 1].end;
  return { from: after, to: after, insert: ` ${name}="${enc}"` };
}

export function lineIndent(text: string, offset: number): string {
  const ls = text.lastIndexOf('\n', offset - 1) + 1;
  let e = ls;
  while (e < text.length && (text[e] === ' ' || text[e] === '\t')) e++;
  return text.slice(ls, e);
}

/** One level of indentation, as this document writes it. */
export function indentUnit(text: string, root: MNode): string {
  let unit = '';
  const visit = (n: MNode) => {
    if (unit) return;
    for (const c of n.children) {
      const a = lineIndent(text, n.start), b = lineIndent(text, c.start);
      if (b.length > a.length && b.startsWith(a)) { unit = b.slice(a.length); return; }
      visit(c);
      if (unit) return;
    }
  };
  visit(root);
  return unit || '  ';
}

/** True when nothing but whitespace shares the first line of the node. */
function startsLine(text: string, offset: number): boolean {
  let p = offset - 1;
  while (p >= 0 && (text[p] === ' ' || text[p] === '\t')) p--;
  return p < 0 || text[p] === '\n';
}

export function reindent(markup: string, indent: string): string {
  const lines = markup.replace(/\r\n/g, '\n').split('\n');
  const rest = lines.slice(1).filter((l) => l.trim());
  const min = rest.length ? Math.min(...rest.map((l) => l.length - l.trimStart().length)) : 0;
  return lines.map((l, i) => (i === 0 ? l.trimStart() : l.trim() ? indent + l.slice(min) : '')).join('\n');
}

/** Inserts markup as a child of `parent`, before the child at `index` (or at the end). */
export function insertChildEdit(text: string, parent: MNode, index: number, markup: string, unit = '  '): TextEdit {
  const base = lineIndent(text, parent.start);
  const inner = base + unit;
  const body = reindent(markup, inner);
  if (parent.selfClosing) {
    // <object .../> becomes <object ...> child </object>
    let slash = parent.openEnd - 2;
    while (slash > parent.nameEnd && isSpace(text[slash - 1])) slash--;
    return { from: slash, to: parent.openEnd, insert: `>\n${inner}${body}\n${base}</${parent.tag}>` };
  }
  const before = parent.children[index];
  if (before) {
    if (startsLine(text, before.start)) {
      const ls = text.lastIndexOf('\n', before.start - 1) + 1;
      const at = lineIndent(text, before.start);
      return { from: ls, to: ls, insert: `${at}${reindent(markup, at)}\n` };
    }
    return { from: before.start, to: before.start, insert: body + ' ' };
  }
  const last = parent.children[parent.children.length - 1];
  if (last) {
    const at = startsLine(text, last.start) ? lineIndent(text, last.start) : inner;
    // Stay behind a comment that trails the last child on its own line.
    let end = last.end;
    const m = /^[ \t]*<!--(?:(?!-->)[^\n])*-->/.exec(text.slice(end, parent.closeStart));
    if (m) end += m[0].length;
    return { from: end, to: end, insert: `\n${at}${reindent(markup, at)}` };
  }
  // Empty element: <object></object>
  return { from: parent.openEnd, to: parent.closeStart, insert: `\n${inner}${body}\n${base}` };
}

/** Removes a node, taking its whole line with it when nothing else is on that line. */
export function removeNodeEdit(text: string, node: MNode): TextEdit {
  let from = node.start, to = node.end;
  if (startsLine(text, from)) {
    let e = to;
    while (e < text.length && (text[e] === ' ' || text[e] === '\t' || text[e] === '\r')) e++;
    if (e >= text.length || text[e] === '\n') {
      from = text.lastIndexOf('\n', from - 1) + 1;
      to = Math.min(text.length, e + 1);
    }
  } else {
    while (from > 0 && (text[from - 1] === ' ' || text[from - 1] === '\t')) from--;
  }
  return { from, to, insert: '' };
}

export const nodeText = (text: string, n: MNode) => text.slice(n.start, n.end);

/** 1-based line and column. */
export function lineCol(text: string, offset: number): { line: number; col: number } {
  let line = 1, last = -1;
  for (let i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) { line++; last = i; }
  return { line, col: offset - last };
}

export function lineOffset(text: string, line: number, col = 1): number {
  let pos = 0;
  for (let i = 1; i < line; i++) {
    const nl = text.indexOf('\n', pos);
    if (nl < 0) return text.length;
    pos = nl + 1;
  }
  return Math.min(text.length, pos + col - 1);
}

/** Escapes text so it can sit inside a <script> element. */
export function safeForScript(s: string): string {
  return s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
}
