// The skill's own scripts, run the way Claude runs them.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launch, ROOT, watch } from './harness.mjs';

const SKILL = path.join(ROOT, 'skills/agentic-engine'), CABIN = path.join(SKILL, 'evals/fold-saved-edits-into-code/files/cabin.html');
const run = (script, ...args) => new Promise((ok) => execFile(process.execPath, [path.join(SKILL, 'scripts', script), ...args], { cwd: dir, timeout: 60000 }, (e, out, err) => ok({ code: e?.code ?? 0, out: out + err })));
let dir;
before(async () => { dir = await mkdtemp(path.join(tmpdir(), 'ae-skill-test-')); });
after(() => rm(dir, { recursive: true, force: true }));

test('look.mjs takes a picture, lists what is drawn, and tidies up', async () => {
  const profiles = async () => (await readdir(tmpdir())).filter((f) => f.startsWith('ae-look-')).length, was = await profiles();
  const r = await run('look.mjs', path.join(SKILL, 'assets/template.html'), 'shot.png', '--wait', '1', '--objects');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^Camera fov/m); assert.match(r.out, /No errors or warnings/);
  assert.ok((await stat(path.join(dir, 'shot.png'))).size > 5000);
  assert.ok((await profiles()) <= was, 'leaves nothing behind');
});

test('look.mjs --same tells two pages apart, but not two runs of a moving one', async () => {
  const text = await readFile(CABIN, 'utf8'), from = text.indexOf('<!--'), to = text.indexOf('</script>', text.indexOf('ae-apply')) + 9;
  await writeFile(path.join(dir, 'before.html'), text); await writeFile(path.join(dir, 'lost.html'), text.slice(0, from) + text.slice(to));
  const [same, lost] = await Promise.all([run('look.mjs', 'before.html', '--same', CABIN, '--wait', '1.5'), run('look.mjs', 'lost.html', '--same', 'before.html', '--wait', '1.5')]);
  assert.equal(same.code, 0, same.out); assert.match(same.out, /^Same\. Both draw the same 44 things/m);
  assert.equal(lost.code, 1); assert.match(lost.out, /Only in before\.html:[^]*#c7591f[^]*"Cabin \(1\)"/);
});

test('standalone.mjs packs any page into one file that works without a network', async (t) => {
  // A page in several files, with a picture that its script loads.
  await mkdir(path.join(dir, 'parts/js'), { recursive: true });
  await writeFile(path.join(dir, 'parts/dot.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#0f0"/></svg>');
  await writeFile(path.join(dir, 'parts/look.css'), 'body { margin: 0; background: #123; }');
  await writeFile(path.join(dir, 'parts/js/size.js'), 'export const size = 2;\nexport default { color: 0xff8800 };');
  await writeFile(path.join(dir, 'parts/index.html'), `<!doctype html><html><head><title>Parts</title><link rel="stylesheet" href="look.css"><script type="importmap">{ "imports": { "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js", "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/" } }</script></head><body><script type="module">
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import look, { size } from './js/size.js';
const renderer = new THREE.WebGLRenderer(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 2, 0.1, 50); renderer.setSize(400, 200); document.body.append(renderer.domElement); camera.position.z = 6; new OrbitControls(camera, renderer.domElement);
const map = await new THREE.TextureLoader().loadAsync('dot.svg'); scene.add(new THREE.Mesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshBasicMaterial({ color: look.color, map }))); renderer.render(scene, camera); document.title = 'drawn ' + map.image.width;
</script></body></html>`);
  const { browser } = await launch(); t.after(() => browser.close());
  await Promise.all([[path.join(ROOT, 'samples/nine-lanterns.html'), 'game.html', 'Nine Lanterns'], [CABIN, 'cabin.html', null], ['parts/index.html', 'parts.html', 'drawn 8']].map(async ([from, to, title]) => {
    const r = await run('standalone.mjs', from, to); assert.equal(r.code, 0, r.out); assert.match(r.out, /needs no network/);
    const c = await browser.newContext(), page = await c.newPage(), log = watch(page), asked = [], html = await readFile(path.join(dir, to), 'utf8');
    await c.route('**', (x) => { const u = x.request().url(); if (u === 'http://alone.test/') return x.fulfill({ contentType: 'text/html', body: html }); if (/^(data|blob):/.test(u)) return x.continue(); if (!/favicon/.test(u)) asked.push(u); return x.abort(); });
    await page.goto('http://alone.test/'); await page.waitForFunction((want) => document.querySelector('canvas') && (!want || document.title === want), title, { timeout: 20000 }); await page.waitForTimeout(1200);
    assert.deepEqual([asked, log.errors.filter((e) => !/favicon/.test(e))], [[], []], to);
  }));
  const own = await run('standalone.mjs', 'cabin.html', 'cabin.html'); assert.equal(own.code, 1, 'never writes over the page itself');
});

test('every script explains itself', async () => {
  for (const s of ['look.mjs', 'open.mjs', 'validate.mjs', 'standalone.mjs']) { const r = await run(s, '--help'); assert.equal(r.code, 0, s); assert.match(r.out, new RegExp('node ' + s.replace('.', '\\.')), s); }
});
