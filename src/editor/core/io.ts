import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { ed, store } from './editor.ts';
import { Project, baseName, extOf, isTextFile, mimeOf, type FileEntry } from './project.ts';
import { asset, cssUrls, dataUrl, siteBase, toBase64 } from './page.ts';
import { RUNTIME, THREE_VERSION } from './templates.ts';
import { bundleModules, type BundleInput } from './bundle.ts';
import { applyEdits, getAttr, isJsScript, isModuleScript, parseHtml, encodeAttr, type TextEdit } from '../../shared/markup.ts';
import { usesThree } from '../../shared/validate.ts';
import { confirm } from '../ui/overlay.tsx';
import { edit } from './commands.ts';

// ---------------------------------------------------------------- a small database for autosave and recent files

const db = (): Promise<IDBDatabase> => new Promise((ok, no) => { const r = indexedDB.open('agentic-engine', 1); r.onupgradeneeded = () => { r.result.createObjectStore('kv'); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const kv = {
  async get<T>(k: string): Promise<T | undefined> { try { const d = await db(); return await new Promise((ok, no) => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); } catch { return undefined; } },
  async set(k: string, v: unknown): Promise<void> { try { const d = await db(); await new Promise<void>((ok, no) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => ok(); t.onerror = () => no(t.error); }); } catch { /* storage is full or off */ } },
};
export interface Recent { name: string; kind: 'file' | 'folder' | 'url'; handle?: any; url?: string; at: number }
export const recents = async (): Promise<Recent[]> => (await kv.get<Recent[]>('recent')) ?? [];
async function remember(r: Omit<Recent, 'at'>): Promise<void> { const l = await recents(), keep: Recent[] = []; for (const x of l) { if (x.kind === r.kind && (x.url ? x.url === r.url : x.handle && r.handle ? await x.handle.isSameEntry?.(r.handle).catch(() => false) : x.name === r.name)) continue; keep.push(x); } await kv.set('recent', [{ ...r, at: Date.now() }, ...keep].slice(0, 10)); }

/** Keeps the open project in the browser, so a reload or a crash loses nothing. */
export async function autosave(): Promise<void> {
  const p = ed.project;
  if (!p.files.size || !ed.prefs.autosave) return;
  await kv.set('session', { name: p.name, main: p.main, origin: p.origin, dir: p.dir, files: [...p.files.values()].map((f) => ({ path: f.path, text: f.text, bytes: f.bytes, saved: f.saved, handle: f.handle, modified: f.modified })) });
}
export async function restoreSession(): Promise<boolean> {
  const s = await kv.get<any>('session');
  if (!s?.files?.length) return false;
  const p = new Project();
  p.name = s.name; p.main = s.main; p.origin = s.origin; p.dir = s.dir;
  for (const f of s.files) p.files.set(f.path, { path: f.path, text: f.text, bytes: f.bytes, mime: mimeOf(f.path), saved: f.saved, handle: f.handle, modified: f.modified });
  if (!p.files.has(p.main)) return false;
  ed.open(p);
  if (p.dir || p.files.get(p.main)?.handle) watch(p);
  return true;
}

// ---------------------------------------------------------------- opening

interface Raw { path: string; text?: string; bytes?: Uint8Array; handle?: any; modified?: number }

/** Offers to save before unsaved work is replaced. */
export async function canClose(): Promise<boolean> {
  if (!ed.project.dirty) return true;
  const r = await confirm('Unsaved Changes', `Save the changes to ${ed.project.name} first?`, 'Save', "Don't Save");
  if (r === 'ok') return save();
  return r === 'other';
}

function pickMain(p: Project): string | null {
  const html = [...p.files.values()].filter((f) => f.text !== null && /\.html?$/i.test(f.path));
  if (!html.length) return null;
  const score = (f: FileEntry) => { const d = parseHtml(f.text!); return (d.scenes.length ? 100 : usesThree(d, f.text!, [...p.files.values()]) ? 50 : 0) + (/(^|\/)index\.html?$/i.test(f.path) ? 10 : 0) - f.path.split('/').length; };
  return html.sort((a, b) => score(b) - score(a))[0].path;
}

export function openRaw(name: string, list: Raw[], origin: Project['origin'], extra: { dir?: any; main?: string } = {}): boolean {
  const p = new Project();
  for (const r of list) { if (r.text !== undefined) p.setText(r.path, r.text.replace(/\r\n/g, '\n'), { handle: r.handle, modified: r.modified }); else p.setBytes(r.path, r.bytes!, { handle: r.handle, modified: r.modified }); }
  const main = extra.main ?? pickMain(p);
  if (!main) { ed.notify('There is no HTML file in there to open.', 'warn'); return false; }
  p.main = main; p.name = name.replace(/\.(html?|zip)$/i, ''); p.origin = origin; p.dir = extra.dir ?? null;
  ed.open(p);
  document.title = `${p.name} - Agentic Engine`;
  void autosave();
  return true;
}
export const openHtml = (name: string, html: string, origin: Project['origin'] = { kind: 'new', label: '' }): boolean => openRaw(name, [{ path: /\.html?$/i.test(name) ? name : 'index.html', text: html }], origin);

async function readFile(f: File, path: string, handle?: any): Promise<Raw> { return isTextFile(path) ? { path, text: await f.text(), handle, modified: f.lastModified } : { path, bytes: new Uint8Array(await f.arrayBuffer()), handle, modified: f.lastModified }; }
const SKIP = /(^|\/)(node_modules|\.git|\.next|dist-types|\.cache|\.DS_Store|Thumbs\.db)(\/|$)/;
const stripRoot = (l: Raw[]): Raw[] => { const r = l[0]?.path.split('/')[0]; return l.length && l.every((x) => x.path.startsWith(r + '/')) ? l.map((x) => ({ ...x, path: x.path.slice(r.length + 1) })) : l; };

export async function openZip(name: string, bytes: Uint8Array): Promise<boolean> {
  const u = unzipSync(bytes), list: Raw[] = [];
  for (const [path, b] of Object.entries(u)) if (!path.endsWith('/') && !SKIP.test(path) && !path.startsWith('__MACOSX')) list.push(isTextFile(path) ? { path, text: strFromU8(b) } : { path, bytes: b });
  return openRaw(name, stripRoot(list), { kind: 'zip', label: name });
}

/** Opens whatever was dropped or picked: an HTML file, a zip, or a set of files. */
export async function openFiles(files: File[], handle?: any): Promise<boolean> {
  const zip = files.find((f) => /\.zip$/i.test(f.name));
  if (zip) return openZip(zip.name, new Uint8Array(await zip.arrayBuffer()));
  const list = stripRoot(await Promise.all(files.filter((f) => !SKIP.test((f as any).webkitRelativePath || f.name)).map((f) => readFile(f, (f as any).webkitRelativePath || f.name, files.length === 1 ? handle : undefined))));
  const html = files.find((f) => /\.html?$/i.test(f.name));
  if (!html) { ed.notify('Open an HTML file, a folder or a zip that has one.', 'warn'); return false; }
  const ok = openRaw(files.length === 1 ? html.name : ((files[0] as any).webkitRelativePath?.split('/')[0] || html.name), list, { kind: files.length === 1 ? 'file' : 'folder', label: html.name });
  if (ok && handle) { void remember({ name: html.name, kind: 'file', handle }); watch(ed.project); }
  return ok;
}

async function readDir(dir: any, base = ''): Promise<Raw[]> {
  const out: Raw[] = [];
  for await (const [name, h] of dir.entries()) {
    const path = base + name;
    if (SKIP.test(path) || name.startsWith('.')) continue;
    if (h.kind === 'directory') { if (out.length < 2000) out.push(...(await readDir(h, path + '/'))); } else { const f: File = await h.getFile(); if (f.size < 60e6) out.push(await readFile(f, path, h)); }
    if (out.length > 3000) throw new Error('That folder has too many files. Pick the folder that holds the HTML page.');
  }
  return out;
}
export async function openDir(dir: any): Promise<boolean> {
  try { const ok = openRaw(dir.name, await readDir(dir), { kind: 'folder', label: dir.name }, { dir }); if (ok) { void remember({ name: dir.name, kind: 'folder', handle: dir }); watch(ed.project); } return ok; } catch (e) { ed.notify(`Couldn't read the folder: ${(e as Error).message}`, 'error'); return false; }
}

const input = (o: { accept?: string; dir?: boolean; multiple?: boolean }): Promise<File[]> => new Promise((done) => { const i = document.createElement('input'); i.type = 'file'; if (o.accept) i.accept = o.accept; i.multiple = !!o.multiple; if (o.dir) (i as any).webkitdirectory = true; i.onchange = () => done([...(i.files ?? [])]); i.addEventListener('cancel', () => done([])); i.style.display = 'none'; document.body.append(i); i.click(); setTimeout(() => i.remove(), 60000); });

export async function pickOpen(): Promise<void> {
  if (!(await canClose())) return;
  if ('showOpenFilePicker' in window) {
    try { const [h] = await (window as any).showOpenFilePicker({ types: [{ description: 'Web page or zip', accept: { 'text/html': ['.html', '.htm'], 'application/zip': ['.zip'] } }] }); await openFiles([await h.getFile()], h); } catch (e) { if ((e as Error).name !== 'AbortError') ed.notify((e as Error).message, 'error'); }
    return;
  }
  const f = await input({ accept: '.html,.htm,.zip,text/html,application/zip' });
  if (f.length) await openFiles(f);
}
export async function pickFolder(): Promise<void> {
  if (!(await canClose())) return;
  if ('showDirectoryPicker' in window) { try { await openDir(await (window as any).showDirectoryPicker({ mode: 'readwrite' })); } catch (e) { if ((e as Error).name !== 'AbortError') ed.notify((e as Error).message, 'error'); } return; }
  const f = await input({ dir: true });
  if (f.length) await openFiles(f);
}
export async function openRecent(r: Recent): Promise<void> {
  if (!(await canClose())) return;
  if (r.url) { await openUrl(r.url); return; }
  try { if ((await r.handle.queryPermission?.({ mode: 'readwrite' })) !== 'granted' && (await r.handle.requestPermission?.({ mode: 'readwrite' })) !== 'granted') return; if (r.kind === 'folder') await openDir(r.handle); else await openFiles([await r.handle.getFile()], r.handle); } catch { ed.notify(`${r.name} isn't there any more.`, 'warn'); }
}
export async function openUrl(url: string, origin: Project['origin']['kind'] = 'url'): Promise<boolean> {
  try {
    const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/(.+)$/.exec(url), u = new URL(m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}` : url, location.href).href, r = await fetch(u);
    if (!r.ok) throw new Error(`the server answered ${r.status}`);
    const name = baseName(new URL(u).pathname) || 'index.html';
    if (/\.zip$/i.test(name)) return await openZip(name, new Uint8Array(await r.arrayBuffer()));
    const ok = openHtml(/\.html?$/i.test(name) ? name : 'index.html', await r.text(), { kind: origin, label: u });
    if (ok && origin === 'url') void remember({ name, kind: 'url', url: u });
    return ok;
  } catch (e) { ed.notify(`Couldn't open that address: ${e instanceof TypeError ? "the site doesn't allow other pages to read it" : (e as Error).message}.`, 'error'); return false; }
}

export const SAMPLES: { file: string; name: string; about: string }[] = [];
export async function loadSampleList(): Promise<void> { try { SAMPLES.splice(0, 99, ...JSON.parse(await asset('samples/index.json'))); } catch { /* none published */ } }
export const openSample = async (file: string): Promise<boolean> => { const r = await fetch(siteBase + 'samples/' + file); if (!r.ok) { ed.notify("That sample couldn't be loaded.", 'error'); return false; } return openHtml(file, await r.text(), { kind: 'sample', label: file }); };

/** Everything the browser gives us from a drop, including folders. */
export async function openDrop(d: DataTransfer): Promise<void> {
  const items = [...d.items].filter((i) => i.kind === 'file'), handles = 'getAsFileSystemHandle' in DataTransferItem.prototype ? await Promise.all(items.map((i) => (i as any).getAsFileSystemHandle().catch(() => null))) : [], files = [...d.files], entries = items.map((i) => i.webkitGetAsEntry?.());
  if (!(await canClose())) return;
  if (handles[0]?.kind === 'directory') { await openDir(handles[0]); return; }
  if (entries[0]?.isDirectory) {
    const out: Raw[] = [], walk = async (e: any, base: string): Promise<void> => { if (SKIP.test(base + e.name)) return; if (e.isFile) { const f: File = await new Promise((ok, no) => e.file(ok, no)); out.push(await readFile(f, base + e.name)); } else { const r = e.createReader(); for (;;) { const l: any[] = await new Promise((ok, no) => r.readEntries(ok, no)); if (!l.length) break; for (const x of l) await walk(x, base + e.name + '/'); } } };
    await walk(entries[0], '');
    openRaw(entries[0].name, stripRoot(out), { kind: 'folder', label: entries[0].name });
    return;
  }
  if (files.length) await openFiles(files, handles.length === 1 ? handles[0] : undefined);
}

// ---------------------------------------------------------------- links that carry a project

const pump = async (b: Uint8Array, s: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([b as any]).stream().pipeThrough(s as any)).arrayBuffer());
export async function shareLink(): Promise<string> { const z = await pump(new TextEncoder().encode(ed.project.mainText), new CompressionStream('deflate-raw')); return `${location.origin}${location.pathname}#p=${encodeURIComponent(ed.project.name)}.${toBase64(z).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`; }
export async function openLink(hash: string): Promise<boolean> {
  const m = /^#p=([^.]*)\.([\w-]+)$/.exec(hash);
  if (!m) return false;
  try { const b = Uint8Array.from(atob(m[2].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)); return openHtml('index.html', new TextDecoder().decode(await pump(b, new DecompressionStream('deflate-raw'))), { kind: 'link', label: decodeURIComponent(m[1]) }) && ((ed.project.name = decodeURIComponent(m[1]) || 'Shared'), ed.emit('project'), true); } catch { ed.notify('That link is damaged or incomplete.', 'error'); return false; }
}

// ---------------------------------------------------------------- the local server from the Claude skill

let local = false;
export async function openLocal(): Promise<boolean> {
  try {
    const r = await fetch('__project/files');
    if (!r.ok) return false;
    const j: { name: string; main: string; files: { path: string; text?: string; base64?: string }[] } = await r.json();
    local = true;
    const ok = openRaw(j.name, j.files.map((f) => (f.text !== undefined ? { path: f.path, text: f.text } : { path: f.path, bytes: Uint8Array.from(atob(f.base64!), (c) => c.charCodeAt(0)) })), { kind: 'live', label: j.name }, { main: j.main });
    const es = new EventSource('__project/events');
    es.onmessage = (e) => { const m = JSON.parse(e.data); if (m.text !== undefined) outside(m.path, m.text); };
    return ok;
  } catch { return false; }
}

/** The file changed on disk, usually because Claude Code edited it. */
function outside(path: string, text: string): void {
  const p = ed.project, f = p.files.get(path);
  text = text.replace(/\r\n/g, '\n');
  if (!f || f.text === text) { if (f) f.saved = text; return; }
  if (f.text === f.saved) { p.replaceFromDisk(path, text); ed.notify(`${baseName(path)} changed on disk and was reloaded.`); return; }
  if (asking) return;
  asking = true;
  void confirm('File Changed on Disk', `${baseName(path)} was changed by another program, and you have unsaved changes here. Load the version from disk? Undo brings yours back.`, 'Load From Disk').then((r) => { asking = false; if (r === 'ok') p.replaceFromDisk(path, text); else f.saved = text; });
}
let asking = false, watching = 0;

/** Notices when files opened from disk change, so edits by Claude Code show up by themselves. */
function watch(p: Project): void {
  clearInterval(watching);
  watching = window.setInterval(async () => {
    if (ed.project !== p) { clearInterval(watching); return; }
    if (document.hidden || busy) return;
    for (const f of p.files.values()) { if (!f.handle || f.text === null) continue; try { const d: File = await f.handle.getFile(); if (f.modified && d.lastModified > f.modified) { f.modified = d.lastModified; outside(f.path, await d.text()); } } catch { /* moved, or permission has gone */ } }
  }, 1200);
}

// ---------------------------------------------------------------- saving

let busy = false;
export const download = (name: string, data: BlobPart, type: string): void => { const u = URL.createObjectURL(new Blob([data], { type })), a = document.createElement('a'); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 30000); };

async function writeTo(h: any, data: any): Promise<number> { if ((await h.queryPermission?.({ mode: 'readwrite' })) !== 'granted' && (await h.requestPermission?.({ mode: 'readwrite' })) !== 'granted') throw new Error('permission was not given'); const w = await h.createWritable(); await w.write(data); await w.close(); return (await h.getFile()).lastModified; }

/** Saves to where the project came from, or downloads it when the browser can't write there. */
export async function save(): Promise<boolean> {
  const p = ed.project;
  if (!p.files.size) return false;
  busy = true;
  try {
    const changed = [...p.files.values()].filter((f) => f.text !== null && f.text !== f.saved);
    if (local) { for (const f of changed) { const r = await fetch('__project/file?path=' + encodeURIComponent(f.path), { method: 'PUT', body: f.text! }); if (!r.ok) throw new Error(await r.text()); } p.markSaved(); ed.notify(`Saved ${p.name}`); return true; }
    const fresh = [...p.files.values()].filter((f) => p.dir && !f.handle);
    if (p.dir || p.files.get(p.main)?.handle) {
      for (const f of [...changed, ...fresh]) {
        let h = f.handle;
        if (!h) { let d = p.dir; const parts = f.path.split('/'); for (const x of parts.slice(0, -1)) d = await d.getDirectoryHandle(x, { create: true }); h = f.handle = await d.getFileHandle(parts[parts.length - 1], { create: true }); }
        f.modified = await writeTo(h, f.bytes ?? f.text!);
      }
      p.markSaved(); void autosave(); ed.notify(`Saved ${p.name}`);
      return true;
    }
    return await saveAs();
  } catch (e) { ed.notify(`Couldn't save: ${(e as Error).message}`, 'error'); return false; } finally { busy = false; }
}
export async function saveAs(): Promise<boolean> {
  const p = ed.project, multi = p.files.size > 1, name = multi ? p.name + '.zip' : baseName(p.main);
  if (!p.files.size) return false;
  if (!multi && 'showSaveFilePicker' in window) {
    try { const h = await (window as any).showSaveFilePicker({ suggestedName: name, types: [{ description: 'Web page', accept: { 'text/html': ['.html'] } }] }), f = p.files.get(p.main)!; f.modified = await writeTo(h, f.text!); f.handle = h; const old = p.main; if (h.name !== old) { p.files.delete(old); f.path = h.name; p.files.set(h.name, f); p.main = h.name; } p.name = h.name.replace(/\.html?$/i, ''); p.origin = { kind: 'file', label: h.name }; p.markSaved(); watch(p); void remember({ name: h.name, kind: 'file', handle: h }); void autosave(); ed.emit('project'); ed.notify(`Saved ${h.name}`); return true; } catch (e) { if ((e as Error).name === 'AbortError') return false; if ((e as Error).name !== 'SecurityError' && (e as Error).name !== 'NotAllowedError') throw e; }
  }
  if (multi) download(name, zipProject(p) as any, 'application/zip'); else download(name, p.mainText, 'text/html');
  p.markSaved(); void autosave();
  ed.notify(`Downloaded ${name}`);
  return true;
}
export const zipProject = (p: Project, main?: string): Uint8Array => zipSync(Object.fromEntries([...p.files.values()].map((f) => [f.path, f.bytes ?? strToU8(f.path === p.main && main !== undefined ? main : f.text ?? '')])), { level: 6 });

// ---------------------------------------------------------------- importing assets

const IMPORT: [RegExp, string][] = [[/\.(png|jpe?g|webp|gif|avif|svg)$/i, 'texture'], [/\.(mp3|wav|ogg|m4a)$/i, 'audio'], [/\.(glb|gltf)$/i, 'model']];
export async function pickImport(): Promise<void> { const f = await input({ accept: 'image/*,audio/*,.glb,.gltf', multiple: true }); if (f.length) await importFiles(f); }
/** Adds pictures, sounds and models. Folder projects get the file; a single page gets it embedded. */
export async function importFiles(files: File[]): Promise<void> {
  const n = ed.native, p = ed.project;
  if (!n) { ed.notify('Assets can be imported into engine projects.', 'warn'); return; }
  const loose = !!p.dir || p.files.size > 1;
  for (const f of files) {
    const kind = IMPORT.find(([r]) => r.test(f.name))?.[1] as any;
    if (!kind) { ed.notify(`${f.name} isn't a picture, a sound or a glTF model.`, 'warn'); continue; }
    if (!loose && f.size > 8e6) { ed.notify(`${f.name} is ${(f.size / 1e6).toFixed(0)} MB. Open the project as a folder to use files that large.`, 'warn'); continue; }
    if (!loose && extOf(f.name) === 'gltf') { ed.notify('A .gltf file needs its other files beside it. Use a .glb instead.', 'warn'); continue; }
    const bytes = new Uint8Array(await f.arrayBuffer()), dir = p.main.includes('/') ? p.main.slice(0, p.main.lastIndexOf('/') + 1) : '', path = 'assets/' + f.name.replace(/[^\w.-]+/g, '-');
    if (loose) p.setBytes(dir + path, bytes);
    const name = n.uniqueAssetName(kind, f.name.replace(/\.\w+$/, ''));
    edit(() => { n.addAsset(`<${kind} name="${encodeAttr(name)}" src="${loose ? path : dataUrl(f.type || mimeOf(f.name), bytes)}"/>`, `Import ${name}`); ed.setSelection({ kind: 'asset', list: [{ kind, name }] }); });
    ed.emit('files');
  }
}

// ---------------------------------------------------------------- exporting

export type ExportKind = 'html' | 'standalone' | 'zip' | 'glb';

/** The page as it should be shipped: engine addresses are the public ones, whatever was open. */
export function linkedHtml(): string { const p = ed.project; return (ed.backend as any)?.exported?.() ?? p.mainText.split(siteBase + 'runtime/1/').join(RUNTIME); }

/** One file that needs nothing else: no network, no folder. */
export async function standaloneHtml(): Promise<string> {
  const p = ed.project, text = linkedHtml(), html = parseHtml(text), edits: TextEdit[] = [], native = html.scenes.length > 0;
  let map: Record<string, string> = {};
  try { if (html.importMap) map = JSON.parse(text.slice(html.importMap.textStart, html.importMap.textEnd)).imports ?? {}; } catch { /* reported by the validator */ }
  const base = p.origin.kind === 'url' ? p.origin.label : 'https://project.invalid/' + p.main;
  const fetchText = async (u: string): Promise<string> => { const r = await fetch(u).catch(() => null); if (!r?.ok) throw new Error(`${u} couldn't be downloaded.`); return r.text(); };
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

/** The scene as a glTF file, which Unity, Blender and most 3D tools can import. */
export async function sceneGlb(): Promise<ArrayBuffer> {
  const [{ GLTFExporter }, THREE] = await Promise.all([import('three/addons/exporters/GLTFExporter.js'), import('three')]), b = ed.backend!, root = new THREE.Scene();
  root.name = b.sceneName;
  const copy = (o: any): any => {
    if (o.name === 'Skybox' || (o.isLight && (o.isAmbientLight || o.isHemisphereLight)) || o.isSprite || (o.isMesh && (o.material?.isShaderMaterial || !o.geometry?.getAttribute('position')?.count)) || !o.visible) return null;
    const c = o.isSkinnedMesh ? null : o.clone(false);
    if (!c) return null;
    c.matrixAutoUpdate = true;
    if (o.isMesh) { const m = Array.isArray(o.material) ? o.material : [o.material]; c.material = m.map((x: any) => (x.isMeshStandardMaterial || x.isMeshBasicMaterial ? x : new THREE.MeshStandardMaterial({ name: x.name, color: x.color, map: x.map ?? null, transparent: x.transparent, opacity: x.opacity }))); if (c.material.length === 1) c.material = c.material[0]; }
    for (const k of o.children) { const x = copy(k); if (x) c.add(x); }
    // An object wrapping a single plain mesh becomes just the mesh, which is tidier in other tools.
    if (!o.isMesh && c.children.length && c.children[0].isMesh && c.children[0].position.lengthSq() === 0 && c.children.length === 1 && c.children[0].children.length === 0) { const m = c.children[0]; m.name = c.name; m.position.copy(c.position); m.quaternion.copy(c.quaternion); m.scale.multiply(c.scale); return m; }
    return c;
  };
  for (const n of b.roots) { const o = b.object3D(n.id), c = o && n.active ? copy(o) : null; if (c) root.add(c); }
  for (const l of ed.native?.world.lights ?? []) if (l.type === 'directional') { const d = new THREE.DirectionalLight(l.color, l.intensity); d.name = l.gameObject.name; d.quaternion.copy(l.transform.worldQuaternion); d.position.copy(l.transform.worldPosition); d.target.position.set(0, 0, -1); d.add(d.target); root.add(d); }
  return (await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: true })) as ArrayBuffer;
}

export async function runExport(kind: ExportKind): Promise<{ name: string; size: number }> {
  const p = ed.project, stem = p.name || 'project';
  let name: string, data: any, type: string;
  if (kind === 'html') { name = baseName(p.main); data = linkedHtml(); type = 'text/html'; } else if (kind === 'standalone') { name = `${stem}.standalone.html`; data = await standaloneHtml(); type = 'text/html'; } else if (kind === 'zip') { name = `${stem}.zip`; data = zipProject(p, linkedHtml()); type = 'application/zip'; } else { name = `${stem}.glb`; data = await sceneGlb(); type = 'model/gltf-binary'; }
  const size = typeof data === 'string' ? new Blob([data]).size : data.byteLength ?? data.length;
  download(name, data, type);
  return { name, size };
}
/** Opens the exported page in a new tab, exactly as a visitor would see it. */
export async function buildAndRun(): Promise<void> {
  const w = open('about:blank', '_blank');
  try { const h = await standaloneHtml(), u = URL.createObjectURL(new Blob([h], { type: 'text/html' })); if (w) w.location.href = u; else ed.notify('The browser blocked the new tab. Allow pop-ups for this site.', 'warn'); setTimeout(() => URL.revokeObjectURL(u), 120000); } catch (e) { w?.close(); ed.notify(`Couldn't build the page: ${(e as Error).message}`, 'error'); }
}
export { store };
