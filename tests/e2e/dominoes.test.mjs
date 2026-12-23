// Pushes the first domino with a real click and listens to the song.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, OUT, startServer, watch } from './harness.mjs';

test('every domino falls and plays its note in order', async () => {
  const s = await startServer(), { browser, ctx } = await launch({ context: { viewport: { width: 1280, height: 720 } } }), page = await ctx.newPage(), log = watch(page);
  try {
    await page.goto(s.url + 'samples/sakura-dominoes.html');
    await page.waitForFunction(async () => { const { Engine } = await import('agentic-engine'); return Engine.current?.running && Engine.current.world.find('Song/Domino 56') && Engine.current.frameCount > 20; }, null, { timeout: 25000 });
    await page.screenshot({ path: `${OUT}/dominoes-start.png` });
    const at = await page.evaluate(async () => { const { Engine } = await import('agentic-engine'), e = Engine.current, w = e.world, cam = e.mainCamera.camera, v = w.find('Song/Domino 1').transform.worldPosition; const still = [...w.byId.values()].filter((g) => /^Domino \d/.test(g.name)).every((g) => g.transform.up.y > 0.999); v.y += 0.3; v.project(cam); return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight, still }; });
    assert.ok(at.still, 'they stand still until pushed');
    await page.mouse.click(at.x, at.y);
    await page.waitForFunction(async () => { const { Engine } = await import('agentic-engine'); return Engine.current.world.find('Song/Domino 2').getComponent('Note').played; }, null, { timeout: 8000 });
    const r = await page.evaluate(async () => {
      const { Engine } = await import('agentic-engine'), e = Engine.current, w = e.world, draw = e.render, order = [], all = Array.from({ length: 56 }, (_, i) => w.find(`Song/Domino ${i + 1}`)), heard = new Map(all.map((g, i) => [g, g.getComponent('Note').played ? 0 : -1]));
      e.pause(true); e.render = () => {};
      let t = 0; for (; t < 60 && [...heard.values()].some((x) => x < 0); t += 1 / 60) { e.tick(1 / 60); for (const g of all) if (heard.get(g) < 0 && g.getComponent('Note').played) heard.set(g, t); }
      for (let i = 0; i < 100; i++) e.tick(1 / 60);
      e.render = draw; e.pause(false);
      const times = all.map((g) => heard.get(g));
      return { seconds: +t.toFixed(1), left: times.filter((x) => x < 0).length, inOrder: times.every((x, i) => !i || x >= times[i - 1]), hint: document.getElementById('hint').textContent, pace: times.slice(5).map((x, i) => +(x - times[i + 4]).toFixed(2)) };
    });
    console.log(JSON.stringify(r));
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}/dominoes-end.png` });
    assert.deepEqual([r.left, r.inOrder], [0, true]);
    assert.match(r.hint, /stand them up again/);
    assert.deepEqual(log.errors, []);
  } finally { await browser.close(); s.close(); }
});
