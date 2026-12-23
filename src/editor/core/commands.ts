import { ed } from './editor.ts';
import { view } from '../scene/sceneview.ts';
import { SHAPES, COMPONENTS, componentDef, shapeDef } from '../../shared/schema.ts';
import { encodeAttr, getAttr, isModuleScript, type TextEdit } from '../../shared/markup.ts';
import { fmt, nicify, type AssetKind } from '../../shared/values.ts';
import { SCRIPTS, shapeMarkup } from './templates.ts';
import { ask, SEP, type MenuItem } from '../ui/overlay.tsx';
import type { AssetRef } from './native.ts';
import { CREATE, type LiveBackend } from './live.ts';

const live = () => ed.backend?.kind === 'live';
/** Where new things appear: in front of the Scene view, or at the parent. */
const place = (parent: string | null) => (parent || !view ? null : view.pivot.toArray().map((n) => Math.round(n * 100) / 100));
const posAttr = (p: number[] | null) => (p && p.some((n) => n) ? ` position="${p.map((n) => fmt(n, 2)).join(' ')}"` : '');

export function blockedReason(playing = false): string | null {
  if (!ed.backend) return 'Open a 3D page first.';
  if (ed.play !== 'stopped' && !(playing && live())) return 'Stop the game before changing the scene.';
  return ed.backend.blocked ?? ed.backend.busy ?? null;
}
/** Runs an edit, or says why it can't be done right now. */
export function edit(fn: () => void): void { const r = blockedReason(); if (r) ed.notify(r, 'warn'); else fn(); }
/** The same for changing a value, which a three.js page also accepts while it plays. */
export function tweak(fn: () => void): void { const r = blockedReason(true); if (r) ed.notify(r, 'warn'); else fn(); }

function add(markup: (p: number[] | null, name: string) => string, base: string, parent: string | null): void {
  edit(() => {
    const n = ed.native;
    if (!n) return;
    const id = n.create(markup(place(parent), encodeAttr(n.uniqueName(base, parent))), parent, `Create ${base}`);
    if (id) ed.select(id);
  });
}
export const createEmpty = (parent: string | null = null): void => (live() ? edit(() => (ed.backend as LiveBackend).create('empty', place(null) ?? [0, 0, 0])) : add((p, n) => `<object name="${n}"${posAttr(p)}/>`, 'GameObject', parent));
export const createShape = (shape: string, parent: string | null = null) => add((p, n) => shapeMarkup(shape, n, p), shapeDef(shape)!.label, parent);
export function createWith(base: string, comps: string, parent: string | null = null, attrs = ''): void { add((p, n) => `<object name="${n}"${posAttr(p)}${attrs}>\n  ${comps}\n</object>`, base, parent); }

const LIGHTS: [string, string, string][] = [['Directional Light', '<Light type="directional" color="#FFF4D6" shadows="soft"/>', ' rotation="-50 30 0"'], ['Point Light', '<Light type="point"/>', ''], ['Spotlight', '<Light type="spot" range="12" intensity="2" shadows="soft"/>', ' rotation="-90 0 0"'], ['Hemisphere Light', '<Light type="hemisphere" color="#BFD6FF" intensity="0.6"/>', '']];

/** In a three.js page, new objects are written into its code. */
function liveMenu(): MenuItem[] {
  const b = ed.backend as LiveBackend, item = (k: string): MenuItem => ({ label: CREATE[k].name, run: () => edit(() => b.create(k, place(null) ?? [0, 0, 0])) });
  return [{ ...item('empty'), label: 'Create Empty', key: 'Ctrl+Shift+N' }, { label: '3D Object', sub: ['cube', 'sphere', 'capsule', 'cylinder', 'plane', 'cone', 'torus'].map(item) }, { label: 'Light', sub: ['directional', 'point', 'spot', 'hemisphere'].map(item) }];
}

/** The GameObject menu, also used by the Hierarchy's + button and right-click. */
export function createMenu(parent: string | null = null): MenuItem[] {
  if (live()) return liveMenu();
  return [
    { label: 'Create Empty', key: parent ? 'Alt+Shift+N' : 'Ctrl+Shift+N', run: () => createEmpty(parent) },
    { label: '3D Object', sub: [...SHAPES.filter((s) => s.unity).map((s) => ({ label: s.label, run: () => createShape(s.value, parent) })), SEP, ...SHAPES.filter((s) => !s.unity).map((s) => ({ label: s.label, run: () => createShape(s.value, parent) })), SEP, { label: 'Text', run: () => createWith('Text', '<TextMesh text="Hello World"/>', parent) }] },
    { label: 'Effects', sub: [{ label: 'Particle System', run: () => createWith('Particle System', '<ParticleSystem startLifetime="2..3" startSpeed="1.5..2.5" startSize="0.15..0.3" shapeRadius="0.3" colorOverLifetime="0: #FFFFFF; 1: #FFFFFF00"/>', parent) }, { label: 'Trail', run: () => createWith('Trail', '<TrailRenderer/>', parent) }, { label: 'Line', run: () => createWith('Line', '<LineRenderer points="0 0 0, 0 1 0, 1 1 0" width="0.05"/>', parent) }] },
    { label: 'Light', sub: LIGHTS.map(([n, c, a]) => ({ label: n, run: () => createWith(n, c, parent, a) })) },
    { label: 'Audio', sub: [{ label: 'Audio Source', run: () => createWith('Audio Source', '<AudioSource/>', parent) }] },
    { label: 'Camera', run: () => createWith('Camera', '<Camera/>', parent) },
  ];
}

export function addComponent(type: string, ids = ed.ids): void {
  edit(() => { const n = ed.native; if (!n || !ids.length) return; if (componentDef(type) && !componentDef(type)!.multiple && ids.every((id) => n.byId.get(id)?.comps.some((c) => c.type === type))) { ed.notify(`Can't add ${nicify(type)}: the object already has one.`, 'warn'); return; } n.addComponent(ids, type); });
}

/** Writes a script into the page (or uses the one that is there) and attaches it. */
export async function newScript(template: string, attach: string[] = ed.ids): Promise<void> {
  const r = blockedReason(), n = ed.native;
  if (r || !n) { ed.notify(r ?? 'Scripts can be added to engine projects.', 'warn'); return; }
  let name = template === 'Empty' ? await ask('New Script', uniqueScript('NewBehaviour'), 'Class name', 'Create') : template;
  if (!name) return;
  name = name.replace(/[^\w$]/g, '').replace(/^\d+/, '');
  if (!name) { ed.notify('A script needs a name made of letters and numbers.', 'warn'); return; }
  name = name.charAt(0).toUpperCase() + name.slice(1);
  if (componentDef(name)) { ed.notify(`${name} is a built-in component. Pick another name.`, 'warn'); return; }
  ed.project.group(`Create Script ${name}`, () => {
    if (!n.scripts.has(name!)) insertScript(SCRIPTS[template].code(name!));
    if (attach.length) n.addComponent(attach, name!);
  });
  const s = n.scripts.get(name);
  if (s && (template === 'Empty' || !attach.length)) ed.emit('reveal', { path: s.path, from: s.from, to: s.from, focus: true });
}
const uniqueScript = (b: string) => { let n = b, i = 1; while (ed.native?.scripts.has(n)) n = b + ++i; return n; };

/** Adds code to the page's module script, extending its import line to cover what the code uses. */
export function insertScript(code: string): void {
  const n = ed.native!, p = ed.project, text = p.mainText, html = n.html!;
  const m = html.scripts.filter((s) => isModuleScript(s) && !getAttr(s, 'src') && /['"]agentic-engine['"]/.test(text.slice(s.textStart, s.textEnd))).pop();
  const api = ['Behaviour', 'register', 'Input', 'Time', 'Mathf', 'Random', 'Physics', 'Vector3', 'Vector2', 'Color', 'Rigidbody', 'instantiate', 'destroy', 'SceneManager', 'PlayerPrefs'].filter((x) => new RegExp(`\\b${x}\\b`).test(code));
  if (!m) { const at = html.bodyClose >= 0 ? html.bodyClose : text.length; p.edit(p.main, [{ from: at, to: at, insert: `<script type="module">\nimport { ${api.join(', ')} } from 'agentic-engine';\n\n${code}\n</script>\n` }], { label: 'Create Script' }); return; }
  const body = text.slice(m.textStart, m.textEnd), edits: TextEdit[] = [], im = /import\s*\{([^}]*)\}\s*from\s*['"]agentic-engine['"];?/.exec(body);
  if (im) { const have = im[1].split(',').map((x) => x.trim()).filter(Boolean), need = api.filter((x) => !have.includes(x)); if (need.length) { const from = m.textStart + im.index + im[0].indexOf('{') + 1; edits.push({ from, to: from + im[1].length, insert: ` ${[...have, ...need].join(', ')} ` }); } } else { const bare = /import\s*['"]agentic-engine['"];?/.exec(body); if (bare) edits.push({ from: m.textStart + bare.index, to: m.textStart + bare.index + bare[0].length, insert: `import { ${api.join(', ')} } from 'agentic-engine';` }); }
  const end = m.textStart + body.trimEnd().length;
  edits.push({ from: end, to: end, insert: `\n\n${code}` });
  p.edit(p.main, edits, { label: 'Create Script' });
}

const ASSET_START: Partial<Record<AssetKind, [string, string]>> = { material: ['New Material', '<material name="$" color="#CCCCCC"/>'], texture: ['New Texture', '<texture name="$" pattern="checker"/>'], physicMaterial: ['New Physic Material', '<physicMaterial name="$" bounciness="0.5"/>'], audio: ['New Audio Clip', '<audio name="$" synth="blip"/>'], animation: ['New Animation', '<animation name="$" length="1">\n  <curve property="position.y" keys="0: 0; 0.5: 0.5; 1: 0"/>\n</animation>'] };
export function createAsset(kind: AssetKind, then?: (name: string) => void): void {
  edit(() => {
    const n = ed.native, t = ASSET_START[kind];
    if (!n || !t) return;
    const name = n.uniqueAssetName(kind, t[0]);
    n.addAsset(t[1].replace('$', encodeAttr(name)), `Create ${t[0].slice(4)}`);
    ed.setSelection({ kind: 'asset', list: [{ kind, name }] });
    then?.(name);
  });
}
export const assetMenu = (then?: (name: string) => void): MenuItem[] => [
  { label: 'Script', icon: 'script', disabled: live(), run: () => void newScript('Empty', []) }, { label: 'Script Template', disabled: live(), sub: Object.entries(SCRIPTS).filter(([k]) => k !== 'Empty').map(([k, s]) => ({ label: s.label, run: () => void newScript(k, []) })) }, SEP,
  ...(['material', 'texture', 'physicMaterial', 'audio', 'animation'] as AssetKind[]).map((k) => ({ label: ASSET_START[k]![0].slice(4), icon: { material: 'material', texture: 'texture', physicMaterial: 'physicmaterial', audio: 'audioclip', animation: 'animation' }[k as string], disabled: live(), run: () => createAsset(k, then) })), SEP,
  { label: 'Scene', icon: 'sceneAsset', disabled: live(), run: () => newScene() },
];
export async function newScene(): Promise<void> {
  if (!ed.native) return;
  const name = await ask('New Scene', `Scene ${ed.native.blocks.length + 1}`, 'Name', 'Create');
  if (name) edit(() => { ed.native!.addScene(name, '  <object name="Main Camera" tag="MainCamera" position="0 1 10">\n    <Camera/>\n    <AudioListener/>\n  </object>\n  <object name="Directional Light" rotation="-50 30 0">\n    <Light type="directional" color="#FFF4D6" shadows="soft"/>\n  </object>'); ed.emit('project'); });
}

// ---------------------------------------------------------------- edit menu

export function copy(cut = false): void {
  const n = ed.native;
  if (!n || !ed.ids.length) return;
  const markup = n.top(ed.ids).map((id) => n.copyMarkup(id)).join('\n');
  ed.clipboard = { kind: 'nodes', markup };
  navigator.clipboard?.writeText(markup).catch(() => {});
  if (cut) edit(() => n.remove(ed.ids));
}
export function paste(parent?: string | null): void { edit(() => { const n = ed.native, c = ed.clipboard; if (!n || c?.kind !== 'nodes') { ed.notify('Nothing to paste'); return; } const p = parent !== undefined ? parent : ed.active?.parent?.id ?? null; ed.select(n.paste(c.markup, p)); }); }
export function duplicate(): void {
  edit(() => {
    if (ed.selection?.kind === 'asset' && ed.native) { const list = ed.selection.list.map((a): AssetRef => ({ kind: a.kind, name: ed.native!.duplicateAsset(a) })).filter((a) => a.name); if (list.length) ed.setSelection({ kind: 'asset', list }); return; }
    if (ed.ids.length) { const made = ed.backend!.duplicate(ed.ids); if (made.length) ed.select(made); }
  });
}
export function remove(): void {
  edit(() => {
    if (ed.selection?.kind === 'asset' && ed.native) {
      const used = ed.selection.list.flatMap((a) => ed.native!.usersOf(a));
      ed.native.removeAssets(ed.selection.list);
      ed.setSelection(null);
      if (used.length) ed.notify(`${used.length} object${used.length > 1 ? 's were' : ' was'} using that. Undo brings it back.`, 'warn');
      return;
    }
    if (ed.ids.length) { ed.backend!.remove(ed.ids); ed.select(null); }
  });
}
export const selectAll = () => { const b = ed.backend; if (b) ed.select([...b.byId.keys()]); };
export function toggleActive(): void { edit(() => { const n = ed.nodes; if (n.length) ed.backend!.setNode(ed.ids, { active: ed.active!.active ? 'false' : null }, 'Set Active'); }); }
export function groupSelection(): void {
  edit(() => {
    const n = ed.native;
    if (!n || !ed.ids.length) return;
    const ids = n.top(ed.ids), parent = n.byId.get(ids[0])!.parent?.id ?? null;
    ed.project.group('Create Empty Parent', () => { const g = n.create(`<object name="${encodeAttr(n.uniqueName('GameObject', parent))}"/>`, parent); const why = n.reparent(ids, g); if (why) ed.notify(why, 'warn'); else ed.select(g); });
  });
}

/** Describes the selection in words, with line numbers, to paste into Claude Code. */
export function copyForClaude(): void {
  const b = ed.backend, p = ed.project;
  if (!b || !ed.nodes.length) return;
  const text = p.mainText, line = (o: number) => text.slice(0, o).split('\n').length;
  const parts = ed.nodes.map((n) => { const s = b.sourceOf(n.id), path: string[] = []; for (let x: any = n; x; x = x.parent) path.unshift(x.name); return `- "${path.join('/')}"${s ? ` (${s.path}, lines ${line(s.from)}-${line(s.to)}):\n\`\`\`html\n${text.slice(s.from, s.to)}\n\`\`\`` : ''}`; });
  navigator.clipboard?.writeText(`In ${p.main}, I'm looking at:\n${parts.join('\n')}\n\n`).then(() => ed.notify('Copied. Paste it into Claude Code and say what you want changed.'), () => ed.notify("The browser didn't allow copying.", 'warn'));
}

export const componentMenu = (): MenuItem[] => {
  const cats = [...new Set(COMPONENTS.map((c) => c.category))], none = !ed.ids.length || live();
  return [...cats.map((k) => ({ label: k, disabled: none, sub: COMPONENTS.filter((c) => c.category === k).map((c) => ({ label: nicify(c.type), icon: c.icon, run: () => addComponent(c.type) })) })), SEP,
    { label: 'Scripts', disabled: none, sub: () => [...(ed.native?.scripts.keys() ?? [])].map((s): MenuItem => ({ label: nicify(s), icon: 'script', run: () => addComponent(s) })).concat(SEP, { label: 'New Script...', run: () => void newScript('Empty') }, Object.entries(SCRIPTS).filter(([k]) => k !== 'Empty' && !ed.native?.scripts.has(k)).map(([k, s]) => ({ label: s.label, run: () => void newScript(k) }))) }];
};
