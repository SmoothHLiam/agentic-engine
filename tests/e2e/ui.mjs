// Helpers for driving the editor with a real mouse and keyboard.
import { after, before } from 'node:test';
import { launch, startServer, watch } from './harness.mjs';

let server, browser, ctx;
export function setup(o) { before(async () => { server = await startServer(); ({ browser, ctx } = await launch(o)); }); after(async () => { await browser?.close(); server?.close(); }); }

/** Opens a page in the editor. It is closed when the test ends, however it ends. */
export async function openEditor(t, fixture = 'yard.html', query = '') {
  const page = await ctx.newPage(), log = watch(page);
  t.after(() => page.close());
  await page.goto(`${server.url}?src=${encodeURIComponent(`/fixtures/${fixture}`)}${query}`);
  await page.waitForFunction(() => window.ed?.backend && ed.view && !ed.view.dirty && document.querySelector('.tr[data-id]'), null, { timeout: 25000 });
  const ui = {
    page, log,
    text: () => page.evaluate(() => ed.project.mainText),
    /** The tag that opens an object, as it is written in the file. */
    tag: async (name) => { const m = new RegExp(`<object[^>]*name="${name}"[^>]*>`).exec(await ui.text()); return m ? m[0] : null; },
    row: (name) => page.locator('.win-hierarchy .tr[data-id]').filter({ has: page.locator(`span.clip:text-is("${name}")`) }).first(),
    names: () => page.locator('.win-hierarchy .tr[data-id] span.clip').allTextContents(),
    selected: () => page.evaluate(() => ed.nodes.map((n) => n.name)),
    field: (label) => page.locator('.win-inspector').getByLabel(label, { exact: true }).first(),
    menu: async (...path) => { for (const [i, p] of path.entries()) { const it = page.locator('[role=menuitem]').filter({ hasText: new RegExp(`^${p.replace(/[.()+]/g, '\\$&')}`) }).last(); if (i < path.length - 1) await it.hover(); else await it.click(); await page.waitForTimeout(60); } },
    bar: async (name, ...path) => { await page.locator('.menubar button, header button').filter({ hasText: new RegExp(`^${name}$`) }).first().click(); await ui.menu(...path); },
    drag: async (a, b, o = {}) => { await page.mouse.move(a.x, a.y); await page.mouse.down({ button: o.button }); const n = o.steps ?? 8; for (let i = 1; i <= n; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n); if (o.hold) await o.hold(); await page.mouse.up({ button: o.button }); await page.waitForTimeout(80); },
    middle: async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, top: b.y, h: b.height }; },
    /** Where a point of the world is on screen in the Scene view. */
    at: (p) => page.evaluate((p) => { ed.view.anim = null; ed.view.dirty = true; ed.view.tick(performance.now()); const v = ed.view, r = v.canvas.getBoundingClientRect(), q = v.pivot.clone().set(...p).project(v.cam); return { x: r.left + ((q.x + 1) / 2) * r.width, y: r.top + ((1 - q.y) / 2) * r.height }; }, p),
    pos: (name) => page.evaluate((n) => { const g = [...ed.backend.byId.values()].find((x) => x.name === n); return g && ed.backend.transformOf(g.id).position; }, name),
    /** Insists that the file matches, and shows only the objects when it doesn't. */
    file: async (re, not = false) => { const t = await ui.text(); if (re.test(t) === not) throw new Error(`${not ? 'Did not expect' : 'Expected'} ${re} in:\n${(/<assets>[\s\S]*<\/scene>/.exec(t)?.[0] ?? t).slice(0, 3000)}`); },
    /** Types into a name being edited. */
    name: async (v) => { await page.locator('input.ren').waitFor(); await page.waitForFunction(() => document.activeElement?.classList.contains('ren')); await page.keyboard.type(v); await page.keyboard.press('Enter'); },
  };
  return ui;
}
