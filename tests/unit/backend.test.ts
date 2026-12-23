import test from 'node:test';
import assert from 'node:assert/strict';
import { Project } from '../../src/editor/core/project.ts';
import { NativeBackend } from '../../src/editor/core/native.ts';
import { analyzeSource } from '../../src/shared/scripts.ts';
import { evalMath } from '../../src/shared/math.ts';

const PAGE = `<!doctype html>
<html><head><title>T</title></head><body>
<script type="text/ae-scene">
<scene name="Main">
  <settings skybox="gradient"/>
  <!-- keep me -->
  <object name="Player" position="0 1 0">
    <MeshFilter mesh="capsule"/>
    <MeshRenderer/>
    <Mover speed="6" target="Goal/Flag"/>
    <object name="Hat" position="0 1 0"/>
  </object>
  <object name="Goal" position="5 0 0" rotation="0 90 0" scale="2">
    <object name="Flag" position="1 0 0"/>
  </object>
</scene>
</script>
<script type="module">
import { Behaviour, register } from 'agentic-engine';
/** Moves toward a target. */
register(class Mover extends Behaviour {
  // [Header("Movement")]
  // [Range(0, 20)] Metres per second.
  speed = 5;
  jump = 2 * 3; // [Tooltip("Height")]
  target = null;
  bulletPrefab = null;
  tint = '#ff0000';
  // [HideInInspector]
  hidden = 1;
  _private = 2;
  update() {}
});
</script>
</body></html>`;

function open(text = PAGE) {
  const p = new Project();
  p.setText('index.html', text);
  const b = new NativeBackend(p);
  p.capture = () => b.state();
  p.restore = (s) => b.restore(s);
  const id = (path: string) => b.findByPath(path)!.id;
  return { p, b, id };
}

test('reads the hierarchy, components and script fields', () => {
  const { b, id } = open();
  assert.deepEqual(b.roots.map((r) => r.name), ['Player', 'Goal']);
  const mover = b.byId.get(id('Player'))!.comps.find((c) => c.type === 'Mover')!;
  assert.equal(mover.get('speed'), 6);
  assert.equal(mover.get('jump'), 6);
  assert.deepEqual(mover.props.map((p) => `${p.name}:${p.type}${p.asset ? ':' + p.asset : ''}`), ['speed:number', 'jump:number', 'target:object', 'bulletPrefab:asset:prefab', 'tint:color']);
  const speed: any = mover.props[0];
  assert.equal(speed.header, 'Movement');
  assert.deepEqual([speed.min, speed.max, speed.slider], [0, 20, true]);
  assert.equal(speed.tooltip, 'Metres per second.');
  assert.equal(mover.props[1].tooltip, 'Height');
});

test('moving an object changes one attribute, and undo restores the file exactly', () => {
  const { p, b, id } = open();
  const player = id('Player');
  b.setTransforms([{ id: player, position: [1.23456, 1, 0] }]);
  assert.equal(p.mainText, PAGE.replace('name="Player" position="0 1 0"', 'name="Player" position="1.235 1 0"'));
  assert.equal(b.object3D(player)!.position.x, 1.235);
  p.undo();
  assert.equal(p.mainText, PAGE);
  assert.equal(b.object3D(player)!.position.x, 0);
  p.redo();
  assert.equal(b.transformOf(player).position[0], 1.235);
});

test('a drag is one undo step', () => {
  const { p, b, id } = open();
  for (let i = 1; i <= 5; i++) b.setTransforms([{ id: id('Player'), position: [i, 1, 0] }], { merge: 'drag' });
  assert.equal(p.undoStack.length, 1);
  p.undo();
  assert.equal(p.mainText, PAGE);
});

test('typing in the code keeps object identity', () => {
  const { p, b, id } = open();
  const flag = id('Goal/Flag');
  const at = p.mainText.indexOf('<object name="Player"');
  p.edit('index.html', [{ from: at, to: at, insert: '<object name="New"/>\n  ' }], { source: 'code' });
  assert.equal(b.findByPath('Goal/Flag')!.id, flag);
  assert.deepEqual(b.roots.map((r) => r.name), ['New', 'Player', 'Goal']);
});

test('half-typed markup keeps the last good scene, then recovers', () => {
  const { p, b, id } = open();
  const player = id('Player'), at = p.mainText.indexOf('<object name="Player"');
  p.edit('index.html', [{ from: at, to: at, insert: '<object name="Oops">' }], { source: 'code' });
  assert.match(b.blocked!, /never closed/);
  assert.equal(b.roots.length, 2);
  b.setTransforms([{ id: player, position: [9, 9, 9] }]);
  assert.ok(!p.mainText.includes('9 9 9'), 'edits are refused while the markup is broken');
  p.edit('index.html', [{ from: at, to: at + '<object name="Oops">'.length, insert: '' }], { source: 'code' });
  assert.equal(b.blocked, null);
  assert.equal(b.findByPath('Player')!.id, player);
});

test('reparenting keeps the world position and identity', () => {
  const { p, b, id } = open();
  const hat = id('Player/Hat');
  assert.equal(b.reparent([hat], id('Goal')), null);
  assert.equal(b.findByPath('Goal/Hat')!.id, hat);
  const o = b.object3D(hat)!;
  o.updateWorldMatrix(true, false);
  const w = o.matrixWorld.elements;
  assert.ok(Math.abs(w[12]) < 0.01 && Math.abs(w[13] - 2) < 0.01 && Math.abs(w[14]) < 0.01, 'still at 0 2 0');
  assert.ok(p.mainText.includes('<!-- keep me -->'));
  p.undo();
  assert.equal(p.mainText, PAGE);
  assert.equal(b.findByPath('Player/Hat')!.id, hat);
});

test('reordering, and refusing a loop', () => {
  const { b, id } = open();
  const goal = id('Goal');
  b.reparent([goal], null, 0);
  assert.deepEqual(b.roots.map((r) => r.name), ['Goal', 'Player']);
  assert.equal(b.roots[0].id, goal);
  assert.match(b.reparent([goal], id('Goal/Flag'))!, /inside itself/);
});

test('duplicate and delete', () => {
  const { p, b, id } = open();
  const [d] = b.duplicate([id('Player')]);
  assert.equal(b.byId.get(d)!.name, 'Player (1)');
  assert.deepEqual(b.roots.map((r) => r.name), ['Player', 'Player (1)', 'Goal']);
  b.remove([d, id('Goal')]);
  assert.deepEqual(b.roots.map((r) => r.name), ['Player']);
  p.undo(); p.undo();
  assert.equal(p.mainText, PAGE);
});

test('renaming updates references by path', () => {
  const { p, b, id } = open();
  b.setNode([id('Goal')], { name: 'Finish' });
  assert.ok(p.mainText.includes('target="Finish/Flag"'));
  b.setNode([id('Finish/Flag')], { name: 'Pole' });
  assert.ok(p.mainText.includes('target="Finish/Pole"'));
});

test('components: add, set, reset, reorder, remove', () => {
  const { p, b, id } = open();
  const player = id('Player');
  b.addComponent([player], 'Rigidbody', { mass: '3' });
  assert.match(p.mainText, /<Mover[^>]*\/>\n    <Rigidbody mass="3"\/>\n    <object name="Hat"/);
  const rb = () => b.byId.get(player)!.comps.find((c) => c.type === 'Rigidbody')!;
  const cid = rb().id;
  b.setProp([{ node: player, comp: cid }], 'useGravity', false);
  assert.ok(p.mainText.includes('<Rigidbody mass="3" useGravity="false"/>'));
  b.setProp([{ node: player, comp: cid }], 'drag', 0);
  assert.ok(!p.mainText.includes('drag='), 'defaults are not written');
  b.moveComponent(player, cid, -1);
  assert.equal(rb().id, cid);
  assert.deepEqual(b.byId.get(player)!.comps.map((c) => c.type), ['MeshFilter', 'MeshRenderer', 'Rigidbody', 'Mover']);
  b.resetComponent([{ node: player, comp: cid }]);
  assert.ok(p.mainText.includes('<Rigidbody/>'));
  b.removeComponent([{ node: player, comp: cid }]);
  assert.ok(!p.mainText.includes('Rigidbody'));
  b.addComponent([player], 'CapsuleCollider');
  assert.ok(p.mainText.includes('<CapsuleCollider/>'), 'a capsule already fits the default collider');
  b.addComponent([player], 'BoxCollider');
  assert.ok(p.mainText.includes('<BoxCollider size="1 2 1"/>'));
});

test('prefabs: create, override, apply, revert, unpack', () => {
  const { p, b, id } = open();
  const name = b.makePrefab(id('Player'))!;
  assert.equal(name, 'Player');
  assert.match(p.mainText, /<assets>\n    <prefab name="Player">\n      <object name="Player">\n        <MeshFilter mesh="capsule"\/>/);
  assert.ok(p.mainText.includes('<object prefab="Player" name="Player" position="0 1 0"/>'));
  const inst = b.findByPath('Player')!;
  assert.equal(inst.icon, 'prefab');
  const second = b.duplicate([inst.id])[0];
  assert.equal(b.instancesOf('Player').length, 2);

  // Override a value deep inside one instance.
  const hat = b.byId.get(second)!.children[0];
  b.setTransforms([{ id: hat.id, position: [0, 2, 0] }]);
  assert.match(p.mainText, /<object prefab="Player" name="Player \(1\)" position="0 1 0">\n    <object name="Hat" position="0 2 0"\/>\n  <\/object>/);
  const mover = b.byId.get(second)!.comps.find((c) => c.type === 'Mover')!;
  b.setProp([{ node: second, comp: mover.id }], 'speed', 9);
  assert.ok(b.byId.get(second)!.comps.find((c) => c.type === 'Mover')!.isOverride('speed'));
  assert.equal(b.byId.get(inst.id)!.comps.find((c) => c.type === 'Mover')!.get('speed'), 6);

  b.applyAll(second);
  assert.equal(b.byId.get(inst.id)!.comps.find((c) => c.type === 'Mover')!.get('speed'), 9);
  assert.equal(b.transformOf(b.byId.get(inst.id)!.children[0].id).position[1], 2);
  assert.equal(b.hasOverrides(second), false);

  b.unpack(second);
  assert.equal(b.byId.get(second)!.prefab, null);
  assert.equal(b.byId.get(second)!.children.length, 1);
  b.renameAsset({ kind: 'prefab', name: 'Player' }, 'Hero');
  assert.ok(p.mainText.includes('<object prefab="Hero" name="Player"'));
  while (p.undoStack.length) p.undo();
  assert.equal(p.mainText, PAGE);
});

test('prefab stage edits the prefab itself', () => {
  const { p, b, id } = open();
  b.makePrefab(id('Goal'));
  b.open({ stage: 'Goal' });
  assert.deepEqual(b.roots.map((r) => r.name), ['Goal']);
  b.setTransforms([{ id: id('Goal/Flag'), position: [3, 0, 0] }]);
  b.open({ stage: null });
  assert.equal(b.transformOf(id('Goal/Flag')).position[0], 3);
  assert.match(p.mainText, /<prefab name="Goal">[\s\S]*<object name="Flag" position="3 0 0"\/>/);
});

test('assets and settings', () => {
  const { p, b, id } = open();
  b.addAsset('<material name="Red" color="#FF0000"/>');
  assert.match(p.mainText, /<settings skybox="gradient"\/>\n  <!-- keep me -->\n  <assets>\n    <material name="Red" color="#FF0000"\/>\n  <\/assets>\n  <object name="Player"/);
  const mr = b.byId.get(id('Player'))!.comps.find((c) => c.type === 'MeshRenderer')!;
  b.setProp([{ node: id('Player'), comp: mr.id }], 'material', 'Red');
  b.renameAsset({ kind: 'material', name: 'Red' }, 'Crimson');
  assert.ok(p.mainText.includes('<MeshRenderer material="Crimson"/>'));
  assert.deepEqual(b.usersOf({ kind: 'material', name: 'Crimson' }), [id('Player')]);
  b.setAsset({ kind: 'material', name: 'Crimson' }, 'metallic', 1);
  assert.ok(p.mainText.includes('<material name="Crimson" color="#FF0000" metallic="1"/>'));
  b.setSetting('fog', 'linear');
  assert.ok(p.mainText.includes('<settings skybox="gradient" fog="linear"/>'));
});

test('references to objects with the same name get an id', () => {
  const { p, b, id } = open(PAGE.replace('name="Flag"', 'name="Player"'));
  assert.equal(b.refTo(id('Goal')), 'Goal');
  const inner = b.findByPath('Goal/Player')!.id;
  assert.equal(b.refTo(inner), 'Goal/Player');
  assert.ok(!p.mainText.includes(' id='));
});

test('script errors are located', () => {
  const r = analyzeSource('class A extends Behaviour { x = ; }');
  assert.ok(r.error && r.error.at > 0);
});

test('number fields do arithmetic', () => {
  assert.equal(evalMath('2*3+1'), 7);
  assert.equal(evalMath('(1+2)^2/3'), 3);
  assert.equal(evalMath('sqrt(16)-1'), 3);
  assert.equal(evalMath('+=5', 10), 15);
  assert.equal(evalMath('-.5'), -0.5);
  assert.equal(evalMath('abc'), null);
  assert.equal(evalMath('1+'), null);
});
