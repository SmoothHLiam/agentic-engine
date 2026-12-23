// Opening, saving, exporting and sharing.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { launch, ROOT, startServer, watch } from './harness.mjs';

let server, browser, ctx, dir;
before(async () => { server = await startServer(); ({ browser, ctx } = await launch({ context: { permissions: ['clipboard-read', 'clipboard-write'] } })); dir = await mkdtemp(path.join(tmpdir(), 'ae-io-')); });
after(async () => { await browser?.close(); server?.close(); await rm(dir, { recursive: true, force: true }); });

const PAGE = `<!DOCTYPE html>
<html><head><title>Little Page</title>
<script type="importmap">{ "imports": { "three": "https://smoothhliam.github.io/agentic-engine/runtime/1/three.js", "agentic-engine": "https://smoothhliam.github.io/agentic-engine/runtime/1/agentic-engine.js" } }</script></head>
<body>
<script type="text/ae-scene">
<scene name="Main">
  <object name="Main Camera" position="0 2 8"><Camera/></object>
  <object name="Sun" rotation="-50 30 0"><Light type="directional"/></object>
  <object name="Box" position="0 0.5 0"><MeshFilter mesh="cube"/><MeshRenderer material="Red"/><Rigidbody/><BoxCollider/><Tag/></object>
</scene>
</script>
<script type="text/ae-scene" hidden></script>
<script type="module">
import { Behaviour, register } from 'agentic-engine';
register(class Tag extends Behaviour { start() { document.title = 'Running ' + this.gameObject.name; } });
</script>
</body></html>`.replace('<script type="text/ae-scene" hidden></script>\n', '').replace('<object name="Main Camera"', '<assets><material name="Red" color="#CC3322"/></assets>\n  <object name="Main Camera"');
const LIVE = await readFile(path.join(ROOT, 'tests/e2e/fixtures/live/modern.html'), 'utf8');

async function editor(q = '?src=/fixtures/blank.html') { const page = await ctx.newPage(), log = watch(page); await page.goto(server.url + q); await page.waitForFunction(() => window.ed?.project && document.querySelector('.menubar, .mb, [class*=menu]')); return { page, log }; }
const drop = (page, files) => page.evaluate((files) => { const dt = new DataTransfer(); for (const [n, t] of files) dt.items.add(new File([t], n)); const el = document.querySelector('.dock'); for (const k of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(k, { dataTransfer: dt, bubbles: true, cancelable: true })); }, files);
const ready = (page, main) => page.waitForFunction((m) => ed.project.main === m && ed.backend && (ed.backend.kind === 'native' || ed.backend.ready), main, { timeout: 20000 });
/** Builds through the Export window and returns the downloaded file. */
async function build(page, label) { await page.click('button:has-text("Export")'); await page.click(`[role=radio]:has-text("${label}") >> nth=0`); const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('button:text-is("Build")')]); const f = path.join(dir, `${Date.now()}-${d.suggestedFilename()}`); await d.saveAs(f); await page.keyboard.press('Escape'); return { name: d.suggestedFilename(), bytes: await readFile(f), file: f }; }
/** Runs a page with the network off (or on) and reports its title and errors. */
async function run(html, offline, title) { const c = await browser.newContext(), page = await c.newPage(), log = watch(page); if (offline) await c.route('**', (r) => (r.request().url() === 'http://alone.test/' ? r.fulfill({ contentType: 'text/html', body: html }) : r.request().url().startsWith('data:') || r.request().url().startsWith('blob:') ? r.continue() : r.abort())); else { const { routeCdn } = await import('./harness.mjs'); await routeCdn(c); await c.route('http://alone.test/', (r) => r.fulfill({ contentType: 'text/html', body: html })); } await page.goto('http://alone.test/'); await page.waitForFunction((t) => document.title === t && document.querySelector('canvas'), title, { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(400); const out = await page.evaluate(() => ({ title: document.title, canvas: !!document.querySelector('canvas') })); const shot = await page.screenshot(); await c.close(); return { ...out, errors: log.errors.filter((e) => !/ERR_FAILED|favicon/.test(e)), shot }; }

describe('files', { concurrency: 3 }, () => {
test('drops an engine page in and exports it every way', async () => {
  const { page, log } = await editor();
  await drop(page, [['little.html', PAGE]]); await ready(page, 'little.html');
  assert.deepEqual(await page.evaluate(() => ed.backend.roots.map((n) => n.name)), ['Main Camera', 'Sun', 'Box']);
  const [html, alone, zip, glb] = [await build(page, 'HTML'), await build(page, 'Standalone HTML'), await build(page, 'ZIP'), await build(page, 'glTF')];
  assert.equal(html.name, 'little.html'); assert.equal(html.bytes.toString('utf8'), PAGE, 'exported HTML is the file itself');
  assert.equal(strFromU8(unzipSync(zip.bytes)['little.html']), PAGE);
  assert.equal(glb.bytes.subarray(0, 4).toString(), 'glTF');
  const json = JSON.parse(glb.bytes.subarray(20, 20 + glb.bytes.readUInt32LE(12)).toString());
  assert.ok(json.nodes.some((n) => n.name === 'Box') && json.materials.some((m) => m.name === 'Red'), 'names survive');
  const [a, b] = await Promise.all([run(PAGE, false, 'Running Box'), run(alone.bytes.toString('utf8'), true, 'Running Box')]);
  assert.deepEqual([a.title, a.canvas, a.errors], ['Running Box', true, []]);
  assert.deepEqual([b.title, b.canvas, b.errors], ['Running Box', true, []], 'the standalone file runs with no network');
  assert.deepEqual(log.errors, []);
  await page.close();
});

test('drops a three.js page in, edits it, and exports a standalone file', async () => {
  const { page, log } = await editor();
  await drop(page, [['cabin.html', LIVE]]); await ready(page, 'cabin.html');
  await page.evaluate(() => { const n = [...ed.backend.byId.values()].find((x) => x.name === 'Tree (6)'); ed.backend.setTransforms([{ id: n.id, position: [0, 0, 5] }]); });
  const alone = await build(page, 'Standalone HTML'), r = await run(alone.bytes.toString('utf8'), true, 'Forest Cabin');
  assert.deepEqual([r.title, r.canvas, r.errors], ['Forest Cabin', true, []]);
  assert.match(alone.bytes.toString('utf8'), /ae-edits/); assert.doesNotMatch(alone.bytes.toString('utf8'), /cdn\.jsdelivr/);
  const glb = await build(page, 'glTF');
  assert.equal(glb.bytes.subarray(0, 4).toString(), 'glTF');
  assert.deepEqual(log.errors, []);
  await page.close();
});

test('a folder of files: modules, styles, zip there and back', async () => {
  const { page } = await editor();
  const files = [['index.html', '<!DOCTYPE html><html><head><title>Parts</title><link rel="stylesheet" href="css/style.css"><script type="importmap">{"imports":{"three":"https://unpkg.com/three@0.188.0/build/three.module.js"}}</script></head><body><script type="module" src="js/main.js"></script></body></html>'], ['js/main.js', "import * as THREE from 'three';\nimport { makeBox, COLOR } from './parts/box.js';\nconst scene = new THREE.Scene();\nconst camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 100);\ncamera.position.z = 5;\nconst renderer = new THREE.WebGLRenderer();\nrenderer.setSize(innerWidth, innerHeight);\ndocument.body.append(renderer.domElement);\nconst left = makeBox(-1), right = makeBox(1);\nscene.add(left, right);\ndocument.title += COLOR;\nrenderer.setAnimationLoop(() => renderer.render(scene, camera));\n"], ['js/parts/box.js', "import * as THREE from 'three';\nexport const COLOR = 'red';\nexport function makeBox(x) {\n  const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ color: COLOR }));\n  box.position.x = x;\n  return box;\n}\n"], ['css/style.css', 'body { margin: 0; background: rgb(1, 2, 3); }']];
  await page.evaluate(async (files) => { const { zipSync, strToU8 } = await import('/node_modules/fflate/esm/browser.js'); const z = zipSync(Object.fromEntries(files.map(([n, t]) => ['game/' + n, strToU8(t)]))); const dt = new DataTransfer(); dt.items.add(new File([z], 'game.zip')); document.querySelector('.dock').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); }, files);
  await ready(page, 'index.html');
  assert.deepEqual(await page.evaluate(() => ed.backend.roots.map((n) => n.name)), ['Camera', 'Left', 'Right']);
  await page.evaluate(() => { const n = [...ed.backend.byId.values()].find((x) => x.name === 'Right'); ed.backend.setTransforms([{ id: n.id, position: [2.5, 0, 0] }]); });
  assert.match(await page.evaluate(() => ed.project.text('js/main.js')), /right = makeBox\(2\.5\);/, 'an edit reaches the file the code is in');
  const zip = unzipSync((await build(page, 'ZIP')).bytes);
  assert.match(strFromU8(zip['js/main.js']), /makeBox\(2\.5\)/); assert.equal(strFromU8(zip['css/style.css']), files[3][1]);
  const alone = (await build(page, 'Standalone HTML')).bytes.toString('utf8'), r = await run(alone, true, 'Partsred');
  assert.deepEqual([r.title, r.canvas, r.errors], ['Partsred', true, []]);
  assert.match(alone, /rgb\(1, 2, 3\)/);
  await page.close();
});

test('share links, clipboard, backup after a reload', async () => {
  const { page } = await editor();
  await page.evaluate((t) => navigator.clipboard.writeText('```html\n' + t + '\n```'), PAGE);
  await page.click('button:text-is("File")'); await page.click('text=Open From Clipboard'); await ready(page, 'index.html');
  assert.equal(await page.evaluate(() => ed.project.mainText), PAGE);
  await page.click('button:text-is("File")'); await page.click('text=Copy Share Link');
  await page.waitForTimeout(300);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(link, /#p=/);
  const other = await ctx.newPage(); await other.goto(link); await ready(other, 'index.html');
  assert.equal(await other.evaluate(() => ed.project.mainText), PAGE); await other.close();
  await page.evaluate(() => { const n = ed.backend.roots[2]; ed.backend.setTransforms([{ id: n.id, position: [3, 0.5, 0] }]); });
  await page.waitForTimeout(1900);
  await page.goto(server.url); await ready(page, 'index.html');
  assert.match(await page.evaluate(() => ed.project.mainText), /name="Box" position="3 0\.5 0"/, 'unsaved work comes back');
  assert.ok(await page.evaluate(() => ed.project.dirty));
  await page.close();
});

test('saves to a file it was given, and notices when that file changes', async () => {
  const { page } = await editor();
  await page.evaluate((t) => { let text = t, time = 1000; window.__disk = { get text() { return text; }, change(s) { text = s; time += 1000; } }; const h = { kind: 'file', name: 'mine.html', getFile: async () => new File([text], 'mine.html', { lastModified: time }), queryPermission: async () => 'granted', createWritable: async () => { let d; return { write: async (x) => { d = x; }, close: async () => { text = d; time += 1000; } }; } }; window.showOpenFilePicker = async () => [h]; }, PAGE);
  await page.keyboard.press('Control+o'); await ready(page, 'mine.html');
  await page.evaluate(() => ed.backend.setTransforms([{ id: ed.backend.roots[2].id, position: [0, 4, 0] }]));
  await page.keyboard.press('Control+s'); await page.waitForFunction(() => !ed.project.dirty);
  assert.match(await page.evaluate(() => __disk.text), /name="Box" position="0 4 0"/);
  await page.evaluate(() => __disk.change(__disk.text.replace('position="0 4 0"', 'position="0 9 0"')));
  await page.waitForFunction(() => ed.backend.transformOf(ed.backend.roots[2].id).position[1] === 9, null, { timeout: 8000 });
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => ed.backend.transformOf(ed.backend.roots[2].id).position[1]), 4, 'undo reaches back past the change on disk');
  await page.close();
});

test('the skill’s local server: open, play, save, and see changes from disk', async () => {
  const file = path.join(dir, 'local.html'), port = 5300 + Math.floor(Math.random() * 500);
  await writeFile(file, PAGE); await writeFile(path.join(dir, 'secret.txt'), 'no');
  const child = spawn(process.execPath, [path.join(ROOT, 'skills/agentic-engine/scripts/open.mjs'), file, '--no-browser', '--port', String(port)]);
  try {
    const url = await new Promise((ok, no) => { let s = ''; child.stdout.on('data', (d) => { s += d; const m = /http:\S+/.exec(s); if (m) ok(m[0]); }); child.on('exit', () => no(new Error('stopped: ' + s))); });
    const list = await (await fetch(url.replace('?local', '__project/files'))).json();
    assert.deepEqual([list.main, list.files.map((f) => f.path)], ['local.html', ['local.html']], 'only files the page uses');
    const put = (p, h) => fetch(url.replace('?local', '__project/file?path=' + encodeURIComponent(p)), { method: 'PUT', body: 'x', headers: h });
    assert.equal((await put('../evil.html')).status, 403); assert.equal((await put('secret.txt')).status, 403); for (const h of [{ Origin: 'https://evil.example' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'cross-site' }]) assert.equal((await put('local.html', h)).status, 403);
    assert.equal((await fetch(url.replace('?local', '__project/files'), { headers: { Origin: 'null' } })).status, 403, 'the page being previewed can’t read the project');
    assert.equal((await fetch(url.replace('?local', 'runtime/1/agentic-engine.js'), { headers: { Origin: 'null' } })).headers.get('access-control-allow-origin'), '*', 'but it can load the engine');
    const page = await ctx.newPage(); await page.goto(url); await ready(page, 'local.html');
    const log = watch(page); await page.click('[aria-label="Play"]'); await page.waitForTimeout(2500);
    assert.deepEqual([await page.evaluate(() => [ed.play, ed.logs.filter((l) => l.level === 'error').length]), log.errors], [['playing', 0], []]);
    await page.click('[aria-label="Stop"]'); await page.waitForTimeout(300);
    await page.evaluate(() => ed.backend.setTransforms([{ id: ed.backend.roots[2].id, position: [1, 2, 3] }]));
    await page.keyboard.press('Control+s'); await page.waitForFunction(() => !ed.project.dirty);
    assert.match(await readFile(file, 'utf8'), /name="Box" position="1 2 3"/);
    await writeFile(file, (await readFile(file, 'utf8')).replace('position="1 2 3"', 'position="7 7 7"')); await utimes(file, new Date(), new Date(Date.now() + 5000));
    await page.waitForFunction(() => ed.backend.transformOf(ed.backend.roots[2].id).position[0] === 7, null, { timeout: 8000 });
    assert.ok((await stat(file)).size > 100);
    await page.close();
  } finally { child.kill(); }
});
});
