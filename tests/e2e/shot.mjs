// Fast screenshots: node tests/e2e/shot.mjs <sample|query> <edit|play|game> <name> [WxH] [js]
import { startServer, launch, watch, OUT } from './harness.mjs';
const [, , what, mode = 'edit', name = 'shot', size = '1440x900', js = ''] = process.argv, [w, h] = size.split('x').map(Number);
const s = await startServer(), { browser, ctx } = await launch({ context: { viewport: { width: w, height: h } } }), page = await ctx.newPage(), log = watch(page);
await page.goto(s.url + (what.startsWith('?') ? what : '?sample=' + what));
await page.waitForFunction(() => window.ed?.backend && ed.view && !ed.view.dirty, null, { timeout: 25000 });
await page.waitForTimeout(500);
if (js) { const r = await page.evaluate(js); if (r !== undefined) console.log(typeof r === 'string' ? r : JSON.stringify(r)); await page.waitForTimeout(700); }
if (mode !== 'edit') { if (mode === 'game') await page.click('[data-tab=game]'); else await page.click('[aria-label="Play"]'); await page.dblclick('[data-tab=game]'); await page.waitForTimeout(mode === 'play' ? 3500 : 2500); }
await page.screenshot({ path: `${OUT}/${name}.png` });
console.log((await page.evaluate(() => ed.logs.map((l) => `${l.level}: ${l.text} ${l.at ? l.at.line : ''}`).join('\n'))) + log.errors.join('\n'));
await browser.close(); s.close();
