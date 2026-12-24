// Safari's engine. Needs WebKitWebDriver, and a display (xvfb-run): apt install webkit2gtk-driver xvfb
// Skipped where that is missing. The first test covers what broke in Safari, in Chromium.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launch, OUT, ROOT, startServer } from './harness.mjs';

const has = spawnSync('which', ['WebKitWebDriver', 'xvfb-run']).status === 0, BROWSER = '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', wait = (ms) => new Promise((r) => setTimeout(r, ms));
let server;
before(async () => { server = await startServer(); });
after(() => server?.close());

test('a browser that refuses controllers in frames still plays, and errors say what is wrong', async (t) => {
  const { browser, ctx } = await launch(); t.after(() => browser.close());
  await ctx.addInitScript(() => { if (window !== top) navigator.getGamepads = () => { throw new DOMException('not allowed', 'SecurityError'); }; });
  const page = await ctx.newPage(); await page.goto(server.url + '?sample=ramen-night'); await page.waitForFunction(() => window.ed?.backend && ed.view);
  await page.click('[aria-label="Play"]'); await page.waitForTimeout(3000);
  assert.deepEqual(await page.evaluate(() => ed.logs.map((l) => l.text)), []);
  const frame = page.frames().find((f) => f !== page.mainFrame());
  await frame.evaluate(() => { requestAnimationFrame(() => { throw new TypeError('the real reason'); }); }); await page.waitForTimeout(500);
  assert.deepEqual(await page.evaluate(() => ed.logs.map((l) => l.text)), ['TypeError: the real reason'], 'once, in full');
  // Nothing may come from an older build that the browser kept.
  const own = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((n) => n.startsWith(location.origin) && !/fonts|icon|chunks/.test(n))), inner = await frame.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /runtime/.test(n)));
  assert.ok(own.length > 2 && inner.length > 1); assert.deepEqual([...own, ...inner].filter((n) => !/\?v=\w{8}$/.test(n)), []);
});

describe('WebKit', { skip: !has && 'WebKitWebDriver is not installed' }, () => {
  for (const s of JSON.parse(readFileSync(path.join(ROOT, 'samples/index.json'), 'utf8'))) test(`${s.name} opens and plays`, async (t) => {
    const port = 4500 + Math.floor(Math.random() * 3000), local = { no_proxy: 'localhost,127.0.0.1', NO_PROXY: 'localhost,127.0.0.1' };
    const d = spawn('xvfb-run', ['-a', '-s', '-screen 0 1400x900x24', 'WebKitWebDriver', '--port=' + port], { stdio: 'ignore', detached: true, env: { ...process.env, ...local, LIBGL_ALWAYS_SOFTWARE: '1', WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS: '1' } });
    t.after(() => { try { process.kill(-d.pid); } catch { /* gone */ } });
    const call = async (method, p, body) => { const j = await (await fetch(`http://127.0.0.1:${port}${p}`, { method, body: body && JSON.stringify(body) })).json(); if (j.value?.error) throw new Error(JSON.stringify(j.value).slice(0, 400)); return j.value; };
    for (let i = 0; i < 40; i++) { try { await call('GET', '/status'); break; } catch { await wait(250); } }
    const S = '/session/' + (await call('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: BROWSER, args: ['--automation'] } } } })).sessionId, js = (script) => call('POST', S + '/execute/sync', { script, args: [] });
    await call('POST', S + '/window/rect', { width: 1300, height: 800 }).catch(() => {});
    // three.js pages load it from a CDN, which this browser can't be given another copy of. Point them at ours.
    const file = path.join(OUT, 'webkit-' + s.file); writeFileSync(file, readFileSync(path.join(ROOT, 'samples', s.file), 'utf8').replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/three@([\d.]+)\//g, (_, v) => `${server.url}node_modules/.three-versions/${v}/`));
    await call('POST', S + '/url', { url: server.url + '?sample=' + s.file });
    const ready = async (more = '') => { for (let i = 0; i < 60; i++) { if (await js(`return !!(window.ed && ed.backend && ed.view && (ed.backend.ready ?? true) ${more})`).catch(() => false)) return; await wait(300); } throw new Error('never opened: ' + await js('return JSON.stringify([ed.backend?.kind, ed.logs.map((l) => l.text)])')); };
    if (/cdn\.jsdelivr/.test(readFileSync(path.join(ROOT, 'samples', s.file), 'utf8'))) { await wait(1500); await js(`const x = new DataTransfer(); x.items.add(new File([${JSON.stringify(readFileSync(file, 'utf8')).replace(/</g, '\\u003c')}], 'camp.html', { type: 'text/html' })); dispatchEvent(new DragEvent('drop', { dataTransfer: x, bubbles: true, cancelable: true }));`); await ready("&& ed.project.name === 'camp'"); } else await ready();
    await wait(800); assert.equal(await js('return document.querySelector(\'[aria-label="Play"]\').disabled'), false, 'Play is ready');
    await js('document.querySelector(\'[aria-label="Play"]\').click()'); await wait(6000);
    writeFileSync(path.join(OUT, `webkit-${s.file}.png`), Buffer.from(await call('GET', S + '/screenshot'), 'base64'));
    assert.deepEqual(await js('return [ed.play, ed.logs.filter((l) => l.level === "error").map((l) => l.text + " " + (l.stack || "")).slice(0, 3)]'), ['playing', []]);
    await call('DELETE', S).catch(() => {});
  });
});
