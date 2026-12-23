import { applyEdits, diffText, invertEdits, sortEdits, type TextEdit } from '../../shared/markup.ts';
import { Emitter } from './events.ts';

export interface FileEntry {
  path: string;
  text: string | null;
  bytes: Uint8Array | null;
  mime: string;
  /** Text as it is on disk, to know what is unsaved. */
  saved: string | null;
  handle?: any;
  modified?: number;
}

export interface Change { path: string; edits: TextEdit[]; before: string; after: string; source: string }

interface Step {
  label: string;
  merge: string | null;
  at: number;
  files: Map<string, { undo: TextEdit[]; redo: TextEdit[] }>;
  before: any;
  after: any;
}

const MIME: Record<string, string> = {
  html: 'text/html', htm: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', txt: 'text/plain', md: 'text/markdown', svg: 'image/svg+xml', glsl: 'text/plain', csv: 'text/csv', xml: 'text/xml', gltf: 'model/gltf+json',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', hdr: 'image/vnd.radiance', glb: 'model/gltf-binary', bin: 'application/octet-stream',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm', mp4: 'video/mp4', webm: 'video/webm',
};
const TEXT = new Set(['html', 'htm', 'js', 'mjs', 'css', 'json', 'txt', 'md', 'glsl', 'csv', 'xml', 'gltf', 'svg']);
export const extOf = (p: string) => p.slice(p.lastIndexOf('.') + 1).toLowerCase();
export const mimeOf = (p: string) => MIME[extOf(p)] ?? 'application/octet-stream';
export const isTextFile = (p: string) => TEXT.has(extOf(p));
export const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);

interface Events { change: Change; files: void; history: void; saved: void }

/** The files being edited, and the one undo history they share. */
export class Project extends Emitter<Events> {
  files = new Map<string, FileEntry>();
  main = 'index.html';
  name = 'Untitled';
  dir: any = null;
  /** Where it came from, shown to the person and used by Save. */
  origin: { kind: 'new' | 'file' | 'folder' | 'url' | 'sample' | 'zip' | 'link' | 'live'; label: string } = { kind: 'new', label: '' };
  undoStack: Step[] = [];
  redoStack: Step[] = [];
  private open: { step: Step; base: Map<string, string>; depth: number } | null = null;
  /** Extra state (selection, node ids) saved with each step. */
  capture: () => any = () => null;
  restore: (s: any) => void = () => {};

  get mainText(): string { return this.files.get(this.main)?.text ?? ''; }
  text(path: string): string { return this.files.get(path)?.text ?? ''; }

  setText(path: string, text: string, extra: Partial<FileEntry> = {}): FileEntry {
    const f: FileEntry = { path, text, bytes: null, mime: mimeOf(path), saved: text, ...extra };
    this.files.set(path, f);
    return f;
  }
  setBytes(path: string, bytes: Uint8Array, extra: Partial<FileEntry> = {}): FileEntry {
    const f: FileEntry = { path, text: null, bytes, mime: mimeOf(path), saved: null, ...extra };
    this.files.set(path, f);
    this.dropUrl(path);
    return f;
  }

  get dirty(): boolean { for (const f of this.files.values()) if (f.text !== null && f.text !== f.saved) return true; return false; }

  // ---------------------------------------------------------------- editing

  /** Applies text edits to a file as one undoable step, or as part of the open one. */
  edit(path: string, edits: TextEdit[], o: { label?: string; merge?: string | null; source?: string } = {}): void {
    const f = this.files.get(path);
    if (!f || f.text === null || !edits.length) return;
    const real = edits.filter((e) => e.from !== e.to || e.insert);
    if (!real.length) return;
    this.begin(o.label ?? 'Edit', o.merge ?? null);
    const before = f.text;
    if (!this.open!.base.has(path)) this.open!.base.set(path, before);
    f.text = applyEdits(before, real);
    this.emit('change', { path, edits: sortEdits(real), before, after: f.text, source: o.source ?? 'ui' });
    this.commit();
  }

  /** Groups every edit made inside `fn` into one step. */
  group<T>(label: string, fn: () => T, merge: string | null = null): T {
    this.begin(label, merge);
    try { return fn(); } finally { this.commit(); }
  }

  private begin(label: string, merge: string | null): void {
    if (this.open) { this.open.depth++; return; }
    const last = this.undoStack[this.undoStack.length - 1];
    if (merge && last && last.merge === merge && performance.now() - last.at < 60_000 && !this.redoStack.length) {
      // Continue the previous step, such as the same slider drag.
      this.undoStack.pop();
      const base = new Map<string, string>();
      for (const [p, e] of last.files) base.set(p, applyEdits(this.text(p), e.undo));
      this.open = { step: last, base, depth: 1 };
      return;
    }
    this.open = { step: { label, merge, at: 0, files: new Map(), before: this.capture(), after: null }, base: new Map(), depth: 1 };
  }

  private commit(): void {
    const o = this.open!;
    if (--o.depth) return;
    this.open = null;
    o.step.files.clear();
    for (const [p, base] of o.base) {
      const redo = diffText(base, this.text(p));
      if (redo.length) o.step.files.set(p, { redo, undo: invertEdits(base, redo) });
    }
    if (o.step.files.size) {
      o.step.at = performance.now();
      o.step.after = this.capture();
      this.undoStack.push(o.step);
      if (this.undoStack.length > 300) this.undoStack.shift();
      this.redoStack.length = 0;
    }
    this.emit('history');
  }

  /** Ends any merge, so the next edit starts a new step. */
  seal(): void { const l = this.undoStack[this.undoStack.length - 1]; if (l) l.merge = null; }

  undo(): string | null { return this.travel(this.undoStack, this.redoStack, 'undo'); }
  redo(): string | null { return this.travel(this.redoStack, this.undoStack, 'redo'); }

  private travel(from: Step[], to: Step[], dir: 'undo' | 'redo'): string | null {
    const s = from.pop();
    if (!s) return null;
    s.merge = null;
    this.restore(dir === 'undo' ? s.before : s.after);
    for (const [p, e] of s.files) {
      const f = this.files.get(p);
      if (!f || f.text === null) continue;
      const before = f.text;
      f.text = applyEdits(before, e[dir]);
      this.emit('change', { path: p, edits: e[dir], before, after: f.text, source: dir });
    }
    to.push(s);
    this.emit('history');
    return s.label;
  }

  /** Text that arrived from outside, such as Claude Code changing the file on disk. */
  replaceFromDisk(path: string, text: string, modified?: number): void {
    const f = this.files.get(path);
    if (!f) { this.setText(path, text, { modified }); this.emit('files'); return; }
    if (modified) f.modified = modified;
    if (f.text === text) { f.saved = text; this.emit('saved'); return; }
    this.edit(path, diffText(f.text ?? '', text), { label: 'Change on Disk', source: 'disk' });
    f.saved = text;
    this.emit('saved');
  }

  markSaved(): void { for (const f of this.files.values()) if (f.text !== null) f.saved = f.text; this.emit('saved'); }

  // ---------------------------------------------------------------- files as URLs

  private urls = new Map<string, string>();
  private dropUrl(path: string) { const u = this.urls.get(path); if (u) { URL.revokeObjectURL(u); this.urls.delete(path); } }
  /** Path relative to the main page → a URL the browser can load. */
  resolve = (ref: string): string => {
    if (!ref || /^(data:|blob:|https?:|\/\/)/.test(ref)) return ref;
    const f = this.find(ref);
    if (!f) return ref;
    let u = this.urls.get(f.path);
    if (!u) { u = URL.createObjectURL(new Blob([(f.bytes ?? f.text ?? '') as any], { type: f.mime })); this.urls.set(f.path, u); }
    return u;
  };
  /** Finds a file from a path written in the page. */
  find(ref: string): FileEntry | null {
    const clean = decodeURIComponent(ref.split(/[?#]/)[0]).replace(/^\.\//, '');
    const dir = this.main.includes('/') ? this.main.slice(0, this.main.lastIndexOf('/') + 1) : '';
    const parts: string[] = [];
    for (const p of (clean.startsWith('/') ? clean.slice(1) : dir + clean).split('/')) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p); }
    return this.files.get(parts.join('/')) ?? null;
  }
  dispose(): void { for (const u of this.urls.values()) URL.revokeObjectURL(u); this.urls.clear(); }
}
