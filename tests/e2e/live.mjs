// Opens a plain three.js page and prints what the editor made of it: node tests/e2e/live.mjs <fixture> [js]
import { startServer, launch, watch, OUT } from './harness.mjs';
const [, , file, js = '', name = file.replace(/\W/g, '-')] = process.argv;
const s = await startServer(), { browser, ctx } = await launch(), page = await ctx.newPage(), log = watch(page);
await page.goto(s.url + '?src=' + encodeURIComponent(`/fixtures/live/${file}`));
try { await page.waitForFunction(() => window.ed?.backend?.ready && ed.view && !ed.view.dirty, null, { timeout: 20000 }); } catch { console.log('NEVER READY'); }
await page.waitForTimeout(600);
console.log(await page.evaluate(() => { const out = []; const v = (n, d) => { if (out.length < 40) out.push('  '.repeat(d) + `${n.name} [${n.icon}${n.prefab ? ' ' + n.prefab.name + (n.prefab.isRoot ? '*' : '') : ''}] ${n.id} ${n.comps.map((c) => c.label + (c.props.length ? `(${c.props.map((p) => p.name).join(',')})` : '')).join(' | ')}`); n.children.forEach((c) => v(c, d + 1)); }; ed.backend?.roots.forEach((n) => v(n, 0)); return out.join('\n'); }));
if (js) { const r = await page.evaluate(js); if (r !== undefined) console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 1)); await page.waitForTimeout(900); }
await page.screenshot({ path: `${OUT}/live-${name}.png` });
console.log((await page.evaluate(() => ed.logs.map((l) => `${l.level}: ${l.text} ${l.at ? l.at.line : ''}`).join('\n'))) + '\nPAGE: ' + log.errors.join('\n'));
await browser.close(); s.close();
