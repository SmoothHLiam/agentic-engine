// Checks a page the way a careful reviewer would: broken markup, misspelled names, references to
// things that don't exist, and combinations that parse but won't do what was meant.

import { getAttr, isModuleScript, parseHtml, parseMarkup, walk, type Diagnostic, type HtmlDoc, type MNode } from './markup.ts';
import { ASSETS, COMPONENTS, CURVE_PROPS, OBJECT_ATTRS, SETTINGS, STRUCTURE_TAGS, assetDef, componentDef, isComponentTag, shapeDef } from './schema.ts';
import { parseValue, type AssetKind, type PropDef } from './values.ts';
import { readScene } from './resolve.ts';
import { importMap, threeImportMap } from './imports.ts';
import { indexScripts, type ScriptInfo } from './scripts.ts';

export interface PageReport {
  /** 'native' has engine markup, 'three' is a plain three.js page, 'other' is neither. */
  kind: 'native' | 'three' | 'other';
  diagnostics: (Diagnostic & { path?: string })[];
  scenes: { name: string; objects: number; components: number }[];
  scripts: string[];
}

/** Edit distance, capped, for "did you mean". */
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 9;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
export function closest(word: string, list: Iterable<string>): string | null {
  let best: string | null = null, d = Math.max(2, Math.floor(word.length / 3)) + 1;
  for (const w of list) { const k = w.toLowerCase() === word.toLowerCase() ? 0 : distance(word.toLowerCase(), w.toLowerCase()); if (k < d) { d = k; best = w; } }
  return best;
}

// Names people reach for from three.js or CSS, and what they are called here.
const ALIASES: Record<string, string> = {
  roughness: 'smoothness (1 - roughness)', metalness: 'metallic', emissive: 'emission', emissiveIntensity: 'emissionIntensity', opacity: 'color with alpha, such as #FFFFFF80, plus renderingMode="transparent"', transparent: 'renderingMode="transparent"', wireframe: '', side: 'doubleSided', castShadow: 'castShadows', receiveShadow: 'receiveShadows',
  fov: 'fieldOfView', near: 'nearClipPlane', far: 'farClipPlane', distance: 'range', angle: 'spotAngle', penumbra: 'spotSoftness', velocity: '', restitution: 'bounciness on a <physicMaterial>', friction: 'friction on a <physicMaterial>', bounciness: 'bounciness on a <physicMaterial>', geometry: 'mesh', shape: 'mesh', src: '', visible: 'active on the <object>', autoplay: 'playOnAwake', autoPlay: 'playOnAwake', linearDamping: 'drag', angularDamping: 'angularDrag', repeat: 'tiling', albedo: 'color', normal: 'normalMap', texture: 'map',
};

export function validatePage(text: string, files: { path: string; text: string | null }[] = [], main = 'index.html'): PageReport {
  const html = parseHtml(text), out: (Diagnostic & { path?: string })[] = [];
  const add = (severity: Diagnostic['severity'], from: number, to: number, message: string, fix?: Diagnostic['fix'], path?: string) => out.push({ severity, from, to, message, fix, path });
  const { scripts, errors } = indexScripts(files.length ? files : [{ path: main, text }], main);
  for (const e of errors) add('error', e.at, e.at + 1, `Script error: ${e.message}`, undefined, e.path === main ? undefined : e.path);
  const kind = html.scenes.length ? 'native' : usesThree(html, text, files) ? 'three' : 'other';
  const report: PageReport = { kind, diagnostics: out, scenes: [], scripts: [...scripts.keys()] };
  if (kind === 'other') { add('error', 0, 1, 'No 3D scene found. The page needs a <script type="text/ae-scene"> block, or three.js.'); return report; }
  if (kind === 'three') { checkThree(html, text, add); return report; }

  checkPage(html, text, add);
  for (const s of scripts.values()) for (const m of s.methods) { const low = m.name[0].toLowerCase() + m.name.slice(1); if (low !== m.name && CALLED.has(low)) add('warning', m.from, m.to, `${s.name}.${m.name}() is never called. The engine calls ${low}(), with a small first letter.`, { label: `Rename to ${low}`, edits: [{ from: m.from, to: m.to, insert: low }] }, s.path === main ? undefined : s.path); }
  const parsed = html.scenes.map((t) => { const r = parseMarkup(text, t.textStart, t.textEnd); out.push(...r.diagnostics); return { tag: t, roots: r.roots, doc: readScene(r.roots) }; });
  const assets = new Map<string, MNode>();
  for (const s of parsed) for (const a of s.doc.assets) {
    const d = assetDef(a.tag)!, name = getAttr(a, 'name');
    if (!name) { add('error', a.start, a.nameEnd, `<${a.tag}> needs a name so it can be used.`); continue; }
    const key = `${d.kind}:${name}`;
    if (assets.has(key)) add('warning', a.start, a.nameEnd, `There are two <${a.tag}> called "${name}". Only the first is used.`); else assets.set(key, a);
  }
  const names = (k: AssetKind) => [...assets.keys()].filter((x) => x.startsWith(k + ':')).map((x) => x.slice(k.length + 1));
  const sceneNames = new Set<string>();

  for (const s of parsed) {
    if (!s.doc.scene) { add('error', s.tag.textStart, s.tag.textStart + 1, 'The scene block needs a <scene> element around everything.'); continue; }
    for (const r of s.roots) if (r.tag !== 'scene') add('error', r.start, r.nameEnd, `<${r.tag}> is outside <scene>, so it is ignored.`);
    const sceneName = getAttr(s.doc.scene, 'name') ?? '';
    if (parsed.length > 1 && (!sceneName || sceneNames.has(sceneName))) add('warning', s.doc.scene.start, s.doc.scene.nameEnd, 'With several scenes, each needs its own name for SceneManager.loadScene().');
    sceneNames.add(sceneName);
    const info = { name: sceneName || 'Scene', objects: 0, components: 0 };
    report.scenes.push(info);
    const paths: string[][] = [], idSeen = new Set<string>();
    const collect = (n: MNode, path: string[]) => {
      if (n.tag === 'object') { path = [...path, getAttr(n, 'name') ?? getAttr(n, 'prefab') ?? 'GameObject']; paths.push(path); const p = getAttr(n, 'prefab'), el = p && assets.get('prefab:' + p); if (el) for (const c of el.children) for (const k of c.children) if (k.tag === 'object') collect(k, path); }
      for (const c of n.children) collect(c, path);
    };
    collect(s.doc.scene, []);
    const hasPath = (ref: string) => { if (ref.startsWith('#')) return idSeen.has(ref.slice(1)); const parts = ref.split('/').filter(Boolean); return paths.some((p) => { for (let i = 0; i + parts.length <= p.length; i++) if (parts.every((x, k) => p[i + k] === x)) return true; return false; }); };
    walk(s.doc.scene, (n) => { const id = getAttr(n, 'id'); if (n.tag === 'object' && id) { if (idSeen.has(id)) add('error', n.start, n.nameEnd, `Two objects have id="${id}".`); idSeen.add(id); } });

    const checkProps = (n: MNode, defs: PropDef[], what: string, extra: string[] = []) => {
      for (const a of n.attrs) {
        if (extra.includes(a.name)) continue;
        const d = defs.find((x) => x.name === a.name);
        if (!d) {
          const guess = closest(a.name, [...defs.map((x) => x.name), ...extra]), alias = ALIASES[a.name];
          const hint = guess ? ` Did you mean "${guess}"?` : alias ? ` Use ${alias}.` : ` It has: ${defs.map((x) => x.name).slice(0, 14).join(', ')}${defs.length > 14 ? ', ...' : ''}.`;
          add('error', a.start, a.end, `${what} has no "${a.name}".${hint}`, guess ? { label: `Change to ${guess}`, edits: [{ from: a.start, to: a.start + a.name.length, insert: guess }] } : undefined);
          continue;
        }
        const raw = a.hasValue ? a.value : 'true', r = parseValue(d, raw);
        if (r.error) { add('error', a.start, a.end, `${what}.${a.name}: ${r.error}.`); continue; }
        if (d.min !== undefined && typeof r.value === 'number' && r.value < d.min && d.type !== 'enum') add('warning', a.start, a.end, `${what}.${a.name} is below its minimum of ${d.min}.`);
        if (d.type === 'asset' && raw && d.asset && !assets.has(`${d.asset}:${raw}`)) {
          const isFile = /^(data:|blob:|https?:)|[/.]/.test(raw) && ['texture', 'audio', 'model'].includes(d.asset);
          if (!isFile) { const g = closest(raw, names(d.asset)); add('error', a.start, a.end, `There is no ${assetTag(d.asset)} called "${raw}".${g ? ` Did you mean "${g}"?` : ''}`, g ? { label: `Change to ${g}`, edits: [{ from: a.valueStart, to: a.valueEnd, insert: g }] } : undefined); }
        }
        if (d.type === 'object' && raw && !hasPath(raw)) add('warning', a.start, a.end, `Nothing in the scene is called "${raw}", so ${what}.${a.name} will be empty.`);
        if (d.type === 'mesh' && !shapeDef(raw) && !assets.has('model:' + raw.split('/')[0])) { const g = closest(raw, shapeNames); add('error', a.start, a.end, `There is no shape or model called "${raw}".${g ? ` Did you mean "${g}"?` : ''}`, g ? { label: `Change to ${g}`, edits: [{ from: a.valueStart, to: a.valueEnd, insert: g }] } : undefined); }
      }
    };

    const visit = (n: MNode, parent: MNode | null, inPrefab: boolean) => {
      const own = n.children;
      if (isComponentTag(n.tag)) {
        info.components++;
        const def = componentDef(n.tag), script = scripts.get(n.tag);
        if (parent?.tag !== 'object') add('error', n.start, n.nameEnd, `<${n.tag}> has to sit inside an <object>.`);
        if (n.children.length) add('error', n.start, n.nameEnd, `<${n.tag}> contains other elements. Close it with "/>" so the next one is its sibling.`);
        if (def) checkProps(n, def.props, n.tag, ['enabled', 'removed']);
        else if (script) {
          if (!script.registered) add('error', script.from, script.from + 5, `The class ${n.tag} is used in the scene but never passed to register().`);
          checkProps(n, script.fields, n.tag, ['enabled', 'removed']);
        } else {
          const g = closest(n.tag, [...COMPONENTS.map((c) => c.type), ...scripts.keys()]);
          add('error', n.start, n.nameEnd, `There is no component or script called ${n.tag}.${g ? ` Did you mean ${g}?` : ' Define it with register(class ' + n.tag + ' extends Behaviour { ... }).'}`, g ? { label: `Change to ${g}`, edits: [{ from: n.start + 1, to: n.nameEnd, insert: g }] } : undefined);
        }
        return;
      }
      if (n.tag === 'object') {
        if (!inPrefab) info.objects++;
        checkProps(n, OBJECT_ATTRS, '<object>', ['removed']);
        const pf = getAttr(n, 'prefab');
        if (pf !== undefined && !assets.has('prefab:' + pf)) { const g = closest(pf, names('prefab')); add('error', n.start, n.nameEnd, `There is no <prefab> called "${pf}".${g ? ` Did you mean "${g}"?` : ''}`); }
        if (pf === undefined) checkCombination(n, add);
      } else if (n.tag === 'settings') checkProps(n, SETTINGS, '<settings>');
      else if (n.tag === 'curve') {
        checkProps(n, CURVE_PROPS, '<curve>');
        const p = getAttr(n, 'property') ?? 'position', k = parseValue({ type: 'vectorCurve', default: [] }, getAttr(n, 'keys') ?? '0: 0').value, want = /\.[xyz]$/.test(p) || p === 'active' ? 1 : /^(position|rotation)$/.test(p) ? 3 : 0;
        if (want && k.some((x: any) => x.v.length !== want)) add('error', n.start, n.nameEnd, `Keyframes for ${p} need ${want} number${want > 1 ? 's' : ''} each.`);
      } else if (assetDef(n.tag)) {
        const d = assetDef(n.tag)!;
        checkProps(n, d.props, `<${n.tag}>`, ['name']);
        if (n.tag === 'prefab' && n.children.filter((c) => c.tag === 'object').length !== 1) add('error', n.start, n.nameEnd, 'A <prefab> holds exactly one <object>.');
        if (n.tag === 'material') {
          const c = getAttr(n, 'color'), mode = getAttr(n, 'renderingMode') ?? 'opaque';
          if (c && parseValue({ type: 'color', default: null }, c).value?.a < 1 && mode === 'opaque') add('warning', n.start, n.nameEnd, `The colour of "${getAttr(n, 'name')}" is see-through but renderingMode is opaque, so it will look solid. Set renderingMode="transparent".`);
        }
        if (n.tag === 'animation' && !n.children.length) add('warning', n.start, n.nameEnd, `The animation "${getAttr(n, 'name')}" has no <curve>, so nothing will move.`);
      } else if (!STRUCTURE_TAGS.includes(n.tag)) {
        const g = closest(n.tag, [...STRUCTURE_TAGS, ...ASSETS.map((a) => a.tag), ...COMPONENTS.map((c) => c.type)]);
        add('error', n.start, n.nameEnd, `<${n.tag}> isn't part of the scene format.${g ? ` Did you mean <${g}>?` : ''}`, g ? { label: `Change to ${g}`, edits: [{ from: n.start + 1, to: n.nameEnd, insert: g }] } : undefined);
      }
      for (const c of own) visit(c, n, inPrefab || n.tag === 'prefab');
    };
    visit(s.doc.scene, null, false);

    const used = new Set<string>();
    walk(s.doc.scene, (n) => used.add(n.tag));
    if (!used.has('Camera')) add('warning', s.doc.scene.start, s.doc.scene.nameEnd, 'This scene has no Camera, so the page will be black.');
  }
  return report;
}

/** Methods the engine calls on scripts. */
const CALLED = new Set(['awake', 'start', 'update', 'fixedUpdate', 'lateUpdate', 'onEnable', 'onDisable', 'onDestroy', 'onControllerColliderHit', ...['Collision', 'Trigger'].flatMap((k) => ['Enter', 'Stay', 'Exit'].map((e) => `on${k}${e}`)), ...['Down', 'Up', 'Drag', 'Enter', 'Exit', 'Over'].map((e) => `onMouse${e}`)]);
const shapeNames = ['cube', 'sphere', 'capsule', 'cylinder', 'plane', 'quad', 'cone', 'pyramid', 'wedge', 'roundedCube', 'prism', 'hemisphere', 'icosphere', 'torus', 'disc', 'ring', 'lathe', 'extrude', 'tube'];
const assetTag = (k: AssetKind) => `<${ASSETS.find((a) => a.kind === k)?.tag ?? k}>`;
type Add = (s: Diagnostic['severity'], from: number, to: number, message: string, fix?: Diagnostic['fix'], path?: string) => void;

/** Components that parse fine but don't work together. */
function checkCombination(n: MNode, add: Add): void {
  // Inside a prefab instance only the differences are written, so what is missing here is in the prefab.
  for (let p: MNode | null = n; p; p = p.parent) if (getAttr(p, 'prefab')) return;
  const has = (t: string) => n.children.find((c) => c.tag === t), name = getAttr(n, 'name') ?? 'this object';
  const r = has('MeshRenderer'), f = has('MeshFilter'), rb = has('Rigidbody'), mc = has('MeshCollider');
  if (r && !f) add('warning', r.start, r.nameEnd, `"${name}" has a MeshRenderer but no MeshFilter, so there is nothing to draw.`);
  if (f && !r && !n.children.some((c) => /Collider$/.test(c.tag))) add('warning', f.start, f.nameEnd, `"${name}" has a MeshFilter but no MeshRenderer, so it is invisible.`);
  if (mc && !f) add('error', mc.start, mc.nameEnd, `The MeshCollider on "${name}" needs a MeshFilter for its shape.`);
  if (rb && mc && getAttr(mc, 'convex') !== 'true' && getAttr(rb, 'isKinematic') !== 'true') add('warning', mc.start, mc.nameEnd, `"${name}" moves with physics, so its MeshCollider needs convex="true".`);
  const anyCollider = (x: MNode): boolean => x.children.some((c) => /Collider$/.test(c.tag) || (c.tag === 'object' && (getAttr(c, 'prefab') !== undefined || anyCollider(c))));
  if (rb && !anyCollider(n)) add('info', rb.start, rb.nameEnd, `"${name}" has a Rigidbody but no collider, so it will fall through everything.`);
  if (rb && has('CharacterController')) add('warning', rb.start, rb.nameEnd, `"${name}" has both a Rigidbody and a CharacterController. Use one or the other.`);
}

/** Where a missing import map belongs: at the end of the head, or before the first script. */
function mapPlace(html: HtmlDoc): number { const h = html.head as any; return html.scripts.find((s) => isModuleScript(s) || getAttr(s, 'src'))?.start ?? h?.openEnd ?? 0; }
/** Reads the import map and reports what is wrong with it. Null when there isn't a usable one. */
function readMap(html: HtmlDoc, text: string, add: Add): Record<string, string> | null {
  const t = html.importMap;
  if (!t) return null;
  const first = html.scripts.find(isModuleScript);
  if (first && first.start < t.start) add('error', t.start, t.nameEnd, 'The import map has to come before the first module script.');
  try { return JSON.parse(text.slice(t.textStart, t.textEnd)).imports ?? {}; } catch (e) { add('error', t.start, t.nameEnd, `The import map isn't valid JSON: ${(e as Error).message}`); return null; }
}

function checkPage(html: HtmlDoc, text: string, add: Add): void {
  const modules = html.scripts.filter(isModuleScript);
  const imports = modules.some((m) => /['"]agentic-engine['"]/.test(text.slice(m.textStart, m.textEnd)) || /agentic-engine(\.min)?\.js/.test(getAttr(m, 'src') ?? ''));
  const standalone = /AgenticEngine/.test(text);
  if (!imports && !standalone) { const at = html.bodyClose >= 0 ? html.bodyClose : text.length; add('error', 0, 1, "Nothing loads the engine. Add <script type=\"module\">import 'agentic-engine';</script>.", { label: 'Load the engine', edits: [{ from: at, to: at, insert: `<script type="module">\nimport 'agentic-engine';\n</script>\n` }] }); }
  if (!html.importMap && !standalone) { const at = mapPlace(html); add('error', 0, 1, 'The page has no import map to say where "agentic-engine" is.', { label: 'Add the import map', edits: [{ from: at, to: at, insert: importMap() + '\n' }] }); }
  const map = readMap(html, text, add);
  if (map) for (const k of ['agentic-engine', 'three']) if (!map[k]) add('error', html.importMap!.start, html.importMap!.nameEnd, `The import map is missing "${k}".`);
}

const THREE_CODE = /\bTHREE\.|from\s*['"][^'"]*three[^'"]*['"]|WebGLRenderer|__THREE__/;
/** A page that draws with three.js, in its own scripts or in the script files it loads. */
export function usesThree(html: HtmlDoc, text: string, files: { path: string; text: string | null }[] = []): boolean {
  return html.scripts.some((s) => /three(\.module|\.min|\.core)?(\.min)?\.js|\/three@|three\.js\//.test(getAttr(s, 'src') ?? '') || THREE_CODE.test(text.slice(s.textStart, s.textEnd))) || (html.scripts.some((s) => getAttr(s, 'src')) && files.some((f) => /\.m?js$/.test(f.path) && !!f.text && THREE_CODE.test(f.text)));
}

function checkThree(html: HtmlDoc, text: string, add: Add): void {
  const map = readMap(html, text, add);
  for (const m of html.scripts.filter(isModuleScript)) for (const x of text.slice(m.textStart, m.textEnd).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"./][^'":]*)['"]/g)) {
    if (map && (map[x[1]] || Object.keys(map).some((k) => k.endsWith('/') && x[1].startsWith(k)))) continue;
    if (html.importMap && !map) return;
    const from = m.textStart + x.index, at = mapPlace(html);
    add('error', from, from + x[0].length, `Nothing says where "${x[1]}" is, so the page can't load it. An import map does.`, !html.importMap && /^three(\/|$)/.test(x[1]) ? { label: 'Add an import map for three.js', edits: [{ from: at, to: at, insert: threeImportMap() + '\n' }] } : undefined);
    if (!html.importMap) return;
  }
}

export function scriptOf(scripts: Map<string, ScriptInfo>, name: string): ScriptInfo | null { return scripts.get(name) ?? null; }
