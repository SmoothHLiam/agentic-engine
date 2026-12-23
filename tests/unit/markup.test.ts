import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkup, parseHtml, setAttrEdit, applyEdits, insertChildEdit, removeNodeEdit, invertEdits, mapOffset, sortEdits, indentUnit, lineCol, diffText } from '../../src/shared/markup.ts';
import { parseValue, formatValue, fmt, sampleKeys, parseKeys, nicify, parseColor, formatColor } from '../../src/shared/values.ts';
import { readScene, resolveObject, findNode, prefabRoot } from '../../src/shared/resolve.ts';
import { COMPONENTS, ASSETS, SETTINGS } from '../../src/shared/schema.ts';

const SRC = `<scene name="S">
  <!-- lights -->
  <object name="Sun" rotation="-50 30 0">
    <Light type="directional"/>
  </object>
  <object name="Box" position="0 1 0">
    <MeshFilter mesh="cube"/>
    <MeshRenderer material="Wood"/>
  </object>
</scene>`;

test('parses scene markup with exact offsets', () => {
  const { roots, diagnostics } = parseMarkup(SRC);
  assert.equal(diagnostics.length, 0);
  assert.equal(roots.length, 1);
  const [sun, box] = roots[0].children;
  assert.equal(SRC.slice(sun.start, sun.end).startsWith('<object name="Sun"'), true);
  assert.equal(SRC.slice(sun.start, sun.end).endsWith('</object>'), true);
  const pos = box.attrs.find((a) => a.name === 'position')!;
  assert.equal(SRC.slice(pos.valueStart, pos.valueEnd), '0 1 0');
  assert.equal(box.children[0].selfClosing, true);
});

test('setting an attribute changes only that value', () => {
  const box = parseMarkup(SRC).roots[0].children[1];
  const out = applyEdits(SRC, [setAttrEdit(SRC, box, 'position', '5 1 0')!]);
  assert.equal(out, SRC.replace('0 1 0', '5 1 0'));
});

test('adding attributes keeps a predictable order', () => {
  const box = parseMarkup(SRC).roots[0].children[1];
  const out = applyEdits(SRC, [setAttrEdit(SRC, box, 'tag', 'Player')!, setAttrEdit(SRC, box, 'scale', '2 2 2')!]);
  assert.match(out, /<object name="Box" tag="Player" position="0 1 0" scale="2 2 2">/);
});

test('removing an attribute leaves no gap', () => {
  const box = parseMarkup(SRC).roots[0].children[1];
  assert.match(applyEdits(SRC, [setAttrEdit(SRC, box, 'position', null)!]), /<object name="Box">/);
});

test('inserting children: into empty, self-closing, populated and by index', () => {
  const s1 = '<scene>\n  <object name="A"/>\n</scene>';
  const a = parseMarkup(s1).roots[0].children[0];
  assert.equal(applyEdits(s1, [insertChildEdit(s1, a, 0, '<Light/>')]), '<scene>\n  <object name="A">\n    <Light/>\n  </object>\n</scene>');
  const s2 = '<scene>\n  <object name="A"></object>\n</scene>';
  assert.equal(applyEdits(s2, [insertChildEdit(s2, parseMarkup(s2).roots[0].children[0], 0, '<Light/>')]), '<scene>\n  <object name="A">\n    <Light/>\n  </object>\n</scene>');
  const root = parseMarkup(SRC).roots[0];
  const end = applyEdits(SRC, [insertChildEdit(SRC, root, 99, '<object name="New">\n  <Light/>\n</object>')]);
  assert.match(end, /<\/object>\n  <object name="New">\n    <Light\/>\n  <\/object>\n<\/scene>$/);
  const mid = applyEdits(SRC, [insertChildEdit(SRC, root, 1, '<object name="Mid"/>')]);
  assert.match(mid, /<\/object>\n  <object name="Mid"\/>\n  <object name="Box"/);
});

test('removing a node takes its whole line', () => {
  const box = parseMarkup(SRC).roots[0].children[1];
  const out = applyEdits(SRC, [removeNodeEdit(SRC, box.children[0])]);
  assert.match(out, /position="0 1 0">\n    <MeshRenderer/);
});

test('edits invert exactly', () => {
  const root = parseMarkup(SRC).roots[0];
  const edits = [setAttrEdit(SRC, root.children[1], 'position', '9 9 9.5')!, setAttrEdit(SRC, root.children[0], 'tag', 'X')!, removeNodeEdit(SRC, root.children[1].children[1])];
  const out = applyEdits(SRC, edits);
  assert.notEqual(out, SRC);
  assert.equal(applyEdits(out, invertEdits(SRC, edits)), SRC);
});

test('offsets follow edits', () => {
  const root = parseMarkup(SRC).roots[0];
  const box = root.children[1];
  const edits = sortEdits([setAttrEdit(SRC, root.children[0], 'tag', 'LongTagName')!]);
  const out = applyEdits(SRC, edits);
  assert.equal(out.slice(mapOffset(edits, box.start), mapOffset(edits, box.start) + 18), '<object name="Box"');
  assert.equal(mapOffset([{ from: box.start - 2, to: box.end, insert: '' }], box.start), -1);
});

test('broken markup still gives a tree and points at the problem', () => {
  const bad = '<scene>\n  <object name="A">\n    <Light type="point">\n  </object>\n  <object name="B"/>\n</scene>';
  const r = parseMarkup(bad);
  assert.equal(r.roots[0].children.length, 2);
  assert.equal(r.diagnostics.length, 1);
  assert.match(r.diagnostics[0].message, /<Light> is never closed/);
  assert.equal(lineCol(bad, r.diagnostics[0].from).line, 3);
  assert.ok(parseMarkup('<scene><object name="x').diagnostics.length > 0);
  assert.ok(parseMarkup('</nope>').diagnostics.length > 0);
});

test('page parser finds scenes, import map and scripts, and ignores comments', () => {
  const html = `<!doctype html><html><head><title>Hi</title>
<!-- <script type="text/ae-scene">nope</script> -->
<script type="importmap">{"imports":{}}</script></head><body>
<script type="text/ae-scene">${SRC}</script>
<script type="module">const s = "<div>"; if (a < b) {}</script></body></html>`;
  const d = parseHtml(html);
  assert.equal(d.scenes.length, 1);
  assert.equal(html.slice(d.scenes[0].textStart, d.scenes[0].textEnd), SRC);
  assert.equal(d.scripts.length, 3);
  assert.equal(html.slice(d.title!.textStart, d.title!.textEnd), 'Hi');
  assert.ok(d.importMap);
  assert.equal(html.slice(d.bodyClose, d.bodyClose + 7), '</body>');
});

test('values parse and format', () => {
  assert.deepEqual(parseValue({ type: 'vector3', default: null }, '1, 2 3').value, [1, 2, 3]);
  assert.deepEqual(parseValue({ type: 'vector3', default: null }, '2').value, [2, 2, 2]);
  assert.ok(parseValue({ type: 'vector3', default: [0, 0, 0] }, '1 2').error);
  assert.equal(parseValue({ type: 'boolean', default: false }, '').value, true);
  assert.equal(parseValue({ type: 'axes', default: '' }, 'z x').value, 'x z');
  assert.equal(formatColor(parseColor('#f80')!), '#FF8800');
  assert.equal(formatColor(parseColor('tomato')!), '#FF6347');
  assert.equal(formatColor(parseColor('#11223380')!), '#11223380');
  assert.equal(fmt(-0.00000001, 4), '-0.00000001');
  assert.equal(fmt(1.5), '1.5');
  assert.equal(fmt(0.1 + 0.2), '0.3');
  assert.equal(fmt(-0), '0');
  assert.equal(nicify('angularDrag'), 'Angular Drag');
  assert.equal(nicify('maxHP'), 'Max HP');
  assert.equal(nicify('jumpForce2'), 'Jump Force 2');
});

test('every schema default survives a round trip', () => {
  for (const def of [...COMPONENTS, ...ASSETS, { type: 'settings', props: SETTINGS }] as any[]) {
    for (const p of def.props) {
      const s = formatValue(p, p.default);
      if (p.type === 'bursts' || s === '') continue;
      const r = parseValue(p, s);
      assert.equal(r.error, undefined, `${def.type ?? def.tag}.${p.name}: ${r.error}`);
      assert.equal(formatValue(p, r.value), s, `${def.type ?? def.tag}.${p.name}`);
    }
  }
});

test('keyframes sample smoothly and hold at the ends', () => {
  const k = parseKeys('0: 0; 1: 10; 2: 0')!;
  assert.equal(sampleKeys(k, -1, 'smooth')[0], 0);
  assert.equal(sampleKeys(k, 1, 'smooth')[0], 10);
  assert.equal(sampleKeys(k, 0.5, 'linear')[0], 5);
  assert.equal(sampleKeys(k, 0.5, 'constant')[0], 0);
  const mid = sampleKeys(k, 0.5, 'smooth')[0];
  assert.ok(mid > 4 && mid < 6);
});

test('prefab instances merge overrides', () => {
  const src = `<scene>
  <prefab name="Tree">
    <object name="Tree" position="9 9 9" scale="2">
      <BoxCollider size="1 4 1"/>
      <object name="Trunk"><MeshRenderer material="Bark"/></object>
      <object name="Leaves" position="0 2 0"><MeshRenderer material="Leaf"/></object>
    </object>
  </prefab>
  <object prefab="Tree" name="Tree (1)" position="3 0 0">
    <BoxCollider isTrigger="true"/>
    <object name="Leaves"><MeshRenderer material="Autumn"/></object>
    <object name="Nest"/>
  </object>
  <object prefab="Nope" name="Broken"/>
</scene>`;
  const doc = readScene(parseMarkup(src).roots);
  const prefabs = (n: string) => doc.assets.find((a) => a.tag === 'prefab' && a.attrs.some((x) => x.name === 'name' && x.value === n)) ?? null;
  const roots = doc.objects.map((o) => resolveObject(o, prefabs, (n) => 'n' + n.start));
  const t = roots[0];
  assert.equal(t.attrs.get('position'), '3 0 0');
  assert.equal(t.attrs.get('scale'), '2');
  assert.equal(t.comps[0].attrs.get('size'), '1 4 1');
  assert.equal(t.comps[0].attrs.get('isTrigger'), 'true');
  assert.deepEqual(t.children.map((c) => c.attrs.get('name')), ['Trunk', 'Leaves', 'Nest']);
  assert.equal(t.children[1].comps[0].attrs.get('material'), 'Autumn');
  assert.equal(t.children[1].attrs.get('position'), '0 2 0');
  assert.equal(t.children[0].instance, t);
  assert.equal(t.children[2].instance, null);
  assert.equal(roots[1].missing, true);
  assert.equal(findNode(roots, 'Tree (1)/Leaves'), t.children[1]);
  assert.ok(prefabRoot(prefabs('Tree')));
});

test('indent unit and minimal diff', () => {
  assert.equal(indentUnit('<a>\n\t<b>\n\t\t<c/>\n\t</b>\n</a>', parseMarkup('<a>\n\t<b>\n\t\t<c/>\n\t</b>\n</a>').roots[0]), '\t');
  assert.deepEqual(diffText('hello world', 'hello brave world'), [{ from: 6, to: 6, insert: 'brave ' }]);
});
