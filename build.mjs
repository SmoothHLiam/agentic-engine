// Builds the site in docs/, which GitHub Pages serves as it is.
//   node build.mjs                 one build
//   node build.mjs --watch --serve rebuild on change and serve http://localhost:5173
import * as esbuild from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile, readdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

/** AE_OUT builds a second copy somewhere else, for testing a change beside the published site. */
const OUT = process.env.AE_OUT || 'docs', PUBLISH = OUT === 'docs';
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

/** Kept at the top of everything pages load, because exported pages carry this code with them. */
const notice = `/*! Agentic Engine, with three.js (MIT), Rapier (Apache-2.0) and fflate (MIT). Licences: https://smoothhliam.github.io/agentic-engine/licenses.txt */`;
const base = { bundle: true, metafile: true, minify: !dev, target: 'es2022', logLevel: 'warning', legalComments: 'none', define: { __PHYSICS_URL__: '""' }, sourcemap: false };

const jobs = [
  { entryPoints: ['node_modules/three/build/three.module.js'], outfile: `${RUNTIME}/three.js`, format: 'esm', banner: { js: notice } },
  { entryPoints: ['src/runtime/index.ts'], outfile: `${RUNTIME}/agentic-engine.js`, format: 'esm', banner: { js: notice }, plugins: [threeExternal] },
  { entryPoints: ['src/runtime/physics-backend.ts'], outfile: `${RUNTIME}/physics.js`, format: 'esm', banner: { js: notice }, plugins: [packWasm] },
  { entryPoints: ['src/runtime/standalone.ts'], outfile: `${RUNTIME}/standalone.js`, format: 'iife', banner: { js: notice }, logOverride: { 'empty-import-meta': 'silent' } },
  { entryPoints: ['src/runtime/standalone-physics.ts'], outfile: `${RUNTIME}/standalone-physics.js`, format: 'iife', banner: { js: notice }, plugins: [packWasm] },
  ...(existsSync('src/bridge/bridge.ts') ? [{ entryPoints: ['src/bridge/bridge.ts'], outfile: `${OUT}/editor/bridge.js`, format: 'iife', minify: true, supported: { 'template-literal': false } }] : []),
  { entryPoints: ['src/bridge/files.ts'], outfile: `${OUT}/editor/files.js`, format: 'iife', minify: true, supported: { 'template-literal': false } },
  ...(existsSync('src/bridge/overrides.ts') ? [{ entryPoints: ['src/bridge/overrides.ts'], outfile: `${OUT}/editor/overrides.js`, format: 'iife', minify: true, supported: { 'template-literal': false } }] : []),
  ...(existsSync('src/editor/main.tsx') ? [{ entryPoints: ['src/editor/main.tsx'], outdir: `${OUT}/editor`, entryNames: 'editor', chunkNames: 'chunks/[name]-[hash]', splitting: true, format: 'esm', jsx: 'automatic', jsxImportSource: 'preact', external: ['../fonts/*'] }] : []),
  ...(PUBLISH ? ['validate', 'standalone'].map((n) => ({ entryPoints: [`src/cli/${n}.ts`], outfile: `skills/agentic-engine/scripts/${n}.mjs`, format: 'esm', platform: 'node', minify: false, banner: { js: `// Built from src/cli/${n}.ts in the agentic-engine repository. Edit that file, then run \`npm run build\`.` } })) : []),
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

/** Every package that ended up in the site, with the licence it came with. */
async function licences(results) {
  const names = new Set(['inter-ui', '@fontsource/roboto-mono']);
  for (const r of results) for (const f of Object.keys(r.metafile.inputs)) { const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(f); if (m) names.add(m[1]); }
  const parts = [];
  for (const n of [...names].sort()) {
    const dir = `node_modules/${n}`, p = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')), file = (await readdir(dir)).find((f) => /^licen[cs]e/i.test(f));
    parts.push(`${'='.repeat(78)}\n${p.name} ${p.version}  (${p.license ?? 'see below'})\n${typeof p.homepage === 'string' ? p.homepage + '\n' : ''}${'='.repeat(78)}\n\n${readFileSync(file ? `${dir}/${file}` : p.license === 'Apache-2.0' ? 'node_modules/typescript/LICENSE' : missing(n), 'utf8').trim()}\n`);
  }
  await writeFile(`${OUT}/licenses.txt`, `Agentic Engine is built with the open source software and fonts below.\n\n${parts.join('\n')}`);
}
// Rapier's package names its licence without including it. TypeScript carries the same Apache text.
const missing = (n) => { throw new Error(`${n} has no licence file. Add its text to licences() in build.mjs.`); };

/** Browsers keep files for a while. A new address for each build makes them fetch it. */
async function stamp() {
  const h = createHash('sha256');
  for (const d of [`${OUT}/editor`, RUNTIME, `${OUT}/samples`]) for (const f of (await readdir(d, { recursive: true })).sort()) { const p = path.join(d, f); if ((await stat(p)).isFile()) h.update(f).update(readFileSync(p)); }
  const v = h.digest('hex').slice(0, 8), html = readFileSync(`${OUT}/index.html`, 'utf8');
  await writeFile(`${OUT}/index.html`, html.replace('"editor/editor.css"', `"editor/editor.css?v=${v}"`).replace('"editor/editor.js"', `"editor/editor.js?v=${v}"`));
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
  await licences(await Promise.all(jobs.map((j) => esbuild.build({ ...base, ...j }))));
  if (PUBLISH && existsSync('src/cli/docs.ts')) { await esbuild.build({ ...base, entryPoints: ['src/cli/docs.ts'], outfile: 'node_modules/.cache/ae-docs.mjs', format: 'esm', platform: 'node', minify: false }); await (await import(path.resolve('node_modules/.cache/ae-docs.mjs'))).default(); }
  await stamp();
  await sizes();
}
if (args.has('--serve')) serve(Number(process.env.PORT) || 5173);
