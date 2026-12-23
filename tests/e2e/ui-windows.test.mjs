// The HTML, Project, Console, Game and Animation windows, docking, and small screens.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { openEditor, setup } from './ui.mjs';
import { OUT } from './harness.mjs';

setup();
describe('windows', { concurrency: 2 }, () => {
  test('typing in the HTML changes the scene, mistakes are explained, clicking code selects', async (t) => {
    const ui = await openEditor(t), { page } = ui;
    await page.click('button[title="Show the HTML beside the scene"]'); await page.waitForTimeout(300);
    // Clicking in an object's tag selects it.
    const line = page.locator('.cm-line').filter({ hasText: 'name="Ball"' }).first();
    await page.evaluate(() => { const t = ed.project.mainText, i = t.indexOf('name="Ball"'); ed.emit('reveal', { path: ed.project.main, from: i }); }); await page.waitForTimeout(300);
    const spot = await line.locator('span', { hasText: 'Ball' }).last().boundingBox();
    await page.mouse.click(spot.x + 12, spot.y + spot.height / 2); await page.waitForTimeout(250);
    assert.deepEqual(await ui.selected(), ['Ball']);
    // Type a new position into the file.
    await page.evaluate(() => { const v = document.querySelector('.cm-content').cmTile?.view ?? document.querySelector('.cm-content').cmView?.view; const t = v.state.doc.toString(), i = t.indexOf('position="0 0.5 0"', t.indexOf('name="Ball"')) + 'position="'.length; v.dispatch({ selection: { anchor: i, head: i + 7 } }); v.focus(); });
    await page.keyboard.type('4 1 -2'); await page.waitForTimeout(400);
    assert.deepEqual(await ui.pos('Ball'), [4, 1, -2]);
    // Break the markup: the scene stays, and a banner says why.
    await page.keyboard.press('Delete'); await page.keyboard.type('<'); await page.waitForTimeout(600);
    assert.ok(await page.locator('.banner').count(), 'a banner explains the problem');
    assert.ok(await page.evaluate(() => ed.logs.some((l) => l.level === 'error' && l.at)));
    await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await page.waitForTimeout(500);
    assert.equal(await page.locator('.banner').count(), 0);
    // A misspelled property is offered a fix in the Console.
    await page.evaluate(() => { const t = ed.project.mainText, i = t.indexOf('<BoxCollider/>') + '<BoxCollider'.length; ed.project.edit(ed.project.main, [{ from: i, to: i, insert: ' isTriger="true"' }], { source: 'code' }); }); await page.waitForTimeout(700);
    await page.click('[data-tab=console]'); await page.locator('.lg').filter({ hasText: 'isTriger' }).click(); await page.locator('.lgd button').click(); await page.waitForTimeout(500);
    await ui.file(/<BoxCollider isTrigger="true"\/>/);
    assert.deepEqual(ui.log.errors, []);
  });

  test('materials in the Project window: create, rename, drag onto an object, delete', async (t) => {
    const ui = await openEditor(t), { page } = ui, cell = (n) => page.locator('.win-project .cell').filter({ hasText: n }).first();
    await cell('Materials').dblclick();
    await page.click('.win-project [aria-label="Create asset"]'); await ui.menu('Material'); await ui.name('Moss');
    await ui.file(/<material name="Moss" color="#CCCCCC"\/>/);
    const from = await ui.middle(cell('Moss')), to = await ui.at([-2, 0.5, 0]);
    await ui.drag(from, to, { steps: 12 });
    await ui.file(/name="Box"[^>]*><MeshFilter mesh="cube"\/><MeshRenderer material="Moss"\/>/);
    await cell('Moss').click(); await page.keyboard.press('F2'); await ui.name('Deep Moss');
    await ui.file(/<material name="Deep Moss"/); await ui.file(/<MeshRenderer material="Deep Moss"\/>/);
    // An object dragged in becomes a prefab, and stays in the scene as a copy of it.
    await page.click('.win-project .crumb button >> nth=0'); await ui.drag(await ui.middle(ui.row('Ball')), await ui.middle(page.locator('.win-project .cells')));
    await ui.file(/<prefab name="Ball">\s*<object name="Ball">/); await ui.file(/<object prefab="Ball" name="Ball" position="0 0\.5 0"\/>/);
    assert.deepEqual(await page.evaluate(() => ed.selection.list), [{ kind: 'prefab', name: 'Ball' }], 'the new prefab is selected in its folder');
    await page.click('.win-project .crumb button >> nth=0'); await cell('Materials').dblclick(); await cell('Deep Moss').click(); await page.keyboard.press('Delete');
    await ui.file(/<material name="Deep Moss"/, true);
    assert.deepEqual(ui.log.errors, []);
  });

  test('playing: console, spawned objects, live values, pause, step, stop', async (t) => {
    const ui = await openEditor(t), { page } = ui;
    await page.keyboard.press('Control+p');
    await page.waitForFunction(() => ed.logs.some((l) => l.text === 'Spawner ready'), null, { timeout: 20000 });
    await page.waitForFunction(() => ed.backend.roots.filter((n) => /^Post/.test(n.name)).length === 5, null, { timeout: 15000 });
    const log = await page.evaluate(() => ed.logs.find((l) => l.text === 'Spawner ready').at);
    assert.equal(log.line, 1 + (await ui.text()).slice(0, (await ui.text()).indexOf("console.log('Spawner")).split('\n').length - 1, 'the console knows the line');
    await ui.row('Spawner').click(); await page.waitForTimeout(400);
    const xs = []; for (let i = 0; i < 4; i++) { xs.push((await page.evaluate(() => { const g = [...ed.backend.byId.values()].find((n) => n.name === 'Spawner'); return ed.native.world.byId.get(g.id).transform.position.x; }))); await page.waitForTimeout(150); }
    assert.ok(new Set(xs.map((x) => x.toFixed(2))).size > 1, `it moves in the Scene view: ${xs}`);
    await page.click('[aria-label="Pause"]'); await page.waitForTimeout(400);
    const read = () => page.evaluate(() => { const g = [...ed.backend.byId.values()].find((n) => n.name === 'Spawner'); return ed.native.world.byId.get(g.id).transform.position.x; }), a = await read(); await page.waitForTimeout(300); assert.equal(await read(), a, 'paused');
    await page.click('[aria-label="Step"]'); await page.waitForTimeout(400); assert.notEqual(await read(), a, 'one step');
    const file = await ui.text(); await ui.field('Limit').click(); await page.keyboard.type('9'); await page.keyboard.press('Enter'); assert.equal(await ui.text(), file, 'play mode changes stay out of the file');
    await page.keyboard.press('Control+p'); await page.waitForTimeout(500);
    assert.deepEqual([await page.evaluate(() => ed.play), await ui.pos('Spawner'), await page.evaluate(() => ed.backend.roots.filter((n) => /^Post/.test(n.name)).length)], ['stopped', [0, 4, 0], 2]);
    assert.deepEqual(ui.log.errors, []);
  });

  test('the Animation window records moves as keys', async (t) => {
    const ui = await openEditor(t), { page } = ui;
    await ui.row('Box').click(); await page.click('[data-tab=animation]'); await page.click('text=Create a Clip for Box');
    await ui.file(/<Animation clip="New Animation"\/>/);
    await page.click('.win-animation [aria-label="Record"]');
    await page.locator('.win-animation').getByLabel('Time', { exact: true }).click(); await page.keyboard.type('0.5'); await page.keyboard.press('Enter');
    const y = page.locator('.win-inspector .f').filter({ hasText: 'Position' }).locator('input').nth(1); await y.click(); await page.keyboard.type('3'); await page.keyboard.press('Enter'); await page.waitForTimeout(150);
    await ui.file(/<curve property="position(\.y)?" keys="[^"]*0\.5: (-2 )?3( 0)?[^"]*"/);
    await page.click('.win-animation [aria-label="Record"]'); await page.waitForTimeout(150);
    assert.equal((await ui.pos('Box'))[1], 0.5, 'the object itself did not move');
    assert.deepEqual(ui.log.errors, []);
  });

  test('tabs dock where they are dropped, and the layout is remembered', async (t) => {
    const ui = await openEditor(t), { page } = ui, box = (id) => page.locator(`[data-win=${id}]`).boundingBox();
    const scene = await box('scene'), tab = await ui.middle(page.locator('[data-tab=console]'));
    await ui.drag(tab, { x: scene.x + scene.width - 30, y: scene.y + scene.height / 2 }, { steps: 14 }); await page.waitForTimeout(200);
    const c = await box('console'), s = await box('scene');
    assert.ok(Math.abs(c.x - (s.x + s.width)) < 8 && Math.abs(c.y - s.y) < 4, 'the Console sits to the right of the Scene');
    await page.dblclick('[data-tab=scene]'); await page.waitForTimeout(150); assert.ok((await box('scene')).width > 1400, 'double-click maximizes'); await page.dblclick('[data-tab=scene]');
    await page.reload(); await page.waitForFunction(() => window.ed?.backend && document.querySelector('.tr[data-id]'));
    const again = await box('console'); assert.ok(Math.abs(again.x - c.x) < 6, 'still there after a reload');
    await page.click('button:has-text("Layout")'); await ui.menu('2 by 3'); await page.waitForTimeout(200);
    const [a, b] = [await box('scene'), await box('game')]; assert.ok(b.y > a.y + a.height - 5, 'Scene above Game');
    await page.screenshot({ path: `${OUT}/ui-2by3.png` });
    await page.click('button:has-text("Layout")'); await ui.menu('Default');
    assert.deepEqual(ui.log.errors, []);
  });

  test('works from the keyboard', async (t) => {
    const ui = await openEditor(t), { page } = ui, hot = () => page.evaluate(() => [document.querySelector('.menubar button.on')?.textContent, document.querySelector('.menu .mi.hot')?.childNodes[1]?.textContent]);
    await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await page.keyboard.press('ArrowDown'); assert.deepEqual(await hot(), ['File', 'New Project...']);
    for (const k of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowDown']) await page.keyboard.press(k);
    assert.deepEqual(await hot(), ['GameObject', 'Create Empty'], 'the right arrow goes on to the next menu');
    const had = await page.evaluate(() => ed.backend.roots.length); await page.keyboard.press('Enter'); await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => ed.backend.roots.length), had + 1);
    await ui.row('Sun').click(); await page.keyboard.press('ArrowDown'); assert.deepEqual(await ui.selected(), ['Floor']); await page.keyboard.press('F2'); await ui.name('Ground'); await ui.file(/<object name="Ground"/);
    for (const tab of ['console', 'animation', 'project', 'lighting', 'inspector']) {
      await page.click(`[data-tab=${tab}]`); await page.waitForTimeout(120);
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('button, input, select, textarea, [role=button], [role=checkbox], [tabindex="0"]')].filter((e) => e.offsetParent && !(e.getAttribute('aria-label') || e.title || e.textContent.trim() || e.closest('label')?.textContent.trim())).map((e) => e.outerHTML.slice(0, 120))), [], `everything in ${tab} has a name`);
    }
    assert.deepEqual(ui.log.errors, []);
  });

  test('fits a phone', async (t) => {
    const ui = await openEditor(t), { page } = ui;
    await page.setViewportSize({ width: 375, height: 740 }); await page.reload(); await page.waitForFunction(() => window.ed?.backend && ed.view); await page.waitForTimeout(700);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 375 && document.body.scrollHeight <= 740), 'nothing sticks out');
    await page.screenshot({ path: `${OUT}/ui-phone.png` });
    await page.click('[data-tab=hierarchy]'); await page.waitForTimeout(150); await ui.row('Box').click();
    await page.click('[data-tab=inspector]'); await page.waitForTimeout(150); assert.ok(await ui.field('Name').isVisible());
    await page.screenshot({ path: `${OUT}/ui-phone-inspector.png` });
    assert.deepEqual(ui.log.errors, []);
  });
});
