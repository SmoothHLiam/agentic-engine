#!/usr/bin/env node
// Opens a 3D HTML page in the Agentic Engine editor, connected to the file on disk:
//
//   node open.mjs page.html          open one page (and the files it uses)
//   node open.mjs my-game/           open a folder
//   node open.mjs page.html --no-browser --port 5190
//
// Saving in the editor writes the file. When the file changes on disk, the editor shows the change.
// Needs Node 18 or newer and nothing else. It only listens on this computer.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = 'https://smoothhliam.github.io/agentic-engine/';
const TEXT = /\.(html?|m?js|css|json|txt|md|glsl|csv|xml|gltf|svg)$/i, SKIP = /^(node_modules|dist-types|Thumbs\.db|\..*)$/;
const KINDS = /\.(html?|m?js|css|json|txt|md|glsl|csv|xml|gltf|svg|png|jpe?g|gif|webp|avif|hdr|glb|bin|mp3|wav|ogg|m4a|woff2?|ttf|otf|wasm|mp4|webm)$/i;
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', txt: 'text/plain; charset=utf-8' };

const args = process.argv.slice(2), flag = (n) => { const i = args.indexOf(n); return i < 0 ? null : args.splice(i, n === '--port' ? 2 : 1)[1] ?? true; };
if (flag('--help') || flag('-h')) { console.log('node open.mjs <page.html or folder> [--port 5190] [--no-browser]'); process.exit(0); }
let port = Number(flag('--port')) || 5190;
const quiet = !!flag('--no-browser'), target = path.resolve(args[0] ?? '.');
if (!existsSync(target)) { console.error(`There is nothing at ${target}`); process.exit(1); }

const single = statSync(target).isFile(), root = realpathSync(single ? path.dirname(target) : target);
const inside = (p) => { const r = path.relative(root, p); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
const slash = (p) => p.split(path.sep).join('/');

/** A page, and every file next to it that it (or a file it uses) names in quotes. */
function usedBy(file) {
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
function all(dir, out = []) { for (const e of readdirSync(dir, { withFileTypes: true })) { if (SKIP.test(e.name)) continue; const p = path.join(dir, e.name); if (e.isDirectory()) all(p, out); else if (e.isFile() && KINDS.test(e.name) && statSync(p).size < 60e6) out.push(p); if (out.length > 3000) { console.error('That folder has too many files. Open the folder that holds the page, or the page itself.'); process.exit(1); } } return out; }
/** The page to show first: scene markup beats three.js beats any page; index.html breaks ties. */
function pick(list) { const score = (f) => { const t = readFileSync(f, 'utf8'); return (/type=["']text\/ae-scene/.test(t) ? 100 : /three(\.min|\.module)?\.js|['"]three['"]|three@/.test(t) ? 50 : 0) + (/^index\.html?$/i.test(path.basename(f)) ? 10 : 0) - slash(path.relative(root, f)).split('/').length; }; return list.filter((f) => /\.html?$/i.test(f)).sort((a, b) => score(b) - score(a))[0]; }

const main = single ? realpathSync(target) : pick(all(root));
if (!main || !/\.html?$/i.test(main)) { console.error('Open an HTML page, or a folder that has one.'); process.exit(1); }
const files = new Map(); // relative path -> time last seen
const scan = () => { const list = single ? usedBy(main) : all(root); for (const f of list) { const k = slash(path.relative(root, f)); if (!files.has(k)) files.set(k, statSync(f).mtimeMs); } return list.map((f) => slash(path.relative(root, f))); };

// ---------------------------------------------------------------- the editor's own files

// Installed as a plugin, the built editor sits in the same repository. Otherwise it comes from the public site.
const here = path.dirname(fileURLToPath(import.meta.url)), docs = path.resolve(here, '../../../docs'), local = existsSync(path.join(docs, 'editor/editor.js')), cache = new Map();
async function site(p) {
  if (local) { const f = path.join(docs, path.normalize(p)); return f.startsWith(docs) && existsSync(f) && statSync(f).isFile() ? readFileSync(f) : null; }
  if (!cache.has(p)) { const r = await fetch(SITE + p); if (!r.ok) return null; cache.set(p, Buffer.from(await r.arrayBuffer())); }
  return cache.get(p);
}

// ---------------------------------------------------------------- the server

const clients = new Set(), send = (m) => { for (const c of clients) c.write(`data: ${JSON.stringify(m)}\n\n`); };
const body = (req) => new Promise((ok, no) => { const a = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > 80e6) { no(new Error('Too large')); req.destroy(); } else a.push(c); }); req.on('end', () => ok(Buffer.concat(a).toString('utf8'))); req.on('error', no); });

const server = createServer(async (req, res) => {
  const say = (code, text, type = 'text/plain; charset=utf-8', more = {}) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...more }); res.end(text); };
  try {
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '')) return say(403, 'Wrong host');
    const u = new URL(req.url, 'http://localhost'), p = decodeURIComponent(u.pathname).slice(1);
    // Only the editor's own tab may reach the project. Other sites can't, and neither can the page being
    // previewed, which runs in a sandboxed frame. That frame loads the engine from here, so anyone may read that.
    const from = req.headers['sec-fetch-site'], own = (!req.headers.origin || req.headers.origin === `http://${req.headers.host}`) && (!from || from === 'same-origin' || from === 'none');
    if (!own && (p.startsWith('__') || req.method !== 'GET')) return say(403, 'Only the editor may do that');
    if (p === '__project/files') { const list = scan(); return say(200, JSON.stringify({ name: single ? path.basename(main).replace(/\.html?$/i, '') : path.basename(root), main: slash(path.relative(root, main)), files: list.map((k) => { const b = readFileSync(path.join(root, k)); files.set(k, statSync(path.join(root, k)).mtimeMs); return TEXT.test(k) ? { path: k, text: b.toString('utf8') } : { path: k, base64: b.toString('base64') }; }) }), 'application/json'); }
    if (p === '__project/events') { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }); res.write(': open\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return; }
    if (p === '__project/file' && req.method === 'PUT') {
      const k = u.searchParams.get('path') ?? '', f = path.resolve(root, k);
      if (!inside(f) || !files.has(slash(path.relative(root, f))) || !TEXT.test(f)) return say(403, `${k} isn't part of this project`);
      const old = readFileSync(f, 'utf8'), text = await body(req);
      writeFileSync(f, old.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text);
      files.set(slash(path.relative(root, f)), statSync(f).mtimeMs);
      console.log(`Saved ${k}`);
      return say(200, 'Saved');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return say(405, 'Not allowed');
    const b = await site(p || 'index.html');
    return b ? say(200, b, TYPES[(p || 'index.html').split('.').pop()] ?? 'application/octet-stream', { 'Access-Control-Allow-Origin': '*' }) : say(404, 'Not found');
  } catch (e) { say(500, String(e?.message ?? e)); }
});

setInterval(() => {
  for (const [k, seen] of files) { let t; try { t = statSync(path.join(root, k)).mtimeMs; } catch { continue; } if (t === seen) continue; files.set(k, t); if (TEXT.test(k)) try { send({ path: k, text: readFileSync(path.join(root, k), 'utf8') }); } catch { /* still being written */ } }
}, 400).unref();

let tries = 0;
server.on('error', (e) => { if (e.code === 'EADDRINUSE' && tries++ < 20) server.listen(++port, '127.0.0.1'); else { console.error(e.message); process.exit(1); } });
server.on('listening', () => {
  const url = `http://localhost:${port}/?local`;
  console.log(`${slash(path.relative(process.cwd(), main)) || main} is open at ${url}\nSaving there writes the file. Changes to the file show up there. Ctrl+C to stop.`);
  if (quiet) return;
  const [cmd, a] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try { spawn(cmd, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* the address is printed above */ }
});
server.listen(port, '127.0.0.1');
