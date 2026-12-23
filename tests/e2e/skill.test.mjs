// The skill's own scripts, run the way Claude runs them.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ROOT } from './harness.mjs';

const SKILL = path.join(ROOT, 'skills/agentic-engine'), CABIN = path.join(SKILL, 'evals/fold-saved-edits-into-code/files/cabin.html');
const run = (script, ...args) => new Promise((ok) => execFile(process.execPath, [path.join(SKILL, 'scripts', script), ...args], { cwd: dir, timeout: 60000 }, (e, out, err) => ok({ code: e?.code ?? 0, out: out + err })));
let dir;
before(async () => { dir = await mkdtemp(path.join(tmpdir(), 'ae-skill-test-')); });
after(() => rm(dir, { recursive: true, force: true }));

test('look.mjs takes a picture, lists what is drawn, and tidies up', async () => {
  const profiles = async () => (await readdir(tmpdir())).filter((f) => f.startsWith('ae-look-')).length, was = await profiles();
  const r = await run('look.mjs', path.join(SKILL, 'assets/template.html'), 'shot.png', '--wait', '1', '--objects');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^Camera fov/m); assert.match(r.out, /No errors or warnings/);
  assert.ok((await stat(path.join(dir, 'shot.png'))).size > 5000);
  assert.ok((await profiles()) <= was, 'leaves nothing behind');
});

test('look.mjs --same tells two pages apart, but not two runs of a moving one', async () => {
  const text = await readFile(CABIN, 'utf8'), from = text.indexOf('<!--'), to = text.indexOf('</script>', text.indexOf('ae-apply')) + 9;
  await writeFile(path.join(dir, 'before.html'), text); await writeFile(path.join(dir, 'lost.html'), text.slice(0, from) + text.slice(to));
  const [same, lost] = await Promise.all([run('look.mjs', 'before.html', '--same', CABIN, '--wait', '1.5'), run('look.mjs', 'lost.html', '--same', 'before.html', '--wait', '1.5')]);
  assert.equal(same.code, 0, same.out); assert.match(same.out, /^Same\. Both draw the same 44 things/m);
  assert.equal(lost.code, 1); assert.match(lost.out, /Only in before\.html:[^]*#c7591f[^]*"Cabin \(1\)"/);
});

test('every script explains itself', async () => {
  for (const s of ['look.mjs', 'open.mjs', 'validate.mjs']) { const r = await run(s, '--help'); assert.equal(r.code, 0, s); assert.match(r.out, new RegExp('node ' + s.replace('.', '\\.')), s); }
});
