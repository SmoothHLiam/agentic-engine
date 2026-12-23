/**
 * Lets a page find the project's own files. The Game view runs in a sandbox with no server behind
 * it, so requests for files in the project are answered from memory. Also used by standalone exports.
 */
export interface VFile { m: string; b?: string; t?: string }

export function installFiles(files: Record<string, VFile>, base: string): (ref: string) => string | null {
  const urls = new Map<string, string>();
  const lookup = (ref: string): string | null => {
    if (typeof ref !== 'string' || !ref || /^(data|blob|javascript|about):/i.test(ref)) return null;
    let p = ref;
    try { const u = new URL(ref, document.baseURI || base); if (/^https?:/.test(ref) || ref.startsWith('//')) { if (!u.href.startsWith(base)) return null; } p = u.href.startsWith(base) ? u.href.slice(base.length) : ref; } catch { /* keep as written */ }
    p = decodeURIComponent(p.split(/[?#]/)[0]).replace(/^(\.?\/)+/, '');
    const f = files[p];
    if (!f) return null;
    let u = urls.get(p);
    if (!u) {
      const body: any = f.b !== undefined ? Uint8Array.from(atob(f.b), (c) => c.charCodeAt(0)) : f.t ?? '';
      u = URL.createObjectURL(new Blob([body], { type: f.m }));
      urls.set(p, u);
    }
    return u;
  };
  if (!Object.keys(files).length) return lookup;
  const map = (r: any) => lookup(typeof r === 'string' ? r : r instanceof URL ? r.href : r?.url ?? '');
  const f0 = window.fetch;
  window.fetch = function (r: any, o?: any) { const u = map(r); return f0.call(window, u ?? r, o); } as any;
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (this: any, m: string, u: any, ...rest: any[]) { return (open as any).call(this, m, map(u) ?? u, ...rest); } as any;
  for (const C of [HTMLImageElement, HTMLMediaElement, HTMLSourceElement, HTMLScriptElement, HTMLTrackElement]) {
    const d = Object.getOwnPropertyDescriptor(C.prototype, 'src');
    if (d?.set) Object.defineProperty(C.prototype, 'src', { ...d, set(v) { d.set!.call(this, map(v) ?? v); } });
  }
  const sa = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (k: string, v: string) { sa.call(this, k, /^(src|href)$/i.test(k) ? map(v) ?? v : v); };
  const A = window.Audio;
  window.Audio = function (u?: string) { return u === undefined ? new A() : new A(map(u) ?? u); } as any;
  window.Audio.prototype = A.prototype;
  const W = window.Worker;
  if (W) (window as any).Worker = class extends W { constructor(u: any, o?: any) { super(map(u) ?? u, o); } };
  const FF = window.FontFace;
  if (FF) (window as any).FontFace = class extends FF { constructor(n: string, s: any, o?: any) { super(n, typeof s === 'string' ? s.replace(/url\((['"]?)([^'")]+)\1\)/g, (m, _q, u) => { const x = map(u); return x ? `url(${x})` : m; }) : s, o); } };
  return lookup;
}
