// Plain three.js pages: open, edit in the Scene view and Inspector, then run the edited HTML on its
// own and check that it really shows what the editor showed.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, startServer, watch } from './harness.mjs';

let server, browser, ctx;
before(async () => { server = await startServer(); ({ browser, ctx } = await launch()); });
after(async () => { await browser?.close(); server?.close(); });

export async function open(file) {
  const page = await ctx.newPage(), log = watch(page);
  await page.goto(server.url + '?src=' + encodeURIComponent(`${server.url}fixtures/live/${file}`));
  await page.waitForFunction(() => window.ed?.backend?.ready && ed.view, null, { timeout: 25000 });
  await page.waitForTimeout(300);
  const id = (name) => page.evaluate((n) => [...ed.backend.byId.values()].find((x) => x.name === n)?.id, name);
  return { page, log, id, text: () => page.evaluate(() => ed.project.mainText) };
}
export const settled = (page) => page.waitForFunction(() => !ed.backend.busy && !ed.backend.needsReload() && !ed.backend.pending, null, { timeout: 25000 });

/** Every object of a three.js page as plain numbers, read when it has drawn a few frames. */
const DUMP = `(() => { let scene, cam, n = 0; const t = window.__THREE_DEVTOOLS__ ??= new EventTarget(); const r3 = (a) => a.map((x) => Math.round(x * 100) / 100 || 0);
  t.addEventListener('observe', (e) => { const d = e.detail; if (d.isScene) scene ??= d; else if (d.render && d.domElement) { const f = d.render; d.render = function (s, c) { const out = f.apply(this, arguments); if (s === scene) { cam = c; if (++n === 1) window.__dump = dump(d); } return out; }; } });
  window.__line = (o) => { const m = Array.isArray(o.material) ? o.material[0] : o.material; return [o.type.replace('Object3D', 'Group'), o.name, ...r3(o.position.toArray()), ...r3(o.quaternion.toArray().map((x, i, q) => x * (q[3] < 0 ? -1 : 1))), ...r3(o.scale.toArray()), m?.color ? m.color.getHexString() : '', m?.roughness ?? '', m?.metalness ?? ''].join(' '); };
  const dump = (rd) => { const out = []; const v = (o) => { if (!o.visible) return; out.push(window.__line(o)); o.children.forEach(v); }; if (!cam.parent) v(cam); scene.children.forEach(v); return out; }; })()`;

/** Runs HTML as an ordinary page and returns its objects on the first frame. */
export async function runAlone(html) {
  const page = await ctx.newPage(), log = watch(page);
  await page.addInitScript(DUMP);
  await page.route('http://alone.test/', (r) => r.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('http://alone.test/');
  await page.waitForFunction(() => window.__dump, null, { timeout: 20000 });
  await page.waitForTimeout(200);
  const out = await page.evaluate(() => window.__dump);
  await page.close();
  assert.deepEqual(log.errors, []);
  return out;
}
/** The same list from the editor's Scene view. Lights are turned there only for show. */
export const shown = (page) => page.evaluate(() => { const out = [], r3 = (a) => a.map((x) => Math.round(x * 100) / 100 || 0); const v = (n) => { const o = ed.backend.object3D(n.id); if (!n.active) return; const m = Array.isArray(o.material) ? o.material[0] : o.material; const c = m?.color?.clone(); out.push([n.raw.t.replace('Object3D', 'Group'), n.raw.n, ...r3(o.position.toArray()), ...r3(o.quaternion.toArray().map((x, i, q) => x * (q[3] < 0 ? -1 : 1))), ...r3(o.scale.toArray()), c ? ed.backend.edit.mirror.hex(c.toArray()).toString(16).padStart(6, '0') : '', m?.roughness ?? '', m?.metalness ?? ''].join(' ')); n.children.forEach(v); }; ed.backend.roots.forEach(v); return out; });
export const clean = (list) => list.filter((l) => !/^(Directional|Spot|Point|Ambient|Hemisphere)Light/.test(l));

/** Every kind of edit, on one page. */
export const roundTrip = (file) => test(`opens, edits and round-trips ${file}`, async () => {
  const { page, log, id, text } = await open(file), before = await text();
  assert.equal(await page.evaluate(() => ed.backend.byId.size), 57);
  assert.deepEqual(clean(await shown(page)), clean(await runAlone(before)), 'the Scene view matches the page');

  const move = (i, t) => page.evaluate(([i, t]) => ed.backend.setTransforms([{ id: i, ...t }]), [i, t]);
  const set = (i, comp, prop, v) => page.evaluate(([i, comp, prop, v]) => { const n = ed.backend.byId.get(i), c = n.comps.find((x) => x.type === comp); ed.backend.setProp([{ node: i, comp: c.id }], prop, v); }, [i, comp, prop, v]);
  // A tree made by a helper: its own call changes.
  await move(await id('Tree (1)'), { position: [7.25, 0, -5] });
  assert.match(await text(), /addTree\(-6, -3\);\naddTree\(7\.25, -5, 1\.4\);\naddTree\(-4, 6, 0\.8\);/);
  // A tree from a loop has no line of its own, so it goes to the saved edits.
  await move(await id('Tree (6)'), { position: [1, 0, 9] });
  assert.match(await text(), /<script type="application\/json" id="ae-edits">\n\{\n  "objects": \{\n    "10:Group": \{ "at": \[[-\d., ]+\], "position": \[1, 0, 9\] \}/);
  // One rock out of a list of positions.
  await move(await id('Rock (1)'), { position: [-2, 0.175, 3.5] });
  assert.match(await text(), /const ROCKS = \[\[3, 4, 0\.5\], \[-2, 3\.5, 0\.35\], \[5, 1, 0\.7\]\];/);
  await move(await id('Cabin'), { rotation: [0, 45, 0], position: [1, 0, 0] });
  assert.match(await text(), /const cabin = createCabin\(\);\ncabin\.position\.set\(1, 0, 0\);\ncabin\.rotation\.y = Math\.PI \/ 4;\nscene\.add\(cabin\);/, 'next to the call that made it');
  // The helper turns no tree, so this one gets a name and a line.
  await move(await id('Tree'), { rotation: [0, 30, 0] });
  assert.match(await text(), /\/\/ Trees[^]*\nconst tree1 = addTree\(-6, -3\);\ntree1\.rotation\.y = Math\.PI \/ 6;\naddTree\(7\.25/);
  await set(await id('Walls'), 'Material', 'color', { r: 1, g: 0, b: 0, a: 1 });
  assert.match(await text(), /new THREE\.BoxGeometry\(4, 2\.5, 3\), mat\(0xff0000\)\)/);
  await set(await id('Ground'), 'Material', 'roughness', 0.4);
  assert.match(await text(), /color: 0x4a7c3a, roughness: 0\.4/);
  await set(await id('Sun'), 'Light', 'intensity', 4);
  assert.match(await text(), /new THREE\.DirectionalLight\(0xfff2cc, 4\)/);
  await set(await id('Roof'), 'MeshFilter', 'height', 2.5);
  assert.match(await text(), /new THREE\.ConeGeometry\(3\.4, 2\.5, 4\)/);
  await page.evaluate((i) => ed.backend.setNode([i], { name: 'Front Door' }), await id('Door'));
  assert.match(await text(), /door\.name = "Front Door";/);
  // The lantern flickers in code: its brightness can't be set from here.
  await set(await id('Lantern'), 'Light', 'intensity', 20);
  assert.match(await text(), /lantern\.intensity = 8 \+ Math\.sin/); assert.match(await text(), /PointLight\(0xffaa33, 8, 6\)/);
  await page.evaluate(() => { const made = ed.backend.duplicate([[...ed.backend.byId.values()].find((n) => n.name === 'Cabin').id]); window.__made = made[0]; });
  await page.waitForFunction(() => ed.backend.byId.has(window.__made));
  await page.evaluate(() => { ed.backend.setTransforms([{ id: window.__made, position: [-12, 0, 2] }]); ed.backend.remove([[...ed.backend.byId.values()].find((n) => n.name === 'Rock (2)').id]); });
  assert.deepEqual(clean(await shown(page)), clean(await runAlone(await text())), 'the edited page, on its own, matches the Scene view');

  // Undo all the way back gives the original file, to the letter.
  await page.evaluate(() => { while (ed.project.undoStack.length) ed.undo(); });
  assert.equal(await text(), before);
  await settled(page);
  assert.deepEqual(clean(await shown(page)), clean(await runAlone(before)), 'undo brings the scene back');
  await page.evaluate(() => { while (ed.project.redoStack.length) ed.redo(); });
  await settled(page);
  assert.deepEqual(clean(await shown(page)), clean(await runAlone(await text())), 'and redo repeats it');

  // New objects are written as code, and arrive selected.
  await page.evaluate(() => ed.backend.create('cube', [2, 0, 5]));
  await settled(page);
  assert.match(await text(), /scene\.add\(lantern\);\n\nconst cube = new THREE\.Mesh\(new THREE\.BoxGeometry\(1, 1, 1\), new THREE\.MeshStandardMaterial\(\{ color: 0xcccccc \}\)\);\ncube\.position\.set\(2, 0\.5, 5\);/);
  assert.equal(await page.evaluate(() => ed.active?.name), 'Cube');
  assert.deepEqual(clean(await shown(page)), clean(await runAlone(await text())), 'saved edits still find their objects after the code has changed');
  assert.deepEqual(log.errors, []);
  // The newest three.js asks pages to stop using Clock. That is between it and the page.
  assert.deepEqual(await page.evaluate(() => ed.logs.filter((l) => l.level !== 'log' && !/THREE\.Clock/.test(l.text)).map((l) => l.text)), []);
  await page.close();
});

