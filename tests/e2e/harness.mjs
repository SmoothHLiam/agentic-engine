// Starts the built site and a browser for the end-to-end tests.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const OUT = path.join(ROOT, 'tests/e2e/output');
export const PUBLIC = 'https://smoothhliam.github.io/agentic-engine/';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.glb': 'model/gltf-binary' };

async function fileFor(url) {
  const u = new URL(url, 'http://x');
  let p = decodeURIComponent(u.pathname);
  const from = p.startsWith('/fixtures/') ? [path.join(ROOT, 'tests/e2e'), p] : p.startsWith('/node_modules/') ? [ROOT, p] : [path.resolve(ROOT, process.env.AE_OUT || 'docs'), p.replace(/^\/agentic-engine/, '') || '/'];
  let f = path.join(from[0], path.normalize(from[1]));
  if (f.endsWith('/')) f += 'index.html';
  return { body: await readFile(f), type: TYPES[path.extname(f)] ?? 'application/octet-stream' };
}

export async function startServer() {
  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    try { const f = await fileFor(req.url); res.setHeader('Content-Type', f.type); res.end(f.body); } catch { res.statusCode = 404; res.end('Not found'); }
  });
  await new Promise((r) => server.listen(0, r));
  return { url: `http://localhost:${server.address().port}/`, close: () => server.close() };
}

/** Serves the CDN and GitHub Pages addresses that exported pages use from local files. */
export async function routeCdn(ctx) {
  const local = (rel) => async (route) => { try { const f = await fileFor(rel(new URL(route.request().url()))); await route.fulfill({ body: f.body, contentType: f.type, headers: { 'access-control-allow-origin': '*' } }); } catch { await route.fulfill({ status: 404, body: 'Not found' }); } };
  await ctx.route(PUBLIC + '**', local((u) => u.pathname));
  await ctx.route(/https:\/\/(cdn\.jsdelivr\.net\/npm|unpkg\.com)\/three@[^/]+\//, async (route) => {
    const u = new URL(route.request().url());
    const m = /three@([^/]+)\/(.*)$/.exec(u.pathname);
    const dir = m[1].startsWith('0.188') ? 'node_modules/three' : `node_modules/.three-versions/${m[1]}`;
    try { const b = await readFile(path.join(ROOT, dir, m[2])); await route.fulfill({ body: b, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } }); } catch { await route.fulfill({ status: 404, body: 'Not found: ' + u.pathname }); }
  });
  await ctx.route('https://cdnjs.cloudflare.com/ajax/libs/three.js/**', async (route) => {
    const m = /three\.js\/r?([^/]+)\/(.*)$/.exec(new URL(route.request().url()).pathname);
    try { const b = await readFile(path.join(ROOT, `node_modules/.three-versions/0.${m[1]}.0/build/${m[2]}`)); await route.fulfill({ body: b, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } }); } catch { await route.fulfill({ status: 404, body: 'Not found' }); }
  });
}

export async function launch(o = {}) {
  const { chromium } = require('playwright');
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--disable-component-update', '--disable-background-networking', ...(o.args ?? [])] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...(o.context ?? {}) });
  await routeCdn(ctx);
  return { browser, ctx };
}

/** Collects console errors and page errors, so a test can insist there were none. */
export function watch(page) {
  const log = { errors: [], all: [] };
  page.on('console', (m) => { log.all.push(`[${m.type()}] ${m.text()}`); if (m.type() === 'error') log.errors.push(m.text()); });
  page.on('pageerror', (e) => { log.errors.push('pageerror: ' + (e.stack ?? e.message)); log.all.push('pageerror: ' + e.message); });
  return log;
}
