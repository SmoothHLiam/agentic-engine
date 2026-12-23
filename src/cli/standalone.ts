// Writes a copy of a page with everything inside it:
//
//   node standalone.mjs page.html               writes page.standalone.html beside it
//   node standalone.mjs page.html somewhere.html
//
// The copy needs no network and no other files, so it opens with a double-click and works on sites that
// block outside scripts. It is for viewing: keep editing the original, which stays small and readable.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isTextFile, Project } from '../editor/core/project.ts';
import { standalone } from '../editor/core/standalone.ts';
// @ts-ignore The skill's scripts are plain JavaScript.
import { fromWeb, ownFile, usedBy } from '../../skills/agentic-engine/scripts/lib.mjs';

const args = process.argv.slice(2), help = args.some((a) => /^--?h(elp)?$/.test(a));
if (help || !args.length) { console.log('node standalone.mjs <page.html> [out.html]\n\nWrites a copy that needs no network and no other files.'); process.exit(help ? 0 : 1); }
if (!existsSync(args[0])) { console.error(`There is nothing at ${args[0]}`); process.exit(1); }
const file = realpathSync(args[0]), root = path.dirname(file), out = path.resolve(args[1] ?? args[0].replace(/\.html?$/i, '') + '.standalone.html');
if (out === file) { console.error('That would overwrite the page itself. Give the copy another name.'); process.exit(1); }

const p = new Project();
p.main = path.basename(file); p.origin = { kind: 'file', label: file };
for (const f of usedBy(file, root) as string[]) { const k = path.relative(root, f).split(path.sep).join('/'), b = readFileSync(f); if (isTextFile(k)) p.setText(k, b.toString('utf8')); else p.setBytes(k, new Uint8Array(b)); }
const need = async (what: string, b: Buffer | null): Promise<string> => { if (!b) throw new Error(`${what} couldn't be downloaded.`); return b.toString('utf8'); };
try {
  const html = await standalone(p, p.mainText, { asset: async (a) => need(a, await ownFile(a)), fetchText: async (u) => need(u, await fromWeb(u)) });
  writeFileSync(out, html);
  const r = path.relative(process.cwd(), out);
  console.log(`Saved ${r.startsWith('..') ? out : r} (${(Buffer.byteLength(html) / 1e6).toFixed(1)} MB). It needs no network and no other files.`);
} catch (e) { console.error((e as Error).message); process.exit(1); }
