// Quick look: node tests/e2e/look.mjs <query> <out.png> [js to run in the page]
import { startServer, launch, watch, OUT } from './harness.mjs';
const [, , query = '', out = 'look.png', js = '', wait = '1500', vw = '1440', vh = '900'] = process.argv;
const s = await startServer(), { browser, ctx } = await launch({ context: { viewport: { width: Number(vw), height: Number(vh) } } }), page = await ctx.newPage(), log = watch(page);
await page.goto(s.url + query);
await page.waitForTimeout(3500);
if (js) { const r = await page.evaluate(js); if (r !== undefined) console.log(JSON.stringify(r)); await page.waitForTimeout(Number(wait)); }
await page.screenshot({ path: `${OUT}/${out}` });
console.log(log.all.slice(0, 40).join('\n'));
await browser.close(); s.close();
