import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validatePage } from '../../src/shared/validate.ts';
import { applyEdits } from '../../src/shared/markup.ts';

const page = (scene: string, code = '') => `<!doctype html><html><head>
<script type="importmap">{"imports":{"three":"x","agentic-engine":"y"}}</script></head><body>
<script type="text/ae-scene">${scene}</script>
<script type="module">import { Behaviour, register } from 'agentic-engine';\n${code}</script></body></html>`;
const messages = (html: string) => validatePage(html).diagnostics.map((d) => `${d.severity}: ${d.message}`);

test('a good page has nothing to report', () => {
  assert.deepEqual(messages(page('<scene><object name="C"><Camera/></object></scene>')), []);
  assert.deepEqual(messages(readFileSync(new URL('../e2e/fixtures/runtime.html', import.meta.url), 'utf8')), []);
});

test('misspellings come with a suggestion and a fix', () => {
  const html = page('<scene><object name="C"><Camera feildOfView="40"/><Rigidbodyy/></object><object><MeshFilter mesh="cubee"/><MeshRenderer material="Wod"/></object><assets><material name="Wood"/></assets></scene>');
  const m = messages(html).join('\n');
  assert.match(m, /Camera has no "feildOfView"\. Did you mean "fieldOfView"\?/);
  assert.match(m, /called Rigidbodyy\. Did you mean Rigidbody\?/);
  assert.match(m, /called "cubee"\. Did you mean "cube"\?/);
  assert.match(m, /<material> called "Wod"\. Did you mean "Wood"\?/);
  assert.ok(validatePage(html).diagnostics.every((d) => d.fix));
});

test('three.js names are translated', () => {
  assert.match(messages(page('<scene><assets><material name="A" roughness="0.4" color="#FFFFFF80"/></assets><object><Camera/></object></scene>')).join('\n'), /Use smoothness[\s\S]*see-through/);
});

test('structure mistakes', () => {
  const m = messages(page('<scene><object name="A"><MeshRenderer/><MeshCollider/><Rigidbody/><Spin/><Light type="blue"/></object><Camera/><objct/></scene>')).join('\n');
  for (const re of [/no MeshFilter, so there is nothing to draw/, /MeshCollider on "A" needs a MeshFilter/, /called Spin\. Define it with register/, /expected one of spot, directional, point, hemisphere/, /<Camera> has to sit inside an <object>/, /<objct> isn't part.*<object>/]) assert.match(m, re);
});

test('scripts must be registered, and their fields are checked', () => {
  const m = messages(page('<scene><object name="A"><Camera/><Mover sped="2" target="Nobody"/></object></scene>', 'class Mover extends Behaviour { speed = 1; target = null; }')).join('\n');
  assert.match(m, /never passed to register/);
  assert.match(m, /Mover has no "sped"\. Did you mean "speed"/);
  assert.match(m, /Nothing in the scene is called "Nobody"/);
});

test('page wiring', () => {
  assert.match(messages('<script type="text/ae-scene"><scene><object><Camera/></object></scene></script>').join(), /Nothing loads the engine/);
  assert.equal(validatePage('<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script><script>const s = new THREE.Scene()</script>').kind, 'three');
  assert.equal(validatePage('<p>hi</p>').kind, 'other');
  assert.match(messages(page('<scene><object name="C"><Camera/></object></scene>', 'let x = ;')).join(), /Script error/);
});

test('a three.js page without an import map can be repaired', () => {
  const text = "<!DOCTYPE html><html><head><title>x</title></head><body>\n<script type=\"module\">\nimport * as THREE from 'three';\nimport { OrbitControls } from 'three/addons/controls/OrbitControls.js';\nnew THREE.Scene();\n</script></body></html>";
  const r = validatePage(text, [{ path: 'i.html', text }], 'i.html');
  assert.equal(r.kind, 'three');
  assert.match(r.diagnostics[0].message, /Nothing says where "three" is/);
  const fixed = applyEdits(text, r.diagnostics[0].fix!.edits), again = validatePage(fixed, [{ path: 'i.html', text: fixed }], 'i.html');
  assert.deepEqual(again.diagnostics, []);
  assert.ok(fixed.indexOf('importmap') < fixed.indexOf('type="module"'));
});

test('an engine page that forgot to load the engine can be repaired', () => {
  const text = '<!doctype html><html><head><title>x</title></head><body>\n<script type="text/ae-scene">\n<scene name="A"><object name="Main Camera" tag="MainCamera"><Camera/></object><object name="Sun"><Light type="directional"/></object></scene>\n</script></body></html>';
  let t = text;
  for (let i = 0; i < 3; i++) { const e = validatePage(t, [{ path: 'i.html', text: t }], 'i.html').diagnostics.flatMap((d) => d.fix?.edits ?? []); if (!e.length) break; t = applyEdits(t, e); }
  assert.deepEqual(validatePage(t, [{ path: 'i.html', text: t }], 'i.html').diagnostics.filter((d) => d.severity === 'error'), []);
  assert.ok(t.includes('importmap') && t.includes("import 'agentic-engine'"));
});

test('methods with Unity’s capital letters are caught and renamed', () => {
  const html = page('<scene><object name="C"><Camera/><A/></object></scene>', 'register(class A extends Behaviour { Start() {} Update() {} OnTriggerEnter() {} Attack() {} });');
  const d = validatePage(html).diagnostics;
  assert.deepEqual(d.map((x) => x.message.split(' ')[0]), ['A.Start()', 'A.Update()', 'A.OnTriggerEnter()']);
  const fixed = d.slice().reverse().reduce((t, x) => applyEdits(t, x.fix!.edits), html);
  assert.match(fixed, /\{ start\(\) \{\} update\(\) \{\} onTriggerEnter\(\) \{\} Attack\(\) \{\} \}/);
  assert.deepEqual(messages(fixed), []);
});
