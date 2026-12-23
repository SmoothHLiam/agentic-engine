// Hierarchy, Inspector and Scene view, with a real mouse and keyboard.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { openEditor, setup } from './ui.mjs';

setup();
describe('editing', { concurrency: 2 }, () => {
  test('selecting, renaming, reordering, copying and deleting in the Hierarchy', async (t) => {
    const ui = await openEditor(t), { page } = ui;
    await ui.row('Box').click(); await ui.row('Group').click({ modifiers: ['Shift'] });
    assert.deepEqual((await ui.selected()).sort(), ['Ball', 'Box', 'Group']);
    await ui.row('Ball').click({ modifiers: ['ControlOrMeta'] });
    assert.deepEqual((await ui.selected()).sort(), ['Box', 'Group']);
    await ui.row('Box').click(); await page.keyboard.press('F2'); await ui.name('Crate "A" & co');
    await ui.file(/<object name="Crate &quot;A&quot; &amp; co" position="-2 0\.5 0">/);
    await page.keyboard.press('Control+z'); assert.ok(await ui.tag('Box'));
    // Drop on a row: becomes its child and stays where it was in the world.
    const box = await ui.middle(ui.row('Box')), group = await ui.middle(ui.row('Group'));
    await ui.drag(box, group);
    assert.deepEqual(await page.evaluate(() => { const g = ed.backend.roots.find((n) => n.name === 'Group'); return g.children.map((c) => c.name); }), ['Inner', 'Box']);
    await ui.file(/<object name="Group">\n    <object name="Inner" position="1 0 0"\/>\n    <object name="Box" position="-2 0\.5 0">/);
    // Drop between rows: moves in order.
    const ball = await ui.middle(ui.row('Ball')), sun = await ui.middle(ui.row('Sun'));
    await ui.drag(ball, { x: sun.x, y: sun.top + 1 });
    assert.deepEqual((await page.evaluate(() => ed.backend.roots.map((n) => n.name))).slice(0, 3), ['Main Camera', 'Ball', 'Sun']);
    await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
    await ui.row('Ball').click(); await page.keyboard.press('Control+d');
    assert.deepEqual(await ui.selected(), ['Ball (1)']);
    await page.keyboard.press('Delete');
    assert.equal(await ui.tag('Ball \\(1\\)'), null);
    await ui.row('Post 1').click(); await page.keyboard.press('Control+c'); await ui.row('Inner').click().catch(async () => { await ui.row('Group').locator('.fold').click(); await ui.row('Inner').click(); }); await page.keyboard.press('Control+v');
    assert.ok((await page.evaluate(() => ed.backend.roots.find((n) => n.name === 'Group').children.map((c) => c.name))).some((n) => /^Post 1/.test(n)));
    while (await page.evaluate(() => ed.project.undoStack.length)) await page.keyboard.press('Control+z');
    assert.equal(await ui.text(), await page.evaluate(async () => (await fetch('/fixtures/yard.html')).text()), 'undoing everything gives back the original file');
    assert.deepEqual(ui.log.errors, []);
  });

  test('typing, dragging labels, colours and components in the Inspector', async (t) => {
    const ui = await openEditor(t), { page } = ui;
    await ui.row('Box').click();
    const x = page.locator('.win-inspector .f').filter({ hasText: 'Position' }).locator('input').first();
    await x.click(); await page.keyboard.type('1+0.5*2'); await page.keyboard.press('Enter');
    assert.match(await ui.tag('Box'), /position="2 0\.5 0"/, 'sums work, as in Unity');
    // Going back to the same box replaces its value, letter by letter at typing speed. Enter ends the typing, so shortcuts work again.
    for (const [keys, want] of [['-3', -3], ['.5', 0.5], ['-0.25', -0.25], ['2', 2]]) { await x.click(); await page.keyboard.type(keys, { delay: 90 }); await page.keyboard.press('Enter'); assert.equal((await ui.pos('Box'))[0], want, `typed ${keys}`); }
    await page.keyboard.press('e'); assert.equal(await page.evaluate(() => ed.tool), 'rotate'); await page.keyboard.press('w');
    // Dragging the X label is one undo step.
    const steps = await page.evaluate(() => ed.project.undoStack.length), lab = await ui.middle(page.locator('.win-inspector .f').filter({ hasText: 'Position' }).locator('.v3 i').first());
    await ui.drag(lab, { x: lab.x + 60, y: lab.y });
    assert.notEqual((await ui.pos('Box'))[0], 2);
    assert.equal(await page.evaluate(() => ed.project.undoStack.length), steps + 1);
    await page.keyboard.press('Control+z'); assert.equal((await ui.pos('Box'))[0], 2);
    // Turning the object off and on.
    await ui.field('Active').click(); assert.match(await ui.tag('Box'), /active="false"/);
    await ui.field('Active').click(); assert.doesNotMatch(await ui.tag('Box'), /active/);
    // Add Component, by searching.
    await page.click('text=Add Component'); await page.waitForTimeout(150); await page.keyboard.type('rigid'); await page.keyboard.press('Enter');
    await ui.file(/<BoxCollider\/>\s*<Rigidbody\/>/);
    await ui.field('Mass').click(); await page.keyboard.type('3'); await page.keyboard.press('Tab');
    await ui.file(/<Rigidbody mass="3"\/>/);
    await ui.field('Use Gravity').click(); await ui.file(/<Rigidbody mass="3" useGravity="false"\/>/);
    await ui.field('Rigidbody menu').click(); await ui.menu('Remove Component'); await ui.file(/Rigidbody/, true);
    // A colour, through the picker.
    await ui.row('Sun').click(); await page.locator('.win-inspector button.col').first().click(); await page.getByLabel('Hexadecimal').fill('00FF80'); await page.keyboard.press('Enter'); await page.keyboard.press('Escape');
    await ui.file(/<Light type="directional" color="#00FF80"\/>/);
    // Several objects at once: only what was changed.
    await ui.row('Box').click(); await ui.row('Ball').click({ modifiers: ['ControlOrMeta'] });
    await page.locator('.win-inspector .f').filter({ hasText: 'Position' }).locator('input').nth(1).click(); await page.keyboard.type('2'); await page.keyboard.press('Enter');
    assert.deepEqual([await ui.pos('Box'), await ui.pos('Ball')], [[2, 2, 0], [0, 2, 0]]);
    assert.deepEqual(ui.log.errors, []);
  });

  test('moving, turning, scaling and box selecting in the Scene view', async (t) => {
    const ui = await openEditor(t), { page } = ui;
    await page.evaluate(() => { ed.view.gizmos = false; });
    await ui.row('Ball').click(); await page.keyboard.press('f'); await page.waitForTimeout(500);
    const c = await ui.at([0, 0.5, 0]);
    // Along the red arrow only x changes.
    const tip = await page.evaluate(() => { const v = ed.view, o = ed.backend.object3D(ed.ids[0]).position, u = v.p.unit(o) * 60, r = v.canvas.getBoundingClientRect(), q = o.clone(); q.x += u; q.project(v.cam); return { x: r.left + ((q.x + 1) / 2) * r.width, y: r.top + ((1 - q.y) / 2) * r.height }; });
    await ui.drag(tip, { x: tip.x + 90, y: tip.y });
    let p = await ui.pos('Ball'); assert.ok(p[0] > 0.2 && p[1] === 0.5 && p[2] === 0, `moved to ${p}`);
    await page.keyboard.press('Control+z'); assert.deepEqual(await ui.pos('Ball'), [0, 0.5, 0]);
    // Holding Ctrl snaps.
    await page.keyboard.down('Control'); await ui.drag(tip, { x: tip.x + 90, y: tip.y }); await page.keyboard.up('Control');
    p = await ui.pos('Ball'); assert.ok(p[0] > 0 && Math.abs(p[0] / 0.25 - Math.round(p[0] / 0.25)) < 1e-6, `snapped to ${p[0]}`);
    await page.keyboard.press('Control+z');
    // Scale from the middle.
    await page.keyboard.press('r'); await page.waitForTimeout(100); await ui.drag(c, { x: c.x + 80, y: c.y - 10 });
    const s = await page.evaluate(() => ed.backend.transformOf(ed.ids[0]).scale); assert.ok(s[0] > 1.05 && Math.abs(s[0] - s[1]) < 1e-6 && Math.abs(s[1] - s[2]) < 1e-6, `scaled to ${s}`);
    await page.keyboard.press('Control+z');
    // Rotate with the outer ring or an axis ring.
    await page.keyboard.press('e'); await page.waitForTimeout(100);
    const ring = await page.evaluate(() => { const v = ed.view, o = ed.backend.object3D(ed.ids[0]).position, r = v.canvas.getBoundingClientRect(), f = v.frameOf(), m = v.handles; for (let a = 0; a < 6.28; a += 0.1) for (let d = 40; d < 120; d += 3) { const q = o.clone().project(v.cam), x = ((q.x + 1) / 2) * r.width + Math.cos(a) * d, y = ((1 - q.y) / 2) * r.height + Math.sin(a) * d; v.p.begin(v.cam, v.w, v.h, v.renderer.getPixelRatio()); const h = m.pick(v.p, f, 'rotate', { x, y }); if (h) return { x: x + r.left, y: y + r.top, h: JSON.stringify(h).slice(0, 60) }; } return null; });
    assert.ok(ring); await ui.drag(ring, { x: ring.x + 40, y: ring.y + 30 });
    assert.notDeepEqual(await page.evaluate(() => ed.backend.transformOf(ed.ids[0]).rotation), [0, 0, 0]);
    await page.keyboard.press('Control+z');
    // A click on a prefab takes the whole prefab, a second click the part.
    await page.keyboard.press('w');
    await page.evaluate(() => ed.select(null)); await page.evaluate(() => ed.view.frame([])); await page.waitForTimeout(500);
    const post = await page.evaluate(() => ed.backend.roots.find((n) => n.name === 'Post 2').id); await page.evaluate((i) => ed.view.frame([i]), post); await page.waitForTimeout(400);
    // Beside the middle, clear of the move arrow.
    const knob = await ui.at([3.65, 2.1, 0]); await page.mouse.click(knob.x, knob.y); assert.deepEqual(await ui.selected(), ['Post 2']); await page.waitForTimeout(400); await page.mouse.click(knob.x, knob.y); assert.deepEqual(await ui.selected(), ['Knob']);
    // A box around things selects them.
    const r = await page.locator('canvas[aria-label="Scene view"]').boundingBox(); await page.evaluate(() => { ed.select(null); ed.view.frame([]); }); await page.waitForTimeout(400);
    await ui.drag({ x: r.x + 6, y: r.y + 40 }, { x: r.x + r.width - 6, y: r.y + r.height - 6 });
    assert.ok((await ui.selected()).length >= 5);
    // Flying: right mouse and W.
    const before = await page.evaluate(() => ed.view.cam.position.toArray()); await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await page.mouse.down({ button: 'right' }); await page.keyboard.down('w'); await page.waitForTimeout(400); await page.keyboard.up('w'); await page.mouse.up({ button: 'right' });
    const after = await page.evaluate(() => ed.view.cam.position.toArray()); assert.ok(Math.hypot(...after.map((v, i) => v - before[i])) > 0.3, 'the view flew');
    assert.equal(await page.evaluate(() => ed.tool), 'move', 'W while flying does not change the tool');
    assert.deepEqual(ui.log.errors, []);
  });

  test('a prefab: change the original, override one copy, apply and revert', async (t) => {
    const ui = await openEditor(t), { page } = ui;
    await ui.row('Post 1').hover(); await ui.row('Post 1').getByLabel('Open Prefab').click();
    assert.equal(await page.evaluate(() => ed.native.stage), 'Post');
    await ui.row('Post').locator('.fold').click().catch(() => {}); await ui.row('Knob').click();
    const y = page.locator('.win-inspector .f').filter({ hasText: 'Position' }).locator('input').nth(1); await y.click(); await page.keyboard.type('2.5'); await page.keyboard.press('Enter');
    await page.click('text=Back to scene');
    await ui.file(/<object name="Knob" position="0 2\.5 0"/);
    assert.equal(await page.evaluate(() => { const o = [...ed.backend.byId.values()].filter((n) => n.name === 'Knob').map((n) => ed.backend.transformOf(n.id).position[1]); return o.join(); }), '2.5,2.5');
    // Override the colour on one copy.
    await ui.row('Post 2').locator('.fold').click(); await ui.row('Knob').click();
    await page.evaluate(() => { const n = ed.active, c = n.comps.find((x) => x.type === 'MeshRenderer'); ed.backend.setProp([{ node: n.id, comp: c.id }], 'material', 'Red', { label: 'Material' }); });
    await ui.file(/name="Post 2" position="3\.5 0 0">\s*<object name="Knob">\s*<MeshRenderer material="Red"\/>/);
    await ui.row('Post 2').click(); await page.locator('.win-inspector button', { hasText: 'Overrides' }).click(); await ui.menu('Revert All');
    await ui.file(/<object prefab="Post" name="Post 2" position="3\.5 0 0"\/>/);
    await page.keyboard.press('Control+z'); await page.locator('.win-inspector button', { hasText: 'Overrides' }).click(); await ui.menu('Apply All');
    await ui.file(/<object name="Knob" position="0 2\.5 0" scale="0\.4 0\.4 0\.4"><MeshFilter mesh="sphere"\/><MeshRenderer material="Red"\/>/);
    await ui.file(/<object prefab="Post" name="Post 2" position="3\.5 0 0"\/>/);
    assert.deepEqual(ui.log.errors, []);
  });
});
