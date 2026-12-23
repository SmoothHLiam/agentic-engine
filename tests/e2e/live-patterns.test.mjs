// The many ways pages build their objects: classes, helpers, copies, lists, things that are never named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clean, open, runAlone, shown } from './live-suite.mjs';

test('every object can be moved, turned and resized, whatever the style of the code', async () => {
  const { page, log, text } = await open('patterns.html'), before = await text();
  assert.deepEqual(clean(await shown(page)), clean(await runAlone(before)), 'the Scene view matches the page');
  const inBlock = await page.evaluate(() => {
    const list = [...ed.backend.byId.values()].filter((n) => !n.raw.cam && !n.raw.light), out = {};
    for (const kind of ['position', 'rotation', 'scale']) for (const n of list) {
      const v = ed.backend.transformOf(n.id)[kind].slice();
      if (kind === 'position') v[0] += 0.5; else if (kind === 'rotation') v[1] += 20; else for (let i = 0; i < 3; i++) v[i] *= 1.25;
      ed.backend.setTransforms([{ id: n.id, [kind]: v }]);
      if (ed.backend.saved(n)?.[kind] !== undefined) (out[kind] ??= []).push(n.name);
    }
    return out;
  });
  const after = await text();
  if (process.env.SHOW) console.log(inBlock, after.slice(after.indexOf('<script type="module">')));
  assert.deepEqual(clean(await shown(page)), clean(await runAlone(after)), 'the edited page, on its own, matches the Scene view');
  for (const want of [
    /const lamp = createLamp\(-4\.5\);\nlamp\.rotation\.y = 0\.3491;\nlamp\.scale\.setScalar\(1\.25\);\nscene\.add\(lamp\); \/\/ by the gate\nconst lamp2 = createLamp\(5\.5, 1\);/,
    /const plane = new THREE\.Mesh\(.*\);\nplane\.position\.set\(0\.5, 0, 0\);\n[^]*scene\.add\(plane\);/,
    /\nconst cart = new Cart\(0x4c8a4c\);\ncart\.mesh\.position\.x = 0\.5;/,
    /\{ at: \[2\.5, 0\.2, 5\], r: 0\.4 \}, \{ at: \[3\.7, 0\.15, 5\.4\], r: 0\.3 \}/,
  ]) assert.match(after, want);
  assert.ok(!Object.values(inBlock).flat().some((n) => /^(Lamp|Plane|Gate|Beam|Crate|Pile|Roof)/.test(n)), 'only what a loop or a shared helper makes needs the block');
  await page.evaluate(() => { while (ed.project.undoStack.length) ed.undo(); });
  assert.equal(await text(), before, 'undo gives the original file');
  assert.deepEqual(log.errors, []);
  await page.close();
});
