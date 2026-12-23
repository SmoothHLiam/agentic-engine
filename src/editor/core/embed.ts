// Turning a project's files into text that can sit inside a page.
import type { Project } from './project.ts';

export const toBase64 = (b: Uint8Array): string => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
export const dataUrl = (mime: string, body: Uint8Array | string): string => `data:${mime};base64,${toBase64(typeof body === 'string' ? new TextEncoder().encode(body) : body)}`;

/** Points url() in a stylesheet at the project's files. */
export function cssUrls(css: string, p: Project, path: string): string {
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
  return css.replace(/url\((['"]?)(?!data:|https?:|#)([^'")]+)\1\)/g, (m, _q, u) => { const f = p.files.get(new URL(dir + u.split(/[?#]/)[0], 'http://x/').pathname.slice(1)); return f ? `url(${dataUrl(f.mime, f.bytes ?? f.text ?? '')})` : m; });
}
