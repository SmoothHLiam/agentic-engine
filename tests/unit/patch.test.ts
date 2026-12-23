import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { applyEdits, invertEdits, sortEdits, type TextEdit } from '../../src/shared/markup.ts';
import { instrumentCode } from '../../src/editor/core/instrument.ts';
import { Batch, colourText, radians, Source, type VecWrite } from '../../src/editor/core/patch.ts';
import { createRecorder } from '../../src/bridge/record.ts';

/** Runs code the way the Game view does and returns what the editor needs to change it. */
function page(code: string) {
  let text = code;
  const src = new Source(() => text), rec = createRecorder(), out: any = {};
  const js = applyEdits(text, instrumentCode(text, 0, 'index.html', false, src.tracks));
  new Function('THREE', '__ae', 'out', js)(THREE, rec.api, out);
  src.counts = rec.counts; src.perFrame = rec.perFrame;
  const history: TextEdit[][] = [], edit = (path: string, edits: TextEdit[]) => { text = applyEdits(text, edits); src.tracks.shift(path, sortEdits(edits.filter((e) => e.from !== e.to || e.insert))); };
  const run = (f: (b: Batch) => any) => { const b = new Batch(), r = f(b); b.commit((path, edits) => { history.push(invertEdits(text, edits)); edit(path, edits); }); return r; };
  const undo = () => edit('index.html', history.pop()!);
  const writes = new Map<any, any>(), wOf = (v: any) => writes.get(v) ?? rec.w(v);
  const vec = (o: any, kind: 'position' | 'rotation' | 'scale', next: number[], called = '') => run((b) => { const rot = kind === 'rotation', v = o[kind], now = [v.x, v.y, v.z].map((n) => (rot ? (n * 180) / Math.PI : n)), w: VecWrite = { w: wOf(v), born: rec.born.get(o), got: rec.got.get(o), called, member: '.' + kind, now, next, text: (n, old) => (rot ? radians(n, old) : String(+n.toFixed(3))), value: (n) => (rot ? (n * Math.PI) / 180 : n), scale: kind === 'scale' }, r = src.vec(b, w); if (r && 'ok' in r) { if (r.writes) writes.set(v, r.writes); const q = next.map((n) => (rot ? (n * Math.PI) / 180 : n)); v.set(q[0], q[1], q[2]); } return r; });
  /** Runs the edited file again, untouched, to see that it really does what was asked. */
  const again = () => { const o: any = {}; new Function('THREE', 'out', text)(THREE, o); return o; };
  return { src, rec, out, run, undo, vec, again, get text() { return text; }, writes };
}

test('changes the numbers in a position.set() call', () => {
  const p = page(`const scene = new THREE.Scene();\nconst box = new THREE.Mesh();\nbox.position.set(1, 2, 3); // start\nscene.add(box);\nout.box = box;`);
  assert.ok(p.vec(p.out.box, 'position', [4.5, 2, -3]));
  assert.match(p.text, /box\.position\.set\(4\.5, 2, -3\); \/\/ start/);
  p.vec(p.out.box, 'position', [4.5, 10, -3]); p.vec(p.out.box, 'position', [0.25, 10, 12.125]);
  assert.match(p.text, /box\.position\.set\(0\.25, 10, 12\.125\); \/\/ start/);
  assert.deepEqual(p.again().box.position.toArray(), [0.25, 10, 12.125]);
});

test('changes single axes, and adds the axis the code never set', () => {
  const p = page(`const box = new THREE.Mesh();\nbox.rotation.x = -Math.PI / 2;\nbox.position.y = 1;\nout.box = box;`);
  p.vec(p.out.box, 'rotation', [-45, 0, 0]);
  assert.match(p.text, /box\.rotation\.x = -Math\.PI \/ 4;/);
  p.vec(p.out.box, 'rotation', [-45, 30, 0]);
  p.vec(p.out.box, 'rotation', [-45, 90, 0]);
  p.vec(p.out.box, 'position', [2, 1.5, 0]);
  assert.match(p.text, /box\.rotation\.y = Math\.PI \/ 2;/);
  assert.equal(p.text.match(/rotation\.y/g)!.length, 1, 'a second drag changes the same line');
  const b = p.again().box;
  assert.ok(Math.abs(b.rotation.x + Math.PI / 4) < 1e-6 && Math.abs(b.rotation.y - Math.PI / 2) < 1e-6);
  assert.deepEqual(b.position.toArray(), [2, 1.5, 0]);
});

test('adds a line for an object the code never placed', () => {
  const p = page(`function init() {\n  const lamp = new THREE.Mesh(); // hanging lamp\n  out.lamp = lamp;\n}\ninit();`);
  p.vec(p.out.lamp, 'position', [1, 2, 3]);
  p.vec(p.out.lamp, 'position', [1, 2, 4]);
  assert.match(p.text, /const lamp = new THREE\.Mesh\(\); \/\/ hanging lamp\n  lamp\.position\.set\(1, 2, 4\);\n  out/);
  assert.deepEqual(p.again().lamp.position.toArray(), [1, 2, 4]);
});

test('follows a helper function back to the call that made the object', () => {
  const p = page(`out.t = [];\nfunction addTree(x, z, s = 1) {\n  const tree = new THREE.Group();\n  tree.position.set(x, 0, z);\n  tree.scale.setScalar(s);\n  out.t.push(tree);\n  return tree;\n}\naddTree(1, 2);\naddTree(-4, 6, 1.5);\naddTree(8, -3);`);
  p.vec(p.out.t[1], 'position', [-5, 0, 6.5]);
  assert.match(p.text, /addTree\(1, 2\);\naddTree\(-5, 6\.5, 1\.5\);\naddTree\(8, -3\);/);
  p.vec(p.out.t[1], 'scale', [2, 2, 2]);
  assert.match(p.text, /addTree\(-5, 6\.5, 2\);/);
  // The height is the same for every tree. For one of them it is said after the call.
  p.vec(p.out.t[0], 'position', [1, 3, 2], 'Tree');
  assert.match(p.text, /const tree1 = addTree\(1, 2\);\ntree1\.position\.y = 3;\naddTree\(-5/);
  p.vec(p.out.t[0], 'position', [1.5, 3.25, 2], 'Tree');
  assert.match(p.text, /const tree1 = addTree\(1\.5, 2\);\ntree1\.position\.y = 3\.25;\naddTree\(-5/);
  assert.deepEqual(p.again().t.map((t: any) => t.position.toArray()), [[1.5, 3.25, 2], [-5, 0, 6.5], [8, 0, -3]]);
});

test('writes about an object next to the call that made it', () => {
  const p = page(`const scene = new THREE.Scene();\nfunction createCabin() {\n  const cabin = new THREE.Group();\n  cabin.add(new THREE.Mesh());\n  return cabin;\n}\nconst cabin = createCabin();\nscene.add(cabin);\nconst other = createCabin(); // the second one\nscene.add(other);\nout.c = [cabin, other];`), [a, b] = p.out.c;
  p.vec(a, 'rotation', [0, 30, 0]); p.vec(a, 'position', [1, 0, 2]); p.vec(a, 'scale', [2, 2, 2]);
  assert.match(p.text, /const cabin = createCabin\(\);\ncabin\.rotation\.y = Math\.PI \/ 6;\ncabin\.position\.set\(1, 0, 2\);\ncabin\.scale\.setScalar\(2\);\nscene\.add\(cabin\);/);
  p.vec(a, 'rotation', [0, 45, 0]); p.vec(a, 'position', [1, 0, 5]); p.vec(a, 'scale', [2.5, 2.5, 2.5]); p.vec(a, 'scale', [2.5, 1, 2.5]);
  p.vec(b, 'position', [9, 0, 0]);
  assert.match(p.text, /const other = createCabin\(\); \/\/ the second one\nother\.position\.set\(9, 0, 0\);/);
  const c = p.again().c;
  assert.deepEqual([c[0].position.toArray(), c[0].scale.toArray(), +c[0].rotation.y.toFixed(4), c[1].position.toArray(), c[1].scale.toArray()], [[1, 0, 5], [2.5, 1, 2.5], 0.7854, [9, 0, 0], [1, 1, 1]]);
});

test('names an object that the code adds without naming it', () => {
  const p = page(`const scene = new THREE.Scene();\nconst makeLamp = (x, h = 2) => { const g = new THREE.Group(); g.position.set(x, h, 0); return g; };\nfunction init() {\n  scene.add(makeLamp(3)); // by the door\n  scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))\n}\ninit();\nout.s = scene;`), [lamp, box] = p.out.s.children;
  p.vec(lamp, 'rotation', [0, 90, 0], 'Lamp'); p.vec(lamp, 'position', [4, 2, 0], 'Lamp'); p.vec(lamp, 'position', [4, 2.5, 0], 'Lamp');
  assert.match(p.text, /  const lamp = makeLamp\(4\);\n  lamp\.rotation\.y = Math\.PI \/ 2;\n  lamp\.position\.y = 2\.5;\n  scene\.add\(lamp\); \/\/ by the door\n/);
  p.run((b) => { p.src.vec(b, { w: undefined, born: p.rec.born.get(box), called: 'Box', member: '.position', now: [0, 0, 0], next: [0, 1, 0], text: String, value: (n) => n }); p.src.prop(b, { born: p.rec.born.get(box), called: 'Box', prop: 'castShadow', now: false, value: true, text: () => 'true' }); });
  assert.match(p.text, /  const box = new THREE\.Mesh\(new THREE\.BoxGeometry\(1, 1, 1\)\);\n  box\.position\.set\(0, 1, 0\);\n  box\.castShadow = true;\n  scene\.add\(box\);\n\}/);
  const [l, m] = p.again().s.children;
  assert.deepEqual([l.position.toArray(), +l.rotation.y.toFixed(4), m.position.toArray(), m.castShadow], [[4, 2.5, 0], 1.5708, [0, 1, 0], true]);
});

test('finds objects inside what a helper or class hands back', () => {
  const p = page(`out.m = [];\nclass Car { constructor(x) { this.speed = 1; this.body = new THREE.Mesh(); this.body.position.x = x; out.m.push(this.body); } }\nconst createGate = () => { const group = new THREE.Group(); out.m.push(group); return { group, open: false }; };\nconst car = new Car(1); new Car(5);\nconst gate = createGate(), gate2 = createGate();`);
  p.vec(p.out.m[0], 'rotation', [0, 0, 90]); p.vec(p.out.m[1], 'position', [5, 1, 0], 'Body'); p.vec(p.out.m[3], 'position', [0, 0, 7]);
  assert.match(p.text, /const car = new Car\(1\); car\.body\.rotation\.z = Math\.PI \/ 2; const car1 = new Car\(5\);\ncar1\.body\.position\.y = 1;/);
  assert.match(p.text, /const gate = createGate\(\), gate2 = createGate\(\);\ngate2\.group\.position\.set\(0, 0, 7\);/);
  assert.deepEqual(p.again().m.map((m: any) => m.position.toArray()), [[1, 0, 0], [5, 1, 0], [0, 0, 0], [0, 0, 7]]);
});

test('names it gives are valid and unused', () => {
  const p = page(`out.t = [];\nconst scene = new THREE.Scene(), tree2 = 1;\nfunction addThing() { const tree = new THREE.Group(); out.t.push(tree); return tree; }\n${'addThing();\n'.repeat(6)}`), names = ['Tree', 'Switch', 'Window', 'Tree (3)', '\u6728', 'BIG Rock 12'];
  p.run((b) => p.out.t.forEach((o: any, i: number) => p.src.vec(b, { w: undefined, born: p.rec.born.get(o), got: p.rec.got.get(o), called: names[i], member: '.position', now: [0, 0, 0], next: [i + 1, 0, 0], text: String, value: (n) => n })));
  assert.deepEqual([...p.text.matchAll(/const (\w+) = addThing/g)].map((m) => m[1]), ['tree1', 'switch1', 'window1', 'tree4', 'object', 'bigRock12']);
  assert.deepEqual(p.again().t.map((t: any) => t.position.x), [1, 2, 3, 4, 5, 6]);
});

test('an undone name is not used again', () => {
  const p = page(`out.t = [];\nfunction addTree() { const t = new THREE.Group(); out.t.push(t); return t; }\naddTree();\naddTree();`), before = p.text;
  p.vec(p.out.t[0], 'position', [1, 0, 0], 'Tree'); p.undo();
  assert.equal(p.text, before);
  assert.equal(p.vec(p.out.t[0], 'rotation', [0, 5, 0], 'Tree'), null, 'until the page has been read again');
  assert.equal(p.text, before);
});

test('a loop or a helper used many times still has no place for one object', () => {
  const p = page(`out.t = [];\nconst make = () => { const t = new THREE.Group(); out.t.push(t); return t; };\nfor (let i = 0; i < 3; i++) { const t = make(); t.position.x = i; }\nif (out.t.length) make();\nconst list = [make(), make()];`), before = p.text;
  for (const t of p.out.t) assert.equal(p.vec(t, 'rotation', [0, 10, 0], 'T'), null);
  assert.equal(p.text, before);
});

test('what runs after the call has the last word', () => {
  const p = page(`out.t = [];\nfunction addTree(x) { const t = new THREE.Group(); t.position.set(x, 0, Math.min(1, 2)); out.t.push(t); return t; }\nconst a = addTree(1), b = addTree(2);\na.position.y = out.t.length * 0.5;\naddTree(3);`);
  p.vec(p.out.t[0], 'position', [1, 4, 6]);
  assert.deepEqual(p.again().t.map((t: any) => t.position.toArray()), [[1, 4, 6], [2, 0, 1], [3, 0, 1]]);
  assert.match(p.text, /b = addTree\(2\);\na\.position\.y = 4;\na\.position\.z = 6;\naddTree\(3\);/);
});

test('follows nested helpers and object parameters', () => {
  const p = page(`out.m = [];\nconst box = (w, h, d, pos) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d)); m.position.set(...pos); return m; };\nconst place = ({ x, y }, z) => { const m = new THREE.Mesh(); m.position.set(x, y, z); out.m.push(m); };\nfunction wall(x) { place({ x, y: 1 }, 5); }\nwall(3); wall(7);\nplace({ x: 9, y: 2 }, 4);`);
  p.vec(p.out.m[0], 'position', [3.5, 1, 5]);
  assert.match(p.text, /wall\(3\.5\); wall\(7\);/);
  p.vec(p.out.m[2], 'position', [9, 2.5, 4]);
  assert.match(p.text, /place\(\{ x: 9, y: 2\.5 \}, 4\)/);
  assert.equal(p.vec(p.out.m[1], 'position', [7, 1, 6]), null);
});

test('changes one entry of a list of positions', () => {
  const p = page(`out.r = [];\nconst ROCKS = [[1, 2], [3, 4], [5, 6]];\nfor (const [x, z] of ROCKS) {\n  const r = new THREE.Mesh();\n  r.position.set(x, 0.5, z);\n  out.r.push(r);\n}\nconst lamps = [{ x: 1, y: 2, c: 0xff0000 }, { x: 5, y: 6, c: 0x00ff00 }];\nlamps.forEach((l) => { const m = new THREE.Mesh(); m.position.set(l.x, l.y, 0); out.r.push(m); });`);
  p.vec(p.out.r[1], 'position', [3.25, 0.5, 4]);
  assert.match(p.text, /\[\[1, 2\], \[3\.25, 4\], \[5, 6\]\]/);
  p.vec(p.out.r[4], 'position', [5, 8, 0]);
  assert.match(p.text, /\{ x: 5, y: 8, c: 0x00ff00 \}/);
  assert.deepEqual(p.again().r.map((r: any) => r.position.x), [1, 3.25, 5, 1, 5]);
});

test('finds the numbers behind set(...list), copy() and fromArray()', () => {
  const p = page(`out.m = [];\nconst add = (pos, turn) => { const m = new THREE.Mesh(); m.position.set(...pos); m.rotation.fromArray(turn); out.m.push(m); };\nadd([1, 2, 3], [0, 0.5, 0]);\nfor (const { at, big } of [{ at: new THREE.Vector3(4, 5, 6), big: [1, 1, 1] }, { at: new THREE.Vector3(7, 8, 9), big: [2, 2, 2] }]) { const m = new THREE.Mesh(); m.position.copy(at); m.scale.set(...big); out.m.push(m); }\nconst one = new THREE.Mesh(); one.position.copy(new THREE.Vector3(1, 0, 1)); out.m.push(one);`), [a, , c, one] = p.out.m;
  p.vec(a, 'position', [1, 2.5, 4]); p.vec(a, 'rotation', [0, 90, 0]); p.vec(c, 'position', [7, 0, 9]); p.vec(c, 'scale', [2, 3, 2]); p.vec(one, 'position', [1, 0, 2]);
  assert.match(p.text, /add\(\[1, 2\.5, 4\], \[0, Math\.PI \/ 2, 0\]\);/);
  assert.match(p.text, /\{ at: new THREE\.Vector3\(4, 5, 6\), big: \[1, 1, 1\] \}, \{ at: new THREE\.Vector3\(7, 0, 9\), big: \[2, 3, 2\] \}/);
  assert.match(p.text, /one\.position\.copy\(new THREE\.Vector3\(1, 0, 2\)\);/);
  assert.deepEqual(p.again().m.map((m: any) => [...m.position.toArray(), m.scale.y, +m.rotation.y.toFixed(3)]), [[1, 2.5, 4, 1, 1.571], [4, 5, 6, 1, 0], [7, 0, 9, 3, 0], [1, 0, 2, 1, 0]]);
});

test('puts the new value after lines that add to the old one, but not after an animation', () => {
  const p = page(`const m = new THREE.Mesh(), spin = new THREE.Mesh(), light = new THREE.PointLight(0xffffff, 2);\nm.position.set(1, 0, 2);\nm.position.y += 0.5;\nlight.intensity *= 3;\nspin.rotation.y = 1;\nconst animate = () => { spin.rotation.y += 0.01; };\nout.frame = animate; out.a = [m, spin, light];\nanimate();`), [m, spin, light] = p.out.a;
  p.rec.state.inFrame = true; p.out.frame(); p.rec.state.inFrame = false;
  assert.deepEqual([m.position.y, light.intensity, +spin.rotation.y.toFixed(3)], [0.5, 6, 1.02], 'the instrumented code does the same sums');
  p.vec(m, 'position', [1, 4, 2]); p.vec(m, 'position', [3, 4, 2]);
  assert.match(p.text, /m\.position\.set\(3, 0, 2\);\nm\.position\.y \+= 0\.5;\nm\.position\.y = 4;/);
  p.run((b) => p.src.prop(b, { wrote: p.rec.w(light)!.intensity, born: p.rec.born.get(light), arg: 1, prop: 'intensity', now: 6, value: 5, text: () => '5' }));
  assert.match(p.text, /light\.intensity \*= 3;\nlight\.intensity = 5;/);
  assert.equal(p.rec.w(spin.rotation)!.y[0], p.src.tracks.sites.find((s) => s.target === 'spin.rotation' && s.args.length)!.id, 'the starting angle is still the one to change');
  const [a, , c] = p.again().a; assert.deepEqual([a.position.toArray(), c.intensity], [[3, 4, 2], 5]);
});

test('notices values that code it does not follow has changed', () => {
  const p = page(`const mk = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: 0x336699 }));\nout.a = [mk(), mk(), mk(), mk()];\nconst [a, b, c, d] = out.a;\na.position.set(1, 1, 1).multiplyScalar(2);\nb.applyMatrix4(new THREE.Matrix4().makeRotationY(1));\nb.material.color.offsetHSL(0.2, 0, 0);\nc.position.x = 3; c.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 1); c.lookAt(0, 0, 5); c.material.color.setHSL(0.1, 0.5, 0.5); c.scale.setScalar(2);\nd.position.setX(4); d.translateY(2); d.rotation.set(0, 1, 0); d.position.z += 2;`), s = p.out.a.map((o: any) => [p.rec.strays(o), p.rec.strays(o.material)]);
  assert.deepEqual(s, [[['position'], []], [['rotation'], ['color']], [[], []], [[], []]]);
});

test('never trusts a parameter the function changes', () => {
  const p = page(`out.m = [];\nfunction add(x) { x *= 2; const m = new THREE.Mesh(); m.position.set(x, 0, 0); out.m.push(m); }\nadd(1); add(2);`);
  assert.equal(p.vec(p.out.m[0], 'position', [3, 0, 0]), null);
  assert.match(p.text, /add\(1\); add\(2\);/);
});

test('leaves values alone that the code sets every frame', () => {
  const p = page(`const m = new THREE.Mesh();\nout.m = m;\nout.frame = () => { m.position.y = Math.sin(0.5); };`);
  p.rec.state.inFrame = true; p.out.frame(); p.rec.state.inFrame = false;
  const r = p.vec(p.out.m, 'position', [0, 3, 0]);
  assert.ok(r && 'driven' in r);
  assert.equal(r.driven.name, 'y');
});

test('writes colours, options and constructor arguments in the style of the code', () => {
  const p = page(`const mat = new THREE.MeshStandardMaterial({ color: 0xFF8800, roughness: 0.5 });\nconst red = new THREE.MeshBasicMaterial({\n  color: 'red',\n});\nconst bare = new THREE.MeshStandardMaterial();\nconst lamp = new THREE.PointLight('#ffeedd');\nconst sun = new THREE.DirectionalLight(0xffffff, 1.5);\nconst color = 0x123456;\nconst short = new THREE.MeshStandardMaterial({ color });\nout.a = [mat, red, bare, lamp, sun, short];`);
  const [mat, red, bare, lamp, sun, short] = p.out.a, born = (o: any) => p.rec.born.get(o)!;
  p.run((b) => p.src.prop(b, { born: born(mat), option: 'color', prop: 'color.set()', colour: true, now: 0xff8800, value: 0x00ff7f, text: (o) => colourText(0x00ff7f, o) }));
  p.run((b) => p.src.prop(b, { born: born(mat), option: 'roughness', prop: 'roughness', now: 0.5, value: 0.2, text: () => '0.2' }));
  p.run((b) => p.src.prop(b, { born: born(mat), option: 'metalness', prop: 'metalness', now: 0, value: 1, text: () => '1' }));
  p.run((b) => p.src.prop(b, { born: born(mat), option: 'metalness', prop: 'metalness', now: 1, value: 0.75, text: () => '0.75' }));
  assert.match(p.text, /\{ color: 0x00FF7F, roughness: 0\.2, metalness: 0\.75 \}/);
  p.run((b) => p.src.prop(b, { born: born(red), option: 'color', prop: 'color.set()', colour: true, now: 0xff0000, value: 0x0000ff, text: (o) => colourText(0x0000ff, o) }));
  p.run((b) => p.src.prop(b, { born: born(red), option: 'wireframe', prop: 'wireframe', now: false, value: true, text: () => 'true' }));
  assert.match(p.text, /color: '#0000ff',\n  wireframe: true,\n\}/);
  p.run((b) => p.src.prop(b, { born: born(bare), option: 'roughness', prop: 'roughness', now: 1, value: 0.1, text: () => '0.1' }));
  assert.match(p.text, /const bare = new THREE\.MeshStandardMaterial\(\{ roughness: 0\.1 \}\);/);
  p.run((b) => p.src.prop(b, { born: born(lamp), arg: 2, fill: ['0xffeedd', '1', '0', '2'], prop: 'distance', now: 0, value: 12, text: () => '12' }));
  p.run((b) => p.src.prop(b, { born: born(lamp), arg: 1, fill: [], prop: 'intensity', now: 1, value: 3, text: () => '3' }));
  assert.match(p.text, /new THREE\.PointLight\('#ffeedd', 3, 12\);/);
  p.run((b) => p.src.prop(b, { born: born(sun), prop: 'castShadow', now: false, value: true, text: () => 'true' }));
  assert.match(p.text, /const sun = .*;\nsun\.castShadow = true;/);
  p.run((b) => p.src.prop(b, { born: born(short), option: 'color', prop: 'color.set()', colour: true, now: 0x123456, value: 0xabcdef, text: (o) => colourText(0xabcdef, o) }));
  p.run((b) => p.src.prop(b, { born: born(short), option: 'color', prop: 'color.set()', colour: true, now: 0xabcdef, value: 0x111111, text: (o) => colourText(0x111111, o) }));
  assert.match(p.text, /MeshStandardMaterial\(\{ color: 0x111111 \}\)/);
  const again = p.again().a;
  assert.equal(again[0].color.getHex(), 0x00ff7f); assert.equal(again[3].distance, 12); assert.equal(again[4].castShadow, true); assert.equal(again[5].color.getHex(), 0x111111);
});

test('instrumented code behaves like the original', () => {
  const code = `class Car extends THREE.Group {\n  wheels = [];\n  constructor(x) { super(); this.body = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3), new THREE.MeshBasicMaterial({ color: 0xff0000 })); this.add(this.body); this.position.x = x; for (let i = 0; i < 4; i++) this.addWheel(i); }\n  addWheel(i) { const w = new THREE.Mesh(); w.position.set(i % 2 ? 1 : -1, 0, i < 2 ? 1 : -1); this.wheels.push(w); this.add(w); return this; }\n  get count() { return this.wheels.length }\n}\nconst cars = [1, 5].map((x) => new Car(x)), a = cars[0]\na.castShadow = a.receiveShadow = true\na.lookAt(0, 0, 10)\nconst c = a.clone()\nlet i = 0, s = \`n\${cars.length}\`; i += cars[1].count\nconst f = async (q = new THREE.Vector3(1, 2, 3)) => { const { x, ...rest } = q; return x }\nlabel: for (const k in { a: 1 }) { if (k) continue label }\nout.r = [cars.map((x) => x.position.x), c.children.length, i, s, a.receiveShadow, a.body?.position.set(1, 2, 3).toArray()];`;
  const plain: any = {}; new Function('THREE', 'out', code)(THREE, plain);
  const p = page(code);
  assert.deepEqual(p.out.r, plain.r);
});

test('angles read well', () => {
  assert.equal(radians(90), 'Math.PI / 2'); assert.equal(radians(-90), '-Math.PI / 2'); assert.equal(radians(180), 'Math.PI'); assert.equal(radians(0), '0'); assert.equal(radians(135), 'Math.PI * 3 / 4'); assert.equal(radians(37), '0.6458'); assert.equal(radians(40, 'THREE.MathUtils.degToRad(15)'), 'THREE.MathUtils.degToRad(40)');
});
