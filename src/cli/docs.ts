// Writes the skill's reference pages from the schema, so they always match the engine.
import { mkdirSync, writeFileSync } from 'node:fs';
import { ASSETS, COMPONENTS, CURVE_PROPS, OBJECT_ATTRS, SETTINGS, SHAPES } from '../shared/schema.ts';
import { formatValue, type PropDef } from '../shared/values.ts';
import { TEMPLATES } from '../editor/core/templates.ts';

const TYPES: Record<string, string> = { number: 'number', int: 'whole number', boolean: 'true/false', string: 'text', text: 'text', vector2: 'x y', vector3: 'x y z', color: 'colour', axes: 'axes such as "x z"', range: 'number or min..max', colorRange: 'colour or a..b', gradient: 'gradient', curve: 'curve', vectorCurve: 'keys', bursts: 'bursts', object: 'object reference', mesh: 'shape' };
const kind = (p: PropDef) => (p.type === 'enum' ? p.options!.map((o) => o.value).join(' | ') : p.type === 'asset' ? `${p.asset} name` : TYPES[p.type] ?? p.type);
const row = (p: PropDef) => { const d = formatValue(p, p.default), when = p.showIf ? ` Only with ${p.showIf.prop}=${p.showIf.in.map((x) => (x === '' ? '""' : x)).join('/')}.` : ''; return `- \`${p.name}\` (${kind(p)}${d !== '' ? `, default ${d}` : ''}) ${p.tooltip ?? ''}${when}`.trimEnd(); };
const HEAD = '<!-- Generated from src/shared/schema.ts by `npm run build`. -->\n';

export default function (): void {
  const dir = 'skills/agentic-engine/references', cats = [...new Set(COMPONENTS.map((c) => c.category))];
  mkdirSync(dir, { recursive: true }); mkdirSync('skills/agentic-engine/assets', { recursive: true });
  // The same page the editor starts a new project with.
  writeFileSync('skills/agentic-engine/assets/template.html', TEMPLATES.find((t) => t.id === 'basic')!.html());
  writeFileSync(`${dir}/components.md`, `${HEAD}# Components

Everything that can go inside an \`<object>\`. Each one also takes \`enabled="false"\`. Leave out anything that is at its default.

${cats.map((c) => `- ${c}: ${COMPONENTS.filter((x) => x.category === c).map((x) => x.type).join(', ')}`).join('\n')}

${cats.map((cat) => `## ${cat}\n\n${COMPONENTS.filter((c) => c.category === cat).map((c) => `### ${c.type}\n\n${c.description}${c.requires?.length ? ` Goes with ${c.requires.join(', ')}.` : ''}\n\n${c.props.map(row).join('\n') || 'No properties.'}`).join('\n\n')}`).join('\n\n')}

## Shapes

For \`<MeshFilter mesh="…"/>\`. Sizes are before scaling, in metres.

| mesh | size | collider that fits |
| --- | --- | --- |
${SHAPES.map((s) => `| ${s.value} | ${s.size} | ${s.collider ?? ''} |`).join('\n')}
`);
  writeFileSync(`${dir}/scene-format.md`, `${HEAD}# Scene format

The page holds one or more \`<script type="text/ae-scene">\` blocks, one scene in each. Inside is markup that looks like XML: tags and attributes are case-sensitive, and every tag is closed.

## Contents

- Values
- Object attributes
- Assets: materials, textures, sounds, animations, models, prefabs
- Scene settings

## Values

- Vectors: \`"1 2 3"\`. For scale, one number does all three.
- Colours: \`#RRGGBB\`, \`#RRGGBBAA\` or a CSS name.
- Random between two: \`"1..3"\`, \`"#FF0000..#FFAA00"\`.
- Gradient: \`"0: #FFFFFF; 1: #FFFFFF00"\` (position 0 to 1, then colour). Curve: \`"0: 0; 0.3: 1; 1: 0"\`.
- Asset: its name, such as \`material="Red"\`. Textures, sounds and models also take a file path or address.
- Object: \`"Name"\`, a path \`"Parent/Child"\`, or \`"#id"\` for an object with \`id="…"\`.

## Object attributes

${OBJECT_ATTRS.map(row).join('\n')}

## Assets

Inside \`<assets>\`, once per scene, before the objects. Each needs a \`name\`.

${ASSETS.map((a) => `### <${a.tag}>\n\n${a.description}\n\n${a.props.map(row).join('\n') || ''}`.trimEnd()).join('\n\n')}

\`<animation>\` holds \`<curve>\` tags:

${CURVE_PROPS.map(row).join('\n')}

\`<prefab name="Tree">\` holds one \`<object>\`. Place it with \`<object prefab="Tree" position="3 0 1"/>\`, or from a script with \`this.instantiate('Tree', position)\`. What is written inside an instance changes only that instance:

\`\`\`xml
<object prefab="Tree" position="3 0 1">
  <Light intensity="2"/>                               <!-- changes one property of a component -->
  <object name="Trunk" scale="1 2 1"/>                 <!-- changes a child, found by name -->
  <object name="Bird"><MeshFilter mesh="cone"/><MeshRenderer/></object>  <!-- adds a child -->
  <object name="Leaves" removed="true"/>               <!-- takes a child away -->
</object>
\`\`\`

## Scene settings

One \`<settings …/>\` at the top of the scene.

${[...new Set(SETTINGS.map((s) => s.section))].map((s) => `**${s}**\n\n${SETTINGS.filter((x) => x.section === s).map(row).join('\n')}`).join('\n\n')}
`);
}
