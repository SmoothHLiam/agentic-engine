// Old global builds, playing, and code that changes or breaks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clean, open, runAlone, settled, shown } from './live-suite.mjs';

test('opens a global-build r128 page with old colours and lights', async () => {
  const { page, log, id, text } = await open('r128.html');
  assert.deepEqual(await page.evaluate(() => ed.backend.roots.map((n) => n.name)), ['Camera', 'Sun', 'Point Light', 'Ambient Light', 'Mercury', 'Venus', 'Earth']);
  const before = await text();
  assert.deepEqual(clean(await shown(page)).slice(0, 2), clean(await runAlone(before)).slice(0, 2));
  await page.evaluate((i) => { const n = ed.backend.byId.get(i); ed.backend.setProp([{ node: i, comp: n.comps.find((c) => c.type === 'Material').id }], 'color', { r: 0, g: 1, b: 0, a: 1 }); }, await id('Earth'));
  assert.match(await text(), /name: 'Earth', r: 0\.65, d: 8, color: 0x00ff00, speed/);
  // The planets are moved by the code on every frame.
  await page.evaluate((i) => ed.backend.setTransforms([{ id: i, position: [1, 5, 1] }]), await id('Venus'));
  assert.doesNotMatch(await text(), /ae-edits/);
  assert.ok((await page.evaluate((i) => ed.backend.notes(i).map((n) => n.text), await id('Venus')))[0].includes('every frame'));
  await page.evaluate((i) => ed.backend.setTransforms([{ id: i, position: [0, 20, 10] }]), await id('Camera'));
  assert.match(await text(), /camera\.position\.set\(0, 20, 10\);\n  camera\.lookAt\(0, 0, 0\);/);
  assert.deepEqual(clean(await shown(page)).slice(0, 2), clean(await runAlone(await text())).slice(0, 2), 'the camera still looks at the middle');
  await page.evaluate(() => ed.backend.setProp([{ node: 'scene', comp: 'scene|settings' }], 'clearColor', { r: 0.2, g: 0, b: 0, a: 1 }));
  assert.match(await text(), /renderer\.setClearColor\(0x330000\)/);
  assert.deepEqual(log.errors, []);
  await page.close();
});

test('plays: the Scene view follows the page, and stopping puts everything back', async () => {
  const { page, id } = await open('r128.html'), earth = await id('Earth'), at = () => page.evaluate((i) => ed.backend.transformOf(i).position, earth), start = await at();
  await page.click('[aria-label="Play"]');
  await page.waitForFunction(([i, s]) => { const p = ed.backend.transformOf(i).position; return Math.abs(p[2] - s[2]) > 0.3; }, [earth, start], { timeout: 15000 });
  const file = await page.evaluate(() => ed.project.mainText);
  await page.evaluate((i) => { const n = ed.backend.byId.get(i); ed.backend.setProp([{ node: i, comp: n.comps.find((c) => c.type === 'Material').id }], 'shininess', 5); }, earth);
  assert.equal(await page.evaluate(() => ed.project.mainText), file, 'changes while playing are not saved');
  await page.click('[aria-label="Stop"], [aria-label="Play"]');
  await page.waitForFunction(([i, s]) => { const p = ed.backend.transformOf(i).position; return Math.abs(p[0] - s[0]) < 0.01 && Math.abs(p[2] - s[2]) < 0.01; }, [earth, start], { timeout: 15000 });
  await page.close();
});

test('typed code reloads the scene', async () => {
  const { page } = await open('modern.html');
  await page.evaluate(() => { const t = ed.project.mainText, at = t.indexOf('addTree(-6, -3);'); ed.project.edit(ed.project.main, [{ from: at, to: at, insert: 'addTree(0, -9, 3);\n' }], { source: 'code' }); });
  assert.ok(await page.evaluate(() => ed.backend.busy));
  await settled(page);
  assert.equal(await page.evaluate(() => ed.backend.byId.size), 60);
  await page.evaluate(() => { const t = ed.project.mainText, at = t.indexOf('scene.add(ground)'); ed.project.edit(ed.project.main, [{ from: at, to: at, insert: 'oops(); ' }], { source: 'code' }); });
  await page.waitForFunction(() => ed.backend.blocked, null, { timeout: 15000 });
  assert.ok(await page.evaluate(() => ed.logs.some((l) => l.level === 'error' && l.at?.line === 51)));
  await page.evaluate(() => ed.undo());
  await settled(page);
  assert.equal(await page.evaluate(() => ed.backend.blocked), null);
  await page.close();
});

test('undo, then edit again before the page has reloaded', async () => {
  const { page, log, id, text } = await open('modern.html'), before = await text(), tree = await id('Tree');
  const turn = (y) => page.evaluate(([i, y]) => ed.backend.setTransforms([{ id: i, rotation: [0, y, 0] }]), [tree, y]), same = async (why) => assert.deepEqual(clean(await shown(page)), clean(await runAlone(await text())), why);
  await turn(30);
  assert.match(await text(), /const tree1 = addTree\(-6, -3\);\ntree1\.rotation\.y = Math\.PI \/ 6;/);
  // The undo takes the name away. The next edit must not use it.
  await page.evaluate(([i]) => { ed.undo(); ed.backend.setTransforms([{ id: i, rotation: [0, 60, 0] }]); }, [tree]);
  assert.doesNotMatch(await text(), /tree1/); await same('an edit straight after undo');
  await page.evaluate(() => ed.undo()); assert.equal(await text(), before);
  await settled(page); await turn(45); await same('and after the reload');
  // When the code was typed over in between, the scene on screen is out of date until the page has run again. Edits wait for that.
  await page.evaluate(() => ed.project.edit(ed.project.main, [{ from: ed.project.mainText.indexOf('// Trees'), to: ed.project.mainText.indexOf('// Trees') + 8, insert: '// Forest' }], { source: 'code' }));
  await settled(page);
  assert.ok(await page.evaluate(() => { ed.undo(); return ed.backend.busy; }), 'the editor says so');
  await settled(page); assert.equal(await page.evaluate(() => ed.backend.busy), null);
  await turn(90); await same('and edits are right again');
  assert.deepEqual(log.errors, []);
  await page.close();
});
