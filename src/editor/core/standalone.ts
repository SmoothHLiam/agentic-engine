// Packs a page, the engine or three.js, and every file it uses into one HTML file.
import { applyEdits, getAttr, isJsScript, isModuleScript, parseHtml, type TextEdit } from '../../shared/markup.ts';
import { RUNTIME, THREE_VERSION } from '../../shared/imports.ts';
import { bundleModules, type BundleInput } from './bundle.ts';
import { cssUrls, dataUrl, toBase64 } from './embed.ts';
import type { FileEntry, Project } from './project.ts';

export interface Sources {
  /** One of the engine's own built files, such as "runtime/1/standalone.js". */
  asset(path: string): Promise<string>;
  /** A file from the web. */
  fetchText(url: string): Promise<string>;
}

/** One file that needs nothing else: no network, no folder. `text` is the page as it should be shipped. */
export async function standalone(p: Project, text: string, { asset, fetchText }: Sources): Promise<string> {
  const html = parseHtml(text), edits: TextEdit[] = [], native = html.scenes.length > 0;
  let map: Record<string, string> = {};
  try { if (html.importMap) map = JSON.parse(text.slice(html.importMap.textStart, html.importMap.textEnd)).imports ?? {}; } catch { /* reported by the validator */ }
  const base = p.origin.kind === 'url' ? p.origin.label : 'https://project.invalid/' + p.main;
  const ours = (u: string): FileEntry | null => (u.startsWith('https://project.invalid/') ? p.files.get(decodeURIComponent(u.slice(24))) ?? null : null);
  const load = async (u: string): Promise<string> => { const f = ours(u); if (f?.text !== null && f) return f.text!; if (u.startsWith(RUNTIME)) return asset('runtime/1/' + u.slice(RUNTIME.length)); return fetchText(u); };
  const resolve = (spec: string, from: string): string | null => { if (/^\.{0,2}\//.test(spec)) { const u = new URL(spec, from).href; return map[u] ?? u; } if (/^https?:/.test(spec)) return spec; if (map[spec]) return new URL(map[spec], base).href; const k = Object.keys(map).filter((x) => x.endsWith('/') && spec.startsWith(x)).sort((a, b) => b.length - a.length)[0]; if (k) return new URL(map[k] + spec.slice(k.length), base).href; return spec === 'three' ? `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/build/three.module.js` : null; };
  const esc = (s: string) => s.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');

  const modules = html.scripts.filter(isModuleScript), entries: BundleInput[] = [];
  for (let i = 0; i < modules.length; i++) { const m = modules[i], src = getAttr(m, 'src'); if (src) { const u = resolve(src, base) ?? new URL(src, base).href; if (native && /agentic-engine(\.min)?\.js$/.test(u)) continue; entries.push({ url: u, code: await load(u) }); } else entries.push({ url: `${base}#script${i}`, code: text.slice(m.textStart, m.textEnd) }); }
  if (entries.length) {
    const code = await bundleModules(entries, { resolve, load, globals: native ? { 'agentic-engine': 'AgenticEngine', three: 'AgenticEngine.THREE' } : {} });
    const last = modules[modules.length - 1];
    for (const m of modules) edits.push({ from: m.start, to: m.end, insert: m === last ? `<script type="module">\n${esc(code)}\n</script>` : '' });
  } else for (const m of modules) edits.push({ from: m.start, to: m.end, insert: '' });
  if (html.importMap) edits.push({ from: html.importMap.start, to: html.importMap.end, insert: '' });

  // Other files the page points at.
  const embedded: Record<string, any> = {};
  for (const f of p.files.values()) if (f.path !== p.main && !/\.(html?|md)$/i.test(f.path) && !(f.text !== null && /\.m?js$/.test(f.path) && entries.some((e) => ours(e.url) === f))) embedded[f.path] = f.bytes ? { m: f.mime, b: toBase64(f.bytes) } : { m: f.mime, t: f.text };
  for (const t of html.tags) {
    if (t.tag === 'script' && !isModuleScript(t) && isJsScript(t) && getAttr(t, 'src')) { const u = new URL(getAttr(t, 'src')!, base).href; edits.push({ from: t.start, to: t.end, insert: `<script>\n${esc(await load(u))}\n</script>` }); } else if (t.tag === 'link' && /stylesheet/i.test(getAttr(t, 'rel') ?? '') && getAttr(t, 'href')) { const f = p.find(getAttr(t, 'href')!); if (f?.text !== null && f) edits.push({ from: t.start, to: t.end, insert: `<style>\n${cssUrls(f.text!, p, f.path)}\n</style>` }); else { const u = new URL(getAttr(t, 'href')!, base).href; const c = await fetchText(u).catch(() => null); if (c) edits.push({ from: t.start, to: t.end, insert: `<style>\n${c}\n</style>` }); } } else if (['img', 'audio', 'video', 'source'].includes(t.tag)) { const a = t.attrs.find((x) => x.name === 'src'), f = a && p.find(a.value); if (a && f) edits.push({ from: a.valueStart, to: a.valueEnd, insert: dataUrl(f.mime, f.bytes ?? f.text ?? '') }); }
  }
  const head: string[] = [];
  if (Object.keys(embedded).length) head.push(`<script>window.__AE_FILES__=${JSON.stringify(embedded).replace(/</g, '\\u003c')};${esc((await asset('editor/files.js')).trim())}</script>`);
  if (native) { head.push(`<script>${esc((await asset('runtime/1/standalone.js')).trim())}</script>`); if (/<(Rigidbody|\w*Collider|CharacterController|\w*Joint)\b/.test(text)) head.push(`<script>${esc((await asset('runtime/1/standalone-physics.js')).trim())}</script>`); }
  if (head.length) { const at = html.head ? html.head.openEnd : html.html ? html.html.openEnd : 0; edits.push({ from: at, to: at, insert: '\n' + head.join('\n') }); }
  return applyEdits(text, edits);
}
