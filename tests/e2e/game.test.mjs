// Plays Nine Lanterns from start to finish with real key events, as fast as the physics can run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, OUT, startServer, watch } from './harness.mjs';

/** Runs in the page. Follows a route, deciding each frame which keys a player would hold. */
async function climb({ limit, verbose }) {
  const { Engine } = await import('agentic-engine'), e = Engine.current, w = e.world, held = new Set(), log = [], draw = e.render;
  const key = (code, on) => { if (on === held.has(code)) return; if (on) held.add(code); else held.delete(code); dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, key: code === 'Space' ? ' ' : code.slice(3).toLowerCase(), bubbles: true })); };
  const body = w.find('Ninja'), p = body.transform.position, n = body.getComponent('Ninja'), game = w.find('Game').getComponent('Climb');
  const lamp = (i) => { const g = w.find(`Lantern ${i}`); return { x: g.transform.position.x, get lit() { return !!g.getComponent('Lantern').lit; } }; };
  const L = (i) => ['lamp', i], S = (x, y, from, high) => ['stand', x, y, from, high], W = (dir, top, x) => ['walls', dir, top, x], R = (name, x, y, edge) => ['ride', name, x, y, edge], H = (x) => ['hop', x];
  const route = [S(1.2, 1.1), L(1), S(1.2, 1.1), S(-2, 2.6), S(1.6, 4.2, -1.5), L(2), S(1.1, 4.2), W(-1, 12.4, -2.2), S(-2.2, 12.4), L(4), S(-1.7, 12.4), R('Swing Board', 2.5, 15.55, -1.6), S(2.4, 15.55), L(5), S(2, 15.55), H(-1.9), L(6), S(2.2, 19.6, -1.1, true), W(1, 28.5, -0.3), S(-0.4, 28.5), L(8), S(-0.8, 28.5), R('Roof Lift', 0.4, 32.2, -1), S(0.3, 32.2), L(9), S(2.3, 32.2)];
  e.pause(true); e.render = () => {};
  let retries = 0, i = 0, t = 0, jumpFor = 0, wait = 0, since = 0, dirWall = 0;
  const reach = (x, d = 0.1) => (Math.abs(p.x - x) < d ? 0 : Math.sign(x - p.x)), leap = (s) => { if (wait <= 0 && jumpFor <= 0) { jumpFor = s; wait = s + 0.12; } };
  while (t < limit && game.playing && i < route.length) {
    const g = route[i], foot = p.y - 0.72, ground = n.onGround; let dir = 0, done = false;
    if (g[0] === 'lamp') { const l = lamp(g[1]); done = l.lit; dir = reach(l.x, 0.15); if (ground && Math.abs(l.x - p.x) < 2.6) leap(0.42); }
    if (g[0] === 'stand') { const [, x, y, from, high] = g; done = ground && Math.abs(foot - y) < 0.2 && Math.abs(p.x - x) < 0.45; const start = !high && from !== undefined && ground && foot < y - 0.3 && Math.abs(p.x - from) > 0.25; dir = start ? reach(from) : high && !ground && foot < y ? reach(from) : reach(x); if (ground && !start && (y > foot + 0.25 || Math.abs(x - p.x) > 1.6)) leap(0.42); }
    if (g[0] === 'walls') { const [, first, top, x] = g, side = n.wallSide(); if (since === 0) dirWall = first; if (ground && foot > top - 0.3) done = true; else if (foot > top - 0.2) dir = reach(x); else if (ground) { dirWall = first; dir = wait > 0 ? 0 : first; leap(0.42); } else { if (side && n.v.y < 4 && wait <= 0) { leap(0.4); dirWall = -side; } dir = dirWall; } }
    if (g[0] === 'ride') { const [, name, x, y, edge] = g, q = w.find(name).transform.position, up = q.y + 0.1, on = ground && Math.abs(foot - up) < 0.25 && Math.abs(q.x - p.x) < 0.95; if (on) { dir = reach(q.x, 0.2); if (y - foot < 1.75 && Math.abs(x - q.x) < 3) done = true; } else { const calls = up - foot < 1.7 && up - foot > -1 && Math.abs(q.x - p.x) < 1.9; dir = calls || !ground ? reach(q.x, 0.15) : reach(edge); if (ground && calls) leap(0.42); } }
    if (g[0] === 'hop') { done = n.sprung && n.v.y > 0; dir = reach(g[1], 0.15); if (ground) leap(0.42); }
    if (done) { if (verbose) log.push(`${t.toFixed(1)}s ${g.slice(0, 3).join(' ')} at ${p.x.toFixed(1)}, ${foot.toFixed(1)}`); i++; since = 0; continue; }
    key('KeyD', dir > 0); key('KeyA', dir < 0); key('Space', jumpFor > 0);
    e.tick(1 / 60); t += 1 / 60; jumpFor -= 1 / 60; wait -= 1 / 60; since++;
    if (since === 60 * (g[0] === 'walls' ? 11 : 5) && i > 1 && retries++ < 12) { log.push(`${t.toFixed(1)}s missed ${g.slice(0, 3).join(' ')}, trying again from ${p.x.toFixed(1)}, ${foot.toFixed(1)}`); i -= g[4] === true ? 2 : 1; since = 0; const l = route[i]; if (l[0] === 'lamp') { i--; } }
    if (since > 60 * 14) { log.push(`stuck on ${g.join(' ')} at ${p.x.toFixed(2)}, ${foot.toFixed(2)}`); break; }
  }
  for (let k = 0; k < 90 && game.playing; k++) { key('KeyD', true); e.tick(1 / 60); }
  for (const k of [...held]) key(k, false);
  for (let k = 0; k < 150; k++) e.tick(1 / 60);
  e.render = draw; e.pause(false);
  return { log, lit: game.lit, won: !game.playing, clock: Math.round(game.clock), step: `${i} of ${route.length}`, result: document.getElementById('result').textContent };
}

test('Nine Lanterns can be finished', async () => {
  const s = await startServer(), { browser, ctx } = await launch({ context: { viewport: { width: 1280, height: 720 } } }), page = await ctx.newPage(), log = watch(page);
  try {
    await page.goto(s.url + 'samples/nine-lanterns.html');
    await page.waitForFunction(() => document.querySelector('#hud.on'), null, { timeout: 20000 });
    await page.waitForTimeout(1200);
    const r = await page.evaluate(climb, { limit: 150, verbose: true });
    console.log(r.log.join('\n'), '\n', JSON.stringify({ ...r, log: undefined }));
    await page.waitForTimeout(1900);
    await page.screenshot({ path: `${OUT}/lanterns-end.png` });
    assert.deepEqual([r.won, r.lit, r.result], [true, 9, 'Every lantern lit']);
    // Falling a long way brings the ninja back to the last lantern, and restarting starts over.
    await page.click('#again');
    await page.waitForFunction(async () => { const { Engine } = await import('agentic-engine'); return Engine.current.world.find('Game')?.getComponent('Climb')?.playing === true; }, null, { timeout: 10000 });
    await page.waitForTimeout(500);
    const back = await page.evaluate(async () => { const { Engine } = await import('agentic-engine'), e = Engine.current, w = e.world, g = w.find('Game').getComponent('Climb'), p = w.find('Ninja').transform.position; const fresh = [g.lit, g.clock < 1, document.querySelectorAll('#lamps i.lit').length]; g.checkpoint.set(2, 16.4, 0); p.set(0, 16, 0); e.pause(true); let low = 99; for (let i = 0; i < 90; i++) { e.tick(1 / 60); low = Math.min(low, p.y); } e.pause(false); return { fresh, low, y: p.y }; });
    assert.deepEqual(back.fresh, [0, true, 0]);
    assert.ok(back.y > 14, `came back to ${back.y}, lowest ${back.low}`);
    assert.deepEqual(log.errors, []);
  } finally { await browser.close(); s.close(); }
});
