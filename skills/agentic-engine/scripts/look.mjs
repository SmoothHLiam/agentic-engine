#!/usr/bin/env node
// Opens a page in a headless Chrome, waits, and saves what it looks like. Prints console errors.
//
//   node look.mjs page.html                       writes page.png beside the page
//   node look.mjs page.html shot.png --wait 5 --size 390x844
//   node look.mjs page.html play.png --keys "d:1.5,space:0.2,d:1"     holds keys for some seconds of the page's time
//   node look.mjs page.html after.png --click 640,360                 clicks a point first
//   node look.mjs page.html --eval "document.title"                   prints a value
//   node look.mjs page.html --objects                                 also lists everything the page draws
//   node look.mjs page.html --same before.html                        says whether both pages draw the same things
//
// The last two hold time and random numbers still, so a page that moves can be compared with itself.
//
// Needs Node 18 or newer and Chrome, Edge or Chromium (or CHROME=/path/to/it).
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args.splice(i, 2)[1]; }, flag = (n) => { const i = args.indexOf(n); return i >= 0 && !!args.splice(i, 1); };
const wait = Number(opt('--wait', 3)), [w, h] = opt('--size', '1280x720').split('x').map(Number), keys = opt('--keys', ''), click = opt('--click', ''), code = opt('--eval', ''), same = opt('--same', ''), other = same && path.resolve(same), objects = flag('--objects');
const file = args[0] && path.resolve(args[0]);
const help = !file || /^--?h(elp)?$/.test(args[0]);
if (other && !existsSync(other)) { console.error(`There is nothing at ${other}`); process.exit(1); }
if (help || !existsSync(file)) { console.error(help ? 'node look.mjs <page.html> [out.png] [--wait 3] [--size 1280x720] [--keys "d:1,space:0.2"] [--click x,y] [--eval code] [--objects] [--same other.html]' : `There is nothing at ${file}`); process.exit(help && file ? 0 : 1); }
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
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', glb: 'model/gltf-binary', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg' }, servers = [];
const serve = async (root) => { const server = createServer((req, res) => { const p = path.join(root, path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname))); if (!p.startsWith(root) || !existsSync(p) || !statSync(p).isFile()) { res.statusCode = 404; res.end(); return; } res.setHeader('Content-Type', TYPES[p.split('.').pop().toLowerCase()] ?? 'application/octet-stream'); res.end(readFileSync(p)); }); servers.push(server); await new Promise((r) => server.listen(0, '127.0.0.1', r)); return server.address().port; };

const profile = mkdtempSync(path.join(tmpdir(), 'ae-look-'));
const child = spawn(chrome, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--hide-scrollbars', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let ending = false;
const finish = async (result) => {
  if (ending) return;
  ending = true;
  servers.forEach((s) => s.close());
  // Chrome writes to its profile until it is gone, so wait for that before removing it.
  const gone = new Promise((r) => (child.exitCode !== null || child.signalCode ? r() : child.once('exit', r)));
  send('Browser.close').catch(() => {});
  await Promise.race([gone, sleep(3)]); child.kill('SIGKILL'); await Promise.race([gone, sleep(1)]);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* still in use */ }
  process.exit(result);
};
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
const short = (f) => { const r = path.relative(process.cwd(), f); return !r || r.startsWith('..') ? f : r; };
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

/** Runs in the page before its own code: holds time and chance still, and can list what three.js draws. */
const STILL = `(() => {
  let seed = 7;
  Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  performance.now = () => 0; Date.now = () => 1.7e12;
  const raf = window.requestAnimationFrame; window.requestAnimationFrame = (f) => raf.call(window, () => f(0));
  const drawn = new Map(), n = (x) => +(+x).toFixed(3) || 0, v = (a) => a.map(n).join(' '), hex = (c) => '#' + c.getHexString();
  (window.__THREE_DEVTOOLS__ ??= new EventTarget()).addEventListener('observe', ({ detail: r }) => { if (!r?.domElement || typeof r.render !== 'function') return; const f = r.render; r.render = function (s, c) { if (s?.isScene && c?.isCamera) drawn.set(s, c); return f.apply(this, arguments); }; });
  const look = (m) => [m.type.replace(/^Mesh|Material$/g, ''), m.color && hex(m.color), m.emissive && m.emissive.getHex() && 'glow ' + hex(m.emissive) + ' x' + n(m.emissiveIntensity), m.roughness !== undefined && 'rough ' + n(m.roughness), m.metalness && 'metal ' + n(m.metalness), m.opacity < 1 && 'opacity ' + n(m.opacity), m.wireframe && 'wireframe', m.map && 'textured'].filter(Boolean).join(' ');
  const shape = (g) => { if (!g.attributes?.position) return g.type; if (!g.boundingBox) g.computeBoundingBox(); const b = g.boundingBox, a = b.min.toArray(), z = b.max.toArray(); return (g.type.replace(/(Buffer)?Geometry$/, '') || 'Shape') + ' ' + v(z.map((x, i) => x - a[i])) + ' (' + g.attributes.position.count + ' points)'; };
  window.__drawn = () => {
    let best = null, most = -1;
    for (const [s, c] of drawn) { let k = 0; s.traverse(() => k++); if (k > most) { most = k; best = [s, c]; } }
    if (!best) return null;
    const [scene, cam] = best, out = [], add = (what, o, name) => { const e = o ? o.matrixWorld.elements : [], p = o && o.position.clone(), q = o && o.quaternion.clone(), s = o && o.scale.clone(); let where = ''; if (o) { o.matrixWorld.decompose(p, q, s); const r = o.rotation.clone().setFromQuaternion(q), t = [r.x, r.y, r.z].map((x) => (x * 180) / Math.PI); where = ' at ' + v(p.toArray()) + (t.some((x) => Math.abs(x) > 0.01) ? ' turned ' + t.map((x) => +x.toFixed(1) || 0).join(' ') : '') + (s.toArray().some((x) => Math.abs(x - 1) > 0.001) ? ' scaled ' + v(s.toArray()) : ''); } out.push({ what, m: [...e], text: what + where + (name ? ' "' + name + '"' : '') }); };
    scene.updateMatrixWorld(true); cam.updateMatrixWorld();
    add('Camera' + (cam.fov ? ' fov ' + n(cam.fov) : ''), cam);
    if (scene.background?.isColor) add('Background ' + hex(scene.background)); else if (scene.background) add('Background picture');
    if (scene.fog) add('Fog ' + hex(scene.fog.color) + ' ' + v([scene.fog.near ?? scene.fog.density, scene.fog.far ?? 0]));
    scene.traverseVisible((o) => {
      let name = o.name; for (let p = o.parent; !name && p && p !== scene; p = p.parent) name = p.name;
      if (o.isLight) add([o.type, hex(o.color), 'intensity ' + n(o.intensity), o.distance && 'range ' + n(o.distance), o.angle && 'angle ' + n(o.angle), o.castShadow && 'shadows', o.target && 'aimed at ' + v(o.target.getWorldPosition(o.position.clone()).toArray())].filter(Boolean).join(' '), o, name);
      else if (o.isMesh || o.isLine || o.isPoints || o.isSprite) add([o.type, o.isSprite ? '' : shape(o.geometry), [].concat(o.material).map(look).join(' + '), o.isInstancedMesh && 'x' + o.count + ' ' + n(o.instanceMatrix.array.reduce((a, x, i) => a + x * ((i % 7) + 1), 0)), o.castShadow && 'casts', o.receiveShadow && 'receives'].filter(Boolean).join(' '), o, name);
    });
    return out;
  };
})()`;

/**
 * Runs in the page before its own code: lets the page's clock be moved by hand. Playing three seconds then
 * takes as long as the page needs to work out 180 frames, however slowly this computer would draw them.
 */
const STEP = `(() => {
  const raf = window.requestAnimationFrame.bind(window), later = window.setTimeout.bind(window), real = performance.now.bind(performance), day = Date.now.bind(Date), frames = new Map(), timers = new Map();
  let at = null, ahead = 0, id = 1e6, draw = true;
  const now = () => at ?? real() + ahead, run = (f, ...a) => { try { typeof f === 'function' ? f(...a) : (0, eval)(f); } catch (e) { window.reportError ? reportError(e) : console.error(e); } };
  performance.now = now; Date.now = () => Math.round(day() - real() + now());
  window.requestAnimationFrame = (f) => { const k = ++id; frames.set(k, f); raf(() => { if (at === null && frames.delete(k)) run(f, now()); }); return k; };
  window.cancelAnimationFrame = (k) => { frames.delete(k); };
  const fire = (k) => { const t = timers.get(k); if (!t) return; if (t.every === null) timers.delete(k); else t.at = now() + Math.max(4, t.every); run(t.f, ...t.a); if (t.every !== null && at === null && timers.has(k)) later(() => at === null && fire(k), Math.max(4, t.every)); };
  const timer = (every) => (f, ms = 0, ...a) => { const k = ++id; timers.set(k, { f, a, at: now() + (Number(ms) || 0), every: every ? Number(ms) || 0 : null }); later(() => { if (at === null) fire(k); }, ms); return k; };
  window.setTimeout = timer(false); window.setInterval = timer(true);
  window.clearTimeout = window.clearInterval = (k) => { timers.delete(k); };
  (window.__THREE_DEVTOOLS__ ??= new EventTarget()).addEventListener('observe', ({ detail: r }) => { if (!r?.domElement || typeof r.render !== 'function') return; const f = r.render; r.render = function (s, c) { if (draw) return f.apply(this, arguments); s?.updateMatrixWorld?.(); if (c && !c.parent) c.updateMatrixWorld?.(); }; });
  window.__play = async (seconds) => {
    at = now();
    const n = Math.max(1, Math.round(seconds * 60));
    for (let i = 1; i <= n; i++) {
      at += 1000 / 60; draw = i === n;
      for (const [k, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (t.at <= at) fire(k);
      const list = [...frames]; frames.clear();
      for (const [, f] of list) run(f, at);
      if (i % 6 === 0) await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
    }
    draw = true;
  };
})()`;

/** Opens a page, waits, and leaves it ready to be looked at. */
async function show(f) {
  heard.length = 0;
  await send('Page.navigate', { url: `http://127.0.0.1:${await serve(path.dirname(f))}/${encodeURIComponent(path.basename(f))}` });
  // Count from when the page's scripts have run, not from the first byte.
  for (let i = 0; i < 100 && (await send('Runtime.evaluate', { expression: 'document.readyState' })).result.value !== 'complete'; i++) await sleep(0.2);
  await sleep(wait);
}
const drawn = async (f) => { const list = (await send('Runtime.evaluate', { expression: 'window.__drawn?.()', returnByValue: true })).result.value; if (!list) { console.error(`${path.basename(f)} hasn't drawn a three.js scene.`); console.error(heard.join('\n')); await finish(1); } return list; };

try {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Log.enable'), send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 })]);
  await send('Fetch.enable', { patterns: [...(existsSync(path.join(docs, 'runtime/1/agentic-engine.js')) ? [SITE + '*'] : []), ...CDNS].map((urlPattern) => ({ urlPattern })) });
  if (other || objects || keys) await send('Page.addScriptToEvaluateOnNewDocument', { source: other || !keys ? STILL : STEP + (objects ? ';' + STILL.replace(/let seed[^]*?f\(0\)\);\n/, '') : '') });
  await show(file);
  if (other) {
    const a = await drawn(file), bad = heard.filter((x) => x.startsWith('error')), wrong = [...bad];
    await show(other);
    const b = await drawn(other), left = [...b], extra = a.filter((x) => { const i = left.findIndex((y) => y.what === x.what && y.m.every((k, j) => Math.abs(k - x.m[j]) < 0.005)); if (i >= 0) left.splice(i, 1); return i < 0; });
    const tell = (f, list) => { if (list.length) console.log(`Only in ${short(f)}:\n${list.slice(0, 40).map((x) => '  ' + x.text).join('\n')}${list.length > 40 ? `\n  and ${list.length - 40} more` : ''}`); };
    if (extra.length + left.length) { tell(file, extra); tell(other, left); } else console.log(`Same. Both draw the same ${a.length} things (objects, lights, camera, background).`);
    if (wrong.length) console.log(`${path.basename(file)}:\n${wrong.join('\n')}`);
    await finish(extra.length + left.length + wrong.length ? 1 : 0);
  }
  if (click) { const [x, y] = click.split(',').map(Number); for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }); await sleep(0.6); }
  const CODES = { space: ['Space', ' ', 32], up: ['ArrowUp', 'ArrowUp', 38], down: ['ArrowDown', 'ArrowDown', 40], left: ['ArrowLeft', 'ArrowLeft', 37], right: ['ArrowRight', 'ArrowRight', 39], enter: ['Enter', 'Enter', 13], shift: ['ShiftLeft', 'Shift', 16], escape: ['Escape', 'Escape', 27] };
  for (const k of keys.split(',').filter(Boolean)) {
    // "d+space:0.4" holds both.
    const [names, t = '0.2'] = k.trim().split(':'), list = names.split('+').map((n) => CODES[n.toLowerCase()] ?? [/^\d$/.test(n) ? `Digit${n}` : `Key${n.toUpperCase()}`, n.toLowerCase(), n.toUpperCase().charCodeAt(0)]);
    for (const [c, key, vk] of list) await send('Input.dispatchKeyEvent', { type: 'keyDown', code: c, key, windowsVirtualKeyCode: vk, text: key.length === 1 ? key : undefined });
    await send('Runtime.evaluate', { expression: `window.__play(${Number(t) || 0.2})`, awaitPromise: true });
    for (const [c, key, vk] of list) await send('Input.dispatchKeyEvent', { type: 'keyUp', code: c, key, windowsVirtualKeyCode: vk });
  }
  if (code) { const r = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true }); console.log(r.exceptionDetails ? `eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}` : typeof r.result.value === 'string' ? r.result.value : JSON.stringify(r.result.value, null, 2)); }
  if (objects) { const list = await drawn(file); console.log(list.slice(0, 300).map((x) => x.text).join('\n') + (list.length > 300 ? `\nand ${list.length - 300} more` : '')); }
  writeFileSync(out, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  console.log(`Saved ${short(out)} (${w}x${h}, after ${wait}s)`);
  console.log(heard.length ? heard.join('\n') : 'No errors or warnings in the console.');
  finish(heard.some((x) => x.startsWith('error')) ? 1 : 0);
} catch (e) { console.error(e.message); finish(1); }
