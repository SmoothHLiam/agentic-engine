// node validate.mjs page.html [--fix] [--json]
// Checks a page the same way the editor does and says what is wrong, with line numbers.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { applyEdits, lineCol, type TextEdit } from '../shared/markup.ts';
import { validatePage } from '../shared/validate.ts';

const args = process.argv.slice(2), has = (f: string) => { const i = args.indexOf(f); if (i < 0) return false; args.splice(i, 1); return true; };
const fix = has('--fix'), json = has('--json');
const help = has('--help');
if (help || !args.length) { console.log('node validate.mjs <page.html> [more pages] [--fix] [--json]\n\n--fix   corrects misspelled names and values where the answer is clear\n--json  prints the findings as JSON'); process.exit(help ? 0 : 1); }

let failed = false;
for (const file of args) {
  if (!existsSync(file) || !statSync(file).isFile()) { console.error(`${file}: no such file`); failed = true; continue; }
  let text = readFileSync(file, 'utf8');
  /** Script files the page loads from its own folder, so their classes are known. */
  const files = () => { const list = [{ path: path.basename(file), text }]; for (const m of text.matchAll(/(?:src=|from\s*|import\s*\(?)["'](\.{0,2}\/?[\w./-]+\.m?js)["']/g)) { const p = path.resolve(path.dirname(file), m[1]); if (existsSync(p) && !/^https?:/.test(m[1])) list.push({ path: path.relative(path.dirname(file), p).split(path.sep).join('/'), text: readFileSync(p, 'utf8') }); } return list; };
  let r = validatePage(text, files(), path.basename(file)), fixed = 0;
  if (fix) for (let round = 0; round < 4; round++) {
    const edits: TextEdit[] = [];
    for (const d of r.diagnostics) if (d.fix && !d.path && !d.fix.edits.some((e) => edits.some((x) => e.from < x.to && x.from < e.to))) { edits.push(...d.fix.edits); fixed++; }
    if (!edits.length) break;
    text = applyEdits(text, edits);
    r = validatePage(text, files(), path.basename(file));
  }
  if (fixed) writeFileSync(file, text);
  const errors = r.diagnostics.filter((d) => d.severity === 'error').length, warnings = r.diagnostics.filter((d) => d.severity === 'warning').length;
  if (errors) failed = true;
  if (json) { console.log(JSON.stringify({ file, kind: r.kind, scenes: r.scenes, scripts: r.scripts, fixed, diagnostics: r.diagnostics.map((d) => ({ severity: d.severity, message: d.message, file: d.path ?? file, ...lineCol(d.path ? readFileSync(path.resolve(path.dirname(file), d.path), 'utf8') : text, d.from), fixable: !!d.fix })) }, null, 2)); continue; }
  for (const d of r.diagnostics) { const at = lineCol(d.path ? readFileSync(path.resolve(path.dirname(file), d.path), 'utf8') : text, d.from); console.log(`${d.path ? path.join(path.dirname(file), d.path) : file}:${at.line}:${at.col}: ${d.severity}: ${d.message}${d.fix ? ` [--fix: ${d.fix.label}]` : ''}`); }
  const what = r.kind === 'native' ? `${r.scenes.map((s) => `scene "${s.name}" with ${s.objects} objects`).join(', ')}${r.scripts.length ? `, scripts ${r.scripts.join(', ')}` : ''}` : r.kind === 'three' ? 'an ordinary three.js page, which the editor can open as it is' : 'no 3D scene';
  console.log(`${file}: ${errors ? `${errors} error${errors > 1 ? 's' : ''}` : 'OK'}${warnings ? `, ${warnings} warning${warnings > 1 ? 's' : ''}` : ''}${fixed ? `, ${fixed} fixed` : ''}. ${what[0].toUpperCase()}${what.slice(1)}.`);
}
process.exit(failed ? 1 : 0);
