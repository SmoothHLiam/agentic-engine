// Shared by the scripts in this folder.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SITE = 'https://smoothhliam.github.io/agentic-engine/';
/** The built engine and editor. When the skill is installed as a plugin they sit in the same repository. */
export const DOCS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs');
const local = existsSync(path.join(DOCS, 'editor/editor.js')), cache = new Map();
/** One of the engine's own files: from that repository, or else from the public site. */
export async function ownFile(p) {
  if (local) { const f = path.join(DOCS, path.normalize(p)); return f.startsWith(DOCS) && existsSync(f) && statSync(f).isFile() ? readFileSync(f) : null; }
  if (!cache.has(p)) { const r = await fetch(SITE + p); if (!r.ok) return null; cache.set(p, Buffer.from(await r.arrayBuffer())); }
  return cache.get(p);
}

/** Files a page may use. */
export const KINDS = /\.(html?|m?js|css|json|txt|md|glsl|csv|xml|gltf|svg|png|jpe?g|gif|webp|avif|hdr|glb|bin|mp3|wav|ogg|m4a|woff2?|ttf|otf|wasm|mp4|webm)$/i;
/** A page, and every file next to it that it (or a file it uses) names in quotes. */
export function usedBy(file, root) {
  const inside = (p) => { const r = path.relative(root, p); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
  const found = new Set(), todo = [file];
  while (todo.length && found.size < 400) {
    const f = todo.pop();
    if (found.has(f)) continue;
    found.add(f);
    if (!/\.(html?|m?js|css|gltf|json)$/i.test(f) || statSync(f).size > 4e6) continue;
    for (const m of readFileSync(f, 'utf8').matchAll(/["'`(]([^"'`()\n<>{}]{1,200}\.\w{2,5})["'`)?#]/g)) {
      if (/^(https?:|data:|blob:|\/\/)/.test(m[1]) || !KINDS.test(m[1])) continue;
      for (const base of [path.dirname(f), root]) { let p; try { p = path.resolve(base, decodeURIComponent(m[1])); } catch { continue; } if (inside(p) && existsSync(p) && statSync(p).isFile()) { todo.push(p); break; } }
    }
  }
  return [...found];
}

const open = {};
/** Whether this machine can reach a site. Cloud sandboxes often block script CDNs. */
export const reachable = (origin) => (open[origin] ??= fetch(origin, { method: 'HEAD', signal: AbortSignal.timeout(5000) }).then(() => true, () => false));
/** The same file from the npm registry, which has everything the script CDNs serve. Null when it isn't one of theirs. */
export function fromNpm(url) {
  const c = /cdnjs[^/]*\/ajax\/libs\/three\.js\/r?(?:0\.)?(\d+)(?:\.0)?\/(.+)$/.exec(url), m = c ? [0, 'three', `0.${c[1]}.0`, `build/${c[2]}`] : /^https:\/\/[^/]+\/(?:npm\/)?((?:@[^/@]+\/)?[^/@]+)@([^/]+)\/([^?#]+)/.exec(url);
  // These go on a command line, so only what package names and versions are made of.
  if (!m || !/^(@[\w.-]+\/)?[\w.-]+$/.test(m[1]) || !/^[\w.-]+$/.test(m[2])) return null;
  const dir = path.join(tmpdir(), 'ae-npm', `${m[1]}@${m[2]}`.replace(/[^\w.@-]/g, '_')), win = process.platform === 'win32';
  if (!existsSync(path.join(dir, 'package'))) { mkdirSync(dir, { recursive: true }); spawnSync('npm', ['pack', `${m[1]}@${m[2]}`, '--silent'], { cwd: dir, shell: win }); const tgz = readdirSync(dir).find((f) => f.endsWith('.tgz')); if (tgz) spawnSync('tar', ['-xzf', tgz], { cwd: dir, shell: win }); }
  const f = path.join(dir, 'package', path.normalize(m[3]));
  return f.startsWith(dir) && existsSync(f) ? readFileSync(f) : null;
}
/** A file from the web, or from npm when its CDN can't be reached. */
export async function fromWeb(url) {
  if (await reachable(new URL(url).origin)) { const r = await fetch(url); if (r.ok) return Buffer.from(await r.arrayBuffer()); }
  return fromNpm(url);
}
