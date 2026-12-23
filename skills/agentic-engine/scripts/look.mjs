#!/usr/bin/env node
// Opens a page in a headless Chrome, waits, and saves what it looks like. Prints console errors.
//
//   node look.mjs page.html                       writes page.png beside the page
//   node look.mjs page.html shot.png --wait 5 --size 390x844
//   node look.mjs page.html play.png --keys "d:1.5,space:0.2,d:1"     holds keys for some seconds
//   node look.mjs page.html after.png --click 640,360                 clicks a point first
//   node look.mjs page.html --eval "document.title"                   prints a value
//
// Needs Node 18 or newer and Chrome, Edge or Chromium (or CHROME=/path/to/it).
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args.splice(i, 2)[1]; };
const wait = Number(opt('--wait', 3)), [w, h] = opt('--size', '1280x720').split('x').map(Number), keys = opt('--keys', ''), click = opt('--click', ''), code = opt('--eval', '');
const file = args[0] && path.resolve(args[0]);
if (!file || !existsSync(file)) { console.error(file ? `There is nothing at ${file}` : 'node look.mjs <page.html> [out.png] [--wait 3] [--size 1280x720] [--keys "d:1,space:0.2"] [--click x,y] [--eval code]'); process.exit(1); }
const out = path.resolve(args[1] ?? file.replace(/\.html?$/i, '') + '.png');

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const pf = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean), list = process.platform === 'darwin' ? ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`) : process.platform === 'win32' ? pf.flatMap((d) => [`${d}\\Google\\Chrome\\Application\\chrome.exe`, `${d}\\Microsoft\\Edge\\Application\\msedge.exe`]) : ['/opt/pw-browsers/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/snap/bin/chromium'];
  for (const p of list) if (existsSync(p) && statSync(p).isFile()) return p;
  // Browsers that Playwright downloaded.
  const roots = [process.env.PLAYWRIGHT_BROWSERS_PATH, path.join(homedir(), '.cache/ms-playwright'), path.join(homedir(), 'Library/Caches/ms-playwright'), process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'ms-playwright')].filter((r) => r && existsSync(r));
  for (const r of roots) for (const d of readdirSync(r).filter((x) => /^chromium/.test(x)).sort().reverse()) for (const sub of ['chrome-linux/chrome', 'chrome-linux64/chrome', 'chrome-linux/headless_shell', 'chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-win/chrome.exe', 'chrome-win64/chrome.exe']) if (existsSync(path.join(r, d, sub))) return path.join(r, d, sub);
  for (const n of ['google-chrome', 'chromium', 'chrome', 'msedge']) { const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [n], { encoding: 'utf8' }); if (r.status === 0 && r.stdout.trim()) return r.stdout.trim().split('\n')[0]; }
  return null;
}
const chrome = findChrome();
if (!chrome) { console.error('No Chrome, Edge or Chromium found. Set CHROME to its path, or ask the person to open the page and describe it.'); process.exit(2); }

// The page's folder, served so that its own files load.
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', glb: 'model/gltf-binary', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg' }, root = path.dirname(file);
const server = createServer((req, res) => { const p = path.join(root, path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname))); if (!p.startsWith(root) || !existsSync(p) || !statSync(p).isFile()) { res.statusCode = 404; res.end(); return; } res.setHeader('Content-Type', TYPES[p.split('.').pop().toLowerCase()] ?? 'application/octet-stream'); res.end(readFileSync(p)); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const profile = mkdtempSync(path.join(tmpdir(), 'ae-look-'));
const child = spawn(chrome, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--hide-scrollbars', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const finish = (code2) => { child.kill(); server.close(); try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { /* still in use */ } process.exit(code2); };
child.on('error', (e) => { console.error(`Couldn't start ${chrome}: ${e.message}`); finish(2); });
setTimeout(() => { console.error('The page took too long.'); finish(1); }, (wait + 60) * 1000).unref();

// Chrome's own debugging protocol, over a pipe.
let buf = '', id = 0, session;
const asks = new Map(), heard = [];
child.stdio[4].on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\0')) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)); if (m.id) { asks.get(m.id)?.(m); asks.delete(m.id); } else on(m); } });
const send = (method, params = {}) => new Promise((ok, no) => { const n = ++id; asks.set(n, (m) => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result))); child.stdio[3].write(JSON.stringify({ id: n, method, params, ...(session ? { sessionId: session } : {}) }) + '\0'); });
const say = (level, text) => { const t = `${level}: ${text}`.slice(0, 600); if (!heard.includes(t)) heard.push(t); };

// Before the engine is on the web, or without a network, use the copy next to this skill.
const SITE = 'https://smoothhliam.github.io/agentic-engine/', docs = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs');

// Cloud sandboxes often block script CDNs but allow npm, which has the same files.
const CDNS = ['https://cdn.jsdelivr.net/npm/*', 'https://unpkg.com/*', 'https://cdnjs.cloudflare.com/ajax/libs/three.js/*'], open = {};
const reachable = (origin) => (open[origin] ??= fetch(origin, { method: 'HEAD', signal: AbortSignal.timeout(5000) }).then(() => true, () => false));
function fromNpm(url) {
  const c = /cdnjs[^/]*\/ajax\/libs\/three\.js\/r?(?:0\.)?(\d+)(?:\.0)?\/(.+)$/.exec(url), m = c ? [0, 'three', `0.${c[1]}.0`, `build/${c[2]}`] : /^https:\/\/[^/]+\/(?:npm\/)?((?:@[^/@]+\/)?[^/@]+)@([^/]+)\/([^?#]+)/.exec(url);
  if (!m) return null;
  const dir = path.join(tmpdir(), 'ae-npm', `${m[1]}@${m[2]}`.replace(/[^\w.@-]/g, '_')), win = process.platform === 'win32';
  if (!existsSync(path.join(dir, 'package'))) { mkdirSync(dir, { recursive: true }); spawnSync('npm', ['pack', `${m[1]}@${m[2]}`, '--silent'], { cwd: dir, shell: win }); const tgz = readdirSync(dir).find((f) => f.endsWith('.tgz')); if (tgz) spawnSync('tar', ['-xzf', tgz], { cwd: dir, shell: win }); }
  const f = path.join(dir, 'package', path.normalize(m[3]));
  return f.startsWith(dir) && existsSync(f) ? readFileSync(f) : null;
}
const give = (requestId, body, type = 'text/javascript') => send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: type }, { name: 'Access-Control-Allow-Origin', value: '*' }], body: body.toString('base64') });
async function answer({ requestId, request: { url } }) {
  if (url.startsWith(SITE)) { const f = path.join(docs, new URL(url).pathname.replace('/agentic-engine/', '')); if (existsSync(f)) return give(requestId, readFileSync(f)); } else if (!(await reachable(new URL(url).origin))) { const b = fromNpm(url); if (b) return give(requestId, b, /\.css$/.test(url) ? 'text/css' : undefined); }
  return send('Fetch.continueRequest', { requestId });
}

function on(m) {
  if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; say('error', `${d.exception?.description ?? d.text}${d.url && !d.exception?.description?.includes(':') ? ` (${path.basename(d.url)}:${d.lineNumber + 1})` : ''}`); }
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(m.params.type)) { const f = m.params.stackTrace?.callFrames.find((x) => x.url.includes('127.0.0.1')); say(m.params.type, m.params.args.map((a) => a.value ?? a.description ?? '').join(' ') + (f ? ` (line ${f.lineNumber + 1})` : '')); }
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon/.test(m.params.entry.url ?? '')) say('error', `${m.params.entry.text} ${m.params.entry.url ?? ''}`);
  if (m.method === 'Fetch.requestPaused') void answer(m.params).catch(() => {});
}
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

try {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Log.enable'), send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 })]);
  await send('Fetch.enable', { patterns: [...(existsSync(path.join(docs, 'runtime/1/agentic-engine.js')) ? [SITE + '*'] : []), ...CDNS].map((urlPattern) => ({ urlPattern })) });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/${encodeURIComponent(path.basename(file))}` });
  // Count from when the page's scripts have run, not from the first byte.
  for (let i = 0; i < 100 && (await send('Runtime.evaluate', { expression: 'document.readyState' })).result.value !== 'complete'; i++) await sleep(0.2);
  await sleep(wait);
  if (click) { const [x, y] = click.split(',').map(Number); for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }); await sleep(0.6); }
  const CODES = { space: ['Space', ' ', 32], up: ['ArrowUp', 'ArrowUp', 38], down: ['ArrowDown', 'ArrowDown', 40], left: ['ArrowLeft', 'ArrowLeft', 37], right: ['ArrowRight', 'ArrowRight', 39], enter: ['Enter', 'Enter', 13], shift: ['ShiftLeft', 'Shift', 16], escape: ['Escape', 'Escape', 27] };
  for (const k of keys.split(',').filter(Boolean)) {
    // "d+space:0.4" holds both.
    const [names, t = '0.2'] = k.trim().split(':'), list = names.split('+').map((n) => CODES[n.toLowerCase()] ?? [/^\d$/.test(n) ? `Digit${n}` : `Key${n.toUpperCase()}`, n.toLowerCase(), n.toUpperCase().charCodeAt(0)]);
    for (const [c, key, vk] of list) await send('Input.dispatchKeyEvent', { type: 'keyDown', code: c, key, windowsVirtualKeyCode: vk, text: key.length === 1 ? key : undefined });
    await sleep(Number(t));
    for (const [c, key, vk] of list) await send('Input.dispatchKeyEvent', { type: 'keyUp', code: c, key, windowsVirtualKeyCode: vk });
  }
  if (code) { const r = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true }); console.log(r.exceptionDetails ? `eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}` : typeof r.result.value === 'string' ? r.result.value : JSON.stringify(r.result.value, null, 2)); }
  writeFileSync(out, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  console.log(`Saved ${path.relative(process.cwd(), out) || out} (${w}x${h}, after ${wait}s)`);
  console.log(heard.length ? heard.join('\n') : 'No errors or warnings in the console.');
  finish(heard.some((x) => x.startsWith('error')) ? 1 : 0);
} catch (e) { console.error(e.message); finish(1); }
