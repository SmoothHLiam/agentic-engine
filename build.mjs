// Builds the site in docs/, which GitHub Pages serves as it is.
//   node build.mjs                 one build
//   node build.mjs --watch --serve rebuild on change and serve http://localhost:5173
import * as esbuild from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile, readdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const OUT = 'docs';
const RUNTIME = `${OUT}/runtime/1`;
const args = new Set(process.argv.slice(2));
const dev = args.has('--watch');

/** Leaves 'three' to the page's import map while still bundling three/addons. */
const threeExternal = {
  name: 'three-external',
  setup(b) { b.onResolve({ filter: /^three$/ }, () => ({ path: 'three', external: true })); },
};

/** Rapier ships its WASM as 2 MB of base64. Gzipped first, it is well under half that. */
const packWasm = {
  name: 'pack-wasm',
  setup(b) {
    b.onLoad({ filter: /rapier3d-compat[\\/]rapier\.mjs$/ }, async (a) => {
      const src = await readFile(a.path, 'utf8');
      const re = /(\w+)\(\w+\.toByteArray\("([A-Za-z0-9+/=]{100000,})"\)\.buffer\)/;
      if (!re.test(src)) throw new Error('Rapier changed how it embeds its WASM; update packWasm in build.mjs.');
      const out = src.replace(re, (_, fn, b64) => `${fn}({module_or_path:yield __inflate("${gzipSync(Buffer.from(b64, 'base64'), { level: 9 }).toString('base64')}")})`);
      const inflate = 'const __inflate = async (b) => new Response(new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();\n';
      return { contents: inflate + out.replace(/\n\/\/# sourceMappingURL=.*$/, ''), loader: 'js' };
    });
  },
};

const base = { bundle: true, minify: !dev, target: 'es2022', logLevel: 'warning', legalComments: 'none', define: { __PHYSICS_URL__: '""' }, sourcemap: false };

const jobs = [
  { entryPoints: ['node_modules/three/build/three.module.js'], outfile: `${RUNTIME}/three.js`, format: 'esm' },
  { entryPoints: ['src/runtime/index.ts'], outfile: `${RUNTIME}/agentic-engine.js`, format: 'esm', plugins: [threeExternal] },
  { entryPoints: ['src/runtime/physics-backend.ts'], outfile: `${RUNTIME}/physics.js`, format: 'esm', plugins: [packWasm] },
  { entryPoints: ['src/runtime/standalone.ts'], outfile: `${RUNTIME}/standalone.js`, format: 'iife', logOverride: { 'empty-import-meta': 'silent' } },
  { entryPoints: ['src/runtime/standalone-physics.ts'], outfile: `${RUNTIME}/standalone-physics.js`, format: 'iife', plugins: [packWasm] },
  ...(existsSync('src/bridge/bridge.ts') ? [{ entryPoints: ['src/bridge/bridge.ts'], outfile: `${OUT}/editor/bridge.js`, format: 'iife', minify: true, supported: { 'template-literal': false } }] : []),
  { entryPoints: ['src/bridge/files.ts'], outfile: `${OUT}/editor/files.js`, format: 'iife', minify: true, supported: { 'template-literal': false } },
  ...(existsSync('src/bridge/overrides.ts') ? [{ entryPoints: ['src/bridge/overrides.ts'], outfile: `${OUT}/editor/overrides.js`, format: 'iife', minify: true, supported: { 'template-literal': false } }] : []),
  ...(existsSync('src/editor/main.tsx') ? [{ entryPoints: ['src/editor/main.tsx'], outdir: `${OUT}/editor`, entryNames: 'editor', chunkNames: 'chunks/[name]-[hash]', splitting: true, format: 'esm', jsx: 'automatic', jsxImportSource: 'preact', external: ['../fonts/*'] }] : []),
  ...(existsSync('src/cli/validate.ts') ? [{ entryPoints: ['src/cli/validate.ts'], outfile: 'skills/agentic-engine/scripts/validate.mjs', format: 'esm', platform: 'node', minify: false, banner: { js: '// Built from src/cli/validate.ts in the agentic-engine repository. Edit that file, then run `npm run build`.' } }] : []),
];

async function copyStatic() {
  await mkdir(`${OUT}/fonts`, { recursive: true });
  const inter = 'node_modules/inter-ui/Inter (web)';
  for (const f of ['Inter-Regular', 'Inter-SemiBold', 'Inter-Italic']) await cp(`${inter}/${f}.woff2`, `${OUT}/fonts/${f}.woff2`);
  for (const w of ['400', '700']) await cp(`node_modules/@fontsource/roboto-mono/files/roboto-mono-latin-${w}-normal.woff2`, `${OUT}/fonts/RobotoMono-${w}.woff2`);
  if (existsSync('static')) await cp('static', OUT, { recursive: true });
  if (existsSync('samples')) await cp('samples', `${OUT}/samples`, { recursive: true });
  await writeFile(`${OUT}/.nojekyll`, '');
}

async function sizes() {
  for (const d of [RUNTIME, `${OUT}/editor`]) {
    if (!existsSync(d)) continue;
    for (const f of (await readdir(d)).sort()) {
      const p = path.join(d, f), s = await stat(p);
      if (s.isFile()) console.log(`${(s.size / 1024).toFixed(0).padStart(6)} KB  ${(gzipSync(readFileSync(p)).length / 1024).toFixed(0).padStart(5)} KB gz  ${p}`);
    }
  }
}

function serve(port) {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm' };
  createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/agentic-engine/, '');
    if (p.endsWith('/') || p === '') p += 'index.html';
    const file = path.join(OUT, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
    // The same header GitHub Pages sends, so the sandboxed Game view can load the engine.
    res.setHeader('Access-Control-Allow-Origin', '*');
    try { const d = await readFile(file); res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream'); res.setHeader('Cache-Control', 'no-store'); res.end(d); } catch { res.statusCode = 404; res.end('Not found'); }
  }).listen(port, () => console.log(`http://localhost:${port}/`));
}

if (!dev) await rm(OUT, { recursive: true, force: true });
await copyStatic();
if (dev) {
  for (const j of jobs) { const c = await esbuild.context({ ...base, ...j }); await c.watch(); }
} else {
  await Promise.all(jobs.map((j) => esbuild.build({ ...base, ...j })));
  if (existsSync('src/cli/docs.ts')) { await esbuild.build({ ...base, entryPoints: ['src/cli/docs.ts'], outfile: 'node_modules/.cache/ae-docs.mjs', format: 'esm', platform: 'node', minify: false }); await (await import(path.resolve('node_modules/.cache/ae-docs.mjs'))).default(); }
  await sizes();
}
if (args.has('--serve')) serve(Number(process.env.PORT) || 5173);
