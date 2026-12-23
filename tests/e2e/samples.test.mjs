// Every sample opens, plays without errors, and still works as one offline file.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { launch, ROOT, startServer, watch } from './harness.mjs';

let server, browser, ctx;
before(async () => { server = await startServer(); ({ browser, ctx } = await launch({ context: { viewport: { width: 1200, height: 760 } } })); });
after(async () => { await browser?.close(); server?.close(); });

/** How many clearly different colours a picture has: a blank or broken page has almost none. */
const colours = (page) => page.evaluate(() => { const c = document.querySelector('canvas'), t = document.createElement('canvas'); t.width = 48; t.height = 27; return new Promise((r) => requestAnimationFrame(() => { const g = t.getContext('2d'); g.drawImage(c, 0, 0, 48, 27); const d = g.getImageData(0, 0, 48, 27).data, s = new Set(); for (let i = 0; i < d.length; i += 4) s.add(((d[i] >> 5) << 6) | ((d[i + 1] >> 5) << 3) | (d[i + 2] >> 5)); r(s.size); })); });

describe('samples', { concurrency: 2 }, () => {
  for (const s of JSON.parse(readFileSync(path.join(ROOT, 'samples/index.json'), 'utf8'))) test(s.name, async (t) => {
    const page = await ctx.newPage(), log = watch(page); t.after(() => page.close());
    await page.goto(`${server.url}?sample=${s.file}`);
    await page.waitForFunction(() => window.ed?.backend && (ed.backend.ready ?? true) && ed.view, null, { timeout: 30000 });
    assert.deepEqual(await page.evaluate(() => ed.logs.filter((l) => l.level !== 'log').map((l) => l.text)), [], 'nothing to complain about');
    // Drawing the Scene view must not lose the sky's light or the fog.
    const air = await page.evaluate(async () => { for (let i = 0; i < 3; i++) { ed.view.dirty = true; await new Promise((r) => setTimeout(r, 120)); } const s = ed.backend.scene, w = ed.native?.world; return w && [!!s.fog, w.settings.fog !== 'none', w.settings.ambientMode === 'skybox' ? !!s.environment : true]; });
    if (air) assert.deepEqual([air[0], air[2]], [air[1], true], 'the Scene view keeps the light and fog');
    await page.click('[aria-label="Play"]'); await page.waitForTimeout(5000);
    assert.deepEqual(await page.evaluate(() => [ed.play, ed.logs.filter((l) => l.level === 'error').map((l) => l.text)]), ['playing', []]);
    await page.click('[aria-label="Stop"]'); await page.waitForTimeout(200);
    await page.click('button[aria-label="Export"]'); await page.click('[role=radio]:has-text("Standalone HTML")');
    const [d] = await Promise.all([page.waitForEvent('download', { timeout: 40000 }), page.click('button:text-is("Build")')]), html = readFileSync(await d.path(), 'utf8');
    assert.deepEqual(log.errors, []);
    const off = await browser.newContext({ viewport: { width: 960, height: 540 } }), alone = await off.newPage(), errs = watch(alone), asked = []; t.after(() => off.close());
    await off.route('**', (r) => { const u = r.request().url(); if (u === 'http://alone.test/') return r.fulfill({ contentType: 'text/html', body: html }); if (/^(data|blob):/.test(u)) return r.continue(); if (!/favicon/.test(u)) asked.push(u); return r.abort(); });
    await alone.addInitScript(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, o) { return g.call(this, k, /webgl/.test(k) ? { ...o, preserveDrawingBuffer: true } : o); }; });
    await alone.goto('http://alone.test/'); await alone.waitForFunction(() => document.querySelector('canvas'), null, { timeout: 20000 }); await alone.waitForTimeout(4000);
    assert.deepEqual([asked, errs.errors], [[], []], 'needs nothing from the network');
    assert.ok((await colours(alone)) > 8, 'and shows a picture');
  });
});
