import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, watch, OUT } from './harness.mjs';

test('the runtime plays a full scene', async (t) => {
  const s = await startServer(), { browser, ctx } = await launch({ context: { viewport: { width: 1000, height: 620 } } });
  t.after(async () => { await browser.close(); s.close(); });
  const page = await ctx.newPage(), log = watch(page);
  await page.goto(s.url + 'fixtures/runtime.html');
  await page.waitForFunction(() => window.T?.spawned >= 4 && window.T?.lastHit, null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  const r = await page.evaluate(async () => {
    const { Engine } = await import('agentic-engine');
    const e = Engine.current, w = e.world, get = (n) => w.find(n);
    return {
      T: window.T, frames: e.frameCount, time: e.time, steps: e.physics.steps,
      ballY: get('Ball').transform.position.y, crates: w.findObjectsWithTag('Crate').map((c) => c.transform.position.y),
      bobY: get('Bobber').transform.position.y, tip: get('Bobber/Tip').transform.rotation.y, particles: get('Smoke').getComponent('ParticleSystem').particleCount,
      door: get('Door').transform.rotation.y, calls: e.renderer.info.render.calls, hud: document.getElementById('hits').textContent, programs: e.renderer.info.programs.length,
    };
  });
  console.log(JSON.stringify(r, null, 1));
  await page.screenshot({ path: OUT + '/runtime.png' });
  assert.deepEqual(log.errors, []);
  assert.deepEqual(r.T.log, ['awake', 'start ball']);
  assert.equal(r.T.targetName, 'Ball');
  assert.equal(r.T.zone, 'Ball');
  assert.ok(r.T.lastHit.contacts > 0);
  assert.ok(r.T.lastHit.normalY > 0.9, 'normal points at the object that was hit');
  assert.ok(r.crates.every((y) => y > 0.3 && y < 8), 'crates rest on the floor');
  assert.ok(r.T.grounded && Math.abs(r.T.walkerY - 1.02) < 0.06, 'walker stands on the floor');
  assert.ok(r.T.walkerZ < 2.5, 'walker moved');
  assert.equal(r.T.ray.name, 'Floor');
  assert.ok(r.particles > 5);
  assert.ok(Math.abs(r.door) > 5, 'the motor turned the door');
  assert.ok(r.bobY >= 2.99 && r.bobY <= 4.01);
  // Something marked static can still be moved, by a script or in the editor while playing.
  const hit = () => page.evaluate(async () => { const { Engine, Physics } = await import('agentic-engine'); const h = Physics.raycastAll({ x: 4.5, y: 6, z: 4.5 }, { x: 0, y: -1, z: 0 }, 20).find((x) => x.gameObject.name === 'Floor'); return [Engine.current.world.find('Floor').isStatic, h && (+h.point.y.toFixed(2) || 0)]; });
  assert.deepEqual(await hit(), [true, 0]);
  await page.evaluate(async () => { const { Engine } = await import('agentic-engine'); Engine.current.world.find('Floor').transform.position.y = -1.5; });
  await page.waitForTimeout(1200);
  assert.deepEqual(await hit(), [true, -1.5]);
});
