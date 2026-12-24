import { getAttr, isJsScript, parseHtml, applyEdits, type TextEdit } from '../../shared/markup.ts';
import type { Project } from './project.ts';
import { RUNTIME } from './templates.ts';
import { analyzeImports } from './bundle.ts';
import { cssUrls, dataUrl, toBase64 } from './embed.ts';
import type { VFile } from '../../bridge/vfs.ts';

/** Folder this editor is served from. Its own copy of the engine is used while editing. */
export const siteBase = new URL('.', location.href).href;
/** "?v=…" of the build this is. It goes on every file asked for, so a browser never mixes in one it kept from an older build. */
export const build = new URL(import.meta.url).search;
export const BASE = 'https://project.invalid/';

const texts = new Map<string, Promise<string>>();
/** One of the editor's own files, as text. */
export const asset = (path: string): Promise<string> => { let t = texts.get(path); if (!t) { t = fetch(siteBase + path + build).then((r) => { if (!r.ok) throw new Error(`${path}: ${r.status}`); return r.text(); }); t.catch(() => texts.delete(path)); texts.set(path, t); } return t; };

const rel = (from: string, to: string): string => { const a = from.split('/').slice(0, -1), b = to.split('/'); while (a.length && b.length > 1 && a[0] === b[0]) { a.shift(); b.shift(); } return '../'.repeat(a.length) + b.join('/'); };

export interface PageOptions { mode: 'play' | 'preview'; kind: 'native' | 'live' | 'other'; muted: boolean; scene?: string; storage: Record<string, string>; live?: any }

/** JSON that can sit inside a script element, on one line. */
const inline = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/**
 * The project's page, prepared for the sandboxed Game view: the bridge goes in first, the engine is
 * pointed at this editor's copy, and the project's files are made reachable. Everything is added on
 * existing lines, so line numbers in errors still match the file.
 */
export async function buildPage(p: Project, o: PageOptions): Promise<string> {
  let text = p.mainText;
  const watch = o.kind === 'live' && o.mode === 'preview' && o.live?.instrumented ? o.live : null, code = (f: { path: string; text: string | null }, module: boolean) => (watch ? watch.instrumentedFile(f.path, f.text ?? '', module) : f.text ?? '');
  if (watch) text = watch.instrumented(text);
  const html = parseHtml(text), edits: TextEdit[] = [];
  const files: Record<string, VFile> = {}, base = p.origin.kind === 'url' && /^https?:/.test(p.origin.label) ? new URL('.', p.origin.label).href : BASE;
  for (const f of p.files.values()) if (f.path !== p.main) files[rel(p.main, f.path)] = f.bytes ? { m: f.mime, b: toBase64(f.bytes) } : { m: f.mime, t: f.text ?? '' };

  // The project's own modules. Relative imports inside them are made absolute so the import map can find them.
  const map: Record<string, string> = {};
  for (const f of p.files.values()) if (f.text !== null && /\.m?js$/.test(f.path)) map[new URL(rel(p.main, f.path), base).href] = dataUrl('text/javascript', absoluteImports(code(f, true), new URL(rel(p.main, f.path), base).href));

  for (const t of html.tags) {
    const a = t.attrs.find((x) => x.name === (t.tag === 'link' ? 'href' : 'src'));
    if (!a?.value) continue;
    const f = p.find(a.value);
    if (!f || f.path === p.main) continue;
    if (t.tag === 'script' && map[new URL(rel(p.main, f.path), base).href] && getAttr(t, 'type') === 'module') edits.push({ from: a.valueStart, to: a.valueEnd, insert: map[new URL(rel(p.main, f.path), base).href] });
    else if (t.tag === 'link' && f.text !== null) edits.push({ from: a.valueStart, to: a.valueEnd, insert: dataUrl('text/css', cssUrls(f.text, p, f.path)) });
    else edits.push({ from: a.valueStart, to: a.valueEnd, insert: dataUrl(f.mime, f.bytes ?? (t.tag === 'script' ? code(f, false) : f.text ?? '')) });
  }
  for (const s of html.scripts) if (isJsScript(s) && getAttr(s, 'type') === 'module' && s.textEnd > s.textStart && Object.keys(map).length) {
    for (const i of analyzeImports(text.slice(s.textStart, s.textEnd))) if (/^\.{0,2}\//.test(i.spec)) edits.push({ from: s.textStart + i.from, to: s.textStart + i.to, insert: JSON.stringify(new URL(i.spec, base).href) });
  }
  if (html.importMap || Object.keys(map).length) {
    let json: any = { imports: {} };
    try { if (html.importMap) json = JSON.parse(text.slice(html.importMap.textStart, html.importMap.textEnd)); } catch { /* reported by the validator */ }
    json.imports ??= {};
    if (o.kind === 'native') { for (const [k, v] of Object.entries<string>(json.imports)) if (v.startsWith(RUNTIME)) json.imports[k] = siteBase + 'runtime/1/' + v.slice(RUNTIME.length) + build; }
    for (const [k, v] of Object.entries<string>(json.imports)) if (/^\.{0,2}\//.test(v)) { const u = new URL(v, base).href; json.imports[k] = map[u] ?? u; }
    Object.assign(json.imports, map);
    if (html.importMap) edits.push({ from: html.importMap.textStart, to: html.importMap.textEnd, insert: inline(json) + '\n'.repeat(text.slice(html.importMap.textStart, html.importMap.textEnd).split('\n').length - 1) });
  }
  const at = html.head ? html.head.openEnd : html.html ? html.html.openEnd : /^\s*<!doctype[^>]*>/i.exec(text)?.[0].length ?? 0, line = text.slice(0, at).split('\n').length;
  const cfg = { mode: o.mode, kind: o.kind, files, base, storage: o.storage, muted: o.muted, scene: o.scene, line };
  const bridge = (await asset('editor/bridge.js')).trim().replace(/<\/script/gi, '<\\/script').replace(/\n/g, ' ');
  const extra = !html.importMap && Object.keys(map).length ? `<script type="importmap">${inline({ imports: map })}</script>` : '';
  edits.push({ from: at, to: at, insert: `<base href="${base}"><script>window.__AE_CFG=${inline(cfg)};${bridge}</script>${extra}` });
  return applyEdits(text, edits);
}

function absoluteImports(code: string, self: string): string {
  const e = analyzeImports(code).filter((i) => /^\.{0,2}\//.test(i.spec)).map((i) => ({ from: i.from, to: i.to, insert: JSON.stringify(new URL(i.spec, self).href) }));
  return e.length ? applyEdits(code, e) : code;
}
