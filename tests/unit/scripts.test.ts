import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSource } from '../../src/shared/scripts.ts';

test('tooltips and headers may hold quotes', () => {
  const { scripts } = analyzeSource(`register(class Lamp extends Behaviour {
  // [Header("Kid's room")]
  // [Tooltip("Don't go above 5, it's \\"too\\" bright")]
  // [Range(0, 5)]
  glow = 1;
  // [Tooltip('Says "hello"')]
  text = 'hi';
  // How long it's on
  time = 3;
});`), f = Object.fromEntries(scripts[0].fields.map((x) => [x.name, x]));
  assert.equal(f.glow.header, "Kid's room"); assert.equal(f.glow.tooltip, `Don't go above 5, it's "too" bright`); assert.equal(f.glow.max, 5);
  assert.equal(f.text.tooltip, 'Says "hello"'); assert.equal(f.time.tooltip, "How long it's on");
});
