// Takes the pictures used by the README and link previews: node tests/e2e/pictures.mjs
import path from 'node:path';
import { launch, ROOT, startServer } from './harness.mjs';
const s = await startServer(), { browser } = await launch(), { routeCdn } = await import('./harness.mjs');
async function take(name, sample, w, h, scale, prepare) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale }); await routeCdn(ctx);
  const page = await ctx.newPage(); await page.goto(`${s.url}?sample=${sample}`);
  await page.waitForFunction(() => window.ed?.backend && (ed.backend.ready ?? true) && ed.view && !ed.view.dirty, null, { timeout: 30000 }); await page.waitForTimeout(900);
  await prepare(page); await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(ROOT, name), ...(name.endsWith('.jpg') ? { type: 'jpeg', quality: 86 } : {}) }); await ctx.close();
}
const pick = (page, name) => page.evaluate((n) => ed.select([...ed.backend.byId.values()].find((x) => x.name === n).id), name);
await take('.github/screenshot.jpg', 'ramen-night', 1500, 900, 2, async (page) => {
  await page.click('button[aria-label="HTML"]'); await page.waitForTimeout(300); await pick(page, 'Ninja');
  await page.evaluate(() => { const v = ed.view; v.pivot.set(0.1, 2.35, 0); v.dist = 8.2; v.rot.setFromEuler(v.cam.rotation.clone().set(-0.06, 0.12, 0, 'YXZ')); v.dirty = true; });
});
await take('static/social.png', 'ramen-night', 1200, 630, 1, async (page) => {
  await page.evaluate(() => { ed.view.grid = false; ed.view.dirty = true; }); await pick(page, 'Ninja');
  await page.evaluate(() => { const v = ed.view; v.pivot.set(0.2, 2.4, 0); v.dist = 8; v.rot.setFromEuler(v.cam.rotation.clone().set(-0.06, 0.12, 0, 'YXZ')); v.dirty = true; });
});
await browser.close(); s.close();
