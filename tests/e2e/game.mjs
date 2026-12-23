// Screenshots of a sample in edit mode, the Game tab, and while playing: node tests/e2e/game.mjs <sample> [seconds]
import { startServer, launch, watch, OUT } from './harness.mjs';
const [, , sample, secs = '4', vw = '1440', vh = '900'] = process.argv, s = await startServer(), { browser, ctx } = await launch({ context: { viewport: { width: +vw, height: +vh } } }), page = await ctx.newPage(), log = watch(page);
await page.goto(s.url + '?sample=' + sample); await page.waitForTimeout(3500);
await page.screenshot({ path: `${OUT}/${sample}-edit.png` });
await page.keyboard.press('Shift+Space'); await page.click('[aria-label="Play"]'); await page.waitForTimeout(+secs * 1000);
await page.evaluate(() => { const d = document.querySelector('[data-win=game]'); d && d.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
await page.dblclick('[data-tab=game]'); await page.waitForTimeout(2500);
await page.screenshot({ path: `${OUT}/${sample}-play.png` });
console.log(await page.evaluate(() => ed.logs.map((l) => `${l.level}: ${l.text} ${l.at ? l.at.line : ''}`).join('\n')));
console.log(log.errors.join('\n')); await browser.close(); s.close();
