import { useEffect, useRef, useState } from 'preact/hooks';
import { Annotation, Compartment, EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, crosshairCursor, drawSelection, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, bracketMatching, codeFolding, foldGutter, foldKeymap, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { highlightSelectionMatches, searchKeymap, search, openSearchPanel } from '@codemirror/search';
import { lintGutter, setDiagnostics } from '@codemirror/lint';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { css } from '@codemirror/lang-css';
import { json } from '@codemirror/lang-json';
import { xmlLanguage } from '@codemirror/lang-xml';
import { tags as t } from '@lezer/highlight';
import { ed } from '../../core/editor.ts';
import { extOf } from '../../core/project.ts';
import { Icon } from '../icons.tsx';
import { openMenu } from '../overlay.tsx';
import { useEd } from '../hooks.ts';
import { ASSETS, COMPONENTS, CURVE_PROPS, OBJECT_ATTRS, SETTINGS, SHAPES, STRUCTURE_TAGS, assetDef, componentDef } from '../../../shared/schema.ts';
import { formatColor, formatValue, parseColor, type PropDef } from '../../../shared/values.ts';
import { openColor } from '../fields.tsx';
import type { TextEdit } from '../../../shared/markup.ts';

const External = Annotation.define<boolean>();

const theme = EditorView.theme({
  '&': { color: '#D4D4D4', backgroundColor: '#2A2A2A', fontSize: 'var(--code, 12px)' },
  '.cm-scroller': { fontFamily: "'Roboto Mono', monospace", lineHeight: '1.5' },
  '.cm-content': { caretColor: '#fff', padding: '4px 0' }, '.cm-cursor': { borderLeftColor: '#fff' },
  '&.cm-focused': { outline: 'none' }, '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: '#264F78 !important' },
  '.cm-gutters': { backgroundColor: '#2A2A2A', color: '#6E6E6E', border: 'none', borderRight: '1px solid #383838' }, '.cm-activeLineGutter': { backgroundColor: '#333', color: '#C4C4C4' }, '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,.035)' },
  '.cm-picked': { backgroundColor: 'rgba(44,93,135,.34)' }, '.cm-foldPlaceholder': { backgroundColor: '#444', border: 'none', color: '#bbb', padding: '0 5px' }, '.cm-matchingBracket': { backgroundColor: '#3f5f45 !important', color: 'inherit !important' },
  '.cm-panels': { backgroundColor: '#3C3C3C', color: '#D2D2D2', borderColor: '#232323' }, '.cm-panel input, .cm-panel button, .cm-panel label': { font: '12px Inter' }, '.cm-textfield': { backgroundColor: '#2A2A2A', border: '1px solid #212121', borderRadius: '3px' }, '.cm-button': { backgroundImage: 'none', backgroundColor: '#585858', border: '1px solid #303030', borderRadius: '3px' },
  '.cm-tooltip': { backgroundColor: '#2F2F2F', border: '1px solid #141414', color: '#E0E0E0' }, '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: '#2C5D87', color: '#fff' }, '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: "'Roboto Mono', monospace", maxHeight: '220px' }, '.cm-completionInfo': { font: '12px/16px Inter', maxWidth: '300px' },
  '.cm-searchMatch': { backgroundColor: '#6B5A2A' }, '.cm-searchMatch-selected': { backgroundColor: '#A07C2A' }, '.cm-selectionMatch': { backgroundColor: 'rgba(120,150,180,.2)' },
  '.cm-sw': { display: 'inline-block', width: '.8em', height: '.8em', marginRight: '.35em', verticalAlign: '-0.06em', border: '1px solid #111', borderRadius: '2px', cursor: 'pointer' },
}, { dark: true });

const colours = HighlightStyle.define([
  { tag: [t.tagName, t.standard(t.tagName)], color: '#569CD6' }, { tag: t.angleBracket, color: '#808080' }, { tag: t.attributeName, color: '#9CDCFE' }, { tag: [t.attributeValue, t.string, t.special(t.string)], color: '#CE9178' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: '#6A9955' }, { tag: [t.keyword, t.operatorKeyword, t.modifier, t.definitionKeyword], color: '#569CD6' }, { tag: [t.controlKeyword, t.moduleKeyword], color: '#C586C0' }, { tag: [t.number, t.bool, t.null], color: '#B5CEA8' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#DCDCAA' }, { tag: [t.typeName, t.className, t.namespace], color: '#4EC9B0' }, { tag: [t.propertyName, t.variableName], color: '#9CDCFE' }, { tag: [t.regexp], color: '#D16969' }, { tag: t.self, color: '#569CD6' }, { tag: t.documentMeta, color: '#808080' }, { tag: t.unit, color: '#B5CEA8' }, { tag: t.invalid, color: '#F44747' },
]);

// ---------------------------------------------------------------- lines of the selected object

const setPicked = StateEffect.define<{ from: number; to: number }[]>();
const picked = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(d, tr) {
    d = d.map(tr.changes);
    for (const e of tr.effects) if (e.is(setPicked)) {
      const b = new RangeSetBuilder<Decoration>(), seen = new Set<number>(), lines: number[] = [];
      for (const r of e.value) { const a = tr.state.doc.lineAt(Math.min(r.from, tr.state.doc.length)).number, z = tr.state.doc.lineAt(Math.min(r.to, tr.state.doc.length)).number; for (let i = a; i <= z && i < a + 2000; i++) if (!seen.has(i)) { seen.add(i); lines.push(i); } }
      for (const i of lines.sort((x, y) => x - y)) { const p = tr.state.doc.line(i).from; b.add(p, p, Decoration.line({ class: 'cm-picked' })); }
      d = b.finish();
    }
    return d;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ---------------------------------------------------------------- colour swatches

class Swatch extends WidgetType {
  constructor(readonly text: string, readonly from: number, readonly hex: string) { super(); }
  override eq(o: Swatch) { return o.text === this.text && o.from === this.from; }
  toDOM(view: EditorView) {
    const s = document.createElement('span');
    s.className = 'cm-sw'; s.style.background = this.hex; s.title = 'Change this colour';
    s.onmousedown = (e) => {
      e.preventDefault();
      let len = this.text.length;
      const c = parseColor(this.hex);
      if (c) openColor(s, c, (v, m) => { const f = formatColor(v), out = this.text.startsWith('0x') ? '0x' + f.slice(1, 7).toLowerCase() : /[a-f]/.test(this.text) && !/[A-F]/.test(this.text) ? f.toLowerCase() : f, from = view.state.sliceDoc(this.from, this.from + len) ? this.from : -1; if (from < 0) return; const edit: TextEdit = { from, to: from + len, insert: out }; len = out.length; ed.project.edit(pathOf(view), [edit], { label: 'Change Color', merge: m, source: 'swatch' }); });
    };
    return s;
  }
  override ignoreEvent() { return true; }
}
const paths = new WeakMap<EditorView, string>();
const pathOf = (v: EditorView) => paths.get(v) ?? ed.project.main;
const swatches = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(v: EditorView) { this.decorations = this.build(v); }
  update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view); }
  build(v: EditorView) {
    const b = new RangeSetBuilder<Decoration>();
    for (const { from, to } of v.visibleRanges) { const s = v.state.sliceDoc(from, to), re = /(?<![\w&#])(#[0-9a-fA-F]{8}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3}|0x[0-9a-fA-F]{6})(?![\w-])/g; for (let m = re.exec(s); m; m = re.exec(s)) { const h = m[0].startsWith('0x') ? '#' + m[0].slice(2) : m[0], at = from + m.index; b.add(at, at, Decoration.widget({ widget: new Swatch(m[0], at, h), side: 0 })); } }
    return b.finish();
  }
}, { decorations: (p) => p.decorations });

// ---------------------------------------------------------------- completion for scene markup

function sceneComplete(c: CompletionContext): CompletionResult | null {
  const n = ed.native, block = n?.html?.scenes.find((s) => s.textStart <= c.pos && c.pos <= s.textEnd);
  if (!n || !block || pathOf(c.view!) !== ed.project.main) return null;
  const before = c.state.sliceDoc(block.textStart, c.pos), lt = before.lastIndexOf('<'), open = before.slice(lt);
  if (lt < 0 || open.includes('>') || open.startsWith('<!--')) return null;
  const tag = /^<([\w]*)$/.exec(open);
  if (tag) return { from: c.pos - tag[1].length, options: [...COMPONENTS.map((d) => ({ label: d.type, type: 'class', info: d.description, apply: `${d.type}/>` })), ...[...n.scripts.values()].map((s) => ({ label: s.name, type: 'class', info: s.summary || 'Script in this page', apply: `${s.name}/>` })), ...STRUCTURE_TAGS.map((l) => ({ label: l, type: 'keyword' })), ...ASSETS.map((a) => ({ label: a.tag, type: 'keyword', info: a.description }))] };
  const name = /^<(\w+)/.exec(open)?.[1] ?? '';
  const props: PropDef[] = componentDef(name)?.props ?? n.scripts.get(name)?.fields ?? assetDef(name)?.props ?? (name === 'object' ? OBJECT_ATTRS : name === 'settings' ? SETTINGS : name === 'curve' ? CURVE_PROPS : []);
  const val = /([\w]+)="([^"]*)$/.exec(open);
  if (val) {
    const p = props.find((x) => x.name === val[1]);
    if (!p) return null;
    const o = p.type === 'enum' ? p.options!.map((x) => x.value) : p.type === 'boolean' ? ['true', 'false'] : p.type === 'mesh' ? SHAPES.map((s) => s.value) : p.type === 'asset' ? n.assets().filter((a) => a.kind === p.asset).map((a) => a.name) : p.type === 'object' ? [...new Set([...n.byId.values()].map((g) => g.name))] : p.name === 'prefab' ? n.assets().filter((a) => a.kind === 'prefab').map((a) => a.name) : [];
    return o.length ? { from: c.pos - val[2].length, options: o.map((l) => ({ label: l, type: 'constant' })) } : null;
  }
  const word = /(?:^|\s)(\w*)$/.exec(open);
  if (!word || (!word[1] && !c.explicit && !/\s$/.test(open))) return null;
  const have = new Set([...open.matchAll(/(\w+)=/g)].map((m) => m[1]));
  return { from: c.pos - word[1].length, options: props.filter((p) => !have.has(p.name)).map((p) => ({ label: p.name, type: 'property', detail: p.type === 'enum' ? p.options!.map((x) => x.value).join(' | ') : formatValue(p, p.default) || p.type, info: p.tooltip, apply: (v: EditorView, _c: any, from: number, to: number) => { const s = `${p.name}=""`; v.dispatch({ changes: { from, to, insert: s }, selection: { anchor: from + s.length - 1 }, userEvent: 'input.complete' }); } })) };
}

const langOf = (path: string): Extension => {
  const e = extOf(path);
  if (e === 'html' || e === 'htm') return html({ autoCloseTags: true, matchClosingTags: false, nestedLanguages: [{ tag: 'script', attrs: (a) => a.type === 'text/ae-scene', parser: xmlLanguage.parser }] });
  return e === 'js' || e === 'mjs' ? javascript() : e === 'css' ? css() : e === 'json' || e === 'gltf' ? json() : [];
};

export let codeView: EditorView | null = null;

export function CodeWindow() {
  useEd('project', 'prefs');
  const host = useRef<HTMLDivElement>(null), view = useRef<EditorView | null>(null), [path, setPath] = useState(ed.project.main), [pos, setPos] = useState({ line: 1, col: 1 }), wrap = useRef(new Compartment()), cur = useRef(path), states = useRef(new Map<string, { sel: any; top: number }>()), typing = useRef({ key: '', at: 0 }), quiet = useRef(0);
  const text = (p: string) => ed.project.text(p);

  const open = (p: string, keep = true) => {
    const v = view.current;
    if (v && keep && ed.project.files.has(cur.current)) states.current.set(cur.current, { sel: v.state.selection.toJSON(), top: v.scrollDOM.scrollTop });
    cur.current = p; setPath(p);
    if (v) { paths.set(v, p); v.setState(make(p)); const s = states.current.get(p); if (s && keep) requestAnimationFrame(() => { v.scrollDOM.scrollTop = s.top; }); mark(false); lint(); }
  };
  const make = (p: string) => EditorState.create({
    doc: text(p),
    extensions: [
      lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), foldGutter({ openText: '\u25be', closedText: '\u25b8' }), codeFolding(), drawSelection(), EditorState.allowMultipleSelections.of(true), indentOnInput(), syntaxHighlighting(colours), bracketMatching(), closeBrackets(),
      autocompletion({ activateOnTyping: true, override: undefined, icons: false }), EditorState.languageData.of(() => [{ autocomplete: sceneComplete }]), rectangularSelection(), crosshairCursor(), highlightActiveLine(), highlightSelectionMatches(), search({ top: true }), lintGutter(), picked, swatches,
      keymap.of([{ key: 'Mod-z', run: () => { ed.undo(); return true; }, preventDefault: true }, { key: 'Mod-Shift-z', run: () => { ed.redo(); return true; }, preventDefault: true }, { key: 'Mod-y', run: () => { ed.redo(); return true; }, preventDefault: true }, ...closeBracketsKeymap, ...completionKeymap, ...searchKeymap.filter((k) => k.key !== 'Mod-Alt-g'), ...foldKeymap, ...defaultKeymap.filter((k) => !['Mod-/', 'Shift-Alt-a'].includes(k.key ?? '') || true), indentWithTab]),
      langOf(p), theme, wrap.current.of(ed.prefs.wrap ? EditorView.lineWrapping : []),
      EditorView.contentAttributes.of({ 'aria-label': 'Code', spellcheck: 'false' }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.some((x) => x.annotation(External))) {
          const e: TextEdit[] = [];
          u.changes.iterChanges((from, to, _a, _b, ins) => e.push({ from, to, insert: ins.toString() }));
          const now = performance.now(), key = now - typing.current.at < 900 && typing.current.key ? typing.current.key : 'type' + now;
          typing.current = { key, at: now };
          ed.project.edit(cur.current, e, { label: 'Typing', merge: key, source: 'code' });
        }
        if (u.selectionSet || u.docChanged) { const h = u.state.selection.main.head, l = u.state.doc.lineAt(h); setPos({ line: l.number, col: h - l.from + 1 }); }
        if (u.selectionSet && u.transactions.some((x) => x.isUserEvent('select')) && ed.prefs.follow && u.view.hasFocus) {
          const hit = ed.backend?.nodeAt(cur.current, u.state.selection.main.head);
          if (hit) { if (!ed.ids.includes(hit.node)) { quiet.current = performance.now(); ed.select(hit.node); } } else if (ed.native && cur.current === ed.project.main) { const a = ed.native.assetAt(u.state.selection.main.head); if (a) { quiet.current = performance.now(); ed.setSelection({ kind: 'asset', list: [a] }); } }
        }
      }),
    ],
  });

  /** Tints the lines of whatever is selected and, unless the person is in the code, scrolls to them. */
  const mark = (scroll = true) => {
    const v = view.current;
    if (!v) return;
    const s = ed.selection, r = s?.kind === 'nodes' ? s.ids.slice(-40).map((id) => ed.backend?.sourceOf(id)) : s?.kind === 'asset' ? s.list.map((a) => { const el = ed.native?.assetEl(a); return el ? { from: el.start, to: el.end, path: ed.project.main } : null; }) : [];
    const list = r.filter((x) => x && x.path === cur.current) as { from: number; to: number }[], last = list[list.length - 1], go = scroll && last && ed.prefs.follow && performance.now() - quiet.current > 300 && !v.hasFocus;
    v.dispatch({ effects: [setPicked.of(list), ...(go ? [EditorView.scrollIntoView(Math.min(last.from, v.state.doc.length), { y: 'start', yMargin: 60 })] : [])], annotations: External.of(true) });
  };
  const lint = () => {
    const v = view.current;
    if (!v) return;
    const len = v.state.doc.length;
    v.dispatch({ ...setDiagnostics(v.state, ed.diagnostics.filter((d) => d.severity !== 'info' && (d.path ?? ed.project.main) === cur.current && d.from <= len && !(d.from === 0 && d.to <= 1)).map((d) => ({ from: d.from, to: Math.min(len, Math.max(d.from + 1, d.to)), severity: d.severity as any, message: d.message, actions: d.fix ? [{ name: d.fix.label, apply: () => ed.project.edit(cur.current, d.fix!.edits, { label: d.fix!.label }) }] : [] }))), annotations: External.of(true) });
  };

  useEffect(() => {
    const v = (view.current = new EditorView({ parent: host.current! }));
    codeView = v; paths.set(v, cur.current); v.setState(make(cur.current)); mark(); lint();
    let off: (() => void) | null = null;
    const bind = () => { off?.(); off = ed.project.on('change', (c) => { if (c.path !== cur.current || c.source === 'code') return; v.dispatch({ changes: c.edits.map((e) => ({ from: e.from, to: e.to, insert: e.insert })), annotations: External.of(true) }); }); };
    bind();
    const offs = [
      ed.on('project', () => { if (!ed.project.files.has(cur.current) || v.state.doc.toString() !== text(cur.current)) { states.current.clear(); open(ed.project.main, false); } bind(); }),
      ed.on('selection', () => mark()), ed.on('scene', () => mark(false)), ed.on('status', lint),
      ed.on('reveal', (r) => { if (r.path !== cur.current) open(r.path); quiet.current = performance.now(); const len = v.state.doc.length, a = Math.min(r.from, len); requestAnimationFrame(() => { v.dispatch({ selection: r.focus ? { anchor: a } : undefined, effects: [EditorView.scrollIntoView(a, { y: 'start', yMargin: 70 }), ...(r.to ? [setPicked.of([{ from: a, to: Math.min(r.to, len) }])] : [])], annotations: External.of(true) }); if (r.focus) v.focus(); }); }),
      ed.on('prefs', () => { v.dispatch({ effects: wrap.current.reconfigure(ed.prefs.wrap ? EditorView.lineWrapping : []), annotations: External.of(true) }); host.current!.style.setProperty('--code', ed.prefs.codeSize + 'px'); }),
      ed.on('layout', () => v.requestMeasure()),
    ];
    host.current!.style.setProperty('--code', ed.prefs.codeSize + 'px');
    return () => { off?.(); offs.forEach((f) => f()); v.destroy(); codeView = null; };
  }, []);

  const list = [...ed.project.files.values()].filter((f) => f.text !== null).map((f) => f.path).sort((a, b) => (a === ed.project.main ? -1 : b === ed.project.main ? 1 : a.localeCompare(b))), f = ed.project.files.get(path);
  return <>
    <div class="tbar"><button aria-haspopup="menu" title="File" onClick={(e) => openMenu(list.map((p) => ({ label: p, checked: p === cur.current, run: () => open(p) })), e.currentTarget)}><Icon name={/\.html?$/.test(path) ? 'html' : 'file'} size={13} /><span class="clip" style={{ maxWidth: 200 }}>{path}{f && f.text !== f.saved ? '*' : ''}</span>{list.length > 1 && <Icon name="down" size={10} />}</button>
      {ed.native && ed.native.scripts.size > 0 && <button aria-haspopup="menu" title="Jump to a script" onClick={(e) => openMenu([...ed.native!.scripts.values()].map((s) => ({ label: s.name, icon: 'script', run: () => ed.emit('reveal', { path: s.path, from: s.from, focus: true }) })), e.currentTarget)}><Icon name="script" size={13} />Scripts<Icon name="down" size={10} /></button>}
      <span class="sp" />
      <button class={`l ${ed.prefs.follow ? 'on' : ''}`} aria-pressed={ed.prefs.follow} title="Keep the code and the selected object in step" onClick={() => ed.pref('follow', !ed.prefs.follow)}><Icon name="link" size={13} />Follow</button><button class={ed.prefs.wrap ? 'on' : ''} aria-pressed={ed.prefs.wrap} onClick={() => ed.pref('wrap', !ed.prefs.wrap)}>Wrap</button><button title="Find (Ctrl+F)" aria-label="Find" onClick={() => { const v = view.current!; v.focus(); openSearchPanel(v); }}><Icon name="search" size={13} /></button></div>
    <div class="cm" ref={host} />
    <div class="foot" style={{ height: 18 }}><span class="dim grow">Ln {pos.line}, Col {pos.col}</span><button class="dim" title="Smaller text" aria-label="Smaller text" onClick={() => ed.pref('codeSize', Math.max(8, ed.prefs.codeSize - 1))}><Icon name="minus" size={11} /></button><span class="dim">{ed.prefs.codeSize}px</span><button class="dim" title="Larger text" aria-label="Larger text" onClick={() => ed.pref('codeSize', Math.min(26, ed.prefs.codeSize + 1))}><Icon name="plus" size={11} /></button></div>
  </>;
}
